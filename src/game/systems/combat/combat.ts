/**
 * Local combat (Phase 2): the town's defence against waves of raiders.
 * Off until the town builds its first defence (a barracks, a tower, or a
 * wall); then raiders come in waves from the edge of the land, and the
 * town's soldiers and towers fight them on their own. The player only
 * builds: no orders, no selecting units.
 *
 * A soldier is a walker with a `Fighter` (see `schema.ts`): it patrols
 * the roads, walks to a raider it can see, and fights it. A raider walks
 * its own way across the land — a short land path to beside what it means
 * to tear down, re-aimed as it walks, and `Walk` lets a fighter step off
 * the road — and tears down whatever stands in its way. A building's health is its `Condition`, as wear
 * leaves it; at nothing it falls into ruin, as a collapse does. The town
 * hall's health is a `Condition` too, given to it when combat begins
 * (it neither burns nor wears: see `Decay`). When the town hall falls,
 * `Judge` ends the term defeated.
 *
 * Runs every `combat.ticks` steps (four times a second), so a fight costs
 * little: at most `combat.garrison` soldiers and one wave of raiders,
 * each doing one short scan of what stands. Nothing here allocates per
 * frame, and nothing here touches the renderer.
 */
import * as Random from "@typeonce/ritmo/Random"

import { combat, raiderOf } from "../../rules/combat.ts"
import { ruinDraft } from "../../world/archetypes.ts"
import { around, doors, isRoad, key, nearest, ownerAt, pathTo, reach, useAt, type TileLike } from "../../world/grid.ts"
import { GRID, inside, type Point } from "../../world/iso.ts"
import { placeName, type Landmark } from "../../world/places.ts"
import { elapsed, write } from "../shared.ts"
import {
  Building, Burning, Charter, Chronicle, Combat, Condition, Fate, Figure, Fighter, Game, Grid, House, Paused, Rising,
  Rng, Route, Ruin, Site, Staff, Tile, Time, TownHall, Treasury, WalkerOf, type GridValue
} from "../../schema.ts"
import type { KindId } from "../../content/index.ts"

const cheb = (a: Point, b: Point): number => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))

/** Chebyshev distance from a cell to a tile, without building its cells. */
const distToTile = (from: Point, tile: TileLike): number => {
  const dx = from.x < tile.x ? tile.x - from.x : from.x > tile.x + tile.size - 1 ? from.x - (tile.x + tile.size - 1) : 0
  const dy = from.y < tile.y ? tile.y - from.y : from.y > tile.y + tile.size - 1 ? from.y - (tile.y + tile.size - 1) : 0
  return Math.max(dx, dy)
}

const arrived = (route: { readonly cells: ReadonlyArray<Point>; readonly index: number }): boolean => route.index >= route.cells.length - 1

/** Defence kinds: what opts a town into combat. */
const military = (kind: KindId): boolean => kind === "barracks" || kind === "tower" || kind === "wall"

/**
 * A land path from `from` to the first cell `isGoal` accepts: a breadth-first
 * walk over cells a raider can stand on (not water, not a building), so one
 * walks around a lake instead of pacing its shore. The path leaves `from`
 * out (a route starts where the walker stands) and is capped at `maxSteps`:
 * a raider re-aims often, and a stale path is short. Empty when no goal
 * cell can be reached at all — a wall in the way, say.
 */
const landPath = (grid: GridValue, from: Point, isGoal: (c: Point) => boolean, maxSteps = 12): Array<Point> => {
  const seen = new Uint8Array(GRID * GRID)
  const prev = new Int32Array(GRID * GRID).fill(-1)
  const queue: Array<number> = [key(from.x, from.y)]
  seen[key(from.x, from.y)] = 1
  let found = -1
  for (let head = 0; head < queue.length; head++) {
    const k = queue[head]!
    const x = k % GRID, y = Math.floor(k / GRID)
    if (!(x === from.x && y === from.y) && isGoal({ x, y })) { found = k; break }
    for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]] as const) {
      if (!inside(nx, ny)) continue
      const nk = key(nx, ny)
      if (seen[nk]) continue
      const use = useAt(grid, nx, ny)
      if (use === "water" || use === "void" || use === "building" || use === "house") continue
      seen[nk] = 1
      prev[nk] = k
      queue.push(nk)
    }
  }
  if (found < 0) return []
  const path: Array<Point> = []
  for (let k = found; k >= 0 && path.length < maxSteps; k = prev[k]!) path.unshift({ x: k % GRID, y: Math.floor(k / GRID) })
  return path.slice(1)
}

