/**
 * What every generated level is asked to be (DESIGN.md 2, 4.2).
 *
 * The app and the offline tools read the same table: the CLI walks seeds
 * against `specFor(id)`, and the app rebuilds a level from `specFor(id)` plus
 * the seed the CLI recorded. Changing a knob here changes shipped boards, which
 * is why the level gate pins a fingerprint of every generated level.
 */
import type { Special } from "@/engine/types";
import type { DenseOptions } from "./dense";
import type { GenerateOptions } from "./generate";
import { maskOf, silhouetteFor } from "./silhouettes";

/** Levels 1-10 are the hand-authored tutorial; everything after is generated. */
export const FIRST_GENERATED_LEVEL = 11;
export const LAST_LEVEL = 2000;

/**
 * Hand-authored beats inside the generated range: the shaped silhouettes
 * (DESIGN.md 1.10). Past 80 the silhouettes are the boss levels, generated.
 */
export const HAND_AUTHORED_LEVELS = [20, 40, 60, 80];

/** Every fiftieth level from 100: a large board packed into a picture (DESIGN.md 1.10). */
export const BOSS_EVERY = 50;
export const FIRST_BOSS = 100;

export function isBoss(id: number): boolean {
  return id >= FIRST_BOSS && id % BOSS_EVERY === 0;
}

/**
 * The word a level carries on the HUD and the home button (DESIGN.md 2), so a
 * spike is announced rather than discovered. A boss and a timed level have
 * their own; otherwise it is the tier's, and a normal level carries none.
 */
export type LevelBadge = "boss" | "blitz" | "super-hard" | "hard";

export function badgeFor(id: number): LevelBadge | null {
  if (id < FIRST_GENERATED_LEVEL) return null;
  if (isBoss(id)) return "boss";
  if (isTimed(id)) return "blitz";
  const tier = tierOf(id);
  if (tier === "very-hard") return "super-hard";
  if (tier === "hard") return "hard";
  return null;
}

/** The picture a boss level is drawn as, by name; null on any other level. */
export function bossShapeOf(id: number): string | null {
  return isBoss(id) ? silhouetteFor(id / BOSS_EVERY).name : null;
}

/** A single heart, every tenth level from 20 (DESIGN.md 1.5). */
export function isOneHeart(id: number): boolean {
  return id >= 20 && id % 10 === 0;
}

/**
 * Every twentieth level from 45 (PROGRESSION.md 3). A timed level always ends
 * in 5, so it never sits next to a one-heart level (ending in 0) and never
 * lands on a hard level (ending in 3 or 7): a clock wants a forgiving board.
 */
export function isTimed(id: number): boolean {
  return id >= 45 && id % 20 === 5;
}

/**
 * Specials are introduced one at a time, in this order, and never before 35
 * (DESIGN.md 1.11); each one comes back once more a band later. Past 80 they
 * rotate on a fixed stride, away from the two spike types.
 */
const SPECIAL_INTROS: Record<number, Special> = {
  35: "joker",
  42: "bomb",
  48: "joker",
  55: "ghost",
  63: "bomb",
  74: "ghost",
};
const SPECIAL_ROTATION: Special[] = ["joker", "bomb", "ghost"];
const SPECIAL_STRIDE = 6;

export function specialFor(id: number): Special | undefined {
  if (id <= 80) return SPECIAL_INTROS[id];
  if (id % SPECIAL_STRIDE !== 1 || isOneHeart(id) || isTimed(id)) return undefined;
  return SPECIAL_ROTATION[Math.floor(id / SPECIAL_STRIDE) % SPECIAL_ROTATION.length];
}

/** A timed level gets a clock with room to read the board, not just to tap. */
export function clockFor(par: number): number {
  return Math.max(45_000, Math.ceil((par * 5_000) / 5_000) * 5_000);
}

