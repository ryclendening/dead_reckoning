import type { CpuRoundReport, CpuState } from './cpu/types'
export type Phase = 'deploy' | 'plan' | 'execute' | 'debrief' | 'adapt' | 'victory' | 'defeat' | 'draw'
export type Role = 'fighter' | 'recon' | 'bomber'
export type MissionId = 'defensive-cap' | 'forward-patrol' | 'transit' | 'search-area' | 'base-strike' | 'bomb'
export type ReconPosture = 'aggressive' | 'conservative'
export type IntelLevel = 'unknown' | 'suspected' | 'probable' | 'confirmed'
export type Point = [number, number]
export type ReinforcementType = 'alert-cap' | 'replacement-flight'
export type WorldEdge = 'north' | 'east' | 'south' | 'west'

export interface WorldBounds { minX:number; maxX:number; minZ:number; maxZ:number }
export type TerrainKind = 'land' | 'water' | 'mountain'
export type GeographyArchetype = 'coast' | 'highlands' | 'islands'
export interface TerrainCell { index:number; x:number; z:number; kind:TerrainKind }
export interface TerrainMap {
  version:1
  /** Omitted from cropped knowledge snapshots so the unseen layout type is not disclosed. */
  archetype?:GeographyArchetype
  cellSize:number; originX:number; originZ:number; width:number; height:number; cells:TerrainCell[]
}
export interface BoundarySegment { edge:WorldEdge; coordinate:number; from:number; to:number }
export interface TerritoryRegion { id:string; kind:'home'|'fob'; center:Point; radius:number }
export interface FriendlyTerritory { center:Point; radius:number; regions?:TerritoryRegion[] }
export interface CampaignWorld {
  seed:number
  /** Absent on legacy saves and deterministic tactical fixtures. */
  layoutVersion?:1|2
  bounds:WorldBounds
  presentationBounds:WorldBounds
  startRegionId:string
  friendlyTerritory:FriendlyTerritory
  /** Optional distance band used to reproduce an authored opponent start. */
  enemyStartSeparation?:{min:number;max:number}
  /** Absent on legacy saves and deterministic tactical fixtures. */
  terrain?:TerrainMap
}

export interface Squadron {
  id: string; callsign: string; role: Role; mission: MissionId
  aircraft: number; maxAircraft: number; damaged: number; readiness: number; ammo: number; route: Point[]; routeIngress: Point[]
  strength?: number; morale?: number; status?: ExecutionStatus; plannedRecoveryFieldId?: string; sortieOrdered?: boolean
  /** Optional waypoints between the mission endpoint and the intended landing field. */
  recoveryWaypoints?: Point[]
  /** Optional site, map point, or friendly flight assigned to a Protect order. */
  protectedTargetId?: string; protectedPoint?: Point; protectRadius?: number
  /** Explicit recovered enemy ground target; base-strike is the legacy Ground Strike mission ID. */
  strikeTargetId?: string
  /** Ordered ground targets and route waypoint indices for bomber releases. */
  bombingTargets?: Array<{ targetId: string; routeIndex: number }>
  /** Planned response to direct threats during a recon sortie. Older saves default to aggressive. */
  reconPosture?: ReconPosture
  /** Optional catalog key; older saves resolve to the role's default airframe. */
  aircraftTypeId?: string
  /** Installed equipment and airframe upgrades. */
  upgrades?: UpgradeId[]
}
export interface DetectionWindow {
  start: number; end: number; source: 'radar' | 'visual'; observer?: string
}
export interface DefenseCue {
  id: string; flightId: string; start: number; end: number; observer: string
  strength: number; rangeBonus: number; damageReduction: number
}
export interface EnemyFlight {
  id: string; callsign: string; role: Role; aircraft: number; initialAircraft: number
  strength?: number; morale?: number; status?: ExecutionStatus; readiness?:number; ammo?:number
  route: Point[]; detectionWindows: DetectionWindow[]; identityLearnedAt?: number; target: 'base' | 'decoy'
  mission?: MissionId; routeIngress?: Point[]; maxAircraft?: number; sortieOrdered?: boolean
  plannedRecoveryFieldId?: string; strikeTargetId?: string; protectedPoint?: Point; protectedTargetId?: string
  bombingTargets?: Array<{ targetId: string; routeIndex: number }>
  recoveryWaypoints?: Point[]
  aircraftTypeId?: string; upgrades?: UpgradeId[]
}
export type AssetKind = 'base' | 'fob' | 'decoy' | 'radar' | 'sam' | 'aaa'
export type ConstructibleAssetKind = 'fob' | 'decoy' | 'sam' | 'aaa' | 'radar'
export interface Asset {
  id: string; kind: AssetKind; position: Point
  intel: IntelLevel; confidence: number; health: number; maxHealth: number; hidden: boolean; struck: boolean
  name?: string; operational?: boolean; capacity?: number; basedFormationIds?: string[]; upgrades?: UpgradeId[]
  /** Persistent smoke mark for an authored starting damage state. */
  smoking?:boolean
  defenseSurvey?: DefenseSurvey
  /** For mobile enemy sites, the confirmed report can differ from the simulation position. */
  lastObservedPosition?: Point
  observedRound?: number
}
/** String IDs are catalog-backed so new upgrade entries do not require widening this union. */
export type UpgradeId = string
export interface DefenseSurvey {
  round: number
  upgrades: UpgradeId[]
  /** Exact site-centered radius measured by a Survey Pod. Legacy reports lack this measurement. */
  range?: number
}
/** @deprecated Use UpgradeId; retained for save and import compatibility. */
export type AssetUpgradeId = UpgradeId
export type EconomyActionId = 'repair-formation' | 'replace-aircraft' | 'repair-defense' | 'repair-fob' | `install-${string}` | 'buy-fighter' | 'buy-recon' | 'buy-bomber' | 'build-fob' | 'build-decoy' | 'build-sam' | 'build-aaa' | 'build-radar'
export type EconomyTarget = { kind: 'campaign'; id: 'campaign' } | { kind: 'squadron' | 'asset'; id: string }
export type CampaignSetupStage = 'allocate' | 'place' | 'review'
export interface CampaignSetupState {
  stage: CampaignSetupStage
  selectedFormationIds: string[]
  selectedAssetIds: string[]
  placedAssetIds: string[]
}
export type EconomyEffect =
  | { kind: 'formation-strength'; before: number; after: number }
  | { kind: 'formation-purchase'; role: Role }
  | { kind: 'upgrade-installation'; upgradeId: UpgradeId }
  | { kind: 'asset-construction'; assetKind: ConstructibleAssetKind; name: string; capacity?: number; deployment?: { active: number; limit: number } }
