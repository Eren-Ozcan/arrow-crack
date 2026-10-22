/**
 * The dense generator — forward packing (prototype for the large-board
 * redesign; see the dense-boards branch).
 *
 * The backwards construction in `generate.ts` places arrows one at a time and
 * needs every new exit ray clear of the arrows already down, which stalls at
 * about 40% of the grid. This one packs the grid first and orders it second:
 *
 * 1. Fill the board with orthogonal random-walk bodies until it is close to
 *    full, the way the genre's woven boards look.
 * 2. Peel it forwards: an arrow whose exit ray is clear of every arrow still
 *    on the board fires next. When nothing is free the board holds a cycle;
 *    one stuck arrow is turned round (its path reversed) or, failing that,
 *    removed, and peeling goes on. The order that comes out is a witness.
 * 3. Build the frame from the witness: the arrows that reach a block lay its
 *    layers in firing order, so the witness is also a valid solution of the
 *    colour rule, and solvability comes for free again.
 *
 * Pure and deterministic, like the rest of the generator.
 */
import { cellKey, laneOf, sideOf, step } from "@/engine/level";
import type { Arrow, Cell, Color, Dir, Side } from "@/engine/types";
import type { RawLevel } from "@/levels/parse";
import { arrowId, laneCountOn, mulberry32 } from "./generate";
import { maskRowsOf } from "./silhouettes";

export interface DenseOptions {
  id: number;
  seed: number;
  cols: number;
  rows: number;
  palette: Color[];
  hearts: number;
  /** Share of cells the packing tries to cover. */
  fill: number;
  /** Body length in cells, head included. */
  minBody: number;
  maxBody: number;
  /** Chance a body turns at each step. */
  bendRate: number;
  /** Share of frame positions wider than one lane. */
  wideRate: number;
  /** Widest a frame position may be, in lanes. */
  maxSpan: number;
  /** Share of frame positions left open: a shot there flies off for free. */
  openRate: number;
  /** Layers a single block may carry; later arrows into its lane fly off. */
  maxLayers: number;
  /** Chance a layer differs in colour from the one above it. */
  contrast: number;
  /** Chance the witness fires into the block with the most rivals in reach. */
  pressure: number;
  type?: "timed";
  /**
   * Upgrades one arrow. A ghost and a joker keep the no-dead-end guarantee;
   * a bomb peels its neighbours' layers out of their order and does not, so
   * the dense generator does not place one.
   */
  special?: "joker" | "ghost";
  /**
   * The playable cells, for a boss silhouette. Bodies are packed inside it;
   * the cells outside stay empty, and exit rays cross them like any gap.
   */
  mask?: Cell[];
}

const DIRS: Dir[] = ["up", "down", "left", "right"];
/** How far past `maxBody` a tail may grow to close a gap (step 2c). */
const TAIL_GROWTH = 4;
const OPPOSITE: Record<Dir, Dir> = {
  up: "down",
  down: "up",
  left: "right",
  right: "left",
};

interface Body {
  path: Cell[];
  dir: Dir;
}

function directionOf(from: Cell, to: Cell): Dir {
  if (to.col > from.col) return "right";
  if (to.col < from.col) return "left";
  return to.row > from.row ? "down" : "up";
}

function bodyFrom(path: Cell[]): Body {
  return { path, dir: directionOf(path[path.length - 2]!, path[path.length - 1]!) };
}

