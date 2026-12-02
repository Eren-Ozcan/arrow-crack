#!/usr/bin/env tsx
/**
 * What a board costs to keep on screen, and whether playing leaks.
 *
 * The session redraws the canvas every frame, so the board's cost is paid
 * sixty times a second for as long as the player looks at it. The number
 * that matters is **relative**: headless Chrome on a desktop runs far faster
 * than a phone, so an absolute frame budget tuned here would pass everything.
 * What survives the change of machine is the ratio — the busiest board
 * against the smallest one, on the same renderer in the same run. A change
 * that makes arrows expensive moves the ratio; a fast desktop does not.
 *
 * The leak pass is absolute, because DOM nodes and listeners are the same
 * number everywhere: a level opened and left twenty times must not leave
 * listeners, nodes or heap behind (`GameSession.destroy()` is the only thing
 * that stands between a session and the window it listens on).
 *
 * A shot is measured by what it puts on the canvas, frame by frame, on the
 * busiest board: the still board goes into a layer once per shot
 * (TELEMETRY.md 4.3), so an average frame of a shot must cost a fraction of a
 * whole one. Draw calls are the same count on every machine, which is why
 * this one is absolute where the idle cost is a ratio. Before the layer, every
 * frame of a shot repainted the whole board and boards past level 100
 * stuttered on phones.
 *
 * The layer must not change what the player sees: the same shot frames are
 * drawn with and without it and compared pixel by pixel.
 *
 * The hint is timed as the player waits for it: the round trip to the solver
 * worker, on the busiest board (TELEMETRY.md 4.2 budgets the search itself).
 *
 *   npm run perf:check [-- --url http://localhost:5173] [--seconds 4]
 *
 * Needs the dev server (`npm run dev`). Exits non-zero when a budget is blown.
 */
import { DEFAULT_URL, flag, launch, requireDevServer, sleep } from "./cdp";
import type { Page } from "./cdp";

const TOOL = "perf:check";
const argv = process.argv.slice(2);
const BASE = flag(argv, "url") ?? DEFAULT_URL;
const SECONDS = Number(flag(argv, "seconds") ?? "4");

const VIEWPORT = { width: 360, height: 780, deviceScaleFactor: 3 };
const HOOK = "window.__arrowCrack";

/**
 * The smallest board, and the one with the most arrows in the bundle: 248 on
 * a 24x34 dense board since the large boards (`DESIGN.md` 4.2).
 */
const LIGHT_LEVEL = 1;
const HEAVY_LEVEL = 1990;

const BUDGET = {
  /** Main-thread time on the heavy board over the light one. */
  heavyOverLight: 3,
  /** Listeners left on the page after the leak loop, beyond the first pass. */
  listenerGrowth: 0,
  /** DOM nodes, same. The home path re-renders, so a little slack. */
  nodeGrowth: 150,
  /** JS heap after a forced GC, in MB. */
  heapGrowthMb: 3,
  /** Hint round trip, ms: the 250 ms search plus the worker hop. */
  hintMs: 600,
  /** A shot's average frame, in draw calls, over a whole frame's. */
  shotFrameShare: 0.3,
  /** Pixels a shot frame may differ by with the layer, as a share of the canvas. */
  layerPixelShare: 0.0001,
};

const SHOTS = 5;

const LEAK_CYCLES = 20;

/** Main-thread milliseconds per wall-clock second while the board sits idle. */
async function busyPerSecond(page: Page, level: number, zoomed = false): Promise<number> {
  await page.goto(`${BASE}/?level=${level}`);
  await page.waitFor(`${HOOK}.view?.levelId === ${level}`, `level ${level}`);
  // Past the pre-level warning, if the level has one: it suspends nothing
  // the renderer does, but it is not what a player looks at for minutes.
  if (await page.eval(`${HOOK}.panel`)) {
    await page.eval(`document.querySelector(".modal .is-primary")?.click()`);
  }
  // A large board is read whole at fit and played zoomed in (ART.md 4), and
  // zoomed in is where the idle bob comes back: both are timed.
  if (zoomed) await page.eval(`${HOOK}.zoomIn()`);
  await sleep(800);

  const read = async (): Promise<number> => {
    const { metrics } = await page.cdp.send("Performance.getMetrics");
    const task = (metrics as { name: string; value: number }[]).find(
      (metric) => metric.name === "TaskDuration",
    );
    return (task?.value ?? 0) * 1000;
  };
  const before = await read();
  const started = Date.now();
  await sleep(SECONDS * 1000);
  const spent = (await read()) - before;
  return spent / ((Date.now() - started) / 1000);
}

