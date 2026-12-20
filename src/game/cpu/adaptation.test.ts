import { describe, expect, it } from 'vitest'
import { CAMPAIGN_ROUND_LIMIT, campaignOutcome } from '../campaign'
import { createMatch } from '../data'
import { beginNextRound } from '../economy'
import { FORMATION_PRICES } from '../economyRules'
import { applyRound, resolveRound } from '../engine'
import { flightRangeFor, missionDistance } from '../flightRules'
import { validateRecoveryPackage } from '../forwardBasing'
import { normalizeMatch } from '../persistence'
import type { MatchState, Point } from '../types'
import { bomberActions, emptyEffects, generateActions } from './actions'
import { mixedPackages } from './combinedArms'
import { executeCpuEconomyCommand } from './economy'
import { homeStrikeWindow, residualApproachRisk, stagingGain } from './placement'
import { cpuPlanningView, cpuReportAt, prepareCpuRound } from './planner'
import { choosePackage, contribution } from './strategy'
import { FIGHTER_STRIKE_DAMAGE, GROUND_ATTACK_IMPACT_SECONDS } from '../strikeRules'
import type { CpuDifficulty, TacticalPackage } from './types'

// Two fixed, undefended fields on flat ground. The CPU has recovered a
// report, and both sides start with their normal formation complement.
function lastResupply(difficulty: CpuDifficulty, hp = 100, separation = 20) {
  const s = createMatch(7301, difficulty, false)
  const target: Point = [separation, 0], home: Point = [0, 0]
  s.round = CAMPAIGN_ROUND_LIMIT - 1
  s.phase = 'adapt'
  s.world = { ...s.world, bounds: {minX:-45,maxX:45,minZ:-45,maxZ:45}, friendlyTerritory: {center:target,radius:4.5} }
  s.playerBaseHealth = hp
  s.playerAssets = s.playerAssets.filter(a => a.kind === 'base').map(a => ({...a, health: hp, position: target}))
  s.enemyAssets = s.enemyAssets.filter(a => a.kind === 'base').map(a => ({...a, position: home}))
  s.squadrons = s.squadrons.map(f => ({...f, sortieOrdered:false, route:[target], routeIngress:[target]}))
  s.cpu = {
    ...s.cpu!, plan:undefined, intent:undefined, logistics:FORMATION_PRICES.bomber,
    sites:[cpuReportAt(s.playerAssets[0],s.round)],
    formations:s.cpu!.formations.map(f => ({...f, route:[home], routeIngress:[home]})),
  }
  return s
}

function play(s: MatchState) {
  const orders = s.cpu!.plan!.orders
  const active = new Set(orders.filter(o => o.sortieOrdered !== false).map(o => o.id))
  expect(orders.map(o => o.id).sort()).toEqual(s.cpu!.formations.map(f => f.id).sort())
  expect(validateRecoveryPackage({playerAssets:s.enemyAssets, squadrons:orders}, flightRangeFor, active).valid).toBe(true)
  const loaded = normalizeMatch(JSON.parse(JSON.stringify(s)))
  expect(loaded.cpu!.plan).toEqual(s.cpu!.plan)
  const result = resolveRound(loaded)
  return { result, outcome:campaignOutcome(applyRound(loaded,result)) }
}

