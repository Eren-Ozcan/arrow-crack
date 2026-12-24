# Arrow Crack — Roadmap

Target: a full vertical slice — playable core, 2000 levels, level path, saved
progress, ads/IAP, settings — shippable to the Play Store internal track.

See `DESIGN.md` for the rules and the data model.

## Sizing

Rough effort for one developer, in working days. The numbers exist to force
ordering decisions, not as a schedule — a solo project that slips does so in
the two milestones marked at risk.

| Milestone                    | Days         | Risk                                                                        |
| ---------------------------- | ------------ | --------------------------------------------------------------------------- |
| 0 Setup                      | 2            | —                                                                           |
| 1 Engine                     | 4            | —                                                                           |
| 2 Solver                     | **7**        | **High.** IDA* plus the on-device budget is the hardest code in the project |
| 3 Playable board             | 8            | Medium — the camera and gesture arbitration are fiddly                      |
| 4 Levels 1-30 + specials     | 7            | —                                                                           |
| 5 Generator + levels 31-80   | **10**       | **High.** The difficulty model is guesswork until real data                 |
| 6 Meta                       | 4            | —                                                                           |
| 7 Audio and polish           | 5            | —                                                                           |
| 8 Monetization and analytics | 5            | Medium — console setup and sandbox testing eat time                         |
| 9 Store readiness            | 4            | —                                                                           |
|                              | **~56 days** |                                                                             |

If time runs short, the order to cut in: generated levels 61-80 first (ship
60), then shaped levels (ship one instead of four), then the timed level
type. **Never** cut: the solver's stuck detection, the free exit-ray guide,
or the gesture thresholds — each of those turns the heart rule from strict
into unfair.

---

## Milestone 0 — Project setup

- Vite + TypeScript + Vitest scaffold, ESLint/Prettier, `npm run dev`.
- Capacitor Android platform, package id `com.yilkgames.arrowcrack`, app
  name, debug build installs on both the emulator and the physical test
  device.
- LICENSE (`UNLICENSED`) and an empty `THIRD-PARTY-NOTICES.md` that every
  dependency and audio file is added to **when it is added**, not at release.
- Repo init, `.gitignore` (including `android-keystore/` and
  `key.properties`), LICENSE, README, `docs/store-assets-originals/`
  gitignored per the studio asset rule.
- CLAUDE.md for this project, including the store-asset rule.
- `.github/workflows/ci.yml` per `CI.md` section 1, green on an empty
  project (tests and the level validator start as no-ops).

**Done when:** a blank canvas renders on an Android debug build.

## Milestone 1 — Engine (no UI)

- `engine/types.ts`, `engine/level.ts`, `engine/fire.ts`, `engine/stars.ts`.
- Pure reducer, no DOM, no randomness.
- Path arrows: polyline validation (connected, no self-crossing, head
  direction agrees with the final segment), the derived cell-occupancy
  index, and lane resolution from the head alone.
- Open lanes (a lane with no block) and optional board **masks** for shaped
  levels (`DESIGN.md` 1.10) — both cheap in the engine, both needed later.
- Unit tests for every rule: blocked ray (costs a heart), clear exit, a long
  body that is never its own obstacle, color match peel, block destroy,
  mismatch bounce restoring the exact starting shape (costs a heart), flight
  into a destroyed lane (free, irreversible), win, out of hearts, continue,
  star thresholds from the mistake count, wide-block targeting.

**Done when:** `npm test` covers every branch of `fire()` and a
hand-written 3-level fixture set can be solved by scripted taps.

## Milestone 2 — Solver

- `tools/solve.mjs`: BFS then IDA* with a Zobrist visited set.
- Reports `solvable`, `par`, capped `solutionCount`, witness path.
- `tools/validate-levels.mjs`, wired into CI as the release gate
  (`CI.md` section 2.2): schema, solvable, `par`, witness replay through the
  shipped engine, lives, difficulty band, solver cost, id/manifest
  consistency. One implementation, three callers: CI, the generator, and the
  device's override check.
- **Ships in the app too**: same solver behind `isSolvable(state)` for the
  stuck detection and `nextMove(state)` for the hint, running in a Web
  Worker on a packed board representation, with the budgets and the
  fail-open behaviour in `TELEMETRY.md` section 4.
- Fixtures record a worst-case node count; a regression fails CI.

**Done when:** the solver returns the correct par on the fixture levels,
finishes a 6x6 / 5-color board in under a second, and the in-app stuck check
stays inside 8 ms on the target device.

## Milestone 3 — Playable board

Implements `ART.md`; nothing on the board is a sprite, everything is drawn
procedurally from the palette table.