export interface EconomyProjection { logistics: number; reserveAircraft: number }
export interface EconomyCommand {
  actionId: EconomyActionId; target: EconomyTarget
  upgradeId?: UpgradeId
  placement?: Point
  expectedCost?: number; expectedReserveCost?: number; expectedLogistics?: number; expectedReserveAircraft?: number
}
export type ObjectiveId = 'silence-radar' | 'suppress-battery' | 'survey-upgrade'
export interface ObjectiveReward { id: ObjectiveId; label: string; amount: number }
export interface LogisticsIncome { base: number; intel: number; enemyAircraft: number; total: number; objectives?: ObjectiveReward[] }
export interface LogisticsStatementEntry {
  id: string; round: number; direction: 'income' | 'spend'; amount: number; label: string
  source: string; target?: EconomyTarget
}
export interface EconomyState { lastSettledRound?: number; statement: LogisticsStatementEntry[]; completedObjectives?: ObjectiveId[] }
export interface EconomyActionQuote {
  id: EconomyActionId; target: EconomyTarget; label: string; detail: string; cost: number
  upgradeId?: UpgradeId
  reserveCost?: number; effect: EconomyEffect; projected: EconomyProjection; eligible: boolean; reason?: string
}
export interface CombatEvent {
  id: string; time: number; tone: 'info' | 'friendly' | 'warning' | 'danger'; title: string; detail: string; position?: Point
}
export type ExecutionStatus = 'enroute' | 'dogfight' | 'disengaging' | 'rtb' | 'trapped' | 'destroyed'
export type FlightMode = 'following-route' | 'intercepting' | 'dogfighting' | 'attacking-recon' | 'recovering' | 'stranded' | 'trapped' | 'grounded' | 'recovered' | 'destroyed'
export interface UnitFrame { time: number; position: Point; facing: Point; mode: FlightMode; strength: number; morale: number; aircraft: number; traveledDistance: number }
export interface UnitTrack { unitId: string; frames: UnitFrame[] }
export interface ContactInterval { id: string; observerId: string; targetId: string; source: 'radar' | 'visual'; start: number; end: number; position: Point }
export interface BehaviorInterval { id: string; unitId: string; mode: FlightMode; start: number; end: number; targetId?: string; source?: 'radar' | 'visual'; reason: string }
export type WeaponKind = 'gun' | 'air-to-air-missile' | 'air-to-ground-missile' | 'bomb' | 'sam' | 'aaa'
export type FighterEngagementSide = 'friendly' | 'hostile'
export type FighterEngagementPhaseKind = 'approach' | 'opening-fire' | 'merged' | 'resolved'
export type FighterPositionalAdvantage = 'dominant' | 'favorable' | 'neutral' | 'disadvantaged'
export type FighterNumericalAdvantage = 'overwhelming' | 'advantaged' | 'even' | 'disadvantaged' | 'overmatched'
export interface FighterPositionalEvaluation {
  classification: FighterPositionalAdvantage
  score: number
  approachAlignment: number
  targetRearAspect: number
  usableHeadings: boolean
}
export interface CombatProbabilityRecord {
  baseHitProbability: number
  modifiers: Array<{source:'position'|'numbers'|'formation-condition'|'mission';key:string;delta:number}>
  unclampedHitProbability: number
  finalHitProbability: number
  roll: number
}
export interface FighterNumericalAssessment {
  attackerPower: number; defenderPower: number; forceRatio: number
  classification: FighterNumericalAdvantage
  /** Present in combat reports saved before formations gained independent firing cooldowns. */
  hitProbabilityDelta?: number
}
export interface CombatExchange {
  id: string; time: number; attackerId: string; defenderId: string; weapon: WeaponKind
  damage: number; moraleDamage: number; hit: boolean; position: Point; targetStrength: number; targetMorale: number
  strikeAssessment?: {
    planStrength: number; planAircraft: number; planDamage: number; planTargetHealth: number
    releaseStrength: number; releaseAircraft: number
  }
  probability?: CombatProbabilityRecord
  numericalAssessment?: FighterNumericalAssessment
  resolution?: 'probability'
  phase?: 'opening-fire' | 'merged'
}
export interface FighterEngagementParticipant {
  id: string; side: FighterEngagementSide; joinedAt: number; exitedAt: number
  initialStrength: number; finalStrength: number; initialAircraft: number; finalAircraft: number
  finalDisposition: ExecutionStatus
}
export interface FighterEngagementPhase {kind:FighterEngagementPhaseKind;start:number;end:number}
export interface FighterPositionalAssessment {
  evaluatedAt: number; participantId: string; opponentId: string; classification: FighterPositionalAdvantage
  participantPosition: Point; participantHeading: Point; opponentPosition: Point; opponentHeading: Point
  evaluation: FighterPositionalEvaluation
}
export type FighterOpeningPosition = Pick<FighterPositionalAssessment,'participantId'|'opponentId'|'classification'|'evaluatedAt'>
export interface FighterEngagementRecord {
  schemaVersion: 1
  sides: Record<FighterEngagementSide,string[]>
  participants: FighterEngagementParticipant[]
  phases: FighterEngagementPhase[]
  positionalAssessments: FighterPositionalAssessment[]
}
interface CombatSequenceBase {
  id: string
  participantIds: string[]; location: Point; start: number; end: number
  exchanges: CombatExchange[]
  finalDisposition: Record<string, ExecutionStatus>
  moraleBreakReason?: string
}
export interface FighterCombatSequence extends CombatSequenceBase {kind:'dogfight';engagement:FighterEngagementRecord}
export interface OtherCombatSequence extends CombatSequenceBase {kind:'pursuit'|'strike'|'defense'|'flyby';engagement?:never}
export type CombatSequence = FighterCombatSequence | OtherCombatSequence
/** Current-only dogfight presentation summary; excludes exchanges and outcomes. */
export interface ActiveDogfightPresentation {
  id: string
  participantIds: string[]
  sides: Record<FighterEngagementSide,string[]>
  location: Point
  start: number
  mergedAt?: number
  openingPositions?: FighterOpeningPosition[]
}
export interface WeaponEffect {
  id: string; kind: WeaponKind; sourceId: string; targetId: string; start: number; end: number
  from: Point; to: Point; hit: boolean; damage: number
  launchOnly?: true
}
export interface ContactObservation {
  id: string; observerId: string; targetId: string; start: number; end: number
  source: 'radar' | 'visual'; confidence: number; position: Point; recovered: boolean
}
export interface InterceptPlan {
  squadronId: string; targetId: string; start: number; end: number; source: 'radar' | 'visual'; outcome: 'merge' | 'lost-contact'
}
export interface SimulationCommand {id:string;unitId:string;type:'rtb';issuedAtTick:number}
export interface ThreatAlert {id:string;unitId:string;time:number;kind:'fighter-contact'|'sam-launch'|'aaa-launch';sourceId:string}
export interface IntelReport {
  kind?: 'defense-upgrade' | 'site-relocated'
  id: string; observerId: string; assetId: string; confidence: number; recovered: boolean; detail: string
}
export interface OperationalFinding {
  title: string; detail: string; tone: 'friendly' | 'warning' | 'danger'
}
export interface FormationAttrition {
  id: string; callsign: string; role: Role
  startAircraft: number; endAircraft: number; aircraftLost: number
  endStrength: number; finalStatus: 'returned' | 'damaged' | 'destroyed' | 'not-deployed'; destroyed: boolean; confirmed: boolean
}
export interface FormationRecoveryOutcome {
  formationId: string
  launchFieldId: string
  plannedFieldId: string
  actualFieldId?: string
  outcome: 'recovered' | 'diverted' | 'lost' | 'destroyed' | 'trapped'
  reason: string
}
export interface ReinforcementCall {
  id: string; type: ReinforcementType; time: number; scoreCost: number; title: string; detail: string
  route: Point[]; targetSquadronId?: string
}
export interface GroundSiteSighting { asset: Asset; start: number; end: number }
export interface GroundReplay {
  friendlyAtStart: Asset[]
  knownEnemyAtStart: Asset[]
  enemySightings: GroundSiteSighting[]
}
export interface RoundResult {
  groundReplay?: GroundReplay
  cpuReport?: CpuRoundReport
  round: number; duration: number; tickSeconds: number; unitTracks: UnitTrack[]; contactIntervals: ContactInterval[]; behaviorIntervals: BehaviorInterval[]
  events: CombatEvent[]; squadrons: Squadron[]; assets: Asset[]; enemyLosses: number; friendlyLosses: number
  friendlyAttrition: FormationAttrition[]; enemyAttrition: FormationAttrition[]; friendlyFormationsDestroyed: number; enemyFormationsDestroyed: number
  intelGained: string[]; baseDamage: number; enemyBaseDamage: number; logisticsIncome: LogisticsIncome; command: number
  executionRoutes: Record<string, Point[]>; enemyFlights: EnemyFlight[]; defenseCues: DefenseCue[]
  defensiveAwareness: number; lessons: OperationalFinding[]; playerAssets: Asset[]
  reinforcementCalls: ReinforcementCall[]; roundScore: number; baseExposure: number; baseExposureDelta: number
  combatSequences: CombatSequence[]; activeDogfights?: ActiveDogfightPresentation[]; weaponEffects: WeaponEffect[]; contactObservations: ContactObservation[]; interceptPlans: InterceptPlan[]; intelReports: IntelReport[]
  mappedAreas: Point[]
  discoveredBoundaries: BoundarySegment[]
  recoveryOutcomes: FormationRecoveryOutcome[]
  simulationCommands?: SimulationCommand[]
  threatAlerts?: ThreatAlert[]
}
export interface AaaMove { assetId: string; position: Point }

