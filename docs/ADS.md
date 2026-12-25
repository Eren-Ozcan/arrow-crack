# Arrow Crack — Ad Plan

Binding source: `C:\Projects\pictures\ADS_POLICY.md` (studio-wide ad
placement policy). Nothing here may contradict it; if a new trigger is
wanted, that file is read first and updated afterwards. Account details live
in `STUDIO.md` (`yilkgamesstudio@gmail.com`).

Formats used: **interstitial** and **rewarded**. No banner. No App Open
(see 2.3).

**This file is also the product's main competitive wedge, not only a
compliance document.** The category leader — Amaze GO, 100M+ installs — ships
no remove-ads purchase at all, and its most-helpful reviews are complaints
that the ads run longer than the game (`REFERENCE.md` 2.2). Every restriction
below is therefore load-bearing twice over. Loosening one to chase revenue
trades the one thing we can credibly claim against a competitor with 241K
reviews.

---

## 1. Formats and triggers

| Format                | Trigger                                                                                 | Frequency guard                                                                |
| --------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Interstitial          | Leaving the **win** celebration screen (Next / Map / Android back)                      | Shared 5 min persistent cooldown, not before level 6, never on the fail screen |
| Rewarded — continue   | Out-of-hearts screen, "Continue with +1 heart" — the board is kept exactly as it stands | Max 2 continues per level attempt                                              |
| Rewarded — hint       | In-game HUD hint button, +1 hint to the balance                                         | 3 per level attempt; acquisition only from inside a level (`PROGRESSION.md` 4) |
| Rewarded — skip level | Out-of-hearts screen, only after 3 consecutive fails on the same level                  | Once per level; awards 0 stars                                                 |

Hearts are the game's only cost currency (see `DESIGN.md` section 1.5): a
blocked tap or a wrong-color shot costs 1 heart, levels grant 4 (to level
49), then 3, with a designated few granting exactly 1, and running out is the
only fail condition. The continue ad is therefore the one ad the player
actually wants.

### 1.1 Interstitial — exact flow

1. The last block shatters. The engine reports `won`.
2. Win animation plays: shatter particles, star reveal, score.
3. The celebration screen stays until the player leaves it, by the Next
   button, the Home button, **or the Android back button**.
4. `maybeShowInterstitial()` is called on the way out, after the screen has
   been dismissed.
5. The next screen (next level or map) appears once the ad closes.

Policy rule 3, reward first then ad: the celebration and the stars are fully
shown before the ad call. Policy rule 2, natural break point: the level is
over, nothing is in progress.

**Android back is wired to the same exit path as the buttons.** This is the
known gap in cengeBulmaca (`handleBack` never triggers the ad); it is closed
here from the start so the trigger is one single function with no back door.

### 1.2 Where an interstitial is explicitly NOT shown

- On app launch or on return from the background (rule 1).
- On the out-of-hearts screen. Failing is not a completed task, and that
  screen carries a rewarded button — stacking a forced ad on top of an
  opt-in one violates rule 6.
- On the **stuck** panel (`DESIGN.md` section 1.7). A board that can no
  longer be solved is a design consequence, not a player failure: the
  restart there is free, with no ad of any kind, not even rewarded.
- On restart, on quitting mid-level, or on entering the map/settings.
- Before level 6. The first five levels are the tutorial; the player has not
  yet decided whether they like the game.
- While any modal, tutorial overlay or toast is open (rule 4).
- After a rewarded ad, until the shared cooldown expires (rule 6).
- Ever, when `remove_ads` has been purchased (rule 7).

### 1.3 Rewarded ad rules

- Rewarded ads are opt-in and stay active after `remove_ads` (rule 7).
- Every rewarded show **writes** the shared last-full-screen-ad timestamp
  but never **reads** it — the player is never blocked from a reward they
  chose to watch (rule 6).
- The caps are enforced **in the game, not in the AdMob panel** (rule 10):
  when a cap is reached, the button is not rendered at all. A panel-side cap
  would let the player watch the ad and then lose the reward.
- The button is disabled while an ad is in flight and re-enabled when the
  promise settles, with a 60 s timeout so a plugin that never emits an event
  cannot lock it for the session.
- Reward is granted only on the `Rewarded` event; an early dismissal grants
  nothing and shows a neutral toast, not an error.

### 1.4 Balance impact of the rewarded rewards