interface Counters {
  nodes: number;
  listeners: number;
  heapMb: number;
}

async function counters(page: Page): Promise<Counters> {
  await page.cdp.send("HeapProfiler.collectGarbage");
  await sleep(200);
  const dom = await page.cdp.send("Memory.getDOMCounters");
  const heap = await page.cdp.send("Runtime.getHeapUsage");
  return {
    nodes: dom.nodes as number,
    listeners: dom.jsEventListeners as number,
    heapMb: (heap.usedSize as number) / 1024 / 1024,
  };
}

/** Opens a level from home and backs out of it, the way a player dithers. */
async function cycle(page: Page, level: number): Promise<void> {
  await page.eval(`document.querySelector(".home-play").click()`);
  await page.waitFor(
    `${HOOK}.view?.levelId === ${level} && !document.querySelector("#board").hidden`,
    "the level",
  );
  const move = await page.eval<string | null>(`${HOOK}.nextMove()`);
  if (move) {
    const point = await page.eval<{ x: number; y: number }>(`(() => {
      const at = ${HOOK}.tapPointOf(${JSON.stringify(move)});
      const rect = document.querySelector("#board").getBoundingClientRect();
      return { x: rect.left + at.x, y: rect.top + at.y };
    })()`);
    await page.tap(point.x, point.y);
    await sleep(100);
  }
  await page.eval(`${HOOK}.back()`);
  await page.waitFor(`!document.querySelector(".home").hidden`, "home");
}

/**
 * Draw calls per drawn frame while a few shots play, every canvas counted —
 * the layer's own redraws included, on the frame that pays for them. The
 * dearest frame is a whole board (the one that fills the layer); the average
 * is what the player's phone pays for most of a shot.
 */
async function shotDraws(
  page: Page,
  level: number,
): Promise<{ average: number; whole: number }> {
  await page.goto(`${BASE}/?level=${level}`);
  await page.waitFor(`${HOOK}.view?.levelId === ${level}`, `level ${level}`);
  if (await page.eval(`${HOOK}.panel`)) {
    await page.eval(`document.querySelector(".modal .is-primary")?.click()`);
  }
  await sleep(800);
  await page.eval(`(() => {
    const proto = CanvasRenderingContext2D.prototype;
    window.__draws = 0;
    window.__frames = [];
    for (const name of ["fill", "stroke", "fillRect", "strokeRect", "fillText", "drawImage"]) {
      const original = proto[name];
      proto[name] = function (...args) { window.__draws += 1; return original.apply(this, args); };
    }
    const count = () => {
      if (window.__draws > 0) window.__frames.push(window.__draws);
      window.__draws = 0;
      requestAnimationFrame(count);
    };
    requestAnimationFrame(count);
  })()`);

  for (let shot = 0; shot < SHOTS; shot += 1) {
    const move = await page.eval<string | null>(`${HOOK}.nextMove()`);
    if (!move) break;
    const point = await page.eval<{ x: number; y: number }>(`(() => {
      const at = ${HOOK}.tapPointOf(${JSON.stringify(move)});
      const rect = document.querySelector("#board").getBoundingClientRect();
      return { x: rect.left + at.x, y: rect.top + at.y };
    })()`);
    await page.tap(point.x, point.y);
    await sleep(900);
  }

  const frames = await page.eval<number[]>(`window.__frames`);
  if (frames.length === 0) return { average: 0, whole: 0 };
  return {
    average: frames.reduce((sum, draws) => sum + draws, 0) / frames.length,
    whole: Math.max(...frames),
  };
}

/**
 * Shot frames drawn straight and through the layer, compared: the largest
 * share of pixels that differ. A bounce's recoil is left out — the layer is
 * moved by whole device pixels there, on purpose (`renderBoard`).
 */
