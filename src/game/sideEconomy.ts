import type { Asset, ConstructibleAssetKind, EconomyActionId, EconomyActionQuote, EconomyCommand, EconomyEffect, EconomyState, EconomyTarget, LogisticsStatementEntry, Point, Role, Squadron } from './types'
import { UPGRADE_CATALOG, modifiedStat, upgradeDefinition } from './upgrades'
import { MAPPED_RADIUS } from './fog'
import { FOB_MIN_CAPACITY, isOperationalAirfield } from './forwardBasing'
import { friendlyTerritoryForAssets, territoryContains, territoryRegions } from './territory'
import { groundFootprintIsClear } from './terrain'
import { FORMATION_PRICES, LOGISTICS_COSTS, LOGISTICS_EFFECTS } from './economyRules'
import { isOperationalSite, SAM_DEPLOYMENT_LIMIT } from './equipmentRules'
export { LOGISTICS_COSTS, LOGISTICS_EFFECTS } from './economyRules'

import { OPENING_CONDITION } from './openingForces'
import type { SidePlanningContext } from './sideContext'
export const FOB_INITIAL_CAPACITY = FOB_MIN_CAPACITY
export const FOB_PLACEMENT_SPACING = 1.5
export const FOB_PLACEMENT_MAX_TERRITORY_GAP = 7

export const createEconomyState = (): EconomyState => ({ statement: [] })

const baseAsset = (state:SidePlanningContext)=>state.assets.find(a=>a.kind==='base')
const formationCapacity = (squadron: Squadron) => Math.min(100, squadron.aircraft / Math.max(1, squadron.maxAircraft) * 100)
const strengthOf = (squadron: Squadron) => squadron.strength ?? formationCapacity(squadron)
export const economyTargetsEqual = (left: EconomyTarget, right: EconomyTarget) => left.kind === right.kind && left.id === right.id
const pointDistance = (left: [number, number], right: [number, number]) => Math.hypot(left[0] - right[0], left[1] - right[1])
const constructionCount = (state: SidePlanningContext, kind: ConstructibleAssetKind) => state.assets.filter(asset => asset.kind === kind).length
const constructionName = (state: SidePlanningContext, kind: ConstructibleAssetKind) => {
  const count = constructionCount(state, kind)
  if (kind === 'fob') return `FOB ${['ALPHA', 'BRAVO', 'CHARLIE', 'DELTA', 'ECHO', 'FOXTROT'][count] ?? String(count + 1).padStart(2, '0')}`
  return `${kind === 'decoy' ? 'DECOY' : `${kind.toUpperCase()} SITE`} ${count + 1}`
}
const constructionId = (state: SidePlanningContext, kind: ConstructibleAssetKind) => `${state.side === 'cpu' ? 'e' : 'p'}-${kind}-${constructionCount(state, kind) + 1}`

interface ProcurementDefinition {
  actionId: Extract<EconomyActionId, `build-${string}`>
  kind: ConstructibleAssetKind
  cost: number
  maxHealth: number
  detail: string
  capacity?: number
  limit?: number
}

export const PROCUREMENT_CATALOG: readonly ProcurementDefinition[] = [
  { actionId: 'build-fob', kind: 'fob', cost: LOGISTICS_COSTS.fobConstruction, maxHealth: 100, capacity: FOB_INITIAL_CAPACITY, detail: `Operational forward field with capacity for ${FOB_INITIAL_CAPACITY} formations. Place within ${FOB_PLACEMENT_MAX_TERRITORY_GAP} units of the current territory edge.` },
  { actionId: 'build-decoy', kind: 'decoy', cost: LOGISTICS_COSTS.decoyConstruction, maxHealth: 60, detail: 'Creates a false airfield target that can draw hostile attacks.' },
  { actionId: 'build-aaa', kind: 'aaa', cost: LOGISTICS_COSTS.aaaConstruction, maxHealth: 100, detail: 'Gun defense: 1.9 locally, 2.85 with radar support.' },
  { actionId: 'build-sam', kind: 'sam', cost: LOGISTICS_COSTS.samConstruction, maxHealth: 100, detail: 'Fires within 3.2 map units and anywhere inside a linked radar’s detection zone.', limit: SAM_DEPLOYMENT_LIMIT },
  { actionId: 'build-radar', kind: 'radar', cost: LOGISTICS_COSTS.radarConstruction, maxHealth: 100, detail: 'Detects aircraft within 6.4 map units and guides nearby air defenses.', limit: 2 },
]

export const AIRFIELD_UPGRADE_CATALOG = UPGRADE_CATALOG.filter(upgrade=>upgrade.targets.includes('base'))

