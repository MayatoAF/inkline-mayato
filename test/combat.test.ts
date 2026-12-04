/**
 * Local combat, headless: a town that never builds a defence never hears of
 * raiders; a barracks opts the town in and trains soldiers on its own; a
 * defended town beats the first wave off; an undefended one loses a building
 * to it; and a town hall torn down is a town defeated. Each check runs the
 * real simulation, from a town put into the situation through its snapshot.
 */
import assert from "node:assert/strict"
import { test } from "node:test"

import { kinds } from "../src/game/content/index.ts"
import { headless, type Snapshot } from "../src/game/headless.ts"
import { combat } from "../src/game/rules/combat.ts"
import type { Event } from "../src/game/said.ts"

/** The chronicle as the simulation keeps it: data, an event a line. */
const news = (s: Snapshot): ReadonlyArray<Event> => (s.resources["Town/Chronicle"].lines as ReadonlyArray<{ readonly event: Event }>).map((l) => l.event)

const charter = { size: "small", term: 45, land: "fair", seed: 11 } as const

const fighters = (s: Snapshot, side: "town" | "raider") =>
  s.entities.filter((e) => e.components["Town/Fighter"]?.side === side)
const buildings = (s: Snapshot, kind: string) =>
  s.entities.filter((e) => e.components["Town/Building"]?.kind === kind)

/**
 * A street east from the hall's ring road, with homes along it and the
 * defences asked for standing on it, staffed from those homes. The hall
 * stands at (30, 30), three cells wide, its ring road at 29 and 33.
 */
const arm = (town: ReturnType<typeof headless>, defences: ReadonlyArray<"barracks" | "tower" | "wall">) => {
  town.edit({ type: "roads", cells: Array.from({ length: 8 }, (_, i) => ({ x: 34 + i, y: 30 })) })
  town.run(1)
  town.change((s) => {
    s.resources["Town/Treasury"].coins = 5000
    const push = (components: Record<string, unknown>) => { s.entities.push({ id: s.nextEntity++, components }) }
    for (const x of [34, 35, 36]) push({
      "Town/Tile": { x, y: 29, size: 1 },
      "Town/House": { tier: 1, residents: 10, food: 0, bread: 0, cloth: 0, faith: 0, furniture: 0, clock: 0 },
      "Town/Risk": { fire: 0, health: 0, order: 0, thefts: 0 },
      "Town/Condition": { value: 1000 }
    })
    const at: Record<string, { x: number; y: number }> = { barracks: { x: 34, y: 31 }, tower: { x: 37, y: 31 }, wall: { x: 40, y: 31 } }
    for (const kind of defences) push({
      "Town/Tile": { ...at[kind], size: kinds[kind].size },
      "Town/Building": { kind },
      "Town/Status": "idle",
      "Town/Staff": { needed: kinds[kind].workers, assigned: 0, apprentices: 0, nearby: 0 },
      "Town/Risk": { fire: 0, health: 0, order: 0, thefts: 0 },
      "Town/Condition": { value: 1000 }
    })
  })
  town.run(1)
}

/** The next wave, brought forward: due a second from now, so the town itself announces it and it lands. */
const hasten = (town: ReturnType<typeof headless>) => {
  town.change((s) => {
    const c = s.resources["Town/Combat"]
    s.resources["Town/Combat"] = { ...c, enabled: true, state: "idle", nextAt: s.resources["Town/Time"].step + 60 }
  })
}

test("a town that never builds a defence never hears of raiders", () => {
  const town = headless(charter)
  town.run(200)
  const s = town.snapshot()
  assert.deepEqual(s.resources["Town/Combat"], { enabled: false, wave: 0, state: "idle", nextAt: 0, began: 0, lost: 0, raiders: 0 })
  assert.equal(fighters(s, "town").length, 0)
  assert.equal(fighters(s, "raider").length, 0)
  assert.equal(news(s).some((e) => e._tag === "raid" || e._tag === "raidOver"), false)
})

