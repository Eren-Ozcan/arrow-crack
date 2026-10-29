#!/usr/bin/env tsx
/**
 * The Play listing screenshots (STORE.md section 5), shot in a headless
 * Chrome at 1080x1920 — 9:16, inside Play's 2:1 limit, and wide enough for
 * the promotional placements that want 1080 px.
 *
 * Each scene is reached the way a player reaches it: solver moves through the
 * dev hook, the settings button by its label. The output is a store asset, so
 * it goes to the gitignored `docs/store-assets-originals/screenshots/` unless
 * `--out` says otherwise.
 *
 *   npm run store:shots [-- --url http://localhost:5173] [--out DIR] [--only 2]
 *
 * Needs the dev server (`npm run dev`).
 */
import { mkdirSync, readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DEFAULT_URL, SAVE_KEY, flag, launch, requireDevServer, sleep } from "./cdp";
import type { Page } from "./cdp";

const TOOL = "store-shots";
const argv = process.argv.slice(2);
const BASE = flag(argv, "url") ?? DEFAULT_URL;
const OUT = flag(argv, "out") ?? "docs/store-assets-originals/screenshots";
const ONLY = flag(argv, "only");
mkdirSync(OUT, { recursive: true });

const VIEWPORT = { width: 360, height: 640, deviceScaleFactor: 3 };
const HOOK = "window.__arrowCrack";

const STRINGS = JSON.parse(
  readFileSync(new URL("../src/ui/strings.en.json", import.meta.url), "utf8"),
) as Record<string, string>;

/** Opens the app on a save holding only `settings`, optionally on a level. */
async function open(
  page: Page,
  level: number | null,
  settings: object = {},
): Promise<void> {
  await page.goto(`${BASE}/`);
  await page.eval(
    `localStorage.setItem(${JSON.stringify(SAVE_KEY)}, ${JSON.stringify(
      JSON.stringify({ version: 1, settings }),
    )})`,
  );
  await page.goto(level === null ? `${BASE}/` : `${BASE}/?level=${level}`);
  await page.waitFor(HOOK, "the dev hook");
  if (level === null) return;
  await page.waitFor(`${HOOK}.view?.levelId === ${level}`, `level ${level}`);
  await sleep(800);
  // One-heart, timed and boss levels open on a start panel.
  await page.eval(`document.querySelector(".modal .is-primary")?.click()`);
  await sleep(600);
}

async function point(page: Page, arrowId: string): Promise<{ x: number; y: number }> {
  const at = await page.eval<{ x: number; y: number } | null>(`(() => {
    const at = ${HOOK}.tapPointOf(${JSON.stringify(arrowId)});
    if (!at) return null;
    const rect = document.querySelector("#board").getBoundingClientRect();
    return { x: rect.left + at.x, y: rect.top + at.y };
  })()`);
  if (!at) throw new Error(`arrow ${arrowId} is not on the board`);
  return at;
}

/** Plays `count` solver moves, or until a panel opens. */
async function play(page: Page, count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    if (await page.eval(`${HOOK}.panel`)) return;
    const move = await page.eval<string | null>(`${HOOK}.nextMove()`);
    if (!move) return;
    const before = await page.eval<number>(`${HOOK}.view.shotsFired`);
    const at = await point(page, move);
    await page.tap(at.x, at.y);
    await page.waitFor(
      `${HOOK}.view.shotsFired > ${before} || ${HOOK}.panel`,
      `the shot at ${move}`,
    );
    // Apart enough that two taps are never read as a double tap.
    await sleep(380);
  }
}

async function shoot(page: Page, name: string): Promise<void> {
  const file = join(OUT, `${name}.png`);
  await writeFile(file, await page.screenshot());
  console.log(`${TOOL}: ${file}`);
}

type Scene = { n: string; run: (page: Page) => Promise<void> };

const SCENES: Scene[] = [
  {
    n: "1",
    run: async (page) => {
      // A full board part-way through, with stacks already peeled.
      await open(page, 23);
      await play(page, 14);
      const move = await page.eval<string>(`${HOOK}.nextMove()`);
      const at = await point(page, move);
      await page.tap(at.x, at.y);
      // Mid-shot, so a stack is cracking in the still.
      await sleep(170);
      await shoot(page, "01-mid-game");
    },
  },
  {
    n: "2",
    run: async (page) => {
      await open(page, 21);
      await play(page, 400);
      await page.waitFor(`${HOOK}.panel === "win"`, "the win panel", 8_000);
      // Let the stars and the score count finish.
      await sleep(1600);
      await shoot(page, "02-win");
    },
  },
  {
    n: "3",
    run: async (page) => {
      await open(page, null, { colourBlindMode: true });
      await page.waitFor(`!document.querySelector(".home").hidden`, "home");
      await page.tapButton(STRINGS["home.settings"]!);
      await page.waitFor(`${HOOK}.settingsOpen`, "settings");
      await sleep(500);
      await shoot(page, "03-settings");
    },
  },
];

async function main(): Promise<void> {
  await requireDevServer(TOOL, BASE);
  for (const scene of SCENES) {
    if (ONLY && ONLY !== scene.n) continue;
    const browser = await launch(VIEWPORT);
    try {
      await scene.run(browser.page);
    } finally {
      await browser.close();
    }
  }
}

await main();
process.exit(0);
