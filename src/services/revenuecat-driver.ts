import type { IapDriver, ProductId, PurchaseResult } from "./iap";

/**
 * The RevenueCat side of `IapDriver` (`ADS.md` 2.5-2.7), the only file that
 * knows the plugin's calls. Written against `@revenuecat/purchases-capacitor`
 * 11.3 and its type definitions:
 *
 * - A cancelled purchase is a rejection, not a result; it carries
 *   `code === "1"` (`PURCHASE_CANCELLED_ERROR`). Anything else rejected is a
 *   store that could not be reached.
 * - `code === "6"` (`PRODUCT_ALREADY_PURCHASED_ERROR`) means the account owns
 *   `remove_ads` already, typically after a reinstall the player has not
 *   restored yet. It is answered as owned, never as a fresh purchase, so no
 *   `purchase` event is logged for money that did not change hands.
 * - What the account owns is read from the entitlement, not from the product
 *   list, so a refund that revokes it shows up on the next start.
 */

/** Recorded in `ADS.md` 2.7, 2026-09-24. Public by design; not a secret. */
export const REVENUECAT_API_KEY = "goog_YEotguBFGqcIheOVTZBdOVjpzix";

/** The entitlement `remove_ads` unlocks (`ADS.md` 2.7). */
export const ADS_REMOVED_ENTITLEMENT = "ads_removed";

/** The packages of the `default` offering (`ADS.md` 2.7). */
const PACKAGE_FOR: Record<ProductId, string> = {
  remove_ads: "$rc_lifetime",
  hint_pack: "hint_pack",
};

const CANCELLED = "1";
const ALREADY_OWNED = "6";

interface StoreProductLike {
  identifier: string;
  price: number;
  priceString: string;
  currencyCode: string;
}

export interface PackageLike {
  identifier: string;
  product: StoreProductLike;
}

export interface CustomerInfoLike {
  entitlements: { active: Record<string, unknown> };
}

/** The part of the `Purchases` plugin this driver calls. */
export interface PurchasesLike {
  configure(options: { apiKey: string }): Promise<void>;
  getOfferings(): Promise<{ current: { availablePackages: PackageLike[] } | null }>;
  // The plugin's own package type is wider; only what the driver read goes back.
  purchasePackage(options: { aPackage: never }): Promise<{ customerInfo: CustomerInfoLike }>;
  restorePurchases(): Promise<{ customerInfo: CustomerInfoLike }>;
  getCustomerInfo(): Promise<{ customerInfo: CustomerInfoLike }>;
}

export class RevenueCatDriver implements IapDriver {
  #plugin: PurchasesLike;
  #packages = new Map<ProductId, PackageLike>();
  #configured: Promise<void> | null = null;

  constructor(plugin: PurchasesLike) {
    this.#plugin = plugin;
  }

  async prepare(): Promise<ProductId[]> {
    await this.#configure();
    // The prices are wanted for the Settings row, but an offering that does
    // not load must not hide what the account already owns.
    await this.#loadPackages().catch(() => undefined);
    const { customerInfo } = await this.#plugin.getCustomerInfo();
    return owned(customerInfo);
  }

  priceLabel(product: ProductId): string | null {
    return this.#packages.get(product)?.product.priceString ?? null;
  }

  async purchase(product: ProductId): Promise<PurchaseResult> {
    await this.#configure();
    if (!this.#packages.has(product)) await this.#loadPackages();
    const pack = this.#packages.get(product);
    if (!pack) return { status: "unavailable" };

    try {
      await this.#plugin.purchasePackage({ aPackage: pack as never });
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      if (code === CANCELLED) return { status: "cancelled" };
      if (code === ALREADY_OWNED && product === "remove_ads") {
        return { status: "owned" };
      }
      return { status: "unavailable" };
    }
    return {
      status: "purchased",
      product,
      price: pack.product.price,
      currency: pack.product.currencyCode,
    };
  }

  async restore(): Promise<ProductId[]> {
    await this.#configure();
    const { customerInfo } = await this.#plugin.restorePurchases();
    return owned(customerInfo);
  }

  #configure(): Promise<void> {
    // Configured once; a failed configure is retried on the next call rather
    // than remembered as a rejection forever.
    this.#configured ??= this.#plugin
      .configure({ apiKey: REVENUECAT_API_KEY })
      .catch((error: unknown) => {
        this.#configured = null;
        throw error;
      });
    return this.#configured;
  }

  async #loadPackages(): Promise<void> {
    const { current } = await this.#plugin.getOfferings();
    for (const pack of current?.availablePackages ?? []) {
      for (const [product, id] of Object.entries(PACKAGE_FOR) as [ProductId, string][]) {
        if (pack.identifier === id) this.#packages.set(product, pack);
      }
    }
  }
}

function owned(info: CustomerInfoLike): ProductId[] {
  return ADS_REMOVED_ENTITLEMENT in info.entitlements.active ? ["remove_ads"] : [];
}