export function generateDense(options: DenseOptions): RawLevel | null {
  const random = mulberry32(options.seed);
  const pick = <T>(items: T[]): T => items[Math.floor(random() * items.length)]!;
  const inBounds = (cell: Cell): boolean =>
    cell.col >= 0 && cell.col < options.cols && cell.row >= 0 && cell.row < options.rows;

  const playable = options.mask ? new Set(options.mask.map(cellKey)) : null;
  const packable = (cell: Cell): boolean =>
    inBounds(cell) && (!playable || playable.has(cellKey(cell)));

  // 1. Pack.
  const owner = new Map<string, number>();
  const bodies: (Body | null)[] = [];
  const cells: Cell[] = [];
  for (let row = 0; row < options.rows; row += 1) {
    for (let col = 0; col < options.cols; col += 1) {
      if (packable({ col, row })) cells.push({ col, row });
    }
  }
  for (let index = cells.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [cells[index], cells[swap]] = [cells[swap]!, cells[index]!];
  }

  const target = Math.floor(options.fill * cells.length);
  let covered = 0;
  for (const start of cells) {
    if (covered >= target) break;
    if (owner.has(cellKey(start))) continue;
    const length =
      options.minBody + Math.floor(random() * (options.maxBody - options.minBody + 1));
    const path: Cell[] = [start];
    const used = new Set([cellKey(start)]);
    let heading = pick(DIRS);
    while (path.length < length) {
      const tail = path[path.length - 1]!;
      const free = (dir: Dir): boolean => {
        const next = step(tail, dir);
        return packable(next) && !owner.has(cellKey(next)) && !used.has(cellKey(next));
      };
      const turns = DIRS.filter(
        (dir) => dir !== heading && dir !== OPPOSITE[heading] && free(dir),
      );
      const turn = path.length > 1 && random() < options.bendRate && turns.length > 0;
      const dir = turn
        ? pick(turns)
        : free(heading)
          ? heading
          : turns.length > 0
            ? pick(turns)
            : null;
      if (!dir) break;
      const next = step(tail, dir);
      path.push(next);
      used.add(cellKey(next));
      heading = dir;
    }
    if (path.length < 2) continue;
    const index = bodies.length;
    bodies.push(bodyFrom(path));
    for (const cell of path) owner.set(cellKey(cell), index);
    covered += path.length;
  }

  // 2. Peel forwards, breaking cycles as they come.
  // A body is never its own obstacle (DESIGN.md 1.4): only other arrows block.
  const rayClear = (body: Body, self?: number): boolean => {
    let cell = step(body.path[body.path.length - 1]!, body.dir);
    while (inBounds(cell)) {
      const hit = owner.get(cellKey(cell));
      if (hit !== undefined && hit !== self) return false;
      cell = step(cell, body.dir);
    }
    return true;
  };
  const remove = (index: number): void => {
    for (const cell of bodies[index]!.path) owner.delete(cellKey(cell));
  };

  const order: number[] = [];
  const live = new Set(bodies.map((_, index) => index));
  while (live.size > 0) {
    const free = [...live].filter((index) => rayClear(bodies[index]!, index));
    if (free.length > 0) {
      const next = pick(free);
      order.push(next);
      live.delete(next);
      remove(next);
      continue;
    }
    // A cycle: turn a stuck arrow round if that frees it, else take one out.
    const stuck = [...live];
    const turnable = stuck.filter((index) =>
      rayClear(bodyFrom([...bodies[index]!.path].reverse()), index),
    );
    if (turnable.length > 0) {
      const index = pick(turnable);
      bodies[index] = bodyFrom([...bodies[index]!.path].reverse());
    } else {
      const index = pick(stuck);
      remove(index);
      bodies[index] = null;
      live.delete(index);
    }
  }

  // 2b. Refill the holes the cycles left. A new body fits into the order
  // when everything on its exit ray fires before everything whose exit ray
  // it would sit across.
  for (const index of order) {
    for (const cell of bodies[index]!.path) owner.set(cellKey(cell), index);
  }
  const rayCells = (body: Body): Cell[] => {
    const ray: Cell[] = [];
    let cell = step(body.path[body.path.length - 1]!, body.dir);
    while (inBounds(cell)) {
      ray.push(cell);
      cell = step(cell, body.dir);
    }
    return ray;
  };
  for (let pass = 0; pass < 3; pass += 1) {
    const holes = cells.filter((cell) => !owner.has(cellKey(cell)));
    for (const start of holes) {
      if (owner.has(cellKey(start))) continue;
      const length =
        options.minBody + Math.floor(random() * (options.maxBody - options.minBody + 1));
      const path: Cell[] = [start];
      const used = new Set([cellKey(start)]);
      let heading = pick(DIRS);
      while (path.length < length) {
        const tail = path[path.length - 1]!;
        const free = (dir: Dir): boolean => {
          const next = step(tail, dir);
          return packable(next) && !owner.has(cellKey(next)) && !used.has(cellKey(next));
        };
        const options2 = DIRS.filter((dir) => dir !== OPPOSITE[heading] && free(dir));
        if (options2.length === 0) break;
        const dir =
          free(heading) && !(random() < options.bendRate) ? heading : pick(options2);
        const next = step(tail, dir);
        path.push(next);
        used.add(cellKey(next));
        heading = dir;
      }
      if (path.length < 2) continue;

      const position = new Map(order.map((index, at) => [index, at] as const));
      for (const candidate of [bodyFrom(path), bodyFrom([...path].reverse())]) {
        let before = -1;
        for (const cell of rayCells(candidate)) {
          const hit = owner.get(cellKey(cell));
          if (hit !== undefined) before = Math.max(before, position.get(hit)!);
        }
        const bodyKeys = new Set(candidate.path.map(cellKey));
        let after = order.length;
        for (const index of order) {
          if (rayCells(bodies[index]!).some((cell) => bodyKeys.has(cellKey(cell)))) {
            after = Math.min(after, position.get(index)!);
          }
        }
        if (before < after) {
          const index = bodies.length;
          bodies.push(candidate);
          order.splice(before + 1, 0, index);
          for (const cell of candidate.path) owner.set(cellKey(cell), index);
          break;
        }
      }
    }
  }

  // 2c. Close the last gaps by growing tails. A tail never moves a head or a
  // ray, so a hole can join the body whose tail it touches as long as every
  // arrow whose ray crosses the hole still fires after that body — the order
  // stays a peel order, and the board stays acyclic. Repeated, a gap a few
  // cells long is eaten from its end.
  const crossing = new Map<string, number[]>();
  for (const index of order) {
    for (const cell of rayCells(bodies[index]!)) {
      const key = cellKey(cell);
      const list = crossing.get(key) ?? [];
      list.push(index);
      crossing.set(key, list);
    }
  }
  const tailLimit = options.maxBody + TAIL_GROWTH;
  for (let grown = true; grown;) {
    grown = false;
    const position = new Map(order.map((index, at) => [index, at] as const));
    for (const hole of cells) {
      const holeKey = cellKey(hole);
      if (owner.has(holeKey)) continue;
      const crossers = crossing.get(holeKey) ?? [];
      for (const dir of DIRS) {
        const index = owner.get(cellKey(step(hole, dir)));
        if (index === undefined) continue;
        const body = bodies[index]!;
        if (cellKey(body.path[0]!) !== cellKey(step(hole, dir))) continue;
        if (body.path.length >= tailLimit) continue;
        const at = position.get(index)!;
        if (crossers.some((other) => other !== index && position.get(other)! < at)) continue;
        body.path.unshift(hole);
        owner.set(holeKey, index);
        grown = true;
        break;
      }
    }
  }

  // 3. Frame, then the witness that fills it.
  interface Unit {
    side: Side;
    start: number;
    span: number;
    open: boolean;
    stack: Color[];
  }
  const units: Unit[] = [];
  const unitAt = new Map<string, Unit>();
  for (const side of ["top", "right", "bottom", "left"] as Side[]) {
    const lanes = laneCountOn(side, options.cols, options.rows);
    for (let lane = 0; lane < lanes;) {
      const room = lanes - lane;
      const span =
        room > 1 && random() < options.wideRate
          ? 2 + Math.floor(random() * (Math.min(options.maxSpan, room) - 1))
          : 1;
      const unit = {
        side,
        start: lane,
        span,
        open: random() < options.openRate,
        stack: [],
      };
      units.push(unit);
      for (let offset = 0; offset < span; offset += 1)
        unitAt.set(`${side}:${lane + offset}`, unit);
      lane += span;
    }
  }

  const unitOf = (index: number): Unit => {
    const body = bodies[index]!;
    const probe: Arrow = { id: "", color: "", dir: body.dir, path: body.path };
    return unitAt.get(`${sideOf(body.dir)}:${laneOf(probe)}`)!;
  };

  // 3b. Re-pick the firing order for colour pressure. The bodies form an
  // acyclic board now, so any free arrow may go next; preferring the block
  // with the most free arrows aimed at it means a layer is peeled while its
  // rivals are already in reach, and the player has to pick by colour.
  // Who sits on whose exit ray on the full board, before anything fires.
  const blockersOf = new Map<number, number[]>();
  for (const index of order) {
    const found = new Set<number>();
    for (const cell of rayCells(bodies[index]!)) {
      const hit = owner.get(cellKey(cell));
      if (hit !== undefined && hit !== index) found.add(hit);
    }
    blockersOf.set(index, [...found]);
  }

  const pressured: number[] = [];
  const pending = new Set(order);
  while (pending.size > 0) {
    const free = [...pending].filter((index) => rayClear(bodies[index]!, index));
    let next = pick(free);
    if (random() < options.pressure) {
      const count = new Map<Unit, number>();
      for (const index of free) {
        const unit = unitOf(index);
        if (!unit.open) count.set(unit, (count.get(unit) ?? 0) + 1);
      }
      // Fire where the fewest rivals wait: the crowded blocks keep their
      // rivals on the board longer, so more wrong-colour shots stay in reach.
      const counts = free.map((index) => count.get(unitOf(index)) ?? 0);
      const fewest = Math.min(...counts.map((value) => (value === 0 ? Infinity : value)));
      const lonely = free.filter((_, at) => counts[at] === 0 || counts[at] === fewest);
      if (lonely.length > 0) next = pick(lonely);
    }
    pressured.push(next);
    pending.delete(next);
    remove(next);
  }

  // 3c. Colours, chosen so that no order of play can dead-end the board.
  //
  // The rule that makes this work: an arrow never matches a layer it could
  // be facing, other than its own. Then each block's layers can only be
  // peeled by the arrows the witness peels them with, in that order, and in
  // any reachable position the first witness arrow still on the board is a
  // legal shot — every one before it is gone, so its ray is clear and its
  // block is showing exactly its layer (or is gone, for one that flies off).
  // So the board can always be finished, and that arrow is also the hint.
  //
  // "Could be facing" is bounded below by what must already be gone whenever
  // the arrow's ray is clear: its blockers, everything they in turn wait for,
  // and the earlier layers of the blocks those wait on.
  const count = pressured.length;
  const at = new Map(pressured.map((index, position) => [index, position] as const));
  interface Role {
    unit: Unit;
    /** Witness positions of the unit's peelers, in layer order. */
    layer: number | null;
  }
  const roles: (Role | null)[] = [];
  const peelers = new Map<Unit, number[]>();
  pressured.forEach((index, position) => {
    const unit = unitOf(index);
    if (unit.open) {
      roles.push(null);
      return;
    }
    const list = peelers.get(unit) ?? [];
    if (list.length < options.maxLayers) {
      roles.push({ unit, layer: list.length });
      list.push(position);
      peelers.set(unit, list);
    } else roles.push({ unit, layer: null });
  });

  const peelerPositions = roles.flatMap((role, position) =>
    role && role.layer !== null ? [position] : [],
  );
  let ghost = -1;
  if (options.special === "ghost" && peelerPositions.length > 0) {
    // A ghost flies through other arrows, so nothing has to go first.
    ghost = pick(peelerPositions);
    blockersOf.set(pressured[ghost]!, []);
  }

  // before[p][q] = 1 when the arrow at witness position q is necessarily gone
  // before the one at p can fire.
  const before: Uint8Array[] = [];
  const mustBeGoneWhenFree: Uint8Array[] = [];
  const absorb = (into: Uint8Array, position: number): void => {
    into[position] = 1;
    const closure = before[position]!;
    for (let q = 0; q < count; q += 1) if (closure[q]) into[q] = 1;
  };
  pressured.forEach((index, position) => {
    const free = new Uint8Array(count);
    for (const blocker of blockersOf.get(index)!) absorb(free, at.get(blocker)!);
    mustBeGoneWhenFree.push(free);

    const fire = free.slice();
    const role = roles[position];
    if (role) {
      const list = peelers.get(role.unit)!;
      const previous = role.layer === null ? list[list.length - 1] : list[role.layer - 1];
      if (previous !== undefined) absorb(fire, previous);
    }
    before.push(fire);
  });

  // The first layer of its block that can still be on top when an arrow is free.
  const reachedAt = roles.map((role, position) => {
    if (!role) return 0;
    let reached = 0;
    peelers.get(role.unit)!.forEach((peeler, layer) => {
      if (mustBeGoneWhenFree[position]![peeler]) reached = Math.max(reached, layer + 1);
    });
    return reached;
  });

  // A joker matches any colour, so it may only ever face its own layer.
  let joker = -1;
  if (options.special === "joker") {
    const safe = peelerPositions.filter(
      (position) => reachedAt[position] === roles[position]!.layer,
    );
    if (safe.length === 0) return null;
    joker = pick(safe);
  }

  const colourAt: Color[] = [];
  const arrows: Arrow[] = [];
  for (let position = 0; position < count; position += 1) {
    const body = bodies[pressured[position]!]!;
    const role = roles[position];
    let color = pick(options.palette);
    if (role) {
      const list = peelers.get(role.unit)!;
      const reached = reachedAt[position]!;
      const until = role.layer ?? list.length;
      const forbidden = new Set<Color>();
      for (let layer = reached; layer < until; layer += 1)
        forbidden.add(colourAt[list[layer]!]!);
      const allowed = options.palette.filter((candidate) => !forbidden.has(candidate));
      if (allowed.length === 0) return null;
      // Prefer a colour change from the layer above, so a stack reads as one.
      const above = role.layer ? colourAt[list[role.layer - 1]!] : undefined;
      const contrasting = allowed.filter((candidate) => candidate !== above);
      color = pick(
        contrasting.length > 0 && random() < options.contrast ? contrasting : allowed,
      );
      if (role.layer !== null) role.unit.stack.push(color);
    }
    colourAt.push(color);
    const arrow: Arrow = {
      id: arrowId(arrows.length),
      color,
      dir: body.dir,
      path: body.path,
    };
    if (position === joker) arrow.special = "joker";
    if (position === ghost) arrow.special = "ghost";
    arrows.push(arrow);
  }

  const blocks = units
    .filter((unit) => unit.stack.length > 0)
    .map((unit) => ({
      id: `${unit.side[0]}${unit.start}`,
      side: unit.side,
      start: unit.start,
      span: unit.span,
      // The witness fires in order, so the first layer laid is the first peeled.
      layers: unit.stack,
    }));
  if (blocks.length === 0) return null;

  const level: RawLevel = {
    id: options.id,
    cols: options.cols,
    rows: options.rows,
    palette: options.palette,
    hearts: options.hearts,
    // The shots the witness needs to clear every block.
    par: Math.max(...peelerPositions) + 1,
    ordered: true,
    arrows,
    blocks,
  };
  if (options.type === "timed") level.type = "timed";
  if (options.mask) level.maskRows = maskRowsOf(options.mask, options.cols, options.rows);
  return level;
}
