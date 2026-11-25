import {describe,expect,it} from 'vitest'
import {createRoundSimulation,resolveRound,TICK_SECONDS} from './engine'
import {openingPositionCuesAt} from './engagementPresentation'
import {createScenario} from './scenarios'
import type {SimulationCommand} from './types'

describe('incremental round simulation',()=>{
  it('keeps opening position cues through the merge in live play and replay',()=>{
    const simulation=createRoundSimulation(createScenario('fighter-tail'))
    while(!simulation.complete&&!simulation.result.activeDogfights?.length)simulation.advance()
    const start=simulation.result.duration
    const cues=openingPositionCuesAt(simulation.result,start,()=>true)
    expect(cues.get('viper')).toBe('advantage')
    expect(cues.get('red-fighter')).toBe('disadvantage')
    expect(openingPositionCuesAt(simulation.result,start,id=>id==='viper').size).toBe(0)

    while(!simulation.complete&&simulation.result.activeDogfights?.[0]?.mergedAt===undefined)simulation.advance()
    const merged=simulation.result.duration
    expect(openingPositionCuesAt(simulation.result,merged,()=>true)).toEqual(cues)
    expect(openingPositionCuesAt(simulation.result,merged,(id,time)=>id==='viper'||time===start))
      .toEqual(new Map([['viper','advantage']]))
    expect(openingPositionCuesAt(simulation.result,merged,(id,time)=>id==='viper'||time>start).size).toBe(0)

    while(!simulation.complete)simulation.advance()
    const end=simulation.result.combatSequences.find(sequence=>sequence.kind==='dogfight')!.end
    expect(openingPositionCuesAt(simulation.result,start,()=>true)).toEqual(cues)
    expect(openingPositionCuesAt(simulation.result,merged,()=>true)).toEqual(cues)
    expect(openingPositionCuesAt(simulation.result,start-TICK_SECONDS,()=>true).size).toBe(0)
    expect(openingPositionCuesAt(simulation.result,end,()=>true).size).toBe(0)
  })

  it('publishes only current dogfight presentation while duels and 2v1 fights remain active',()=>{
    for(const scenario of ['fighter-duel','fighter-2v1'] as const){
      const simulation=createRoundSimulation(createScenario(scenario))
      const ready=(item:{mergedAt?:number;sides:{friendly:string[];hostile:string[]}})=>item.mergedAt!==undefined&&(scenario==='fighter-duel'||item.sides.friendly.length===2)
      while(!simulation.complete&&!simulation.result.activeDogfights?.some(ready))simulation.advance()
      const active=simulation.result.activeDogfights?.find(ready)
      expect(active).toBeDefined()
      expect(simulation.complete).toBe(false)
      expect(simulation.result.combatSequences.some(sequence=>sequence.id===active!.id)).toBe(false)
      expect(Object.keys(active!).sort()).toEqual(['id','location','mergedAt','openingPositions','participantIds','sides','start'])
      expect(active!.openingPositions?.map(position=>position.participantId)).toEqual(active!.participantIds)
      expect(active!.sides.friendly).toHaveLength(scenario==='fighter-duel'?1:2)
      expect(active!.sides.hostile).toHaveLength(1)

      const activeId=active!.id
      while(!simulation.complete&&simulation.result.activeDogfights?.some(item=>item.id===activeId))simulation.advance()
      expect(simulation.result.activeDogfights?.some(item=>item.id===activeId)).toBe(false)
      expect(simulation.result.combatSequences.some(sequence=>sequence.id===activeId&&sequence.kind==='dogfight')).toBe(true)
    }
  })

  it('publishes merged gun bursts live once with stable IDs and preserves resolved combat',()=>{
    const simulation=createRoundSimulation(createScenario('fighter-2v1'))
    while(!simulation.complete&&!(simulation.result.activeDogfights?.length&&simulation.result.weaponEffects.some(effect=>effect.kind==='gun')))simulation.advance()
    const liveGunEffects=simulation.result.weaponEffects.filter(effect=>effect.kind==='gun')
    expect(liveGunEffects.length).toBeGreaterThan(0)
    expect(liveGunEffects.every(effect=>effect.start===effect.end)).toBe(true)
    expect(simulation.result.activeDogfights?.length).toBeGreaterThan(0)
    expect(liveGunEffects.every(effect=>effect.id.startsWith('weapon-'))).toBe(true)
    const ids=liveGunEffects.map(effect=>effect.id)
    while(!simulation.complete)simulation.advance()
    const finalGunIds=simulation.result.weaponEffects.filter(effect=>effect.kind==='gun').map(effect=>effect.id)
    for(const id of ids)expect(finalGunIds.filter(candidate=>candidate===id)).toHaveLength(1)
    expect(new Set(simulation.result.weaponEffects.map(effect=>effect.id)).size).toBe(simulation.result.weaponEffects.length)
    expect(simulation.result.combatSequences).toEqual(resolveRound(createScenario('fighter-2v1')).combatSequences)
  })

  it('produces the same deterministic result as the synchronous compatibility resolver',()=>{
    const state=createScenario('fighter-duel')
    const simulation=createRoundSimulation(structuredClone(state))
    while(!simulation.complete)simulation.advance()
    expect(simulation.result).toEqual(resolveRound(structuredClone(state)))
  })

  it('starts pursuit gun bursts at the actual shot tick rather than backdating them',()=>{
    const simulation=createRoundSimulation(createScenario('fighter-recon'))
    while(!simulation.complete&&!simulation.result.weaponEffects.some(effect=>effect.kind==='gun'))simulation.advance()
    const first=simulation.result.weaponEffects.find(effect=>effect.kind==='gun')
    expect(first).toBeDefined()
    expect(first!.start).toBeCloseTo(simulation.result.duration,8)
    expect(first!.end).toBe(first!.start)
    while(!simulation.complete)simulation.advance()
    const shots=simulation.result.combatSequences.filter(sequence=>sequence.kind==='pursuit').flatMap(sequence=>sequence.exchanges.filter(exchange=>exchange.weapon==='gun'))
    const effects=simulation.result.weaponEffects.filter(effect=>effect.kind==='gun')
    expect(shots.length).toBeGreaterThan(0)
    expect(effects.map(effect=>effect.start)).toEqual(shots.map(shot=>shot.time))
  })

  it('exposes only completed fixed ticks instead of precomputing the visualization',()=>{
    const simulation=createRoundSimulation(createScenario('recon-recovery'))
    expect(simulation.complete).toBe(false)
    expect(simulation.nextTick()).toBe(1)
    expect(simulation.result.unitTracks.every(track=>track.frames.length===1)).toBe(true)

    simulation.advance()

    expect(simulation.nextTick()).toBe(2)
    expect(simulation.result.duration).toBe(TICK_SECONDS)
    expect(simulation.complete).toBe(false)
  })

  it('accepts an RTB command during execution and changes only subsequent recon behavior',()=>{
    const simulation=createRoundSimulation(createScenario('recon-recovery'))
    for(let tick=0;tick<20;tick+=1)simulation.advance()
    expect(simulation.result.behaviorIntervals.some(interval=>interval.unitId==='raven'&&interval.reason==='player-rtb')).toBe(false)

    const command:SimulationCommand={id:'rtb-live-raven',unitId:'raven',type:'rtb',issuedAtTick:simulation.nextTick()}
    simulation.advance([command])

    const rtb=simulation.result.behaviorIntervals.find(interval=>interval.unitId==='raven'&&interval.reason==='player-rtb')
    expect(rtb?.start).toBeCloseTo(command.issuedAtTick*TICK_SECONDS,8)
    expect(simulation.result.simulationCommands).toEqual([command])
    expect(simulation.result.events.some(event=>event.title==='RTB ORDERED')).toBe(true)
  })

  it('replays a timestamped command schedule deterministically',()=>{
    const state=createScenario('recon-recovery')
    const command:SimulationCommand={id:'rtb-replay-raven',unitId:'raven',type:'rtb',issuedAtTick:20}
    expect(resolveRound(structuredClone(state),[command])).toEqual(resolveRound(structuredClone(state),[command]))
  })

  it('returns staged recon to the home base on RTB when fuel permits',()=>{
    const original=createScenario('recon-recovery')
    const home=original.playerAssets.find(asset=>asset.kind==='base')!
    const fobPosition:[number,number]=[home.position[0]+4,home.position[1]]
    const state={...original,
      playerAssets:[...original.playerAssets.map(asset=>asset.kind==='base'?{...asset,basedFormationIds:(asset.basedFormationIds??[]).filter(id=>id!=='raven')}:asset),
        {id:'p-fob-1',kind:'fob' as const,name:'FOB ALPHA',position:fobPosition,intel:'confirmed' as const,confidence:100,health:100,maxHealth:100,hidden:false,struck:false,operational:true,capacity:1,basedFormationIds:['raven']}],
      squadrons:original.squadrons.map(squadron=>squadron.id==='raven'?{...squadron,route:[fobPosition,[fobPosition[0]+2,fobPosition[1]] as [number,number]],routeIngress:[fobPosition,[fobPosition[0]+2,fobPosition[1]] as [number,number]],plannedRecoveryFieldId:'p-fob-1'}:squadron),
    }
    const command:SimulationCommand={id:'rtb-home-raven',unitId:'raven',type:'rtb',issuedAtTick:1}
    const result=resolveRound(state,[command])
    expect(result.events.find(event=>event.title==='RTB ORDERED')?.detail).toContain('HOME BASE')
    expect(result.recoveryOutcomes.find(outcome=>outcome.formationId==='raven')?.actualFieldId).toBe('p-base')
  })
})
