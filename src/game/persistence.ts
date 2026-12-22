import { validateAaaMove } from './aaaRelocation'
import { validProtectRadius } from './missionResponsibility'
import { createCampaignDraft, createMatch } from './data'
import { SETUP_FORMATION_IDS, SETUP_REQUIRED_ASSET_IDS } from './campaignSetup'
import { campaignOutcome, campaignOutcomePhase } from './campaign'
import { createEconomyState } from './economy'
import { MAX_RECOVERY_WAYPOINTS, normalizeFormationBasing } from './forwardBasing'
import type { Asset, CampaignSetupState, DebugScenario, EconomyState, MatchState, Point, RoundResult, Squadron } from './types'
import { DEBUG_SCENARIOS } from './scenarios'
import { createCpuState, prepareCpuRound } from './cpu/planner'
import { validCpuReport, validCpuState } from './cpu/persistence'
import { normalizeAircraftType } from './aircraftTypes'
import { isKnownUpgradeId } from './upgrades'
import { validDefenseSurvey } from './defenseIntel'
import { isObjectiveId } from './objectives'

const phases = new Set(['deploy', 'plan', 'execute', 'debrief', 'adapt', 'victory', 'defeat', 'draw'])
const roles = new Set(['fighter', 'recon', 'bomber'])
const missions = new Set(['defensive-cap', 'forward-patrol', 'transit', 'search-area', 'base-strike', 'bomb'])
const assetKinds = new Set(['base', 'fob', 'decoy', 'radar', 'sam', 'aaa'])
const intelLevels = new Set(['unknown', 'suspected', 'probable', 'confirmed'])
const setupStages = new Set(['allocate', 'place', 'review'])
const campaignMissionIds = new Set(['ridge-defense', 'coastal-recon', 'forward-staging'])

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const nonnegative = (value: unknown): value is number => finite(value) && value >= 0
const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0
const point = (value: unknown): value is Point => Array.isArray(value) && value.length === 2 && finite(value[0]) && finite(value[1])
const points = (value: unknown): value is Point[] => Array.isArray(value) && value.every(point)
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(text)
const validUpgrades = (value: unknown): value is string[] => value === undefined || Array.isArray(value) && value.every(isKnownUpgradeId)

function finiteTree(value: unknown, seen = new Set<object>()): boolean {
  if (typeof value === 'number') return Number.isFinite(value)
  if (value === null || typeof value !== 'object') return true
  if (seen.has(value)) return false
  seen.add(value)
  const valid = Array.isArray(value)
    ? value.every(item => finiteTree(item, seen))
    : Object.values(value).every(item => finiteTree(item, seen))
  seen.delete(value)
  return valid
}

function validWorld(value: unknown): boolean {
  if (!record(value) || !record(value.bounds) || !record(value.presentationBounds) || !record(value.friendlyTerritory)) return false
  const bounds = value.bounds
  const presentation = value.presentationBounds
  const territory = value.friendlyTerritory
  const terrain = value.terrain
  return finite(value.seed) && text(value.startRegionId)
    && (value.enemyStartSeparation === undefined || record(value.enemyStartSeparation)
      && finite(value.enemyStartSeparation.min) && finite(value.enemyStartSeparation.max)
      && value.enemyStartSeparation.min >= 0 && value.enemyStartSeparation.min <= value.enemyStartSeparation.max)
    && (value.layoutVersion === undefined || value.layoutVersion === 1 || value.layoutVersion === 2)
    && [bounds.minX, bounds.maxX, bounds.minZ, bounds.maxZ, presentation.minX, presentation.maxX, presentation.minZ, presentation.maxZ].every(finite)
    && finite(bounds.minX) && finite(bounds.maxX) && finite(bounds.minZ) && finite(bounds.maxZ)
    && bounds.minX < bounds.maxX && bounds.minZ < bounds.maxZ
    && point(territory.center) && finite(territory.radius) && territory.radius > 0
    && (territory.regions === undefined || Array.isArray(territory.regions) && territory.regions.every(region =>
        record(region) && text(region.id) && (region.kind === 'home' || region.kind === 'fob') && point(region.center) && finite(region.radius) && region.radius > 0))
    && (terrain === undefined || record(terrain) && terrain.version === 1
      && (terrain.archetype===undefined||['coast','highlands','islands'].includes(String(terrain.archetype)))
      && finite(terrain.cellSize) && terrain.cellSize > 0
      && finite(terrain.originX) && finite(terrain.originZ)
      && Number.isInteger(terrain.width) && (terrain.width as number) > 0
      && Number.isInteger(terrain.height) && (terrain.height as number) > 0
      && Array.isArray(terrain.cells) && terrain.cells.length <= (terrain.width as number) * (terrain.height as number)
      && new Set(terrain.cells.map(cell=>record(cell)?cell.index:undefined)).size===terrain.cells.length
      && terrain.cells.every(cell => record(cell) && Number.isInteger(cell.index) && (cell.index as number)>=0 && (cell.index as number)<(terrain.width as number)*(terrain.height as number) && finite(cell.x) && finite(cell.z) && ['land','water','mountain'].includes(String(cell.kind))))
    && (value.layoutVersion !== 2 || terrain !== undefined)
}

