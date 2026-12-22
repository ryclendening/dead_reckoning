import type { CpuDifficulty } from './cpu/types'
import { createMatch, enemyBaseFor } from './data'
import { prepareCpuRound } from './cpu/planner'
import { snapToHex } from './hex'
import type { Asset, CampaignMissionId, GeographyArchetype, MatchState, Point, Squadron, WorldBounds } from './types'
import type { CampaignWorldScenarioLayout } from './world'

export interface CampaignMissionDefinition {
  id: CampaignMissionId
  number: number
  title: string
  theater: string
  briefing: string
  objective: string
  scenarioSummary: string
  scenario: CampaignWorldScenarioLayout & { terrainArchetype: GeographyArchetype }
}

const DEFENSE_BOUNDS:WorldBounds={minX:-16,maxX:16,minZ:-18,maxZ:18}
const STANDARD_BOUNDS:WorldBounds={minX:-14,maxX:14,minZ:-18,maxZ:18}
const LONG_RANGE_BOUNDS:WorldBounds={minX:-40,maxX:40,minZ:-25,maxZ:25}

export const CAMPAIGN_MISSIONS:CampaignMissionDefinition[]=[
  {
    id:'ridge-defense',number:1,title:'Hold the Ridge',theater:'Karsk Highlands',
    briefing:'Enemy strike aircraft are closing on a narrow mountain approach. Keep the airfield and its radar defenses operational.',
    objective:'Defend the home airfield while the enemy probes the ridge.',
    scenarioSummary:'Defend the home airfield on a tight mountain map.',
    scenario:{bounds:DEFENSE_BOUNDS,separation:{min:13,max:16},terrainArchetype:'highlands'},
  },
  {
    id:'coastal-recon',number:2,title:'Find the Airfield',theater:'Veyra Coast',
    briefing:'Push reconnaissance through a defended coastal corridor and recover the enemy airfield coordinates for a later strike.',
    objective:'Recover confirmed intelligence on the enemy airfield.',
    scenarioSummary:'Recon through a defended coastal corridor.',
    scenario:{bounds:STANDARD_BOUNDS,separation:{min:20,max:23},terrainArchetype:'coast'},
  },
  {
    id:'forward-staging',number:3,title:'Forward Reach',theater:'Outer Isles',
    briefing:'The enemy airfield lies beyond a direct sortie from home. Stage from the forward strip to extend the reach of the force.',
    objective:'Operate from the forward strip and reach the distant enemy airfield.',
    scenarioSummary:'Stage the opening force at a distant forward strip.',
    scenario:{bounds:LONG_RANGE_BOUNDS,separation:{min:36,max:39},terrainArchetype:'islands'},
  },
]

export const campaignMission=(id:CampaignMissionId)=>CAMPAIGN_MISSIONS.find(mission=>mission.id===id)!

export function campaignMissionSeed(campaignSeed:number,id:CampaignMissionId):number {
  const mission=campaignMission(id)
  let value=(campaignSeed ^ (0x9e3779b9*mission.number))>>>0
  for(const char of id)value=Math.imul(value ^ char.charCodeAt(0),16777619)>>>0
  return value||mission.number
}

function forwardFieldPosition(home:Point,enemy:Point):Point {
  const dx=enemy[0]-home[0],dz=enemy[1]-home[1],distance=Math.hypot(dx,dz)||1
  return snapToHex([home[0]+dx/distance*18,home[1]+dz/distance*18])
}

function landForwardFieldClearance(state:MatchState,field:Point):MatchState {
  const terrain=state.world.terrain
  if(!terrain)return state
  const cells=terrain.cells.map(cell=>Math.hypot(cell.x-field[0],cell.z-field[1])<=5.1?{...cell,kind:'land' as const}:cell)
  return {...state,world:{...state.world,terrain:{...terrain,cells}}}
}

function fourFighterDefenseRoster(state:MatchState):Squadron[] {
  const callsigns=['VIPER 1','FALCON 2','HAWK 3','EAGLE 4']
  const home=state.playerAssets.find(asset=>asset.kind==='base')!.position
  return state.squadrons.filter(squadron=>['viper','falcon','raven','ghost'].includes(squadron.id)).map((squadron,index)=>{
    const angle=index*Math.PI/2-Math.PI/2
    const station=snapToHex([home[0]+Math.cos(angle)*5,home[1]+Math.sin(angle)*5])
    return {...squadron,callsign:callsigns[index],role:'fighter',mission:'defensive-cap',aircraftTypeId:'f16',
      route:[home,station,home],routeIngress:[home,station],sortieOrdered:false} as Squadron
  })
}