- **Continue (+1 heart)** needs no star penalty of its own. Stars are counted
  from mistakes made (`DESIGN.md` section 1.6), and reaching the continue
  screen already means the mistakes were made — a player who continues has by
  definition landed on 1 star on a four-heart level, or 2 stars on a one-heart
  level. One rule, no special casing.
- The board is **kept**, not reset. That is the whole value of the ad: a
  restart is always free, so paying attention with an ad has to buy
  something a restart does not.
- Two continues per attempt is the cap. Past that the screen offers only
  restart and skip — an unbounded continue chain turns a hard level into a
  slot machine and drags the AdMob match rate down with it.
- **Hint** runs the on-device solver from the current state, so it works at
  any point in a level. If the solver hits its iteration cap and cannot
  produce a move, **no ad is shown** — an ad is never charged for a reward
  that cannot be delivered.
- The hint button states which of the two things a tap will do _before_ it is
  touched: an `AD` badge when it would play an ad, the balance when it would
  spend a hint. A rewarded ad the player did not expect is the fastest way to
  become the thing we are positioning against (`REFERENCE.md` 2.2).
- **Timed levels** replace the heart continue with **+30 seconds**, same cap
  of 2 per attempt (`PROGRESSION.md` 3).
- **Skip level** awards 0 stars and unlocks the next level. It is the
  release valve that keeps a hard generated level from ending a session.

---

## 2. Implementation

### 2.0 What exists today

The facade layer and every rule above it are written and tested, and the
AdMob and RevenueCat drivers are wired on Android, and so is the Firebase
Analytics driver (`TELEMETRY.md` 2.0).

- `src/state/ad-state.ts` — the shared cooldown, its corrupt-stamp handling,
  and the per-attempt caps, as pure functions (`tests/ads.test.ts`).
- `src/services/ads.ts` — `AdService`, which talks to an `AdDriver` rather
  than to a plugin. With no driver it answers `unavailable` to everything,
  which is what the browser, the tests and a player who refused consent all
  get, and the game flow is identical in every one of those cases.
- `src/services/admob-driver.ts` — `AdMobDriver`, the `AdDriver` on a
  device: consent, init, preloading and the plugin's show events
  (`tests/admob-driver.test.ts`). Section 2.1 lists what the plugin does
  that its docs do not say.
- `src/services/iap.ts` — `IapService` over an `IapDriver`, same shape.
- `src/services/revenuecat-driver.ts` — `RevenueCatDriver`, the `IapDriver`
  on a device, written against `@revenuecat/purchases-capacitor` 11.3
  (`tests/revenuecat-driver.test.ts`). It buys through the `default`
  offering's packages, reads ownership from the `ads_removed` entitlement,
  answers a cancel (`code` "1") as cancelled and an already-owned
  `remove_ads` (`code` "6") as owned with no `purchase` event, and hands the
  store's own localized price text to the screens. **No price of ours is
  ever shown**, and a product the store has not priced is not offered at
  all (`IapService.canBuy`): with no offering — offline, or before the Play
  Console products exist — the Settings buy row is absent and the hint
  button plays its ad directly, as on the web. Seen on the device
  2026-11-23: the SDK configures and reads the account, and the offering
  fails with `PRODUCT_NOT_FOUND` until the products exist in Play Console.
  Seen again 2026-12-01 on the release build (versionCode 3): the offering
  loads and Settings shows "Buy — TRY 149.99", the store's own text. The
  log still lists both products as not found under `subs`. That is expected,
  since the SDK tries the subscription type before the one-time one.