function validSquadron(value: unknown): value is Squadron {
  if (!record(value) || !text(value.id) || !text(value.callsign) || !roles.has(String(value.role))) return false
  if (!missions.has(String(value.mission)) || !Number.isInteger(value.aircraft) || !nonnegative(value.aircraft)
      || !Number.isInteger(value.maxAircraft) || !finite(value.maxAircraft) || value.maxAircraft < 1 || value.aircraft > value.maxAircraft
      || !Number.isInteger(value.damaged) || !nonnegative(value.damaged) || value.damaged > value.aircraft
      || !finite(value.readiness) || value.readiness < 0 || value.readiness > 100
      || !finite(value.ammo) || value.ammo < 0 || value.ammo > 100
      || !points(value.route) || !points(value.routeIngress)) return false
  if (value.strength !== undefined && (!finite(value.strength) || value.strength < 0 || value.strength > 100)) return false
  if (value.morale !== undefined && (!finite(value.morale) || value.morale < 0 || value.morale > 100)) return false
  if (value.status !== undefined && !new Set(['enroute', 'dogfight', 'disengaging', 'rtb', 'trapped', 'destroyed']).has(String(value.status))) return false
  if (value.plannedRecoveryFieldId !== undefined && !text(value.plannedRecoveryFieldId)) return false
  if (value.recoveryWaypoints !== undefined
    && (!points(value.recoveryWaypoints) || value.recoveryWaypoints.length > MAX_RECOVERY_WAYPOINTS)) return false
  if (value.strikeTargetId !== undefined && !text(value.strikeTargetId)) return false
  if (value.bombingTargets !== undefined) {
    if (!Array.isArray(value.bombingTargets) || value.bombingTargets.length > 3) return false
    let previous = 0
    const targets = new Set<string>()
    for (const entry of value.bombingTargets) {
      if (!record(entry) || !text(entry.targetId) || !Number.isInteger(entry.routeIndex)) return false
      const routeIndex = entry.routeIndex as number
      if (routeIndex <= previous || routeIndex >= (value.route as unknown[]).length || targets.has(entry.targetId)) return false
      previous = routeIndex
      targets.add(entry.targetId)
    }
  }
  if (value.sortieOrdered !== undefined && typeof value.sortieOrdered !== 'boolean') return false
  if (value.reconPosture !== undefined && value.reconPosture !== 'aggressive' && value.reconPosture !== 'conservative') return false
  if (value.aircraftTypeId !== undefined && !text(value.aircraftTypeId)) return false
  if (!validUpgrades(value.upgrades)) return false
  return value.role === 'fighter' ? value.mission !== 'search-area' && value.mission !== 'bomb'
    : value.role === 'recon' ? value.mission === 'search-area' || value.mission === 'transit'
      : value.mission === 'bomb' || value.mission === 'transit'
}