async function layerPixelShare(page: Page): Promise<number> {
  await page.goto(`${BASE}/`);
  return page.eval<number>(`(async () => {
    const { renderBoard, travelCells } = await import("/src/render/board-renderer.ts");
    const { phaseAt, planAnimation } = await import("/src/render/animation.ts");
    const { computeLayout } = await import("/src/render/layout.ts");
    const { fitCamera, zoomAt } = await import("/src/render/camera.ts");
    const { levelById } = await import("/src/levels/index.ts");
    const { blockForArrow, createState } = await import("/src/engine/level.ts");
    const { fire } = await import("/src/engine/fire.ts");
    const { orderedMove } = await import("/src/solver/ordered.ts");

    const width = 393, height = 640, dpr = 3;
    const canvas = () => {
      const element = document.createElement("canvas");
      element.width = width * dpr;
      element.height = height * dpr;
      const context = element.getContext("2d");
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      return context;
    };
    let worst = 0;
    for (const id of [${LIGHT_LEVEL + 49}, ${HEAVY_LEVEL}]) {
      const level = levelById(id);
      let state = createState(level);
      for (let i = 0; i < 3; i += 1) state = fire(state, orderedMove(state)).state;
      const layout = computeLayout(level, { width, height });
      const good = state.arrows.find((arrow) => arrow.id === orderedMove(state));
      const bounce = state.arrows.find((arrow) => fire(state, arrow.id).event === "bounced");
      const pulsed = state.arrows.slice(-3).map((arrow) => arrow.id);
      for (const arrow of [good, bounce]) {
        if (!arrow) continue;
        const result = fire(state, arrow.id);
        const plan = planAnimation({
          event: result.event,
          arrow,
          block: blockForArrow(state.blocks, arrow),
          travel: travelCells(state, arrow),
        });
        const fitted = fitCamera();
        const zoomed = zoomAt(fitted, { x: 150, y: 300 }, 2);
        for (const share of [0.05, 0.3, 0.6, 0.9]) {
          const elapsed = plan.totalMs * share;
          if (phaseAt(plan, elapsed)?.kind === "recoil") continue;
          for (const camera of [fitted, zoomed]) {
            for (const colourBlindMode of [false, true]) {
              const input = {
                state: result.state,
                layout,
                camera,
                viewport: { width, height },
                showGrid: false,
                colourBlindMode,
                pulse: { arrowIds: pulsed, t: 0.3 },
                animations: [{ plan, elapsed, gained: 10 }],
              };
              const straight = canvas();
              const layered = canvas();
              renderBoard(straight, input);
              renderBoard(layered, input, { canvas: document.createElement("canvas"), key: null });
              const a = straight.getImageData(0, 0, width * dpr, height * dpr).data;
              const b = layered.getImageData(0, 0, width * dpr, height * dpr).data;
              let differing = 0;
              for (let i = 0; i < a.length; i += 4) {
                const delta = Math.max(
                  Math.abs(a[i] - b[i]),
                  Math.abs(a[i + 1] - b[i + 1]),
                  Math.abs(a[i + 2] - b[i + 2]),
                );
                if (delta > 8) differing += 1;
              }
              worst = Math.max(worst, differing / (a.length / 4));
            }
          }
        }
      }
    }
    return worst;
  })()`);
}

async function hintRoundTrip(page: Page, level: number): Promise<number> {
  await page.goto(`${BASE}/?level=${level}`);
  await page.waitFor(`${HOOK}.view?.levelId === ${level}`, `level ${level}`);
  if (await page.eval(`${HOOK}.panel`)) {
    await page.eval(`document.querySelector(".modal .is-primary")?.click()`);
  }
  // The first call also spins the worker up; the player pays that once.
  await page.eval(`${HOOK}.nextMove()`);
  const times = await page.eval<number[]>(`(async () => {
    const times = [];
    for (let i = 0; i < 5; i += 1) {
      const started = performance.now();
      await ${HOOK}.nextMove();
      times.push(performance.now() - started);
    }
    return times;
  })()`);
  return Math.max(...times);
}