- Canvas renderer: grid, **path arrows** drawn as a coloured stroke over an
  ink backing, with rounded bends, an open chevron head and a rounded tail
  carrying the glyph; frame blocks with nested layer bands; wide blocks
  spanning lanes.
- Press-and-hold exit-ray guide (`ART.md` 3.2) — free, not ad-gated.
- **Blocked arrows are drawn like any other** — what makes a blocked tap
  fair is the board and the free exit-ray guide, not a treatment on the
  arrow (`ART.md` 6.1).
- **Blocker highlight**: tapping a blocked arrow pulses whatever is blocking
  it. The life is still spent, but the player learns why (`ART.md` 6.2).
- Tap input with hit testing, animation queue, input lock during playback.
- **Camera**: pinch zoom 1x-3x, double-tap, drag to pan, clamped, with a fit
  button and an edge marker for an off-screen target block (`ART.md` 4).
- **Gesture arbitration** (`ART.md` 4.1): a touch fires only if it lifts
  within 250 ms having moved under 8 dp; anything else pans and can never
  become a fire. A pan mistaken for a tap steals a heart.
- HUD: hearts, level number, restart, back, and a grid-lines toggle that
  helps trace a tangle. No move counter.
- Result modals: win with stars, out of hearts with continue/restart/skip,
  stuck with a free restart.
- Score and combo multiplier per `PROGRESSION.md` 1. In-level feedback is
  wordless: badge and floating score only, nothing drawn over the board.
- The level-complete celebration in the order given in `PROGRESSION.md` 2.2,
  including the single commentary line — narrow escape, personal best,
  percentile or perfect.

**Done when:** levels 1-3 are fully playable on a phone.

## Milestone 4 — Hand-authored levels 1-30

- Level JSON format plus a loader and a manifest generator.
- Levels 1-30 authored by hand, every one solver-verified.
- Special arrows in the engine and the solver — Joker, Ghost, Bomb
  (`DESIGN.md` 1.11) — each as a distinct move type, with the bomb's
  three-peel area effect and its adjacency rules unit-tested.
- A mask authoring format (a character grid) and the first hand-authored
  **shaped level** at level 20, doubling as the first one-heart level.
- The tutorial beats from `DESIGN.md` section 2 wired in as contextual
  hints, not text walls.

**Done when:** 30 levels play end to end with correct stars.

## Milestone 5 — Generator and levels 31-80

- `tools/generate-levels.mjs`: backwards construction, decoy arrows, wide
  block merging, difficulty scoring, solver verification.
- Generate and curate levels 31-80; every level manually played once before
  it ships.
- Hand-authored shaped levels roughly every 20 levels (40, 60, 80), the
  one-heart levels per `DESIGN.md` 1.5, and the timed levels per
  `PROGRESSION.md` 3 — never adjacent to each other.
- Designed special arrows from level 35, one per level at most, introduced in
  the order Joker (35), Bomb (42), Ghost (55).
- The combo-earned Joker at the x5 cap (`PROGRESSION.md` 1.4), once per
  attempt, never stacking past two specials on the board.

**Scope change, 2026-09-25: 2000 levels.** The generator now covers 11-2000
(everything but the tutorial and the four shaped beats), ships each level as
a seed rather than a board, and gained colour holds so the frame's colours
carry difficulty (`DESIGN.md` 2, 4). The wide block moved from level 31 to
the tutorial at 3. Playing every level once before it ships no longer scales;
it applies to the tutorial and the shaped beats, and the generated range is
sampled instead.

**Reopened 2026-11-21: large boards.** Played next to the genre leader, the
8-column boards (10-13 arrows at level 2000) read as trivial. The dense
generator (`DESIGN.md` 4.2) now builds levels 11-2000 on woven boards that
grow to 24x34 and about 200 arrows, with wide, deep blocks for colour
pressure and a construction that no order of play can dead-end, so the hint
and the stuck check no longer need the solver on those levels. Bomb arrows
are not placed on dense boards (they would break that guarantee); whether
they come back in another form is open. The shaped beats (20, 40, 60, 80)
are still the small hand-authored boards.

**Added 2026-11-22, after a look at the genre's other titles:** boss levels
(a large silhouette board every 50 levels from 100, `DESIGN.md` 1.10), the
level word on the HUD and the home button (Hard, Super Hard, Boss, Blitz x2;
`DESIGN.md` 2), and the blitz score multiplier on timed levels
(`PROGRESSION.md` 3).

**Done when:** 2000 levels ship, the difficulty curve is monotonic under the
difficulty model, and CI validates all of them.

