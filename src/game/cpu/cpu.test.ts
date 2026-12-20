import { describe, expect, it } from 'vitest'
import { createMatch } from '../data'
import { campaignOutcome } from '../campaign'
import { applyRound, resolveRound } from '../engine'
import { beginNextRound, openAdaptPhase } from '../economy'
import { aircraftAtStrength, missionDistance } from '../flightRules'
import { normalizeMatch } from '../persistence'
import { cpuPlanningView, cpuReportAt, cpuRouteRisk, planCpu, prepareCpuRound } from './planner'
import { strikeOrders, orderRisk } from './routes'
import { observedThreat } from './placement'
import { bomberActions } from './actions'
import { groundAttackDamage } from '../strikeRules'
import { maintainCpu, settleCpuRound } from './settlement'
import { CPU_RESUPPLY_WORK_BUDGET } from './purchases'
import type { Asset, Point } from '../types'
import type { CpuDifficulty, CpuSiteReport } from './types'

function view(difficulty: CpuDifficulty = 'medium') {
  const state = createMatch(7301, difficulty)
  return cpuPlanningView(state)!
}

describe('CPU campaign planning', () => {
  it('stops late-round resupply after the shared budget and keeps the campaign playable', () => {
    const opening = createMatch(11, 'hard')
    const home = opening.enemyAssets.find(asset => asset.kind === 'base')!.position
    const station = (x: number, z: number): Point => [home[0] + x, home[1] + z]
    const kinds: Asset['kind'][] = ['base', 'sam', 'aaa', 'radar', 'fob', 'sam', 'aaa', 'radar']
    const state = {
      ...opening, round: 8, phase: 'adapt' as const,
      cpu: {
        ...opening.cpu!, logistics: 55, plan: undefined,
        sites: kinds.map((kind, index) => ({
          kind, id: `known-${index}`, position: station((index % 3 - 1) * 4, 12 + index % 3 * 2),
          health: 100, maxHealth: 100, observedRound: 7,
        })),
        traffic: Array.from({ length: 24 }, (_, index) => {
          const bearing = index * .47
          return {
            position: station(Math.cos(bearing) * 11, Math.sin(bearing) * 11), bearing,
            role: 'fighter' as const, source: 'visual' as const, observedRound: 7,
            identity: `F${index % 2}`, strength: 90,
          }
        }),
      },
    }
    const adapted = maintainCpu(state)
    const work = adapted.cpu!.adaptTrace!.work
    const tacticalWork = work.rankedRoutes! + work.evaluatedPackages!
    expect(tacticalWork).toBeGreaterThanOrEqual(CPU_RESUPPLY_WORK_BUDGET.hard)
    // One complete purchase scenario may finish after crossing the budget.
    expect(tacticalWork).toBeLessThan(15_000)
    expect(adapted.cpu!.logistics).toBeGreaterThanOrEqual(0)
    expect(maintainCpu(adapted)).toBe(adapted)
    const next = beginNextRound(adapted)
    expect(next.cpu!.plan!.round).toBe(9)
    expect(normalizeMatch(JSON.parse(JSON.stringify(next))).cpu!.plan).toEqual(next.cpu!.plan)
  })

  it('commits a reloadable hold order at each operating field when the worker cannot plan', () => {
    const state = { ...createMatch(), round: 8 }
    const safe = prepareCpuRound(state, { holdFormations: true })
    expect(safe.cpu!.plan!.round).toBe(8)
    expect(safe.cpu!.plan!.orders.map(order => order.id)).toEqual(state.cpu!.formations.map(formation => formation.id))
    expect(safe.cpu!.plan!.orders.every(order => order.sortieOrdered === false && order.route.length === 1)).toBe(true)
    expect(normalizeMatch(JSON.parse(JSON.stringify(safe))).cpu!.plan).toEqual(safe.cpu!.plan)
    expect(resolveRound(safe).enemyFlights.every(formation => formation.sortieOrdered === false)).toBe(true)
  })

  it('builds bounded bomber routes only from recovered CPU site reports', () => {
    const initial=view('hard'),home=initial.home
    const bomber={...initial.cpu.formations[0],id:'red-reinforcement-bomber-1',callsign:'BOMBER 1',role:'bomber' as const,
      aircraftTypeId:'bomber',mission:'transit' as const,route:[home],routeIngress:[home]}
    initial.cpu.formations.push(bomber)
    initial.cpu.sites=[
      {id:'known-base',kind:'base',position:[home[0]+6,home[1]],health:100,maxHealth:100,observedRound:1},
      {id:'known-sam',kind:'sam',position:[home[0]+8,home[1]],health:100,maxHealth:100,observedRound:1},
      {id:'known-aaa',kind:'aaa',position:[home[0]+10,home[1]],health:100,maxHealth:100,observedRound:1},
    ]
    const packages=bomberActions(initial,{expansions:0,rejected:[]},bomber)
    const threeSite=packages.map(candidate=>candidate.orders.find(order=>order.id===bomber.id)!).find(order=>order.mission==='bomb'&&order.bombingTargets?.length===3)!
    expect(threeSite).toBeDefined()
    expect(threeSite.bombingTargets?.map(target=>target.routeIndex)).toEqual([1,2,3])
    expect(threeSite.bombingTargets?.every(target=>initial.cpu.sites.some(site=>site.id===target.targetId))).toBe(true)
    expect(missionDistance(threeSite.route,home)).toBeLessThanOrEqual(36.001)
    expect(groundAttackDamage(bomber,'base')).toBe(50)
    expect(groundAttackDamage(bomber,'sam')).toBe(100)
    initial.cpu.sites=[]
    expect(bomberActions(initial,{expansions:0,rejected:[]},bomber).some(candidate=>candidate.orders.some(order=>order.role==='bomber'&&order.mission==='bomb'))).toBe(false)
    initial.cpu.sites=[{id:'known-base',kind:'base',position:[home[0]+37,home[1]],health:100,maxHealth:100,observedRound:1}]
    const homeField=initial.assets.find(asset=>asset.kind==='base')!
    const fob={...homeField,id:'cpu-fob',kind:'fob' as const,position:[home[0]+18,home[1]] as [number,number],operational:true,capacity:2,basedFormationIds:[]}
    initial.assets.push(fob)
    const staged=bomberActions(initial,{expansions:0,rejected:[]},bomber).map(candidate=>candidate.orders.find(order=>order.id===bomber.id)!)
    expect(staged.some(order=>order.mission==='transit'&&order.plannedRecoveryFieldId==='cpu-fob')).toBe(true)
    // A shorter flight still needs enough range for the release and return.
    initial.cpu.sites[0].position=[home[0]+48,home[1]]
    expect(bomberActions(initial,{expansions:0,rejected:[]},bomber)).toHaveLength(0)
  })

  it('freezes orders before player planning, and hidden player changes cannot affect a fresh planning view', () => {
    const state = createMatch(), changed = structuredClone(state)
    changed.playerAssets.forEach(asset => { asset.position = [300, 400]; asset.health = 1 })
    changed.squadrons.forEach(unit => { unit.route = [[900, 900], [800, 800]]; unit.mission = 'transit' })
    changed.world.bounds = { minX: -900, maxX: 900, minZ: -800, maxZ: 800 }
    changed.logistics = 10000
    changed.mappedAreas = [[800,900]]; changed.world.friendlyTerritory={center:[800,900],radius:100}
    changed.enemyAssets.forEach(a=>{a.intel='confirmed';a.hidden=false;a.confidence=100})
    expect(cpuPlanningView(changed)).toEqual(cpuPlanningView(state))
    expect(planCpu(cpuPlanningView(changed)!)).toEqual(planCpu(cpuPlanningView(state)!))
    expect(prepareCpuRound(changed)).toBe(changed)
    expect(changed.cpu!.plan).toEqual(state.cpu!.plan)
  })

  it('allocates the fighter to home defense after its own base is damaged', () => {
    const initial = view()
    initial.cpu.traffic = []; initial.cpu.lastReconLost = false
    expect(planCpu(initial).intent).toBe('discover')
    const defensive=planCpu({...initial,homeHealth:30}).orders[0]
    expect(defensive.mission).toBe('defensive-cap')
    expect(Math.hypot(defensive.protectedPoint![0]-initial.home[0],defensive.protectedPoint![1]-initial.home[1])).toBeLessThanOrEqual(4.5)
  })

  it('does not turn repeated sightings of one fighter into multiple enemy formations',()=>{
    const v=view('hard'),contact={role:'fighter' as const,source:'visual' as const,identity:'Observed fighter',trackId:'cpu-r1-track-1',strength:100,position:[v.home[0]+8,v.home[1]] as [number,number],observedRound:1}
    v.cpu.traffic=[contact]
    const threat=observedThreat(v),order={...v.cpu.formations[0],sortieOrdered:true,route:[v.home,contact.position]}
    const risk=orderRisk(v,order)
    v.cpu.traffic=Array.from({length:32},()=>({...contact}))
    expect(observedThreat(v)).toBe(threat)
    expect(orderRisk(v,order)).toBe(risk)
    v.cpu.traffic.push({...contact,identity:'Second fighter',trackId:'cpu-r1-track-2'})
    expect(observedThreat(v)).toBeGreaterThan(threat)
    expect(orderRisk(v,order)).toBeGreaterThan(risk)
  })

  it('requires recovered confirmation, with no extra CPU pressure gate on any difficulty', () => {
    for (const difficulty of ['easy', 'medium', 'hard'] as const) {
      const initial = view(difficulty), report: CpuSiteReport = { id: 'p-base', kind: 'base', position: [0, 0], health: 100, maxHealth: 100, observedRound: 1 }
      expect(planCpu({ ...initial, exposure: 100 }).orders.some(order => order.strikeTargetId)).toBe(false)
      initial.cpu.sites = [report]
      expect(planCpu({ ...initial, exposure: 0 }).orders.some(order => order.strikeTargetId)).toBe(true)
      expect(planCpu({ ...initial, exposure: 60 }).orders.find(order => order.role === 'fighter')?.strikeTargetId).toBe('p-base')
    }
  })

  it('retains safe feasible strike options with the larger Hard search budget', () => {
    const easy = view('easy'), hard = view('hard')
    const sites: CpuSiteReport[] = [
      { id: 'p-base', kind: 'base', position: [0, 0], health: 30, maxHealth: 100, observedRound: 1 },
      { id: 'p-sam', kind: 'sam', position: [easy.home[0] * .65, easy.home[1] * .65], health: 100, maxHealth: 100, observedRound: 1 },
    ]
    easy.cpu.sites = sites; hard.cpu.sites = sites; easy.exposure = hard.exposure = 60
    const risk=(v:typeof easy)=>Math.min(...strikeOrders(v,v.cpu.formations[0],sites[0],{expansions:0,rejected:[]}).map(order=>cpuRouteRisk([...order.route,v.home],'fighter',sites)))
    expect(risk(hard)).toBeLessThanOrEqual(risk(easy))
  })

  it.each([[1, 0], [-1, 0], [0, 1], [0, -1]])('keeps an already-near target inside release range in direction %s,%s', (x, z) => {
    const initial = view()
    const position: [number, number] = [initial.home[0] + x * 5.99, initial.home[1] + z * 5.99]
    initial.cpu.sites = [{ id: 'near-sam', kind: 'sam', position, health: 100, maxHealth: 100, observedRound: 1 }]
    const fighter = strikeOrders(initial,initial.cpu.formations[0],initial.cpu.sites[0],{expansions:0,rejected:[]})[0], release = fighter.route.at(-1)!
    expect(fighter.strikeTargetId).toBe('near-sam')
    expect(Math.hypot(release[0] - position[0], release[1] - position[1])).toBeLessThanOrEqual(6)
    expect(release).not.toEqual(initial.home)
  })

  it('keeps every generated order in range across seeds, difficulties and damaged home states', () => {
    for (const difficulty of ['easy', 'medium', 'hard'] as const) for (let seed = 1; seed <= 12; seed++) {
      const initial = cpuPlanningView(createMatch(seed, difficulty))!
      for (const health of [100, 30]) for (const order of planCpu({ ...initial, homeHealth: health }).orders) {
        expect(missionDistance(order.route, initial.home)).toBeLessThanOrEqual(order.role === 'fighter' ? 40.001 : 64.001)
      }
    }
  },15000)

  it('does not invent fighter opposition or force escort after an unexplained recon loss', () => {
    const initial = view('hard')
    initial.cpu.lastReconLost = true
    const plan = planCpu(initial)
    expect(plan.orders[0].protectedTargetId).toBeUndefined()
    expect(missionDistance(plan.orders[1].route, initial.home)).toBeLessThanOrEqual(48.001)
  })
})