async function main(): Promise<void> {
  await requireDevServer(TOOL, BASE);
  const browser = await launch(VIEWPORT);
  const failures: string[] = [];
  const report = (label: string, value: string, ok: boolean, budget: string): void => {
    console.log(
      `  ${ok ? "ok  " : "FAIL"} ${label.padEnd(34)} ${value.padStart(10)}   (budget ${budget})`,
    );
    if (!ok) failures.push(label);
  };

  try {
    const page = browser.page;
    await page.cdp.send("Performance.enable");

    const light = await busyPerSecond(page, LIGHT_LEVEL);
    const heavy = await busyPerSecond(page, HEAVY_LEVEL);
    const zoomed = await busyPerSecond(page, HEAVY_LEVEL, true);
    const ratio = Math.max(heavy, zoomed) / Math.max(light, 1);
    console.log(
      `  info main thread, level ${LIGHT_LEVEL} idle           ${light.toFixed(1).padStart(10)} ms/s`,
    );
    console.log(
      `  info main thread, level ${HEAVY_LEVEL} idle        ${heavy.toFixed(1).padStart(10)} ms/s`,
    );
    console.log(
      `  info main thread, level ${HEAVY_LEVEL} zoomed      ${zoomed.toFixed(1).padStart(10)} ms/s`,
    );
    report(
      "heavy board over light board",
      `${ratio.toFixed(2)}x`,
      ratio <= BUDGET.heavyOverLight,
      `${BUDGET.heavyOverLight}x`,
    );

    // The leak loop runs from a fresh save, so the Play button opens level 1.
    await page.goto(`${BASE}/`);
    await page.eval("localStorage.clear()");
    await page.goto(`${BASE}/`);
    await page.waitFor(`${HOOK} && !document.querySelector(".home").hidden`, "home");
    // One pass first: the HUD, the coach and the panels are built once, lazily.
    await cycle(page, 1);
    const first = await counters(page);
    for (let index = 0; index < LEAK_CYCLES; index += 1) await cycle(page, 1);
    const last = await counters(page);
    report(
      `listeners after ${LEAK_CYCLES} level exits`,
      `+${last.listeners - first.listeners}`,
      last.listeners - first.listeners <= BUDGET.listenerGrowth,
      `+${BUDGET.listenerGrowth}`,
    );
    report(
      `DOM nodes after ${LEAK_CYCLES} level exits`,
      `+${last.nodes - first.nodes}`,
      last.nodes - first.nodes <= BUDGET.nodeGrowth,
      `+${BUDGET.nodeGrowth}`,
    );
    const heapGrowth = last.heapMb - first.heapMb;
    report(
      `heap after ${LEAK_CYCLES} level exits`,
      `${heapGrowth >= 0 ? "+" : ""}${heapGrowth.toFixed(2)} MB`,
      heapGrowth <= BUDGET.heapGrowthMb,
      `+${BUDGET.heapGrowthMb} MB`,
    );

    const shots = await shotDraws(page, HEAVY_LEVEL);
    console.log(
      `  info draw calls, level ${HEAVY_LEVEL} whole frame ${shots.whole.toFixed(0).padStart(10)}`,
    );
    const share = shots.whole > 0 ? shots.average / shots.whole : 1;
    report(
      `shot frame over whole frame, ${HEAVY_LEVEL}`,
      `${(share * 100).toFixed(0)}%`,
      share <= BUDGET.shotFrameShare,
      `${BUDGET.shotFrameShare * 100}%`,
    );

    const pixels = await layerPixelShare(page);
    report(
      "pixels changed by the static layer",
      `${(pixels * 100).toFixed(3)}%`,
      pixels <= BUDGET.layerPixelShare,
      `${(BUDGET.layerPixelShare * 100).toFixed(3)}%`,
    );

    const hint = await hintRoundTrip(page, HEAVY_LEVEL);
    report(
      `hint round trip, level ${HEAVY_LEVEL}`,
      `${hint.toFixed(0)} ms`,
      hint <= BUDGET.hintMs,
      `${BUDGET.hintMs} ms`,
    );

    if (page.errors.length > 0) {
      for (const error of page.errors) console.log(`  FAIL ${error}`);
      failures.push("page errors");
    }
  } finally {
    await browser.close();
  }

  console.log(
    `\n${TOOL}: ${failures.length === 0 ? "within budget" : `${failures.length} over`}`,
  );
  if (failures.length > 0) process.exit(1);
}

await main();
process.exit(0);
