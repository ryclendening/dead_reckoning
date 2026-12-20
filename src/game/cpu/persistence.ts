import { validDefenseSurvey } from '../defenseIntel'
import { isObjectiveId } from '../objectives'
import { isKnownUpgradeId } from '../upgrades'
import type { Squadron } from '../types'
import type { CpuRoundReport, CpuState } from './types'

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const number = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0
const integer = (v: unknown): v is number => number(v) && Number.isInteger(v)
const text = (v: unknown): v is string => typeof v === 'string' && v.length > 0
const point = (v: unknown) => Array.isArray(v) && v.length === 2 && v.every(n => typeof n === 'number' && Number.isFinite(n))
const site = (v: unknown) => record(v) && text(v.id) && ['base', 'fob', 'sam', 'aaa', 'radar', 'decoy'].includes(String(v.kind))
  && point(v.position) && number(v.health) && number(v.maxHealth) && v.maxHealth > 0 && v.health <= v.maxHealth && integer(v.observedRound) && v.observedRound > 0
  && (v.operational === undefined || typeof v.operational === 'boolean')
  && (v.upgrades === undefined || Array.isArray(v.upgrades) && v.upgrades.every(isKnownUpgradeId))
  && (v.defenseSurvey === undefined || validDefenseSurvey(v.defenseSurvey))
  && (v.observedAt === undefined || number(v.observedAt)) && (v.estimatedDamage === undefined || number(v.estimatedDamage) && v.estimatedDamage <= v.health)
const traffic = (v: unknown) => record(v) && point(v.position) && ['fighter', 'recon', 'bomber', 'unknown'].includes(String(v.role)) && integer(v.observedRound) && (v.trackId===undefined||text(v.trackId))
  && (v.observedAt === undefined || number(v.observedAt))
  && (v.identity === undefined || v.source==='visual'&&text(v.identity))
  && (v.strength === undefined || v.source==='visual'&&number(v.strength)&&v.strength<=100)
  && (v.aircraft === undefined || v.source==='visual'&&integer(v.aircraft)&&v.aircraft<=4)
  && (v.source === undefined || ['visual','radar'].includes(String(v.source)))
  && (v.bearing === undefined || typeof v.bearing === 'number' && Number.isFinite(v.bearing))
  && (v.sector === undefined || integer(v.sector) && v.sector < 8)

const intent = (v: unknown) => ['discover','protect-base','expand-defense','forward-position','suppress-defenses','strike-base','contest-air'].includes(String(v))
const baseAttack = (v: unknown) => record(v) && number(v.damageNow) && v.damageNow<=300 && number(v.followupDamage) && v.followupDamage<=300 && integer(v.preparationRounds) && number(v.releaseSeconds) && (v.confidence===undefined||number(v.confidence)&&v.confidence<=1)
const trace = (v: unknown) => record(v) && integer(v.round) && intent(v.selected) && text(v.chosenPackageSummary)
  && Array.isArray(v.observedEvidenceIds) && v.observedEvidenceIds.every(text) && Array.isArray(v.rejected) && v.rejected.every(text)
  && Array.isArray(v.alternatives) && v.alternatives.every(a=>record(a)&&intent(a.intent)&&typeof a.bestPackageScore==='number'&&Number.isFinite(a.bestPackageScore)&&text(a.reason)&&record(a.components)&&Object.values(a.components).every(n=>typeof n==='number'&&Number.isFinite(n))&&(a.baseAttack===undefined||baseAttack(a.baseAttack)))
  && (v.chosenBaseAttack===undefined||baseAttack(v.chosenBaseAttack))
  && (v.chosenReconPosture===undefined||['aggressive','conservative'].includes(String(v.chosenReconPosture)))
  && record(v.work) && integer(v.work.packages) && integer(v.work.routeExpansions)
  && (v.work.strikeRacePackages === undefined || integer(v.work.strikeRacePackages))
  && (v.work.rankedRoutes === undefined || integer(v.work.rankedRoutes))
  && (v.work.evaluatedPackages === undefined || integer(v.work.evaluatedPackages))
  && (v.work.routeSearches===undefined||integer(v.work.routeSearches)) && (v.work.optimalRouteSearches===undefined||integer(v.work.optimalRouteSearches))
function validBombingAssignments(order:Squadron,sites:unknown[]):boolean {
  const targets=order.bombingTargets
  if(!Array.isArray(targets)||targets.length<1||targets.length>3)return false
  const ids=new Set<string>();let previous=0
  for(const target of targets){
    if(!record(target)||!text(target.targetId)||!integer(target.routeIndex)||target.routeIndex<=previous||target.routeIndex>=order.route.length||
      !sites.some(site=>record(site)&&site.id===target.targetId&&number(site.health)&&site.health>0))return false
    if(ids.has(target.targetId))return false
    ids.add(target.targetId);previous=target.routeIndex
  }
  return true
}
export function validCpuReport(v: unknown): v is CpuRoundReport {
  return record(v) && Array.isArray(v.sites) && v.sites.every(site) && Array.isArray(v.traffic) && v.traffic.every(traffic)
    && Array.isArray(v.recoveredIds) && v.recoveredIds.every(id => ['red-fighter','red-fighter-2','red-recon'].includes(String(id)) || /^red-reinforcement-(fighter|recon|bomber)-[1-9][0-9]*$/.test(String(id)))
    && (v.mappedAreas === undefined || Array.isArray(v.mappedAreas) && v.mappedAreas.every(point))
    && (v.confirmedKills === undefined || integer(v.confirmedKills))
    && (v.recoveryOutcomes === undefined || Array.isArray(v.recoveryOutcomes) && v.recoveryOutcomes.every(o=>record(o)&&text(o.formationId)&&text(o.launchFieldId)&&text(o.plannedFieldId)&&['recovered','diverted','lost','destroyed','trapped'].includes(String(o.outcome))))
    && (v.strikes === undefined || Array.isArray(v.strikes) && v.strikes.every(s=>record(s)&&text(s.sourceId)&&text(s.targetId)&&number(s.damage)&&s.damage<=300&&number(s.releasedAt)))
}