function copiedSite(source:Asset,id:string,name:string,origin:Point,offset:Point):Asset {
  return {...source,id,name,position:snapToHex([origin[0]+offset[0],origin[1]+offset[1]])}
}

/** Creates a reproducible, playable opening state for one authored operation. */
export function createCampaignMission(id:CampaignMissionId,campaignSeed:number,difficulty:CpuDifficulty='medium'):MatchState {
  const definition=campaignMission(id),seed=campaignMissionSeed(campaignSeed,id)
  let match=createMatch(seed,difficulty,true,undefined,definition.scenario)
  const activeFormations=id==='ridge-defense'?fourFighterDefenseRoster(match):match.squadrons.filter(squadron=>
    id==='coastal-recon'?['viper','falcon','raven','ghost'].includes(squadron.id):['viper','falcon','raven'].includes(squadron.id))
  const activeIds=activeFormations.map(squadron=>squadron.id)
  match={...match,squadrons:activeFormations,playerAssets:match.playerAssets.map(asset=>asset.kind==='base'?{...asset,basedFormationIds:activeIds}:asset),selectedId:id==='ridge-defense'?'viper':'raven',phase:'plan',setup:undefined,campaignMission:{id,seed}}
  if(id==='ridge-defense'){
    const base=match.playerAssets.find(asset=>asset.kind==='base')!
    const sam=match.playerAssets.find(asset=>asset.kind==='sam')!
    const aaa=match.playerAssets.find(asset=>asset.kind==='aaa')!
    match.playerAssets.push(
      copiedSite(sam,'p-sam-2','SAM BATTERY 2',base.position,[0,2.7]),
      copiedSite(sam,'p-sam-3','SAM BATTERY 3',base.position,[-4.1,1.4]),
      copiedSite(aaa,'p-aaa-2','AAA BATTERY 2',base.position,[4.1,1.5]),
    )
    match.playerAssets=match.playerAssets.map(asset=>asset.kind==='base'?{...asset,health:58,smoking:true}:asset)
    match.playerBaseHealth=58
    const enemyBase=enemyBaseFor(match.world)
    const fighter=match.cpu!.formations.find(formation=>formation.id==='red-fighter')!
    const reinforcements:Squadron[]=[1,2].map((index)=>({...fighter,
      id:`red-reinforcement-fighter-${index}`,callsign:index===1?'RAIDER 3':'RAIDER 4',
      route:[enemyBase],routeIngress:[enemyBase],sortieOrdered:false,
    }))
    match={...match,cpu:{...match.cpu!,formations:[...match.cpu!.formations,...reinforcements],plan:undefined}}
    match=prepareCpuRound(match)
  }
  if(id==='coastal-recon'){
    const enemyBase=enemyBaseFor(match.world)
    const sam=match.enemyAssets.find(asset=>asset.kind==='sam')!
    const aaa=match.enemyAssets.find(asset=>asset.kind==='aaa')!
    match.enemyAssets.push(
      copiedSite(sam,'e-sam-2','ENEMY SAM 2',enemyBase,[0,-3.8]),
      copiedSite(aaa,'e-aaa-2','ENEMY AAA 2',enemyBase,[-3.9,-1.2]),
    )
  }
  if(id==='forward-staging'){
    const home=match.playerAssets.find(asset=>asset.kind==='base')!.position
    const enemy=enemyBaseFor(match.world)
    const position=forwardFieldPosition(home,enemy)
    const basedIds=activeFormations.map(squadron=>squadron.id)
    match=landForwardFieldClearance(match,position)
    match={...match,
      playerAssets:match.playerAssets.map(asset=>asset.kind==='base'?{...asset,basedFormationIds:[]} : asset),
      squadrons:match.squadrons.map(squadron=>({...squadron,route:[position],routeIngress:[position]})),
    }
    match.playerAssets.push({id:'p-fob-1',kind:'fob',name:'FORWARD STRIP',position,intel:'confirmed',confidence:100,health:100,maxHealth:100,hidden:false,struck:false,operational:true,capacity:3,basedFormationIds:basedIds,upgrades:[]})
  }
  return match
}