## Milestone 6 — Meta

- Home screen with the level path, star display and locking.
- Schema-versioned local save (progress, stars, best score, best time, hint
  balance,
  `scoreVersion`, settings) — recorded now so a league is possible later
  (`PROGRESSION.md` 5).
- Settings screen: sound, music, haptics, language, privacy, delete data.
- English-only UI, strings in JSON behind a lookup — no hardcoded text, no
  translation work in v1 (`STORE.md`).

**Done when:** the app is usable from cold start to level 2000 with no dev
shortcuts.

## Milestone 7 — Audio and polish

Implements `AUDIO.md`.

- The full cue set, including the **combo pitch ladder** — one peel sample
  pitched by the multiplier, which is what carries the escalation now that
  there is no in-level praise text.
- The heart-lost cue is distinct and unmistakable, and plays just after the
  bounce or knock so two facts land as two sounds.
- Music loop, separate music and effects toggles, Android audio focus
  handling (`AudioFocusPlugin` in `android/`, answered by `audio/focus.ts`),
  haptics paired with the impact cues.
- Particles on shatter, screen shake on bounce, star reveal animation, all
  on the timings in `ART.md` section 7.
- Reduced-motion setting and the high-contrast glyph setting.
- Run the six validation tests in `ART.md` section 10 — grayscale, CVD
  simulation, blocked-arrow still test, 360dp small screen, tangle
  legibility, sunlight.

## Milestone 8 — Monetization and analytics

Implements `ADS.md` and `TELEMETRY.md` sections 1-3 in full; those files are
the spec for this milestone.

**Started.** The facade layer, the frequency rules, the full event schema,
the three rewarded placements and the Android back button are in and tested,
and the AdMob and RevenueCat drivers are wired, with the hint pack offered
from the hint button. Firebase Analytics is wired; Remote Config is not.
The done-condition below was met on a device on 2026-12-01 (`ADS.md` 2.0):
a test ad showed, a sandbox `remove_ads` purchase removed ads, and the
purchase came back after a reinstall. Still open: Remote Config
(`levels_override`, `level_stats`), the scheduled retuning query, and the
`ADS.md` section 3 console items.
See `ADS.md` 2.0 for what exists and what is left.

- `services/ads.ts`, `services/iap.ts`, `services/analytics.ts` facades,
  no-op in dev.
- Firebase Analytics with the event schema in `TELEMETRY.md` 2.3, gated on
  the same consent result as ads.
- Firebase Remote Config `levels_override`: background fetch, cached,
  solver-validated before it is accepted, never swapped mid-level.
- Remote Config `level_stats` (per-level score and completion-time
  distributions) feeding the
  percentile line. Absent or stale means the line is hidden — never a
  fabricated percentage (`PROGRESSION.md` 2.4).
- The scheduled query behind the retuning loop (`TELEMETRY.md` 3.2).
- UMP consent before init; shared persistent full-screen cooldown in
  `state/ad-state.ts`.
- Interstitial on leaving the win screen (buttons **and** Android back).
- Rewarded: continue (+1 heart, board kept, max 2), hint, skip level — caps
  enforced in game, not in the panel.
- RevenueCat products: `remove_ads` at ₺149,99 (non-consumable) and
  `hint_pack` (consumable), with restore purchases; rewarded ads stay active
  after either purchase.
- AdMob console setup per the `ADS.md` checklist, then add an Arrow Crack
  column to `ADS_POLICY.md` section 3 and rows to section 4.
- Analytics events: level start/win/fail, moves used, retries, ad shown, ad
  rewarded, purchase.

**Done when:** test ads show, a sandbox purchase removes ads and restore
works after a reinstall.

## Milestone 9 — Store readiness

- App icon, feature graphic, screenshots and the listing copy from `STORE.md`
  (English only). **Images live in the private `pictures` repo, never in this
  repo.**
- Privacy policy and deletion URLs: the studio-wide yilkgames.com addresses,
  no game-specific page. **Update the studio page first if it does not yet
  describe what this game collects**, and remember the site deploys only by
  running wrangler by hand (`STORE.md` 6).
- Data Safety form and content rating per `STORE.md` 6.
- Release keystore created, Play App Signing enabled **before** the first
  upload, and the keystore mirrored to the private `studio-private` repo per
  `CI.md` section 4.2.
- Release build and Play Console internal testing track, following the local
  release procedure in `CI.md` section 3.

**Done when:** the internal testing track is live and installable.

