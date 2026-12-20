import { confirmedStrikeTarget } from './campaign'
import { prepareCpuRound } from './cpu/planner'
import { createCampaignDraft, createMatch } from './data'
import { advanceToNextRound, constructionPlacementValidator } from './economy'
import { inCoverageCircle } from './equipmentRules'
import { distanceBetween } from './forwardBasing'
import { axialToPoint, snapToHex } from './hex'
import { resetMapOrder } from './mapPlanning'
import { OPENING_CONDITION } from './openingForces'
import type { MatchState, Point, Squadron } from './types'

export const TUTORIAL_ROUNDS = 4
export const TUTORIAL_DEFENSE_ROUND = 3
export const TUTORIAL_BOMBER_ID = 'training-bison'
export const TUTORIAL_BOMB_TARGETS = ['e-radar', 'e-base'] as const
export const TRAINING_DEFENSE_WAYPOINT_RADIUS = .85
export const TRAINING_PROTECT_MIN_RADIUS = 2.25
export const TRAINING_PROTECT_MAX_RADIUS = 3

export function trainingDefenseStation(match: MatchState): Point {
  const home = match.world.friendlyTerritory.center
  const opposing = match.enemyAssets.find(site => site.kind === 'base')!.position
  return [(home[0] + opposing[0]) / 2, (home[1] + opposing[1]) / 2]
}

// A fixed coastal training range. The search area is a waypoint hint, not a
// revealed site. Even its far edge is within RAVEN's normal observation range.
export const TRAINING_SEARCH = { position: [4.3, -6.75] as Point, radius: 2 }

export function createTutorial(): MatchState {
  const draft = createCampaignDraft(51, 'easy')
  return prepareCpuRound({
    ...draft,
    enemyAssets: draft.enemyAssets.filter(site => site.kind === 'base' || site.kind === 'radar'),
    cpu: { ...draft.cpu!, plan: undefined },
  }, { holdFormations: true })
}

export function tutorialStrikeRound(state: MatchState) {
  return prepareCpuRound(advanceToNextRound(state), { holdFormations: true })
}

/** The last two exercises start with fresh forces so earlier placements and losses can't change the lesson. */
export function createTutorialExercise(round: typeof TUTORIAL_DEFENSE_ROUND | typeof TUTORIAL_ROUNDS): MatchState {
  const airDefense = round === TUTORIAL_DEFENSE_ROUND
  const initial = createMatch(airDefense ? 64 : 51, 'easy')
  const home = initial.playerAssets.find(site => site.kind === 'base')!
  const enemyBase = initial.enemyAssets.find(site => site.kind === 'base')!
  const training = {
    ...initial, round,
    playerAssets: initial.playerAssets.filter(site => site.kind === 'base' || site.kind === 'radar')
      .map(site => airDefense && site.kind === 'base' ? { ...site, name: 'RIDGE AIRFIELD' } : site),
    enemyAssets: initial.enemyAssets.filter(site => site.kind === 'base' || site.kind === 'radar'),
    cpu: { ...initial.cpu!, plan: undefined },
  }

  if (round === TUTORIAL_ROUNDS) {
    const bomber: Squadron = {
      id: TUTORIAL_BOMBER_ID, callsign: 'BISON 1', role: 'bomber', mission: 'bomb',
      aircraftTypeId: 'bomber', ...OPENING_CONDITION.bomber,
      route: [home.position], routeIngress: [home.position], sortieOrdered: false,
    }
    return prepareCpuRound({
      ...training, selectedId: bomber.id, squadrons: [bomber],
      enemyAssets: training.enemyAssets.map(site => ({
        ...site, intel: 'confirmed', confidence: 100, hidden: false,
        position: site.kind === 'radar' ? axialToPoint(2, -3) : axialToPoint(5, -6),
      })),
    }, { holdFormations: true })
  }

  // The player plots both fighters toward the marked pass. A lone opponent crosses it.
  const defense = prepareCpuRound({
    ...training, selectedId: 'falcon',
    squadrons: training.squadrons.filter(flight => flight.role === 'fighter')
      .map(flight => resetMapOrder(flight, home.position)),
  }, { holdFormations: true })
  const cpu = defense.cpu!
  const plan = cpu.plan!
  const inbound: Point = [
    home.position[0] + (enemyBase.position[0] - home.position[0]) * .39,
    home.position[1] + (enemyBase.position[1] - home.position[1]) * .39,
  ]
  const approach = [enemyBase.position, inbound]
  return {
    ...defense,
    cpu: { ...cpu, plan: { ...plan, orders: plan.orders.map((flight, index) => index === 0 ? {
      ...flight, mission: 'forward-patrol', route: approach, routeIngress: approach,
      sortieOrdered: true, plannedRecoveryFieldId: enemyBase.id,
    } : flight) } },
  }
}

