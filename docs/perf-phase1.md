# Phase 1 — Performance

Date: 2026-12-04. Status: implemented locally, **not pushed to GitHub**
(the parent agent pushes after the user reviews the local diff).
Branch head on GitHub is still `dc68f93bd8ee32dde7c87b20dce005397236478f`.

## Goal

Make a 200+ resident town fluid on the user's phone (Android, Chrome, 1x
speed) without changing gameplay, balance, costs, building behaviour, win/lose
conditions, or the save format (v12). No RTS/combat code in this phase, no
renderer rewrite.

## Baseline (before any change)

- `pnpm typecheck`: **PASS** (exit 0).
- `pnpm build`: **PASS** (3.37 s).
- `pnpm test`: **171 tests, 167 pass, 4 fail** — all four environmental /
  pre-existing, none a code defect (see log `/tmp/baseline-tests.log`):
  1. `steady-state search…` (`balance-model.test.ts`) — `git rev-parse HEAD`
     fails because the working copy is not a git repo.
  2. `generated charter 8919 becomes a village…` (`balance-victory`) — the
     150 s spawn timeout on this slow VM (sibling seed 16838 passed in ~115 s).
  3. `test/park-models.test.ts` — missing
     `public/model-review/parks-before.json.gz` (excluded from the snapshot
     push; exists in the original clone).
  4. `test/proportions.test.ts` — missing
     `public/model-review/proportions-before.json.gz` (same reason).
- `test/save.test.ts` alone: **17/17 pass**.

### Measurement method

- Fixture town: `test/fixtures/save-v12-ritmo-0.23.json` — 46 homes,
  122 settlers + 96 citizens = **218 residents**, 424 entities
  (38 buildings, 46 homes, 73 trees, 11 rocks, 26 fields, 43 figures,
  19 roamers, 135 roads).
- Benchmark: `scripts/bench-perf.ts` (kept in the repo) — loads the fixture
  headless, warms up, times 5 × 1200 ticks (20 s of play at 60 Hz), and
  checks the determinism fingerprint pinned in `test/save.test.ts`
  (`ee7b33618621c20108e482b6f96ef7c7686c3b84` after load + 30 s).
  The fingerprint is the test file's own local definition (sha1, strips
  `version`/`gameVersion`/`schema`, plain `.sort()`), **not**
  `tools/balance/provenance.ts`'s (sha256, `localeCompare`).
- Baseline sim: median **669.4 ms / 1200 ticks = 0.558 ms/tick**,
  range 422.0–761.0 ms. The sim is far inside the 16.667 ms/tick budget at
  60 Hz on this desktop CPU — **the simulation is not the main bottleneck;
  the bottleneck is render-side (GPU + per-frame JS)**. On the user's phone
  the sim will be slower, but the big wins are on the render side.
- **Browser measurement is not available in this VM:** Playwright Chromium
  could not be downloaded (two attempts failed), and no system Chromium
  exists, so `GameScene.stats()` (drawCalls, triangles, frameMS) could not
  be measured here. Render-side gains below are therefore reported as
  per-frame allocations removed (counted from the code for the fixture town),
  not as wall-clock frame times. Real frame-time confirmation still needs a
  phone or a machine with a browser.

## Changes

All in `src/`, five files. Every change is a cache / dirty-check: the same
values are produced, just not rebuilt when their inputs have not moved.

### 1. `src/render/pixi3d/views.ts` — View update() caching (biggest change)

- **WalkerView:** the dress/cart objects, the `JSON.stringify` key and the
  `body.use()` call are rebuilt only when the dress identity, the walk
  phase, or a cheap load signature changes (cart `c/<good>/<count bucket
  0|1|2|4>`, basket `b/<goods>`, service `s/<role>`, bell `l`, none `n`).
  Position, rotation and alpha still update every frame. `cart` is fixed
  per view so it needs no check; dress identity covers hat/long/trim/coat/
  skin because `makePerson` canonicalises coat/skin/trim to constants.
  Before: one `JSON.stringify` + key string per walker per frame
  (43 walkers in the fixture town).
- **HouseView:** the home-variant key is computed once in `place()` (it
  depends only on the position hash); body/plate template keys are rebuilt
  only when tier, build stage, site share or doors change; surface state is
  recomputed only when worn, band, alert, burning, frost, or the effects
  fields (wear/fireRisk/health/order/sick) change. `effectBounds` is only
  set inside that branch (tier is a cache input, so it stays correct).
  **Frost is a cache input:** `structureState` snow comes from
  `stage.frost`, so a stale surface at season change was caught and fixed
  with a `lastFrost` field. Build stage is also a cache input
  (`lastFxBuild`): a house under construction gets a blank surface, and
  crossing build ≥ 1 must refresh it.
  Before: `homeKey(n)` (`JSON.stringify`), `doorKey()` (2 arrays + string),
  a fresh surface state and two template key strings per house per frame
  (46 homes).
- **BuildingView:** same pattern — body/scaffold/plate keys rebuilt only
  when build/share/level/doors/open/step change; `buildingDimensions`,
  `buildingHeight` and `buildingSmokeOrigin` results cached (dimensions
  depend only on kind, height only on level, smoke origin only on kind +
  doors); surface state cached on build/worn/alert/burning/frost/fireRisk.
  The emitter check and `StructureEffects.set()` now read the cached
  `body.effects` (its `set()` only stores the reference and reads fields).
  Before: body/scaffold/plate key strings, two `buildingDimensions`
  objects, a `buildingHeight`, a smoke-origin array, a fresh surface state
  and `doorKey()` twice per building per frame (38 buildings).

