/**
 * Local combat (Phase 2): the numbers, in one place, so the balance work
 * tunes them without touching the systems. Steps are 60 Hz ticks; a
 * minute of game time is 3600 steps.
 */
import { stepsOf } from "../content/index.ts"

/** A raider in wave `n`: more of them, and tougher, as the waves go on. */
export const raiderOf = (wave: number) => ({
  count: Math.min(24, 4 + 2 * wave),
  hp: 30 + 5 * wave,
  dmg: 5,
  range: 1
})

export const combat = {
  /** Steps between combat ticks (4 a second): fights and waves are reckoned this often, not every tick. */
  ticks: 15,
  /** Steps a fighter waits between blows (half a second). */
  blowTicks: 30,
  /** Soldiers the town may have at once, all barracks together. */
  garrison: 24,
  /** Coins training one soldier costs. */
  trainCost: 10,
  /** Steps between one soldier trained and the next, per barracks (10 s). */
  trainTicks: stepsOf(10),
  /** Steps from the first defence standing to the first wave's arrival (90 s); the warning comes `warningTicks` before. */
  firstWaveTicks: stepsOf(90),
  warningTicks: stepsOf(30),
  /** Steps between one wave beaten off and the next arriving (150 s). */
  waveGapTicks: stepsOf(150),
  /** Steps a wave may last before its raiders give up and leave (300 s). */
  waveTimeoutTicks: stepsOf(300),
  /** Cells a soldier walks to a raider it can see. */
  aggro: 8,
  /** Cells a tower shoots across. */
  towerRange: 9,
  /** What a tower's shot does. */
  towerDmg: 15,
  /** A soldier: high health, a short reach. */
  soldier: { hp: 60, dmg: 8, range: 2 },
  /** The town hall's health once combat is on (its `Condition`, not wear: see `Decay`). */
  hallHp: 300,
  /** A soldier's coat, a raider's: what their walkers wear. */
  soldierColor: 0x3d4f6e,
  raiderColor: 0x7a2e2e
} as const
