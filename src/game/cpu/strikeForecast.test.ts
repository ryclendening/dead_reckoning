import { describe, expect, it } from 'vitest'
import { createMatch } from '../data'
import { resolveRound } from '../engine'
import { normalizeMatch } from '../persistence'
import type { Point, Squadron } from '../types'
import { emptyEffects } from './actions'
import { cpuPlanningView, cpuReportAt, prepareCpuRound } from './planner'
import { choosePackage } from './strategy'
import { forecastStrikeRace, strikeOutcome } from './strikeForecast'
import type { TacticalPackage } from './types'

const payload=(seconds:number,recoversAtHome=true)=>({seconds,recoversAtHome,damage:40})

function race(){
  const state=createMatch(7301,'hard',false)
  const home:Point=[0,0], target:Point=[20,0]
  state.phase='plan'
  state.round=5
  state.enemyBaseHealth=state.playerBaseHealth=20
  state.enemyAssets=[{...state.enemyAssets.find(a=>a.kind==='base')!,position:home,health:20,hidden:false,intel:'confirmed'}]
  state.playerAssets=[{...state.playerAssets.find(a=>a.kind==='base')!,position:target,health:20}]
  state.world={...state.world,bounds:{minX:-45,maxX:45,minZ:-45,maxZ:45},friendlyTerritory:{center:target,radius:4.5}}
  state.squadrons=state.squadrons.map(f=>({...f,route:[target],routeIngress:[target],sortieOrdered:false}))
  state.cpu={...state.cpu!,plan:undefined,sites:[cpuReportAt(state.playerAssets[0],4)],
    traffic:['one','two'].map(identity=>({identity,role:'fighter',source:'visual',position:[8,0],observedRound:4})),
    formations:state.cpu!.formations.map(f=>({...f,route:[home],routeIngress:[home],sortieOrdered:false}))}
  return state
}

function choices(){
  const view=cpuPlanningView(race())!
  const [a,b]=view.cpu.formations.filter(o=>o.role==='fighter')
  const order=(wing:Squadron,route:Point[],mission:Squadron['mission']):Squadron=>({
    ...wing,mission,route,routeIngress:route,sortieOrdered:true,plannedRecoveryFieldId:'e-base',
    strikeTargetId:mission==='base-strike'?'p-base':undefined,
  })
  const flank=order(a,[[0,0],[7,5],[15,3]],'base-strike')
  function plan(id:string,second:Squadron):TacticalPackage{
    return {id,summary:id,orders:[flank,second],purchases:[],checks:[],
      predicted:{...emptyEffects(),baseDamage:20,ownBaseRiskReduced:id==='late'?.4:.1},
      baseReleases:[payload(9.2)],baseAttack:{damageNow:20,releaseSeconds:9.2,followupDamage:0,preparationRounds:0}}
  }
  const late=plan('late',order(b,[[0,0],[0,8],[8,0]],'forward-patrol'))
  const early=plan('early',order(b,[[0,0],[12,0]],'forward-patrol'))
  const split=plan('split',order(b,[[0,0],[14,0]],'base-strike'))
  split.baseReleases=[payload(7.7),payload(9.2)]
  return {view,late,early,split}
}

describe('Hard strike races',()=>{
  it('settles both released payloads and skips only launches requiring a lost field',()=>{
    expect(strikeOutcome([payload(5)],[payload(5)],40,40)).toBe('draw')
    expect(strikeOutcome([payload(5.5)],[payload(5)],40,40)).toBe('draw')
    expect(strikeOutcome([payload(6)],[payload(5)],40,40)).toBe('loss')
    expect(strikeOutcome([payload(6,false)],[payload(5)],40,40)).toBe('draw')
    expect(strikeOutcome([payload(5)],[payload(6),payload(4)],40,80)).toBe('win')
    expect(strikeOutcome([payload(5)],[payload(4)],80,80)).toBe('continue')
  })

  it('overrides a late patrol only during Plan and keeps an effective screen',()=>{
    const {view,late,early,split}=choices()
    const options=[late,early]
    expect(choosePackage(view,options,[],0).package).toBe(late)
    const result=choosePackage(view,options,[],0,[],'plan')
    expect(result.package).toBe(early)
    expect(result.trace.chosenPackageSummary).toBe(early.summary)
    expect(result.trace.chosenEffects).toEqual(early.predicted)
    expect(result.trace.switchReason).toContain('screened')
    expect(forecastStrikeRace(view,[early,split],early,()=>0)?.plan).toBe(early)
    expect(forecastStrikeRace(view,[late,split],late,()=>0)?.plan).toBe(split)
  })

  it('replaces an exposed plan with separated strikes over a faster stacked pair',()=>{
    const {view,late,split}=choices()
    const direct=split.orders[1]
    const stacked={...split,id:'stacked',orders:[{...direct,id:split.orders[0].id},direct],
      baseReleases:[payload(7.7),payload(7.7)]}
    const score=(p:TacticalPackage)=>p===stacked?1:0
    const result=forecastStrikeRace(view,[late,stacked,split],late,score)
    expect(result?.plan).toBe(split)
  })

  it('requires credible pressure and a reachable finish and leaves weaker tiers alone',()=>{
    const {view,late,early}=choices()
    const forecast=()=>forecastStrikeRace(view,[late,early],late,()=>0)
    view.homeHealth=60
    expect(forecast()).toBeDefined()
    view.cpu.traffic[1].identity='one'
    expect(forecast()).toBeUndefined()
    view.cpu.traffic[1].identity='two'
    view.cpu.traffic[1].observedRound=view.round-3
    expect(forecast()).toBeUndefined()
    view.homeHealth=20
    view.cpu.traffic=[]
    expect(forecast()).toBeDefined()
    for(const tier of ['easy','medium'] as const){
      view.cpu.difficulty=tier
      expect(forecast()).toBeUndefined()
    }
    view.cpu.difficulty='hard'
    view.cpu.sites[0].health=100
    expect(forecast()).toBeUndefined()
    view.cpu.sites=[]
    expect(forecast()).toBeUndefined()
  })

  it('commits the same legal finish before seeing hostile orders and survives a save round trip',()=>{
    const state=race()
    const prepared=prepareCpuRound(state)
    const plan=prepared.cpu!.plan!
    expect(plan.trace!.work.strikeRacePackages).toBeGreaterThan(1)
    expect(plan.trace!.work.strikeRacePackages).toBeLessThanOrEqual(16)
    const route:Point[]=[[20,0],[6,0]]
    state.squadrons=state.squadrons.map(o=>o.role==='fighter'?{...o,mission:'base-strike',sortieOrdered:true,
      route,routeIngress:route,strikeTargetId:'e-base',plannedRecoveryFieldId:'p-base'}:o)
    state.logistics+=100
    expect(prepareCpuRound(state).cpu!.plan).toEqual(plan)
    const loaded=normalizeMatch(JSON.parse(JSON.stringify(prepared)))
    expect(loaded.cpu!.plan).toEqual(plan)
    expect(resolveRound(loaded).baseDamage).toBe(20)
    const battle=resolveRound({...loaded,squadrons:state.squadrons})
    expect(battle.baseDamage).toBe(20)
  })
})
