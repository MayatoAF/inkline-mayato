/**
 * Performance benchmark for Phase 1: times the simulation on the
 * 218-resident fixture town (`test/fixtures/save-v12-ritmo-0.23.json`:
 * 46 homes, 122 settlers + 96 citizens, 424 entities) headless, so the
 * numbers are reproducible without a phone or a GPU.
 *
 *   pnpm exec tsx scripts/bench-perf.ts     (or: node scripts/bench-perf.ts)
 *
 * Also checks the deterministic fingerprint after load + 30 s of play
 * (pinned in test/save.test.ts): if a simulation change alters it, the
 * change altered gameplay and must not ship as a pure optimisation.
 */
import { readFileSync } from "node:fs"
import { performance } from "node:perf_hooks"

import { Effect } from "effect"
import { createHash } from "node:crypto"

import { headless, type Headless } from "../src/game/headless.ts"
import { loadText, memoryStorage, Storage, World } from "../src/platform/save.ts"

/**
 * The determinism fingerprint from test/save.test.ts (lines 120-138), NOT
 * tools/balance/provenance.ts's: a snapshot's world, keys sorted, without
 * its format and game versions (and without an empty `nextStates`).
 * sha1, plain `.sort()` — do not "fix" it to localeCompare/sha256 or the
 * pinned values stop matching.
 */
const fingerprint = (world: object) => {
  const canonical = (value: unknown): unknown =>
    Array.isArray(value) ? value.map(canonical)
    : value !== null && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map((k) => [k, canonical((value as Record<string, unknown>)[k])]))
    : value
  const { version: _, gameVersion: __, schema: ___, ...rest } = world as { version: unknown; gameVersion: unknown; schema?: unknown; nextStates?: object }
  if (rest.nextStates !== undefined && Object.keys(rest.nextStates).length === 0) delete rest.nextStates
  return createHash("sha1").update(JSON.stringify(canonical(rest))).digest("hex")
}

const worldOf = (town: Headless): World["Service"] => ({
  snapshot: () => ({ ok: true, value: town.snapshot() }),
  restore: (data) => {
    try {
      town.restore(data)
      return null
    } catch (cause) {
      return cause instanceof Error ? cause.message : String(cause)
    }
  },
  title: () => "bench town"
})

const loadFixture = () => {
  const town = headless({ size: "small", term: 45, land: "fair", seed: 5 })
  const text = readFileSync(new URL("../test/fixtures/save-v12-ritmo-0.23.json", import.meta.url), "utf8")
  const loaded = Effect.runSync(
    Effect.result(loadText(text).pipe(Effect.provideService(Storage, memoryStorage()), Effect.provideService(World, worldOf(town))))
  )
  if (loaded._tag !== "Success") throw new Error(`fixture did not load: ${JSON.stringify(loaded.failure)}`)
  return town
}

const census = (town: Headless) => {
  const c = town.snapshot().resources["Town/Census"] as { homes: number; settlers: number; citizens: number }
  return `${c.homes} homes, ${c.settlers + c.citizens} residents`
}

const timeRun = (town: Headless, seconds: number) => {
  const start = performance.now()
  town.run(seconds)
  return performance.now() - start
}

const median = (xs: Array<number>) => xs.toSorted((a, b) => a - b)[Math.floor(xs.length / 2)]!

// Determinism check: load + 30 s must match the fingerprint pinned in
// test/save.test.ts. A different value means the simulation changed.
const checkTown = loadFixture()
checkTown.run(30)
const fp = fingerprint(checkTown.snapshot())
console.log(`fingerprint after load + 30s: ${fp} ${fp === "2a6fb71367c4e0c67ecc735d1dc611db790d1949" ? "(matches pinned value)" : "(DIFFERS from pinned 2a6fb71367c4e0c67ecc735d1dc611db790d1949)"}`)

const runs: Array<number> = []
for (let i = 0; i < 5; i++) {
  const town = loadFixture()
  if (i === 0) console.log(`town: ${census(town)}, ${town.snapshot().entities.length} entities`)
  town.run(2) // warm-up: JIT, caches
  const ms = timeRun(town, 20) // 1200 ticks at 60 Hz
  runs.push(ms)
  console.log(`run ${i + 1}: 1200 ticks in ${ms.toFixed(1)} ms = ${(ms / 1200).toFixed(3)} ms/tick`)
}
const med = median(runs)
console.log(`median: ${med.toFixed(1)} ms for 1200 ticks = ${(med / 1200).toFixed(3)} ms/tick (${(1200 / (med / 1000)).toFixed(0)} ticks/s, 60 Hz needs 16.667 ms/tick; range ${Math.min(...runs).toFixed(1)}–${Math.max(...runs).toFixed(1)} ms)`)

