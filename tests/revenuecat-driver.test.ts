import { describe, expect, it } from "vitest";
import { IapService } from "@/services/iap";
import {
  ADS_REMOVED_ENTITLEMENT,
  REVENUECAT_API_KEY,
  RevenueCatDriver,
} from "@/services/revenuecat-driver";
import type { CustomerInfoLike, PackageLike, PurchasesLike } from "@/services/revenuecat-driver";

const REMOVE_ADS: PackageLike = {
  identifier: "$rc_lifetime",
  product: { identifier: "remove_ads", price: 149.99, priceString: "₺149,99", currencyCode: "TRY" },
};
const HINT_PACK: PackageLike = {
  identifier: "hint_pack",
  product: { identifier: "hint_pack", price: 1.99, priceString: "$1.99", currencyCode: "USD" },
};

function info(entitled: boolean): CustomerInfoLike {
  return { entitlements: { active: entitled ? { [ADS_REMOVED_ENTITLEMENT]: {} } : {} } };
}

/**
 * A plugin shaped like `@revenuecat/purchases-capacitor` 11.3: purchases
 * reject with a `code` string on cancel or on an already-owned product.
 */
function fakePlugin(
  options: {
    entitled?: boolean;
    packages?: PackageLike[] | null;
    purchaseError?: { code: string };
    offeringsFail?: boolean;
  } = {},
) {
  const calls: string[] = [];
  let entitled = options.entitled ?? false;
  const plugin: PurchasesLike = {
    configure: async ({ apiKey }) => {
      calls.push(`configure:${apiKey}`);
    },
    getOfferings: async () => {
      calls.push("offerings");
      if (options.offeringsFail) throw new Error("offline");
      const packs = options.packages === undefined ? [REMOVE_ADS, HINT_PACK] : options.packages;
      return { current: packs === null ? null : { availablePackages: packs } };
    },
    purchasePackage: async ({ aPackage }) => {
      calls.push(`buy:${(aPackage as PackageLike).identifier}`);
      if (options.purchaseError) throw options.purchaseError;
      if ((aPackage as PackageLike).identifier === REMOVE_ADS.identifier) entitled = true;
      return { customerInfo: info(entitled) };
    },
    restorePurchases: async () => {
      calls.push("restore");
      return { customerInfo: info(entitled) };
    },
    getCustomerInfo: async () => {
      calls.push("customer");
      return { customerInfo: info(entitled) };
    },
  };
  return { plugin, calls };
}

