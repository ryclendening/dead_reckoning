import { describe, expect, it } from 'vitest'
import { createMatch } from '../data'
import { resolveRound } from '../engine'
import { flightRangeFor, routeDistance } from '../flightRules'
import { validateRecoveryPackage } from '../forwardBasing'
import { validateStrikeGeometry } from '../routeTemplates'
import type { MatchState, Point } from '../types'
import { generateActions } from './actions'
import { cpuPlanningView, cpuReportAt, prepareCpuRound } from './planner'
import { CPU_PROFILES, differentStrikeIngress, distance, strikeOrders, type RouteWork } from './routes'
import { strikeRaceShortlist } from './strikeRace'

function fixture(difficulty: 'easy'|'medium'|'hard', angle: number, defended: boolean): MatchState {
  const rotate = (p: Point): Point => [p[0]*Math.cos(angle)-p[1]*Math.sin(angle),p[0]*Math.sin(angle)+p[1]*Math.cos(angle)]
  const home: Point = [0,0], target = rotate([20,0])
  const base = createMatch(7301,difficulty,false)
  const ownBase = {...base.enemyAssets.find(a=>a.kind==='base')!,position:home}
  const enemyBase = {...base.playerAssets.find(a=>a.kind==='base')!,position:target}
  const sam = {...enemyBase,id:'known-sam',kind:'sam' as const,position:rotate([15,1]),operational:true}
  const playerAssets = defended ? [enemyBase,sam] : [enemyBase]
  return {...base,phase:'plan',round:5,enemyAssets:[ownBase],playerAssets,
    squadrons:base.squadrons.map(f=>({...f,sortieOrdered:false})),
    cpu:{...base.cpu!,plan:undefined,intent:undefined,traffic:[],mappedAreas:[],sites:playerAssets.map(a=>cpuReportAt(a,4)),formations:base.cpu!.formations.map(f=>({...f,route:[home],routeIngress:[home],sortieOrdered:false}))},
    world:{...base.world,bounds:{minX:-45,maxX:45,minZ:-45,maxZ:45},friendlyTerritory:{center:target,radius:4.5}}}
}