function validAsset(value: unknown): value is Asset {
  if (!record(value) || !text(value.id) || !assetKinds.has(String(value.kind)) || !point(value.position)
      || !intelLevels.has(String(value.intel)) || !finite(value.confidence) || value.confidence < 0 || value.confidence > 100
      || !nonnegative(value.health) || !finite(value.maxHealth) || value.maxHealth <= 0 || value.health > value.maxHealth
      || typeof value.hidden !== 'boolean' || typeof value.struck !== 'boolean') return false
  if (value.operational !== undefined && typeof value.operational !== 'boolean') return false
  if (value.smoking !== undefined && typeof value.smoking !== 'boolean') return false
  if (value.capacity !== undefined && (!Number.isInteger(value.capacity) || !finite(value.capacity) || value.capacity < 1)) return false
  if (value.basedFormationIds !== undefined && !strings(value.basedFormationIds)) return false
  if (!validUpgrades(value.upgrades)) return false
  if (value.defenseSurvey !== undefined && !validDefenseSurvey(value.defenseSurvey)) return false
  if (value.lastObservedPosition !== undefined && !point(value.lastObservedPosition)) return false
  if (value.observedRound !== undefined && (!finite(value.observedRound) || !Number.isInteger(value.observedRound) || value.observedRound < 1)) return false
  if (value.name !== undefined && typeof value.name !== 'string') return false
  return true
}

function validEconomy(value: unknown): value is EconomyState {
  if (!record(value) || !Array.isArray(value.statement)) return false
  if (value.lastSettledRound !== undefined && (!Number.isInteger(value.lastSettledRound) || !nonnegative(value.lastSettledRound))) return false
  if (value.completedObjectives !== undefined && (!Array.isArray(value.completedObjectives)
    || !value.completedObjectives.every(isObjectiveId))) return false
  return value.statement.every(entry => record(entry) && text(entry.id) && Number.isInteger(entry.round) && nonnegative(entry.round)
    && (entry.direction === 'income' || entry.direction === 'spend') && finite(entry.amount) && entry.amount >= 0
    && text(entry.label) && text(entry.source))
}

function validSetup(value: unknown, squadronIds: Set<string>, assetIds: Set<string>): value is CampaignSetupState {
  if (!record(value) || !strings(value.selectedAssetIds)) return false
  const selectedAssetIds = value.selectedAssetIds
  return setupStages.has(String(value.stage)) && strings(value.selectedFormationIds)
    && strings(value.placedAssetIds) && new Set(value.selectedFormationIds).size === value.selectedFormationIds.length
    && new Set(value.selectedAssetIds).size === value.selectedAssetIds.length && new Set(value.placedAssetIds).size === value.placedAssetIds.length
    && value.selectedFormationIds.every(id => squadronIds.has(id)) && value.selectedAssetIds.every(id => assetIds.has(id))
    && value.placedAssetIds.every(id => selectedAssetIds.includes(id))
}