/** Hearts by level index (DESIGN.md 2), or one on a one-heart level. */
export function heartsFor(id: number): number {
  if (isOneHeart(id)) return 1;
  return id >= 50 ? 3 : 4;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function lerp(from: number, to: number, t: number): number {
  return from + (to - from) * t;
}

/**
 * How hard a level is asked to be, 0..1: a saturating trend, and a step by the
 * level's last digit on top of it.
 *
 * The trend is the long climb — most of it is over by level 700, and a player
 * at 1500 meets the full game rather than an ever-growing one. It tops out at
 * `TREND_CEILING`, below 1, so the hard steps still have room above it at the
 * end of the curve.
 *
 * The step is the rhythm a player learns to read: every level ending in 0 is
 * very hard (and a one-heart level), every level ending in 3 or 7 is hard,
 * and the level after a very hard one is a breather.
 */
export type Tier = "breather" | "normal" | "hard" | "very-hard";

export function tierOf(id: number): Tier {
  const digit = id % 10;
  if (digit === 0) return "very-hard";
  if (digit === 3 || digit === 7) return "hard";
  if (digit === 1) return "breather";
  return "normal";
}

const TIER_STEP: Record<Tier, number> = {
  breather: -0.1,
  normal: 0,
  hard: 0.2,
  "very-hard": 0.35,
};
const TREND_SCALE = 300;
/** Where a normal level starts, at 11: the tutorial is over, the game is on. */
const TREND_FLOOR = 0.1;
const TREND_CEILING = 0.65;

export function trendAt(id: number): number {
  const climb = 1 - Math.exp(-Math.max(0, id - FIRST_GENERATED_LEVEL) / TREND_SCALE);
  return TREND_FLOOR + (TREND_CEILING - TREND_FLOOR) * climb;
}

export function effortAt(id: number): number {
  return clamp01(trendAt(id) + TIER_STEP[tierOf(id)]);
}

const PALETTE = ["v", "b", "g", "y", "p"];

/**
 * The knobs for a level index. Difficulty here is not board size — the
 * frame's rule is ordering, and the 48dp cell sets a hard ceiling of eight
 * columns (REFERENCE.md 4). It is the tangle (longer, bent bodies, a fuller
 * grid) and the colour pressure (deeper stacks on wide blocks whose lower
 * layers are already in reach), and the difficulty model is what picks the
 * seed inside the band afterwards.
 */
export function specFor(id: number): Omit<GenerateOptions, "seed"> {
  const effort = effortAt(id);
  const timed = isTimed(id);
  const special = specialFor(id);

  const cols = effort < 0.2 ? 6 : effort < 0.45 ? 7 : 8;
  // Past the middle of the curve some boards grow taller rather than wider:
  // a phone has height to spare and no width.
  const rows = cols + (effort > 0.6 ? id % 3 : 0);

  // Short bodies early keep the count up: the level after the tutorial should
  // already hold as many arrows as the tutorial's last board, not fewer.
  const minBody = effort < 0.4 ? 2 : 3;
  const maxBody = Math.round(lerp(3, 7, effort));
  const fill = lerp(0.62, 0.82, effort);
  const arrows = Math.max(
    6,
    Math.round((fill * cols * rows) / ((minBody + maxBody) / 2)) - (timed ? 3 : 0),
  );

  return {
    id,
    cols,
    rows,
    // The palette never passes five: that is as many hues as stay separable
    // under colour blindness (ART.md 2). Colour pressure comes from the
    // stacks, not from more colours.
    palette: PALETTE.slice(0, id < 31 ? 3 : id < 50 ? 4 : 5),
    hearts: heartsFor(id),
    arrows,
    decoys: id < 36 ? 0 : effort < 0.5 ? 1 : 2,
    maxLayers: id < 31 ? 2 : Math.round(lerp(2, 4, effort)),
    blocks: Math.round(lerp(5, 11, effort)),
    wideRate: id < 31 ? 0.15 : lerp(0.25, 0.5, effort),
    bendRate: lerp(0.3, 0.65, effort),
    // A timed level wants a short par and a forgiving board: time pressure
    // over deep lookahead is a coin flip, not a challenge (PROGRESSION.md 3).
    pinRate: timed ? 0.2 : lerp(0.3, 0.85, effort),
    minBody,
    maxBody,
    holdRate: id < 31 ? 0.15 : lerp(0.2, 0.5, effort),
    contrast: lerp(0.5, 1, effort),
    ...(timed ? { type: "timed" as const } : {}),
    ...(special ? { special } : {}),
  };
}

/** Board size bump by tier, in columns (DESIGN.md 2). */
const TIER_COLS: Record<Tier, number> = {
  breather: -2,
  normal: 0,
  hard: 1,
  "very-hard": 2,
};
/** Cells taken off the longest body by tier, for more arrows on hard levels. */
const TIER_BODY_CUT: Record<Tier, number> = {
  breather: 0,
  normal: 0,
  hard: 2,
  "very-hard": 3,
};
/** Columns at the start of the generated range and at the top of the trend. */
const DENSE_COLS_FROM = 7;
const DENSE_COLS_TO = 22;
const DENSE_COLS_MAX = 24;
/** Rows per column: the board fills a phone held upright. */
const DENSE_ASPECT = 1.42;

/**
 * The knobs for a generated level on the dense generator (DESIGN.md 2, 4.2).
 * Size is the long climb here, the way the genre does it: a woven board that
 * grows from about twenty arrows at level 11 to nearly two hundred by level
 * 1000. On top of it the tier steps add a little size and a lot of colour
 * pressure — wider, deeper blocks with more rivals in reach.
 */
export function denseSpecFor(id: number): Omit<DenseOptions, "seed"> {
  const climb = (trendAt(id) - TREND_FLOOR) / (TREND_CEILING - TREND_FLOOR);
  const effort = effortAt(id);
  const timed = isTimed(id);
  const special = specialFor(id);

  const cols = Math.min(
    DENSE_COLS_MAX,
    Math.max(
      DENSE_COLS_FROM - 1,
      Math.round(lerp(DENSE_COLS_FROM, DENSE_COLS_TO, climb)) +
        TIER_COLS[tierOf(id)] -
        // A clock wants a board that can be read in time (PROGRESSION.md 3).
        (timed ? 1 : 0),
    ),
  );
  const rows = Math.round(cols * DENSE_ASPECT);
  const boss = isBoss(id) ? bossShape(id, cols) : null;

  return {
    id,
    cols,
    rows,
    palette: PALETTE.slice(0, id < 31 ? 3 : id < 50 ? 4 : 5),
    hearts: heartsFor(id),
    fill: lerp(0.85, 0.97, climb),
    minBody: 2,
    // Hard levels pack more, shorter arrows into the same board: more pieces
    // to scan and more rivals in reach of every block.
    maxBody: Math.max(3, Math.round(lerp(4, 8, climb)) - TIER_BODY_CUT[tierOf(id)]),
    bendRate: lerp(0.3, 0.5, effort),
    wideRate: lerp(0.3, 0.75, effort),
    maxSpan: Math.round(lerp(2, 5, climb)),
    openRate: lerp(0.15, 0.04, effort),
    maxLayers: Math.round(lerp(3, 8, climb)),
    contrast: 0.8,
    pressure: lerp(0.5, 0.95, effort),
    ...(boss ?? {}),
    ...(timed ? { type: "timed" as const } : {}),
    // A bomb breaks the dense generator's guarantee (see DenseOptions).
    ...(special && special !== "bomb" ? { special } : {}),
  };
}

/**
 * A boss board: cut to the height its picture wants, with the silhouette as
 * its mask, and widened until the picture holds at least as many cells as
 * the full board its tier asks for — up to the largest board, where the
 * picture simply holds fewer. The frame is pushed to its deepest and widest.
 */
function bossShape(
  id: number,
  tierCols: number,
): Pick<DenseOptions, "cols" | "rows" | "mask" | "maxLayers" | "maxSpan" | "pressure"> {
  const silhouette = silhouetteFor(id / BOSS_EVERY);
  const wanted = tierCols * Math.round(tierCols * DENSE_ASPECT);
  let cols = tierCols;
  const rowsFor = (width: number): number =>
    Math.min(Math.round(DENSE_COLS_MAX * DENSE_ASPECT), Math.round(width * silhouette.aspect));
  while (cols < DENSE_COLS_MAX && maskOf(silhouette, cols, rowsFor(cols)).length < wanted) {
    cols += 1;
  }
  const rows = rowsFor(cols);
  return {
    cols,
    rows,
    mask: maskOf(silhouette, cols, rows),
    maxLayers: 8,
    maxSpan: 5,
    pressure: 1,
  };
}