describe('CPU execution and persistence', () => {
  it('commits a recovered fighter sighting to CPU site knowledge and base exposure', () => {
    const initial=createMatch(7301,'hard'),home=initial.enemyAssets.find(asset=>asset.kind==='base')!.position
    const playerBase=initial.playerAssets.find(asset=>asset.kind==='base')!
    const position:[number,number]=[home[0]+(home[0]>=0?-6:6),home[1]]
    const route:[number,number][]=[home,position,home]
    const orders=initial.cpu!.plan!.orders.map(order=>order.id==='red-fighter'?{...order,mission:'transit' as const,route,routeIngress:route,sortieOrdered:true}:{...order,sortieOrdered:false})
    const state={...initial,baseExposure:26,playerAssets:[{...playerBase,position}],squadrons:initial.squadrons.map(squadron=>({...squadron,sortieOrdered:false})),cpu:{...initial.cpu!,plan:{...initial.cpu!.plan!,orders}}}
    const result=resolveRound(state),settled=applyRound(state,result)
    expect(result.baseDamage).toBe(0)
    expect(result.baseExposureDelta).toBe(40)
    expect(result.cpuReport?.recoveredIds).toContain('red-fighter')
    expect(result.cpuReport?.sites).toContainEqual(expect.objectContaining({id:playerBase.id,position}))
    expect(settled.cpu?.sites).toContainEqual(expect.objectContaining({id:playerBase.id,position}))
  })
  it('commits site reports only from surviving recon and preserves losses through settlement and reload', () => {
    const initial = createMatch(), result = resolveRound(initial), next = applyRound(initial, result)
    expect(result.cpuReport).toBeDefined()
    expect(next.cpu!.sites).toEqual(result.cpuReport!.sites)
    for (const formation of next.cpu!.formations) {
      const recovered = result.cpuReport!.recoveredIds.includes(formation.id)
      expect(formation.aircraft).toBe(recovered ? result.enemyFlights.find(f => f.id === formation.id)!.aircraft : 0)
    }
    expect(applyRound(next, result)).toBe(next)
    const restored = normalizeMatch(JSON.parse(JSON.stringify(next)))
    expect(restored.cpu).toEqual(next.cpu)
    expect(restored.phase).toBe('debrief')
  })

  it('a lost sortie cannot contribute its provisional site observations', () => {
    let initial = createMatch()
    const home = initial.enemyAssets.find(a => a.kind === 'base')!.position
    const sam = initial.playerAssets.find(a => a.kind === 'sam')!
    initial = { ...initial, playerAssets: [initial.playerAssets.find(a => a.kind === 'base')!, ...Array.from({ length: 6 }, (_, i) => ({ ...sam, id: `fixture-sam-${i}`, position: home }))],
      squadrons: initial.squadrons.map(s => ({ ...s, sortieOrdered: false })) }
    initial.cpu!.plan!.orders[0].sortieOrdered = false
    const result = resolveRound(initial)
    expect(result.enemyFlights.find(f => f.id === 'red-recon')!.aircraft).toBe(0)
    expect(result.cpuReport!.sites).toEqual([])
    const settled = settleCpuRound(initial, result)
    expect(settled.cpu!.sites).toEqual([])
    expect(settled.cpu!.formations.find(f => f.role === 'recon')!.aircraft).toBe(0)
    expect(settleCpuRound(settled, result)).toBe(settled)
    const unseen=structuredClone(result)
    unseen.enemyFlights.find(f=>f.id==='red-recon')!.strength=77
    expect(settleCpuRound(initial,unseen).cpu).toEqual(settled.cpu)
  })

  it('keeps CPU radar receipts private while allowing its defender to act on them', () => {
    let state = createMatch()
    const home = state.enemyAssets.find(a => a.kind === 'base')!.position, launch: [number, number] = [home[0], home[1] + 4.45]
    state = { ...state, enemyAssets: state.enemyAssets.map(a => a.kind === 'base' ? { ...a, health: 40 } : a),
      playerAssets: state.playerAssets.filter(a => a.kind === 'base').map(a => ({ ...a, position: launch })),
      squadrons: state.squadrons.map(s => ({ ...s, sortieOrdered: s.role === 'recon', route: [launch, launch], routeIngress: [launch, launch] })), cpu: { ...state.cpu!, plan: undefined } }
    state.enemyAssets = state.enemyAssets.map(a => a.kind === 'radar' ? { ...a, position: home } : a)
    state = prepareCpuRound(state)
    const route:[number,number][]=[home,[home[0]+.45,home[1]]]
    state.cpu!.plan!.orders=state.cpu!.plan!.orders.map(o=>o.role==='fighter'?{...o,mission:'defensive-cap',protectedPoint:home,protectedTargetId:undefined,sortieOrdered:true,route,routeIngress:route,plannedRecoveryFieldId:'e-base'}:{...o,sortieOrdered:false})
    const result = resolveRound(state)
    expect(result.interceptPlans.some(p => p.squadronId === 'red-fighter' && p.source === 'radar')).toBe(true)
    expect(result.contactIntervals.some(c => c.observerId.startsWith('e-') || c.observerId.startsWith('red-'))).toBe(false)
    expect(result.events.some(e => e.title === 'FIGHTER INTERCEPT' && e.detail.includes('BOGEY'))).toBe(false)
    const radar=result.cpuReport!.traffic.filter(t=>t.source==='radar')
    expect(radar.length).toBeGreaterThan(0)
    expect(radar.every(t=>t.role==='unknown'&&t.identity===undefined&&t.strength===undefined&&t.aircraft===undefined)).toBe(true)
    expect(radar.every(t=>/^cpu-r1-track-\d+$/.test(t.trackId!))).toBe(true)
    expect(normalizeMatch(JSON.parse(JSON.stringify(applyRound(state,result)))).cpu!.traffic).toEqual(applyRound(state,result).cpu!.traffic)
  })

  it('retains aircraft identity and condition only after a visual observer returns',()=>{
    let state=createMatch(),home=state.enemyAssets.find(a=>a.kind==='base')!.position
    const launch:[number,number]=[home[0]+3,home[1]],route:[number,number][]=[home,[home[0],home[1]+2],home]
    state={...state,playerAssets:state.playerAssets.filter(a=>a.kind==='base').map(a=>({...a,position:launch})),
      squadrons:state.squadrons.map(f=>({...f,sortieOrdered:f.role==='recon',mission:f.role==='fighter'?'transit':'search-area',route:[launch,[launch[0]+3,launch[1]]],routeIngress:[launch,[launch[0]+3,launch[1]]]}))}
    state.cpu!.plan!.orders=state.cpu!.plan!.orders.map(f=>({...f,sortieOrdered:f.role==='fighter',mission:f.role==='fighter'?'transit':'search-area',route,routeIngress:route}))
    const result=resolveRound(state),visual=result.cpuReport!.traffic.filter(t=>t.source==='visual')
    expect(result.cpuReport!.recoveredIds).toContain('red-fighter')
    expect(visual.some(t=>t.identity==='RAVEN 3'&&typeof t.strength==='number'&&typeof t.aircraft==='number')).toBe(true)
    expect(visual.every(t=>/^cpu-r1-track-\d+$/.test(t.trackId!))).toBe(true)
    const settled=applyRound(state,result)
    expect(normalizeMatch(JSON.parse(JSON.stringify(settled))).cpu!.traffic).toEqual(settled.cpu!.traffic)
  })

  it('honors the committed CPU conservative condition even at direct pursuit range', () => {
    let state = createMatch(7301, 'medium')
    const home = state.enemyAssets.find(a => a.kind === 'base')!.position
    state = { ...state, playerAssets: state.playerAssets.filter(a => a.kind === 'base').map(a => ({ ...a, position: home })),
      squadrons: state.squadrons.map(s => ({ ...s, sortieOrdered: s.id === 'viper', mission: s.role === 'fighter' ? 'forward-patrol' : 'search-area', route: [home, [home[0] + 6, home[1]]], routeIngress: [home, [home[0] + 6, home[1]]] })) }
    state.cpu!.plan!.orders.forEach(o=>{if(o.role==='fighter')o.sortieOrdered=false;else o.reconPosture='conservative'})
    const result = resolveRound(state)
    const recovery = result.behaviorIntervals.find(i => i.unitId === 'red-recon' && i.reason === 'recon-conservative-condition')!
    expect(recovery).toBeDefined()
    expect(recovery.start).toBeCloseTo(.05)
    expect(result.cpuReport!.recoveredIds).toContain('red-recon')
  })

  it('CPU site strike reaches its release point and damages the selected support target at impact', () => {
    let state = createMatch(7301, 'hard')
    const home = state.enemyAssets.find(a => a.kind === 'base')!.position
    const target = { ...state.playerAssets.find(a => a.kind === 'radar')!, position: [home[0] + 5, home[1]] as [number, number] }
    state = { ...state, playerAssets: [state.playerAssets.find(a => a.kind === 'base')!, target], squadrons: state.squadrons.map(s => ({ ...s, sortieOrdered: false })),
      cpu: { ...state.cpu!, sites: [cpuReportAt(target, 1)], plan: undefined } }
    // A support strike is valuable late in the campaign when no base is confirmed.
    state.cpu!.sites[0].kind = 'sam'; target.kind = 'sam'
    state = prepareCpuRound(state)
    const order=strikeOrders(cpuPlanningView(state)!,state.cpu!.formations[0],state.cpu!.sites[0],{expansions:0,rejected:[]})[0]
    state.cpu!.plan!.orders[0]=order
    expect(order.strikeTargetId).toBe(target.id)
    const result = resolveRound(state)
    const missile = result.weaponEffects.find(effect => effect.sourceId === 'red-fighter' && effect.kind === 'air-to-ground-missile')
    expect(missile?.targetId).toBe(target.id)
    expect(missile?.from).toEqual(state.cpu!.plan!.orders[0].route.at(-1))
    expect(result.playerAssets.find(a => a.id === target.id)!.health).toBeLessThan(100)
    expect(result.baseDamage).toBe(0)
  })

  it('buys a comeback formation once when only recon is affordable', () => {
    const state = createMatch(), cpu = structuredClone(state.cpu!)
    cpu.formations = cpu.formations.map(formation => ({...formation, strength:0, aircraft:0, status:'destroyed'}))
    cpu.logistics = 12
    cpu.reserves = 0
    const adapted = maintainCpu({ ...state, phase: 'adapt', cpu })
    expect(adapted.cpu!.formations.at(-1)).toMatchObject({ id:'red-reinforcement-recon-1', aircraft:4, strength:100, sortieOrdered:false })
    expect(adapted.cpu!.logistics).toBe(0)
    expect(maintainCpu(adapted)).toBe(adapted)
    const loaded = normalizeMatch(JSON.parse(JSON.stringify(adapted)))
    expect(loaded.cpu?.formations).toEqual(adapted.cpu!.formations)
    expect(beginNextRound(loaded).cpu!.plan!.orders.find(order => order.id === 'red-reinforcement-recon-1')).toMatchObject({ aircraft: 4, role: 'recon' })
    expect(aircraftAtStrength(50, 2)).toBe(1)
    expect(aircraftAtStrength(50, 4)).toBe(2)
  })

  it('migrates legacy campaigns once and rejects malformed CPU saves', () => {
    const saved = JSON.parse(JSON.stringify(createMatch(7301, 'hard')))
    expect(normalizeMatch(saved).cpu!.difficulty).toBe('hard')
    delete saved.cpu
    const migrated = normalizeMatch(saved)
    expect(migrated.cpu!.difficulty).toBe('medium')
    expect(normalizeMatch(JSON.parse(JSON.stringify(migrated))).cpu).toEqual(migrated.cpu)
    migrated.cpu!.formations[0].aircraft = 999
    expect(normalizeMatch(migrated).phase).toBe('deploy')
  })

  it('prepares the next plan once after settled recovery and maintenance', () => {
    const initial = createMatch(), settled = applyRound(initial, resolveRound(initial)), adapted = openAdaptPhase(settled)
    const next = beginNextRound(adapted)
    expect(next.round).toBe(2)
    expect(next.cpu!.plan!.round).toBe(2)
    expect(prepareCpuRound(next)).toBe(next)
    expect(normalizeMatch(JSON.parse(JSON.stringify(next))).cpu).toEqual(next.cpu)
  })

  it.each(['easy', 'medium', 'hard'] as const)('completes a %s recon-to-strike campaign using recovered evidence and saved orders', difficulty => {
    let state = createMatch(7301, difficulty)
    state = { ...state, playerAssets: state.playerAssets.filter(a => a.kind === 'base').map(a => ({ ...a, position: [0, 0] })),
      squadrons: state.squadrons.map(s => ({ ...s, sortieOrdered: false })) }
    let firstStrike:number|undefined
    for (let round = 1; round <= 6; round++) {
      state = normalizeMatch(JSON.parse(JSON.stringify(state)))
      const result = resolveRound(state)
      if (round === 1) {
        expect(result.cpuReport!.sites.some(site => site.kind === 'base')).toBe(true)
        expect(result.baseDamage).toBe(0)
        expect(result.baseExposureDelta).toBeGreaterThanOrEqual(40)
      }
      if(result.baseDamage>0){firstStrike??=round;expect(state.cpu!.sites.some(s=>s.kind==='base')).toBe(true)}
      state = openAdaptPhase(applyRound(state, result))
      if (state.phase === 'defeat') break
      state = beginNextRound(state)
      state.squadrons = state.squadrons.map(s => ({ ...s, sortieOrdered: false }))
    }
    expect(firstStrike).toBeLessThanOrEqual(4)
    expect(campaignOutcome(state)).toBe('home-base-destroyed')
    expect(state.round).toBeLessThanOrEqual(6)
    expect(state.cpu!.sites.some(site => site.id === 'p-base')).toBe(true)
  })
})

describe('CPU v1 save migration',()=>{
  it('preserves an existing committed v1 order and upgrades only at the next planning boundary',async()=>{
    const legacy=await import('../../../Evaluation/CpuPlannerV2/baseline/legacyPlanner.fixture')
    const initial=createMatch(),home=initial.enemyAssets.find(a=>a.kind==='base')!.position
    const state={...initial,squadrons:initial.squadrons.map(s=>({...s,sortieOrdered:false})),cpu:legacy.createCpuState(home,'hard',7301)}
    state.cpu.plan=legacy.planCpu(legacy.cpuPlanningView(state)!)
    const loaded=normalizeMatch(JSON.parse(JSON.stringify(state)))
    expect(loaded.cpu!.version).toBe(1)
    expect(loaded.cpu!.plan).toEqual(state.cpu.plan)
    const next=beginNextRound(openAdaptPhase(applyRound(loaded,resolveRound(loaded))))
    expect(next.cpu!.version).toBe(2)
    expect(next.cpu!.plan!.round).toBe(2)
  })
})