- The hint pack: with a store, an empty balance turns the hint button into
  "Hint +", which opens the hints panel — the rewarded ad for +1 (while the
  attempt's cap allows) beside the pack for +10 at the store's price, and
  "Not now". The clock stops while it is up, and Android back closes it
  without ending the attempt. A bought pack is banked before the hint is
  spent and logged as `hint_used` with `source: "iap"`.
- `src/services/analytics.ts` — the `TELEMETRY.md` 2.3 schema as a typed
  union, the consent gate and the 20-per-attempt `mistake` cap.
- `src/main.ts` — consent boot, the whole event schema of
  `TELEMETRY.md` 2.3, and `leaveWin()`, the single exit from the win
  celebration that the interstitial sits behind (section 1.1).
- The three rewarded placements, each behind the rule that makes it fair:
  continue (+1 heart, or +30 s on a timed level, board kept), the hint
  button (search first, pay second — no ad for a move the solver could not
  find), and skip after three fails on the same level. Every show clears the
  screen and stops the clock around itself, and a dismissal grants nothing
  and is not an error.
- `src/platform/back.ts` — the **Android back button**, answered in one
  function so the win celebration leaves through `leaveWin()` and past the
  interstitial, exactly like the buttons.
- `src/ui/settings.ts` — the `remove_ads` purchase row (hidden once owned,
  replaced by a static "Ads removed" line) and the "Restore purchases" row
  (`ADS.md` 2.6), each drawn only when `IapService` actually has a store to
  talk to — absent rather than present-and-disabled on the web and in a dev
  build, same convention as the rewarded rows on the fail screen.

**Device run 2026-12-01** (Huawei POT-LX1, release-signed versionCode 3 built
with `npm run build`, so with test ad units; Google account on the Play
license-tester list "Kapalı test testers"):

- `remove_ads` bought through Play's test card ("This is a test order, you
  will not be charged"). Settings switched to "Ads removed", and RevenueCat
  logged the sandbox transaction (Play Store, one time, no expiration).
- "Restore purchases" on the same install kept "Ads removed". The log showed
  `Error querying purchase history through AIDL: ERROR`. That call reads the
  purchase history; the owned product is read by a separate query, so the
  error did not affect the result.
- Uninstall and reinstall: "Ads removed" was back before Restore was tapped,
  because the SDK syncs the account's purchases on launch. Restore after that
  ran without the error.
- With `remove_ads` owned, the hints panel still offered "AD +1 hint" and
  "+10 hints — TRY 29.99". The rewarded ad showed as a Google "Test Ad",
  reported "Reward granted", and closed with Android back into the level.
- Restore gives no on-screen answer when it finds nothing new. The row just
  stays as it was.

**What is left**: the open items of the console checklist in section 3. AdMob, RevenueCat
and Firebase console setup was done 2026-09-24 (sections 2.7, 3;
`TELEMETRY.md` 2.0), and all three drivers are now wired to it.

- **Privacy choices** (2026-11-23): when the consent answer says
  `privacyOptionsRequirementStatus` is `REQUIRED` — a player the GDPR form
  applies to — Settings carries a "Privacy choices" button beside the
  policy link, which opens `showPrivacyOptionsForm()`. Analytics follows the
  new answer at once; ads follow it through the consent string Google's SDK
  reads on each request, and whether the SDK is initialised at all is
  decided once per launch. The row needs the GDPR message campaign
  (section 2.4) and a device in the EEA, or UMP debug geography, to be seen.

### 2.1 Module shape

```
src/services/ads.ts           ad facade: the rules, the lock, the timeout
src/services/admob-driver.ts  the AdMob plugin behind AdDriver
src/services/iap.ts           RevenueCat facade: remove_ads, restore
src/state/ad-state.ts         shared persistent cooldown + per-attempt cap counters
```

`main.ts` passes the driver only when `Capacitor.isNativePlatform()` is true,
so on the web the facade has no driver and the game flow is never blocked.
The engine and the UI never import the AdMob plugin; only the driver does.

The driver is written against the plugin's Android source (7.2.0), since
the plugin's docs leave out several behaviours:

- `showInterstitial()` resolves as soon as the ad is handed to the SDK. The
  driver waits for the `Dismissed` event instead.
- `showRewardVideoAd()` resolves only when the reward is earned. An early
  close never resolves it, so here too the driver waits for `Dismissed`. If
  the reward arrives up to 500 ms after the close, it still counts.
- The plugin keeps a single rewarded ad, not one per unit, so loads are
  queued and the driver tracks which unit is loaded. The hint unit is
  preloaded; another placement loads its own unit when the player taps it.
- A shown ad stays in its slot and cannot be shown twice, so every show
  loads the next ad in the background. The interstitial never waits for a
  load: if no ad is ready when the player leaves the win screen, no ad is
  shown that time.

### 2.2 Shared cooldown

One persistent timestamp shared by **all** full-screen formats:

```ts
const FULLSCREEN_COOLDOWN_MS = 5 * 60 * 1000;
const LAST_FULLSCREEN_KEY = "arrowCrack.ads.lastFullscreen";
```

- Written by interstitial **and** rewarded shows; read only by the
  interstitial.
- Stored in `localStorage` so a cold start does not hand out a fresh ad slot.
- A stored value that is corrupt, negative or in the future (device clock
  moved back) is treated as 0 — never as a permanent lock.

This is stricter than cengeBulmaca, where only the interstitial writes the
timestamp; policy rule 5 asks for one shared stamp, so it is shared here.

### 2.3 App Open

`@capacitor-community/admob` (7.2.0 here) exposes banner, interstitial, rewarded,
rewarded-interstitial and consent only — there is no App Open format.
Policy rule 1 says an unsupported App Open means **no ad at all** in that
slot, never an interstitial substitute. So Arrow Crack shows nothing on
launch or on foreground, same as cengeBulmaca and reefy.

### 2.4 UMP / GDPR consent

Order is mandatory and identical to cengeBulmaca:
`requestConsentInfo()` → `showConsentForm()` when REQUIRED and available →
`AdMob.initialize()`. `canRequestAds` is the single source of truth. If
consent cannot be obtained, the game continues **without ads** and startup
never blocks on it. A hand-rolled "I agree" screen is not acceptable — only
the Google-rendered form produces a real IAB TCF signal.

A GDPR message campaign must be created in the AdMob account under
"Privacy & messaging" before launch; without it the call returns
NOT_REQUIRED and nothing is shown.

### 2.5 Products

Two RevenueCat products:

- `remove_ads` — non-consumable, ₺149,99, section below. **The purchase we
  actually want.**
- `hint_pack` — consumable, +10 hints, priced well below `remove_ads` so it
  never competes with it. Offered only from the hint button inside a level
  (`PROGRESSION.md` 4.1); there is no shop screen.

### 2.6 remove_ads IAP

- RevenueCat, single non-consumable entitlement, mirroring cengeBulmaca.
- Price: **₺149,99** (Little Grand Hotel sells the same product at ₺49,99;
  this one is deliberately positioned higher). The category leader offers no
  such product at all while its reviewers ask for one by name
  (`REFERENCE.md` 2.2), so this is a filled gap, not a me-too SKU. Google Play sets the other
  currencies from the Turkish tier automatically — check the generated
  USD/EUR prices once, since auto-conversion can land on odd values.
- Removes interstitials only. Rewarded ads keep working (rule 7).
- Restore purchases available in Settings.
- `adsRemoved()` is checked as the first line of the interstitial path.

### 2.7 RevenueCat console setup (2026-09-24)

Project `Arrow Crack` created under `app.revenuecat.com` (studio account, not
Google auth — see `STUDIO.md`). Platform: Capacitor.

| Item                    | Value                                                                                  |
| ----------------------- | -------------------------------------------------------------------------------------- |
| Project                 | Arrow Crack                                                                            |
| App (Play Store config) | `Arrow Crack (Play Store)`, package `com.yilkgames.arrowcrack`                         |
| Public SDK API key      | `goog_YEotguBFGqcIheOVTZBdOVjpzix`                                                     |
| Entitlement             | `ads_removed`, attached to `remove_ads`                                                |
| Products                | `remove_ads` (non-consumable) · `hint_pack` (consumable)                               |
| Offering                | `default` (current), packages `$rc_lifetime` → `remove_ads`, `hint_pack` → `hint_pack` |

**Still open:**

- Service Account Credentials JSON not uploaded — RevenueCat needs a Google
  Play service account to validate transactions, and that account is normally
  generated from Play Console's API access page, which needs the app to
  exist there first. Blocked on milestone 9 (Play Console listing).
- Store Status on both products reads "Could not check" — expected until the
  above is wired and the products are mirrored in Play Console's in-app
  products/subscriptions.
- 2026-11-24: service account `revenuecat-play-billing@arrow-crack.iam.gserviceaccount.com`
  created and its JSON key uploaded to RevenueCat (key location: `STUDIO.md`).
  It is invited to Play Console for this app only, with app info, financial
  data, and orders/subscriptions access. On the day RevenueCat's "validate
  subscription purchases" check still failed, because a new account's Play
  access takes hours to propagate. By 2026-12-01 RevenueCat showed "Valid
  credentials" with all three checks passing (subscription purchases, in-app
  product catalog, subscription catalog).
