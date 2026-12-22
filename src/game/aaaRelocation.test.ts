import { describe, expect, it } from 'vitest'
import { AAA_RELOCATION_ENABLED, legalAaaDestinations, moveAaa, validateAaaMove } from './aaaRelocation'
import { groundStrikeTargets } from './campaign'
import { planAaaMove } from './cpu/placement'
import { prepareCpuRound } from './cpu/planner'
import { cpuPlanningView } from './cpu/planningView'
import { createMatch } from './data'
import { coverageSurveyFor } from './defenseIntel'
import { applyRound, createRoundSimulation, resolveRound } from './engine'
import { projectEnemyGroundSite, projectOnlineGroundReplay } from './executionProjection'
import { axialToPoint } from './hex'
import { resolveOnlineRound } from './onlineSimulation'
import { normalizeMatch } from './persistence'
import { validateBomberOrderForPlayer, validateGroundStrikeOrder } from './routeTemplates'
import { sidePlanningContext } from './sideContext'
import { FOB_TERRITORY_RADIUS } from './territory'
import type { Asset, MatchState, Point, Squadron } from './types'

const home: Point = [0, 0]
const oldPosition = axialToPoint(0, 2)
const newPosition = axialToPoint(1, 1)
const move = { assetId: 'p-aaa', position: newPosition }

function fixture(): MatchState {
  const initial = createMatch(7301, 'easy', false)
  const base = { ...initial.playerAssets.find(asset => asset.kind === 'base')!, position: home }
  const battery = { ...initial.playerAssets.find(asset => asset.kind === 'aaa')!, position: oldPosition, health: 77, upgrades: ['aaa-range'] }
  return {
    ...initial, round: 2, baseExposure: 0, world: { ...initial.world, terrain: undefined,
      friendlyTerritory: { center: home, radius: 4.5 } },
    playerAssets: [base, battery],
    enemyAssets: initial.enemyAssets.filter(asset => asset.kind === 'base'),
    squadrons: initial.squadrons.map(formation => ({ ...formation, sortieOrdered: false })),
    cpu: { ...initial.cpu!, plan: { ...initial.cpu!.plan!, round: 2,
      orders: initial.cpu!.formations.map(formation => ({ ...formation, sortieOrdered: false })) } },
  }
}

