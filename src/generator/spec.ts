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