function validResult(value: unknown): value is RoundResult {
  if (!record(value)) return false
  const r = value as unknown as RoundResult
  return Number.isInteger(r.round) && nonnegative(r.round) && finite(r.duration) && r.duration >= 0
    && finite(r.tickSeconds) && r.tickSeconds > 0
    && ['unitTracks', 'contactIntervals', 'behaviorIntervals', 'events', 'squadrons', 'assets', 'friendlyAttrition',
      'enemyAttrition', 'intelGained', 'enemyFlights', 'defenseCues', 'lessons', 'playerAssets',
      'reinforcementCalls', 'combatSequences', 'weaponEffects', 'contactObservations', 'interceptPlans', 'intelReports',
      'mappedAreas', 'discoveredBoundaries', 'recoveryOutcomes'].every(key => Array.isArray(value[key]))
    && record(r.logisticsIncome) && finite(r.logisticsIncome.total)
    && finite(r.baseExposure) && finite(r.baseExposureDelta)
    && r.events.every(item => record(item) && text(item.id) && finite(item.time) && text(item.title)
      && typeof item.detail === 'string' && ['info', 'friendly', 'warning', 'danger'].includes(String(item.tone))
      && (item.position === undefined || point(item.position)))
    && r.squadrons.every(validSquadron) && r.assets.every(validAsset) && r.playerAssets.every(validAsset)
    && [...r.friendlyAttrition, ...r.enemyAttrition].every(item => record(item) && text(item.id)
      && text(item.callsign) && finite(item.aircraftLost) && finite(item.startAircraft)
      && finite(item.endAircraft) && finite(item.endStrength) && typeof item.destroyed === 'boolean'
      && typeof item.confirmed === 'boolean' && text(item.finalStatus))
    && r.intelReports.every(item => record(item) && text(item.id) && text(item.assetId)
      && text(item.observerId) && typeof item.recovered === 'boolean' && typeof item.detail === 'string')
    && record(r.executionRoutes) && Object.values(r.executionRoutes).every(points) && points(r.mappedAreas)
    && r.unitTracks.every(item => record(item) && text(item.unitId) && Array.isArray(item.frames)
      && item.frames.every(frame => record(frame) && finite(frame.time) && point(frame.position)
        && point(frame.facing) && finite(frame.strength) && finite(frame.morale)
        && finite(frame.aircraft) && finite(frame.traveledDistance) && text(frame.mode)))
    && r.enemyFlights.every(item => record(item) && text(item.id) && text(item.callsign)
      && points(item.route) && Array.isArray(item.detectionWindows)
      && item.detectionWindows.every(window => record(window) && finite(window.start) && finite(window.end)
        && ['radar', 'visual'].includes(String(window.source))))
    && r.contactIntervals.every(item => record(item) && text(item.id) && text(item.observerId)
      && text(item.targetId) && finite(item.start) && finite(item.end) && point(item.position))
    && r.weaponEffects.every(item => record(item) && text(item.id) && text(item.sourceId)
      && text(item.targetId) && finite(item.start) && finite(item.end) && point(item.from)
      && point(item.to) && typeof item.hit === 'boolean' && finite(item.damage))
    && r.combatSequences.every(sequence => record(sequence) && text(sequence.id)
      && ['dogfight', 'pursuit', 'strike', 'defense', 'flyby'].includes(String(sequence.kind))
      && strings(sequence.participantIds) && point(sequence.location)
      && finite(sequence.start) && finite(sequence.end) && sequence.end >= sequence.start
      && Array.isArray(sequence.exchanges) && sequence.exchanges.every(exchange =>
        record(exchange) && text(exchange.id) && finite(exchange.time)
        && text(exchange.attackerId) && text(exchange.defenderId)
        && ['air-to-air-missile', 'air-to-ground-missile', 'bomb', 'sam', 'aaa', 'gun'].includes(String(exchange.weapon))
        && finite(exchange.damage) && finite(exchange.moraleDamage)
        && typeof exchange.hit === 'boolean' && point(exchange.position)
        && finite(exchange.targetStrength) && finite(exchange.targetMorale))
      && record(sequence.finalDisposition)
      && (sequence.kind !== 'dogfight' || record(sequence.engagement)
        && record(sequence.engagement.sides)
        && strings(sequence.engagement.sides.friendly)
        && strings(sequence.engagement.sides.hostile)
        && Array.isArray(sequence.engagement.participants)
        && Array.isArray(sequence.engagement.phases)
        && Array.isArray(sequence.engagement.positionalAssessments)))
    && ['behaviorIntervals', 'defenseCues', 'lessons', 'reinforcementCalls', 'combatSequences',
      'contactObservations', 'interceptPlans', 'discoveredBoundaries', 'recoveryOutcomes']
      .every(key => (value[key] as unknown[]).every(record))
}

const uniqueAcross = (...groups: string[][]) => {
  const ids = groups.flat()
  return new Set(ids).size === ids.length
}

function fallback(input: Record<string, unknown>): MatchState {
  return createCampaignDraft(finite(input.seed) && Number.isInteger(input.seed) ? input.seed : undefined)
}