describe.skipIf(!AAA_RELOCATION_ENABLED)('AAA relocation mechanics when enabled', () => {
  it('accepts only an operational friendly AAA and a different legal hex in Plan from round two', () => {
    const state = fixture()
    expect(validateAaaMove(state, move)).toBeUndefined()
    expect(validateAaaMove({ ...state, round: 1 }, move)).toBeDefined()
    expect(validateAaaMove({ ...state, phase: 'adapt' }, move)).toBeDefined()
    expect(validateAaaMove(state, { ...move, assetId: 'p-base' })).toBeDefined()
    expect(validateAaaMove(state, { ...move, position: oldPosition })).toBeDefined()
    expect(validateAaaMove(state, { ...move, position: [2, 1] })).toBeDefined()
    expect(validateAaaMove(state, { ...move, position: axialToPoint(2, 1) })).toBeDefined()
    expect(validateAaaMove({ ...state, playerAssets: [...state.playerAssets, {
      ...state.playerAssets[0], id: 'new-decoy', kind: 'decoy', position: newPosition,
    }] }, move)).toMatch(/TOO CLOSE/)
    expect(validateAaaMove({ ...state, playerAssets: state.playerAssets.map(asset =>
      asset.kind === 'aaa' ? { ...asset, operational: false } : asset) }, move)).toBeDefined()
  })

  it('transfers the existing battery to another operational forward airfield beyond local move range', () => {
    const state = fixture()
    const east: Asset = { ...state.playerAssets[0], kind: 'fob', id: 'east-fob', position: axialToPoint(5, 0),
      operational: true, capacity: 2, basedFormationIds: [] }
    const west: Asset = { ...east, id: 'west-fob', position: axialToPoint(-5, 0) }
    const forward = { ...move, position: axialToPoint(7, 0) }
    expect(validateAaaMove(state, forward)).toBeDefined()

    state.playerAssets.push(east, west)
    expect(legalAaaDestinations(sidePlanningContext(state, 'player'), move.assetId)).toContainEqual(forward.position)
    expect(validateAaaMove(state, forward)).toBeUndefined()
    expect(validateAaaMove(state, { ...move, position: east.position })).toMatch(/TOO CLOSE/)
    expect(validateAaaMove(state, { ...move, position: axialToPoint(8, 0) })).toBeDefined()

    const committed = { ...state, aaaMove: forward }
    expect(normalizeMatch(JSON.parse(JSON.stringify(committed))).aaaMove).toEqual(forward)
    const settled = applyRound(committed, resolveRound(committed))
    expect(settled.playerAssets.find(asset => asset.id === move.assetId)).toMatchObject({
      position: forward.position, health: 77, upgrades: ['aaa-range'],
    })
    const nextPlan: MatchState = { ...settled, phase: 'plan', round: 3 }
    expect(validateAaaMove(nextPlan, { ...move, position: axialToPoint(3, 0) })).toBeDefined()
    expect(validateAaaMove(nextPlan, { ...move, position: axialToPoint(-7, 0) })).toBeUndefined()

    east.operational = false
    expect(validateAaaMove(state, forward)).toBeDefined()
    expect(legalAaaDestinations(sidePlanningContext(state, 'player'), move.assetId)).not.toContainEqual(forward.position)
  })

  it('uses a witnessed approach to defend an operational forward airfield with transferred AAA', () => {
    const state = fixture()
    state.playerAssets[0] = { ...state.playerAssets[0], position: [-13, -10] }
    state.world.friendlyTerritory = { center: [-13, -10], radius: 4.5 }
    const enemyBattery = { ...state.playerAssets[1], id: 'cpu-aaa', position: axialToPoint(-2, 0) }
    const forward: Asset = { ...state.enemyAssets[0], kind: 'fob', id: 'cpu-fob', position: axialToPoint(-5, 10),
      operational: true, capacity: 2, basedFormationIds: [] }
    state.enemyAssets = [{ ...state.enemyAssets[0], position: home }, enemyBattery, forward]
    state.cpu!.traffic = [{ role: 'bomber', position: [0, 17.7], observedRound: 1, bearing: Math.PI / 2 }]
    const transfer = planAaaMove(cpuPlanningView(state)!)!
    expect(transfer.assetId).toBe(enemyBattery.id)
    expect(Math.hypot(transfer.position[0]-forward.position[0],transfer.position[1]-forward.position[1]))
      .toBeLessThanOrEqual(FOB_TERRITORY_RADIUS)
    forward.operational = false
    expect(planAaaMove(cpuPlanningView(state)!)).toBeUndefined()
  })

  it('restores a pending move, applies it at launch, and settles once without spending or creating a site', () => {
    const state = fixture()
    const committed = { ...state, aaaMove: move }
    const resumed = normalizeMatch(JSON.parse(JSON.stringify({ ...committed, phase: 'execute' })))
    expect(resumed.phase).toBe('plan')
    expect(resumed.aaaMove).toEqual(move)
    expect(resumed.playerAssets[1].position).toEqual(oldPosition)
    const simulation = createRoundSimulation(committed)
    expect(simulation.result.playerAssets).toHaveLength(2)
    expect(simulation.result.playerAssets[1]).toMatchObject({ id: 'p-aaa', position: newPosition, health: 77, upgrades: ['aaa-range'] })
    expect(createRoundSimulation(state).result.playerAssets[1].position).toEqual(oldPosition)

    const result = resolveRound(committed)
    const settled = applyRound(committed, result)
    expect(settled.aaaMove).toBeUndefined()
    expect(settled.playerAssets[1].position).toEqual(newPosition)
    expect(settled.logistics).toBe(state.logistics + result.logisticsIncome.total)
    expect(applyRound(settled, result)).toBe(settled)
  })

  it('uses a witnessed approach to move one CPU battery and keeps the old report through planning', () => {
    const state = fixture()
    const enemyHome: Point = [0, 0]
    const enemyBattery = { ...state.playerAssets[1], id: 'cpu-aaa', position: axialToPoint(-2, 0), observedRound: 1 }
    state.playerAssets[0] = { ...state.playerAssets[0], position: [-13, -10] }
    state.playerAssets[1] = { ...state.playerAssets[1], position: [-12, -10] }
    state.world.friendlyTerritory = { center: [-13, -10], radius: 4.5 }
    state.enemyAssets = [{ ...state.enemyAssets[0], position: enemyHome }, enemyBattery]
    state.cpu!.plan = undefined
    expect(planAaaMove(cpuPlanningView(state)!)).toBeUndefined()
    state.cpu!.traffic = [{ role: 'bomber', position: [0, 8], observedRound: 1, bearing: Math.PI / 2 }]
    expect(planAaaMove(cpuPlanningView(state)!)).toMatchObject({ assetId: enemyBattery.id })
    const planned = prepareCpuRound(state)
    expect(planned.enemyAssets[1].position).not.toEqual(enemyBattery.position)
    expect(groundStrikeTargets(planned).find(asset => asset.id === enemyBattery.id)?.position).toEqual(enemyBattery.position)
    expect(prepareCpuRound(planned)).toBe(planned)
  })
})

