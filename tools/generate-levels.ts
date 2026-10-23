#!/usr/bin/env tsx
/**
 * The generator CLI (DESIGN.md 4.2).
 *
 *   npx tsx tools/generate-levels.ts                   report, writes nothing
 *   npx tsx tools/generate-levels.ts --write           rewrite the seed table
 *   npx tsx tools/generate-levels.ts --only 35,42      a few ids only
 *   npx tsx tools/generate-levels.ts --from 81 --to 400
 *   npx tsx tools/generate-levels.ts --only 53 --seeds 900   a wider search
 *
 * For each level index it walks seeds until one candidate passes the shipped
 * gate (`tools/validate.ts`) *and* lands inside its difficulty band
 * (`tools/difficulty.ts`). A board that fails either is discarded, not tuned:
 * the seed is cheap and a hand-nudged board is a board nothing verified.
 *
 * What it writes is not a board but a row — the seed and the certified par —
 * into `src/levels/generated.json`; the app rebuilds the board from it. The
 * hand-authored levels (the tutorial and the shaped beats) are left alone.
 */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { generateDense } from "../src/generator/dense";
import {
  clockFor,
  FIRST_GENERATED_LEVEL,
  HAND_AUTHORED_LEVELS,
  LAST_LEVEL,
  denseSpecFor,
} from "../src/generator/spec";
import { parseLevel } from "../src/levels/parse";
import type { RawLevel } from "../src/levels/parse";
import { measureOrdered } from "./difficulty";
import { validate } from "./validate";

export const TABLE = join(process.cwd(), "src", "levels", "generated.json");

const MAX_SEEDS = 120;
/** Every seed a level owns: its ids run from `id * 1000 + 1`. */
const FULL_BLOCK = 999;

export interface Candidate {
  level: RawLevel;
  seed: number;
  score: number;
  trapRatio: number;
  fanOut: number;
}

/**
 * Walks the level's seeds on the dense generator (DESIGN.md 4.2) and keeps the
 * first board that passes the shipped gate. There is no band to aim for: the
 * dense generator's curve comes from its spec, which grows the board and the
 * colour pressure with the level index, and the gate's curve check is what
 * holds the rhythm (`validate-levels.ts`).
 */
export function findLevel(id: number, maxSeeds = MAX_SEEDS): Candidate | null {
  const spec = denseSpecFor(id);
  // Each level searches its own seed range, so two neighbouring indices with
  // the same knobs cannot converge on the same board.
  const base = id * 1_000;
  for (let offset = 1; offset <= maxSeeds; offset += 1) {
    const seed = base + offset;
    const raw = generateDense({ ...spec, seed });
    if (!raw) continue;
    if (raw.type === "timed") raw.timeLimitMs = clockFor(raw.par);
    const level = parseLevel(raw);
    if (validate(level).length > 0) continue;
    const metrics = measureOrdered(level);
    if (!metrics) continue;
    return {
      level: raw,
      seed,
      score: metrics.score,
      trapRatio: metrics.trapRatio,
      fanOut: metrics.fanOut,
    };
  }
  return null;
}

type Row = [id: number, seed: number, par: number];

export async function readTable(): Promise<Map<number, Row>> {
  try {
    const table = JSON.parse(await readFile(TABLE, "utf8")) as { levels: Row[] };
    return new Map(table.levels.map((row) => [row[0], row]));
  } catch {
    return new Map();
  }
}

/** One row per line: a diff of the table reads as a list of changed levels. */
export function renderTable(rows: Row[]): string {
  const sorted = [...rows].sort((a, b) => a[0] - b[0]);
  const lines = sorted.map((row) => `    ${JSON.stringify(row)}`).join(",\n");
  return `{\n  "levels": [\n${lines}\n  ]\n}\n`;
}

function numberArg(args: string[], name: string): number | null {
  const index = args.indexOf(name);
  if (index === -1) return null;
  const value = Number(args[index + 1]);
  return Number.isFinite(value) ? value : null;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const write = args.includes("--write");
  const onlyIndex = args.indexOf("--only");
  const only =
    onlyIndex === -1
      ? null
      : new Set(
          (args[onlyIndex + 1] ?? "")
            .split(",")
            .map((value) => Number(value.trim()))
            .filter((value) => Number.isFinite(value)),
        );
  const from = numberArg(args, "--from") ?? FIRST_GENERATED_LEVEL;
  const to = numberArg(args, "--to") ?? LAST_LEVEL;
  // A level's seeds live in its own block of a thousand, so the search can
  // widen up to there without overlapping its neighbour's.
  const seeds = Math.min(FULL_BLOCK, numberArg(args, "--seeds") ?? MAX_SEEDS);

  const table = await readTable();
  let missing = 0;
  let written = 0;

  for (let id = from; id <= to; id += 1) {
    if (only && !only.has(id)) continue;
    if (HAND_AUTHORED_LEVELS.includes(id)) continue;

    const started = performance.now();
    // A level that comes up empty widens to the whole block, so a rerun of
    // the same spec always lands on the same seeds.
    const found = findLevel(id, seeds) ?? findLevel(id, FULL_BLOCK);
    const elapsed = ((performance.now() - started) / 1000).toFixed(1);

    if (!found) {
      missing += 1;
      console.error(`${id}: no board passed the gate after ${FULL_BLOCK} seeds`);
      continue;
    }

    table.set(id, [id, found.seed, found.level.par]);
    written += 1;
    console.log(
      `${id}: seed ${found.seed}, ${found.level.arrows.length} arrows, ` +
        `par ${found.level.par}, score ${found.score.toFixed(2)}, ` +
        `traps ${found.trapRatio.toFixed(2)}, fan-out ${found.fanOut.toFixed(1)}, ${elapsed}s`,
    );

    // Long runs write as they go, so an interrupted run keeps its work.
    if (write && written % 50 === 0) {
      await writeFile(TABLE, renderTable([...table.values()]), "utf8");
    }
  }

  if (write) await writeFile(TABLE, renderTable([...table.values()]), "utf8");
  if (missing > 0) process.exit(1);
}

if (process.argv[1]?.endsWith("generate-levels.ts")) await main();
