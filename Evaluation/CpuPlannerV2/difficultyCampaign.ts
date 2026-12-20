import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { expect } from 'vitest'
import { campaignOutcome, CAMPAIGN_ROUND_LIMIT, groundStrikeTargets } from '../../src/game/campaign'
import { placeInitialAsset } from '../../src/game/campaignPlacement'
import { confirmCampaignSetup } from '../../src/game/campaignSetup'
import { prepareCpuRound, cpuPlanningView } from '../../src/game/cpu/planner'
import type { CpuDifficulty } from '../../src/game/cpu/types'
import { createCampaignDraft } from '../../src/game/data'
import { advanceToNextRound, constructionPlacementValidator, economyQuotesFor, executeEconomyCommand, openAdaptPhase } from '../../src/game/economy'
import { applyRound, resolveRound } from '../../src/game/engine'
import { flightRangeFor } from '../../src/game/flightRules'
import { formationField, validateRecoveryPackage } from '../../src/game/forwardBasing'
import { axialToPoint } from '../../src/game/hex'
import { normalizeMatch } from '../../src/game/persistence'
import { validateBomberOrder, validateStrikeGeometry } from '../../src/game/routeTemplates'
import { sidePlanningContext } from '../../src/game/sideContext'
import type { MatchState, Point, Squadron } from '../../src/game/types'
import { competitivePlayerOrders, playerSamPlacementValue, scriptedOrder, type PlayerPolicy } from './competitiveOpponents'

export const tiers = ['easy', 'medium', 'hard'] as const
export const scripts: PlayerPolicy[] = ['direct-rush', 'flank', 'recon-strike', 'heavy-sam', 'forward-fob', 'recon-denial']
export const development = [3, 11, 29, 47, 71, 89, 103, 127, 151, 173, 197, 229]
const digest = (data: string) => createHash('sha256').update(data).digest('hex')
export const fingerprint = (files: string[]) => digest(files.map(f => f + '\0' + readFileSync(f, 'utf8')).join('\0'))
export const active = (f: Squadron) => f.sortieOrdered !== false
const distance = (a: Point, b: Point) => Math.hypot(a[0]-b[0], a[1]-b[1])

export function deploy(seed: number, difficulty: CpuDifficulty) {
  let s = createCampaignDraft(seed, difficulty)
  for (const id of s.setup!.selectedAssetIds) {
    s = placeInitialAsset(s, id, s.playerAssets.find(a => a.id === id)!.position)
  }
  s = confirmCampaignSetup(s)
  expect(s.phase, 'Invalid deployment on seed ' + seed).toBe('plan')
  return s
}

// Pass only the reported coordinates of confirmed sites to the script, including moved AAA.
export function lockPlayer(s: MatchState, policy: PlayerPolicy) {
  const reports = groundStrikeTargets(s)
  const posture = policy === 'heavy-sam' || policy === 'recon-denial' ? 'conservative' : 'aggressive'
  const planned = competitivePlayerOrders({...s, enemyAssets: reports, cpu: undefined}, policy,
    (state, f, mission, point, flank, target) => {
      const field = policy === 'forward-fob' && mission === 'transit'
        ? state.playerAssets.find(a => a.kind === 'fob' && distance(a.position, point) < .001) : undefined
      // A Transit waypoint alone would send the fighter straight back home.
      const flight = field ? {...f, plannedRecoveryFieldId: field.id} : f
      const order = scriptedOrder(state, flight, mission, point, flank, target)
      if (!active(order)) return {...f, sortieOrdered: false, plannedRecoveryFieldId: undefined}
      return f.role === 'recon' ? {...order, reconPosture: posture} : order
    })
  return {...s, squadrons: planned.squadrons}
}

export function resupply(s: MatchState, policy: PlayerPolicy) {
  const target = {kind: 'campaign', id: 'campaign'} as const
  for (const f of s.squadrons) {
    const unit = {kind: 'squadron', id: f.id} as const
    while (economyQuotesFor(s, unit).some(q => q.eligible && q.id === 'repair-formation')) {
      const next = executeEconomyCommand(s, {actionId: 'repair-formation', target: unit})
      if (next === s) throw new Error('Eligible repair rejected')
      s = next
    }
  }
  // Restore the opening wing as cash permits. Keep searching until a base is confirmed.
  const count = (role: string) => s.squadrons.filter(f => f.role === role && f.aircraft > 0 && f.status !== 'trapped').length
  if (!count('fighter')) s = executeEconomyCommand(s, {actionId: 'buy-fighter', target})
  if (!count('recon') && !groundStrikeTargets(s).some(a => a.kind === 'base'))
    s = executeEconomyCommand(s, {actionId: 'buy-recon', target})
  if (policy === 'heavy-sam' || policy === 'forward-fob' && !s.playerAssets.some(a => a.kind === 'fob')) {
    const kind = policy === 'heavy-sam' ? 'sam' : 'fob'
    const canPlace = constructionPlacementValidator(s, kind)
    let placement: Point | undefined, best = -Infinity
    for (let q = -22; q <= 22; q++) for (let r = -20; r <= 20; r++) {
      const p = axialToPoint(q, r)
      if (!canPlace(p).valid) continue
      const score = kind === 'sam' ? playerSamPlacementValue(s, p) : -distance(p, [0, 0])
      if (score > best) { best = score; placement = p }
    }
    if (placement) s = executeEconomyCommand(s, {actionId: `build-${kind}`, target, placement})
  }
  if (count('fighter') === 1) s = executeEconomyCommand(s, {actionId: 'buy-fighter', target})
  return s
}