describe.skipIf(AAA_RELOCATION_ENABLED)('AAA relocation feature flag', () => {
  it('keeps friendly batteries fixed and rejects queued moves while disabled', () => {
    const state = fixture()
    expect(validateAaaMove(state, move)).toBeDefined()
    expect(moveAaa(state.playerAssets, move).find(asset => asset.id === move.assetId)?.position).toEqual(oldPosition)
  })
})

function oldReport(): { state: MatchState; actual: Point; reported: Point } {
  const state = fixture()
  const actual: Point = [12, 0], reported: Point = [10, 0]
  const battery = {
    ...state.playerAssets[1], id: 'e-aaa', position: actual, lastObservedPosition: reported,
    observedRound: 1, defenseSurvey: { round: 1, range: 2.85, upgrades: [] },
  }
  state.enemyAssets.push(battery)
  return { state, actual, reported }
}

function fly(state: MatchState, formation: Squadron, route: Point[], order: Partial<Squadron>) {
  const ordered = { ...formation, route, routeIngress: route, sortieOrdered: true, plannedRecoveryFieldId: 'p-base', ...order }
  state.squadrons = state.squadrons.map(item => item.id === formation.id ? ordered : item)
  return ordered
}

describe('last known AAA position', () => {
  it.each(['base-strike', 'bomb'] as const)('launches %s at the reported coordinates and misses the moved battery', mission => {
    const { state, actual, reported } = oldReport()
    const groundStrike = mission === 'base-strike'
    const order = fly(state, state.squadrons[0], [home, groundStrike ? [4, 0] : [8.1, 0]], groundStrike
      ? { mission, strikeTargetId: 'e-aaa' }
      : { mission, role: 'bomber', aircraftTypeId: 'bomber', bombingTargets: [{ targetId: 'e-aaa', routeIndex: 1 }] })
    expect((groundStrike ? validateGroundStrikeOrder : validateBomberOrderForPlayer)(state, order)).toBeUndefined()
    const result = resolveRound(state)
    expect(result.weaponEffects.find(effect => effect.targetId === 'e-aaa')).toMatchObject({ to: reported, hit: false, damage: 0 })
    expect(result.events.find(event => event.title === 'GROUND STRIKE MISSED')?.position).toEqual(reported)
    expect(result.assets.find(asset => asset.id === 'e-aaa')).toMatchObject({ position: actual, health: 77 })
  })

  it('shows the new hex during observation and refreshes the report on recovery without paying twice', () => {
    const { state, actual, reported } = oldReport()
    const asset = state.enemyAssets.at(-1)!
    expect(projectEnemyGroundSite(asset, undefined, 0, false)?.position).toEqual(reported)
    expect(projectEnemyGroundSite(asset, undefined, 0, true)?.position).toEqual(actual)
    expect(coverageSurveyFor(projectEnemyGroundSite(asset, undefined, 0, true)!)).toBeUndefined()
    const recon = state.squadrons.find(formation => formation.role === 'recon')!
    fly(state, recon, [home, [5, 0]], { mission: 'search-area' })
    const result = resolveRound(state)
    expect(result.intelReports.find(report => report.assetId === 'e-aaa')).toMatchObject({ kind: 'site-relocated', recovered: true })
    const updated = groundStrikeTargets(applyRound(state, result)).find(site => site.id === 'e-aaa')!
    expect(updated).toMatchObject({ position: actual, observedRound: 2 })
    expect(coverageSurveyFor(updated)).toBeUndefined()
    expect(result.logisticsIncome.intel).toBe(0)
  })

  it.each([0, 1] as const)('keeps the move private in seat %i replay until a sighting and dates the recovered report', attacker => {
    const left = fixture(), right = fixture()
    right.playerAssets = right.playerAssets.map(asset => ({ ...asset, position: [asset.position[0] + 12, asset.position[1]] }))
    right.world.friendlyTerritory.center = [12, 0]
    const seats: [MatchState, MatchState] = [left, right]
    const source = seats[attacker], defender = seats[attacker === 0 ? 1 : 0]
    const battery = defender.playerAssets[1], launch = source.playerAssets[0].position
    const position: Point = [battery.position[0], battery.position[1] + 1.35]
    defender.aaaMove = { assetId: battery.id, position }
    source.enemyAssets = [{ ...battery, id: 'opponent:p-aaa', observedRound: 1 }, { ...defender.playerAssets[0], id: 'opponent:p-base' }]
    defender.enemyAssets = []
    const near: Point = [battery.position[0] + (attacker === 0 ? -1 : 1), battery.position[1]]
    fly(source, source.squadrons[0], [launch, near], { role: 'bomber', aircraftTypeId: 'bomber', mission: 'bomb',
      bombingTargets: [{ targetId: 'opponent:p-aaa', routeIndex: 1 }] })

    const settled = resolveOnlineRound(seats, 77)
    const attackResult = settled[attacker].lastResult!, defenseResult = settled[attacker === 0 ? 1 : 0].lastResult!
    if (!AAA_RELOCATION_ENABLED) {
      expect(defenseResult.groundReplay?.friendlyAtStart[1].position).toEqual(battery.position)
      expect(attackResult.groundReplay?.knownEnemyAtStart[0].position).toEqual(battery.position)
      expect(settled[attacker].enemyAssets[0].position).toEqual(battery.position)
      return
    }
    expect(defenseResult.groundReplay?.friendlyAtStart[1].position).toEqual(position)
    expect(attackResult.groundReplay?.knownEnemyAtStart[0].position).toEqual(battery.position)
    expect(projectOnlineGroundReplay(attackResult, 0)?.enemyAssets[0].position).toEqual(battery.position)
    const sighting = attackResult.groundReplay!.enemySightings.find(item => item.asset.kind === 'aaa')!
    expect(projectOnlineGroundReplay(attackResult, sighting.start)?.enemyAssets[0].position).toEqual(position)
    expect(projectOnlineGroundReplay(attackResult, attackResult.duration)?.enemyAssets[0].position).toEqual(battery.position)
    expect(attackResult.weaponEffects.find(effect => effect.kind === 'bomb')).toMatchObject({ to: battery.position, hit: false })
    expect(defenseResult.weaponEffects.some(effect => effect.kind === 'bomb')).toBe(false)
    expect(settled[attacker].enemyAssets[0]).toMatchObject({ observedRound: 2, position })
    expect(attackResult.logisticsIncome.intel).toBe(0)
  })
})