describe.each(['easy','medium','hard'] as const)('%s CPU at the campaign deadline', difficulty => {
  it('buys and combines a bomber with two fighters to finish a full base at the fuel limit', () => {
    const s = beginNextRound(lastResupply(difficulty))
    expect(s.cpu!.spending).toMatchObject([{action:'buy-bomber',cost:FORMATION_PRICES.bomber}])
    expect(s.cpu!.logistics).toBe(0)
    const plan = s.cpu!.plan!
    expect(plan.orders.filter(o => o.sortieOrdered && o.strikeTargetId === 'p-base')).toHaveLength(2)
    expect(plan.trace!.chosenBaseAttack!.damageNow).toBe(100)
    const { result, outcome } = play(s)
    expect(result.weaponEffects.filter(e => e.kind === 'bomb' && e.targetId === 'p-base')).toHaveLength(1)
    expect(result.baseDamage).toBe(100)
    expect(outcome).toBe('home-base-destroyed')
  })

  it('pays for a replacement while a fighter survives, only if affordable', () => {
    const s = lastResupply(difficulty,80)
    const lost = s.cpu!.formations.find(f => f.id === 'red-fighter-2')!
    Object.assign(lost,{aircraft:0, strength:0, status:'destroyed'})
    s.cpu!.logistics = FORMATION_PRICES.fighter - 1
    expect(beginNextRound(s).cpu!.spending.some(c => c.action === 'buy-fighter')).toBe(false)
    s.cpu!.logistics++
    const ready = beginNextRound(s)
    expect(ready.cpu!.spending).toMatchObject([{action:'buy-fighter',cost:FORMATION_PRICES.fighter}])
    expect(ready.cpu!.logistics).toBe(0)
    expect(ready.cpu!.plan!.orders.find(o => o.id === lost.id)!.sortieOrdered).toBe(false)
    expect(play(ready).outcome).toBe('home-base-destroyed')
  })

  it.each([100,40])('defends a one-hit home field while facing a %i HP base', hp => {
    const s = lastResupply(difficulty,hp)
    s.round++
    s.phase = 'plan'
    s.enemyBaseHealth = s.enemyAssets[0].health = 40
    s.enemyAssets[0].hidden = false
    s.enemyAssets[0].intel = 'confirmed'
    s.cpu!.traffic = [{identity:'VIPER 1',role:'fighter',position:[8,0],observedRound:s.round-1,source:'visual',strength:100,bearing:0}]
    const ready = prepareCpuRound(s)
    const orders = ready.cpu!.plan!.orders.filter(o => o.sortieOrdered)
    expect(orders.some(o => o.role === 'recon')).toBe(false)
    expect(orders.filter(o => o.mission === 'defensive-cap')).toHaveLength(hp === 100 ? 2 : 1)
    // Commit the actual attack only after CPU planning, independently of the sighting.
    const route: Point[] = [s.playerAssets[0].position,[6,0]]
    ready.squadrons = ready.squadrons.map(f => f.id === 'viper' ? {
      ...f, mission:'base-strike', sortieOrdered:true, strikeTargetId:'e-base', route, routeIngress:route, plannedRecoveryFieldId:'p-base',
    } : f)
    const unprotected = prepareCpuRound({...s, squadrons:ready.squadrons}, {holdFormations:true})
    expect(resolveRound(unprotected).enemyBaseDamage).toBe(40)
    const {result,outcome} = play(ready)
    expect(result.enemyBaseDamage).toBe(0)
    expect(outcome).toBe(hp === 100 ? 'deadline' : 'home-base-destroyed')
  })
})

describe('coordinated bomber options', () => {
  const withBomber = (s: MatchState) => executeCpuEconomyCommand(s,{actionId:'buy-bomber',target:{kind:'campaign',id:'campaign'}})

  it('retains mixed attack and defense plans without assigning an escort twice', () => {
    const s = withBomber(lastResupply('hard',90,18))
    const view = cpuPlanningView(s)!
    const mixed = generateActions(view,{expansions:0,rejected:[]}).filter(p => p.id.startsWith('mixed:'))
    expect(mixed.length).toBeLessThanOrEqual(8 * 3)
    expect(mixed.some(p => p.orders.some(o => o.sortieOrdered && o.mission === 'base-strike') &&
      p.orders.some(o => o.sortieOrdered && !o.protectedTargetId && o.mission === 'defensive-cap'))).toBe(true)
    expect(mixed.some(p => p.orders.some(o => o.protectedTargetId))).toBe(true)
    for (const plan of mixed) {
      const active = plan.orders.filter(o => o.sortieOrdered)
      expect(active.filter(o => o.role === 'bomber')).toHaveLength(1)
      expect(new Set(active.map(o => o.id)).size).toBe(active.length)
      const strikers = active.filter(o => o.strikeTargetId === 'p-base')
      expect(plan.baseAttack!.damageNow).toBe(Math.min(90,50 + strikers.length * 40))
    }
  })

  it('preserves a recon sortie when adding a bomber to a fighter plan', () => {
    const v = cpuPlanningView(withBomber(lastResupply('medium',100,18)))!
    const plans = generateActions(v,{expansions:0,rejected:[]})
    const wing = plans.find(p => !p.id.startsWith('mixed:') &&
      p.orders.some(o => o.sortieOrdered && o.role === 'recon') &&
      p.orders.some(o => o.sortieOrdered && o.strikeTargetId === 'p-base'))!
    const run = plans.find(p => p.id.startsWith('bomb:') && !p.orders.some(o => o.protectedTargetId))!
    const [combined] = mixedPackages(v,[wing],[run],() => 0)
    expect(combined.orders.find(o => o.role === 'recon')).toEqual(wing.orders.find(o => o.role === 'recon'))
    expect(combined.orders.some(o => o.sortieOrdered && o.role === 'bomber')).toBe(true)
    expect(combined.predicted.informationGain).toBe(wing.predicted.informationGain)
  })

  it('does not credit suppression toward a base the bomber cannot reach and return from', () => {
    const s = withBomber(lastResupply('hard',100,30))
    s.cpu!.sites.push({...s.cpu!.sites[0],kind:'sam',id:'p-sam',position:[10,0]})
    const v = cpuPlanningView(s)!
    const options = bomberActions(v,{expansions:0,rejected:[]},v.cpu.formations.find(f => f.role === 'bomber')!)
    expect(options.length).toBeGreaterThan(0)
    expect(options.every(p => p.predicted.futureStrikeAccessGain === 0)).toBe(true)
  })
})

