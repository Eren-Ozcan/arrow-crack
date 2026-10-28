import { describe, expect, it } from "vitest";
import type { AdmobConsentInfo, AdOptions } from "@capacitor-community/admob";
import { AD_UNITS, AdMobDriver } from "@/services/admob-driver";
import type { AdMobLike } from "@/services/admob-driver";

type Consent = Pick<AdmobConsentInfo, "status" | "canRequestAds" | "isConsentFormAvailable"> & {
  privacyOptionsRequirementStatus?: string;
};

/**
 * A plugin that behaves like the 7.2.0 Android source: `showInterstitial()`
 * resolves before the ad closes, `showRewardVideoAd()` resolves only on a
 * reward, and the close arrives as an event the test fires by hand.
 */
function fakePlugin(
  options: {
    consent?: Consent;
    form?: Consent;
    noFill?: boolean;
    /** What `requestConsentInfo()` says after the privacy options form. */
    afterOptions?: Consent;
  } = {},
) {
  const listeners = new Map<string, () => void>();
  const calls: string[] = [];
  const loads: AdOptions[] = [];
  let rewardedSlot: string | null = null;
  let interstitialSlot = false;
  const info = (c: Consent): AdmobConsentInfo => c as AdmobConsentInfo;

  let optionsShown = false;
  const plugin: AdMobLike = {
    requestConsentInfo: async () => {
      calls.push("requestConsentInfo");
      if (optionsShown && options.afterOptions) return info(options.afterOptions);
      return info(
        options.consent ?? { status: "NOT_REQUIRED" as never, canRequestAds: true },
      );
    },
    showPrivacyOptionsForm: async () => {
      calls.push("showPrivacyOptionsForm");
      optionsShown = true;
    },
    showConsentForm: async () => {
      calls.push("showConsentForm");
      return info(options.form ?? { status: "OBTAINED" as never, canRequestAds: true });
    },
    initialize: async () => void calls.push("initialize"),
    prepareInterstitial: async (o) => {
      loads.push(o);
      if (options.noFill === true) throw new Error("no fill");
      interstitialSlot = true;
    },
    showInterstitial: async () => {
      if (!interstitialSlot) throw new Error("not prepared");
      calls.push("showInterstitial");
    },
    prepareRewardVideoAd: async (o) => {
      loads.push(o);
      if (options.noFill === true) throw new Error("no fill");
      rewardedSlot = o.adId;
    },
    showRewardVideoAd: () => {
      if (rewardedSlot === null) return Promise.reject(new Error("not prepared"));
      calls.push(`showRewarded:${rewardedSlot}`);
      return new Promise(() => undefined);
    },
    addListener: async (event, listener) => {
      listeners.set(event, listener);
      return { remove: async () => void listeners.delete(event) };
    },
  };

  const emit = (event: string): void => listeners.get(event)?.();
  return { plugin, calls, loads, emit };
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
const noWait = (): Promise<void> => Promise.resolve();

async function ready(
  fake: ReturnType<typeof fakePlugin>,
  live = false,
): Promise<AdMobDriver> {
  const driver = new AdMobDriver(fake.plugin, { live, wait: noWait });
  await driver.prepare();
  await flush();
  return driver;
}

describe("AdMob driver — consent before init (ADS.md 2.4)", () => {
  it("asks for consent info, then initialises", async () => {
    const fake = fakePlugin();
    expect(await new AdMobDriver(fake.plugin, { live: false }).prepare()).toBe(true);
    expect(fake.calls.slice(0, 2)).toEqual(["requestConsentInfo", "initialize"]);
  });

  it("shows the Google form only when it is required and available", async () => {
    const fake = fakePlugin({
      consent: {
        status: "REQUIRED" as never,
        isConsentFormAvailable: true,
        canRequestAds: false,
      },
    });
    await new AdMobDriver(fake.plugin, { live: false }).prepare();
    expect(fake.calls.slice(0, 3)).toEqual([
      "requestConsentInfo",
      "showConsentForm",
      "initialize",
    ]);
  });

  it("runs without ads, and never initialises, when consent says no", async () => {
    const fake = fakePlugin({
      consent: {
        status: "REQUIRED" as never,
        isConsentFormAvailable: true,
        canRequestAds: false,
      },
      form: { status: "REQUIRED" as never, canRequestAds: false },
    });
    expect(await new AdMobDriver(fake.plugin, { live: false }).prepare()).toBe(false);
    expect(fake.calls).not.toContain("initialize");
  });

  it("treats a consent call that throws as no ads", async () => {
    const fake = fakePlugin();
    fake.plugin.requestConsentInfo = () => Promise.reject(new Error("offline"));
    expect(await new AdMobDriver(fake.plugin, { live: false }).prepare()).toBe(false);
  });
});

describe("AdMob driver — privacy options (ADS.md 2.4)", () => {
  it("asks for the Settings row only when the consent answer requires it", async () => {
    expect((await ready(fakePlugin())).privacyOptionsRequired()).toBe(false);
    const eea = fakePlugin({
      consent: {
        status: "OBTAINED" as never,
        canRequestAds: true,
        privacyOptionsRequirementStatus: "REQUIRED",
      },
    });
    expect((await ready(eea)).privacyOptionsRequired()).toBe(true);
  });

  it("shows the form and answers the consent it leaves behind", async () => {
    const fake = fakePlugin({
      consent: {
        status: "OBTAINED" as never,
        canRequestAds: true,
        privacyOptionsRequirementStatus: "REQUIRED",
      },
      afterOptions: {
        status: "OBTAINED" as never,
        canRequestAds: false,
        privacyOptionsRequirementStatus: "REQUIRED",
      },
    });
    const driver = await ready(fake);
    expect(await driver.showPrivacyOptions()).toBe(false);
    expect(fake.calls).toContain("showPrivacyOptionsForm");
  });
});

describe("AdMob driver — test units unless live (ADS.md 4)", () => {
  it("asks for Google's test ads in any build that is not a release", async () => {
    const fake = fakePlugin();
    await ready(fake);
    expect(fake.loads.length).toBeGreaterThan(0);
    expect(fake.loads.every((o) => o.isTesting === true)).toBe(true);
  });

  it("asks for the real units in a release build", async () => {
    const fake = fakePlugin();
    await ready(fake, true);
    expect(fake.loads.every((o) => o.isTesting === false)).toBe(true);
    expect(fake.loads.map((o) => o.adId)).toEqual([AD_UNITS.interstitial, AD_UNITS.hint]);
  });
});

describe("AdMob driver — interstitial", () => {
  it("resolves when the ad closes, not when it is handed to the SDK", async () => {
    const fake = fakePlugin();
    const driver = await ready(fake);
    let result: string | null = null;
    const show = driver.showInterstitial().then((r) => (result = r));
    await flush();
    expect(result).toBeNull();
    fake.emit("interstitialAdDismissed");
    await show;
    expect(result).toBe("shown");
  });

  it("does not wait for a load the player would sit through", async () => {
    const fake = fakePlugin({ noFill: true });
    const driver = await ready(fake);
    expect(await driver.showInterstitial()).toBe("unavailable");
  });

  it("reports a failed show as unavailable", async () => {
    const fake = fakePlugin();
    const driver = await ready(fake);
    const show = driver.showInterstitial();
    await flush();
    fake.emit("interstitialAdFailedToShow");
    expect(await show).toBe("unavailable");
  });

  it("loads the next one after a show, since a shown ad cannot be shown again", async () => {
    const fake = fakePlugin();
    const driver = await ready(fake);
    const show = driver.showInterstitial();
    await flush();
    fake.emit("interstitialAdDismissed");
    await show;
    await flush();
    expect(fake.loads.filter((o) => o.adId === AD_UNITS.interstitial)).toHaveLength(2);
  });
});

describe("AdMob driver — rewarded", () => {
  it("is rewarded only when the reward event came before the close", async () => {
    const fake = fakePlugin();
    const driver = await ready(fake);
    const show = driver.showRewarded("hint");
    await flush();
    fake.emit("onRewardedVideoAdReward");
    fake.emit("onRewardedVideoAdDismissed");
    expect(await show).toBe("rewarded");
  });

  it("is a dismissal when the player closes it early", async () => {
    const fake = fakePlugin();
    const driver = await ready(fake);
    const show = driver.showRewarded("hint");
    await flush();
    fake.emit("onRewardedVideoAdDismissed");
    expect(await show).toBe("dismissed");
  });

  it("still counts a reward reported just after the close", async () => {
    const fake = fakePlugin();
    let releaseWait = (): void => undefined;
    const driver = new AdMobDriver(fake.plugin, {
      live: false,
      wait: () => new Promise<void>((resolve) => (releaseWait = resolve)),
    });
    await driver.prepare();
    await flush();
    const show = driver.showRewarded("hint");
    await flush();
    fake.emit("onRewardedVideoAdDismissed");
    fake.emit("onRewardedVideoAdReward");
    releaseWait();
    expect(await show).toBe("rewarded");
  });

  it("loads the placement's own unit when another one holds the slot", async () => {
    const fake = fakePlugin();
    const driver = await ready(fake);
    const show = driver.showRewarded("timed_continue");
    await flush();
    expect(fake.calls).toContain(`showRewarded:${AD_UNITS.continue}`);
    fake.emit("onRewardedVideoAdDismissed");
    await show;
  });

  it("is unavailable when its unit has no fill", async () => {
    const fake = fakePlugin({ noFill: true });
    const driver = await ready(fake);
    expect(await driver.showRewarded("skip_level")).toBe("unavailable");
  });
});
