# Arrow Crack: Vision
Last updated: 2026-12-06 · Status: approved (2026-12-06)

## One sentence
A tap-only puzzle where you pick the right order to slide tangled arrows out and break a layered frame of blocks, and every wrong tap costs a heart. (README.md:3-7)

## Pillars (priority order; the higher one wins a conflict)
1. **Every tap is a decision.** Working out the order is the game; a wrong tap costs a heart and that cost is not softened (no free first mistake, no undo, no move limit). `[flexible]` (inferred; AUDIO.md:7-8, DESIGN.md:102, DESIGN.md:93-94)
2. **I can read the board before I tap.** The player must be able to judge the move from the picture alone; readability wins over mood in every visual choice. `[flexible]` (inferred; ART.md:3-4, CLAUDE.md:32-33)
3. **Correct order feels crisp and earned.** A right shot confirms with short, precise, mechanical feedback; praise waits for the end panel, never interrupts play. `[flexible]` (inferred; AUDIO.md:9-10, PROGRESSION.md:141-143)
4. **Fair, never nagging.** Mistakes are met with a locked door, not a scolding; no ad in the middle of a puzzle, ever. `[flexible]` (inferred; AUDIO.md:27, STORE.md:64-65, ADS.md:54-68)

## The finished game (1.0)
- 2000 levels, tutorial 1-10 hand-authored, the rest generated, validated in CI. `[firm]` (ROADMAP.md:175-176, DESIGN.md:531-533)
- Shaped beats at 20/40/60/80; boss silhouettes every 50 from level 100. `[firm]` (DESIGN.md:276-297; user 2026-12-06; the ROADMAP.md:316-318 non-goal is outdated)
- 3 colours (1-30), 4 (31-49), 5 (50+) as the ceiling; Joker and Ghost specials, none before level 35. The Bomb exists in code but no level in 1-2000 places one. `[flexible]` (ART.md:99-101, DESIGN.md:313-348, STORE.md:112)
- Timed blitz levels, rewarded hints/continue, one interstitial after a win. `[test]` (PROGRESSION.md:232-239, ADS.md:25-28; bands are starting guesses, TELEMETRY.md:196-203)
- Android first, English only, local save, no accounts. `[firm]` (CLAUDE.md:3-4, ROADMAP.md:310)
- Colour-blind mode (a glyph per colour) exists, is named plainly in settings and is off by default. `[firm]` (ART.md:120-126, DESIGN.md:779-781; user 2026-12-06)

## Never
- No ad mid-puzzle, no banner, no App Open ad, none on fail or stuck. (ADS.md:8-9, 54-68)
- No energy meter or wait timer; no undo; no move counter. (DESIGN.md:93-94, 110-112, 828-831)
- No first-mistake-free grace: a wrong tap costs a heart, settled. Only levels 1-3 teach the mistake without charging. `[firm]` (DESIGN.md:102-108, :448-453)
- No leaderboards, leagues, daily challenges, events, streaks in v1. (ROADMAP.md:287-315)
- No cloud save or accounts in v1; no iOS in v1. (ROADMAP.md:310, 319)
- Not a calm/zen game: the competitor's ground. (STORE.md:86-88, AUDIO.md:7-8)

## Open questions
- Destroyed-lane fire, bounce rotation, wide-block impact (DESIGN.md:804-835) (decided by: prototype)
- Do bombs return in dense levels in some form? (ROADMAP.md:164-166) (decided by: user)
- Difficulty bands and hot-window width (TELEMETRY.md:196-203, PROGRESSION.md:64-70) (decided by: data)

## Change log
- 2026-12-06: draft extracted from existing docs.
- 2026-12-06: approved by the user in one batch, with the recommended answers to the open questions.