describe('range-limited missions', () => {
  it('keeps a legal partial escort for a recon route beyond fighter endurance', () => {
    const view = cpuPlanningView(lastResupply('hard'))!
    const options = generateActions(view,{expansions:0,rejected:[]})
    const partial = options.some(p => p.orders.some(escort => {
      if (!escort.protectedTargetId || !escort.sortieOrdered) return false
      const recon = p.orders.find(o => o.id === escort.protectedTargetId)!
      const limit = flightRangeFor(escort)
      return recon.role === 'recon' && missionDistance(recon.route,view.home) > limit + .001 &&
        Math.abs(missionDistance(escort.route,view.home) - limit) < .002
    }))
    expect(partial).toBe(true)
  })

  it('reconsiders a forward field when a surveyed ridge puts the return out of reach', () => {
    const view = cpuPlanningView(lastResupply('medium',100,30))!
    const fighter = view.cpu.formations.find(f => f.role === 'fighter')!
    // From this field the release and return consume all 40 units on flat ground.
    expect(stagingGain(view,fighter,[4,0])).toBeGreaterThan(0)
    view.context.terrain = {
      version:1, archetype:'highlands', cellSize:1, originX:12, originZ:0, width:1, height:1,
      cells:[{index:0,x:12,z:0,kind:'mountain'}],
    }
    expect(stagingGain(view,fighter,[4,0])).toBe(0)
  })
})

