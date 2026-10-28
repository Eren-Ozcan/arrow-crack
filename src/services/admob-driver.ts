import {
  AdmobConsentStatus,
  InterstitialAdPluginEvents,
  RewardAdPluginEvents,
} from "@capacitor-community/admob";
import type { AdmobConsentInfo, AdOptions } from "@capacitor-community/admob";
import type { AdDriver, AdResult, RewardedPlacement } from "./ads";

/**
 * The AdMob side of `AdDriver` (`ADS.md` 2.1), the only file that knows the
 * plugin's calls and events. `AdService` keeps the rules; this keeps the
 * plugin's quirks, read from its Android source (7.2.0) rather than from its
 * docs:
 *
 * - `showInterstitial()` resolves the moment the ad is handed to the SDK, not
 *   when it closes, so the result waits for the `Dismissed` event.
 * - `showRewardVideoAd()` resolves only when the reward is earned and never
 *   when the player closes the ad early, so the same goes for rewarded.
 * - The plugin holds one rewarded ad, not one per unit: loading the hint unit
 *   replaces a loaded continue. Loads are therefore serialised and the unit
 *   that is loaded is tracked here.
 * - A shown ad stays in the plugin's slot and cannot be shown twice, so each
 *   show forgets what was loaded and loads the next one in the background.
 */

/** Recorded in `ADS.md` 3, 2026-09-24. */
export const AD_UNITS = {
  interstitial: "ca-app-pub-9709993577664180/6022700980",
  continue: "ca-app-pub-9709993577664180/2765982253",
  hint: "ca-app-pub-9709993577664180/2490650083",
  skip: "ca-app-pub-9709993577664180/2083455976",
} as const;

/** The continue unit also serves the timed +30 s (`ADS.md` 3). */
const REWARDED_UNIT: Record<RewardedPlacement, string> = {
  continue: AD_UNITS.continue,
  timed_continue: AD_UNITS.continue,
  hint: AD_UNITS.hint,
  skip_level: AD_UNITS.skip,
};

/**
 * Some ad networks report the reward just after the close rather than just
 * before it; a dismissal waits this long for a late reward before it counts
 * as a dismissal.
 */
export const LATE_REWARD_MS = 500;

interface ListenerHandle {
  remove(): Promise<void>;
}

/**
 * The part of `AdMobPlugin` this driver calls. The plugin's `addListener` is
 * a set of overloads, one per event, which no single signature can match, so
 * the plugin is passed in through one cast at the call site in `main.ts`.
 */
export interface AdMobLike {
  requestConsentInfo(): Promise<AdmobConsentInfo>;
  showConsentForm(): Promise<AdmobConsentInfo>;
  showPrivacyOptionsForm(): Promise<void>;
  initialize(): Promise<void>;
  prepareInterstitial(options: AdOptions): Promise<unknown>;
  showInterstitial(): Promise<void>;
  prepareRewardVideoAd(options: AdOptions): Promise<unknown>;
  showRewardVideoAd(): Promise<unknown>;
  addListener(eventName: string, listener: () => void): Promise<ListenerHandle>;
}

export interface AdMobDriverOptions {
  /**
   * Real ad units only in a release build. Anything else asks the plugin for
   * Google's test units, so a debug build on the studio's own phone can never
   * click a live ad (`ADS.md` 4).
   */
  live: boolean;
  wait?: (ms: number) => Promise<void>;
}

type Settle = (result: AdResult) => void;

export class AdMobDriver implements AdDriver {
  #plugin: AdMobLike;
  #live: boolean;
  #wait: (ms: number) => Promise<void>;

  #interstitialLoaded = false;
  /** From the last consent answer: whether Settings must offer the form. */
  #privacyOptionsRequired = false;
  #interstitialLoad: Promise<void> | null = null;
  /** The unit sitting in the plugin's one rewarded slot, if any. */
  #rewardedUnit: string | null = null;
  #rewardedLoad: Promise<void> = Promise.resolve();

  /** The show now waiting on a plugin event; at most one (`AdService`). */
  #settle: Settle | null = null;
  #earned = false;

