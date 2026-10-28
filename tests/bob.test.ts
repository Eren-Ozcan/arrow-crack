import { describe, expect, it } from "vitest";
import { BOB_IDLE_MS, BOB_REST_MS, bobBurstOn } from "@/game/session";
import { BOB_PERIOD_MS } from "@/render/board-renderer";

const BURST = 2 * BOB_PERIOD_MS;

describe("idle bob bursts (ART.md 6)", () => {
  it("stays still while the player is playing", () => {
    expect(bobBurstOn(0)).toBe(false);
    expect(bobBurstOn(BOB_IDLE_MS - 1)).toBe(false);
  });

  it("swings twice once the board has gone untouched for ten seconds", () => {
    expect(BOB_IDLE_MS).toBe(10_000);
    expect(bobBurstOn(BOB_IDLE_MS)).toBe(true);
    expect(bobBurstOn(BOB_IDLE_MS + BURST - 1)).toBe(true);
    expect(bobBurstOn(BOB_IDLE_MS + BURST + 1)).toBe(false);
  });

  it("rests fifteen seconds between bursts, for as long as nobody touches it", () => {
    expect(BOB_REST_MS).toBe(15_000);
    const cycle = BURST + BOB_REST_MS;
    expect(bobBurstOn(BOB_IDLE_MS + BURST + BOB_REST_MS - 1)).toBe(false);
    expect(bobBurstOn(BOB_IDLE_MS + cycle + 100)).toBe(true);
    expect(bobBurstOn(BOB_IDLE_MS + cycle * 5 + 100)).toBe(true);
    expect(bobBurstOn(BOB_IDLE_MS + cycle * 5 + BURST + 100)).toBe(false);
  });
});