- RTDN is connected: topic `projects/arrow-crack/topics/Play-Store-Notifications`,
  with `roles/pubsub.publisher` granted to
  `google-play-developer-notifications@system.gserviceaccount.com`. Play
  Console sends subscriptions and all one-time products to it, and RevenueCat
  received Play's test notification.

### 2.8 Play Console one-time products (2026-11-24)

Both products are active in Play Console, each with a single purchase option
`buy` ("Satın al", marked backwards compatible), category Digital content, tax
category Digital app sales, available in 174 countries/regions.

| Product      | Name       | Türkiye  | US     | Germany | UK     |
| ------------ | ---------- | -------- | ------ | ------- | ------ |
| `remove_ads` | Remove Ads | ₺149,99  | $2.99  | €3.19   | £2.69  |
| `hint_pack`  | 10 Hints   | ₺29,99   | $0.59  | €0.59   | £0.49  |

`hint_pack` is ₺29,99, a fifth of `remove_ads`, so it looks small next to it
(`PROGRESSION.md` 4.3). The bulk price dialog treats the TRY figure as
tax-exclusive and turned ₺149,99 into ₺179,99 for Türkiye (and ₺29,99 into
₺35,99). The Türkiye row was then set back by hand. Do the same after any
bulk price change. Other countries keep Play's conversion.