export interface MatchState {
  /** The battery remains at its original position until the round starts. */
  aaaMove?: AaaMove
  cpu?: CpuState
  onlineOutcome?: import('./campaign').CampaignOutcome
  round: number; phase: Phase; logistics: number; command: number; replacements: number; selectedId: string
  squadrons: Squadron[]; enemyAssets: Asset[]; playerAssets: Asset[]; playerBaseHealth: number; enemyBaseHealth: number
  baseExposure: number; campaignScore: number; lastResult?: RoundResult; seed: number; world: CampaignWorld
  mappedAreas: Point[]
  discoveredBoundaries: BoundarySegment[]
  economy: EconomyState
  setup?: CampaignSetupState
  campaignMission?: { id: CampaignMissionId; seed: number }
  debugScenario?: DebugScenario
}
export type CampaignMissionId = 'ridge-defense' | 'coastal-recon' | 'forward-staging'
export type DebugScenario = 'campaign' | 'fighter-duel' | 'fighter-2v1' | 'fighter-tail' | 'fighter-head-on' | 'fighter-reversed' | 'fighter-recon' | 'neutral-los' | 'radar-intercept' | 'reaction-interrupt' | 'parallel-engagements' | 'recon-pursuit' | 'recon-recovery' | 'recon-edge' | 'recon-loss' | 'fob-recovery' | 'fob-divert' | 'fob-stranded' | 'fob-trapped'
