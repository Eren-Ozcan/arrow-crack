/**
 * The level validation gate (CI.md section 2.2) — the check that matters.
 *
 * One solver, three callers: this gate, the generator, and the device's
 * override check. Everything here runs against the shipped engine, so a level
 * that passes is a level the game can actually finish.
 *
 * The set-level checks — id order, the manifest, special-level spacing and the
 * solver-cost baseline — need every level at once, so they live in the CLI
 * (`tools/validate-levels.ts`) rather than here.
 */
import { fire } from "../src/engine/fire";
import { createState, laneCount, validateLevel } from "../src/engine/level";
import type { GameState, LevelDef, Side, Special } from "../src/engine/types";
import { PALETTE } from "../src/render/palette";
import { solve } from "../src/solver";
import { orderedMove } from "../src/solver";
import { checkBand, measure, measureOrdered } from "./difficulty";

const SOLVER_BUDGET = { maxNodes: 5_000_000, timeBudgetMs: 30_000 };
const SIDES: Side[] = ["top", "bottom", "left", "right"];

/** Specials are introduced one at a time and never before this level (DESIGN.md 1.11). */
const FIRST_SPECIAL_LEVEL = 35;
/**
 * The level each special is introduced at. A board may not carry one before
 * its band has taught it: Joker first, then the Bomb's area effect, and the
 * Ghost last because it cancels the tangle (DESIGN.md 1.11).
 */
const SPECIAL_INTRO: Record<Special, number> = { joker: 35, bomb: 42, ghost: 55 };
/** The levels that teach what costs a heart demonstrate it instead (DESIGN.md 2). */
const FORGIVING_LEVELS = 3;

/** Hearts by level index (DESIGN.md 2); a designated level may grant 1. */
function expectedHearts(id: number): number {
  return id >= 50 ? 3 : 4;
}

function replay(state: GameState, witness: string[]): string | null {
  let current = state;
  for (const arrowId of witness) {
    const { state: next, event } = fire(current, arrowId);
    if (event === "blocked" || event === "bounced") {
      return `witness move ${arrowId} was a mistake (${event})`;
    }
    current = next;
  }
  if (current.status !== "won") return "witness replay does not win the level";
  if (current.heartsLeft !== state.heartsLeft) return "witness replay spends a life";
  return null;
}

/** A block nothing can hit is an unsolvable level (DESIGN.md 1.10). */
function unhittableBlocks(level: LevelDef): string[] {
  const reachable = new Set<string>();
  for (const arrow of level.arrows) {
    const head = arrow.path[arrow.path.length - 1]!;
    const side =
      arrow.dir === "up"
        ? "top"
        : arrow.dir === "down"
          ? "bottom"
          : arrow.dir === "left"
            ? "left"
            : "right";
    const lane = arrow.dir === "left" || arrow.dir === "right" ? head.row : head.col;
    reachable.add(`${side}:${lane}`);
  }

  return level.blocks
    .filter((block) => {
      for (let lane = block.start; lane < block.start + block.span; lane += 1) {
        if (reachable.has(`${block.side}:${lane}`)) return false;
      }
      return true;
    })
    .map((block) => `block ${block.id} sits on a lane no arrow can reach`);
}

/**
 * Scarcity, not power, is what keeps a special a puzzle piece: at most one
 * from the designer, and only once the base rules are automatic
 * (DESIGN.md 1.11). The second special a board may carry is earned from a
 * combo at runtime, never authored.
 */
function checkSpecials(level: LevelDef): string[] {
  const specials = level.arrows.filter((arrow) => arrow.special);
  if (specials.length === 0) return [];

  const problems: string[] = [];
  if (specials.length > 1) {
    problems.push(
      `level carries ${specials.length} special arrows; a designer may place one`,
    );
  }
  if (level.id < FIRST_SPECIAL_LEVEL) {
    problems.push(
      `level ${level.id} carries a special; the first one belongs at level ${FIRST_SPECIAL_LEVEL}`,
    );
  }

  for (const arrow of specials) {
    const intro = SPECIAL_INTRO[arrow.special!];
    if (level.id < intro) {
      problems.push(
        `level ${level.id} carries a ${arrow.special}; that special is introduced at level ${intro}`,
      );
    }
  }
  return problems;
}

/** Only the three levels that teach the heart rules may forgive it. */
function checkForgiving(level: LevelDef): string[] {
  const shouldForgive = level.id <= FORGIVING_LEVELS;
  if ((level.forgiving ?? false) === shouldForgive) return [];
  return shouldForgive
    ? [`level ${level.id} teaches a heart rule, so it must be forgiving`]
    : [`level ${level.id} is forgiving; only levels 1-${FORGIVING_LEVELS} are`];
}