describe("RevenueCatDriver", () => {
  it("configures once with the public key and reads what the account owns", async () => {
    const { plugin, calls } = fakePlugin({ entitled: true });
    const driver = new RevenueCatDriver(plugin);
    expect(await driver.prepare()).toEqual(["remove_ads"]);
    await driver.restore();
    expect(calls.filter((c) => c.startsWith("configure"))).toEqual([
      `configure:${REVENUECAT_API_KEY}`,
    ]);
  });

  it("gives the store's own price text and none before the store answered", async () => {
    const driver = new RevenueCatDriver(fakePlugin().plugin);
    expect(driver.priceLabel("remove_ads")).toBeNull();
    await driver.prepare();
    expect(driver.priceLabel("remove_ads")).toBe("₺149,99");
    expect(driver.priceLabel("hint_pack")).toBe("$1.99");
  });

  it("still reports ownership when the offering cannot load", async () => {
    const driver = new RevenueCatDriver(fakePlugin({ entitled: true, offeringsFail: true }).plugin);
    expect(await driver.prepare()).toEqual(["remove_ads"]);
    expect(driver.priceLabel("remove_ads")).toBeNull();
  });

  it("buys the mapped package and reports its price and currency", async () => {
    const { plugin, calls } = fakePlugin();
    const driver = new RevenueCatDriver(plugin);
    await driver.prepare();
    expect(await driver.purchase("remove_ads")).toEqual({
      status: "purchased",
      product: "remove_ads",
      price: 149.99,
      currency: "TRY",
    });
    expect(await driver.purchase("hint_pack")).toMatchObject({ product: "hint_pack" });
    expect(calls).toContain("buy:$rc_lifetime");
    expect(calls).toContain("buy:hint_pack");
  });

  it("loads the offering on demand when prepare never reached it", async () => {
    const { plugin, calls } = fakePlugin();
    const driver = new RevenueCatDriver(plugin);
    expect((await driver.purchase("remove_ads")).status).toBe("purchased");
    expect(calls).toContain("offerings");
  });

  it("is unavailable when the offering has no such package", async () => {
    const driver = new RevenueCatDriver(fakePlugin({ packages: null }).plugin);
    expect(await driver.purchase("remove_ads")).toEqual({ status: "unavailable" });
  });

  it("answers a cancel as cancelled, not as an error", async () => {
    const driver = new RevenueCatDriver(fakePlugin({ purchaseError: { code: "1" } }).plugin);
    expect(await driver.purchase("remove_ads")).toEqual({ status: "cancelled" });
  });

  it("answers an already-owned remove_ads as owned, never as a purchase", async () => {
    const driver = new RevenueCatDriver(fakePlugin({ purchaseError: { code: "6" } }).plugin);
    expect(await driver.purchase("remove_ads")).toEqual({ status: "owned" });
  });

  it("answers any other rejection as unavailable", async () => {
    const driver = new RevenueCatDriver(fakePlugin({ purchaseError: { code: "2" } }).plugin);
    expect(await driver.purchase("remove_ads")).toEqual({ status: "unavailable" });
    const consumable = new RevenueCatDriver(fakePlugin({ purchaseError: { code: "6" } }).plugin);
    expect(await consumable.purchase("hint_pack")).toEqual({ status: "unavailable" });
  });

  it("retries a configure that failed", async () => {
    const { plugin } = fakePlugin();
    let fails = 1;
    const configure = plugin.configure;
    plugin.configure = async (options) => {
      if (fails-- > 0) throw new Error("not yet");
      return configure(options);
    };
    const driver = new RevenueCatDriver(plugin);
    await expect(driver.prepare()).rejects.toThrow("not yet");
    expect(await driver.prepare()).toEqual([]);
  });
});

describe("IapService over RevenueCat", () => {
  it("removes ads after an owned answer without logging a purchase", async () => {
    const logged: string[] = [];
    const iap = new IapService({
      driver: new RevenueCatDriver(fakePlugin({ purchaseError: { code: "6" } }).plugin),
      onPurchase: (result) => logged.push(result.product),
    });
    await iap.prepare();
    expect(iap.adsRemoved()).toBe(false);
    await iap.purchase("remove_ads");
    expect(iap.adsRemoved()).toBe(true);
    expect(logged).toEqual([]);
  });

  it("passes the store price through and null with no store", async () => {
    const iap = new IapService({ driver: new RevenueCatDriver(fakePlugin().plugin) });
    await iap.prepare();
    expect(iap.priceLabel("remove_ads")).toBe("₺149,99");
    expect(new IapService().priceLabel("remove_ads")).toBeNull();
  });

  it("offers a product only once the store has priced it", async () => {
    const iap = new IapService({ driver: new RevenueCatDriver(fakePlugin().plugin) });
    expect(iap.canBuy("hint_pack")).toBe(false);
    await iap.prepare();
    expect(iap.canBuy("hint_pack")).toBe(true);
    expect(iap.canBuy("remove_ads")).toBe(true);

    const offline = new IapService({
      driver: new RevenueCatDriver(fakePlugin({ offeringsFail: true }).plugin),
    });
    await offline.prepare();
    expect(offline.canBuy("hint_pack")).toBe(false);
    expect(offline.canBuy("remove_ads")).toBe(false);
  });

  it("restores the entitlement after a reinstall", async () => {
    const iap = new IapService({ driver: new RevenueCatDriver(fakePlugin({ entitled: true }).plugin) });
    expect(await iap.restore()).toEqual(["remove_ads"]);
    expect(iap.adsRemoved()).toBe(true);
  });
});
