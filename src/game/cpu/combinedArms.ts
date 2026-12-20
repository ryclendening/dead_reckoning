import { flightRangeFor } from '../flightRules'
import { validateRecoveryPackage } from '../forwardBasing'
import type { CpuPlanningView } from './planningView'
import type { BaseAttackEstimate, BaseRelease, TacticalPackage } from './types'

export function combineAttacks(cap: number, ...plans: TacticalPackage[]): BaseAttackEstimate | undefined {
  const attacks = plans.flatMap(plan => plan.baseAttack ? [plan.baseAttack] : [])
  if (!attacks.length) return
  return {
    damageNow: Math.min(cap, attacks.reduce((total, attack) => total + attack.damageNow, 0)),
    followupDamage: Math.min(cap, attacks.reduce((total, attack) => total + attack.followupDamage, 0)),
    preparationRounds: Math.max(...attacks.map(attack => attack.preparationRounds)),
    releaseSeconds: Math.max(...attacks.map(attack => attack.releaseSeconds)),
  }
}

export function combineReleases(a: TacticalPackage, b: TacticalPackage): readonly BaseRelease[] | undefined {
  return a.baseReleases && b.baseReleases ? [...a.baseReleases, ...b.baseReleases] : a.baseReleases ?? b.baseReleases
}

/** Keep one fighter plan per assignment of strike, defense or hold and one
 * bomber run per escort choice. Two fighters give at most eight nonempty
 * assignments, independent of the number of waypoints or known sites. */
export function mixedPackages(
  view: CpuPlanningView,
  fighters: TacticalPackage[],
  bombers: TacticalPackage[],
  score: (plan: TacticalPackage) => number,
): TacticalPackage[] {
  const base = view.cpu.sites.find(site => site.kind === 'base' && site.health > 0)
  if (!base || !bombers.length) return []
  const wings = new Map<string, TacticalPackage>()
  const runs = new Map<string, TacticalPackage>()
  function retain(set: Map<string, TacticalPackage>, key: string, plan: TacticalPackage) {
    const current = set.get(key)
    if (!current || score(plan) > score(current)) set.set(key, plan)
  }
  for (const plan of fighters) {
    // Wing packages also carry the shared recon order paired in by
    // fighterActions. That order survives the merge (see below), so only the
    // fighter assignments decide eligibility for a mixed package.
    const wing = plan.orders.filter(o => o.sortieOrdered !== false && o.role === 'fighter')
    if (!wing.length || wing.some(o => o.protectedTargetId ||
      !(o.strikeTargetId === base.id || o.mission === 'defensive-cap' || o.mission === 'forward-patrol'))) continue
    retain(wings, wing.map(o => o.id + (o.strikeTargetId ? '/strike' : '/defend')).join('|'), plan)
  }
  for (const plan of bombers) {
    if (!plan.baseAttack) continue
    const escort = plan.orders.find(o => o.sortieOrdered !== false && o.protectedTargetId)
    retain(runs, escort?.id ?? 'unescorted', plan)
  }

  const combinations: TacticalPackage[] = []
  for (const run of runs.values()) {
    const assigned = new Map(run.orders.filter(o => o.sortieOrdered !== false).map(o => [o.id, o]))
    for (const wing of wings.values()) {
      if (wing.orders.some(o => o.sortieOrdered !== false && assigned.has(o.id))) continue
      const orders = wing.orders.map(o => assigned.get(o.id) ?? o)
      const active = new Set(orders.filter(o => o.sortieOrdered !== false).map(o => o.id))
      if (!validateRecoveryPackage({playerAssets:view.assets, squadrons:orders, terrain:view.context.terrain}, flightRangeFor, active).valid) continue
      const a = wing.predicted, b = run.predicted
      const baseAttack = combineAttacks(base.health, wing, run)!
      combinations.push({
        id: `mixed:${wing.id}|${run.id}`, orders, purchases: [], baseAttack, baseReleases: combineReleases(wing, run), discoveryPayoff: wing.discoveryPayoff,
        summary: orders.filter(o => active.has(o.id)).map(o => `${o.callsign} ${o.protectedTargetId ? 'escort' : o.mission}`).join(', '),
        checks: ['recovered base', 'distinct flight assignments', 'shared recovery / capacity / fuel'],
        predicted: {
          ...a,
          baseDamage: baseAttack.damageNow / base.health,
          ownBaseRiskReduced: Math.min(1, a.ownBaseRiskReduced + b.ownBaseRiskReduced),
          futureStrikeAccessGain: Math.min(1, a.futureStrikeAccessGain + b.futureStrikeAccessGain),
          expectedAircraftLoss: a.expectedAircraftLoss + b.expectedAircraftLoss,
          ingressAircraftLoss: (a.ingressAircraftLoss ?? a.expectedAircraftLoss) + (b.ingressAircraftLoss ?? b.expectedAircraftLoss),
          roundsUntilPayoff: Math.max(a.roundsUntilPayoff, b.roundsUntilPayoff),
        },
      })
    }
  }
  return combinations
}
