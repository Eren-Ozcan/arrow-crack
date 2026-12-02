import { describe, expect, it } from "vitest";
import { fire } from "@/engine/fire";
import { blockForArrow, createState } from "@/engine/level";
import type { GameState } from "@/engine/types";
import { levelById } from "@/levels";
import { planAnimation } from "@/render/animation";
import type { RenderInput, StaticLayer } from "@/render/board-renderer";
import { renderBoard, travelCells } from "@/render/board-renderer";
import { fitCamera } from "@/render/camera";
import { computeLayout } from "@/render/layout";
import { orderedMove } from "@/solver/ordered";

/**
 * The static layer (TELEMETRY.md 4.3): while a shot plays, the still board is
 * drawn once into an offscreen canvas and only what moves is drawn over it.
 * Repainting every arrow on every frame is what made boards past level 100
 * stutter on phones, so these pin both halves of the bargain: nothing is lost
 * or drawn twice, and the frames of a shot really are cheap.
 */

/** The canvas calls that put pixels down. */
const DRAWS = new Set([
  "fill",
  "stroke",
  "fillRect",
  "strokeRect",
  "fillText",
  "drawImage",
]);

interface Recorder {
  context: CanvasRenderingContext2D;
  calls: string[];
  draws: () => number;
}

const IDENTITY = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

function recorder(options: { transform?: boolean } = {}): Recorder {
  const calls: string[] = [];
  const properties: Record<string, unknown> = {
    canvas: { width: 1080, height: 1920 },
  };
  if (options.transform === false) properties.getTransform = undefined;

  const context = new Proxy(
    {},
    {
      get(_target, property: string) {
        if (property in properties) return properties[property];
        if (property === "getTransform") return () => ({ ...IDENTITY });
        if (property === "createLinearGradient" || property === "createRadialGradient") {
          return () => ({ addColorStop: () => undefined });
        }
        return () => {
          calls.push(property);
          return undefined;
        };
      },
      set(_target, property: string, value: unknown) {
        properties[property] = value;
        return true;
      },
    },
  ) as unknown as CanvasRenderingContext2D;

  return {
    context,
    calls,
    draws: () => calls.filter((call) => DRAWS.has(call)).length,
  };
}

function layerOver(still: Recorder | null): StaticLayer {
  return {
    canvas: {
      width: 0,
      height: 0,
      getContext: () => still?.context ?? null,
    } as unknown as HTMLCanvasElement,
    key: null,
  };
}

const VIEWPORT = { width: 360, height: 640 };

/** A boss board, 152 arrows: the kind of board that used to stutter. */
const LEVEL = levelById(200)!;

/** The board a few shots in, so it has gaps, and the next shot on it. */
function shotOn(event: "good" | "bounce"): {
  before: GameState;
  input: (elapsed: number, extra?: Partial<RenderInput>) => RenderInput;
  totalMs: number;
} {
  let state = createState(LEVEL);
  for (let i = 0; i < 3; i += 1) state = fire(state, orderedMove(state)!).state;

  const arrow =
    event === "good"
      ? state.arrows.find((candidate) => candidate.id === orderedMove(state))!
      : state.arrows.find((candidate) => fire(state, candidate.id).event === "bounced")!;
  const result = fire(state, arrow.id);
  const plan = planAnimation({
    event: result.event,
    arrow,
    block: blockForArrow(state.blocks, arrow),
    travel: travelCells(state, arrow),
  });
  const layout = computeLayout(LEVEL, VIEWPORT);
  // One camera for the whole shot, as in the session: the layer is keyed on
  // identity, and a new camera is a pan or a zoom.
  const camera = fitCamera();

  return {
    before: state,
    totalMs: plan.totalMs,
    input: (elapsed, extra = {}) => ({
      state: result.state,
      layout,
      camera,
      viewport: VIEWPORT,
      showGrid: false,
      animations: [{ plan, elapsed, gained: 10 }],
      ...extra,
    }),
  };
}

function wholeFrame(input: RenderInput): number {
  const screen = recorder();
  renderBoard(screen.context, input);
  return screen.draws();
}

describe("static layer — nothing lost, nothing drawn twice", () => {
  for (const event of ["good", "bounce"] as const) {
    it(`splits a ${event} shot's frame between the layer and the screen`, () => {
      const shot = shotOn(event);
      for (const t of [0.05, 0.4, 0.8]) {
        const input = shot.input(shot.totalMs * t);
        const still = recorder();
        const screen = recorder();

        renderBoard(screen.context, input, layerOver(still));

        // The screen's one copy of the layer stands in for the still draws.
        const copies = screen.calls.filter((call) => call === "drawImage").length;
        expect(copies).toBe(1);
        expect(still.draws() + screen.draws() - copies).toBe(wholeFrame(input));
      }
    });
  }
});

describe("static layer — the frames of a shot are cheap", () => {
  it("draws the layer once for a shot and copies it on every later frame", () => {
    const shot = shotOn("good");
    const still = recorder();
    const layer = layerOver(still);

    renderBoard(recorder().context, shot.input(shot.totalMs * 0.1), layer);
    const drawnOnce = still.calls.length;
    expect(drawnOnce).toBeGreaterThan(0);

    for (const t of [0.3, 0.6, 0.9]) {
      const screen = recorder();
      renderBoard(screen.context, shot.input(shot.totalMs * t), layer);
      expect(screen.calls).toContain("drawImage");
    }
    expect(still.calls.length).toBe(drawnOnce);
  });

  it("puts a fraction of a large board's draws on screen while a shot flies", () => {
    const shot = shotOn("good");
    const input = shot.input(shot.totalMs * 0.4);
    const screen = recorder();

    renderBoard(screen.context, input, layerOver(recorder()));

    expect(screen.draws()).toBeLessThan(wholeFrame(input) * 0.1);
  });

  it("draws the layer again when the board under the shot changes", () => {
    const shot = shotOn("good");
    const still = recorder();
    const layer = layerOver(still);

    renderBoard(recorder().context, shot.input(10), layer);
    const first = still.calls.length;
    renderBoard(recorder().context, shot.input(10, { showGrid: true }), layer);

    expect(still.calls.length).toBeGreaterThan(first);
  });
});

describe("static layer — falls back to a whole frame", () => {
  const shot = shotOn("good");

  it("at rest, where the session draws nothing it drew already", () => {
    const input = { ...shot.input(0), state: shot.before, animations: [] };
    const screen = recorder();
    renderBoard(screen.context, input, layerOver(recorder()));
    expect(screen.calls).not.toContain("drawImage");
    expect(screen.draws()).toBe(wholeFrame(input));
  });

  it("while the idle bob runs, which moves every arrow", () => {
    const input = shot.input(shot.totalMs * 0.4, { now: 1234, bobWeight: 1 });
    const screen = recorder();
    renderBoard(screen.context, input, layerOver(recorder()));
    expect(screen.calls).not.toContain("drawImage");
    expect(screen.draws()).toBe(wholeFrame(input));
  });

  it("when the layer has no 2D context", () => {
    const input = shot.input(shot.totalMs * 0.4);
    const screen = recorder();
    renderBoard(screen.context, input, layerOver(null));
    expect(screen.calls).not.toContain("drawImage");
    expect(screen.draws()).toBe(wholeFrame(input));
  });

  it("when the screen cannot report its transform", () => {
    const input = shot.input(shot.totalMs * 0.4);
    const screen = recorder({ transform: false });
    renderBoard(screen.context, input, layerOver(recorder()));
    expect(screen.calls).not.toContain("drawImage");
    expect(screen.draws()).toBe(wholeFrame(input));
  });
});
