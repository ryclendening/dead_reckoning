import { describe, expect, it } from 'vitest'
import { confirmedStrikeTarget, groundStrikeTargets } from './campaign'
import { initialPlacementValidator, placeInitialAsset } from './campaignPlacement'
import { confirmCampaignSetup, SETUP_REQUIRED_ASSET_IDS } from './campaignSetup'
import { executeEconomyCommand, openAdaptPhaseImmediately } from './economy'
import { applyRound, resolveRound } from './engine'
import { distanceBetween, validateRecoveryPackage } from './forwardBasing'
import { maxEscortRoute } from './escortRoute'
import { flightRangeFor } from './flightRules'
import { axialToPoint } from './hex'
import { planBombingTarget } from './groundStrikePlanning'
import { mapProtectOrder, mapStrikeOrder, resetMapOrder } from './mapPlanning'
import { generateRouteTemplate } from './routeTemplates'
import { RECON_GROUND_OBSERVATION_RANGE } from './siteObservation'
import { createTutorial, createTutorialExercise, trainingDefenseStation, trainingOrder, trainingOrderPlotted, forwardSiteHint, TRAINING_SEARCH, TRAINING_PROTECT_MIN_RADIUS, TRAINING_PROTECT_MAX_RADIUS, TUTORIAL_BOMB_TARGETS, TUTORIAL_DEFENSE_ROUND, TUTORIAL_ROUNDS, tutorialDebrief, tutorialOrderReady, tutorialStrikeRound } from './tutorial'
import type { MatchState, Point, Squadron } from './types'

function deploy() {
  const draft = createTutorial()
  const placed = SETUP_REQUIRED_ASSET_IDS.reduce((state, id) =>
    placeInitialAsset(state, id, draft.playerAssets.find(site => site.id === id)!.position), draft)
  return confirmCampaignSetup(placed)
}

function fly(state: MatchState, order: Squadron) {
  const plan = {
    ...state,
    squadrons: state.squadrons.map(s => s.id === order.id ? {
      ...order, sortieOrdered: true, plannedRecoveryFieldId: order.plannedRecoveryFieldId ?? 'p-base',
    } : { ...s, sortieOrdered: false }),
  }
  expect(tutorialOrderReady(plan, new Set([order.id]))).toBe(true)
  expect(validateRecoveryPackage(plan, flightRangeFor, new Set([order.id])).valid).toBe(true)
  expect(plan.cpu?.plan?.orders.every(s => !s.sortieOrdered)).toBe(true)
  const result = resolveRound(plan)
  expect(result.friendlyLosses).toBe(0)
  return applyRound(plan, result)
}

function scout(plan: MatchState, point: Point) {
  const raven = plan.squadrons.find(s => s.id === 'raven')!
  const route = [raven.route[0], point]
  return { ...raven, route, routeIngress: route, reconPosture: 'conservative' as const }
}

