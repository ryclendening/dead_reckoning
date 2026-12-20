import { confirmedStrikeTarget } from './campaign'
import { prepareCpuRound } from './cpu/planner'
import { createCampaignDraft } from './data'
import { advanceToNextRound, constructionPlacementValidator } from './economy'
import { inCoverageCircle } from './equipmentRules'
import { distanceBetween } from './forwardBasing'
import { snapToHex } from './hex'
import type { MatchState, Point, Squadron } from './types'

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
  if (match.lastResult?.enemyBaseDamage) return 'finish'
  return match.round === 1 && confirmedStrikeTarget(match) ? 'resupply' : 'retry'
}

export type TrainingOrder = 'scout' | 'escort' | 'strike'

export function trainingOrder(match: MatchState, confirmed: ReadonlySet<string>): TrainingOrder | undefined {
  if (confirmedStrikeTarget(match)) return tutorialOrderReady(match, confirmed) ? undefined : 'strike'
  if (!tutorialOrderReady(match, confirmed)) return 'scout'
  const escort = match.squadrons.find(flight => flight.id === 'viper')
  if (!confirmed.has('viper') || escort?.protectedTargetId !== 'raven') return 'escort'
}

export function trainingOrderPlotted(match: MatchState, flight: Squadron, order: TrainingOrder) {
  if (order === 'scout') return visitsSearchArea(flight)
  if (order === 'escort') return flight.protectedTargetId === 'raven'
  const base = confirmedStrikeTarget(match)
  return Boolean(base && targetsBase(flight, base.id))
}
