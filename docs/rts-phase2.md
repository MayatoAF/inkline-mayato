# Phase 2 — Local RTS combat

Local combat only, on the player's island, against waves of invaders. No
rival island, no boats, no rival economy — those are Phase 3/4 (see
`docs/rts-plan.md`). Troops are automatic, as decided: the player only
builds. Phase 1's performance work is untouched.

## How to play it

1. Start a new town, or load a classic save. Nothing changes until the town
   builds its first defence — a classic town that never builds one plays
   exactly as before, combat never having begun.
2. Build a defence from the build menu (services):
   - **Barracks** — 150 coins + 8 planks + 4 stone, 2 settlers. Trains a
     soldier every 10 s while staffed, 10 coins each, up to 24 soldiers.
   - **Tower** — 80 coins + 6 stone + 1 tool, 1 settler. Shoots the nearest
     raider in range (9 cells), 15 damage every half second, while staffed.
   - **Wall** — 5 coins + 4 stone, no workers. Blocks land passage; raiders
     tear it down to get through (a lone wall is walked around — a wall
     only stops raiders where there is no way around it).
3. The first defence standing opts the town in. The first wave lands 90 s
   later: a warning appears 30 s before it (alert banner and a chronicle
   line, "Raiders are coming…"), then raiders land on the shore and walk to
   the nearest building, home or soldier to tear it down. Waves come every
   150 s and escalate: wave *n* has `min(24, 4+2n)` raiders with `30+5n`
   health. A wave ends when its raiders are dead, or after 300 s, when the
   rest leave.
4. Soldiers patrol the roads and walk to raiders they can see; towers shoot
   on their own. A building's health is its condition (the same bar the
   building panel already shows): at nothing it falls into ruin, as a
   collapse does. The town hall has 300 health once combat begins.
5. **Losing:** the town hall torn down ends the term defeated. **Winning:**
   each wave beaten off — a defended town loses nothing.

All numbers live in `src/game/rules/combat.ts`, to be tuned by play.

## What was built

- **Three kinds** (`kind.ts`, `kinds/services.ts`, `kinds/index.ts`): barracks
  (size 2), tower (size 1), wall (size 1), all in `services`, with names,
  blurbs and street names in all seven locales (`i18n/*/nouns.ts`), plain
  dresses (`render/art.ts`, `render/pixi3d/assets/buildings.ts`), heights
  (tower 44, wall 12, `assets/dimensions.ts`), and plots on the review map
  (`labs/map-lab/map.ts`).
- **Combat state** (`game/schema.ts`): a `Fighter` component (side, hp,
  damage, range, cooldown) on walker entities, and a saved `Combat`
  resource (`enabled, wave, state, nextAt, began, lost, raiders`) with a
  `noCombat()` default. Combat is off until the first defence stands.
- **The combat system** (`game/systems/combat/combat.ts`, new, plus
  `game/systems/combat/index.ts`): runs four times a second. Opt-in on the
  first standing defence (the town hall gains its 300 health); the wave
  state machine (idle → warning → active → beaten off / timed out); training
  from staffed barracks; towers shooting; the fighter loop. Raiders walk a
  short land path to beside their target (breadth-first over land, so one
  walks around a lake instead of pacing its shore — a greedy step oscillated
  forever at a lakeshore in testing); when no path exists, the nearest wall
  in the way becomes the target. Soldiers walk the roads toward raiders in
  sight and patrol otherwise. `game/schedule.ts` runs it after `Hazards`.
- **Reused machinery, not new engines:** soldiers and raiders are walkers
  with `Fighter`, moved by the existing `Walk` (which now lets a fighter
  step off the road, `systems/walkers/walk.ts`); building health is the
  existing `Condition` (a building at nothing becomes a ruin, as a
  collapse does); the town hall's health is a `Condition` too, and `Decay`
  skips the town hall so combat health never wears down; `Judge` ends the
  term defeated when combat is on and no town hall stands; `ApplyEdits`
  resets combat on a new town.