describe('tutorial scout and strike rounds', () => {
  it('requires a confirmed recon waypoint in the marked zone without revealing a strike target', () => {
    const plan = deploy()
    expect(plan.phase).toBe('plan')
    expect(groundStrikeTargets(plan)).toEqual([])
    const base = plan.enemyAssets.find(site => site.kind === 'base')!
    expect(distanceBetween(base.position, TRAINING_SEARCH.position) + TRAINING_SEARCH.radius).toBeLessThan(RECON_GROUND_OBSERVATION_RANGE)
    const inside = scout(plan, TRAINING_SEARCH.position)
    expect(tutorialOrderReady({ ...plan, squadrons: [inside] }, new Set())).toBe(false)
    expect(tutorialOrderReady({ ...plan, squadrons: [inside] }, new Set(['viper']))).toBe(false)
    expect(tutorialOrderReady({ ...plan, squadrons: [scout(plan, [0, 0])] }, new Set(['raven']))).toBe(false)
  })

  it('recovers real intel, builds on the surveyed route, strikes and lands forward', () => {
    const plan = deploy()
    const report = fly(plan, scout(plan, TRAINING_SEARCH.position))
    const target = confirmedStrikeTarget(report)!
    expect(target?.health).toBe(100)
    expect(report.lastResult?.intelReports).toContainEqual(expect.objectContaining({ recovered: true, assetId: target.id }))
    const store = openAdaptPhaseImmediately(report)
    expect(tutorialDebrief(report)).toBe('resupply')
    const placement = forwardSiteHint(store)!
    const { center, radius } = store.world.friendlyTerritory
    expect(distanceBetween(placement, center)).toBeGreaterThan(radius)
    const built = executeEconomyCommand(store, { actionId: 'build-fob', target: { kind: 'campaign', id: 'campaign' }, placement })
    const next = tutorialStrikeRound(built)
    expect(next.round).toBe(2)
    const forward = next.playerAssets.find(site => site.kind === 'fob')!
    expect(forward.basedFormationIds).toEqual([])
    const fighter = next.squadrons.find(s => s.id === 'viper')!
    const order = mapStrikeOrder(next, resetMapOrder(fighter, fighter.route[0]), target.id)!
    expect(tutorialOrderReady({ ...next, squadrons: [order] }, new Set())).toBe(false)
    expect(tutorialOrderReady({ ...next, squadrons: [{ ...order, strikeTargetId: 'e-radar' }] }, new Set(['viper']))).toBe(false)
    const done = fly(next, { ...order, plannedRecoveryFieldId: forward.id })
    expect(done.lastResult?.enemyBaseDamage).toBe(40)
    expect(tutorialDebrief(done)).toBe('defense')
    expect(tutorialDebrief({ ...done, lastResult: { ...done.lastResult!, enemyBaseDamage: 0 } })).toBe('retry')
    expect(done.playerAssets.find(site => site.id === forward.id)?.basedFormationIds).toContain(fighter.id)
    expect(groundStrikeTargets(createTutorial())).toEqual([])
  })

  it('keeps the direct strike in reach from every legal starting runway hex', () => {
    const draft = createTutorial()
    const valid = initialPlacementValidator(draft, 'p-base')
    const plan = deploy()
    const next = tutorialStrikeRound(openAdaptPhaseImmediately(fly(plan, scout(plan, TRAINING_SEARCH.position))))
    const fighter = next.squadrons.find(s => s.id === 'viper')!
    const target = confirmedStrikeTarget(next)!
    let tested = 0
    for (let q = -10; q <= 10; q++) for (let r = -10; r <= 10; r++) {
      const position = axialToPoint(q, r)
      if (valid(position).length) continue
      const playerAssets = next.playerAssets.map(site => site.kind === 'base' ? { ...site, position } : site)
      expect(mapStrikeOrder({ ...next, playerAssets }, resetMapOrder(fighter, position), target.id)).toBeDefined()
      tested++
    }
    expect(tested).toBeGreaterThan(1)
  })

  it('allows a direct strike when the player saves their cash', () => {
    const plan = deploy()
    const report = fly(plan, scout(plan, [TRAINING_SEARCH.position[0], TRAINING_SEARCH.position[1] + TRAINING_SEARCH.radius]))
    const next = tutorialStrikeRound(openAdaptPhaseImmediately(report))
    const fighter = next.squadrons.find(s => s.id === 'falcon')!
    const order = mapStrikeOrder(next, fighter, confirmedStrikeTarget(next)!.id)!
    expect(fly(next, order).enemyBaseHealth).toBe(60)
  })
})

it.each([TRAINING_PROTECT_MIN_RADIUS, TRAINING_PROTECT_MAX_RADIUS])('flies the guided defense orders into one dogfight with a %s-unit Protect ring', radius => {
  const exercise = createTutorialExercise(TUTORIAL_DEFENSE_ROUND)
  expect(exercise.world.terrain?.archetype).toBe('highlands')
  expect(exercise.squadrons.every(flight => flight.routeIngress.length === 1 && !flight.sortieOrdered)).toBe(true)
  expect(trainingOrder(exercise, new Set())).toBe('protect')
  const station = trainingDefenseStation(exercise)
  const [viper, falcon] = exercise.squadrons
  const protect = mapProtectOrder(exercise, falcon, station, radius)!
  expect(trainingOrder({ ...exercise, squadrons: [viper, protect] }, new Set(['falcon']))).toBe('patrol')
  const patrol = generateRouteTemplate({
    template: 'forward-patrol', ingress: [viper.routeIngress[0], station], maxDistance: flightRangeFor(viper),
    bounds: exercise.world.presentationBounds, terrain: exercise.world.terrain,
  })
  const plan = {
    ...exercise,
    squadrons: [{ ...viper, route: patrol.route, routeIngress: patrol.ingress }, protect]
      .map(flight => ({ ...flight, sortieOrdered: true, plannedRecoveryFieldId: 'p-base' })),
  }
  const confirmed = new Set(plan.squadrons.map(flight => flight.id))
  expect(trainingOrder(plan, confirmed)).toBeUndefined()
  expect(validateRecoveryPackage(plan, flightRangeFor, confirmed).valid).toBe(true)
  const result = resolveRound(plan)
  const dogfights = result.combatSequences.filter(sequence => sequence.kind === 'dogfight')
  expect(dogfights).toHaveLength(1)
  expect(dogfights[0].engagement?.sides).toEqual({ friendly: expect.arrayContaining(['viper', 'falcon']), hostile: ['red-fighter'] })
  const guns = dogfights[0].exchanges.filter(exchange => exchange.weapon === 'gun')
  expect(guns.some(shot => shot.attackerId === 'viper' && guns.some(wingman => wingman.attackerId === 'falcon' && wingman.time === shot.time))).toBe(true)
  expect(guns.some(shot => shot.defenderId === 'falcon' && shot.probability?.modifiers.some(modifier => modifier.key === 'defensive-cap-cover'))).toBe(true)
  expect(guns.some(shot => shot.attackerId === 'viper' && shot.probability?.modifiers.some(modifier => modifier.key === 'forward-patrol-attack'))).toBe(true)
  expect(tutorialDebrief(applyRound(plan, result))).toBe('bomber')
})