/** Validates a persisted campaign shape, then restores the non-serializable execution boundary. */
export function normalizeMatch(input: unknown): MatchState {
  if (!record(input) || !finiteTree(input)) return fallback(record(input) ? input : {})
  const fresh = createMatch(finite(input.seed) && Number.isInteger(input.seed) ? input.seed : undefined)
  if (!Number.isInteger(input.seed) || !finite(input.seed) || !Number.isInteger(input.round) || !nonnegative(input.round)
      || input.round < 1 || !phases.has(String(input.phase)) || !finite(input.logistics) || input.logistics < 0
      || !finite(input.command) || input.command < 0 || !Number.isInteger(input.replacements) || !nonnegative(input.replacements)
      || !finite(input.playerBaseHealth) || input.playerBaseHealth < 0 || input.playerBaseHealth > 100
      || !finite(input.enemyBaseHealth) || input.enemyBaseHealth < 0 || input.enemyBaseHealth > 100
      || !finite(input.baseExposure) || input.baseExposure < 0 || input.baseExposure > 100
      || !finite(input.campaignScore) || !Array.isArray(input.squadrons) || !input.squadrons.every(validSquadron)
      || !Array.isArray(input.enemyAssets) || !input.enemyAssets.every(validAsset)
      || !Array.isArray(input.playerAssets) || !input.playerAssets.every(validAsset)
      || !validWorld(input.world) || !points(input.mappedAreas)
      || !Array.isArray(input.discoveredBoundaries) || !input.discoveredBoundaries.every(segment => record(segment)
        && ['north', 'east', 'south', 'west'].includes(String(segment.edge)) && finite(segment.coordinate) && finite(segment.from) && finite(segment.to) && segment.from <= segment.to)
      || input.debugScenario !== undefined && !DEBUG_SCENARIOS.includes(input.debugScenario as DebugScenario)) return fallback(input)
  if (input.campaignMission !== undefined && (!record(input.campaignMission)
      || !campaignMissionIds.has(String(input.campaignMission.id))
      || !Number.isInteger(input.campaignMission.seed) || input.campaignMission.seed !== input.seed)) return fallback(input)

  const squadrons = input.squadrons as Squadron[]
  const enemyAssets = input.enemyAssets as Asset[]
  const playerAssets = input.playerAssets as Asset[]
  const base = playerAssets.find(asset => asset.kind === 'base')
  const enemyBase = enemyAssets.find(asset => asset.kind === 'base')
  if (!base || !enemyBase || playerAssets.filter(asset => asset.kind === 'base').length !== 1
      || enemyAssets.filter(asset => asset.kind === 'base').length !== 1
      || !uniqueAcross(squadrons.map(item => item.id), enemyAssets.map(item => item.id), playerAssets.map(item => item.id))
      || !text(input.selectedId) || !squadrons.some(squadron => squadron.id === input.selectedId)
      || !squadrons.length) return fallback(input)

  const debugScenario = (input.debugScenario ?? 'campaign') as DebugScenario
  const setup = input.setup
  let normalizedSetup = setup as CampaignSetupState | undefined
  if (setup !== undefined) {
    const ids = new Set(squadrons.map(squadron => squadron.id))
    const assetIds = new Set(playerAssets.map(asset => asset.id))
    if (debugScenario !== 'campaign' || input.phase !== 'deploy' || squadrons.length !== fresh.squadrons.length
        || !validSetup(setup, ids, assetIds)
        || setup.stage === 'review' && setup.selectedAssetIds.some(id => !setup.placedAssetIds.includes(id))) return fallback(input)
    const selectedFormations = setup.selectedFormationIds.map(id => squadrons.find(squadron => squadron.id === id)!)
    const hasPlayableOpeningForce = selectedFormations.length === SETUP_FORMATION_IDS.length
      && selectedFormations.some(squadron => squadron.role === 'fighter')
      && selectedFormations.some(squadron => squadron.role === 'recon')
    if (!hasPlayableOpeningForce) normalizedSetup = { ...setup, selectedFormationIds: [...SETUP_FORMATION_IDS] }
    if (SETUP_REQUIRED_ASSET_IDS.every(id => assetIds.has(id))) {
      const placedAssetIds = setup.placedAssetIds.filter(id => SETUP_REQUIRED_ASSET_IDS.includes(id as typeof SETUP_REQUIRED_ASSET_IDS[number]))
      const allPlaced = placedAssetIds.length === SETUP_REQUIRED_ASSET_IDS.length
      normalizedSetup = { ...(normalizedSetup ?? setup), selectedAssetIds: [...SETUP_REQUIRED_ASSET_IDS], placedAssetIds, stage: allPlaced ? 'review' : 'place' }
    }
  } else if (input.phase === 'deploy') return fallback(input)
  else if (debugScenario === 'campaign' && (!squadrons.some(s => s.role === 'fighter') || !squadrons.some(s => s.role === 'recon'))) return fallback(input)

  if (input.cpu !== undefined && !validCpuState(input.cpu, validSquadron, input.round as number)) return fallback(input)
  if (input.lastResult && record(input.lastResult) && input.lastResult.cpuReport !== undefined && !validCpuReport(input.lastResult.cpuReport)) return fallback(input)
  if (input.economy !== undefined && !validEconomy(input.economy)) return fallback(input)
  if (input.lastResult !== undefined && !validResult(input.lastResult)) return fallback(input)
  if (input.phase === 'debrief' || input.lastResult !== undefined) {
    if (!validResult(input.lastResult) || input.lastResult.round !== input.round) return fallback(input)
  }
  if (input.phase === 'victory' || input.phase === 'defeat' || input.phase === 'draw') {
    if (!validResult(input.lastResult)) return fallback(input)
    const outcome = campaignOutcome(input as unknown as MatchState)
    if (!outcome || campaignOutcomePhase(outcome)!==input.phase && !(input.phase==='defeat'&&(campaignOutcomePhase(outcome)==='draw'||outcome==='enemy-forces-lost'&&(input.round as number)>=6))) return fallback(input)
  }

  const normalizedSquadrons = squadrons.map(squadron => {
    const routeIngress = squadron.routeIngress.length ? squadron.routeIngress : squadron.route
    return {
      ...squadron,
      ...normalizeAircraftType(squadron),
      protectRadius:squadron.mission==='defensive-cap'&&!squadron.protectedTargetId&&validProtectRadius(squadron.protectRadius)?squadron.protectRadius:undefined,
      routeIngress,
      strength: squadron.strength ?? Math.max(0, Math.min(100, squadron.aircraft / Math.max(1, squadron.maxAircraft) * 100)),
      morale: squadron.morale ?? Math.round(48 + squadron.readiness * 0.42),
      status: squadron.status ?? 'enroute' as const,
    }
  })
  const normalizedAssets = playerAssets.map(asset => {
    if (asset.kind === 'base') return { ...asset, operational: asset.operational ?? asset.health > 0, upgrades: asset.upgrades ?? [] }
    if (asset.kind === 'fob') return { ...asset, operational: asset.operational !== false, capacity: asset.capacity ?? 1, basedFormationIds: asset.basedFormationIds ?? [], upgrades: asset.upgrades ?? [] }
    return asset
  })
  const basedAssets = normalizeFormationBasing(normalizedSquadrons, normalizedAssets)
  // MatchState duplicates this value for campaign rules; the asset is authoritative.
  const savedBase = normalizedAssets.find(asset => asset.kind === 'base')!
  const synchronizedAssets = basedAssets.map(asset => asset.kind === 'base'
    ? { ...asset, operational: savedBase.operational ?? asset.health > 0 }
    : asset)
  const savedOutcome=campaignOutcome(input as unknown as MatchState)
  const savedConclusion = ['victory','defeat','draw'].includes(String(input.phase)) || input.phase === 'adapt' && input.lastResult
  const phase = savedConclusion && savedOutcome ? campaignOutcomePhase(savedOutcome) : input.phase === 'execute' ? 'plan' : input.phase
  const cpu = input.cpu as MatchState['cpu'] ?? createCpuState(enemyBase.position, 'medium', input.seed as number)
  const normalized: MatchState = {
    ...fresh,
    ...input,
    world: input.world as MatchState['world'],
    mappedAreas: input.mappedAreas,
    discoveredBoundaries: input.discoveredBoundaries as MatchState['discoveredBoundaries'],
    phase: phase as MatchState['phase'],
    squadrons: normalizedSquadrons,
    enemyAssets,
    playerAssets: synchronizedAssets,
    playerBaseHealth: synchronizedAssets.find(asset => asset.kind === 'base')!.health,
    enemyBaseHealth: enemyBase.health,
    economy: (input.economy as EconomyState | undefined) ?? createEconomyState(),
    cpu,
    debugScenario,
    setup: normalizedSetup,
    lastResult: input.phase === 'execute' ? undefined : input.lastResult as RoundResult | undefined,
  } as MatchState
  const move = input.aaaMove
  normalized.aaaMove = record(move) && text(move.assetId) && point(move.position)
    && !validateAaaMove(normalized, { assetId: move.assetId, position: move.position })
    ? { assetId: move.assetId, position: move.position } : undefined
  return prepareCpuRound(normalized)
}