function constructionDeployment(state: SidePlanningContext, definition?: ProcurementDefinition) {
  if (definition?.limit === undefined) return undefined
  const active = state.assets.filter(asset => asset.kind === definition.kind && isOperationalSite(asset)).length
  return { active, limit: definition.limit }
}

function constructionLimitReason(deployment: ReturnType<typeof constructionDeployment>): string | undefined {
  return deployment && deployment.active >= deployment.limit ? 'DEPLOYMENT LIMIT REACHED' : undefined
}

export interface FobPlacementValidation { valid: boolean; reason?: string }
export function constructionPlacementValidator(state: SidePlanningContext, kind: ConstructibleAssetKind): (placement: Point | undefined) => FobPlacementValidation {
  const definition = PROCUREMENT_CATALOG.find(item => item.kind === kind)
  const limitReason = constructionLimitReason(constructionDeployment(state, definition))
  if (limitReason) return () => ({ valid: false, reason: limitReason })
  const territory = friendlyTerritoryForAssets(state.territory,state.assets)
  const regions = territoryRegions(territory)
  return placement => {
    if (!placement || !Number.isFinite(placement[0]) || !Number.isFinite(placement[1])) return { valid: false, reason: 'SELECT A MAP LOCATION' }
    if (state.opposingTerritory && territoryContains(placement,state.opposingTerritory)) return { valid: false, reason: 'SITE MUST BE OUTSIDE ENEMY TERRITORY' }
    const owned = territoryContains(placement,territory)
    if (kind !== 'fob' && !owned) return { valid: false, reason: 'SITE MUST BE INSIDE FRIENDLY TERRITORY' }
    const persistentlyKnown = owned || state.mappedAreas.some(area => pointDistance(placement, area) <= MAPPED_RADIUS)
    if (!persistentlyKnown) return { valid: false, reason: 'SITE MUST BE IN RECOVERED TERRITORY' }
    if (kind === 'fob' && !regions.some(region => pointDistance(placement, region.center) <= region.radius + FOB_PLACEMENT_MAX_TERRITORY_GAP + 1e-7)) {
      return { valid: false, reason: `FOB MUST BE WITHIN ${FOB_PLACEMENT_MAX_TERRITORY_GAP} UNITS OF FRIENDLY TERRITORY EDGE` }
    }
    if (!groundFootprintIsClear(placement,state.terrain,kind === 'fob' ? .9 : .55)) return { valid: false, reason: 'SITE MUST BE ON CLEAR, SURVEYED LAND' }
    if (state.assets.some(asset => pointDistance(placement, asset.position) < FOB_PLACEMENT_SPACING)) return { valid: false, reason: 'SITE TOO CLOSE TO AN EXISTING ASSET' }
    return { valid: true }
  }
}
export function validateAssetPlacement(state: SidePlanningContext, kind: ConstructibleAssetKind, placement: Point | undefined): FobPlacementValidation {
  return constructionPlacementValidator(state, kind)(placement)
}
export const validateFobPlacement = (state: SidePlanningContext, placement: [number, number] | undefined) => validateAssetPlacement(state, 'fob', placement)

const projection = (state: SidePlanningContext, cost: number, reserveCost = 0) => ({ logistics: state.logistics - cost, reserveAircraft: state.reserves - reserveCost })
const eligibility = (state: SidePlanningContext, cost: number, reserveCost = 0) => state.phase !== 'adapt'
  ? { eligible: false, reason: 'AVAILABLE DURING RESUPPLY' }
  : state.logistics < cost
    ? { eligible: false, reason: 'NOT ENOUGH CASH' }
    : state.reserves < reserveCost
      ? { eligible: false, reason: 'NO RESERVE AIRCRAFT' }
      : { eligible: true }

interface EconomyActionDefinition {
  id: EconomyActionId
  quote: (state: SidePlanningContext, target: EconomyTarget, command?: EconomyCommand) => EconomyActionQuote | undefined
  apply: (state: SidePlanningContext, target: EconomyTarget, command: EconomyCommand) => SidePlanningContext | undefined
}

const createQuote = (state: SidePlanningContext, id: EconomyActionId, target: EconomyTarget, label: string, detail: string, cost: number, effect: EconomyEffect, reserveCost = 0): EconomyActionQuote => ({
  id, target, label, detail, cost, ...(reserveCost ? { reserveCost } : {}), effect,
  projected: projection(state, cost, reserveCost),
  ...eligibility(state, cost, reserveCost),
})