test("a barracks opts the town in, and trains soldiers on its own for coin", () => {
  const town = headless(charter)
  arm(town, ["barracks"])
  town.run(2)
  const opted = town.snapshot()
  assert.equal(opted.resources["Town/Combat"].enabled, true, "the first defence standing opts the town in")
  assert.equal(opted.resources["Town/Combat"].state, "idle", "the first wave is due, not yet announced")
  assert(opted.resources["Town/Combat"].nextAt > opted.resources["Town/Time"].step, "the first wave has a due step")
  // The warning comes thirty seconds before the wave lands.
  town.change((s) => { s.resources["Town/Combat"].nextAt = s.resources["Town/Time"].step + 600 })
  town.run(2)
  assert.equal(town.snapshot().resources["Town/Combat"].state, "warning", "the wave is announced before it lands")
  const coins = opted.resources["Town/Treasury"].coins
  town.run(25)
  const s = town.snapshot()
  const soldiers = fighters(s, "town")
  assert(soldiers.length >= 2, `two soldiers trained in 25 s, got ${soldiers.length}`)
  assert(soldiers.every((f) => f.components["Town/Fighter"].hp === combat.soldier.hp))
  // Taxes and upkeep move coins in the same window, so the check allows the
  // town's small economy: training still outweighs it.
  assert(s.resources["Town/Treasury"].coins < coins, "training costs coin")
  assert(coins - s.resources["Town/Treasury"].coins >= soldiers.length * combat.trainCost - 50, "each soldier costs its training")
})

test("a defended town beats the first wave off and loses nothing", () => {
  const town = headless(charter)
  arm(town, ["barracks", "tower"])
  town.run(30) // soldiers must be standing before the wave lands
  assert(fighters(town.snapshot(), "town").length > 0, "soldiers trained before the wave")
  hasten(town)
  town.run(120)
  const s = town.snapshot()
  assert.equal(s.resources["Town/Combat"].wave, 1, "one wave came")
  assert.equal(fighters(s, "raider").length, 0, "no raider stands")
  assert.equal(news(s).some((e) => e._tag === "raid" && e.wave === 1), true, "the wave was announced")
  assert.equal(news(s).some((e) => e._tag === "raidOver" && e.wave === 1 && e.lost === 0), true, "the wave was beaten off with nothing lost")
})

test("an undefended town loses a building to the first wave", () => {
  const town = headless(charter)
  arm(town, [])
  hasten(town)
  town.run(120)
  const s = town.snapshot()
  assert.equal(news(s).some((e) => e._tag === "raid" && e.wave === 1), true, "the wave came")
  assert.equal(news(s).some((e) => e._tag === "razed"), true, "a building or home was torn down")
})

test("a raider beside a wall tears the wall down instead of walking past it", () => {
  const town = headless(charter)
  arm(town, ["wall"])
  town.run(2)
  assert.equal(town.snapshot().resources["Town/Combat"].enabled, true, "a wall opts the town in too")
  town.change((s) => {
    const wall = s.entities.find((e) => e.components["Town/Building"]?.kind === "wall")!
    wall.components["Town/Condition"].value = 20
    s.entities.push({
      id: s.nextEntity++,
      components: {
        "Town/Figure": { role: "walker", color: combat.raiderColor },
        "Town/Route": { cells: [{ x: 40, y: 30 }], index: 0, step: 0 },
        "Town/Fighter": { side: "raider", hp: 35, maxHp: 35, dmg: 5, range: 1, cooldown: 0 }
      }
    })
  })
  town.run(5)
  const s = town.snapshot()
  assert.equal(news(s).some((e) => e._tag === "razed" && e.kind === "wall"), true, "the wall was torn down")
})

test("a town hall torn down while combat is on is a town defeated", () => {
  const town = headless(charter)
  arm(town, ["barracks"])
  town.run(2)
  assert.equal(town.snapshot().resources["Town/Combat"].enabled, true)
  town.change((s) => {
    const hall = s.entities.find((e) => e.components["Town/TownHall"])!
    s.entities.splice(s.entities.indexOf(hall), 1)
    // A walker bound for the hall goes with it, or the town cannot load:
    // a relation is a source and its targets.
    for (const name of Object.keys(s.relations)) s.relations[name] = (s.relations[name] ?? []).filter((pair) => pair[0] !== hall.id && !pair[1].includes(hall.id))
  })
  town.run(2)
  const s = town.snapshot()
  assert.equal(s.resources["Town/Fate"].state, "lost")
  assert.equal(s.resources["Town/Fate"].reason, "defeated")
  assert.equal(news(s).some((e) => e._tag === "defeated"), true, "the fall is in the chronicle")
})