---

## 3. Setup checklist (AdMob console)

- [x] Create the app in AdMob (`yilkgamesstudio@gmail.com`, "Yilk Games").
      Use `?authuser=yilkgamesstudio@gmail.com` in the URL — the default
      profile account is the personal one, and the account switcher can open
      the signup wizard, which must never be filled in.
- [x] Create the ad units: `Interstitial - Level Complete`,
      `Rewarded - Continue`, `Rewarded - Hint`, `Rewarded - Skip Level`.
      The continue unit serves both the heart continue and the timed +30 s.
      One rewarded unit was not shared across triggers — four separate units
      were created for clean per-placement reporting.
- [x] Panel frequency cap on the interstitial unit: **2 shows / 1 hour**.
- [x] Rewarded units: **no panel cap** (rule 10 — capped in game).
- [x] Record the App ID and every unit id in this file (below). Still to do:
      mirror this row into `ADS_POLICY.md` section 3/4.
- [x] GDPR message campaign under "Privacy & messaging": published
      2026-12-25 as "Arrow Crack - AB tuzugu mesaji" (English; Consent,
      Manage options and Do not consent on in every country, Close off;
      privacy policy `https://yilkgames.com/privacy-policy/`), the same
      settings as Buzzfield's. Google says it can take an hour to show.
      Earlier attempt
      2026-09-24: the console's Yayınla/Taslağı kaydet buttons would not
      register the draft as dirty and the message never saved. Likely
      blocked by the app still being in "İnceleme gerekli" (review needed)
      status with no store listing yet — retry once milestone 9's Play
      listing is live, or finish it by hand in a couple of minutes.
- [ ] Expect "Limited ad serving / review needed" until the app is live in
      production on Play and linked to the store listing. That is not a
      penalty. (Current status as of 2026-09-24: review needed, as expected.)
- [ ] Data safety form in Play Console must declare the advertising ID.
      Blocked on milestone 9 — no Play Console listing exists yet.

### Arrow Crack AdMob IDs (recorded 2026-09-24)

| Unit                          | ID                                       |
| ----------------------------- | ---------------------------------------- |
| App ID                        | `ca-app-pub-9709993577664180~8645080615` |
| Interstitial - Level Complete | `ca-app-pub-9709993577664180/6022700980` |
| Rewarded - Continue           | `ca-app-pub-9709993577664180/2765982253` |
| Rewarded - Hint               | `ca-app-pub-9709993577664180/2490650083` |
| Rewarded - Skip Level         | `ca-app-pub-9709993577664180/2083455976` |

---

## 4. Test plan

- Google test ad units in every build except `npm run build:release`
  (`.env.release` sets `VITE_ADS=live`). The driver passes `isTesting` to the
  plugin, which swaps in Google's test units, so a debug build on the
  studio's own phone never requests a live ad.
- Verify: no ad on launch; no ad on foreground return; no ad on the
  out-of-hearts screen; no ad of any kind on the stuck panel; no ad before
  level 6; no second interstitial within 5 minutes, including across a full
  app kill and relaunch.
- Verify a continue keeps the board byte-for-byte and adds exactly 1 heart,
  that the third continue is not offered, and that a dismissed ad grants
  nothing and leaves the screen usable.
- Verify the back button on the win screen shows the ad on the same terms as
  the buttons.
- Verify a rewarded watch pushes the interstitial out by 5 minutes.
- Verify `remove_ads` kills interstitials, keeps rewarded, and survives a
  reinstall via restore.
- Verify the game is fully playable with airplane mode on, with every ad
  call failing silently.