describe('current-round strike scoring', () => {
  function alternatives(damage = FIGHTER_STRIKE_DAMAGE, releaseSeconds = 12) {
    const save: TacticalPackage = {id:'save',summary:'Hold',orders:[],purchases:[],predicted:emptyEffects(),checks:[]}
    const attack: TacticalPackage = {
      ...save, id:'strike',
      predicted:{...emptyEffects(),baseDamage:1},
      baseAttack:{damageNow:damage,followupDamage:0,preparationRounds:0,releaseSeconds},
      baseReleases:[{damage,seconds:releaseSeconds,recoversAtHome:true}],
    }
    const defend: TacticalPackage = {...save,id:'defend',predicted:{...emptyEffects(),ownBaseRiskReduced:.35}}
    return {save,attack,defend}
  }

  it.each([210, 211, 212])('changes a feasible intention as evidence changes on layout %i', seed => {
    const state = createMatch(seed,'hard')
    state.round = 4
    const home = state.enemyAssets.find(site => site.kind === 'base')!
    const base = state.playerAssets.find(site => site.kind === 'base')!
    home.health = FIGHTER_STRIKE_DAMAGE / 2
    state.cpu!.sites = [cpuReportAt({...base,health:FIGHTER_STRIKE_DAMAGE},state.round-1)]
    const view = cpuPlanningView(state)!
    const delta: Point = [base.position[0]-home.position[0],base.position[1]-home.position[1]]
    const fieldDistance = Math.hypot(...delta)
    const position: Point = [home.position[0]+delta[0]*8/fieldDistance,home.position[1]+delta[1]*8/fieldDistance]
    const groundRisk = residualApproachRisk(view)
    const {save,attack,defend} = alternatives()
    const decide = () => choosePackage(view,[save,defend,{...attack,homeStrikeWindow:homeStrikeWindow(view,groundRisk)}],[],0)
    expect(decide().intent).toBe('strike-base')
    view.cpu.intent = 'strike-base'
    view.cpu.traffic = [{identity:'reported fighter',role:'fighter',position,observedRound:view.round-1}]
    expect(decide().intent).toBe('protect-base')
    view.cpu.intent = 'protect-base'
    view.homeHealth++
    expect(decide().intent).toBe('protect-base')
    view.cpu.traffic[0].observedRound = view.round-3
    expect(decide().intent).toBe('strike-base')
    view.cpu.traffic[0] = {...view.cpu.traffic[0],observedRound:view.round-1,position:base.position}
    expect(decide().intent).toBe('strike-base')
  })

  it('keeps per-release damage separate from the package threat and wingman coverage', () => {
    const view = cpuPlanningView(lastResupply('hard',FIGHTER_STRIKE_DAMAGE))!
    const {attack} = alternatives()
    const window = {impactSeconds:8,pressure:.9}
    const unopposed = contribution(view,attack).strike
    const exposed = contribution(view,attack,window).strike
    const screened = contribution(view,{
      ...attack, predicted:{...attack.predicted,ownBaseRiskReduced:.35},
    },window).strike
    expect(exposed).toBeLessThan(screened)
    expect(screened).toBeLessThan(unopposed)

    const staged: TacticalPackage = {...attack,baseReleases:[{...attack.baseReleases![0],recoversAtHome:false}]}
    expect(contribution(view,staged,window).strike).toBe(unopposed)
    expect(contribution(view,staged,window).drawRisk).toBeLessThan(0)
    // Ground construction is already reflected in the attack window.
    const builtDefense: TacticalPackage = {
      ...attack, preReleaseAirCover:0, predicted:{...attack.predicted,ownBaseRiskReduced:.35},
    }
    expect(contribution(view,builtDefense,window).strike).toBe(exposed)
  })

  it('uses the same strike timing forecast when hidden orders and resources change', () => {
    const state = lastResupply('hard',FIGHTER_STRIKE_DAMAGE)
    state.round++
    state.phase = 'plan'
    state.enemyBaseHealth = state.enemyAssets[0].health = FIGHTER_STRIKE_DAMAGE
    state.cpu!.traffic = [{identity:'reported fighter',role:'fighter',position:[8,0],observedRound:state.round-1}]
    const hiddenChanges = structuredClone(state)
    hiddenChanges.squadrons[0] = {
      ...hiddenChanges.squadrons[0],mission:'base-strike',sortieOrdered:true,
      route:[[20,0],[6,0]],routeIngress:[[20,0],[6,0]],strikeTargetId:'e-base',
    }
    hiddenChanges.logistics += FORMATION_PRICES.bomber
    expect(cpuPlanningView(hiddenChanges)).toEqual(cpuPlanningView(state))
    expect(prepareCpuRound(hiddenChanges).cpu!.plan).toEqual(prepareCpuRound(state).cpu!.plan)
  })

  it('values a lethal early payload independently of a slower bomber', () => {
    const view = cpuPlanningView(lastResupply('hard',FIGHTER_STRIKE_DAMAGE))!
    const {attack:fast} = alternatives(FIGHTER_STRIKE_DAMAGE,4)
    const {attack:late} = alternatives(FIGHTER_STRIKE_DAMAGE,11)
    const window = {impactSeconds:4+GROUND_ATTACK_IMPACT_SECONDS,pressure:.9}
    const mix: TacticalPackage = {
      ...fast,
      baseAttack:late.baseAttack,
      baseReleases:[...late.baseReleases!,...fast.baseReleases!],
    }
    expect(contribution(view,mix).strike).toBe(contribution(view,fast).strike)
    expect(contribution(view,mix).strike).toBeGreaterThan(contribution(view,late).strike)
    // As the target crosses the early payload's lethal threshold, the late
    // release matters again and must compete against loss of the home field.
    view.cpu.sites[0].health++
    expect(contribution(view,mix,window).strike).toBeLessThan(contribution(view,mix).strike)
    expect(contribution(view,mix,window).strike).toBeGreaterThan(contribution(view,fast,window).strike)
  })

  it('settles a draw when a committed payload lands after its home field is destroyed', () => {
    const state = lastResupply('hard',FIGHTER_STRIKE_DAMAGE)
    state.round++
    state.phase = 'plan'
    state.enemyBaseHealth = state.enemyAssets[0].health = FIGHTER_STRIKE_DAMAGE
    state.enemyAssets[0] = {...state.enemyAssets[0],hidden:false,intel:'confirmed'}
    const redRoute: Point[] = [[0,0],[7,5],[14.2,1.5]]
    const blueRoute: Point[] = [[20,0],[13,-4.6],[5.8,-1.5]]
    const committed = prepareCpuRound(state,{holdFormations:true})
    const cpu = committed.cpu!
    cpu.plan!.orders = cpu.plan!.orders.map(f => f.id === 'red-fighter' ? {
      ...f, mission:'base-strike',sortieOrdered:true,route:redRoute,routeIngress:redRoute,
      strikeTargetId:'p-base',plannedRecoveryFieldId:'e-base',
    } : f)
    committed.squadrons = committed.squadrons.map(f => f.id === 'viper' ? {
      ...f, mission:'base-strike',sortieOrdered:true,route:blueRoute,routeIngress:blueRoute,
      strikeTargetId:'e-base',plannedRecoveryFieldId:'p-base',
    } : f)
    const {result,outcome} = play(committed)
    const strikes = result.weaponEffects.filter(effect => effect.kind === 'air-to-ground-missile')
    expect(strikes.map(effect => effect.targetId)).toEqual(['e-base','p-base'])
    expect(strikes[1].start).toBeLessThan(strikes[0].end)
    expect(strikes[1].end).toBeGreaterThan(strikes[0].end)
    expect(outcome).toBe('mutual-destruction')
  })
})
