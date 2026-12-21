import {describe,expect,it} from 'vitest'
import {createMatch,enemyBaseFor} from './data'
import {createRoundSimulation,resolveRound} from './engine'
import {deriveRecoveryPlanningView} from './forwardBasing'
import {mapProtectOrder,mapProtectRadii} from './mapPlanning'
import {generateRouteTemplate,protectOrbit} from './routeTemplates'
import {createScenario} from './scenarios'
import type {Point} from './types'

describe('mission-based aircraft behavior',()=>{
  it('records why an ordered base strike fails to launch',()=>{
    const state=createMatch()
    const fighter=state.squadrons.find(squadron=>squadron.role==='fighter')!
    state.squadrons=state.squadrons.map(squadron=>squadron.id===fighter.id?{...squadron,mission:'base-strike',sortieOrdered:true}: {...squadron,sortieOrdered:false})

    const result=resolveRound(state)

    expect(result.events.filter(event=>event.title==='GROUND STRIKE FAILED')).toHaveLength(1)
    expect(result.events.find(event=>event.title==='GROUND STRIKE FAILED')?.detail).toContain('SELECT A CONFIRMED GROUND TARGET')
  })

  it('distributes a radar track without a receiver-distance gate',()=>{
    const state=createScenario('radar-intercept')
    const base=state.world.friendlyTerritory.center
    const enemyStart=enemyBaseFor(state.world)
    expect(Math.hypot(enemyStart[0]-base[0],enemyStart[1]-base[1])).toBeGreaterThan(11)
    state.playerAssets=state.playerAssets.map(asset=>asset.kind==='radar'?{...asset,position:enemyStart}:asset)

    const result=resolveRound(state)

    expect(result.contactIntervals.some(contact=>contact.observerId==='viper'&&contact.targetId==='red-fighter'&&contact.source==='radar')).toBe(true)
  })

  it('shares radar tracks with fighters but steers only inside mission responsibility',()=>{
    const inside=createScenario('radar-intercept')
    const base=inside.world.friendlyTerritory.center,enemyBase=enemyBaseFor(inside.world),contactArea:Point=[enemyBase[0]+(base[0]-enemyBase[0])*.56,enemyBase[1]+(base[1]-enemyBase[1])*.56]
    inside.playerAssets=inside.playerAssets.map(asset=>asset.kind==='radar'?{...asset,position:contactArea}:asset)
    const remoteArea:Point=[base[0]+10,base[1]]
    inside.squadrons=inside.squadrons.map(squadron=>squadron.id==='viper'
      ?{...squadron,mission:'defensive-cap',route:[base,contactArea,base],routeIngress:[base,contactArea]}
      :squadron.id==='falcon'
        ?{...squadron,aircraft:4,strength:100,mission:'defensive-cap',route:[base,contactArea,base],routeIngress:[base,remoteArea]}
        :squadron)
    const insideResult=resolveRound(inside)
    const radarPlan=insideResult.interceptPlans.find(plan=>plan.squadronId==='viper'&&plan.source==='radar')
    expect(radarPlan).toBeDefined()
    expect(insideResult.contactIntervals.some(contact=>contact.observerId==='viper'&&contact.targetId===radarPlan?.targetId&&contact.source==='radar')).toBe(true)
    expect(insideResult.contactIntervals.some(contact=>contact.observerId==='falcon'&&contact.targetId===radarPlan?.targetId&&contact.source==='radar')).toBe(true)
    expect(insideResult.interceptPlans.some(plan=>plan.squadronId==='falcon')).toBe(false)

    const outside=structuredClone(inside)
    outside.squadrons=outside.squadrons.map(squadron=>squadron.id==='viper'?{...squadron,mission:'defensive-cap',routeIngress:[base,[base[0]-10,base[1]]] as Point[]}:squadron)
    const outsideResult=resolveRound(outside)
    expect(outsideResult.contactIntervals.some(contact=>contact.observerId==='viper'&&contact.source==='radar')).toBe(true)
    expect(outsideResult.interceptPlans.some(plan=>plan.squadronId==='viper')).toBe(false)
  })

  it('does not voluntarily intercept a visual fighter outside responsibility',()=>{
    const state=createScenario('fighter-tail'),base=state.world.friendlyTerritory.center
    state.squadrons=state.squadrons.map(squadron=>squadron.id==='viper'?{...squadron,mission:'defensive-cap',routeIngress:[base,[base[0]-10,base[1]]] as Point[]}:squadron)
    const result=resolveRound(state)
    expect(result.contactIntervals.some(interval=>interval.observerId==='viper'&&interval.targetId==='red-fighter'&&interval.source==='visual')).toBe(true)
    expect(result.interceptPlans.some(plan=>plan.squadronId==='viper')).toBe(false)
  })

  it('intercepts a contact on the way to a plotted patrol station',()=>{
    const state=createScenario('reaction-interrupt')
    const base=state.playerAssets.find(asset=>asset.kind==='base')!.position
    const enemy=enemyBaseFor(state.world)
    const separation=Math.hypot(enemy[0]-base[0],enemy[1]-base[1])
    const along=(distance:number):Point=>[base[0]+(enemy[0]-base[0])*distance/separation,base[1]+(enemy[1]-base[1])*distance/separation]
    const patrol=generateRouteTemplate({template:'forward-patrol',ingress:[base,along(6),along(14)],maxDistance:40,bounds:state.world.bounds})
    state.squadrons=state.squadrons.map(squadron=>squadron.id==='viper'
      ?{...squadron,mission:'forward-patrol',route:patrol.route,routeIngress:patrol.ingress,sortieOrdered:true}
      :{...squadron,sortieOrdered:false})

    const result=resolveRound(state)
    const firstIntercept=result.interceptPlans.find(plan=>plan.squadronId==='viper')
    expect(firstIntercept?.targetId).toBe('red-recon')
    expect(firstIntercept?.start).toBeLessThan(1.5)
  })

  it('leaves the radar corridor to intercept a visually detected crossing fighter',()=>{
    const state=createMatch(7301,'medium',false)
    const home:Point=[0,0],enemyHome:Point=[3,4]
    const route:Point[]=[home,[8,0]]
    const enemyRoute:Point[]=[enemyHome,[3,-8],enemyHome]
    state.playerAssets=state.playerAssets.filter(asset=>asset.kind==='base').map(asset=>({...asset,position:home}))
    state.enemyAssets=state.enemyAssets.filter(asset=>asset.kind==='base').map(asset=>({...asset,position:enemyHome}))
    state.squadrons=state.squadrons.map(fighter=>fighter.id==='viper'
      ?{...fighter,mission:'forward-patrol',route,routeIngress:route,sortieOrdered:true}
      :{...fighter,sortieOrdered:false})
    const cpu=state.cpu!
    state.cpu={...cpu,plan:{round:state.round,objective:'patrol',reason:'Crossing contact',candidates:[],orders:cpu.formations.map(fighter=>fighter.id==='red-fighter'
      ?{...fighter,mission:'transit',route:enemyRoute,routeIngress:enemyRoute,sortieOrdered:true}
      :{...fighter,sortieOrdered:false})}}

    const result=resolveRound(state)
    const intercept=result.interceptPlans.find(plan=>plan.squadronId==='viper')
    expect(intercept).toMatchObject({targetId:'red-fighter',source:'visual'})
    const acquired=result.unitTracks.find(track=>track.unitId==='red-fighter')!.frames.find(frame=>frame.time===intercept!.start)
    expect(acquired!.position[1]).toBeGreaterThan(2.5)
    expect(result.combatSequences.some(sequence=>sequence.kind==='dogfight'&&sequence.participantIds.includes('viper'))).toBe(true)
  })

  it.each([false,true])('closes on a same-speed fighter flying away (recovering: %s)',enemyRecovering=>{
    const state=createMatch(7301,'medium',false)
    const home:Point=[-8,0],enemyLaunch:Point=[-4.9,0]
    const enemyHome:Point=enemyRecovering?[10,0]:enemyLaunch
    const route:Point[]=[home,[10,0]]
    const enemyRoute:Point[]=enemyRecovering?[enemyLaunch,[-4.5,0]]:[enemyLaunch,[10,0],enemyHome]
    const enemyBase=state.enemyAssets.find(asset=>asset.kind==='base')!
    state.playerAssets=state.playerAssets.filter(asset=>asset.kind==='base').map(asset=>({...asset,position:home}))
    state.enemyAssets=[{...enemyBase,position:enemyHome,basedFormationIds:[]}]
    if(enemyRecovering)state.enemyAssets.push({...enemyBase,id:'e-fob',kind:'fob',position:enemyLaunch,basedFormationIds:['red-fighter']})
    state.squadrons=state.squadrons.map(fighter=>fighter.id==='viper'
      ?{...fighter,mission:'forward-patrol',route,routeIngress:route,sortieOrdered:true}
      :{...fighter,sortieOrdered:false})
    const cpu=state.cpu!
    state.cpu={...cpu,plan:{round:state.round,objective:'patrol',reason:'Same-course contact',candidates:[],orders:cpu.formations.map(fighter=>fighter.id==='red-fighter'
      ?{...fighter,mission:enemyRecovering?'defensive-cap':'transit',protectRadius:enemyRecovering ? .75 : undefined,route:enemyRoute,routeIngress:enemyRoute,sortieOrdered:true,plannedRecoveryFieldId:enemyBase.id}
      :{...fighter,sortieOrdered:false})}}

    const result=resolveRound(state)
    expect(result.interceptPlans.find(plan=>plan.squadronId==='viper')).toMatchObject({targetId:'red-fighter',source:'visual'})
    const friendlyTrack=result.unitTracks.find(track=>track.unitId==='viper')!
    expect(friendlyTrack.frames.at(-1)!.traveledDistance).toBeLessThanOrEqual(40.001)
    const shots=result.combatSequences.filter(sequence=>sequence.participantIds.includes('viper'))
    if(enemyRecovering){
      expect(shots.map(sequence=>sequence.kind)).toEqual(['flyby','flyby'])
      const enemyTrack=result.unitTracks.find(track=>track.unitId==='red-fighter')!
      expect(enemyTrack.frames.at(-1)).toMatchObject({mode:'recovered',position:enemyHome})
      expect(result.interceptPlans.filter(plan=>plan.squadronId==='viper')).toHaveLength(1)
      expect(result.behaviorIntervals).toContainEqual(expect.objectContaining({unitId:'viper',reason:'gun-pass-complete'}))
    }else{
      const dogfight=shots.find(sequence=>sequence.kind==='dogfight')
      expect(dogfight).toBeDefined()
      expect(dogfight!.start).toBeLessThan(4)
      expect(dogfight!.exchanges[0].weapon).toBe('air-to-air-missile')
    }
  })

  it('merges with a receding fighter even when the chase starts off its rear quarter',()=>{
    const state=createMatch(7301,'medium',false)
    const home:Point=[-6,0], enemyLaunch:Point=[-4,3.4], enemyHome:Point=[6,3.4]
    const ownRoute:Point[]=[home,[10,0]]
    const enemyRoute:Point[]=[enemyLaunch,[1,3.4]]
    const enemyBase=state.enemyAssets.find(asset=>asset.kind==='base')!
    state.playerAssets=state.playerAssets.filter(asset=>asset.kind==='base').map(asset=>({...asset,position:home}))
    state.enemyAssets=[
      {...enemyBase,position:enemyHome,basedFormationIds:[]},
      {...enemyBase,id:'e-fob',kind:'fob',position:enemyLaunch,basedFormationIds:['red-fighter']},
    ]
    state.squadrons=state.squadrons.map(fighter=>fighter.id==='viper'
      ?{...fighter,mission:'forward-patrol',route:ownRoute,routeIngress:ownRoute,sortieOrdered:true}
      :{...fighter,sortieOrdered:false})
    const cpu=state.cpu!
    cpu.plan={round:state.round,objective:'patrol',reason:'Fighter receding off the rear quarter',candidates:[],
      orders:cpu.formations.map(fighter=>fighter.id==='red-fighter'
        ?{...fighter,mission:'defensive-cap',protectRadius:.75,route:enemyRoute,routeIngress:enemyRoute,sortieOrdered:true,plannedRecoveryFieldId:enemyBase.id}
        :{...fighter,sortieOrdered:false})}

    const simulation=createRoundSimulation(state)
    while(!simulation.complete&&!simulation.result.activeDogfights?.length)simulation.advance()
    const engagement=simulation.result.activeDogfights?.[0]
    expect(engagement).toMatchObject({participantIds:['viper','red-fighter']})
    expect(engagement!.start).toBeLessThan(2.75)

    while(!simulation.complete)simulation.advance()
    const dogfight=simulation.result.combatSequences.find(sequence=>sequence.kind==='dogfight')
    const opening = dogfight?.exchanges[0]
    expect(opening).toMatchObject({phase:'opening-fire',attackerId:'viper',defenderId:'red-fighter'})
    const response = dogfight?.exchanges.find(exchange=>exchange.phase==='merged')
    expect(response).toMatchObject({attackerId:'red-fighter',defenderId:'viper'})
    const defenderTrack = simulation.result.unitTracks.find(track=>track.unitId==='red-fighter')!
    const responseFrame = defenderTrack.frames.find(frame=>frame.time>=opening!.time&&frame.mode==='dogfighting')!
    const pursuerPosition = simulation.result.unitTracks.find(track=>track.unitId==='viper')!.frames
      .find(frame=>frame.time===responseFrame.time)!.position
    const [x,z] = responseFrame.position
    const separation = Math.hypot(pursuerPosition[0]-x,pursuerPosition[1]-z)
    expect(responseFrame.facing[0]-x).toBeCloseTo((pursuerPosition[0]-x)/separation)
    expect(responseFrame.facing[1]-z).toBeCloseTo((pursuerPosition[1]-z)/separation)
    for(const id of engagement!.participantIds){
      const frames=simulation.result.unitTracks.find(track=>track.unitId===id)!.frames.filter(frame=>frame.mode==='dogfighting')
      expect(frames.length).toBeGreaterThan(1)
      expect(frames.every(frame=>frame.position[0]===frames[0].position[0]&&frame.position[1]===frames[0].position[1])).toBe(true)
    }
  })

  it.each(['forward-patrol','defensive-cap'] as const)('repeats a %s circuit and saves fuel for the plotted return',mission=>{
    const state=createScenario('fob-recovery')
    const home=state.playerAssets.find(asset=>asset.kind==='base')!
    const ingress:Point[]=[home.position,[home.position[0]+4,home.position[1]]]
    const route=mission==='defensive-cap'?protectOrbit(ingress,1):generateRouteTemplate({
      template:mission,ingress,maxDistance:40,bounds:state.world.bounds,
    }).route
    const returnVia:Point=[home.position[0]+2,home.position[1]+3]
    state.squadrons=state.squadrons.map(fighter=>fighter.id==='viper'
      ?{...fighter,mission,route,routeIngress:ingress,protectRadius:mission==='defensive-cap'?1:undefined,
        plannedRecoveryFieldId:home.id,recoveryWaypoints:[returnVia]}
      :fighter)

    const result=resolveRound(state)
    const frames=result.unitTracks.find(track=>track.unitId==='viper')!.frames
    const orbitalPoint=route[ingress.length+16]
    expect(frames.filter(frame=>frame.mode==='following-route'&&frame.position.every((n,index)=>n===orbitalPoint[index])).length).toBeGreaterThan(1)
    expect(result.behaviorIntervals).toContainEqual(expect.objectContaining({unitId:'viper',mode:'recovering',reason:'fuel-reserve'}))
    expect(frames.some(frame=>frame.mode==='recovering'&&frame.position.every((n,index)=>n===returnVia[index]))).toBe(true)
    expect(frames.at(-1)).toMatchObject({mode:'recovered',position:home.position})
    expect(frames.at(-1)!.traveledDistance).toBeGreaterThan(39)
    expect(frames.at(-1)!.traveledDistance).toBeLessThanOrEqual(40.001)
  })

  it.each(['forward-patrol','defensive-cap'] as const)('flies a complete %s circuit and plotted return at the planning edge',mission=>{
    const state=createScenario('fob-recovery')
    const bounds=state.world.presentationBounds
    const home:Point=[bounds.maxX-8,0]
    const station:Point=[bounds.maxX-1,0]
    const returnVia:Point=[bounds.maxX,2]
    state.playerAssets=state.playerAssets.map(asset=>asset.id==='p-base'?{...asset,position:home}:asset)
    const fighter=state.squadrons.find(squadron=>squadron.id==='viper')!
    const ingress=[home,station]
    const order={...fighter,mission,routeIngress:ingress,route:ingress,plannedRecoveryFieldId:'p-base',recoveryWaypoints:[returnVia]}
    if(mission==='defensive-cap')expect(mapProtectRadii(state,order,station)).toContain(1)
    const planned=mission==='defensive-cap'?mapProtectOrder(state,order,station,1)!
      :{...order,route:generateRouteTemplate({template:mission,ingress,maxDistance:40,bounds}).route}
    const {route}=planned
    state.squadrons=state.squadrons.map(squadron=>squadron.id===order.id?{...planned,sortieOrdered:true}:squadron)
    expect(deriveRecoveryPlanningView(state,order.id,route,40)?.valid).toBe(true)

    const result=resolveRound(state)
    const frames=result.unitTracks.find(track=>track.unitId===order.id)!.frames
    const circuit=route.slice(ingress.length)
    expect(circuit.length).toBeGreaterThan(0)
    expect(circuit.every(([x,z])=>frames.some(frame=>
      frame.mode==='following-route'&&frame.position[0]===x&&frame.position[1]===z,
    ))).toBe(true)
    expect(frames).toContainEqual(expect.objectContaining({mode:'recovering',position:returnVia}))
    expect(frames.at(-1)).toMatchObject({mode:'recovered',position:home})
  })

  it('breaks a CAP chase when the target leaves the defended area',()=>{
    const state=createScenario('fighter-recon')
    const base=state.world.friendlyTerritory.center,enemy=enemyBaseFor(state.world)
    const center:Point=[enemy[0]+(base[0]-enemy[0])*.3,enemy[1]+(base[1]-enemy[1])*.3]
    state.playerAssets=state.playerAssets.map(asset=>asset.kind==='radar'?{...asset,position:center}:asset)
    state.squadrons=state.squadrons.map(squadron=>squadron.id==='viper'
      ?{...squadron,mission:'defensive-cap',route:[base,center,base],routeIngress:[base,center]}
      :squadron)

    const result=resolveRound(state)

    expect(result.interceptPlans.some(plan=>plan.squadronId==='viper'&&plan.targetId==='red-recon')).toBe(true)
    expect(result.events.some(event=>event.title==='PROTECT BREAKS PURSUIT')).toBe(true)
    expect(result.behaviorIntervals.some(interval=>interval.unitId==='viper'&&interval.mode==='following-route'&&interval.reason==='mission-pursuit-limit')).toBe(true)
    expect(result.combatSequences.some(sequence=>sequence.kind==='dogfight'&&sequence.participantIds.includes('viper'))).toBe(false)
  })

  it('tracks an escorted formation and ends protection when that flight recovers',()=>{
    const state=createScenario('recon-recovery')
    const base=state.world.friendlyTerritory.center
    state.squadrons=state.squadrons.map(squadron=>squadron.id==='viper'
      ?{...squadron,aircraft:4,strength:100,mission:'defensive-cap',route:[base,[base[0]+1,base[1]]],routeIngress:[base,[base[0]+1,base[1]]],protectedTargetId:'raven',sortieOrdered:true}
      :squadron.id==='raven'?{...squadron,sortieOrdered:true}: {...squadron,sortieOrdered:false})

    const result=resolveRound(state)

    expect(result.events.filter(event=>event.title==='PROTECT ORDER ENDS'&&event.detail.includes('RAVEN 3'))).toHaveLength(1)
    const fighter=result.unitTracks.find(track=>track.unitId==='viper')!
    const recon=result.unitTracks.find(track=>track.unitId==='raven')!
    expect(fighter.frames.some((frame,index)=>index>0&&frame.position[0]!==fighter.frames[index-1].position[0]&&Math.hypot(frame.position[0]-recon.frames[index].position[0],frame.position[1]-recon.frames[index].position[1])<4.5)).toBe(true)
    expect(result.behaviorIntervals.some(interval=>interval.unitId==='viper'&&interval.reason==='protected-flight-ended')).toBe(true)
  })

  it('does not divert a transit fighter for an actionable radar contact',()=>{
    const state=createScenario('radar-intercept')
    const base=state.world.friendlyTerritory.center,enemyBase=enemyBaseFor(state.world)
    const contactArea:Point=[enemyBase[0]+(base[0]-enemyBase[0])*.56,enemyBase[1]+(base[1]-enemyBase[1])*.56]
    state.playerAssets=state.playerAssets.map(asset=>asset.kind==='radar'?{...asset,position:contactArea}:asset)
    state.squadrons=state.squadrons.map(squadron=>squadron.id==='viper'?{...squadron,mission:'transit',route:[base,contactArea,base],routeIngress:[base,contactArea]}:squadron)
    const result=resolveRound(state)
    expect(result.contactIntervals.some(contact=>contact.observerId==='viper'&&contact.source==='radar')).toBe(true)
    expect(result.interceptPlans.some(plan=>plan.squadronId==='viper')).toBe(false)
  })

  it('still resolves direct fighter contact during Transit',()=>{
    const state=createScenario('fighter-duel')
    state.squadrons=state.squadrons.map(squadron=>squadron.id==='viper'?{...squadron,mission:'transit'}:squadron)
    const result=resolveRound(state)
    expect(result.interceptPlans.some(plan=>plan.squadronId==='viper')).toBe(false)
    expect(result.combatSequences.some(sequence=>sequence.kind==='dogfight'&&sequence.participantIds.includes('viper'))).toBe(true)
  })

  it('flags direct fighter contact while recon continues without an RTB order',()=>{
    const state=createScenario('neutral-los')
    state.squadrons=state.squadrons.map(squadron=>squadron.id==='viper'?{...squadron,role:'recon' as const,mission:'search-area' as const}:squadron)
    const result=resolveRound(state)
    expect(result.threatAlerts?.some(alert=>alert.unitId==='viper'&&alert.kind==='fighter-contact')).toBe(true)
    expect(result.behaviorIntervals.some(interval=>interval.unitId==='viper'&&interval.reason==='direct-fighter-contact')).toBe(false)
  })

  it('keeps RAVEN on the same executed route through first fighter contact',()=>{
    const threatened=createScenario('recon-pursuit')
    const peaceful={...structuredClone(threatened),debugScenario:'recon-recovery' as const}
    const withContact=resolveRound(threatened),withoutFighter=resolveRound(peaceful)
    const firstContact=withContact.threatAlerts!.find(alert=>alert.unitId==='raven'&&alert.kind==='fighter-contact')!
    expect(firstContact).toBeDefined()
    const threatenedTrack=withContact.unitTracks.find(track=>track.unitId==='raven')!
    const peacefulTrack=withoutFighter.unitTracks.find(track=>track.unitId==='raven')!
    const duringContact=threatenedTrack.frames.filter(frame=>frame.time>=firstContact.time&&frame.time<firstContact.time+.8)
    expect(duringContact.length).toBeGreaterThan(1)
    for(const frame of duringContact){
      expect(frame.mode).toBe('following-route')
      expect(frame.position).toEqual(peacefulTrack.frames.find(candidate=>candidate.time===frame.time)!.position)
    }
    expect(withContact.behaviorIntervals.some(interval=>interval.unitId==='raven'&&interval.mode==='recovering'&&interval.start===firstContact.time)).toBe(false)
  })

  it('is byte-deterministic with mission responsibility state',()=>{
    const state=createScenario('fighter-duel')
    expect(JSON.stringify(resolveRound(state))).toBe(JSON.stringify(resolveRound(structuredClone(state))))
  })
})
