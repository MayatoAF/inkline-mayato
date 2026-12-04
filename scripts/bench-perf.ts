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
console.log(`fingerprint after load + 30s: ${fp} ${fp === "ee7b33618621c20108e482b6f96ef7c7686c3b84" ? "(matches pinned value)" : "(DIFFERS from pinned ee7b33618621c20108e482b6f96ef7c7686c3b84)"}`)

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