export function visitsSearchArea(flight: Squadron) {
  return flight.role === 'recon' && flight.mission === 'search-area'
    && flight.routeIngress.slice(1).some(point => inCoverageCircle(point, TRAINING_SEARCH))
}

export function targetsBase(flight: Squadron, baseId: string): boolean {
  return flight.mission === 'base-strike' && flight.strikeTargetId === baseId
    || flight.mission === 'bomb' && Boolean(flight.bombingTargets?.some(target => target.targetId === baseId))
}

export function tutorialOrderReady(match: MatchState, confirmed: ReadonlySet<string>) {
  const base = confirmedStrikeTarget(match)
  return match.squadrons.some(flight => confirmed.has(flight.id)
    && (base ? targetsBase(flight, base.id) : visitsSearchArea(flight)))
}

// Prefer a surveyed spot closer to the objective. The player still chooses
// the hex and pays through the regular construction controls.
export function forwardSiteHint(match: MatchState): Point | undefined {
  const base = confirmedStrikeTarget(match)
  if (!base) return
  const home = match.world.friendlyTerritory
  const validate = constructionPlacementValidator(match, 'fob')
  return match.mappedAreas.map(snapToHex)
    .filter(point => distanceBetween(point, home.center) > home.radius && validate(point).valid)
    .sort((a, b) => distanceBetween(a, base.position) - distanceBetween(b, base.position))[0]
}

export function tutorialDebrief(match: MatchState) {
  if (match.round === TUTORIAL_ROUNDS) {
    const releases = match.lastResult?.weaponEffects.filter(effect => effect.kind === 'bomb' && effect.sourceId === TUTORIAL_BOMBER_ID)
    return TUTORIAL_BOMB_TARGETS.every(id => releases?.some(effect => effect.targetId === id && effect.hit)) ? 'finish' : 'retry'
  }
  if (match.round === TUTORIAL_DEFENSE_ROUND) return 'bomber'
  if (match.round === 2 && match.lastResult?.enemyBaseDamage) return 'defense'
  return match.round === 1 && confirmedStrikeTarget(match) ? 'resupply' : 'retry'
}

export type TrainingOrder = 'scout' | 'escort' | 'strike' | 'protect' | 'patrol' | 'bomb'

export function trainingBombTarget(flight: Squadron) {
  return TUTORIAL_BOMB_TARGETS.find(id => !flight.bombingTargets?.some(target => target.targetId === id))
}

export function trainingOrder(match: MatchState, confirmed: ReadonlySet<string>): TrainingOrder | undefined {
  if (match.round === TUTORIAL_DEFENSE_ROUND) {
    for (const task of ['protect', 'patrol'] as const) {
      const flight = match.squadrons.find(fighter => fighter.id === (task === 'protect' ? 'falcon' : 'viper'))
      if (!flight || !confirmed.has(flight.id) || !trainingOrderPlotted(match, flight, task)) return task
    }
    return
  }
  if (match.round === TUTORIAL_ROUNDS) {
    const bomber = match.squadrons.find(flight => flight.id === TUTORIAL_BOMBER_ID)
    if (!bomber || !confirmed.has(bomber.id) || !trainingOrderPlotted(match, bomber, 'bomb')) return 'bomb'
    return
  }
  if (confirmedStrikeTarget(match)) return tutorialOrderReady(match, confirmed) ? undefined : 'strike'
  if (!tutorialOrderReady(match, confirmed)) return 'scout'
  const escort = match.squadrons.find(flight => flight.id === 'viper')
  if (!confirmed.has('viper') || escort?.protectedTargetId !== 'raven') return 'escort'
}

export function trainingOrderPlotted(match: MatchState, flight: Squadron, order: TrainingOrder) {
  if (order === 'scout') return visitsSearchArea(flight)
  if (order === 'escort') return flight.protectedTargetId === 'raven'
  if (order === 'bomb') return flight.id === TUTORIAL_BOMBER_ID && !trainingBombTarget(flight)
  if (order === 'protect') return flight.id === 'falcon' && flight.mission === 'defensive-cap' && flight.protectRadius !== undefined
  if (order === 'patrol') return flight.id === 'viper' && flight.mission === 'forward-patrol' && flight.routeIngress.length === 2
  const base = confirmedStrikeTarget(match)
  return Boolean(base && targetsBase(flight, base.id))
}
