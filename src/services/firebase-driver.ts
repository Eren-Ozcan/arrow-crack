import type { AnalyticsDriver, EventName } from "./analytics";

/**
 * The Firebase side of `AnalyticsDriver` (`TELEMETRY.md` 2.1), written
 * against `@capacitor-firebase/analytics` 7.5.
 *
 * Collection is off in the Android manifest
 * (`firebase_analytics_collection_enabled`), so nothing is sent before the
 * consent flow answers; `setEnabled` is what turns it on, and turns it back
 * off for a player who later refuses, since Firebase remembers the last
 * answer across launches.
 *
 * `main.ts` reaches the native plugin through `registerPlugin` rather than
 * the package's own entry point: the entry point carries a web
 * implementation that imports the Firebase JS SDK, which the game neither
 * needs nor ships (the browser has no driver at all).
 */
export interface FirebaseAnalyticsLike {
  setEnabled(options: { enabled: boolean }): Promise<void>;
  logEvent(options: { name: string; params?: Record<string, string | number> }): Promise<void>;
}

export class FirebaseAnalyticsDriver implements AnalyticsDriver {
  #plugin: FirebaseAnalyticsLike;

  constructor(plugin: FirebaseAnalyticsLike) {
    this.#plugin = plugin;
  }

  setEnabled(enabled: boolean): Promise<void> {
    return this.#plugin.setEnabled({ enabled });
  }

  log(name: EventName, params: Record<string, string | number>): Promise<void> {
    return this.#plugin.logEvent({ name, params });
  }
}