// ── Phase 2: the same town, with a wave under way ────────────────────────
// A barracks and a tower by the hall (a free roadside spot, as a snapshot is
// changed), soldiers trained, then the next wave brought forward; timed once
// the raiders have reached the town and the fight is on, so the numbers
// cover towers shooting, soldiers walking and fighting, and raiders
// pathing — not just a wave still crossing the map.
import { canPlace, GridBuilder } from "../src/game/world/grid.ts"
import { kinds } from "../src/game/content/index.ts"

const armFixture = (town: Headless) => {
  town.change((s) => {
    s.resources["Town/Treasury"].coins = 5000
    const grid = new GridBuilder(s.resources["Town/Land"].mask)
    for (const e of s.entities) {
      const tile = e.components["Town/Tile"]
      if (tile) grid.claim(tile, e.id, e.components["Town/Road"] ? "road" : "building")
    }
    const hall = s.entities.find((e) => e.components["Town/TownHall"])!.components["Town/Tile"]
    const roadside = (cell: { x: number; y: number }, size: number) =>
      canPlace(grid.value(), { ...cell, size }) &&
      [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => grid.value().use[(cell.y + dy!) * 64 + (cell.x + dx!)] === "road")
    const push = (kind: "barracks" | "tower", at: { x: number; y: number }) => {
      s.entities.push({
        id: s.nextEntity++,
        components: {
          "Town/Tile": { ...at, size: kinds[kind].size },
          "Town/Building": { kind },
          "Town/Status": "idle",
          "Town/Staff": { needed: kinds[kind].workers, assigned: 0, apprentices: 0, nearby: 0 },
          "Town/Risk": { fire: 0, health: 0, order: 0, thefts: 0 },
          "Town/Condition": { value: 1000 }
        }
      })
      grid.claim({ ...at, size: kinds[kind].size }, s.nextEntity - 1, "building")
    }
    for (let r = 1; r <= 14; r++) {
      for (let y = hall.y - r; y <= hall.y + r; y++) for (let x = hall.x - r; x <= hall.x + r; x++) {
        if (Math.max(Math.abs(x - hall.x), Math.abs(y - hall.y)) !== r) continue
        if (roadside({ x, y }, 2)) { push("barracks", { x, y }); r = 99; break }
      }
    }
    for (let r = 1; r <= 14; r++) {
      for (let y = hall.y - r; y <= hall.y + r; y++) for (let x = hall.x - r; x <= hall.x + r; x++) {
        if (Math.max(Math.abs(x - hall.x), Math.abs(y - hall.y)) !== r) continue
        if (roadside({ x, y }, 1)) { push("tower", { x, y }); r = 99; break }
      }
    }
  })
}

const waveRuns: Array<number> = []
for (let i = 0; i < 5; i++) {
  const town = loadFixture()
  armFixture(town)
  town.run(30) // soldiers trained, tower staffed
  town.change((s) => {
    // The fifth wave, brought forward: fourteen raiders, so the fight lasts
    // the whole timed window instead of ending before it starts.
    s.resources["Town/Combat"] = { ...s.resources["Town/Combat"], enabled: true, wave: 4, state: "idle", nextAt: s.resources["Town/Time"].step + 60 }
  })
  // Wait until the raiders have reached the town: the fight, not the walk in.
  let engaged = false
  for (let waited = 0; waited < 60 && !engaged; waited += 5) {
    town.run(5)
    const s = town.snapshot()
    const hall = s.entities.find((e) => e.components["Town/TownHall"])!.components["Town/Tile"]
    engaged = s.entities.some((e) =>
      e.components["Town/Fighter"]?.side === "raider" &&
      Math.max(Math.abs(e.components["Town/Route"].cells[e.components["Town/Route"].index].x - hall.x), Math.abs(e.components["Town/Route"].cells[e.components["Town/Route"].index].y - hall.y)) <= 15)
  }
  const before = town.snapshot()
  const combat = before.resources["Town/Combat"] as { state: string; wave: number; raiders: number }
  const soldiers = before.entities.filter((e) => e.components["Town/Fighter"]?.side === "town").length
  const ms = timeRun(town, 20)
  const after = town.snapshot()
  const combatAfter = after.resources["Town/Combat"] as { state: string; raiders: number }
  waveRuns.push(ms)
  console.log(`wave run ${i + 1}: 1200 ticks in ${ms.toFixed(1)} ms = ${(ms / 1200).toFixed(3)} ms/tick (wave ${combat.wave} ${combat.state}, ${combat.raiders} raiders, ${soldiers} soldiers, engaged: ${engaged}; after: ${combatAfter.state}, ${combatAfter.raiders} raiders)`)
}
const waveMed = median(waveRuns)
console.log(`wave median: ${waveMed.toFixed(1)} ms for 1200 ticks = ${(waveMed / 1200).toFixed(3)} ms/tick (range ${Math.min(...waveRuns).toFixed(1)}–${Math.max(...waveRuns).toFixed(1)} ms)`)
