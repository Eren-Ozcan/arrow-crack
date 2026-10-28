import { describe, expect, it } from "vitest";
import { Analytics } from "@/services/analytics";
import { FirebaseAnalyticsDriver } from "@/services/firebase-driver";
import type { FirebaseAnalyticsLike } from "@/services/firebase-driver";

function fakePlugin() {
  const calls: unknown[] = [];
  const plugin: FirebaseAnalyticsLike = {
    setEnabled: async (options) => {
      calls.push(["enabled", options.enabled]);
    },
    logEvent: async (options) => {
      calls.push(["event", options.name, options.params]);
    },
  };
  return { plugin, calls };
}

describe("FirebaseAnalyticsDriver", () => {
  it("sends nothing before consent and the event with its band after", async () => {
    const { plugin, calls } = fakePlugin();
    const analytics = new Analytics({ driver: new FirebaseAnalyticsDriver(plugin) });
    analytics.log({ name: "level_quit", level_id: 12, shots_fired: 3, mistakes: 1 });
    expect(calls).toEqual([]);

    analytics.setConsent(true);
    analytics.log({ name: "level_quit", level_id: 12, shots_fired: 3, mistakes: 1 });
    await Promise.resolve();
    expect(calls).toEqual([
      ["enabled", true],
      ["event", "level_quit", { level_id: 12, shots_fired: 3, mistakes: 1, level_band: "1-30" }],
    ]);
  });

  it("turns collection off for a refusal, which Firebase would otherwise remember", () => {
    const { plugin, calls } = fakePlugin();
    new Analytics({ driver: new FirebaseAnalyticsDriver(plugin) }).setConsent(false);
    expect(calls).toEqual([["enabled", false]]);
  });
});