/**
 * A colour the renderer has no entry for throws on the first frame, so the
 * gate is where that has to be caught — not on the device (ART.md 2).
 */
function checkPalette(level: LevelDef): string[] {
  return level.palette
    .filter((color) => !(color in PALETTE))
    .map((color) => `palette key ${color} has no colour in the render palette`);
}

function checkLanes(level: LevelDef): string[] {
  return SIDES.flatMap((side) =>
    level.blocks
      .filter((block) => block.side === side)
      .filter((block) => block.start + block.span > laneCount(level, side))
      .map((block) => `block ${block.id} runs past the ${side} side`),
  );
}

export function validate(level: LevelDef): string[] {
  const problems = [
    ...validateLevel(level),
    ...checkLanes(level),
    ...unhittableBlocks(level),
    ...checkPalette(level),
    ...checkSpecials(level),
    ...checkForgiving(level),
  ];

  // Hearts: the band default, or 1 on a designated one-heart level.
  const hearts = expectedHearts(level.id);
  if (level.hearts !== hearts && level.hearts !== 1) {
    problems.push(
      `hearts is ${level.hearts}; level ${level.id} wants ${hearts}, or 1 for a one-heart level`,
    );
  }

  // A timed level's clock has to fit its optimal solution (PROGRESSION.md 3).
  if (level.type === "timed" && level.timeLimitMs !== undefined) {
    if (level.timeLimitMs < level.par * 1000) {
      problems.push(
        `timed level allows ${level.timeLimitMs} ms for a par of ${level.par}`,
      );
    }
  }

  // Anything past here needs a board the engine will accept.
  if (problems.length > 0) return problems;
  if (level.ordered) return validateOrdered(level);

  const state = createState(level);
  const result = solve(state, { ...SOLVER_BUDGET, countSolutionsUpTo: 2 });

  if (!result.exhausted) {
    problems.push("solver ran out of budget; the level cannot be certified");
    return problems;
  }
  if (!result.solvable) {
    problems.push("no solution exists");
    return problems;
  }
  if (result.par !== level.par) {
    problems.push(`stored par is ${level.par}; the solver says ${result.par}`);
  }

  const replayProblem = replay(state, result.witness ?? []);
  if (replayProblem) problems.push(replayProblem);

  // The difficulty band (DESIGN.md 4.3). Hand-authored levels are outside it
  // by design — 1 to 30 are a teaching curve, not a generated one.
  const metrics = measure(level);
  if (!metrics) problems.push("the difficulty model could not rate this level");
  else problems.push(...checkBand(level, metrics));

  return problems;
}

/** Random plays per ordered level, on top of the witness replay. */
const ORDERED_PLAYS = 2;

/**
 * An ordered level is too large for the optimal search, and does not need
 * it: its own arrow list is a solution, and the generator's colour rule makes
 * every position finishable (`LevelDef.ordered`). The gate replays the list,
 * then plays the board at random — any legal shot, every turn — checking at
 * each position that the hint is legal and that the board is not dead. The
 * random plays are evidence for the guarantee, from code that shares nothing
 * with the generator that made it.
 */
function validateOrdered(level: LevelDef): string[] {
  const problems: string[] = [];
  const state = createState(level);

  const metrics = measureOrdered(level);
  if (!metrics) return ["the arrow list does not replay to a win without a mistake"];
  if (metrics.par !== level.par) {
    problems.push(`stored par is ${level.par}; the arrow list wins in ${metrics.par}`);
  }

  // A fixed little generator, so a failure reproduces.
  let seed = level.id;
  const random = (): number => {
    seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;
    return seed / 4_294_967_296;
  };
  const legal = (current: GameState): string[] =>
    current.arrows
      .filter((arrow) => {
        const { event } = fire(current, arrow.id);
        return event !== "blocked" && event !== "bounced";
      })
      .map((arrow) => arrow.id);

  for (let play = 0; play < ORDERED_PLAYS; play += 1) {
    let current = state;
    while (current.status === "playing") {
      const moves = legal(current);
      const hint = orderedMove(current);
      if (hint === null || !moves.includes(hint)) {
        problems.push(
          `the hint is not a legal shot after ${level.arrows.length - current.arrows.length} shots`,
        );
        return problems;
      }
      current = fire(current, moves[Math.floor(random() * moves.length)]!).state;
    }
    if (current.status !== "won") {
      problems.push(`a random play ended ${current.status}`);
      return problems;
    }
  }
  return problems;
}
