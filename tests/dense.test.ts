import { describe, expect, it } from "vitest";
import { fire } from "@/engine/fire";
import { createState, validateLevel } from "@/engine/level";
import type { GameState, LevelDef } from "@/engine/types";
import { generateDense } from "@/generator/dense";
import { SILHOUETTES } from "@/generator/silhouettes";
import { badgeFor, bossShapeOf, denseSpecFor, isBoss } from "@/generator/spec";
import { parseLevel } from "@/levels/parse";
import strings from "@/ui/strings.en.json";
import { isSolvable, nextMove, orderedMove } from "@/solver";

/** The first seed that builds, from the level's own seed range. */
function build(id: number): LevelDef {
  for (let seed = id * 1_000 + 1; seed < id * 1_000 + 200; seed += 1) {
    const raw = generateDense({ ...denseSpecFor(id), seed });
    if (raw) return parseLevel(raw);
  }
  throw new Error(`level ${id}: no seed built`);
}

function legalShots(state: GameState): string[] {
  return state.arrows
    .filter((arrow) => {
      const { event } = fire(state, arrow.id);
      return event !== "blocked" && event !== "bounced";
    })
    .map((arrow) => arrow.id);
}

describe("the dense generator", () => {
  it("lists its arrows in an order that wins without a mistake", () => {
    for (const id of [11, 57, 200]) {
      const level = build(id);
      expect(validateLevel(level)).toEqual([]);
      expect(level.ordered).toBe(true);

      let state = createState(level);
      let shots = 0;
      for (const arrow of level.arrows) {
        if (state.status !== "playing") break;
        const { state: next, event } = fire(state, arrow.id);
        expect(event).not.toBe("blocked");
        expect(event).not.toBe("bounced");
        state = next;
        shots += 1;
      }
      expect(state.status).toBe("won");
      expect(level.par).toBe(shots);
    }
  });

  it("cannot be dead-ended by any order of legal shots, and its hint is always legal", () => {
    // The colour rule (DESIGN.md 4.2 step 5) is what this checks: random
    // legal play from many seeds, never once out of moves.
    let random = 7;
    const next = (): number => {
      random = (Math.imul(random, 1_103_515_245) + 12_345) >>> 0;
      return random / 4_294_967_296;
    };
    for (const id of [13, 42, 120]) {
      const level = build(id);
      for (let play = 0; play < 6; play += 1) {
        let state = createState(level);
        while (state.status === "playing") {
          const moves = legalShots(state);
          expect(moves).toContain(orderedMove(state));
          state = fire(state, moves[Math.floor(next() * moves.length)]!).state;
        }
        expect(state.status).toBe("won");
      }
    }
  });

  it("answers the stuck check and the hint without searching", () => {
    const state = createState(build(300));
    expect(isSolvable(state)).toBe(true);
    expect(nextMove(state)).toBe(state.level.arrows[0]!.id);
  });

  it("places a joker or a ghost when the spec asks, and never a bomb", () => {
    expect(build(35).arrows.filter((arrow) => arrow.special === "joker")).toHaveLength(1);
    expect(build(55).arrows.filter((arrow) => arrow.special === "ghost")).toHaveLength(1);
    expect(denseSpecFor(42).special).toBeUndefined();
  });
});

describe("the dense curve", () => {
  it("grows the board from about twenty arrows to about two hundred", () => {
    expect(build(11).arrows.length).toBeLessThan(30);
    expect(build(1990).arrows.length).toBeGreaterThan(180);
  });

  it("grows with the trend at a fixed tier", () => {
    // Levels ending in 2 are all normal, so only the trend moves between them.
    let previous = 0;
    for (const id of [12, 102, 302, 702, 1502]) {
      const { cols } = denseSpecFor(id);
      expect(cols).toBeGreaterThanOrEqual(previous);
      previous = cols;
    }
  });

  it("steps the size by tier: breather below normal below hard below very hard", () => {
    const cols = [1001, 1002, 1003, 1000].map((id) => denseSpecFor(id).cols);
    expect(cols).toEqual([...cols].sort((a, b) => a - b));
  });
});

describe("the boss levels", () => {
  it("fall on every fiftieth level from 100 and carry their picture's name", () => {
    expect([50, 99, 100, 101, 150, 2000].map(isBoss)).toEqual([
      false,
      false,
      true,
      false,
      true,
      true,
    ]);
    expect(bossShapeOf(120)).toBeNull();
    expect(SILHOUETTES.map((shape) => shape.name)).toContain(bossShapeOf(100));
  });

  it("name every picture in the strings, for the boss panel", () => {
    for (const shape of SILHOUETTES) expect(strings).toHaveProperty([`shape.${shape.name}`]);
  });

  it("pack the board inside the silhouette and keep the no-dead-end guarantee", () => {
    for (const id of [100, 650]) {
      const level = build(id);
      expect(validateLevel(level)).toEqual([]);
      const mask = new Set(level.mask!.map((cell) => `${cell.col},${cell.row}`));
      expect(mask.size).toBeLessThan(level.cols * level.rows);
      for (const arrow of level.arrows) {
        for (const cell of arrow.path) expect(mask.has(`${cell.col},${cell.row}`)).toBe(true);
      }
      let state = createState(level);
      while (state.status === "playing") {
        const moves = legalShots(state);
        expect(moves).toContain(orderedMove(state));
        state = fire(state, moves[moves.length - 1]!).state;
      }
      expect(state.status).toBe("won");
    }
  });
});

describe("the level badge", () => {
  it("announces every spike, and nothing on a normal level or in the tutorial", () => {
    expect(badgeFor(5)).toBeNull();
    expect(badgeFor(12)).toBeNull();
    expect(badgeFor(13)).toBe("hard");
    expect(badgeFor(17)).toBe("hard");
    expect(badgeFor(30)).toBe("super-hard");
    expect(badgeFor(45)).toBe("blitz");
    expect(badgeFor(150)).toBe("boss");
  });
});