it('requires a confirmed two-target bomber order and both impacts to finish practice', () => {
  let plan = createTutorialExercise(TUTORIAL_ROUNDS)
  const confirmed = new Set([plan.selectedId])
  expect(trainingOrder(plan, confirmed)).toBe('bomb')
  for (const target of TUTORIAL_BOMB_TARGETS) {
    const bomber = planBombingTarget(plan, plan.selectedId, target)!
    plan = { ...plan, squadrons: [{ ...bomber, sortieOrdered: true, plannedRecoveryFieldId: 'p-base' }] }
  }
  expect(trainingOrder(plan, new Set())).toBe('bomb')
  expect(trainingOrder(plan, confirmed)).toBeUndefined()
  expect(validateRecoveryPackage(plan, flightRangeFor, confirmed).valid).toBe(true)
  const result = resolveRound(plan)
  expect(result.weaponEffects.filter(effect => effect.kind === 'bomb').map(effect => [effect.targetId, effect.damage])).toEqual([
    ['e-radar', 100], ['e-base', 50],
  ])
  expect(tutorialDebrief(applyRound(plan, result))).toBe('finish')
  const missed = { ...result, weaponEffects: result.weaponEffects.filter(effect => effect.targetId !== 'e-radar') }
  expect(tutorialDebrief(applyRound(plan, missed))).toBe('retry')
})

it('guides a real scout and escort through recovery and unlocks the second mission', () => {
  const state = deploy()
  const raven = scout(state, TRAINING_SEARCH.position)
  const fighter = state.squadrons.find(s => s.id === 'viper')!
  const home = raven.route[0]
  const route = maxEscortRoute(home, [...raven.route, home], home, flightRangeFor(fighter))
  const escort = { ...resetMapOrder(fighter, home), mission: 'defensive-cap' as const, protectedTargetId: raven.id, route, routeIngress: route }
  const plan = { ...state, squadrons: state.squadrons.map(s => s.id === raven.id || s.id === fighter.id
    ? { ...(s.id === raven.id ? raven : escort), sortieOrdered: true, plannedRecoveryFieldId: 'p-base' }
    : { ...s, sortieOrdered: false }) }
  const confirmed = new Set<string>()
  expect(trainingOrder(plan, confirmed)).toBe('scout')
  expect(trainingOrderPlotted(plan, raven, 'scout')).toBe(true)
  confirmed.add(raven.id)
  expect(trainingOrder(plan, confirmed)).toBe('escort')
  expect(trainingOrderPlotted(plan, fighter, 'escort')).toBe(false)
  expect(trainingOrderPlotted(plan, escort, 'escort')).toBe(true)
  confirmed.add(escort.id)
  expect(trainingOrder(plan, confirmed)).toBeUndefined()
  expect(validateRecoveryPackage(plan, flightRangeFor, confirmed).valid).toBe(true)
  const report = applyRound(plan, resolveRound(plan))
  expect(tutorialDebrief(report)).toBe('resupply')
  const store = openAdaptPhaseImmediately(report)
  expect(forwardSiteHint(store)).toBeDefined()
  expect(trainingOrder(tutorialStrikeRound(store), new Set())).toBe('strike')
})