**Status 2026-12-01.** The closed test track "Alpha" has been live since
2026-11-24 with versionCode 3 (1.0.0), with the email list "Kapalı test
testers" (19 addresses) as its testers, and nothing is waiting in the
publishing overview. Installing from Play was checked on 2026-12-01 on the
studio phone (Huawei POT-LX1): the adb copy was removed, a listed tester
account joined through the opt-in link, and Play installed versionCode 3
(installer `com.android.vending`), which starts on the level map. Production
access is still blocked: before that join the dashboard said **0 testers
have joined**. A personal account
needs at least 12 testers who have joined, and then 14 days of closed
testing. Being on the list is not enough; each tester has to open the join
link, which is on the track's Testers tab.

**Status 2026-12-22.** versionCode 4 (1.0.1) was sent to the closed test
track for review: the fix for big boards stuttering during shots, the level
42 bomb coach removed, and no portrait-screen requirement. Managed publishing
is off, so it goes live on approval. It was sent before the device pass of
`CI.md` 3.1 (ads, purchases, save), which v3 passed and whose code has not
changed since.

**Device pass on the Play build, 2026-12-22** (versionCode 4 from the closed
track, Huawei POT-LX1, Android 10). Passed: offline cold start, a win and the
save surviving background and force-stop; both mistake types cost one heart
(level 11), tutorial bounces cost none; a one-finger drag on an arrow is not a
tap; the one-heart warning (20, 30 … 90) and the blitz warning (45) come before
the level; the blitz clock stops while backgrounded ("Paused") and while a coach
line is up, and runs in play; levels 4-103 played through with no stall; level
100 frames p50 17 ms, p99 30 ms, no missed vsync; the rewarded continue shows a
test ad, grants one heart and keeps the board. The test account already owns
`remove_ads`, restored on a fresh install, so no interstitial was shown, as
`ADS.md` 1.3 says; the interstitial path has not changed since v3. Not covered:
pinch zoom (adb sends one finger only) and a new purchase.

**Status 2026-12-24.** versionCode 5 (1.0.2) was sent to the closed test
track for review. It fixes the win panel replaying when the combo lapsed, a
continue counting the fail three times (so Skip came after one fail), the
hints and resume panels closing on their own and leaving the clock stopped,
the HUD score lagging the win panel, and music restarting in the background.
Smoke 35/35 and vitest 351/351 on the build; it was not tried on a device
before sending.

**Device pass on the Play build of v5, 2026-12-24** (versionCode 5 updated
from the closed track over v4, save kept; Huawei POT-LX1, Android 10).
Passed: on a win the buttons sit faint in place from the first frame and the
HUD score equals the panel's (level 117, 35,400), and the panel was not
rebuilt in 17 s on it; a fail offers no Skip, the rewarded continue (test ad)
grants one heart and keeps the board, and a second fail still offers no Skip
(level 118); levels 117-125 played through; on the blitz level 125 the start
warning survives the app going to the background, and the Paused panel stays
up while the combo lapses behind it, then the clock runs again after Resume.
logcat: no crash, no ANR. Not covered: music after an audio-focus change in
the background, and the hints panel (the account holds hints).

---

## After launch

In order, each gated on the previous one's data:

1. **Retune from real play.** The `levels_override` loop (`TELEMETRY.md` 3.2)
   and the `blocked_tap` check. Weeks 1-4, before any new content.
2. **More shaped levels.** The generator already fills a silhouette
   (`tools/generate-shaped.ts`), so shaped levels can become a repeatable
   type rather than four; what is left is drawing more silhouettes and
   deciding where past 80 they go.
3. **Leagues.** Only once the score distribution is understood and only with
   server-side witness validation (`PROGRESSION.md` 5).
4. **A second locale.** Turkish first, since the studio can write it. English
   strings are already externalized, so this is content work.

Anything that adds a daily obligation — streaks, events, energy — stays off
this list unless retention data demands it, and it will not before there is
any retention data.

## Explicit non-goals for this vertical slice

- Global energy meter / wait timers. Hearts are per level and a restart
  always refills them.
- Cloud save and accounts (local save only; the Firebase path stays open).
- Leaderboards and leagues. The score, `max_multiplier` and `scoreVersion`
  ship in v1 so a league is possible later; nothing server-side is built, and
  a real league will need server-side witness validation, not a submitted
  number (`PROGRESSION.md` 5).
- Daily challenges, events.
- More hand-drawn shaped levels. The four in v1 (20, 40, 60, 80) have
  hand-drawn silhouettes and generated boards; past 80, v1's silhouette
  boards are the generated boss levels (every 50 from 100, `DESIGN.md`
  1.10). More hand-drawn ones are a post-launch content lever.
- iOS build.
- Level editor UI (the generator script is enough).