const spendingAction = (value: unknown) => typeof value === 'string' &&
  (value.startsWith('install-') ? isKnownUpgradeId(value.slice('install-'.length))
    : ['repair', 'replace', 'repair-defense', 'repair-formation', 'replace-aircraft', 'buy-fighter', 'buy-recon', 'buy-bomber', 'repair-fob', 'build-sam', 'build-aaa', 'build-radar', 'build-fob', 'build-decoy'].includes(value))

export function validCpuState(v: unknown, validFormation: (v: unknown) => v is Squadron, round: number): v is CpuState {
  if (!record(v) || (v.version !== 1 && v.version !== 2) || !['easy', 'medium', 'hard'].includes(String(v.difficulty)) || !Number.isInteger(v.seed)
    || !integer(v.reserves) || !number(v.logistics) || !integer(v.searchIndex) || typeof v.lastReconLost !== 'boolean'
    || !Array.isArray(v.formations) || v.formations.length < 2 || !v.formations.every(validFormation)
    || !v.formations.some(f => f.id === 'red-fighter' && f.role === 'fighter' && f.maxAircraft === 4)
    || !v.formations.some(f => f.id === 'red-recon' && f.role === 'recon' && [2,4].includes(f.maxAircraft))
    || new Set(v.formations.map(f=>f.id)).size !== v.formations.length
    || v.formations.some(f => f.id === 'red-fighter-2' && (f.role !== 'fighter' || f.maxAircraft !== 4))
    || v.formations.some(f => !['red-fighter','red-fighter-2','red-recon'].includes(f.id)
      && (f.maxAircraft !== 4 || !new RegExp(`^red-reinforcement-${f.role}-[1-9][0-9]*$`).test(f.id)))
    || !Array.isArray(v.sites) || !v.sites.every(s => site(s) && (s as { observedRound: number }).observedRound <= round)
    || !Array.isArray(v.traffic) || !v.traffic.every(t => traffic(t) && (t as { observedRound: number }).observedRound <= round)
    || !Array.isArray(v.spending) || !v.spending.every(s => record(s) && integer(s.round) && s.round <= round && text(s.targetId) && number(s.cost) && spendingAction(s.action))
    || [v.lastSettledRound, v.lastAdaptedRound].some(n => n !== undefined && (!integer(n) || n > round))) return false
  if (v.completedObjectives !== undefined && (!Array.isArray(v.completedObjectives)
    || !v.completedObjectives.every(isObjectiveId))) return false
  if (v.mappedAreas !== undefined && (!Array.isArray(v.mappedAreas) || !v.mappedAreas.every(point))) return false
  if (v.intent !== undefined && !intent(v.intent) || v.adaptTrace !== undefined && !trace(v.adaptTrace)) return false
  if (v.outcomes !== undefined && (!Array.isArray(v.outcomes) || !v.outcomes.every(o=>record(o)&&integer(o.round)&&o.round<=round&&text(o.formationId)&&['search-area','defensive-cap','base-strike','forward-patrol','transit','bomb'].includes(String(o.mission))&&typeof o.recovered==='boolean'&&(o.damage===undefined||number(o.damage)&&o.damage<=300)))) return false
  const formations = v.formations, sites = v.sites
  if (v.plan === undefined) return true
  const p = v.plan
  if (!record(p) || !integer(p.round) || p.round > round || !['defend', 'escort', 'patrol', 'strike'].includes(String(p.objective)) || !text(p.reason)
    || !Array.isArray(p.orders) || !p.orders.every(validFormation)
    || new Set(p.orders.map(order => order.id)).size !== p.orders.length
    || !Array.isArray(p.candidates) || !p.candidates.every(c => record(c) && typeof c.score === 'number' && Number.isFinite(c.score) && text(c.reason) && ['defend', 'escort', 'patrol', 'strike'].includes(String(c.objective)))) return false
  if (p.intent !== undefined && !intent(p.intent) || p.trace !== undefined && !trace(p.trace)) return false
  const orders = p.orders
  if (!formations.every(f => orders.some(order => order.id === f.id)
    || v.lastAdaptedRound === p.round && f.id.startsWith('red-reinforcement-') && f.sortieOrdered === false)) return false
  return p.orders.every(order => formations.some(f => f.id === order.id && f.role === order.role && f.maxAircraft === order.maxAircraft)
    && order.route.length > 0 && order.routeIngress.length > 0
    && (order.protectedTargetId === undefined || order.role === 'fighter' && formations.some(f => f.id === order.protectedTargetId && (f.role === 'recon' || f.role === 'bomber')))
    && (order.mission !== 'base-strike' || sites.some(s => record(s) && s.id === order.strikeTargetId))
    && (order.mission !== 'bomb' || order.role === 'bomber' && (order.sortieOrdered === false || validBombingAssignments(order,sites))))
}