function formationPurchase(role: Role): EconomyActionDefinition {
  const id = `buy-${role}` as const
  return {
    id,
    quote: (state, target) => {
      if (target.kind !== 'campaign') return undefined
      const label = role === 'fighter' ? 'Buy fighter formation' : role === 'recon' ? 'Buy recon formation' : 'Buy bomber formation'
      const quote = createQuote(state, id, target, label, `4 aircraft · Available at home base next round · $${FORMATION_PRICES[role] * 10}M`, FORMATION_PRICES[role], { kind: 'formation-purchase', role })
      const home = baseAsset(state)
      return home && isOperationalAirfield(home) ? quote : { ...quote, eligible: false, reason: 'HOME BASE UNAVAILABLE' }
    },
    apply: (state) => {
      const home = baseAsset(state)
      if (!home || !isOperationalAirfield(home)) return undefined
      const prefix = state.side === 'cpu' ? 'red-' : ''
      const idPrefix = `${prefix}reinforcement-${role}-`
      const existingIds = new Set(state.formations.map(formation => formation.id))
      let serial = 1
      while (existingIds.has(`${idPrefix}${serial}`)) serial++
      const formation: Squadron = {
        id: `${idPrefix}${serial}`,
        callsign: `${role === 'fighter' ? 'HAWK' : role === 'recon' ? 'SCOUT' : 'BISON'} ${serial}`,
        role, mission: role === 'fighter' ? 'defensive-cap' : role === 'recon' ? 'search-area' : 'bomb',
        ...OPENING_CONDITION[role], status: 'rtb', sortieOrdered: false,
        route: [[...home.position]], routeIngress: [[...home.position]], aircraftTypeId: role === 'fighter' ? 'f16' : role === 'recon' ? 'recon' : 'bomber', upgrades: [],
      }
      return {
        ...state,
        formations: [...state.formations, formation],
        assets: state.assets.map(asset => asset.id === home.id
          ? { ...asset, basedFormationIds: [...(asset.basedFormationIds ?? []), formation.id] }
          : asset),
      }
    },
  }
}

const ACTIONS: readonly EconomyActionDefinition[] = [
  {
    id: 'repair-formation',
    quote: (state, target) => {
      if (target.kind !== 'squadron') return undefined
      const squadron = state.formations.find(item => item.id === target.id)
      if (!squadron) return undefined
      const before = strengthOf(squadron); const after = Math.min(formationCapacity(squadron), before + LOGISTICS_EFFECTS.formationRepair)
      if (after <= before + .01) return undefined
      const cost = modifiedStat(baseAsset(state),'economy.formationRepairCost',LOGISTICS_COSTS.formationRepair)
      return createQuote(state, 'repair-formation', target, 'REPAIR FORMATION', `Strength ${Math.round(before)} → ${Math.round(after)} (+${Math.round(after - before)}).`, cost, { kind: 'formation-strength', before, after })
    },
    apply: (state, target) => target.kind === 'squadron' ? { ...state, formations: state.formations.map(squadron => squadron.id !== target.id ? squadron : { ...squadron, strength: Math.min(formationCapacity(squadron), strengthOf(squadron) + LOGISTICS_EFFECTS.formationRepair) }) } : undefined,
  },
  ...(['fighter', 'recon', 'bomber'] as const).map(formationPurchase),
  ...UPGRADE_CATALOG.map<EconomyActionDefinition>(definition => {
    return {
      id: `install-${definition.id}`,
      quote: (state, target) => {
        const instance = target.kind === 'squadron' ? state.formations.find(item => item.id === target.id)
          : target.kind === 'asset' ? state.assets.find(item => item.id === target.id) : undefined
        const targetKind = target.kind === 'squadron' ? 'squadron' : target.kind === 'asset' && instance ? (instance as Asset).kind : undefined
        if (!instance || !targetKind || !definition.targets.includes(targetKind)) return undefined
        if ('aircraft' in instance ? instance.aircraft <= 0 || instance.status === 'trapped'
          || definition.roles && !definition.roles.includes(instance.role)
          : instance.health <= 0 || instance.operational === false) return undefined
        const installed = instance.upgrades ?? []
        if (installed.includes(definition.id)) return undefined
        if (definition.group && installed.some(id => upgradeDefinition(id)?.group === definition.group)) return undefined
        const quote = createQuote(state, `install-${definition.id}`, target, definition.label, definition.detail, definition.cost, { kind: 'upgrade-installation', upgradeId: definition.id })
        return { ...quote, upgradeId: definition.id }
      },
      apply: (state, target) => target.kind === 'squadron'
        ? { ...state, formations: state.formations.map(squadron => squadron.id !== target.id ? squadron : { ...squadron, upgrades: [...(squadron.upgrades ?? []), definition.id] }) }
        : target.kind === 'asset'
          ? { ...state, assets: state.assets.map(asset => asset.id !== target.id ? asset : { ...asset, upgrades: [...(asset.upgrades ?? []), definition.id] }) }
          : undefined,
    }
  }),
  ...PROCUREMENT_CATALOG.map<EconomyActionDefinition>(definition => ({
    id: definition.actionId,
    quote: (state, target, command) => {
      if (target.kind !== 'campaign') return undefined
      const name = constructionName(state, definition.kind)
      const deployment = constructionDeployment(state, definition)
      const effect: EconomyEffect = { kind: 'asset-construction', assetKind: definition.kind, name,
        ...(definition.capacity ? { capacity: definition.capacity } : {}), ...(deployment ? { deployment } : {}) }
      const base = createQuote(state, definition.actionId, target, `BUILD ${name}`, definition.detail, definition.cost, effect)
      const reason = command?.placement
        ? validateAssetPlacement(state, definition.kind, command.placement).reason
        : constructionLimitReason(deployment)
      return reason ? { ...base, eligible: false, reason } : base
    },
    apply: (state, target, command) => {
      if (target.kind !== 'campaign' || !command.placement || !validateAssetPlacement(state, definition.kind, command.placement).valid) return undefined
      const asset: Asset = {
        id: constructionId(state, definition.kind), kind: definition.kind, name: constructionName(state, definition.kind), position: [...command.placement],
        intel: state.side === 'cpu' ? 'unknown' : 'confirmed', confidence: state.side === 'cpu' ? 0 : 100, health: definition.maxHealth, maxHealth: definition.maxHealth, hidden: state.side === 'cpu', struck: false,
        ...(definition.kind === 'fob' ? { operational: true, capacity: definition.capacity, basedFormationIds: [], upgrades: [] } : {}),
      }
      return { ...state, assets: [...state.assets, asset] }
    },
  })),
]