/**
 * The building or home nearest to `from` that stands on the way: one whose
 * cell touches land a raider can reach. A wall across the only way in is
 * torn down, not walked around — there is no way around it.
 */
const nearestBlocker = (grid: GridValue, from: Point): number | null => {
  const seen = new Uint8Array(GRID * GRID)
  const queue: Array<number> = [key(from.x, from.y)]
  seen[key(from.x, from.y)] = 1
  for (let head = 0; head < queue.length; head++) {
    const k = queue[head]!
    const x = k % GRID, y = Math.floor(k / GRID)
    for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]] as const) {
      if (!inside(nx, ny)) continue
      const use = useAt(grid, nx, ny)
      if (use === "building" || use === "house") return ownerAt(grid, nx, ny)
      const nk = key(nx, ny)
      if (seen[nk] || use === "water" || use === "void") continue
      seen[nk] = 1
      queue.push(nk)
    }
  }
  return null
}

export const CombatSystem = Game.System(
  "Town/Combat",
  {
    queries: {
      fighters: Game.Query({ selection: { fighter: Game.Query.write(Fighter), route: Game.Query.write(Route) } }),
      buildings: Game.Query({
        selection: {
          tile: Game.Query.read(Tile),
          building: Game.Query.read(Building),
          condition: Game.Query.write(Condition),
          staff: Game.Query.read(Staff),
          site: Game.Query.optional(Site),
          rising: Game.Query.optional(Rising),
          burning: Game.Query.optional(Burning),
          paused: Game.Query.optional(Paused)
        }
      }),
      houses: Game.Query({ selection: { tile: Game.Query.read(Tile), house: Game.Query.read(House), condition: Game.Query.write(Condition) } }),
      halls: Game.Query({ selection: { tile: Game.Query.read(Tile), condition: Game.Query.optional(Condition) }, with: [TownHall] })
    },
    resources: {
      time: Game.System.readResource(Time),
      charter: Game.System.readResource(Charter),
      grid: Game.System.readResource(Grid),
      rng: Game.System.writeResource(Rng),
      treasury: Game.System.writeResource(Treasury),
      fate: Game.System.readResource(Fate),
      combat: Game.System.writeResource(Combat),
      chronicle: Game.System.writeResource(Chronicle)
    },
    commands: Game.System.commands(
      Game.System.spawns(Figure, Route, Fighter, Ruin),
      Game.System.inserts(Condition),
      Game.System.despawns(Tile, Route),
      Game.System.relates(WalkerOf)
    )
  },
  ({ queries, resources, commands }) => {
    const tick = resources.time.get().step
    if (tick % combat.ticks !== 0) return
    if (resources.fate.get().state !== "playing") return
    const grid = resources.grid.get()
    const t = elapsed(resources.time.get(), resources.charter.get())
    const news = (event: Parameters<typeof write>[2], alarm = false, at: Point | null = null) => write(resources.chronicle, t, event, alarm, at)
    const random = Random.draw(resources.rng)
    const next = { ...resources.combat.get() }

    const { data } = queries.buildings
    const houseData = queries.houses.data
    const fighterData = queries.fighters.data
    const hallData = queries.halls.data

    // What stands: every building and home, and the town hall among them.
    interface Structure { readonly id: number; readonly tile: TileLike; readonly kind: KindId | null; readonly house: boolean }
    const structures: Array<Structure> = []
    const landmarks: Array<Landmark> = []
    for (const entity of queries.buildings.each()) {
      if (data.site.has(entity) || data.rising.has(entity)) continue
      const tile = data.tile.get(entity)
      const kind = data.building.get(entity).kind
      structures.push({ id: entity.id, tile, kind, house: false })
      landmarks.push({ kind, ...tile })
    }
    for (const entity of queries.houses.each()) {
      const tile = houseData.tile.get(entity)
      structures.push({ id: entity.id, tile, kind: null, house: true })
    }
    const byId = new Map(structures.map((s) => [s.id, s]))
    const buildingById = new Map(queries.buildings.each().map((e) => [e.id as number, e]))
    const houseById = new Map(queries.houses.each().map((e) => [e.id as number, e]))
    const hall = queries.halls.each()[0]

    // ── Opting in ───────────────────────────────────────────────────────
    // The first defence standing wakes combat: the town hall gains health,
    // and the first wave is due. A town that never builds one never hears
    // of raiders, and plays exactly as before.
    if (!next.enabled) {
      if (!structures.some((s) => s.kind !== null && military(s.kind))) return
      next.enabled = true
      next.wave = 0
      next.state = "idle"
      next.nextAt = tick + combat.firstWaveTicks
      next.began = 0
      next.lost = 0
      next.raiders = 0
      if (hall && !hallData.condition.has(hall)) commands.insert(hall, [Condition, { value: combat.hallHp }])
    }

    // ── The waves ───────────────────────────────────────────────────────
    const fighters = queries.fighters.each()
    const liveRaiders = () => fighters.filter((e) => !dead.has(e.id) && fighterData.fighter.get(e).side === "raider").length
    const dead = new Set<number>()
    const razed = new Set<number>()
    if (next.state === "idle" && tick >= next.nextAt - combat.warningTicks && tick < next.nextAt) {
      next.state = "warning"
      const wave = raiderOf(next.wave + 1)
      news({ _tag: "raid", wave: next.wave + 1, raiders: wave.count }, true)
    }
    if (next.state === "active") {
      const alive = liveRaiders()
      next.raiders = alive
      if (alive === 0 || tick - next.began > combat.waveTimeoutTicks) {
        // Beaten off — or gone, after too long with nothing left to tear down.
        if (alive > 0) for (const e of fighters) if (fighterData.fighter.get(e).side === "raider" && !dead.has(e.id)) { commands.despawn(e); dead.add(e.id) }
        news({ _tag: "raidOver", wave: next.wave, lost: next.lost })
        next.state = "idle"
        next.nextAt = tick + combat.waveGapTicks
        next.began = 0
        next.raiders = 0
      }
    }
    if ((next.state === "idle" || next.state === "warning") && tick >= next.nextAt) {
      next.wave += 1
      next.state = "active"
      next.began = tick
      next.lost = 0
      const wave = raiderOf(next.wave)
      // Land on the edge of the island: the shore cells, spread out.
      const shore: Array<Point> = []
      for (let y = 0; y < GRID; y++) {
        for (let x = 0; x < GRID; x++) {
          if (x > 2 && y > 2 && x < GRID - 3 && y < GRID - 3) continue
          const use = useAt(grid, x, y)
          if (use === "empty" || use === "tree" || use === "road") shore.push({ x, y })
        }
      }
      if (shore.length === 0) for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) if (useAt(grid, x, y) === "empty") shore.push({ x, y })
      let spawned = 0
      for (let n = 0; n < wave.count && shore.length > 0; n++) {
        const at = shore.splice(Math.floor(random.next() * shore.length), 1)[0]!
        const draft = Game.Command.spawn(
          [Figure, { role: "walker", color: combat.raiderColor }],
          [Route, { cells: [at], index: 0, step: 0 }],
          [Fighter, { side: "raider", hp: wave.hp, maxHp: wave.hp, dmg: wave.dmg, range: wave.range, cooldown: 0 }]
        )
        commands.spawn(draft)
        spawned += 1
      }
      // Spawned raiders join the queries only next step: count them now,
      // or the wave would end in the same tick for want of a raider.
      next.raiders = spawned
    }

    // ── Hurting ─────────────────────────────────────────────────────────
    const hurtFighter = (id: number, dmg: number) => {
      const row = fighters.find((e) => e.id === id)
      if (!row || dead.has(id)) return
      const f = fighterData.fighter.get(row)
      const hp = f.hp - dmg
      if (hp <= 0) {
        commands.despawn(row)
        dead.add(id)
      } else fighterData.fighter.set(row, { ...f, hp })
    }
    const hurtStructure = (id: number, dmg: number) => {
      if (razed.has(id)) return
      const s = byId.get(id)
      if (!s) return
      const row = s.house ? houseById.get(id) : buildingById.get(id)
      if (!row) return
      const cond = s.house ? houseData.condition.get(row) : data.condition.get(row)
      if (!cond) return
      const value = cond.value - dmg
      if (value <= 0) {
        commands.despawn(row)
        commands.spawn(ruinDraft(s.tile, "collapsed"))
        news({ _tag: "razed", kind: s.kind, place: placeName(landmarks, s.tile) }, true, s.tile)
        razed.add(id)
        next.lost += 1
      } else if (s.house) houseData.condition.set(row, { value })
      else data.condition.set(row, { value })
    }

    // ── Training ────────────────────────────────────────────────────────
    // A staffed barracks trains a soldier every `trainTicks`, while the
    // garrison has room and the treasury can pay for one.
    if (tick % combat.trainTicks === 0) {
      let town = fighters.filter((e) => fighterData.fighter.get(e).side === "town").length
      if (town < combat.garrison) {
        let coins = resources.treasury.get().coins
        for (const entity of queries.buildings.each()) {
          if (town >= combat.garrison || coins < combat.trainCost) break
          if (data.building.get(entity).kind !== "barracks") continue
          if (data.site.has(entity) || data.rising.has(entity) || data.burning.has(entity) || data.paused.has(entity)) continue
          if (data.staff.get(entity).assigned <= 0) continue
          const tile = data.tile.get(entity)
          const door = doors(grid, tile)[0] ?? { x: tile.x, y: tile.y }
          const draft = Game.Command.spawn(
            [Figure, { role: "walker", color: combat.soldierColor }],
            [Route, { cells: [door], index: 0, step: 0 }],
            [Fighter, { side: "town", hp: combat.soldier.hp, maxHp: combat.soldier.hp, dmg: combat.soldier.dmg, range: combat.soldier.range, cooldown: 0 }]
          )
          commands.spawn(Game.Command.relate(draft, WalkerOf, entity.id))
          coins -= combat.trainCost
          town += 1
        }
        if (coins !== resources.treasury.get().coins) resources.treasury.set({ coins })
      }
    }

    // ── Towers ──────────────────────────────────────────────────────────
    // A staffed tower shoots the nearest raider in range, every half second.
    if (tick % combat.blowTicks === 0) {
      for (const entity of queries.buildings.each()) {
        if (data.building.get(entity).kind !== "tower") continue
        if (data.site.has(entity) || data.rising.has(entity) || data.burning.has(entity) || data.paused.has(entity)) continue
        if (data.staff.get(entity).assigned <= 0) continue
        const tile = data.tile.get(entity)
        let best: { readonly id: number; readonly d: number } | null = null
        for (const e of fighters) {
          if (dead.has(e.id)) continue
          const f = fighterData.fighter.get(e)
          if (f.side !== "raider") continue
          const route = fighterData.route.get(e)
          const d = distToTile(route.cells[route.index]!, tile)
          if (d <= combat.towerRange && (best === null || d < best.d)) best = { id: e.id, d }
        }
        if (best) hurtFighter(best.id, combat.towerDmg)
      }
    }

    // ── The fighters ────────────────────────────────────────────────────
    // Each one cools down, finds the nearest enemy, fights it when close,
    // or walks towards it. A soldier patrols the roads when nothing is in
    // sight; a raider walks straight at the nearest thing to tear down.
    for (const entity of fighters) {
      if (dead.has(entity.id)) continue
      const f = fighterData.fighter.get(entity)
      const route = fighterData.route.get(entity)
      const at = route.cells[route.index]!
      const cooldown = Math.max(0, f.cooldown - combat.ticks)
      if (cooldown !== f.cooldown) fighterData.fighter.set(entity, { ...f, cooldown })

      if (f.side === "town") {
        // The nearest raider in sight.
        let best: { readonly id: number; readonly cell: Point; readonly d: number } | null = null
        for (const e of fighters) {
          if (e.id === entity.id || dead.has(e.id)) continue
          const other = fighterData.fighter.get(e)
          if (other.side !== "raider") continue
          const cell = fighterData.route.get(e).cells[fighterData.route.get(e).index]!
          const d = cheb(at, cell)
          if (d <= combat.aggro && (best === null || d < best.d)) best = { id: e.id, cell, d }
        }
        if (best && best.d <= f.range) {
          if (cooldown <= 0) {
            hurtFighter(best.id, f.dmg)
            fighterData.fighter.set(entity, { ...fighterData.fighter.get(entity), cooldown: combat.blowTicks })
          }
          continue
        }
        if (!arrived(route)) continue
        if (best) {
          // Walk the roads towards the raider: to a road beside it, or to the nearest door of what it stands by.
          const roads = reach(grid, [at])
          const near = around({ ...best.cell, size: 1 }, 3).filter((c) => isRoad(grid, c.x, c.y))
          const found = nearest(roads, near)
          if (!found) continue
          const path = pathTo(roads, found.cell)
          if (path.length > 1) fighterData.route.set(entity, { cells: path.slice(0, 24), index: 0, step: 0 })
          continue
        }
        // Nothing in sight: patrol — a road within twenty steps, picked at random.
        if (!isRoad(grid, at.x, at.y)) continue
        const roads = reach(grid, [at])
        const near: Array<Point> = []
        for (let k = 0; k < GRID * GRID; k++) {
          const d = roads.distance[k]!
          if (d > 0 && d <= 20) near.push({ x: k % GRID, y: Math.floor(k / GRID) })
        }
        if (near.length === 0) continue
        const goal = near[Math.floor(random.next() * near.length)]!
        const path = pathTo(roads, goal)
        if (path.length > 1) fighterData.route.set(entity, { cells: path.slice(0, 24), index: 0, step: 0 })
      } else {
        // The nearest thing to tear down: a soldier, a building, or a home.
        let target: { readonly id: number; readonly cell: Point; readonly d: number; readonly structure: boolean } | null = null
        for (const e of fighters) {
          if (e.id === entity.id || dead.has(e.id)) continue
          const other = fighterData.fighter.get(e)
          if (other.side !== "town") continue
          const cell = fighterData.route.get(e).cells[fighterData.route.get(e).index]!
          const d = cheb(at, cell)
          if (best(target, d)) target = { id: e.id, cell, d, structure: false }
        }
        for (const s of structures) {
          if (razed.has(s.id)) continue
          const d = distToTile(at, s.tile)
          if (best(target, d)) target = { id: s.id, cell: nearestCell(at, s.tile), d, structure: true }
        }
        if (!target) continue
        if (target.d <= f.range) {
          if (cooldown <= 0) {
            if (target.structure) hurtStructure(target.id, f.dmg)
            else hurtFighter(target.id, f.dmg)
            fighterData.fighter.set(entity, { ...fighterData.fighter.get(entity), cooldown: combat.blowTicks })
          }
          continue
        }
        if (!arrived(route)) continue
        // A land path to beside the target, so a raider walks around a lake
        // instead of pacing its shore; when no path exists — a wall across
        // the only way in — the nearest wall in the way is torn down.
        const beside = (id: number) => (c: Point) => distToTile(c, byId.get(id)!.tile) === 1
        let path = landPath(grid, at, target.structure ? beside(target.id) : (c) => c.x === target.cell.x && c.y === target.cell.y)
        if (path.length === 0 && target.structure) {
          const block = nearestBlocker(grid, at)
          if (block !== null && byId.has(block)) {
            const d = distToTile(at, byId.get(block)!.tile)
            if (d <= f.range) {
              if (cooldown <= 0) {
                hurtStructure(block, f.dmg)
                fighterData.fighter.set(entity, { ...fighterData.fighter.get(entity), cooldown: combat.blowTicks })
              }
              continue
            }
            path = landPath(grid, at, beside(block))
          }
        }
        if (path.length > 0) fighterData.route.set(entity, { cells: [at, ...path], index: 0, step: 0 })
      }
    }

    // ── What the page reads ─────────────────────────────────────────────
    const c = resources.combat.get()
    if (next.enabled !== c.enabled || next.wave !== c.wave || next.state !== c.state || next.nextAt !== c.nextAt || next.began !== c.began || next.lost !== c.lost || next.raiders !== c.raiders)
      resources.combat.set(next)
  }
)

/** The nearer of two distances wins; a tie keeps the first found. */
const best = (target: { readonly d: number } | null, d: number): boolean => target === null || d < target.d

/** The cell of a tile nearest to `from`. */
const nearestCell = (from: Point, tile: TileLike): Point => {
  const x = Math.max(tile.x, Math.min(from.x, tile.x + tile.size - 1))
  const y = Math.max(tile.y, Math.min(from.y, tile.y + tile.size - 1))
  return { x, y }
}