const work = (): RouteWork => ({expansions:0,rejected:[]})
describe('Hard confirmed-base route diversity',()=>{
  it('nests Medium release samples within the unchanged eleven-sample Hard budget',()=>{
    expect(CPU_PROFILES.hard.releases).toHaveLength(11)
    for(const angle of CPU_PROFILES.medium.releases)expect(CPU_PROFILES.hard.releases).toContain(angle)
    expect(CPU_PROFILES.easy.releases).toEqual([0,.3,-.3,.7,-.7])
    expect(CPU_PROFILES.medium.expansions).toBe(180)
    expect(CPU_PROFILES.hard.expansions).toBe(420)
  })
  it.each([0,Math.PI/2])('retains and jointly scores distinct legal ingress on rotated defended layout %s',angle=>{
    const state=fixture('hard',angle,true),view=cpuPlanningView(state)!,target=view.cpu.sites.find(s=>s.kind==='base')!
    const fighter=view.cpu.formations.find(f=>f.role==='fighter')!
    const routeWork=work(),routes=strikeOrders(view,fighter,target,routeWork)
    expect(routes.length).toBeGreaterThan(1)
    expect(routes.length).toBeLessThanOrEqual(6) // Existing safe/fast/A* five plus one distinct ingress.
    expect(routes.some(a=>routes.some(b=>a!==b&&differentStrikeIngress(a,b,target.position)))).toBe(true)
    for(const order of routes){
      const field=view.assets.find(a=>a.id===order.plannedRecoveryFieldId)!
      expect(validateStrikeGeometry(order,field,target,field,view.context.terrain)).toBeUndefined()
      expect(routeDistance(order.route)).toBeLessThanOrEqual(flightRangeFor(order)+.001)
      expect(distance(order.routeIngress.at(-1)!,target.position)).toBeLessThanOrEqual(6.001)
    }
    const packages=generateActions(view,work()).filter(p=>p.id.startsWith('joint:'))
    const strikes=packages.map(p=>p.orders.filter(o=>o.mission==='base-strike'&&o.strikeTargetId===target.id))
      .filter(orders=>orders.length===2)
    expect(strikes.length).toBeGreaterThan(0)
    expect(strikes.some(([a,b])=>differentStrikeIngress(a,b,target.position))).toBe(true)
    for(const p of packages){
      const ids=new Set(p.orders.filter(o=>o.sortieOrdered!==false).map(o=>o.id))
      expect(validateRecoveryPackage({playerAssets:view.assets,squadrons:p.orders,terrain:view.context.terrain},flightRangeFor,ids).valid).toBe(true)
    }
    expect(routeWork.expansions).toBeLessThanOrEqual(CPU_PROFILES.hard.expansions)
  })
  it('keeps a direct attack available on a clear layout and generates deterministic packages',()=>{
    const state=fixture('hard',0,false),view=cpuPlanningView(state)!,target=view.cpu.sites.find(s=>s.kind==='base')!
    const fighter=view.cpu.formations.find(f=>f.role==='fighter')!
    const routes=strikeOrders(view,fighter,target,work())
    expect(routes.length).toBeLessThanOrEqual(6)
    expect(Math.min(...routes.map(o=>routeDistance(o.routeIngress)))).toBeCloseTo(14,1)
    const first=generateActions(view,work()),second=generateActions(view,work())
    expect(first.map(p=>p.id)).toEqual(second.map(p=>p.id))
    expect(first.some(p=>p.orders.some(o=>o.strikeTargetId===target.id))).toBe(true)
    const ready=prepareCpuRound(state)
    const outcome=resolveRound(ready)
    expect(outcome.baseDamage).toBeGreaterThan(0)
    expect(outcome.cpuReport!.recoveredIds).toContain(fighter.id)
  })
  it('keeps deterministic whole-package race representatives inside the 16-package cap',()=>{
    const state=fixture('hard',0,true),view=cpuPlanningView(state)!
    view.cpu.sites.find(s=>s.kind==='base')!.health=20
    view.cpu.traffic=[{role:'fighter',identity:'Contact',source:'visual',position:[8,0],observedRound:view.round-1}]
    const recon=view.cpu.formations.find(f=>f.role==='recon')!
    view.cpu.formations.push({...recon,id:'test-bomber',callsign:'BOMBER',role:'bomber',aircraftTypeId:'bomber',mission:'transit',sortieOrdered:false})
    const packages=generateActions(view,work())
    const incumbent=packages.find(p=>p.orders.some(o=>o.sortieOrdered!==false&&o.mission==='defensive-cap'))!
    const score=(p:typeof packages[number])=>p.predicted.baseDamage+p.predicted.ownBaseRiskReduced
    const first=strikeRaceShortlist(view,packages,incumbent,score),second=strikeRaceShortlist(view,packages,incumbent,score)
    expect(first.length).toBeLessThanOrEqual(16)
    expect(first[0]).toBe(incumbent)
    expect(first.map(p=>p.id)).toEqual(second.map(p=>p.id))
    expect(first.some(p=>p.baseAttack&&p.baseAttack.damageNow>=view.cpu.sites.find(s=>s.kind==='base')!.health)).toBe(true)
    const target=view.cpu.sites.find(s=>s.kind==='base')!
    const wing=(p:typeof packages[number])=>p.orders.filter(o=>o.sortieOrdered!==false&&o.mission==='base-strike'&&o.strikeTargetId===target.id)
    const fastest=(list:typeof packages)=>Math.min(...list.filter(p=>wing(p).length===2).map(p=>p.baseAttack!.releaseSeconds))
    expect(fastest(first)).toBe(fastest(packages))
    expect(first.some(p=>{
      const [a,b]=wing(p)
      return a&&b&&differentStrikeIngress(a,b,target.position)
    })).toBe(true)
    for(const mission of ['defensive-cap','forward-patrol']){
      const mixed=(p:typeof packages[number])=>wing(p).length===1&&p.orders.some(o=>o.sortieOrdered!==false&&o.mission===mission&&!o.protectedTargetId)
      expect(first.some(mixed),mission).toBe(true)
    }
    const split=packages.find(p=>(p.baseReleases?.length??0)>1&&p.orders.some(o=>o.role==='bomber'&&o.sortieOrdered!==false))
    expect(split).toBeDefined()
    expect(first.some(p=>(p.baseReleases?.length??0)>1&&p.orders.some(o=>o.role==='bomber'&&o.sortieOrdered!==false))).toBe(true)
    expect(first.some(p=>p.orders.some(o=>o.sortieOrdered!==false&&o.mission==='defensive-cap')&&p.orders.every(o=>o.mission!=='base-strike'))).toBe(true)
    for(const p of first){
      const ids=new Set(p.orders.filter(o=>o.sortieOrdered!==false).map(o=>o.id))
      expect(validateRecoveryPackage({playerAssets:view.assets,squadrons:p.orders,terrain:view.context.terrain},flightRangeFor,ids).valid).toBe(true)
    }
  })
})