function validate(s: MatchState, side: 'cpu' | 'player') {
  const {assets, terrain} = sidePlanningContext(s, side)
  const squadrons = side === 'cpu' ? s.cpu!.plan!.orders : s.squadrons
  const targets = side === 'player' ? groundStrikeTargets(s) : cpuPlanningView(s)!.cpu.sites
    .filter(site => site.health > 0).map(site => ({...site, intel: 'confirmed' as const, confidence: 100, hidden: false, struck: false}))
  const flights = squadrons.filter(active)
  const check = validateRecoveryPackage({playerAssets: assets, squadrons, terrain}, flightRangeFor, new Set(flights.map(f => f.id)))
  expect(check.valid, side + ' ' + check.reason).toBe(true)
  for (const f of flights) {
    const launch = formationField(assets, f.id), landing = assets.find(a => a.id === f.plannedRecoveryFieldId)
    expect(validateStrikeGeometry(f, launch, targets.find(t => t.id === f.strikeTargetId), landing, terrain)).toBeUndefined()
    expect(validateBomberOrder(f, launch, targets, landing, terrain)).toBeUndefined()
  }
}

export function execute(s: MatchState) {
  validate(s, 'cpu')
  validate(s, 'player')
  const plan = s.cpu!.plan!
  const result = resolveRound(s)
  expect(result.simulationCommands).toEqual([])
  const settled = applyRound(s, result)
  expect(applyRound(settled, result)).toBe(settled)
  const attacks = (orders: Squadron[], base: string) => {
    const aimed = orders.filter(f => active(f) && (f.mission === 'base-strike' && f.strikeTargetId === base ||
      f.mission === 'bomb' && f.bombingTargets?.some(t => t.targetId === base)))
    const releases = result.weaponEffects.filter(e => e.targetId === base && (e.kind === 'bomb' || e.kind === 'air-to-ground-missile'))
    return {ordered: aimed.length, released: releases.length, bombs: releases.filter(e => e.kind === 'bomb').length}
  }
  const flights = plan.orders.filter(active)
  const tasks = flights.map(f => [f.id, f.mission, f.strikeTargetId, f.bombingTargets?.map(t => t.targetId),
    f.protectedTargetId, f.plannedRecoveryFieldId, f.reconPosture])
  const decision = {
    tasks: JSON.stringify(tasks),
    orders: digest(JSON.stringify(flights.map(f => [f.route, f.recoveryWaypoints, f.protectedPoint, f.protectRadius]))).slice(0, 16),
    intent: plan.intent, packages: plan.trace!.work.packages,
    cpu: attacks(plan.orders, 'p-base'), player: attacks(s.squadrons, 'e-base'),
    forecast: plan.trace!.chosenBaseAttack?.damageNow ?? 0,
    damage: s.playerBaseHealth - settled.playerBaseHealth, taken: s.enemyBaseHealth - settled.enemyBaseHealth,
    target: s.playerBaseHealth, home: s.enemyBaseHealth,
    cpuKnows: s.cpu!.sites.some(a => a.kind === 'base'), playerKnows: groundStrikeTargets(s).some(a => a.kind === 'base'),
    sorties: flights.length, recovered: result.cpuReport!.recoveredIds.length,
    staged: result.recoveryOutcomes?.filter(o => s.playerAssets.some(a => a.kind === 'fob' && a.id === o.actualFieldId)
      && (o.outcome === 'recovered' || o.outcome === 'diverted')).length ?? 0,
  }
  return {settled, decision}
}

export function campaign(seed: number, policy: PlayerPolicy, difficulty: CpuDifficulty) {
  let s = deploy(seed, difficulty)
  const rounds = [], probes = []
  while (true) {
    const committed = s.cpu!.plan!
    s = lockPlayer(s, policy)
    const reloaded = normalizeMatch(JSON.parse(JSON.stringify(s)))
    expect(reloaded.cpu!.plan).toEqual(committed)
    expect(reloaded.cpu!.difficulty).toBe(difficulty)
    const {settled, decision} = execute(s)
    rounds.push(decision)
    const outcome = campaignOutcome(settled)
    if (outcome) return {seed, policy, difficulty, terrain: s.world.terrain!.archetype, outcome, rounds, probes}
    expect(s.round).toBeLessThan(CAMPAIGN_ROUND_LIMIT)
    const adapted = openAdaptPhase(settled)
    expect(openAdaptPhase(adapted)).toBe(adapted)
    const next = advanceToNextRound(resupply(adapted, policy))
    s = prepareCpuRound(next)
    // Freeze Medium's paid inventory and prior intent, vary only Plan. Never feed
    // alternate results into the campaign or expose opposing orders to a planner.
    if (difficulty === 'medium' && policy !== 'recon-denial' && next.cpu!.sites.some(a => a.kind === 'base')) {
      const player = lockPlayer(s, policy)
      const alternatives = (tier: CpuDifficulty) => {
        const other = prepareCpuRound({...next, cpu: {...next.cpu!, difficulty: tier}})
        return execute({...other, squadrons: player.squadrons}).decision
      }
      probes.push({round: next.round, easy: alternatives('easy'), hard: alternatives('hard')})
    }
  }
}