### 2. `src/render/pixi3d/pool.ts` — allocation-free `flush()` unchanged path

- The per-template `drawn` list is now refilled in place instead of
  `[...entry.handles].filter(...)` per template per frame.
- The 14-number `values` array is no longer built for every handle every
  frame: the comparison is scalar-by-scalar against the last sent values,
  and the array + `Float64Array.from(...)` are only built when something
  actually changed. Before: one 14-element array per handle per frame
  (~250 handles in the fixture town), plus one spread+filter per template.

### 3. `src/render/pixi3d/draw/animate.ts` — cached `doorsOf`

- A building's doors only change when a road appears or goes beside it.
  `doorsOf` results are cached per entity, keyed by tile (x, y, size) and
  the grid's road fingerprint `grid.roads` — the same fingerprint
  `IndexGrid` rebuilds exactly when tiles change (and that `findPath`
  already trusts). If `grid.roads` is still `undefined` (grid not yet
  indexed) nothing is stored. Cache is bounded (cleared at 1024 entries;
  towns hold a few hundred entities). Before: two arrays per building and
  per home per frame (38 + 46 = 84 entities → ~168 arrays/frame).

### 4. `src/render/pixi3d/scene.ts` — mobile pixel-ratio cap

- `GameScene.create` resolution is now
  `min(devicePixelRatio, mount.clientWidth >= 1000 ? 2 : 1.5)` instead of
  `min(devicePixelRatio, 2)`. On a phone-width mount the render buffer is
  capped at 1.5×: a 2× buffer shades 4× the pixels of 1×, and 1.5× shades
  2.25× — **~44% fewer shaded pixels** on phones, where the extra
  sharpness is barely visible on a small screen. Desktop keeps 2×, and the
  1000px line matches the existing camera zoom switch. Antialias stays on.

### 5. `src/game/systems/walkers/wander.ts` — lazy service lookups

- The `homes`/`cared` Maps used to be rebuilt on every tick for every home
  in town, even though most ticks no walker is at a cell to serve (walkers
  spend most of a tour between service points, and the loop `continue`s
  past them). They are now built lazily, on the first service of the tick,
  from the same queries — what they hold is exactly what the eager version
  held.
- The `Handed` log filter + resource write are skipped when both the log
  and this tick's handovers are empty (previously they ran every tick).
  Result is identical: an empty log filtered is empty, and the write was a
  no-op.

## After (same method)

- `pnpm typecheck`: **PASS**. `pnpm build`: **PASS** (2.41 s).
- `pnpm test`: **171 tests, 167 pass, 4 fail** — the same four environmental
  failures as baseline, no new ones (full log `/tmp/phase1-tests-full.log`).
- Bench, two runs (fingerprint **matches the pinned value both times**,
  so the simulation is unchanged):
  - Run 1: median **625.1 ms / 1200 ticks = 0.521 ms/tick**,
    range 414.1–736.2 ms.
  - Run 2: median **642.9 ms / 1200 ticks = 0.536 ms/tick**,
    range 419.8–807.5 ms.
  - Baseline: 669.4 ms = 0.558 ms/tick, range 422.0–761.0 ms.
  - The sim is essentially unchanged (within the VM's noise band, ~7%
    faster at the median) — expected: the sim was never the bottleneck, and
    the Wander change only removes a small per-tick allocation.
- Render-side allocation accounting for the fixture town (from the code,
  per frame, unchanged entities): ~168 arrays/frame removed from `doorsOf`,
  ~130+ key strings / `JSON.stringify` calls removed from the view
  `update()` methods, ~250 14-element arrays/frame removed from
  `pool.flush()`, plus the ~44% fewer shaded pixels on phone-width screens
  from the 1.5× cap. These are counts, not measured frame times — see the
  browser limit above.

## Deliberately NOT done

- **No `TakeCensus` throttling.** `Census` is read every tick by
  `ApplyEdits` (building unlock checks), `Judge` (term-end conditions) and
  `Record`, so throttling it would change unlock/term timing.
- **No Townsfolk change.** Visual walkers are already capped at 40
  (`PER=10, MOST=40` in `src/render/pixi3d/townsfolk.ts`).
- **No renderer rewrite.** No new instancing engine, no change to how
  models are drawn — only caching of work that was already being redone.
- **No antialias change.** `antialias: true` kept as-is.
- **No gameplay, balance, cost, behaviour, win/lose or save-format change.**
  Save format stays v12; the determinism fingerprint still matches, and
  `test/save.test.ts` passes (17/17).

## Remaining biggest bottleneck

The per-frame render work that is still done unconditionally: `Animate`
still builds a fresh `look` object per entity per frame (buildings, homes,
trees, rocks, fields, walkers) and still calls every view's `update()`; the
views still do their scalar checks and the pool still walks every handle.
The next step, if Phase 1 is not enough on the phone, is to measure real
frame time in a browser (`GameScene.stats()`) and then consider skipping
`update()` entirely for views whose look is byte-identical to last frame,
and/or batching the per-frame `look` construction — both need a browser to
validate, and neither was safe to do blind here. The 1.5× pixel-ratio cap
is the single change most likely to be felt on the phone, because it cuts
GPU fragment work directly.