- **Words and alerts:** four new chronicle events (`raid`, `raidOver`,
  `razed`, `defeated`) and a `defeated` end reason (`game/said.ts`, worded
  in all seven locales, `i18n/*/said.ts`); wave status as an alert banner
  (`view/alerts.ts`, `view/frame.ts`, worded in `i18n/*/view.ts`). Building
  health needs no new UI — the building panel already shows condition.
- **Saves:** format version 13 (`platform/save.ts`). A version 12 save
  carries combat as never begun, so a classic town opens unchanged; a
  Ritmo migration step does the same for worlds restored without the save
  file. Pinned fingerprints were recomputed (`test/save.test.ts`,
  `scripts/bench-perf.ts`); the save-shape fingerprint is
  `84a1ce6889f463f1`.

## Files changed

| File | Change |
|---|---|
| `src/game/content/kinds/kind.ts` | `barracks`, `tower`, `wall` kind ids |
| `src/game/content/kinds/services.ts` | The three kind definitions (cost, upkeep, workers, unlock) |
| `src/game/content/kinds/index.ts` | Kinds record and build-menu order |
| `src/i18n/{en,de,es,fr,it,ja,zh}/nouns.ts` | Names, blurbs, street names for the three kinds |
| `src/game/rules/combat.ts` | **New.** Every combat number, and `raiderOf(wave)` |
| `src/game/systems/combat/combat.ts` | **New.** `CombatSystem`: opt-in, waves, training, towers, fighters |
| `src/game/systems/combat/index.ts` | **New.** Exports `CombatSystem` |
| `src/game/schema.ts` | `Fighter`, `Combat` + `noCombat()`, migration step 1, fingerprint `84a1ce6889f463f1` |
| `src/game/schedule.ts` | `CombatSystem` in `simulate`; `Combat: noCombat()` in `blankResources()` |
| `src/game/said.ts` | `raid`, `raidOver`, `razed`, `defeated` events; `defeated` reason |
| `src/i18n/{en,de,es,fr,it,ja,zh}/said.ts` | Chronicle wordings + `ended.defeated` |
| `src/i18n/{en,de,es,fr,it,ja,zh}/view.ts` | `raidWarning` / `raidActive` alert wordings |
| `src/game/systems/walkers/walk.ts` | Fighters may step off the road |
| `src/game/systems/decay/decay.ts` | Town-hall combat health never wears down |
| `src/game/systems/term/judge.ts` | Town hall fallen with combat on ends the term defeated |
| `src/game/systems/edits/apply-edits.ts` | Combat resets on a new town |
| `src/view/frame.ts` | `Combat` in the frame the page reads |
| `src/view/alerts.ts` | Raid warning / active alerts |
| `src/platform/save.ts` | `SAVE_VERSION` 13; version 12 carries combat as off |
| `src/render/art.ts`, `src/render/pixi3d/assets/buildings.ts`, `src/render/pixi3d/assets/dimensions.ts` | Dresses and heights for the three kinds; door awnings clamped to the plate (a size-1 building's awning stuck out 0.5 cell — found by `test/ink-assets.test.ts`) |
| `src/labs/map-lab/map.ts` | The three defences placed on the review map's services street |
| `test/combat.test.ts` | **New.** Six headless tests (below) |
| `test/save.test.ts`, `test/i18n.test.ts` | Carried combat in the v12 comparison; recomputed fingerprints; new events in the exhaustive i18n map |
| `scripts/bench-perf.ts` | Wave-active timing phase; new pinned fingerprint |

## Tests

`test/combat.test.ts` (6 tests, all headless, all passing):

- A town that never builds a defence never hears of raiders.
- A barracks opts the town in, warns before the first wave, and trains
  soldiers on its own for coin.
- A defended town (barracks + tower) beats the first wave off and loses
  nothing.
- An undefended town loses a building to the first wave.
- A raider beside a wall tears the wall down instead of walking past it.
- A town hall torn down while combat is on is a town defeated.

Baseline re-verified before the work: typecheck pass, build pass, 167/171
tests (the same 4 pre-existing environmental failures as in
`docs/perf-phase1.md`). After the work: typecheck pass, build pass,
`ritmo-devtools lint` 0 warnings (22 info, one new: the intended one-tick
lag of `Walk` reading `Fighter` before `Combat` writes it), fast subset
154 tests with 152 passing and only the 2 known pre-existing failures
(`park-models`, `proportions` — the missing `public/model-review/*.gz`
fixtures). Save tests 17/17, including the version 10 and version 12
fixtures loading and playing on.

## Measurements

Headless, on the 218-resident fixture (`scripts/bench-perf.ts`, 5 × 1200
ticks at 60 Hz; this VM's shared CPU is noisy, so medians and ranges):

| | ms/tick |
|---|---|
| Baseline (Phase 1 doc) | 0.558 |
| Phase 1 | 0.521–0.536 |
| Phase 2, classic (this run) | **0.481** (range 0.343–0.591) |
| Phase 2, classic (previous run) | **0.513** (range 0.426–0.628) |
| Phase 2, wave 5 active — 13 raiders fighting, 3 soldiers, tower shooting | **0.345** (range 0.321–0.386) |

The classic numbers sit inside Phase 1's range: combat adds nothing to a
town that never opts in (the system returns after one cheap check per
quarter-second). A wave under way costs the same order of magnitude as
ordinary play — about 0.35 ms/tick, roughly 2% of the 16.667 ms a 60 Hz
frame allows. One caveat: the wave window runs later in the town's life
than the classic window (soldiers trained, raiders walked in), so the two
medians are not a pure A/B; the honest claim is only that a fight does not
blow the budget up. Real phone/browser frame time was not measured here,
as in Phase 1 — that still needs a phone.

## Deliberately not done

- **No archer.** A second ranged troop would need its own training building
  and more wording for little new play; the soldier + tower already cover
  melee and ranged.
- **No rival island, no boats, no rival AI economy.** That is Phase 3/4
  (`docs/rts-plan.md`): a separate-island archipelago, a dock, boats
  carrying the rival's troops, and a simplified rival economy.
- **No unit selection or orders.** Troops stay automatic, as decided.
- **No new build-menu UI** beyond the three kinds in the existing menu, and
  no new panel: wave status is an alert banner, health is the existing
  condition bar.

## Known limits and risks

- **The town hall's health never recovers.** Builders cannot mend it
  (their care pass looks for `Risk`, which the hall does not carry), so a
  hall hurt in one wave stays hurt. A repair path — or slow recovery
  between waves — is Phase 3 work.
- **Soldiers chase on roads only.** A raider far from any road is left to
  the towers; soldiers wait on the roads until it comes near. If a town's
  roads do not reach its edges, soldiers defend late.
- **Raider paths are short (12 cells) and re-aimed as they walk.** At 24
  raiders this is cheap, but a raider's target can go stale for a few
  seconds while it finishes a path.
- **Wave numbers are first-pass**, tuned only by the headless tests above,
  not by play. Wave 1 (6 raiders) falls to one tower and a few soldiers;
  later waves are untested by hand.
- **Walls render with a door**, as every building does — a wall reads as a
  gate segment. Acceptable for now.
- **Saves written now are version 13** and will not load in older builds
  (expected: the format moved). Old saves (v4–v12) still load.
- **A town saved mid-wave** keeps its combat state, wave and raiders, and
  resumes the fight on load — the state is all in the save.

## Next step — Phase 3

Per `docs/rts-plan.md`: the archipelago. Map generation grows a second
island, a dock building lets the player found (or the rival founds) a
crossing, and boats carry troops between islands. The rival gets a
simplified economy (its own barracks/towers on its island, waves that
escalate into a standing army) and the townhall-falls defeat already built
here applies to both sides. Before that, the numbers above want a playtest
on the phone: build a barracks and a tower, survive three waves, and see
whether wave 1 feels fair and the fight reads on a small screen.
