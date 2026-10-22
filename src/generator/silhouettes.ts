/**
 * The boss silhouettes (DESIGN.md 1.10): pictures a boss board is packed
 * into, drawn as predicates rather than as cell art so one shape serves every
 * board size from 12 columns to 24.
 *
 * Each shape lives in the box [-1, 1] x [-1, 1], y pointing down, and names
 * the height-to-width ratio it wants; the board is cut to that ratio so a
 * heart is not stretched into an egg. Pure, like the rest of the generator.
 */
import type { Cell } from "@/engine/types";

export interface Silhouette {
  name: string;
  /** Rows per column the picture wants. */
  aspect: number;
  inside: (x: number, y: number) => boolean;
}

type Point = [number, number];

function inPolygon(points: Point[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const [xi, yi] = points[i]!;
    const [xj, yj] = points[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function starPoints(tips: number, outer: number, inner: number): Point[] {
  const points: Point[] = [];
  for (let index = 0; index < tips * 2; index += 1) {
    const radius = index % 2 === 0 ? outer : inner;
    const angle = -Math.PI / 2 + (index * Math.PI) / tips;
    points.push([radius * Math.cos(angle), radius * Math.sin(angle) + 0.12]);
  }
  return points;
}

const STAR = starPoints(5, 1, 0.55);
const HEXAGON: Point[] = [0, 1, 2, 3, 4, 5].map((index) => {
  const angle = (index * Math.PI) / 3;
  return [Math.cos(angle), Math.sin(angle) / 0.87] as Point;
});
const ARROW: Point[] = [
  [0, -1],
  [1, -0.15],
  [0.5, -0.15],
  [0.5, 1],
  [-0.5, 1],
  [-0.5, -0.15],
  [-1, -0.15],
];
const TREE: Point[] = [
  [0, -1],
  [0.6, -0.45],
  [0.35, -0.45],
  [0.8, 0.15],
  [0.5, 0.15],
  [1, 0.7],
  [0.25, 0.7],
  [0.25, 1],
  [-0.25, 1],
  [-0.25, 0.7],
  [-1, 0.7],
  [-0.5, 0.15],
  [-0.8, 0.15],
  [-0.35, -0.45],
  [-0.6, -0.45],
];
const HOUSE: Point[] = [
  [0, -1],
  [1, -0.15],
  [0.8, -0.15],
  [0.8, 1],
  [-0.8, 1],
  [-0.8, -0.15],
  [-1, -0.15],
];

export const SILHOUETTES: Silhouette[] = [
  {
    name: "heart",
    aspect: 1.2,
    inside: (x, y) => {
      // The classic implicit heart, fitted to the box.
      const u = x * 1.2;
      const v = -(y * 1.25 - 0.25);
      const base = u * u + v * v - 1;
      return base * base * base - u * u * v * v * v <= 0;
    },
  },
  { name: "star", aspect: 1.2, inside: (x, y) => inPolygon(STAR, x, y) },
  {
    name: "diamond",
    aspect: 1.42,
    inside: (x, y) => Math.abs(x) + Math.abs(y) <= 1.02,
  },
  {
    name: "ring",
    aspect: 1.25,
    inside: (x, y) => {
      const radius = Math.hypot(x, y);
      return radius <= 1.02 && radius >= 0.36;
    },
  },
  { name: "arrow", aspect: 1.4, inside: (x, y) => inPolygon(ARROW, x, y) },
  {
    name: "moon",
    aspect: 1.3,
    inside: (x, y) => Math.hypot(x, y) <= 1.02 && Math.hypot(x - 0.62, y - 0.12) > 0.68,
  },
  {
    name: "hourglass",
    aspect: 1.4,
    inside: (x, y) => Math.abs(x) <= Math.abs(y) * 0.85 + 0.22 && Math.abs(y) <= 1,
  },
  { name: "tree", aspect: 1.4, inside: (x, y) => inPolygon(TREE, x, y) },
  {
    name: "cross",
    aspect: 1.3,
    inside: (x, y) => Math.abs(x) <= 0.46 || Math.abs(y) <= 0.4,
  },
  { name: "house", aspect: 1.3, inside: (x, y) => inPolygon(HOUSE, x, y) },
  { name: "hexagon", aspect: 1.3, inside: (x, y) => inPolygon(HEXAGON, x, y) },
  {
    name: "butterfly",
    aspect: 1.25,
    inside: (x, y) =>
      // Two wings either side of a thin body.
      Math.abs(x) <= 0.1 ||
      (Math.abs(y) <= Math.abs(x) * 1.3 + 0.25 && Math.hypot(Math.abs(x) - 0.52, y) <= 0.7),
  },
];

/** The silhouette a boss level is drawn as: the list in turn, by boss number. */
export function silhouetteFor(bossNumber: number): Silhouette {
  return SILHOUETTES[bossNumber % SILHOUETTES.length]!;
}

/** The playable cells of a silhouette on a board of this size. */
export function maskOf(silhouette: Silhouette, cols: number, rows: number): Cell[] {
  const cells: Cell[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const x = ((col + 0.5) / cols) * 2 - 1;
      const y = ((row + 0.5) / rows) * 2 - 1;
      if (silhouette.inside(x, y)) cells.push({ col, row });
    }
  }
  return cells;
}

/** A mask as the `maskRows` strings a level file carries (`#` is playable). */
export function maskRowsOf(mask: readonly Cell[], cols: number, rows: number): string[] {
  const grid = Array.from({ length: rows }, () => Array<string>(cols).fill("."));
  for (const cell of mask) grid[cell.row]![cell.col] = "#";
  return grid.map((row) => row.join(""));
}