export function economyQuotesFor(state: SidePlanningContext, target: EconomyTarget): EconomyActionQuote[] {
  return ACTIONS.flatMap(action => action.quote(state, target) ?? [])
}

export function formationRepairQuotes(state: SidePlanningContext) {
  const repairs = new Map<string, EconomyActionQuote>()
  for (const { id } of state.formations) {
    const quote = economyQuotesFor(state, { kind: 'squadron', id }).find(item => item.id === 'repair-formation')
    if (quote) repairs.set(id, quote)
  }
  return repairs
}

export function economyAttentionTargets(state: SidePlanningContext): EconomyTarget[] {
  return Array.from(formationRepairQuotes(state).values(), quote => quote.target)
}

export function findMatchingEconomyQuote(quotes: EconomyActionQuote[], pending: Pick<EconomyCommand, 'actionId' | 'target' | 'upgradeId'> | undefined) {
  return pending ? quotes.find(item => item.id === pending.actionId && item.upgradeId === pending.upgradeId && economyTargetsEqual(item.target, pending.target)) : undefined
}

export function economyCommandForQuote(state: SidePlanningContext, selected: EconomyActionQuote): EconomyCommand {
  return { actionId: selected.id, target: selected.target, ...(selected.upgradeId?{upgradeId:selected.upgradeId}:{}), expectedCost: selected.cost, expectedReserveCost: selected.reserveCost ?? 0, expectedLogistics: state.logistics, expectedReserveAircraft: state.reserves }
}

export function executeEconomyCommand(state: SidePlanningContext, command: EconomyCommand): SidePlanningContext {
  const action = ACTIONS.find(item => item.id === command.actionId)
  const current = action?.quote(state, command.target, command)
  const requestedUpgrade=command.upgradeId??(command.actionId.startsWith('install-')?command.actionId.slice('install-'.length):undefined)
  if(command.actionId.startsWith('install-')&&(!requestedUpgrade||current?.upgradeId!==requestedUpgrade))return state
  if (!action || !current?.eligible) return state
  if (command.expectedCost !== undefined && command.expectedCost !== current.cost) return state
  if (command.expectedReserveCost !== undefined && command.expectedReserveCost !== (current.reserveCost ?? 0)) return state
  if (command.expectedLogistics !== undefined && command.expectedLogistics !== state.logistics) return state
  if (command.expectedReserveAircraft !== undefined && command.expectedReserveAircraft !== state.reserves) return state
  const mutated = action.apply(state, command.target, command)
  if (!mutated) return state
  const paid = { ...mutated, logistics: state.logistics - current.cost, reserves: state.reserves - (current.reserveCost ?? 0) }
  const entry: LogisticsStatementEntry = { id: `spend-${state.round}-${state.economy.statement.length}`, round: state.round, direction: 'spend', amount: current.cost, label: current.label, source: command.actionId, target: command.target }
  return { ...paid, economy: { ...paid.economy, statement: [...paid.economy.statement, entry] } }
}

export function purchaseEconomyAction(state: SidePlanningContext, actionId: EconomyActionId, target: EconomyTarget): SidePlanningContext {
  return executeEconomyCommand(state, { actionId, target })
}