  constructor(plugin: AdMobLike, options: AdMobDriverOptions) {
    this.#plugin = plugin;
    this.#live = options.live;
    this.#wait =
      options.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  privacyOptionsRequired(): boolean {
    return this.#privacyOptionsRequired;
  }

  async showPrivacyOptions(): Promise<boolean> {
    await this.#plugin.showPrivacyOptionsForm();
    const info = await this.#plugin.requestConsentInfo();
    this.#notePrivacyOptions(info);
    return info.canRequestAds;
  }

  async prepare(): Promise<boolean> {
    if (!(await this.#consent())) return false;
    await this.#plugin.initialize();
    await this.#listen();
    this.#loadInterstitial();
    // The hint is the rewarded ad a player meets first and most often.
    this.#loadRewarded(REWARDED_UNIT.hint);
    return true;
  }

  /**
   * Never waits for a load: the player is on the way to the next level, and
   * an ad that is not ready is no ad this time (`ADS.md` 1.1).
   */
  async showInterstitial(): Promise<AdResult> {
    if (!this.#interstitialLoaded) {
      this.#loadInterstitial();
      return "unavailable";
    }
    this.#interstitialLoaded = false;
    const result = await this.#awaitEvent(() => this.#plugin.showInterstitial());
    this.#loadInterstitial();
    return result;
  }

  /** The player asked for this one, so it may wait for its own unit to load. */
  async showRewarded(placement: RewardedPlacement): Promise<AdResult> {
    const unit = REWARDED_UNIT[placement];
    if (this.#rewardedUnit !== unit) {
      this.#loadRewarded(unit);
      await this.#rewardedLoad;
      if (this.#rewardedUnit !== unit) return "unavailable";
    }
    this.#rewardedUnit = null;
    this.#earned = false;
    const result = await this.#awaitEvent(() => this.#plugin.showRewardVideoAd());
    this.#loadRewarded(unit);
    return result;
  }

  /**
   * `requestConsentInfo()`, then the Google form only when it is required and
   * available, and `canRequestAds` as the one answer (`ADS.md` 2.4). Any
   * failure is a game without ads.
   */
  async #consent(): Promise<boolean> {
    try {
      let info = await this.#plugin.requestConsentInfo();
      if (
        info.status === AdmobConsentStatus.REQUIRED &&
        info.isConsentFormAvailable === true
      ) {
        info = await this.#plugin.showConsentForm();
      }
      this.#notePrivacyOptions(info);
      return info.canRequestAds;
    } catch {
      return false;
    }
  }

  #notePrivacyOptions(info: AdmobConsentInfo): void {
    // The plugin declares the enum but does not export it from its root;
    // its value is this string (consent/privacy-options-requirement-status).
    this.#privacyOptionsRequired =
      (info.privacyOptionsRequirementStatus as string | undefined) === "REQUIRED";
  }

  async #listen(): Promise<void> {
    const on = (event: string, listener: () => void): Promise<ListenerHandle> =>
      this.#plugin.addListener(event, listener);
    await Promise.all([
      on(InterstitialAdPluginEvents.Dismissed, () => this.#finish("shown")),
      on(InterstitialAdPluginEvents.FailedToShow, () => this.#finish("unavailable")),
      on(RewardAdPluginEvents.Rewarded, () => {
        this.#earned = true;
      }),
      on(RewardAdPluginEvents.Dismissed, () => void this.#finishRewarded()),
      on(RewardAdPluginEvents.FailedToShow, () => this.#finish("unavailable")),
    ]);
  }

  async #finishRewarded(): Promise<void> {
    if (!this.#earned) await this.#wait(LATE_REWARD_MS);
    this.#finish(this.#earned ? "rewarded" : "dismissed");
  }

  #finish(result: AdResult): void {
    const settle = this.#settle;
    this.#settle = null;
    settle?.(result);
  }

  /**
   * Starts a show and resolves on the event that ends it. A call that throws
   * before anything is on screen (no ad in the slot) ends it too.
   */
  #awaitEvent(show: () => Promise<unknown>): Promise<AdResult> {
    return new Promise<AdResult>((resolve) => {
      this.#settle = resolve;
      show().catch(() => this.#finish("unavailable"));
    });
  }

  #options(adId: string): AdOptions {
    return { adId, isTesting: !this.#live };
  }

  #loadInterstitial(): void {
    if (this.#interstitialLoaded || this.#interstitialLoad !== null) return;
    this.#interstitialLoad = this.#plugin
      .prepareInterstitial(this.#options(AD_UNITS.interstitial))
      .then(
        () => {
          this.#interstitialLoaded = true;
        },
        () => undefined,
      )
      .finally(() => {
        this.#interstitialLoad = null;
      });
  }

  /**
   * Queued behind any load already running, so two units never race for the
   * one slot and the tracked unit is always the one the plugin holds.
   */
  #loadRewarded(unit: string): void {
    this.#rewardedLoad = this.#rewardedLoad.then(async () => {
      if (this.#rewardedUnit === unit) return;
      this.#rewardedUnit = null;
      try {
        await this.#plugin.prepareRewardVideoAd(this.#options(unit));
        this.#rewardedUnit = unit;
      } catch {
        // No fill or no network: the next show tries again.
      }
    });
  }
}
