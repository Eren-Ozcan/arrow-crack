import type { GameState } from "@/engine/types";

/**
 * The hint on an ordered level: the first listed arrow still on the board,
 * which the generator guarantees is a legal shot (`LevelDef.ordered`). Kept
 * apart from the search so the main thread can use it without loading the
 * solver.
 */
export function orderedMove(state: GameState): string | null {
  const present = new Set(state.arrows.map((arrow) => arrow.id));
  return state.level.arrows.find((arrow) => present.has(arrow.id))?.id ?? null;
}
