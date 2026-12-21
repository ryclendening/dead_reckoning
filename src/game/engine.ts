import { moveAaa } from './aaaRelocation'
import { samStatusAt } from './airDefense'
import { enemyBaseFor } from './data'
import {calculateFighterSidePower,createFighterEngagementRecord,evaluateFighterNumericalAdvantage,evaluateFighterPositionalAdvantage,FIGHTER_CAP_DEFENSE_DELTA,FIGHTER_OPENING_MISSILE_DAMAGE,FIGHTER_OPENING_MISSILE_HIT_PROBABILITY,FIGHTER_PATROL_ATTACK_DELTA,FIGHTER_PATROL_EXPOSURE_DELTA,FIGHTER_POSITIONAL_HIT_MODIFIERS,FIGHTER_SUSTAINED_GUN_HIT_PROBABILITY,resolveFighterHitProbability,selectFighterOpeningAttacker} from './combat'
import type { ActiveDogfightPresentation, Asset, BehaviorInterval, CombatEvent, CombatExchange, CombatProbabilityRecord, CombatSequence, ContactInterval, ContactObservation, DebugScenario, DefenseCue, EnemyFlight, FighterPositionalAssessment, FlightMode, FormationAttrition, FormationRecoveryOutcome, IntelLevel, IntelReport, InterceptPlan, MatchState, Point, ReinforcementCall, ReinforcementType, Role, RoundResult, SimulationCommand, Squadron, TerrainMap, ThreatAlert, UnitFrame, WeaponEffect, WeaponKind } from './types'
import { flightMovementBounds, intersectMovementWithWorld, mergeBoundarySegments, MAPPED_AREA_RADIUS } from './world'
import { deriveLogisticsIncome, settleLogisticsIncome } from './economy'
import { applyRecoveryOutcomesToBasing, formationField, isOperationalAirfield, nearestReachableAlternate, normalizeFormationBasing, recoveryPath, setAirfieldOperational, transitDestination } from './forwardBasing'
import { fighterIsResponsibleFor, mayContinueMissionPursuit, nearestResponsibleContact, preferredObjectiveThreat } from './missionResponsibility'
import { decideReaction } from './reactionLifecycle'
import { BASE_STRIKE_RANGE, ENEMY_TARGETING_THRESHOLD, groundStrikeTargets, isCampaign } from './campaign'
import { patrolLoopStart, validateGroundStrikeOrder, validateStrikeGeometry, validateBomberOrder, validateBomberOrderForPlayer } from './routeTemplates'
import { GROUND_ATTACK_IMPACT_SECONDS, groundAttackDamage, groundAttackStrength } from './strikeRules'
import { facingAfterMove, headingAngle } from './heading'
import { aircraftAtStrength, EXECUTION_SECONDS, MAX_FLIGHT_DISTANCE, flightRangeFor, flightSpeedFor, missionDistance, routeDistance } from './flightRules'
import { aircraftSensorRange, aircraftType } from './aircraftTypes'
import { routeFuelCost, segmentFuelCost, terrainKnownWithin } from './terrain'
import { friendlyTerritoryForAssets } from './territory'
import { groundObservationRange, siteObservationRange } from './siteObservation'
import { foundNewDefenseUpgrade, isDefenseSite, sameSitePosition, surveyDefense } from './defenseIntel'
import type { DefenseSurvey } from './types'
import { defenseProfile, effectiveDefenseProfile, inCoverageCircle, radarRange, RADAR_BASE_RANGE, SAM_FLIGHT_SECONDS, AAA_FLIGHT_SECONDS, AAA_BURST_INTERVAL, SAM_DEPLOYMENT_LIMIT } from './equipmentRules'
import { cpuFlights, cpuReportAt, prepareCpuRound } from './cpu/planner'
import { settleCpuRound } from './cpu/settlement'
import type { CpuSiteReport, CpuTraffic } from './cpu/types'
export { EXECUTION_SECONDS, FLIGHT_SPEED, MAX_FLIGHT_DISTANCE, missionDistance, routeDistance } from './flightRules'
export { FIXED_ASSET_OBSERVATION_RANGE } from './siteObservation'

export const SENSOR_RANGE: Record<Squadron['role'], number>={fighter:aircraftType(undefined,'fighter').sensorRange,recon:aircraftType(undefined,'recon').sensorRange,bomber:aircraftType(undefined,'bomber').sensorRange}
export const RADAR_RANGE=RADAR_BASE_RANGE
const MAX_EXECUTION_SECONDS=90
const FIGHTER_MERGE_RANGE=1.2
const FIGHTER_INTERCEPT_DASH=1.5
const DOGFIGHT_OPENING_GUN_DELAY = .35
const DOGFIGHT_GUN_COOLDOWN = .7
export const REINFORCEMENT_OPTIONS:Record<ReinforcementType,{label:string;scoreCost:number;commandCost:number;reserveCost:number;summary:string}>={
  'alert-cap':{label:'ALERT FIGHTERS',scoreCost:3,commandCost:1,reserveCost:1,summary:'Vector a reserve pair to the current fighter contact.'},
  'replacement-flight':{label:'REPLACEMENT FLIGHT',scoreCost:4,commandCost:1,reserveCost:1,summary:'Restore one observed combat loss for the next round.'},
}
const clamp=(v:number,min=0,max=1)=>Math.max(min,Math.min(max,v))
const distance=(a:Point,b:Point)=>Math.hypot(a[0]-b[0],a[1]-b[1])
const rand=(seed:number)=>{const x=Math.sin(seed)*10000;return x-Math.floor(x)}
const levelFor=(confidence:number):IntelLevel=>confidence>=90?'confirmed':confidence>=65?'probable':confidence>=25?'suspected':'unknown'
const strengthOf=(unit:{strength?:number;aircraft:number;maxAircraft?:number;initialAircraft?:number})=>unit.strength??unit.aircraft/Math.max(1,unit.maxAircraft??unit.initialAircraft??unit.aircraft)*100
const aircraftFor=aircraftAtStrength
export function deriveFormationAttrition(starting:Array<Pick<Squadron,'id'|'callsign'|'role'|'aircraft'>>,ending:Array<Pick<Squadron,'id'|'callsign'|'role'|'aircraft'|'strength'|'status'>>,confirmedIds?:Set<string>):FormationAttrition[]{
  return starting.map(start=>{const end=ending.find(candidate=>candidate.id===start.id)??start;const endAircraft=Math.max(0,end.aircraft);const destroyed=start.aircraft>0&&endAircraft===0
    return {id:start.id,callsign:start.callsign,role:start.role,startAircraft:start.aircraft,endAircraft,aircraftLost:Math.max(0,start.aircraft-endAircraft),endStrength:Math.max(0,Math.round(strengthOf(end))),finalStatus:start.aircraft===0?'not-deployed':endAircraft===0?'destroyed':endAircraft<start.aircraft||strengthOf(end)<100?'damaged':'returned',destroyed,confirmed:confirmedIds?.has(start.id)??true}
  })
}
/** Both sides confirm attrition through their resolved successful fire. */
function confirmedDamageTargets(formations:Array<{id:string}>,sequences:CombatSequence[]):Set<string> {
  const ids=new Set(formations.map(f=>f.id))
  return new Set(sequences.flatMap(sequence=>sequence.exchanges.filter(exchange=>exchange.hit&&exchange.damage>0&&ids.has(exchange.defenderId)).map(exchange=>exchange.defenderId)))
}
const sortieCondition=(s:Pick<Squadron,'role'|'readiness'|'ammo'>,inactive:boolean)=>({readiness:inactive?s.readiness:Math.max(25,s.readiness-(s.role==='fighter'?12:7)),ammo:inactive?s.ammo:Math.max(0,s.ammo-(s.role==='fighter'?28:8))})
export const effectiveSensorRange=(sq:Pick<Squadron,'role'|'aircraftTypeId'|'upgrades'> & {strength?:number;aircraft:number;maxAircraft:number})=>aircraftSensorRange(sq)*(.68+.32*clamp(strengthOf(sq)/100))
const ensureRecovery=(route:Point[],base:Point)=>route.length>1&&distance(route.at(-1)!,base)<.35?route:[...route,base]
const sampleRoute=(route:Point[],step=1.15)=>{
  const samples:Point[]=[]
  for(let i=1;i<route.length;i++){
    const from=route[i-1],to=route[i],length=distance(from,to),count=Math.max(1,Math.ceil(length/step))
    for(let j=0;j<=count;j++)samples.push([from[0]+(to[0]-from[0])*j/count,from[1]+(to[1]-from[1])*j/count])
  }
  return samples
}
const mergeMappedAreas=(existing:Point[],next:Point[])=>{
  const seen=new Set<string>();const merged:Point[]=[]
  for(const point of [...existing,...next]){const key=`${Math.round(point[0]*2)}:${Math.round(point[1]*2)}`;if(!seen.has(key)){seen.add(key);merged.push(point)}}
  return merged
}
export function capRouteForFuel(route:Point[],base:Point,maxDistance:number){
  if(route.length<2)return route
  const capped:Point[]=[route[0]];let traveled=0
  for(const point of route.slice(1)){
    const from=capped.at(-1)!;const segment=distance(from,point)
    if(traveled+segment+distance(point,base)<=maxDistance+.001){capped.push(point);traveled+=segment;continue}
    let low=0,high=1
    for(let i=0;i<24;i++){const t=(low+high)/2;const candidate:[number,number]=[from[0]+(point[0]-from[0])*t,from[1]+(point[1]-from[1])*t];if(traveled+segment*t+distance(candidate,base)<=maxDistance)low=t;else high=t}
    if(low>.01)capped.push([from[0]+(point[0]-from[0])*low,from[1]+(point[1]-from[1])*low])
    break
  }
  return capped
}

function routePoint(route:Point[],progress:number):Point{
  if(route.length<2)return route[0]??[0,0]
  const lengths=route.slice(1).map((point,index)=>distance(route[index],point));const total=lengths.reduce((sum,n)=>sum+n,0)
  let remaining=clamp(progress)*total
  for(let i=0;i<lengths.length;i++){if(remaining<=lengths[i]){const f=lengths[i]===0?0:remaining/lengths[i];return [route[i][0]+(route[i+1][0]-route[i][0])*f,route[i][1]+(route[i+1][1]-route[i][1])*f]}remaining-=lengths[i]}
  return route.at(-1)!
}
function closestRouteProgress(route:Point[],point:Point){let best={distance:Infinity,progress:0,point:route[0]??[0,0] as Point};for(let i=0;i<=80;i++){const progress=i/80;const sample=routePoint(route,progress);const d=distance(sample,point);if(d<best.distance)best={distance:d,progress,point:sample}}return best}
function closestPointOnSegment(from:Point,to:Point,target:Point):Point{const dx=to[0]-from[0],dz=to[1]-from[1],lengthSquared=dx*dx+dz*dz;const progress=lengthSquared<1e-9?0:Math.max(0,Math.min(1,((target[0]-from[0])*dx+(target[1]-from[1])*dz)/lengthSquared));return [from[0]+dx*progress,from[1]+dz*progress]}
function closestSegmentDistance(from:Point,to:Point,target:Point){return distance(closestPointOnSegment(from,to,target),target)}
function closestMovingPass(a0:Point,a1:Point,b0:Point,b1:Point){let closest={distance:Infinity,a:a1,b:b1};for(let sample=0;sample<=8;sample++){const progress=sample/8,a:Point=[a0[0]+(a1[0]-a0[0])*progress,a0[1]+(a1[1]-a0[1])*progress],b:Point=[b0[0]+(b1[0]-b0[0])*progress,b0[1]+(b1[1]-b0[1])*progress],separation=distance(a,b);if(separation<closest.distance)closest={distance:separation,a,b}}return closest}
function playerBase(state:MatchState):Point{return state.playerAssets.find(a=>a.kind==='base')?.position??[-7.8,11.2]}
function enemyFlights(state:MatchState):EnemyFlight[]{if(isCampaign(state)&&state.cpu)return cpuFlights(state);const fighterRecon=state.debugScenario==='fighter-recon',fobScenario=state.debugScenario?.startsWith('fob-')??false,reconFixture=state.debugScenario?.startsWith('recon-')??false,isolatedTwoVsOne=state.debugScenario==='fighter-2v1',enemyBase=enemyBaseFor(state.world),friendlyBase=playerBase(state);const pressure=isCampaign(state)&&state.baseExposure>=ENEMY_TARGETING_THRESHOLD;const toward=(factor:number):Point=>[enemyBase[0]+(friendlyBase[0]-enemyBase[0])*factor,enemyBase[1]+(friendlyBase[1]-enemyBase[1])*factor];const fighterTurn=toward(.56),reconTurn=toward(.7);const vector:Point=[enemyBase[0]-friendlyBase[0],enemyBase[1]-friendlyBase[1]],length=Math.max(.001,Math.hypot(vector[0],vector[1])),forward:Point=[vector[0]/length,vector[1]/length],side:Point=[-forward[1],forward[0]];const offset=(ahead:number,lateral=0):Point=>[friendlyBase[0]+forward[0]*ahead+side[0]*lateral,friendlyBase[1]+forward[1]*ahead+side[1]*lateral]
  if(state.debugScenario==='reaction-interrupt')return [
    {id:'red-fighter',callsign:'BOGEY 1',role:'fighter',aircraft:4,initialAircraft:4,strength:100,morale:74,status:'enroute',target:'decoy',route:[offset(5),friendlyBase],detectionWindows:[]},
    {id:'red-recon',callsign:'SPECTER',role:'recon',aircraft:2,initialAircraft:2,strength:100,morale:70,status:'enroute',target:'base',route:[offset(1),offset(16)],detectionWindows:[]},
  ]
  if(state.debugScenario==='parallel-engagements')return [-4,4].map((lateral,index)=>({id:index===0?'red-fighter':'red-fighter-2',callsign:`BOGEY ${index+1}`,role:'fighter' as const,aircraft:4,initialAircraft:4,strength:100,morale:74,status:'enroute' as const,target:'decoy',route:[offset(.9,lateral),friendlyBase],detectionWindows:[]}))
  if(state.debugScenario==='recon-pursuit')return [
    {id:'red-fighter',callsign:'BOGEY 1',role:'fighter',aircraft:4,initialAircraft:4,strength:100,morale:74,status:'enroute',target:'decoy',route:[offset(.9),offset(15)],detectionWindows:[]},
    {id:'red-recon',callsign:'SPECTER',role:'recon',aircraft:0,initialAircraft:0,strength:0,morale:70,status:'destroyed',target:'base',route:[enemyBase,enemyBase],detectionWindows:[]},
  ]
  const geometryRoute=state.debugScenario==='fighter-tail'?[[friendlyBase[0]+.9,friendlyBase[1]] as Point,[friendlyBase[0]+8,friendlyBase[1]] as Point]:state.debugScenario==='fighter-head-on'?[[friendlyBase[0]+.9,friendlyBase[1]] as Point,[friendlyBase[0]-8,friendlyBase[1]] as Point]:state.debugScenario==='fighter-reversed'?[[friendlyBase[0]-.9,friendlyBase[1]] as Point,[friendlyBase[0]+8,friendlyBase[1]] as Point]:undefined;const fighterInactive=fighterRecon||fobScenario||reconFixture;return [
  {id:'red-fighter',callsign:'BOGEY 1',role:'fighter',aircraft:fighterInactive?0:4,initialAircraft:fighterInactive?0:4,strength:fighterInactive?0:100,morale:74,status:fighterInactive?'destroyed':'enroute',target:pressure?'base':'decoy',route:geometryRoute??(pressure?[enemyBase,friendlyBase]:[enemyBase,toward(.27),fighterTurn,toward(.4),fighterTurn,toward(.27),enemyBase]),detectionWindows:[]},
  {id:'red-recon',callsign:'SPECTER',role:'recon',aircraft:isolatedTwoVsOne||fobScenario?0:2,initialAircraft:isolatedTwoVsOne||fobScenario?0:2,strength:isolatedTwoVsOne||fobScenario?0:100,morale:70,status:isolatedTwoVsOne||fobScenario?'destroyed':'enroute',target:'base',route:fighterRecon?[enemyBase,toward(.25),toward(.72),friendlyBase,toward(.72),toward(.25),enemyBase]:isCampaign(state)?[enemyBase,state.world.friendlyTerritory.center,enemyBase]:[enemyBase,toward(.3),reconTurn,toward(.38),reconTurn,toward(.3),enemyBase],detectionWindows:[]},
]}
function damage(unit:{strength?:number;morale?:number;aircraft:number;maxAircraft?:number;initialAircraft?:number},amount:number,updateAircraft=true){const before=unit.aircraft;const max=unit.maxAircraft??unit.initialAircraft??before;unit.strength=Math.max(0,strengthOf(unit)-amount);if(updateAircraft)unit.aircraft=aircraftFor(unit.strength,max);unit.morale=Math.max(0,(unit.morale??70)-8-(updateAircraft&&unit.aircraft<before?18:0));return {before,after:unit.aircraft,strength:unit.strength,morale:unit.morale}}
function weapon(id:string,kind:WeaponKind,sourceId:string,targetId:string,time:number,from:Point,to:Point,hit:boolean,amount:number):WeaponEffect{const travel=(kind==='air-to-ground-missile'||kind==='bomb') ? GROUND_ATTACK_IMPACT_SECONDS : kind==='gun'||kind==='aaa' ? .34 : kind==='sam' ? 1.05 : .62;return {id,kind,sourceId,targetId,start:time,end:time+travel,from,to,hit,damage:amount}}

function dogfight(round:number,index:number,friendly:Squadron,hostile:EnemyFlight,location:Point,start:number,seed:number,add:(tone:CombatEvent['tone'],title:string,detail:string,position?:Point,time?:number)=>void){
  const initialFriendly={strength:strengthOf(friendly),aircraft:friendly.aircraft},initialHostile={strength:strengthOf(hostile),aircraft:hostile.aircraft}
  const exchanges:CombatExchange[]=[];const effects:WeaponEffect[]=[];let roll=seed;let friendlyLossReported=false;let hostileLossReported=false
  add('danger','DOGFIGHT MERGED',`${friendly.callsign} and ${hostile.callsign} are committed until one formation is destroyed.`,location,start)
  let i=0
  while(strengthOf(friendly)>0&&strengthOf(hostile)>0&&i<24){
    const friendlyAttacks=rand(roll++)<.54+(friendly.readiness-80)/180;const attacker=friendlyAttacks?friendly:hostile;const defender=friendlyAttacks?hostile:friendly;const kind:WeaponKind=rand(roll++)<.45?'air-to-air-missile':'gun';const hit=rand(roll++)<.72;const amount=hit?(kind==='gun'?Math.round(12+rand(roll++)*7):Math.round(26+rand(roll++)*12)):0;const applied=hit?damage(defender,amount,false):{before:defender.aircraft,after:defender.aircraft,strength:strengthOf(defender),morale:defender.morale??70};const time=start+.35+i*.26
    exchanges.push({id:`fight-${round}-${index}-${i}`,time,attackerId:attacker.id,defenderId:defender.id,weapon:kind,damage:amount,moraleDamage:hit?8:0,hit,position:location,targetStrength:applied.strength,targetMorale:applied.morale})
    effects.push(weapon(`weapon-fight-${round}-${index}-${i}`,kind,attacker.id,defender.id,time-.16,[location[0]+(friendlyAttacks ? -.55 : .55),location[1]+.2],[location[0]+(friendlyAttacks ? .5 : -.5),location[1]-.2],hit,amount))
    if(hit)add(friendlyAttacks?'friendly':'warning','DAMAGE REPORTED',`${defender.callsign} takes ${amount}% formation damage.`,location,time+.18)
    i++
  }
  if(strengthOf(friendly)>0&&strengthOf(hostile)>0){
    const defender=strengthOf(friendly)<=strengthOf(hostile)?friendly:hostile;const attacker=defender===friendly?hostile:friendly;const friendlyAttacks=attacker===friendly;const amount=Math.ceil(strengthOf(defender))+1;const time=start+.35+i*.26;const applied=damage(defender,amount,false);defender.aircraft=0
    exchanges.push({id:`fight-${round}-${index}-${i}`,time,attackerId:attacker.id,defenderId:defender.id,weapon:'air-to-air-missile',damage:amount,moraleDamage:8,hit:true,position:location,targetStrength:applied.strength,targetMorale:applied.morale})
    effects.push(weapon(`weapon-fight-${round}-${index}-${i}`,'air-to-air-missile',attacker.id,defender.id,time-.16,[location[0]+(friendlyAttacks ? -.55 : .55),location[1]+.2],[location[0]+(friendlyAttacks ? .5 : -.5),location[1]-.2],true,amount))
    add(friendlyAttacks?'friendly':'danger',friendlyAttacks?'ENEMY AIRCRAFT LOST':'AIRCRAFT LOST',`${defender.callsign} loses its remaining aircraft.`,location,time+.18);if(friendlyAttacks)hostileLossReported=true;else friendlyLossReported=true
  }
  if(strengthOf(friendly)<=0){friendly.aircraft=0;if(!friendlyLossReported)add('danger','AIRCRAFT LOST',`${friendly.callsign} loses its remaining aircraft.`,location,start+.35+i*.26+.18)}
  if(strengthOf(hostile)<=0){hostile.aircraft=0;if(!hostileLossReported)add('friendly','ENEMY AIRCRAFT LOST',`${hostile.callsign} loses its remaining aircraft.`,location,start+.35+i*.26+.18)}
  friendly.status=strengthOf(friendly)<=0?'destroyed':'rtb';hostile.status=strengthOf(hostile)<=0?'destroyed':'rtb'
  const reason=friendly.status==='destroyed'?`${friendly.callsign} destroyed`: `${hostile.callsign} destroyed`
  const end=start+Math.min(7,Math.max(4.2,exchanges.length*.26+1))
  add(hostile.status==='destroyed'?'friendly':'danger','DOGFIGHT ENDS',reason,location,end-.25)
  const finalDisposition={[friendly.id]:friendly.status,[hostile.id]:hostile.status}
  const engagement=createFighterEngagementRecord({start,end,participants:[
    {id:friendly.id,side:'friendly',joinedAt:start,exitedAt:end,initialStrength:initialFriendly.strength,finalStrength:strengthOf(friendly),initialAircraft:initialFriendly.aircraft,finalAircraft:friendly.aircraft,finalDisposition:friendly.status},
    {id:hostile.id,side:'hostile',joinedAt:start,exitedAt:end,initialStrength:initialHostile.strength,finalStrength:strengthOf(hostile),initialAircraft:initialHostile.aircraft,finalAircraft:hostile.aircraft,finalDisposition:hostile.status},
  ]})
  return {sequence:{id:`dogfight-${round}-${index}`,kind:'dogfight' as const,participantIds:[friendly.id,hostile.id],location,start,end,exchanges,finalDisposition,moraleBreakReason:reason,engagement},effects,roll}
}

function groundDefenseEngagement(params:{round:number;index:number;asset:Asset;target:Squadron|EnemyFlight;route:Point[];friendlyDefense:boolean;seed:number;add:(tone:CombatEvent['tone'],title:string,detail:string,position?:Point,time?:number)=>void}){
  const {round,index,asset,target,route,friendlyDefense,add}=params
  if((asset.kind!=='sam'&&asset.kind!=='aaa')||asset.health<=0||target.aircraft<=0)return undefined
  const profile=defenseProfile(asset);if(!profile)return undefined
  const track=closestRouteProgress(route,asset.position);const range=profile.range
  if(track.distance>range)return undefined
  let roll=params.seed;const kind:WeaponKind=asset.kind;const shots=profile.burstShots;const start=clamp(track.progress*EXECUTION_SECONDS,3.6,16.5)
  const title=kind==='sam'?'SAM LAUNCH':'AAA FIRING'
  add(friendlyDefense?'friendly':'danger',title,`${kind.toUpperCase()} site opens fire on ${target.callsign}; ${kind==='sam'?'missile inbound':'tracer burst visible'}.`,asset.position,start)
  const exchanges:CombatExchange[]=[];const effects:WeaponEffect[]=[]
  for(let shot=0;shot<shots&&target.aircraft>0;shot++){
    const time=start+shot*(kind==='sam' ? 0 : .22);const hit=rand(roll++)<profile.hitChance;const amount=hit?(kind==='sam'?profile.damage:Math.round(profile.damage-3+rand(roll++)*6)):0
    const applied=hit?damage(target,amount):{before:target.aircraft,after:target.aircraft,strength:strengthOf(target),morale:target.morale??70}
    const aim:[number,number]=[track.point[0]+(rand(roll++)-.5)*.35,track.point[1]+(rand(roll++)-.5)*.35]
    const exchange:CombatExchange={id:`defense-${round}-${index}-${shot}`,time,attackerId:asset.id,defenderId:target.id,weapon:kind,damage:amount,moraleDamage:hit?8:0,hit,position:track.point,targetStrength:applied.strength,targetMorale:applied.morale}
    exchanges.push(exchange);effects.push(weapon(`weapon-${exchange.id}`,kind,asset.id,target.id,time,asset.position,aim,hit,amount))
    if(hit&&applied.after<applied.before)add(friendlyDefense?'friendly':'danger',friendlyDefense?'ENEMY AIRCRAFT LOST':'AIRCRAFT LOST',`${target.callsign} loses an aircraft to ${kind.toUpperCase()} fire.`,track.point,time+(kind==='sam'?1.05:.38))
  }
  if(target.aircraft<=0)target.status='destroyed'
  const end=start+(kind==='sam'?1.35:1.55)
  return {sequence:{id:`defense-${round}-${index}`,kind:'defense' as const,participantIds:[asset.id,target.id],location:track.point,start,end,exchanges,finalDisposition:{[target.id]:target.status??'enroute'}},effects,roll}
}

function reconPursuit(round:number,index:number,recon:Squadron,hostile:EnemyFlight,location:Point,start:number,seed:number,add:(tone:CombatEvent['tone'],title:string,detail:string,position?:Point,time?:number)=>void){
  let roll=seed;const exchanges:CombatExchange[]=[];const effects:WeaponEffect[]=[]
  add('warning','RECON UNDER PURSUIT',`${recon.callsign} remains on its collection route while the fighter closes.`,location,start)
  for(let shot=0;shot<4&&recon.aircraft>0;shot++){
    const time=start+.45+shot*.62;const kind:WeaponKind=shot%2===0?'air-to-air-missile':'gun';const hit=rand(roll++)<.58;const amount=hit?(kind==='gun'?Math.round(12+rand(roll++)*7):Math.round(24+rand(roll++)*12)):0;const applied=hit?damage(recon,amount):{before:recon.aircraft,after:recon.aircraft,strength:strengthOf(recon),morale:recon.morale??70}
    const exchange:CombatExchange={id:`pursuit-${round}-${index}-${shot}`,time,attackerId:hostile.id,defenderId:recon.id,weapon:kind,damage:amount,moraleDamage:hit?8:0,hit,position:location,targetStrength:applied.strength,targetMorale:applied.morale}
    exchanges.push(exchange);effects.push(weapon(`weapon-${exchange.id}`,kind,hostile.id,recon.id,time-.18,[location[0]+.55,location[1]-.25],[location[0]-.5,location[1]+.2],hit,amount))
    if(hit&&applied.after<applied.before)add('danger','AIRCRAFT LOST',`${recon.callsign} loses an aircraft while pressing through fighter pursuit.`,location,time+.2)
    else if(hit)add('warning','DAMAGE REPORTED',`${recon.callsign} takes ${amount}% damage but continues collection.`,location,time+.2)
  }
  recon.status=recon.aircraft<=0?'destroyed':'enroute';const end=start+Math.max(3.8,exchanges.length*.62+1)
  add(recon.status==='destroyed'?'danger':'warning',recon.status==='destroyed'?'RECON DESTROYED':'RECON ESCAPES PURSUIT',recon.status==='destroyed'?`${recon.callsign} is destroyed before the report can return.`:`${recon.callsign} opens the distance and continues the mission.`,location,end-.25)
  return {sequence:{id:`pursuit-${round}-${index}`,kind:'pursuit' as const,participantIds:[hostile.id,recon.id],location,start,end,exchanges,finalDisposition:{[recon.id]:recon.status,[hostile.id]:'rtb' as const}},effects,roll}
}

export function battleScoreAt(result:RoundResult,seconds:number){return result.events.reduce((score,event)=>event.time>seconds?score:score+(event.title==='INTEL RECOVERED'?2:event.title==='ENEMY AIRCRAFT LOST'?2:event.title==='DOGFIGHT ENDS'?1:0),0)}
export function attritionCreditAt(result:RoundResult,seconds:number){return result.events.reduce((score,event)=>event.time<=seconds&&(event.title==='AIRCRAFT LOST'||event.title==='ENEMY AIRCRAFT LOST')?score+2:score,0)}
export function supportCreditsAt(result:RoundResult,seconds:number){return Math.max(0,battleScoreAt(result,seconds)+attritionCreditAt(result,seconds)-result.reinforcementCalls.reduce((sum,call)=>sum+call.scoreCost,0))}

type SimUnit={id:string;callsign:string;role:Role;friendly:boolean;position:Point;facing:Point;route:Point[];waypoint:number;plannedReturnStart?:number;returnWaypoint?:number;mode:FlightMode;targetId?:string;strength:number;morale:number;aircraft:number;maxAircraft:number;traveled:number;frames:UnitFrame[];observed:Set<string>;source:Squadron|EnemyFlight;terrainKnowledge?:TerrainMap;protectedPosition?:Point;protectOrderEnded?:boolean;launchFieldId?:string;plannedFieldId?:string;recoveryFieldId?:string;recoveryCommanded?:boolean;strikeLaunched?:boolean;bombReleased?:Set<number>;diverted?:boolean;trapped?:boolean;strandedCenter?:Point;strandedAngle?:number;loopStart?:number;plannedPatrolReturnFuel?:number;intercept?:{aim:Point;speed:number}}
type AirContact={target:SimUnit;source:'radar'|'visual'}
type TransitionUnit=(unit:SimUnit,mode:FlightMode,time:number,reason:string,targetId?:string,source?:'radar'|'visual')=>void
type AddCombatEvent=(tone:CombatEvent['tone'],title:string,detail:string,position?:Point,time?:number)=>void
type EngagementKind='dogfight'|'pursuit'
interface EngagementRule {kind:EngagementKind;startRange:number}
interface OpeningAttack {attackerId:string;defenderId:string;hit:boolean;probability:CombatProbabilityRecord;impactTime:number;resolved:boolean}
interface ActiveEngagement {
  id:string;kind:EngagementKind;attacker:SimUnit;target:SimUnit;location:Point;start:number;nextExchange:number;exchanges:CombatExchange[];effects:WeaponEffect[]
  participants:SimUnit[];initialParticipants:Record<string,{strength:number;aircraft:number}>;joinedAt:Record<string,number>;exitedAt:Record<string,number>
  positionalAssessments:FighterPositionalAssessment[];openingPursuerId?:string;openingAttack?:OpeningAttack;mergedAt?:number
  gunReadyAt:Map<string,number>
}
interface EngagementUpdate {active?:ActiveEngagement;roll:number;sequence?:CombatSequence;effects:WeaponEffect[];released:SimUnit[]}
interface PendingImpact {effect:WeaponEffect;impactTime:number;exchange:CombatExchange;pursuit?:ActiveEngagement}
type QueueImpact=(impact:PendingImpact)=>void
export const TICK_SECONDS=.05
const point=(a:Point,b:Point,d:number):Point=>{const l=distance(a,b);return l<=d?[...b] as Point:[a[0]+(b[0]-a[0])*d/l,a[1]+(b[1]-a[1])*d/l]}
const terminal=(u:SimUnit)=>u.mode==='recovered'||u.mode==='grounded'||u.mode==='trapped'||u.mode==='destroyed'
const AIR_ENGAGEMENT_RULES:Record<Role,Partial<Record<Role,EngagementRule>>>={
  fighter:{fighter:{kind:'dogfight',startRange:FIGHTER_MERGE_RANGE},recon:{kind:'pursuit',startRange:FIGHTER_MERGE_RANGE},bomber:{kind:'dogfight',startRange:FIGHTER_MERGE_RANGE}},
  recon:{},
  bomber:{fighter:{kind:'dogfight',startRange:FIGHTER_MERGE_RANGE}},
}

function engagementRuleFor(attacker:SimUnit,target:SimUnit){return AIR_ENGAGEMENT_RULES[attacker.role][target.role]}
function hasFuelForIntercept(unit:SimUnit,target:Point,base:Point){return unit.traveled+segmentFuelCost(unit.position,target,unit.terrainKnowledge)+segmentFuelCost(target,base,unit.terrainKnowledge)<=flightRangeFor(unit.source)+.001}
function selectAirTarget(unit:SimUnit,contacts:AirContact[],recovery:Point,homeBase:Point,protectedPosition?:Point){
  if(unit.role!=='fighter')return undefined
  const squadron=unit.source as Squadron
  if(squadron.mission!=='forward-patrol'&&squadron.mission!=='defensive-cap')return undefined
  const candidates=contacts.filter(contact=>!terminal(contact.target))
  const current=unit.mode==='intercepting'?candidates.find(contact=>contact.target.id===unit.targetId):undefined
  const currentValid=current&&hasFuelForIntercept(unit,current.target.position,recovery)
    &&mayContinueMissionPursuit(squadron,current.target.position,protectedPosition,current.source)
  if(currentValid&&squadron.mission==='defensive-cap')return current
  const escortsFlight=Boolean(squadron.protectedTargetId)
  const protectsHomeBase=!escortsFlight&&protectedPosition!==undefined&&distance(protectedPosition,homeBase)<=.05
  if(protectsHomeBase||escortsFlight){
    const objectiveThreat=preferredObjectiveThreat({
      contacts:candidates.map(({target,source})=>({id:target.id,position:target.position,source,role:target.role})),
      protectsHomeBase,escortsFlight,from:unit.position,
      isReachable:contact=>hasFuelForIntercept(unit,contact.position,recovery),
      isResponsible:contact=>fighterIsResponsibleFor(squadron,contact.position,protectedPosition),
    })
    if(objectiveThreat)return candidates.find(contact=>contact.target.id===objectiveThreat.id)
  }
  if(currentValid&&current.source==='visual'&&current.target.role==='fighter')return current
  const nearest=nearestResponsibleContact(squadron,unit.position,candidates.map(({target,source})=>({
    target,source,id:target.id,position:target.position,identifiedRole:source==='visual'?target.role:undefined,
  })),contact=>hasFuelForIntercept(unit,contact.position,recovery),protectedPosition)
  if(currentValid&&nearest?.identifiedRole!=='fighter')return current
  return nearest
}

function interceptManeuver(unit:SimUnit,contact:AirContact,previous:Point|undefined,recovery:Point,protectedPosition?:Point):NonNullable<SimUnit['intercept']>{
  const target=contact.target.position,cruise=flightSpeedFor(unit.source)
  if(!previous||contact.source!=='visual')return {aim:[...target],speed:cruise}
  const separation=distance(unit.position,target)
  if(separation<=FIGHTER_MERGE_RANGE)return {aim:[...target],speed:cruise}

  const velocity:Point=[(target[0]-previous[0])/TICK_SECONDS,(target[1]-previous[1])/TICK_SECONDS]
  const movingAway=velocity[0]*(target[0]-unit.position[0])+velocity[1]*(target[1]-unit.position[1])>0
  // Close on receding fighters from crossing angles as well as directly astern.
  const speed=contact.target.role==='fighter'&&movingAway?cruise*FIGHTER_INTERCEPT_DASH:cruise
  const lead=Math.min(1,(separation-FIGHTER_MERGE_RANGE)/speed)
  const aim:Point=[target[0]+velocity[0]*lead,target[1]+velocity[1]*lead]
  const leadAllowed=mayContinueMissionPursuit(unit.source as Squadron,aim,protectedPosition,contact.source)&&hasFuelForIntercept(unit,aim,recovery)
  return {aim:leadAllowed?aim:[...target],speed}
}
const fighterSide=(unit:SimUnit):'friendly'|'hostile'=>unit.friendly?'friendly':'hostile'
function fighterMissionModifiers(attacker:SimUnit,defender:SimUnit):CombatProbabilityRecord['modifiers']{
  const modifiers:CombatProbabilityRecord['modifiers']=[]
  if(attacker.role==='fighter'&&(attacker.source as Squadron).mission==='forward-patrol')modifiers.push({source:'mission',key:'forward-patrol-attack',delta:FIGHTER_PATROL_ATTACK_DELTA})
  if((defender.source as Squadron).mission){
    const mission=(defender.source as Squadron).mission
    if(defender.role==='fighter'&&mission==='defensive-cap'&&fighterIsResponsibleFor(defender.source as Squadron,defender.position,defender.protectedPosition))modifiers.push({source:'mission',key:'defensive-cap-cover',delta:FIGHTER_CAP_DEFENSE_DELTA})
    if(defender.role==='fighter'&&mission==='forward-patrol')modifiers.push({source:'mission',key:'forward-patrol-exposure',delta:FIGHTER_PATROL_EXPOSURE_DELTA})
  }
  return modifiers
}
function fighterAssessment(participant:SimUnit,opponent:SimUnit,time:number):FighterPositionalAssessment{
  const heading=(unit:SimUnit):Point=>[unit.facing[0]-unit.position[0],unit.facing[1]-unit.position[1]]
  const participantHeading=heading(participant),opponentHeading=heading(opponent)
  const evaluation=evaluateFighterPositionalAdvantage({participantPosition:participant.position,participantHeading,opponentPosition:opponent.position,opponentHeading})
  return {evaluatedAt:time,participantId:participant.id,opponentId:opponent.id,classification:evaluation.classification,participantPosition:[...participant.position] as Point,participantHeading,opponentPosition:[...opponent.position] as Point,opponentHeading,evaluation}
}

function createActiveEngagement(id:string,kind:EngagementKind,attacker:SimUnit,target:SimUnit,time:number,transition:TransitionUnit,add:AddCombatEvent,openingPursuerId?:string){
  const rule=engagementRuleFor(attacker,target)
  if(!rule||rule.kind!==kind||terminal(attacker)||terminal(target)||distance(attacker.position,target.position)>rule.startRange)return undefined
  const location:Point=[(attacker.position[0]+target.position[0])/2,(attacker.position[1]+target.position[1])/2]
  const positionalAssessments=kind==='dogfight'?[fighterAssessment(attacker,target,time),fighterAssessment(target,attacker,time)]:[]
  if(kind==='dogfight'){
    transition(attacker,'dogfighting',time,'opening-fire',target.id,'visual');transition(target,'dogfighting',time,'opening-fire',attacker.id,'visual');add('danger','FIGHTERS COMMIT',`${attacker.callsign} and ${target.callsign} enter opening-fire range.`,location,time)
  }else{
    if(attacker.friendly&&attacker.mode!=='intercepting')return undefined
    transition(attacker,'attacking-recon',time,'recon-intercept',target.id,'visual');add(attacker.friendly?'friendly':'danger','RECON UNDER PURSUIT',`${attacker.callsign} pursues ${target.callsign}; weapons fire only while the recon flight remains in close range.`,location,time)
  }
  return {id,kind,attacker,target,location,start:time,nextExchange:time,exchanges:[],effects:[],participants:[attacker,target],initialParticipants:{[attacker.id]:{strength:attacker.strength,aircraft:attacker.aircraft},[target.id]:{strength:target.strength,aircraft:target.aircraft}},joinedAt:{[attacker.id]:time,[target.id]:time},exitedAt:{},positionalAssessments,openingPursuerId,gunReadyAt:new Map<string,number>()} satisfies ActiveEngagement
}

function joinDogfightEngagement(engagement:ActiveEngagement,joiner:SimUnit,target:SimUnit,time:number,transition:TransitionUnit,add:AddCombatEvent){
  if(engagement.kind!=='dogfight'||engagement.participants.some(participant=>participant.id===joiner.id)||!engagement.participants.some(participant=>participant.id===target.id)||fighterSide(joiner)===fighterSide(target)||!['fighter','bomber'].includes(joiner.role)||!['fighter','bomber'].includes(target.role)||joiner.mode==='recovering'||joiner.mode==='stranded'||terminal(joiner)||terminal(target)||distance(joiner.position,target.position)>FIGHTER_MERGE_RANGE)return false
  engagement.participants.push(joiner);engagement.initialParticipants[joiner.id]={strength:joiner.strength,aircraft:joiner.aircraft};engagement.joinedAt[joiner.id]=time
  engagement.gunReadyAt.set(joiner.id, time + DOGFIGHT_GUN_COOLDOWN)
  engagement.positionalAssessments.push(fighterAssessment(joiner,target,time),fighterAssessment(target,joiner,time))
  transition(joiner,'dogfighting',time,'dogfight-join',target.id,'visual')
  add(joiner.friendly?'friendly':'danger','FIGHTER JOINS DOGFIGHT',`${joiner.callsign} reaches the merge and joins the shared engagement.`,engagement.location,time)
  return true
}

function beginDogfightGunfire(engagement:ActiveEngagement, mergeTime:number, firstShooter:SimUnit) {
  engagement.mergedAt = mergeTime
  const firstBurst = mergeTime + DOGFIGHT_OPENING_GUN_DELAY
  const answer = firstBurst + DOGFIGHT_OPENING_GUN_DELAY
  for (const participant of engagement.participants) {
    const readyAt = participant === firstShooter ? firstBurst : answer
    engagement.gunReadyAt.set(participant.id, Math.max(readyAt, engagement.gunReadyAt.get(participant.id) ?? 0))
  }
}

function updateDogfightEngagement(engagement:ActiveEngagement,time:number,roll:number,transition:TransitionUnit,add:AddCombatEvent):EngagementUpdate{
  if(engagement.mergedAt===undefined&&time<engagement.nextExchange)return {active:engagement,roll,effects:[],released:[]}
  const living=(side:'friendly'|'hostile')=>engagement.participants.filter(participant=>fighterSide(participant)===side&&!terminal(participant)&&participant.strength>0)
  const destroyParticipant=(participant:SimUnit,reason:string,at=time)=>{participant.strength=0;participant.morale=0;participant.aircraft=0;engagement.exitedAt[participant.id]=at;transition(participant,'destroyed',at,reason)}
  const completeIfResolved=():EngagementUpdate|undefined=>{
    const friendlyLiving=living('friendly'),hostileLiving=living('hostile')
    if(friendlyLiving.length&&hostileLiving.length)return undefined
    const survivors=[...friendlyLiving,...hostileLiving]
    for(const survivor of survivors){survivor.aircraft=aircraftFor(survivor.strength,survivor.maxAircraft);engagement.exitedAt[survivor.id]=time;transition(survivor,'following-route',time,'dogfight-complete')}
    const winningSide=friendlyLiving.length?'friendly':hostileLiving.length?'hostile':undefined
    add(winningSide==='friendly'?'friendly':'danger','DOGFIGHT ENDS',winningSide?`${winningSide==='friendly'?'Friendly':'Hostile'} fighters eliminate the opposing side; ${survivors.map(unit=>unit.callsign).join(', ')} resume their missions.`:'Both sides are destroyed.',engagement.location,time)
    const finalDisposition=Object.fromEntries(engagement.participants.map(participant=>[participant.id,terminal(participant)?'destroyed':'enroute'])) as Record<string,import('./types').ExecutionStatus>
    const openingEnd=engagement.openingAttack?.impactTime??engagement.start
    const phases=engagement.mergedAt===undefined?[{kind:'opening-fire' as const,start:engagement.start,end:openingEnd},{kind:'resolved' as const,start:time,end:time}]:[{kind:'opening-fire' as const,start:engagement.start,end:openingEnd},{kind:'merged' as const,start:engagement.mergedAt,end:time},{kind:'resolved' as const,start:time,end:time}]
    const participantRecords=engagement.participants.map(participant=>({id:participant.id,side:fighterSide(participant),joinedAt:engagement.joinedAt[participant.id],exitedAt:engagement.exitedAt[participant.id]??time,initialStrength:engagement.initialParticipants[participant.id].strength,finalStrength:participant.strength,initialAircraft:engagement.initialParticipants[participant.id].aircraft,finalAircraft:participant.aircraft,finalDisposition:finalDisposition[participant.id]}))
    const engagementRecord=createFighterEngagementRecord({start:engagement.start,end:time,phases,positionalAssessments:engagement.positionalAssessments,participants:participantRecords})
    return {roll,effects:engagement.effects,released:survivors,sequence:{id:engagement.id,kind:'dogfight',participantIds:[...engagementRecord.sides.friendly,...engagementRecord.sides.hostile],location:engagement.location,start:engagement.start,end:time,exchanges:engagement.exchanges,finalDisposition,engagement:engagementRecord}}
  }
  if(engagement.mergedAt===undefined&&!engagement.openingAttack){
    const [firstAssessment,secondAssessment]=engagement.positionalAssessments
    const fighterParticipants=[engagement.attacker,engagement.target].filter(participant=>participant.role==='fighter')
    if(!fighterParticipants.length){beginDogfightGunfire(engagement,time,engagement.attacker);add('danger','DOGFIGHT MERGED',`${living('friendly').length} friendly and ${living('hostile').length} hostile formations enter sustained combat.`,engagement.location,time);return {active:engagement,roll,effects:[],released:[]}}
    roll+=1
    const openingAttackerId = engagement.openingPursuerId ?? (fighterParticipants.length === 1
      ? fighterParticipants[0].id
      : selectFighterOpeningAttacker({id:firstAssessment.participantId,evaluation:firstAssessment.evaluation},{id:secondAssessment.participantId,evaluation:secondAssessment.evaluation},rand(roll)))
    const openingAttacker=engagement.participants.find(participant=>participant.id===openingAttackerId)!
    const openingDefender=openingAttacker.id===engagement.attacker.id?engagement.target:engagement.attacker
    const attackerAssessment=engagement.positionalAssessments.find(assessment=>assessment.participantId===openingAttacker.id)!
    const positionDelta=FIGHTER_POSITIONAL_HIT_MODIFIERS[attackerAssessment.classification]
    roll+=1
    const resolved=resolveFighterHitProbability({baseHitProbability:FIGHTER_OPENING_MISSILE_HIT_PROBABILITY,modifiers:[{source:'position',key:`${attackerAssessment.classification}-position`,delta:positionDelta},...fighterMissionModifiers(openingAttacker,openingDefender)]},rand(roll))
    const impactTime=time+.62
    engagement.openingAttack={attackerId:openingAttacker.id,defenderId:openingDefender.id,hit:resolved.hit,probability:resolved.probability,impactTime,resolved:false}
    engagement.effects.push(weapon(`weapon-opening-${engagement.id}`, 'air-to-air-missile',openingAttacker.id,openingDefender.id,time,[...openingAttacker.position] as Point,[...openingDefender.position] as Point,resolved.hit,FIGHTER_OPENING_MISSILE_DAMAGE))
    engagement.nextExchange=impactTime
    const openingAction = engagement.openingPursuerId
      ? 'closes the intercept and fires first.'
      : `takes ${attackerAssessment.classification.toUpperCase()} initiative and fires before the merge.`
    add(openingAttacker.friendly?'friendly':'danger','OPENING MISSILE',`${openingAttacker.callsign} ${openingAction}`,engagement.location,time)
    return {active:engagement,roll,effects:[],released:[]}
  }
  if(engagement.openingAttack&&!engagement.openingAttack.resolved){
    const openingAttacker=engagement.participants.find(participant=>participant.id===engagement.openingAttack!.attackerId)!
    const openingDefender=engagement.participants.find(participant=>participant.id===engagement.openingAttack!.defenderId)!
    const amount=engagement.openingAttack.hit?FIGHTER_OPENING_MISSILE_DAMAGE:0
    const applied=engagement.openingAttack.hit?damage(openingDefender,amount,false):{strength:openingDefender.strength,morale:openingDefender.morale}
    engagement.exchanges.push({id:`${engagement.id}-opening`,time:engagement.openingAttack.impactTime,attackerId:openingAttacker.id,defenderId:openingDefender.id,weapon:'air-to-air-missile',damage:amount,moraleDamage:amount*.6,hit:engagement.openingAttack.hit,position:engagement.location,targetStrength:applied.strength,targetMorale:applied.morale,probability:engagement.openingAttack.probability,resolution:'probability',phase:'opening-fire'})
    engagement.openingAttack.resolved=true
    if(openingDefender.strength<=0){destroyParticipant(openingDefender,'opening-fire-loss',engagement.openingAttack.impactTime);add(openingAttacker.friendly?'friendly':'danger','OPENING-FIRE KILL',`${openingAttacker.callsign} destroys ${openingDefender.callsign} before the merge.`,engagement.location,engagement.openingAttack.impactTime);const completed=completeIfResolved();if(completed)return completed}
    let firstShooter = engagement.attacker
    if (engagement.openingPursuerId && !terminal(openingDefender)) {
      const position = openingDefender.position
      const bearing = headingAngle(position, openingAttacker.position, headingAngle(position, openingDefender.facing))
      openingDefender.facing = [position[0] + Math.sin(bearing), position[1] + Math.cos(bearing)]
      firstShooter = openingDefender
    }
    beginDogfightGunfire(engagement, engagement.openingAttack.impactTime, firstShooter)
    add('danger','DOGFIGHT MERGED',`${living('friendly').length} friendly and ${living('hostile').length} hostile formations enter sustained combat.`,engagement.location,engagement.openingAttack.impactTime)
    return {active:engagement,roll,effects:[],released:[]}
  }
  const completed = completeIfResolved()
  if (completed) return completed
  const ready = engagement.participants.filter(unit => !terminal(unit) && unit.strength > 0
    && (engagement.gunReadyAt.get(unit.id) ?? Infinity) <= time + 1e-9)
  if (!ready.length) return {active:engagement,roll,effects:[],released:[]}

  const weakest = (units:SimUnit[]) => units.sort((left,right) => left.strength - right.strength
    || engagement.joinedAt[left.id] - engagement.joinedAt[right.id] || left.id.localeCompare(right.id))[0]
  const friendly = living('friendly'), hostile = living('hostile')
  const friendlyTarget = weakest(hostile), hostileTarget = weakest(friendly)
  const friendlyPower = calculateFighterSidePower(friendly), hostilePower = calculateFighterSidePower(hostile)
  const friendlyNumbers = evaluateFighterNumericalAdvantage(friendlyPower, hostilePower)
  const hostileNumbers = evaluateFighterNumericalAdvantage(hostilePower, friendlyPower)

  // Every formation ready at the start of the tick can fire, even if another burst destroys it this tick.
  for (const attacker of ready) {
    const defender = attacker.friendly ? friendlyTarget : hostileTarget
    const bomber = attacker.role === 'bomber'
    const resolved = resolveFighterHitProbability({
      baseHitProbability: bomber ? .35 : FIGHTER_SUSTAINED_GUN_HIT_PROBABILITY,
      modifiers: bomber ? [] : fighterMissionModifiers(attacker, defender),
    }, 1-rand(++roll))
    const amount = resolved.hit ? Math.min(defender.strength, bomber ? 6 : 22) : 0
    if (amount > 0) damage(defender, amount, false)
    const exchangeId = `${engagement.id}-fight-${engagement.exchanges.length}`
    engagement.exchanges.push({
      id:exchangeId,time,attackerId:attacker.id,defenderId:defender.id,weapon:'gun',damage:amount,
      moraleDamage:amount*.6,hit:resolved.hit,position:engagement.location,targetStrength:defender.strength,targetMorale:defender.morale,
      probability:resolved.probability,numericalAssessment:attacker.friendly ? friendlyNumbers : hostileNumbers,
      resolution:'probability',phase:'merged',
    })
    const gunBurst = weapon(`weapon-${exchangeId}`,'gun',attacker.id,defender.id,time,[...attacker.position],[...defender.position],resolved.hit,amount)
    gunBurst.end = time
    engagement.effects.push(gunBurst)
    engagement.gunReadyAt.set(attacker.id, time + DOGFIGHT_GUN_COOLDOWN)
    if (amount > 0 && defender.strength <= 0) {
      destroyParticipant(defender,'dogfight-loss',time)
      add(attacker.friendly?'friendly':'danger','FIGHTER FORMATION LOST',`${attacker.callsign} destroys ${defender.callsign}.`,engagement.location,time)
    }
  }
  return completeIfResolved() ?? {active:engagement,roll,effects:[],released:[]}
}

function updatePursuitEngagement(engagement:ActiveEngagement,time:number,roll:number,_round:number,_index:number,transition:TransitionUnit,add:AddCombatEvent,queueImpact:QueueImpact):EngagementUpdate{
  const range=distance(engagement.attacker.position,engagement.target.position);const source=engagement.attacker.source as Squadron;const defended=engagement.attacker.protectedPosition??source.protectedPoint;const missionBreak=!terminal(engagement.target)&&engagement.attacker.mode==='attacking-recon'&&source.mission==='defensive-cap'&&!mayContinueMissionPursuit(source,engagement.target.position,defended,'visual');const canStrike=!missionBreak&&!terminal(engagement.target)&&engagement.attacker.mode==='attacking-recon'&&range<=FIGHTER_MERGE_RANGE
  if(canStrike&&time>=engagement.nextExchange){
    // Count launches, not resolved exchanges: missiles may still be in flight.
    const exchangeIndex=engagement.effects.length,kind:WeaponKind=exchangeIndex%2===0?'air-to-air-missile':'gun'
    const hit=rand(roll++)<.68,amount=hit?(kind==='gun'?Math.round(12+rand(roll++)*7):Math.round(26+rand(roll++)*12)):0
    const shotEffect=weapon(`weapon-${engagement.id}-${exchangeIndex}`,kind,engagement.attacker.id,engagement.target.id,time,[...engagement.attacker.position] as Point,[...engagement.target.position] as Point,hit,amount)
    shotEffect.end=kind==='gun'?time:Math.ceil((shotEffect.end-1e-9)/TICK_SECONDS)*TICK_SECONDS
    const exchange:CombatExchange={id:`${engagement.id}-exchange-${exchangeIndex}`,time:shotEffect.end,attackerId:engagement.attacker.id,defenderId:engagement.target.id,weapon:kind,damage:amount,moraleDamage:hit?8:0,hit,position:[...engagement.target.position] as Point,targetStrength:engagement.target.strength,targetMorale:engagement.target.morale}
    engagement.effects.push(shotEffect);engagement.nextExchange=time+.5
    if(kind==='air-to-air-missile')queueImpact({effect:shotEffect,impactTime:shotEffect.end,exchange,pursuit:engagement})
    else{
      const applied=hit?damage(engagement.target,amount):{strength:engagement.target.strength,morale:engagement.target.morale}
      exchange.targetStrength=applied.strength;exchange.targetMorale=applied.morale;engagement.exchanges.push(exchange)
      if(engagement.target.aircraft<=0){transition(engagement.target,'destroyed',time,'fighter-pursuit');add(engagement.attacker.friendly?'friendly':'danger','RECON DESTROYED',`${engagement.attacker.callsign} destroys ${engagement.target.callsign} in pursuit.`,engagement.target.position,time)}
    }
  }
  const escaped=!terminal(engagement.target)&&range>effectiveSensorRange(engagement.attacker.source as Squadron);const complete=missionBreak||terminal(engagement.target)||engagement.effects.length>=4||escaped||engagement.attacker.mode!=='attacking-recon'
  if(!complete)return {active:engagement,roll,effects:[],released:[]}
  if(engagement.attacker.mode==='attacking-recon'){
    // Pursuit is only a temporary diversion. Resume the assigned CAP/patrol
    // route after either outcome; the normal movement fuel-reserve check will
    // transition the fighter to recovery if the diversion used its remaining
    // range.
    transition(engagement.attacker,'following-route',time,missionBreak?'mission-pursuit-limit':engagement.target.mode==='destroyed'?'recon-destroyed':'recon-escaped')
  }
  if(missionBreak&&engagement.attacker.friendly)add('friendly','PROTECT BREAKS PURSUIT',`${engagement.attacker.callsign} breaks off at the cover ring and resumes its patrol.`,engagement.attacker.position,time)
  else if(engagement.target.mode!=='destroyed'){
    const volleyComplete=engagement.effects.length>=4
    add('warning',volleyComplete?'PURSUIT VOLLEY COMPLETE':escaped?'RECON ESCAPES PURSUIT':'PURSUIT ENDS',volleyComplete?`${engagement.attacker.callsign} completes its four-shot volley; ${engagement.target.callsign} continues its current route.`:escaped?`${engagement.target.callsign} opens the distance and continues its current route.`:`${engagement.attacker.callsign} ends pursuit; ${engagement.target.callsign} ${engagement.target.mode==='recovered'?'completes recovery':'continues its current route'}.`,engagement.target.position,time)
  }
  return {roll,effects:engagement.effects,released:[engagement.attacker,engagement.target].filter(unit=>!terminal(unit)),sequence:{id:engagement.id,kind:'pursuit',participantIds:[engagement.attacker.id,engagement.target.id],location:engagement.location,start:engagement.start,end:time,exchanges:engagement.exchanges,finalDisposition:{[engagement.attacker.id]:engagement.attacker.mode==='destroyed'?'destroyed':'enroute',[engagement.target.id]:engagement.target.mode==='destroyed'?'destroyed':engagement.target.mode==='recovering'?'rtb':'enroute'}}}
}

function updateAirEngagement(engagement:ActiveEngagement,time:number,roll:number,round:number,index:number,transition:TransitionUnit,add:AddCombatEvent,queueImpact:QueueImpact){
  return engagement.kind==='dogfight'?updateDogfightEngagement(engagement,time,roll,transition,add):updatePursuitEngagement(engagement,time,roll,round,index,transition,add,queueImpact)
}

function activeDogfightPresentation(engagement:ActiveEngagement):ActiveDogfightPresentation{
  const living=engagement.participants.filter(participant=>!terminal(participant)&&participant.strength>0)
  const openingPositions=living.flatMap(unit=>{
    const entry=engagement.positionalAssessments.find(item=>item.participantId===unit.id)
    if(!entry)return []
    const {participantId,opponentId,classification,evaluatedAt}=entry
    return [{participantId,opponentId,classification,evaluatedAt}]
  })
  return {id:engagement.id,participantIds:living.map(participant=>participant.id),
    sides:{friendly:living.filter(participant=>participant.friendly).map(participant=>participant.id),hostile:living.filter(participant=>!participant.friendly).map(participant=>participant.id)},
    location:[...engagement.location],start:engagement.start,
    ...(openingPositions.length?{openingPositions}:{}),
    ...(engagement.mergedAt===undefined?{}:{mergedAt:engagement.mergedAt})}
}

function* simulateRoundTicks(input:MatchState, recordOpponentView:boolean):Generator<RoundResult,RoundResult,SimulationCommand[]>{
  const state=prepareCpuRound(input)
  const movementBounds=flightMovementBounds(state.world)
  const normalizedPlayerAssets=normalizeFormationBasing(state.squadrons,moveAaa(state.playerAssets,state.aaaMove));const simulationState={...state,playerAssets:normalizedPlayerAssets};const base=playerBase(simulationState); const enemyBase=state.enemyAssets.find(asset=>asset.kind==='base')?.position??enemyBaseFor(state.world); const assets=structuredClone(normalizeFormationBasing(state.cpu?.formations??[],state.enemyAssets)); let playerAssets=structuredClone(normalizedPlayerAssets); const squadrons=structuredClone(state.squadrons); const flights=enemyFlights(simulationState);const cpuActive=isCampaign(state)&&!!state.cpu;
  const friendlyTerrain=terrainKnownWithin(state.world.terrain,state.mappedAreas,2.65,friendlyTerritoryForAssets(state.world.friendlyTerritory,playerAssets))
  const hostileTerrain=terrainKnownWithin(state.world.terrain,state.cpu?.mappedAreas??[],2.65,friendlyTerritoryForAssets({center:[...enemyBase],radius:4.5},assets))
  const cpuStrikeReleases:NonNullable<import('./cpu/types').CpuRoundReport['strikes']>=[];const cpuTrackIds=new Map<string,string>();const cpuTrackId=(id:string)=>{if(!cpuTrackIds.has(id))cpuTrackIds.set(id,`cpu-r${state.round}-track-${cpuTrackIds.size+1}`);return cpuTrackIds.get(id)!};const cpuApproaches=new Map<string,CpuTraffic>();const approach=(position:Point,role:CpuTraffic['role'],source:'visual'|'radar',time:number):CpuTraffic=>{const bearing=Math.atan2(position[1]-enemyBase[1],position[0]-enemyBase[0]),sector=(Math.round(bearing/(Math.PI/4))+8)%8;const angle=sector*Math.PI/4,band=Math.max(4,Math.round(distance(position,enemyBase)/4)*4);return {position:[enemyBase[0]+Math.cos(angle)*band,enemyBase[1]+Math.sin(angle)*band],role,source,observedAt:time,bearing:angle,sector,observedRound:state.round}}
  const defenseSurveysByObserver=new Map<string,Map<string,DefenseSurvey>>()
  const priorCpuSites=new Map(state.cpu?.sites.map(site=>[site.id,site]))
  const friendlyStrikeReports=new Map(groundStrikeTargets(state).map(site=>[site.id,site]))
  const strikeReport = (unit: SimUnit, targetId?: string) =>
    targetId ? (unit.friendly?friendlyStrikeReports:priorCpuSites).get(targetId) : undefined
  const cpuSites=new Map<string,Map<string,CpuSiteReport>>(),cpuTraffic=new Map<string,Map<string,CpuTraffic>>()
  const events:CombatEvent[]=[]; const sequences:CombatSequence[]=[]; const effects:WeaponEffect[]=[]; const observations:ContactObservation[]=[]; const plans:InterceptPlan[]=[]; const intelReports:IntelReport[]=[]; const intervals:ContactInterval[]=[]; const behavior:BehaviorInterval[]=[]; const commands:SimulationCommand[]=[];const threatAlerts:ThreatAlert[]=[];const alertedThreats=new Set<string>();const pendingImpacts:PendingImpact[]=[];let baseDamage=0,enemyBaseDamage=0,baseExposure=state.baseExposure,baseExposureDelta=0; const add=(tone:CombatEvent['tone'],title:string,detail:string,position?:Point,time=0)=>events.push({id:`${state.round}-${events.length}`,tone,title,detail,position,time});
  const make=(s:Squadron|EnemyFlight,friendly:boolean):SimUnit=>{
    if(!friendly&&(!cpuActive||!assets.some(a=>a.kind==='base'))){
      const flight=s as EnemyFlight,home=assets.find(asset=>asset.kind==='base')?.position??enemyBase
      const route=cpuActive&&distance(flight.route.at(-1)!,home)>.03?[...flight.route,home]:flight.route
      return {id:s.id,callsign:s.callsign,role:s.role,friendly:false,position:[...route[0]] as Point,facing:facingAfterMove(route[0],route[0],route[1]??route[0]),route,waypoint:1,mode:s.aircraft<=0?'destroyed':flight.sortieOrdered===false?'grounded':'following-route',strength:strengthOf(s),morale:s.morale??70,aircraft:s.aircraft,maxAircraft:flight.maxAircraft??flight.initialAircraft,traveled:0,frames:[],observed:new Set,source:s,terrainKnowledge:hostileTerrain}
    }
    const ownAssets=friendly?playerAssets:assets;const squadron=s as Squadron;const launch=formationField(ownAssets,squadron.id)??ownAssets.find(asset=>asset.kind==='base')!;const ordered=squadron.sortieOrdered!==false;const intended=ownAssets.find(asset=>asset.id===(ordered?squadron.plannedRecoveryFieldId:undefined))??launch;const validStrike=friendly?validateGroundStrikeOrder(simulationState,squadron)===undefined:validateStrikeGeometry(squadron,launch,state.cpu?.sites.find(site=>site.id===squadron.strikeTargetId),intended)===undefined;const cpuKnownTargets=(state.cpu?.sites??[]).map(site=>({...site,intel:'confirmed' as const,confidence:100,hidden:false,struck:false,maxHealth:site.maxHealth,name:site.kind}));const validBomb=friendly?validateBomberOrderForPlayer(simulationState,squadron)===undefined:validateBomberOrder(squadron,launch,cpuKnownTargets,intended)===undefined;const invalidOrder=squadron.mission==='base-strike'?!validStrike:squadron.mission==='bomb'?!validBomb:false;const route:Point[]=!ordered||invalidOrder?[[...launch.position]]:[[...launch.position],...squadron.route.slice(1)]
    const needsReturnLeg = !transitDestination(squadron,route,intended) &&
      (Boolean(squadron.recoveryWaypoints?.length) || squadron.mission === 'base-strike' || squadron.mission === 'bomb' || distance(route.at(-1)!, intended.position) > .03)
    const plannedReturnStart = ordered && route.length >= 2 && needsReturnLeg ? route.length : undefined
    const loopStart=patrolLoopStart(squadron,route,movementBounds)
    if (plannedReturnStart !== undefined) {
      route.push(...recoveryPath(route.at(-1)!, intended.position, squadron.recoveryWaypoints).slice(1))
    } else if (ordered && route.length && (squadron.mission === 'base-strike' || squadron.mission === 'bomb' || distance(route.at(-1)!, intended.position) > .03)) {
      route.push([...intended.position])
    }
    const plannedPatrolReturnFuel=loopStart!==undefined&&plannedReturnStart!==undefined&&squadron.recoveryWaypoints?.length
      ?routeFuelCost(route.slice(plannedReturnStart),state.world.terrain):undefined
    const trapped=launch.kind==='fob'&&launch.operational===false
    return {id:s.id,callsign:s.callsign,role:s.role,friendly,position:[...launch.position],facing:facingAfterMove(launch.position,launch.position,route[1]??launch.position),route,waypoint:1,plannedReturnStart,loopStart,plannedPatrolReturnFuel,mode:s.aircraft<=0?'destroyed':trapped?'trapped':!ordered||invalidOrder?'grounded':'following-route',strength:strengthOf(s),morale:s.morale??70,aircraft:squadron.aircraft,maxAircraft:squadron.maxAircraft,traveled:0,frames:[],observed:new Set,source:s,terrainKnowledge:friendly?friendlyTerrain:hostileTerrain,launchFieldId:launch.id,plannedFieldId:ordered?squadron.plannedRecoveryFieldId??launch.id:launch.id,recoveryFieldId:intended.id,bombReleased:new Set,...(trapped?{trapped:true}: {})}
  }
  const units=[...squadrons.map(s=>make(s,true)),...flights.map(s=>make(s,false))]; const byId=new Map(units.map(u=>[u.id,u])); const openContacts=new Map<string,ContactInterval>(); const openBehavior=new Map<string,BehaviorInterval>(); const fired=new Set<string>(),returnShots=new Set<string>(); let roll=state.seed+state.round*31; let activeEngagements:ActiveEngagement[]=[];let engagementSerial=0
  const fieldClaims=new Map([...playerAssets,...assets].filter(asset=>asset.kind==='fob').map(asset=>[asset.id,new Set<string>()]));for(const unit of units.filter(unit=>(unit.friendly||cpuActive)&&unit.aircraft>0)){const fieldId=unit.trapped?unit.launchFieldId:unit.recoveryFieldId;if(fieldId)fieldClaims.get(fieldId)?.add(unit.id)}
  const releaseClaim=(unit:SimUnit)=>{for(const ids of fieldClaims.values())ids.delete(unit.id)}
  const claim=(unit:SimUnit,fieldId:string)=>{releaseClaim(unit);fieldClaims.get(fieldId)?.add(unit.id)}
  const transition=(u:SimUnit,mode:FlightMode,time:number,reason:string,targetId?:string,source?:'radar'|'visual')=>{if(u.mode===mode&&u.targetId===targetId)return;const old=openBehavior.get(u.id);if(old)old.end=time;u.mode=mode;u.targetId=targetId;const item:BehaviorInterval={id:`behavior-${behavior.length}`,unitId:u.id,mode,start:time,end:time,targetId,source,reason};behavior.push(item);openBehavior.set(u.id,item)}
  const beginRecovery=(unit:SimUnit,time:number,reason:string)=>{
    if(unit.mode==='recovering')return
    if(unit.plannedReturnStart!==undefined&&!unit.diverted){
      const path=[unit.position,...unit.route.slice(unit.plannedReturnStart)]
      if(unit.traveled+routeFuelCost(path,state.world.terrain)<=flightRangeFor(unit.source)+.001){
        unit.returnWaypoint=unit.plannedReturnStart
      }else if(unit.friendly){
        add('warning','RETURN ROUTE SHORTENED',`${unit.callsign} returns directly to its field to stay within fuel range.`,unit.position,time)
      }
    }
    transition(unit,'recovering',time,reason)
    if(reason==='fuel-reserve'&&unit.friendly)add('warning','FUEL RESERVE RTB',`${unit.callsign} turns back to preserve enough fuel for recovery.`,unit.position,time)
  }
  // Both sides commit the same recon condition before execution. CPU reactions
  // publish no hidden contact or recovery event into the player's live feed.
  const reconThreat=(unit:SimUnit,kind:ThreatAlert['kind'],sourceId:string,time:number)=>{
    const key=`${kind}:${unit.id}:${sourceId}`
    if(kind==='fighter-contact'&&alertedThreats.has(key))return
    alertedThreats.add(key)
    if(unit.friendly)threatAlerts.push({id:`threat-${threatAlerts.length}`,unitId:unit.id,time,kind,sourceId})
    const conservative=(unit.source as Squadron).reconPosture==='conservative'
    if(conservative&&unit.mode!=='recovering'&&!unit.recoveryCommanded){
      unit.recoveryCommanded=true
      transition(unit,'recovering',time,'recon-conservative-condition')
      if(unit.friendly)add('friendly','RECON RTB CONDITION',`${unit.callsign} turns for its planned recovery field after ${kind==='fighter-contact'?'direct fighter contact':`a ${kind==='sam-launch'?'SAM':'AAA'} launch`}.`,unit.position,time)
    }else if(!conservative&&unit.friendly)add('warning','RECON THREAT',`${unit.callsign} encounters ${kind==='fighter-contact'?'a hostile fighter':kind==='sam-launch'?'a SAM launch':'an AAA launch'} and continues searching under its aggressive RTB condition.`,unit.position,time)
  }
  const record=(time:number)=>units.forEach(u=>u.frames.push({time,position:[...u.position] as Point,facing:[...u.facing] as Point,mode:u.mode,strength:u.strength,morale:u.morale,aircraft:u.aircraft,traveledDistance:u.traveled}))
  const currentContactKeys=new Set<string>()
  let previousAirContacts=new Map<string,AirContact[]>()
  const contact=(observerId:string,targetId:string,source:'radar'|'visual',position:Point,active:boolean,time:number)=>{const key=`${observerId}:${targetId}:${source}`;const old=openContacts.get(key);if(active){currentContactKeys.add(key);if(!old){const x={id:`contact-${intervals.length}`,observerId,targetId,source,start:time,end:time,position:[...position] as Point};intervals.push(x);openContacts.set(key,x)}else old.end=time}else if(old)openContacts.delete(key)}
  const opponentContacts:ContactInterval[]=[];const openOpponentContacts=new Map<string,ContactInterval>(),currentOpponentContactKeys=new Set<string>()
  const opponentContact=(observerId:string,targetId:string,source:'radar'|'visual',position:Point,active:boolean,time:number)=>{if(!recordOpponentView)return;const key=`${observerId}:${targetId}:${source}`,old=openOpponentContacts.get(key);if(active){currentOpponentContactKeys.add(key);if(!old){const item={id:`opponent-contact-${opponentContacts.length}`,observerId,targetId,source,start:time,end:time,position:[...position] as Point};opponentContacts.push(item);openOpponentContacts.set(key,item)}else old.end=time}else if(old)openOpponentContacts.delete(key)}
  add('info','SORTIES AIRBORNE',`${units.filter(u=>u.friendly&&!u.trapped&&u.mode!=='grounded').reduce((n,u)=>n+u.aircraft,0)} aircraft committed.`,undefined,.8)
  for(const u of units)transition(u,u.mode,0,'round-start')
  record(0)
  const liveResult=(duration:number):RoundResult=>({round:state.round,duration:Math.max(TICK_SECONDS,duration),tickSeconds:TICK_SECONDS,unitTracks:units.map(u=>({unitId:u.id,frames:u.frames})),contactIntervals:intervals,behaviorIntervals:behavior.map(item=>openBehavior.get(item.unitId)===item?{...item,end:duration}:item),events,squadrons,assets,enemyLosses:0,friendlyLosses:0,friendlyAttrition:[],enemyAttrition:[],friendlyFormationsDestroyed:0,enemyFormationsDestroyed:0,intelGained:[],baseDamage,enemyBaseDamage,logisticsIncome:{base:0,intel:0,enemyAircraft:0,total:0},command:state.command,executionRoutes:Object.fromEntries(units.map(u=>[u.id,u.frames.map(f=>f.position)])),enemyFlights:flights.map(f=>({...f,detectionWindows:intervals.filter(i=>i.targetId===f.id).map(i=>({start:i.start/Math.max(TICK_SECONDS,duration),end:i.end/Math.max(TICK_SECONDS,duration),source:i.source,observer:i.observerId}))})),defenseCues:[],defensiveAwareness:0,lessons:[],playerAssets,reinforcementCalls:[],roundScore:0,baseExposure,baseExposureDelta,combatSequences:sequences,activeDogfights:activeEngagements.filter(engagement=>engagement.kind==='dogfight').map(activeDogfightPresentation),weaponEffects:[...effects,...activeEngagements.flatMap(engagement=>engagement.effects)],contactObservations:observations,interceptPlans:plans,intelReports:[],mappedAreas:[],discoveredBoundaries:[],recoveryOutcomes:[],simulationCommands:commands,threatAlerts})
  const groundSightings: [import('./types').GroundSiteSighting[], import('./types').GroundSiteSighting[]] = [[], []]
  const latestSightings: [Map<string, import('./types').GroundSiteSighting>, Map<string, import('./types').GroundSiteSighting>] = [new Map(), new Map()]
  const latestObservations = new Map<SimUnit, Map<string, ContactObservation>>()
  const recordObservation = (observer: SimUnit, asset: Asset, separation: number, time: number) => {
    const source = separation > groundObservationRange(observer.role) ? 'radar' : 'visual'
    let sightings = latestObservations.get(observer)
    if (!sightings) { sightings = new Map(); latestObservations.set(observer, sightings) }
    const last = sightings.get(asset.id)
    if (last && last.source === source && time - last.end <= TICK_SECONDS + .000001) {
      last.end = time
      return
    }
    const observation: ContactObservation = { id: `ground-observation-${observations.length}`, observerId: observer.id,
      targetId: asset.id, position: [...asset.position], start: time, end: time, source, confidence: 70, recovered: false }
    observations.push(observation)
    sightings.set(asset.id, observation)
  }
  const recordGroundSighting = (asset: Asset, side: 0 | 1, time: number) => {
    const last = latestSightings[side].get(asset.id)
    if (last && time-last.end <= TICK_SECONDS+.000001 && last.asset.health === asset.health && last.asset.operational === asset.operational) {
      last.end = time
      return
    }
    const sighting = { asset: { ...asset, lastObservedPosition: undefined, observedRound: undefined, basedFormationIds: undefined, upgrades: undefined, defenseSurvey: undefined, intel: 'probable' as const, confidence: 70, hidden: false }, start: time, end: time }
    groundSightings[side].push(sighting)
    latestSightings[side].set(asset.id, sighting)
  }
  let debugFieldDisabled=false
  let pendingCommands:SimulationCommand[]=yield liveResult(0)
  for(let time=TICK_SECONDS;time<=MAX_EXECUTION_SECONDS+1e-6;time+=TICK_SECONDS){
    currentOpponentContactKeys.clear()
    for(const command of pendingCommands){if(command.type!=='rtb'||command.issuedAtTick!==Math.round(time/TICK_SECONDS)||commands.some(existing=>existing.id===command.id))continue;const unit=byId.get(command.unitId);if(!unit?.friendly||unit.role!=='recon'||terminal(unit)||unit.recoveryCommanded)continue;commands.push(command);unit.recoveryCommanded=true;const homeField=playerAssets.find(asset=>asset.kind==='base');const homeReachable=homeField&&isOperationalAirfield(homeField)&&distance(unit.position,homeField.position)<=flightRangeFor(unit.source)-unit.traveled+.001;if(homeReachable&&homeField){if(unit.recoveryFieldId!==homeField.id){releaseClaim(unit);unit.recoveryFieldId=homeField.id;unit.diverted=true}}const destination=playerAssets.find(asset=>asset.id===unit.recoveryFieldId);transition(unit,'recovering',time,'player-rtb');add('friendly','RTB ORDERED',`${unit.callsign} turns for ${destination?.kind==='base'?'HOME BASE':destination?.name??'planned recovery field'}${homeReachable?'':' (home out of range)'}.`,unit.position,time)}
    for(const pending of pendingImpacts.filter(item=>item.impactTime<=time+.001)){
      const fixedTarget=[...assets,...playerAssets].find(asset=>asset.id===pending.effect.targetId)
      const flightTarget=byId.get(pending.effect.targetId)
      let applied=0
      if(fixedTarget&&pending.effect.hit){applied=Math.min(fixedTarget.health,pending.effect.damage);fixedTarget.health=Math.max(0,fixedTarget.health-applied);if(applied>0)fixedTarget.struck=true;pending.exchange.targetStrength=fixedTarget.health
        const hostileTarget=assets.includes(fixedTarget)
        if(fixedTarget.kind==='base'){if(hostileTarget)enemyBaseDamage+=applied;else baseDamage+=applied}
        if(applied>0)add(hostileTarget?'friendly':'danger',fixedTarget.kind==='base'?(hostileTarget?'ENEMY BASE STRUCK':'HOME BASE STRUCK'):'GROUND TARGET STRUCK',`${fixedTarget.name??fixedTarget.kind.toUpperCase()} takes ${applied} damage.`,fixedTarget.position,time)
      }else if(fixedTarget){
        if(byId.get(pending.effect.sourceId)?.friendly)add('warning','GROUND STRIKE MISSED','No target at the reported coordinates.',pending.effect.to,time)
      }else if(flightTarget){
        applied=pending.effect.hit&&!terminal(flightTarget)?Math.min(flightTarget.strength,pending.effect.damage):0
        if((pending.pursuit||pending.effect.kind==='aaa')&&terminal(flightTarget)){pending.effect.hit=false;pending.exchange.hit=false;pending.exchange.moraleDamage=0}
        if(applied>0){damage(flightTarget,applied);if(flightTarget.strength<=0){flightTarget.aircraft=0;transition(flightTarget,'destroyed',time,pending.pursuit?'fighter-pursuit':'defense-impact');add(flightTarget.friendly?'danger':'friendly',pending.pursuit?'RECON DESTROYED':flightTarget.friendly?'AIRCRAFT LOST':'ENEMY AIRCRAFT LOST',`${flightTarget.callsign} is destroyed by ${pending.effect.kind.toUpperCase()}.`,flightTarget.position,time)}}
        pending.exchange.targetStrength=flightTarget.strength
        pending.exchange.targetMorale=flightTarget.morale
        if(pending.pursuit)pending.exchange.position=[...flightTarget.position]
      }
      pending.exchange.time=time;pending.exchange.damage=applied;pending.effect.damage=applied
      if(pending.pursuit){
        // A launched missile can resolve after its pursuit has released ownership.
        pending.pursuit.exchanges.push(pending.exchange)
        const completed=sequences.find(sequence=>sequence.id===pending.pursuit!.id)
        if(completed&&flightTarget?.mode==='destroyed'&&applied>0)completed.finalDisposition[flightTarget.id]='destroyed'
      }
      else sequences.push({id:`impact-${sequences.length}`,kind:fixedTarget?'strike':'defense',participantIds:[pending.effect.sourceId,pending.effect.targetId],location:pending.effect.to,start:pending.effect.start,end:time,exchanges:[pending.exchange],finalDisposition:{[pending.effect.sourceId]:(byId.get(pending.effect.sourceId)?.mode==='destroyed'?'destroyed':'enroute'),...(flightTarget?{[flightTarget.id]:flightTarget.mode==='destroyed'?'destroyed':'enroute'}:{})}})
    }
    for(let i=pendingImpacts.length-1;i>=0;i--)if(pendingImpacts[i].impactTime<=time+.001)pendingImpacts.splice(i,1)
    const debugDisableTime=state.debugScenario==='fob-stranded'?14:4
    if(!debugFieldDisabled&&time>=debugDisableTime&&(state.debugScenario==='fob-divert'||state.debugScenario==='fob-stranded')){const fob=playerAssets.find(asset=>asset.id==='p-fob-1');if(fob){playerAssets=setAirfieldOperational(playerAssets,fob.id,false);debugFieldDisabled=true;add('danger','FORWARD BASE UNUSABLE',`${fob.name??'Forward base'} can no longer accept aircraft.`,fob.position,time)}}
    // 1-2: fixed speed motion and fuel reserve.
    const strikeLegs=new Map(units.map(unit=>[unit.id,{position:[...unit.position] as Point,waypoint:unit.waypoint,following:unit.mode==='following-route',mode:unit.mode,targetId:unit.targetId}]))
    for(const u of units){if(terminal(u)||u.mode==='dogfighting')continue;const ownAssets=u.friendly?playerAssets:assets;let recoveryField=ownAssets.find(asset=>asset.id===u.recoveryFieldId)
      if((u.friendly||cpuActive)&&u.mode!=='stranded'&&recoveryField&&!isOperationalAirfield(recoveryField)){releaseClaim(u);const alternate=nearestReachableAlternate({playerAssets:ownAssets,squadrons:u.friendly?squadrons:state.cpu!.formations,terrain:state.world.terrain},u.id,u.position,flightRangeFor(u.source)-u.traveled,recoveryField.id,fieldClaims);if(alternate){u.recoveryFieldId=alternate.id;u.diverted=true;u.returnWaypoint=undefined;claim(u,alternate.id);recoveryField=alternate;transition(u,'recovering',time,'recovery-field-unusable');if(u.friendly)add('warning','RECOVERY DIVERSION',`${u.callsign} diverts to ${alternate.name??(alternate.kind==='base'?'HOME BASE':'FORWARD BASE')}.`,u.position,time)}else{u.strandedCenter=[u.position[0]-.35,u.position[1]];u.strandedAngle=0;transition(u,'stranded',time,'no-reachable-recovery');if(u.friendly)add('danger','NO RECOVERY FIELD',`${u.callsign} has no reachable operational recovery field and will be lost at fuel exhaustion.`,u.position,time)}}
      const home=recoveryField?.position??(u.friendly?base:enemyBase)
      if(cpuActive&&!u.friendly&&u.mode!=='stranded'&&!recoveryField){u.strandedCenter=[u.position[0]-.35,u.position[1]];u.strandedAngle=0;transition(u,'stranded',time,'no-reachable-recovery')}
      if(u.mode==='stranded'){const step=flightSpeedFor(u.source)*TICK_SECONDS;const radius=.35,center=u.strandedCenter??u.position,angle=(u.strandedAngle??0)+step/radius;const next:[number,number]=[center[0]+Math.cos(angle)*radius,center[1]+Math.sin(angle)*radius];const fuelUsed=segmentFuelCost(u.position,next,state.world.terrain);if(flightRangeFor(u.source)-u.traveled<=fuelUsed+.001){u.traveled=flightRangeFor(u.source);u.aircraft=0;u.strength=0;releaseClaim(u);transition(u,'destroyed',time,'fuel-exhaustion');if(u.friendly)add('danger','FORMATION LOST',`${u.callsign} exhausts its fuel without a usable recovery field.`,u.position,time);continue}u.strandedAngle=angle;u.facing=facingAfterMove(u.position,next,u.facing);u.position=next;u.traveled+=fuelUsed;continue}
      let destination:Point=u.position
      const protectedFlight=(u.friendly||cpuActive)&&(u.source as Squadron).mission==='defensive-cap'&&(u.source as Squadron).protectedTargetId?byId.get((u.source as Squadron).protectedTargetId!):undefined
      if(u.mode==='following-route'&&u.plannedReturnStart!==undefined&&u.waypoint>=u.plannedReturnStart)beginRecovery(u,time,'route-complete')
      if(protectedFlight&&(terminal(protectedFlight)||protectedFlight.mode==='recovering')){beginRecovery(u,time,'protected-flight-ended');if(!u.protectOrderEnded){u.protectOrderEnded=true;const disposition=protectedFlight.mode==='destroyed'?'is destroyed':protectedFlight.mode==='recovering'?'turns for recovery':protectedFlight.mode==='recovered'?'lands':'becomes unavailable';if(u.friendly)add(protectedFlight.mode==='destroyed'?'warning':'friendly','PROTECT ORDER ENDS',`${u.callsign} leaves escort as ${protectedFlight.callsign} ${disposition}.`,u.position,time)}}
      if(u.mode==='following-route'&&protectedFlight&&!terminal(protectedFlight)&&protectedFlight.mode!=='recovering')destination=protectedFlight.position
      else if(u.mode==='following-route')destination=u.route[u.waypoint]; else if(u.mode==='recovering')destination=u.returnWaypoint===undefined?home:u.route[u.returnWaypoint]??home; else if(u.mode==='intercepting')destination=u.intercept?.aim??u.position
      else if(u.mode==='attacking-recon'){const target=u.targetId?byId.get(u.targetId):undefined;destination=(target?.position??home) as never}
      if(!destination){beginRecovery(u,time,'route-complete');continue}
      const interceptSpeed=u.mode==='intercepting'?u.intercept?.speed:undefined
      const step=(interceptSpeed??flightSpeedFor(u.source))*TICK_SECONDS
      const next=point(u.position,destination,step)
      const edgeHit=intersectMovementWithWorld(u.position,next,movementBounds)
      const movementPoint=edgeHit?.point??next
      const fuelUsed=segmentFuelCost(u.position,movementPoint,state.world.terrain)
      if((u.friendly||cpuActive)&&u.mode!=='recovering'){
        const onPatrolCircuit=u.mode==='following-route'&&u.loopStart!==undefined&&u.waypoint>=u.loopStart
        const returnStart=u.plannedReturnStart,returnFuel=u.plannedPatrolReturnFuel
        const recoveryFuel=onPatrolCircuit&&returnStart!==undefined&&returnFuel!==undefined
          ?segmentFuelCost(movementPoint,u.route[returnStart],state.world.terrain)+returnFuel
          :segmentFuelCost(movementPoint,home,state.world.terrain)
        if(u.traveled+fuelUsed+recoveryFuel>flightRangeFor(u.source)+.001){beginRecovery(u,time,'fuel-reserve');continue}
      }
      if((u.friendly||cpuActive)&&u.mode==='recovering'&&u.traveled+fuelUsed>flightRangeFor(u.source)+.001){u.traveled=flightRangeFor(u.source);u.aircraft=0;u.strength=0;releaseClaim(u);transition(u,'destroyed',time,'fuel-exhaustion');if(u.friendly)add('danger','FORMATION LOST',`${u.callsign} exhausts its fuel before reaching recovery.`,u.position,time);continue}
      if(edgeHit){u.facing=facingAfterMove(u.position,edgeHit.point,u.facing);u.position=edgeHit.point;u.traveled+=fuelUsed;if(u.mode==='following-route')u.waypoint++;else if(u.mode==='recovering'&&u.returnWaypoint!==undefined&&u.returnWaypoint<u.route.length-1)u.returnWaypoint++;continue}
      u.facing=facingAfterMove(u.position,next,u.facing);u.position=next;u.traveled+=fuelUsed
      if(distance(u.position,destination)<(u.loopStart!==undefined?1e-9:.03)){
        u.facing=facingAfterMove(u.position,destination,u.facing)
        u.position=[...destination]
        if(u.mode==='following-route'&&(!protectedFlight||terminal(protectedFlight)||protectedFlight.mode==='recovering')){
          u.waypoint++
          if(u.waypoint>=(u.plannedReturnStart??u.route.length)){
            if(u.loopStart!==undefined)u.waypoint=u.loopStart+1
            else {
              const order=u.source as Squadron
              const target=order.mission==='base-strike'?strikeReport(u,order.strikeTargetId):undefined
              const strikeStillPossible=!!target&&!u.strikeLaunched&&distance(u.position,target.position)<=BASE_STRIKE_RANGE+.001
              if(!strikeStillPossible)beginRecovery(u,time,'route-complete')
            }
          }
        }else if(u.mode==='recovering'){
        if(u.returnWaypoint!==undefined&&u.returnWaypoint<u.route.length-1)u.returnWaypoint++
        else transition(u,'recovered',time,'home-reached')
      }}
    }
    for(const unit of units)if(unit.friendly||cpuActive){const squadron=unit.source as Squadron;unit.protectedPosition=squadron.protectedTargetId?byId.get(squadron.protectedTargetId)?.position:squadron.protectedPoint}
    // Select shots before applying damage so both fighters can fire on the same pass.
    const airborne = units.filter(unit => !terminal(unit)).sort((a,b) => a.id.localeCompare(b.id))
    const flybyShots = airborne.flatMap(attacker => {
      if (!['fighter','bomber'].includes(attacker.role) || attacker.mode === 'stranded') return []
      const returning = attacker.mode === 'recovering'
      return airborne.flatMap(target => {
        if (target.friendly === attacker.friendly || (!returning && !(['fighter','bomber'].includes(target.role) && target.mode === 'recovering'))) return []
        const key = `${attacker.id}:${target.id}`
        if (returnShots.has(key)) return []
        const pass = closestMovingPass(strikeLegs.get(attacker.id)?.position ?? attacker.position, attacker.position,
          strikeLegs.get(target.id)?.position ?? target.position, target.position)
        if (pass.distance > FIGHTER_MERGE_RANGE) return []
        returnShots.add(key)
        return [{ attacker, target, pass, returning }]
      })
    })
    for (const { attacker, target, pass, returning } of flybyShots) {
      const hit = rand(roll++) < (attacker.role==='bomber'?.35:.48)
      const amount = hit ? Math.min(target.strength, attacker.role==='bomber'?6:Math.round(6 + rand(roll++) * 7)) : 0
      if (amount > 0) damage(target, amount)
      const id = `flyby-${state.round}-${attacker.id}-${target.id}`
      if (amount > 0 && target.strength <= 0) {
        target.aircraft = 0
        transition(target,'destroyed',time,'return-fire')
        add(target.friendly?'danger':'friendly',target.friendly?'AIRCRAFT LOST':'ENEMY AIRCRAFT LOST',
          `${target.callsign} is destroyed by ${attacker.callsign}'s passing fire.`,pass.b,time)
      }
      const exchange: CombatExchange = { id, time, attackerId: attacker.id, defenderId: target.id, weapon: 'gun',
        damage: amount, moraleDamage: hit ? 4 : 0, hit, position: pass.b, targetStrength: target.strength, targetMorale: target.morale }
      effects.push({ id: `weapon-${id}`, kind: 'gun', sourceId: attacker.id, targetId: target.id, start: time, end: time,
        from: pass.a, to: pass.b, hit, damage: amount })
      sequences.push({ id, kind: 'flyby', participantIds: [attacker.id,target.id], location: pass.a, start: time, end: time,
        exchanges: [exchange], finalDisposition: {
          [attacker.id]: attacker.mode === 'destroyed' ? 'destroyed' : returning ? 'rtb' : 'enroute',
          [target.id]: target.mode === 'destroyed' ? 'destroyed' : target.mode === 'recovering' ? 'rtb' : 'enroute',
        } })
      add(attacker.friendly?'friendly':'danger','RETURN FIRE',
        `${attacker.callsign} fires a gun burst at ${target.callsign} ${returning ? 'while continuing home' : 'as it passes'}.`,pass.a,time)
    }
    // 3: contacts. An operational friendly radar distributes every track it
    // detects to friendly formations; hostile radar never publishes tracks to
    // the player.
    const current=new Map<string,AirContact[]>(),radarTargets=new Set<string>()
    const hostiles=units.filter(unit=>!unit.friendly&&!terminal(unit))
    currentContactKeys.clear()
    // Ground sensors publish their own tracks even with every friendly grounded.
    for(const radar of playerAssets.filter(asset=>asset.kind==='radar'&&asset.health>0&&asset.operational!==false))for(const enemy of hostiles){
      const detected=distance(radar.position,enemy.position)<=radarRange(radar)
      contact(radar.id,enemy.id,'radar',enemy.position,detected,time)
      if(detected)radarTargets.add(enemy.id)
    }
    for(const friendly of units.filter(unit=>unit.friendly&&!terminal(unit))){
      const seen:AirContact[]=[]
      for(const enemy of hostiles){
        const visual=distance(friendly.position,enemy.position)<=effectiveSensorRange(friendly.source as Squadron)
        contact(friendly.id,enemy.id,'visual',enemy.position,visual,time)
        if(visual)seen.push({target:enemy,source:'visual'})
        const radarDetected=radarTargets.has(enemy.id)
        contact(friendly.id,enemy.id,'radar',enemy.position,radarDetected,time)
        if(radarDetected)seen.push({target:enemy,source:'radar'})
      }
      current.set(friendly.id,seen)
    }
    if(cpuActive)for(const target of units.filter(u=>u.friendly&&!terminal(u))){const radars=assets.filter(a=>a.kind==='radar'&&a.health>0&&a.operational!==false&&distance(a.position,target.position)<=radarRange(a));for(const radar of radars)opponentContact(radar.id,target.id,'radar',target.position,true,time);if(radars.length){const receipt={...approach(target.position,'unknown','radar',time),trackId:cpuTrackId(target.id)};cpuApproaches.set(`${target.id}:${receipt.position}`,receipt)}}
    if(cpuActive)for(const observer of units.filter(unit=>!unit.friendly&&!terminal(unit))){
      const seen:AirContact[]=[]
      for(const target of units.filter(unit=>unit.friendly&&!terminal(unit))){
        const visual=distance(observer.position,target.position)<=effectiveSensorRange(observer.source as Squadron)
        opponentContact(observer.id,target.id,'visual',target.position,visual,time)
        if(visual){seen.push({target,source:'visual'});const history=cpuTraffic.get(observer.id)??new Map<string,CpuTraffic>();const receipt={...approach(target.position,target.role,'visual',time),trackId:cpuTrackId(target.id),identity:target.callsign,strength:target.strength,aircraft:target.aircraft};history.set(`${target.id}:${receipt.position}`,receipt);cpuTraffic.set(observer.id,history)}
        const radarDetected=assets.some(asset=>asset.kind==='radar'&&asset.health>0&&asset.operational!==false&&distance(asset.position,target.position)<=radarRange(asset))
        opponentContact(observer.id,target.id,'radar',target.position,radarDetected,time)
        if(radarDetected)seen.push({target,source:'radar'})
      }
      current.set(observer.id,seen)
    }
    for(const [key,interval] of openOpponentContacts)if(!currentOpponentContactKeys.has(key)){interval.end=time-TICK_SECONDS;openOpponentContacts.delete(key)}
    // Do not leave an observer's last contact live after it lands or is lost.
    for(const key of openContacts.keys())if(!currentContactKeys.has(key))openContacts.delete(key)
    // 4-5: shared reaction priority, pursuit, and direct combat. A formation
    // may belong to only one engagement; independent pairs can fight at once.
    const engagedUnitIds=()=>new Set(activeEngagements.flatMap(engagement=>engagement.participants.map(participant=>participant.id)))
    const evaluateReaction=(u:SimUnit)=>{
      if(terminal(u))return
      const seen=current.get(u.id)??[]
      const hostileVisual=seen.find(x=>x.source==='visual'&&x.target.role==='fighter')
      if(u.role==='recon'&&hostileVisual)reconThreat(u,'fighter-contact',hostileVisual.target.id,time)
      if(engagedUnitIds().has(u.id)||u.mode==='stranded')return
      const ownAssets=u.friendly?playerAssets:assets
      const ownHome=u.friendly?base:enemyBase
      const recovery=ownAssets.find(asset=>asset.id===u.recoveryFieldId)?.position??ownHome
      const order=u.source as Squadron
      const protectedPosition=order.protectedTargetId?byId.get(order.protectedTargetId)?.position:order.protectedPoint
      const gunPassSpent=(targetId:string)=>returnShots.has(`${u.id}:${targetId}`)
      const choice=(u.friendly||cpuActive)&&u.mode!=='recovering'
        ?selectAirTarget(u,seen.filter(contact=>!gunPassSpent(contact.target.id)),recovery,ownHome,protectedPosition):undefined
      const decision=decideReaction({destroyed:u.mode==='destroyed',inDirectCombat:false,recoveryCommanded:!!u.recoveryCommanded,recoveryRequired:u.mode==='recovering',actionableTargetId:choice?.target.id,missionAvailable:u.waypoint<u.route.length})
      if(decision.state==='recovering'){if(u.mode!=='recovering')transition(u,'recovering',time,decision.reason);return}
      if(decision.state==='intercept'&&choice){
        const tracked=previousAirContacts.get(u.id)?.some(contact=>contact.target.id===choice.target.id)
        u.intercept=interceptManeuver(u,choice,tracked?strikeLegs.get(choice.target.id)?.position:undefined,recovery,protectedPosition)
        if(u.mode!=='intercepting'||u.targetId!==choice.target.id){
          transition(u,'intercepting',time,choice.source==='visual'?'visual-contact-in-responsibility':'radar-contact-in-responsibility',choice.target.id,choice.source)
          plans.push({squadronId:u.id,targetId:choice.target.id,start:time,end:time,source:choice.source,outcome:'merge'})
          if(u.friendly)add('friendly','FIGHTER INTERCEPT',`${u.callsign} diverts to intercept a ${choice.source} contact.`,u.position,time)
        }
        return
      }
      if(decision.state==='mission'&&u.mode!=='following-route'){
        const wasIntercepting=u.mode==='intercepting'
        const contact=wasIntercepting?seen.find(item=>item.target.id===u.targetId&&!terminal(item.target)):undefined
        const passComplete=wasIntercepting&&u.targetId!==undefined&&gunPassSpent(u.targetId)
        const missionBreak=contact&&!mayContinueMissionPursuit(order,contact.target.position,protectedPosition,contact.source)
        transition(u,'following-route',time,passComplete?'gun-pass-complete':missionBreak?'mission-pursuit-limit':decision.reason)
        if(passComplete&&u.friendly){
          add('friendly','FIGHTER INTERCEPT ENDS',`${u.callsign} completes its gun pass and resumes its patrol.`,u.position,time)
        }else if(missionBreak&&u.friendly){
          const protecting=order.mission==='defensive-cap'
          add('friendly',protecting?'PROTECT BREAKS PURSUIT':'PATROL BREAKS PURSUIT',
            `${u.callsign} breaks off at the ${protecting?'cover ring':'radar corridor'} and resumes its patrol.`,u.position,time)
        }else if(wasIntercepting&&u.friendly){
          const detail=contact?'can no longer reach the contact with enough fuel to return':'loses the current contact'
          add('warning',contact?'FIGHTER INTERCEPT ENDS':'FIGHTER TRACK LOST',`${u.callsign} ${detail} and resumes its patrol.`,u.position,time)
        }
      }
    }
    for(const u of units.filter(u=>!terminal(u)))evaluateReaction(u)

    // Direct fighter contact outranks pursuit. Close opposing fighters create a
    // dogfight even when one was chasing recon; that pursuit is ended and is
    // never silently resumed from historical state.
    const fighterPairs: Array<[SimUnit,SimUnit]>=[];const livingFighters=units.filter(unit=>['fighter','bomber'].includes(unit.role)&&!terminal(unit))
    for(let left=0;left<livingFighters.length;left++)for(let right=left+1;right<livingFighters.length;right++){const a=livingFighters[left],b=livingFighters[right];if(a.mode!=='recovering'&&b.mode!=='recovering'&&a.mode!=='stranded'&&b.mode!=='stranded'&&a.friendly!==b.friendly&&distance(a.position,b.position)<=FIGHTER_MERGE_RANGE)fighterPairs.push([a,b])}
    const activeDogfightFor=(fighter:SimUnit)=>activeEngagements.find(engagement=>engagement.kind==='dogfight'&&engagement.participants.includes(fighter))
    const interruptPursuit=(fighter:SimUnit)=>{const pursuit=activeEngagements.find(engagement=>engagement.kind==='pursuit'&&engagement.attacker.id===fighter.id);if(!pursuit)return;activeEngagements=activeEngagements.filter(item=>item!==pursuit);if(!terminal(pursuit.attacker))transition(pursuit.attacker,'following-route',time,'pursuit-interrupted-by-combat');sequences.push({id:pursuit.id,kind:'pursuit',participantIds:[pursuit.attacker.id,pursuit.target.id],location:pursuit.location,start:pursuit.start,end:time,exchanges:pursuit.exchanges,finalDisposition:{[pursuit.attacker.id]:terminal(pursuit.attacker)?'destroyed':'enroute',[pursuit.target.id]:terminal(pursuit.target)?'destroyed':pursuit.target.mode==='recovering'?'rtb':'enroute'}});effects.push(...pursuit.effects);add('warning','PURSUIT INTERRUPTED',`${fighter.callsign} breaks from ${pursuit.target.callsign} to answer direct fighter contact.`,fighter.position,time)}

    // Join close contacts before opening another fight. Repeat because a new joiner
    // can bring another opposing formation into range of the same engagement.
    const nearestPairs=[...fighterPairs].sort(([a,b],[c,d])=>distance(a.position,b.position)-distance(c.position,d.position)||a.id.localeCompare(c.id)||b.id.localeCompare(d.id))
    const joinNearbyFighters = () => {
      let joined: boolean
      do {
        joined = false
        for (const [a,b] of nearestPairs) {
          const left = activeDogfightFor(a), right = activeDogfightFor(b)
          if (Boolean(left) === Boolean(right)) continue
          const engagement = left ?? right
          if (!engagement) continue
          const [joiner,target] = left ? [b,a] : [a,b]
          interruptPursuit(joiner)
          if (!engagedUnitIds().has(joiner.id) && joinDogfightEngagement(engagement,joiner,target,time,transition,add)) joined = true
        }
      } while (joined)
    }
    joinNearbyFighters()
    // An intercept acquired on the same tick as direct contact has not flown a chase.
    const wasPursuing = (fighter:SimUnit, target:SimUnit) => {
      const previous = strikeLegs.get(fighter.id)
      return previous?.mode === 'intercepting' && previous.targetId === target.id
        && fighter.mode === 'intercepting' && fighter.targetId === target.id
    }
    for(const [a,b] of fighterPairs){
      if(activeDogfightFor(a)||activeDogfightFor(b))continue
      interruptPursuit(a)
      interruptPursuit(b)
      if(engagedUnitIds().has(a.id)||engagedUnitIds().has(b.id))continue
      const aPursuing = wasPursuing(a,b), bPursuing = wasPursuing(b,a)
      const openingPursuerId = aPursuing === bPursuing ? undefined : aPursuing ? a.id : b.id
      const started=createActiveEngagement(`dogfight-${state.round}-${engagementSerial++}`,'dogfight',a,b,time,transition,add,openingPursuerId)
      if(started){
        activeEngagements.push(started)
        joinNearbyFighters()
      }
    }

    // Voluntary friendly pursuit and unavoidable hostile visual pursuit use
    // the same bounded engagement, but remain independently controllable.
    for(const attacker of units.filter(u=>u.role==='fighter'&&!terminal(u))){if(engagedUnitIds().has(attacker.id))continue;let target:SimUnit|undefined
      if(attacker.mode==='intercepting')target=attacker.targetId?byId.get(attacker.targetId):undefined
      else if(!attacker.friendly&&!cpuActive)target=units.filter(unit=>unit.friendly&&unit.role==='recon'&&!terminal(unit)&&!engagedUnitIds().has(unit.id)&&distance(attacker.position,unit.position)<=FIGHTER_MERGE_RANGE).sort((a,b)=>distance(attacker.position,a.position)-distance(attacker.position,b.position)||a.id.localeCompare(b.id))[0]
      if(!target||target.role!=='recon'||engagedUnitIds().has(target.id))continue;const started=createActiveEngagement(`pursuit-${state.round}-${engagementSerial++}`,'pursuit',attacker,target,time,transition,add);if(started)activeEngagements.push(started)
    }
    const launchStrike=(source:SimUnit,target:Asset,kind:WeaponKind,releasePoint:Point=source.position,payloadIndex?:number)=>{
      const report = strikeReport(source, target.id)
      const aim = target.kind === 'aaa' && report ? report.position : target.position
      const hit = sameSitePosition(aim, target.position)
      if (hit && target.health <= 0) return
      if(kind==='bomb'){source.bombReleased??=new Set();if(payloadIndex!==undefined)source.bombReleased.add(payloadIndex)}else source.strikeLaunched=true
      const order=source.source as Squadron
      const amount=hit?groundAttackDamage(order,target.kind,source.strength):0,suffix=payloadIndex===undefined?'':`-${payloadIndex}`
      const plannedTarget=(source.friendly?state.enemyAssets:state.playerAssets).find(asset=>asset.id===target.id)
      const planStrength=groundAttackStrength(order)
      const strikeAssessment={planStrength,planAircraft:order.aircraft,
        planDamage:groundAttackDamage(order,target.kind,planStrength),planTargetHealth:plannedTarget?.health??target.health,
        releaseStrength:source.strength,releaseAircraft:source.aircraft}
      const effect=weapon(`strike-${state.round}-${source.id}${suffix}`,kind,source.id,target.id,time,releasePoint,aim,hit,amount)
      effects.push(effect)
      if(hit&&cpuActive&&!source.friendly)cpuStrikeReleases.push({sourceId:source.id,targetId:target.id,damage:amount,releasedAt:time})
      const exchange:CombatExchange={id:`strike-${state.round}-${source.id}${suffix}`,time,attackerId:source.id,defenderId:target.id,weapon:kind,damage:amount,moraleDamage:0,hit,position:[...aim],targetStrength:hit?target.health:report?.health??0,targetMorale:0,strikeAssessment}
      pendingImpacts.push({effect,impactTime:effect.end,exchange})
      add(source.friendly?'friendly':'danger',kind==='bomb'?'BOMB RELEASED':source.friendly?'GROUND STRIKE LAUNCHED':'ENEMY STRIKE INBOUND',kind==='bomb'?`${source.callsign} releases a bomb against ${target.name??target.kind.toUpperCase()}.`:`${source.callsign} releases an air-to-ground missile.`,source.friendly?source.position:undefined,time)
    }
    for(const unit of units){
      const previous=strikeLegs.get(unit.id)
      if(terminal(unit)||!previous?.following)continue
      const followingLeg=previous.position
      if(unit.role==='fighter'&&!unit.strikeLaunched&&unit.mode==='following-route'&&!engagedUnitIds().has(unit.id)){
        if(unit.friendly||cpuActive){
          const order=unit.source as Squadron, target=(unit.friendly?assets:playerAssets).find(asset=>asset.id===order.strikeTargetId)
          const report=strikeReport(unit,order.strikeTargetId), release=order.route.at(-1)
          const aim=target?.kind==='aaa'?report?.position:target?.position
          if(order.mission==='base-strike'&&target&&aim&&release&&closestSegmentDistance(followingLeg,unit.position,release)<=.04
            &&distance(release,aim)<=BASE_STRIKE_RANGE+.001)launchStrike(unit,target,'air-to-ground-missile',release)
        }
        else if(isCampaign(state)&&state.baseExposure>=ENEMY_TARGETING_THRESHOLD&&closestSegmentDistance(followingLeg,unit.position,base)<=BASE_STRIKE_RANGE+.001){const home=playerAssets.find(asset=>asset.kind==='base');if(home&&home.health>0)launchStrike(unit,home,'air-to-ground-missile',closestPointOnSegment(followingLeg,unit.position,base))}
      }
      if(unit.role!=='bomber')continue
      const order=unit.source as Squadron
      if(order.mission!=='bomb')continue
      const targets=unit.friendly?assets:playerAssets
      for(const assignment of order.bombingTargets??[]){
        if(unit.bombReleased?.has(assignment.routeIndex))continue
        const anchor=order.route[assignment.routeIndex],target=targets.find(asset=>asset.id===assignment.targetId)
        if(!anchor||!target)continue
        const completedFinalWaypoint=unit.mode==='recovering'&&unit.waypoint>previous.waypoint&&unit.waypoint>=(unit.plannedReturnStart??unit.route.length)
        const outboundAnchor=previous.following&&(unit.mode==='following-route'||completedFinalWaypoint)&&previous.waypoint===assignment.routeIndex&&assignment.routeIndex<(unit.plannedReturnStart??unit.route.length)
        const crossedAnchor=outboundAnchor&&closestSegmentDistance(followingLeg,unit.position,anchor)<=.04
        const passedAnchor=previous.waypoint>assignment.routeIndex||(!previous.following&&unit.waypoint>=assignment.routeIndex)
        if(!crossedAnchor){
          if(passedAnchor||unit.mode==='recovering'||unit.mode==='recovered'||unit.mode==='destroyed'||unit.mode==='stranded'||unit.mode==='trapped'||unit.mode==='grounded'){unit.bombReleased?.add(assignment.routeIndex);add('warning','BOMB RELEASE MISSED',`${unit.callsign} passed or abandoned the release window for ${target.name??target.kind.toUpperCase()}.`,unit.friendly?unit.position:undefined,time)}
          continue
        }
        if(!outboundAnchor||engagedUnitIds().has(unit.id)){unit.bombReleased?.add(assignment.routeIndex);add('warning','BOMB RELEASE MISSED',`${unit.callsign} crossed the release window for ${target.name??target.kind.toUpperCase()} while unable to release.`,unit.friendly?unit.position:undefined,time);continue}
        const aim=target.kind==='aaa'?strikeReport(unit,target.id)?.position:target.position
        if(!aim)continue
        if(target.health<=0&&sameSitePosition(aim,target.position)){unit.bombReleased?.add(assignment.routeIndex);add('warning','BOMB TARGET DESTROYED',`${target.name??target.kind.toUpperCase()} was destroyed before ${unit.callsign} reached its release point.`,unit.friendly?unit.position:undefined,time);continue}
        const releasePoint=closestPointOnSegment(followingLeg,unit.position,aim)
        // The anchor tolerance can trigger a tick before arrival. Keep the
        // release pending until the bomber actually passes the waypoint.
        if(distance(releasePoint,aim)<=2.001)launchStrike(unit,target,'bomb',releasePoint,assignment.routeIndex)
        else if(unit.waypoint>assignment.routeIndex){unit.bombReleased?.add(assignment.routeIndex);add('warning','BOMB RELEASE MISSED',`${unit.callsign} passed outside the delivery range for ${target.name??target.kind.toUpperCase()}.`,unit.friendly?unit.position:undefined,time)}
      }
    }
    for(const unit of units.filter(item=>item.role==='bomber'&&(item.source as Squadron).mission==='bomb')){
      const order=unit.source as Squadron,previous=strikeLegs.get(unit.id),targets=unit.friendly?assets:playerAssets
      for(const assignment of order.bombingTargets??[]){
        if(unit.bombReleased?.has(assignment.routeIndex))continue
        const target=targets.find(asset=>asset.id===assignment.targetId)
        if(!target)continue
        if(unit.waypoint>assignment.routeIndex||(!previous?.following&&['recovering','recovered','destroyed','stranded','trapped','grounded'].includes(unit.mode))){
          unit.bombReleased?.add(assignment.routeIndex)
          add('warning','BOMB RELEASE MISSED',`${unit.callsign} did not release against ${target.name??target.kind.toUpperCase()} before leaving its outbound Bomb route.`,unit.friendly?unit.position:undefined,time)
        }
      }
    }
    // 6-7: tick-level defense launches; damage resolves through queued impacts.
    for(const [sites,hostile] of [[assets,true],[playerAssets,false]] as const)for(const asset of sites){
      if(asset.kind!=='sam'&&asset.kind!=='aaa')continue
      const profile=effectiveDefenseProfile(asset,sites);if(!profile)continue
      for(const target of units.filter(u=>!terminal(u)&&u.friendly===hostile).sort((a,b)=>distance(asset.position,a.position)-distance(asset.position,b.position)||a.id.localeCompare(b.id))){
        const separation=distance(asset.position,target.position),key=`${asset.id}:${target.id}`
        if(!profile.coverage.some(circle=>inCoverageCircle(target.position,circle)))continue
        if(asset.kind==='sam'){
          const status=samStatusAt(asset.id,effects,time,asset)
          if(status.remaining===0||status.cooldown>.000001)continue
          // Older campaigns can already have more batteries than the construction limit.
          const incoming = pendingImpacts.filter(({effect}) => effect.kind === 'sam' && effect.targetId === target.id).length
          if(incoming >= SAM_DEPLOYMENT_LIMIT)continue
        }
        else {if(fired.has(key))continue;fired.add(key)}
        if(target.role==='recon')reconThreat(target,asset.kind==='sam'?'sam-launch':'aaa-launch',asset.id,time)
        const kind:WeaponKind=asset.kind,shots=profile.burstShots
        for(let shot=0;shot<shots;shot++){
          const start=time+shot*AAA_BURST_INTERVAL,hit=rand(roll++)<profile.hitChance,amount=hit?kind==='sam'?profile.damage:Math.round(profile.damage-3+rand(roll++)*6):0,effect:WeaponEffect={id:`weapon-${effects.length}`,kind,sourceId:asset.id,targetId:target.id,start,end:start+(kind==='sam'?SAM_FLIGHT_SECONDS:AAA_FLIGHT_SECONDS),from:[...asset.position],to:kind==='aaa'?[target.position[0]+(rand(roll++)-.5)*.55,target.position[1]+(rand(roll++)-.5)*.55]:[...target.position],hit,damage:amount}
          effects.push(effect)
          const exchange:CombatExchange={id:`defense-${effects.length}`,time:effect.end,attackerId:asset.id,defenderId:target.id,weapon:kind,damage:amount,moraleDamage:hit?(kind==='sam'?amount*.45:8):0,hit,position:[...target.position],targetStrength:target.strength,targetMorale:target.morale}
          pendingImpacts.push({effect,impactTime:effect.end,exchange})
        }
        const extended=!hostile&&separation>profile.baseRange+1e-9
        const movedAaa=hostile&&kind==='aaa'&&asset.lastObservedPosition&&!sameSitePosition(asset.lastObservedPosition,asset.position)
        const sourceObserved=!movedAaa||units.some(observer=>observer.friendly&&!terminal(observer)&&
          distance(observer.position,asset.position)<=siteObservationRange(observer.role,asset,observer.source))
        add('warning',kind==='sam'?'SAM LAUNCH':'AAA FIRING',kind==='sam'?`SAM site fires on ${target.callsign}${extended?' with radar guidance':''}; missile impact is pending.`:`AAA site opens a tracer burst on ${target.callsign}${extended?' at radar-extended range':''}; impacts are pending.`,sourceObserved?asset.position:undefined,time)
      }
    }
    // Every damage source updates strength first; this single conversion keeps the aircraft-pip model authoritative.
    for(const unit of units)if(unit.mode!=='dogfighting')unit.aircraft=aircraftFor(unit.strength,unit.maxAircraft)
    const nextEngagements:ActiveEngagement[]=[];const released:SimUnit[]=[]
    for(const engagement of activeEngagements.sort((a,b)=>a.id.localeCompare(b.id))){const update=updateAirEngagement(engagement,time,roll,state.round,sequences.length,transition,add,impact=>pendingImpacts.push(impact));roll=update.roll;if(update.active)nextEngagements.push(update.active);if(update.sequence)sequences.push(update.sequence);effects.push(...update.effects);released.push(...update.released)}
    activeEngagements=nextEngagements
    // Reassess released aircraft from current contacts and explicit commands;
    // no pre-combat target or pursuit intent survives this point.
    for(const unit of released.sort((a,b)=>a.id.localeCompare(b.id)))evaluateReaction(unit)
    previousAirContacts=current
    for(const unit of units.filter(unit=>unit.mode==='destroyed'))releaseClaim(unit)
    for (const observer of units) {
      if (terminal(observer)) continue
      const opposingSites = observer.friendly ? assets : isCampaign(state) ? playerAssets : []
      for (const asset of opposingSites) {
        const separation = distance(observer.position, asset.position)
        if (separation > siteObservationRange(observer.role, asset, observer.source)) continue
        observer.observed.add(asset.id)
        if (observer.role === 'recon' && observer.source.upgrades?.includes('survey-pod') && isDefenseSite(asset)) {
          const surveys = defenseSurveysByObserver.get(observer.id) ?? new Map<string, DefenseSurvey>()
          if (!surveys.has(asset.id)) {
            const survey = surveyDefense(asset, opposingSites, state.round)
            if (survey) {
              surveys.set(asset.id, survey)
              defenseSurveysByObserver.set(observer.id, surveys)
            }
          }
        }
        if (recordOpponentView) recordGroundSighting(asset, observer.friendly ? 0 : 1, time)
        else if (observer.friendly) recordObservation(observer, asset, separation, time)
        if (cpuActive && !observer.friendly) {
          const reports = cpuSites.get(observer.id) ?? new Map<string, CpuSiteReport>()
          reports.set(asset.id, cpuReportAt({ ...asset, upgrades: undefined }, state.round, time))
          cpuSites.set(observer.id, reports)
        }
      }
    }
    record(time)
    if(time>=22&&units.every(terminal)&&activeEngagements.length===0&&pendingImpacts.length===0)break
    if(time>=60&&!units.some(unit=>unit.mode==='stranded')&&pendingImpacts.length===0)break
    pendingCommands=yield liveResult(time)
  }
  const duration=Math.min(MAX_EXECUTION_SECONDS,units.reduce((m,u)=>Math.max(m,u.frames.at(-1)?.time??0),22));for(const x of openContacts.values())x.end=duration;for(const x of openOpponentContacts.values())x.end=duration;for(const x of openBehavior.values())x.end=duration
  for(const unit of units.filter(item=>item.friendly&&(item.source as Squadron).mission==='base-strike'&&(item.source as Squadron).sortieOrdered!==false&&!item.strikeLaunched)){
    const reason=validateGroundStrikeOrder(simulationState,unit.source as Squadron)??(unit.mode==='destroyed'?'FORMATION LOST BEFORE RELEASE':unit.mode==='trapped'?'LAUNCH FIELD UNAVAILABLE':'RELEASE WINDOW NOT REACHED')
    add('warning','GROUND STRIKE FAILED',`${unit.callsign}: ${reason}.`,unit.position,duration)
  }
  for(const unit of units.filter(item=>item.role==='bomber'&&(item.source as Squadron).mission==='bomb'&&(item.source as Squadron).sortieOrdered!==false)){
    const order=unit.source as Squadron,targets=unit.friendly?assets:playerAssets
    for(const assignment of order.bombingTargets??[])if(!unit.bombReleased?.has(assignment.routeIndex)){
      const target=targets.find(asset=>asset.id===assignment.targetId)
      const detail=target?.health===0?`${target.name??target.kind.toUpperCase()} was destroyed before its release window.`:unit.mode==='destroyed'?`${unit.callsign} was destroyed before reaching the assigned release window.`:`${unit.callsign} did not reach the assigned release window for ${target?.name??target?.kind.toUpperCase()??'the ground target'}.`
      add('warning','BOMB RELEASE MISSED',detail,unit.friendly?unit.position:undefined,duration)
    }
  }
  for(const flight of flights){const cs=intervals.filter(i=>i.targetId===flight.id);flight.detectionWindows=cs.map(i=>({start:i.start/duration,end:i.end/duration,source:i.source,observer:i.observerId}));flight.identityLearnedAt=cs.find(i=>i.source==='visual')?.start}
  const recoveredRecon=units.filter(u=>u.friendly&&u.role==='recon'&&u.mode==='recovered')
  for (const observation of observations) observation.recovered = byId.get(observation.observerId)?.mode === 'recovered'
  const recoveredCpu=units.filter(unit=>!unit.friendly&&unit.mode==='recovered')
  const recoveredSites = new Map(recoveredCpu.flatMap(unit => [...(cpuSites.get(unit.id)?.values() ?? [])]
    .map(report => ({ report, observerId: unit.id })))
    .sort((a, b) => (a.report.observedAt ?? 0) - (b.report.observedAt ?? 0))
    .map(site => [site.report.id, site]))
  const cpuSurveys = new Map(recoveredCpu.flatMap(unit=>[...(defenseSurveysByObserver.get(unit.id)??[])]))
  for (const {report} of recoveredSites.values()) {
    const survey = cpuSurveys.get(report.id) ?? priorCpuSites.get(report.id)?.defenseSurvey
    if (survey) {
      const prior = priorCpuSites.get(report.id)
      report.defenseSurvey = report.kind==='aaa'&&prior&&!sameSitePosition(prior.position,report.position)&&survey.round!==state.round
        ? {...survey,range:undefined}:survey
      report.upgrades = survey.upgrades
    }
  }
  for (const unit of recoveredRecon) {
    for (const [id, survey] of defenseSurveysByObserver.get(unit.id) ?? []) {
      const asset = assets.find(site => site.id === id)
      if (!asset) continue
      if (foundNewDefenseUpgrade(asset.defenseSurvey, survey)) {
        const detail = `${unit.callsign} surveyed an enemy ${asset.kind.toUpperCase()} upgrade.`
        intelReports.push({ id: `survey-${id}`, kind: 'defense-upgrade', observerId: unit.id, assetId: id, recovered: true, confidence: 90, detail })
        add('friendly', 'DEFENSE UPGRADE SURVEYED', detail, asset.position, duration)
      }
      asset.defenseSurvey = survey
    }
  }
  let cpuReport:import('./cpu/types').CpuRoundReport|undefined=cpuActive?{
    sites:[...recoveredSites.values()].map(site => site.report),
    traffic:[...cpuApproaches.values(),...recoveredCpu.flatMap(unit=>[...(cpuTraffic.get(unit.id)?.values()??[])])],
    recoveredIds:recoveredCpu.map(unit=>unit.id),
    ...(recordOpponentView ? { opponentContacts, groundSightings,
      recoveredFriendlySiteIds: [...new Set(units.filter(unit=>unit.friendly&&unit.mode==='recovered').flatMap(unit=>[...unit.observed]))], siteObservers: Object.fromEntries([...recoveredSites].map(([id, site]) => [id, site.observerId])),
      defenseSurveyObservers: Object.fromEntries(recoveredCpu.flatMap(unit => [...(defenseSurveysByObserver.get(unit.id)?.keys() ?? [])].map(id => [id, unit.id]))) } : {}),
  }:undefined
  if(isCampaign(state)){
    let gained=0
    for(const observer of units.filter(unit=>!unit.friendly&&unit.mode==='recovered')){
      const sawBase=playerAssets.some(asset=>asset.kind==='base'&&observer.observed.has(asset.id))
      const sawDecoy=playerAssets.some(asset=>asset.kind==='decoy'&&asset.health>0&&observer.observed.has(asset.id))
      if(sawBase)gained+=40-(sawDecoy?20:0)
    }
    baseExposure=Math.max(0,Math.min(100,state.baseExposure+gained));baseExposureDelta=baseExposure-state.baseExposure
    if(baseExposureDelta>0)add('warning','ENEMY TARGETING REPORT RECOVERED',`Recovered enemy aircraft observations raise home-base exposure by ${baseExposureDelta}.`,undefined,duration)
  }
  const existingBoundaries=mergeBoundarySegments([],state.discoveredBoundaries??[]),discoveredBoundaries=[...existingBoundaries]
  const allRecoveryOutcomes:FormationRecoveryOutcome[]=units.filter(u=>u.friendly||cpuActive).map(u=>{
    const fuelLoss=u.mode==='stranded'||openBehavior.get(u.id)?.reason==='fuel-exhaustion'
    return {
      formationId:u.id,launchFieldId:u.launchFieldId??'p-base',plannedFieldId:u.plannedFieldId??u.launchFieldId??'p-base',
      actualFieldId:u.trapped||u.mode==='grounded'?u.launchFieldId:u.mode==='recovered'?u.recoveryFieldId:undefined,
      outcome:u.trapped?'trapped':u.mode==='grounded'?'recovered':u.mode==='recovered'?(u.diverted?'diverted':'recovered'):fuelLoss?'lost':'destroyed',
      reason:u.trapped?'launch-field-unusable':u.mode==='grounded'?'not-launched':u.mode==='recovered'?(u.diverted?'recovery-field-diversion':'planned-recovery'):fuelLoss?'fuel-exhaustion':'combat-loss',
    }
  })
  const recoveryOutcomes=allRecoveryOutcomes.filter(o=>squadrons.some(s=>s.id===o.formationId))
  for(const unit of units.filter(unit=>unit.friendly)){
    const squadron=squadrons.find(item=>item.id===unit.id)!
    if(squadron.sortieOrdered===false){squadron.plannedRecoveryFieldId=undefined;continue}
    Object.assign(squadron,{aircraft:unit.aircraft,strength:unit.strength,morale:unit.morale,plannedRecoveryFieldId:undefined,status:unit.trapped?'trapped':unit.mode==='destroyed'?'destroyed':'rtb',...sortieCondition(squadron,!!unit.trapped||unit.mode==='grounded')})
    for(const id of unit.observed){
      const asset=assets.find(site=>site.id===id)!
      const recovered=unit.mode==='recovered', newlyDiscovered=asset.intel==='unknown'
      if(newlyDiscovered)intelReports.push({id:`intel-${unit.id}-${id}`,observerId:unit.id,assetId:id,confidence:90,recovered,detail:`${unit.callsign} ${recovered?'recovered':'did not recover'} observation of ${asset.kind}.`})
      if(recovered){
        asset.confidence=Math.max(90,asset.confidence);asset.intel=levelFor(asset.confidence);asset.hidden=false
        if(newlyDiscovered)add('friendly','INTEL RECOVERED',`${unit.callsign} returns with ${asset.kind.toUpperCase()} coordinates.`,asset.position,duration)
        if(asset.kind==='aaa'){
          if(asset.lastObservedPosition&&!sameSitePosition(asset.lastObservedPosition,asset.position)){
            const detail=`${unit.callsign} returns with updated AAA coordinates.`
            intelReports.push({id:`relocated-${id}`,kind:'site-relocated',observerId:unit.id,assetId:id,confidence:90,recovered:true,detail})
            add('friendly','AAA LOCATION UPDATED',detail,asset.position,duration)
            if(asset.defenseSurvey&&asset.defenseSurvey.round!==state.round)asset.defenseSurvey={...asset.defenseSurvey,range:undefined}
          }
          asset.lastObservedPosition=[...asset.position]
          asset.observedRound=state.round
        }
      }else if(newlyDiscovered)add('danger','INTEL LOST',`${unit.callsign}'s observation did not return.`,undefined,duration)
    }
  }
  playerAssets=applyRecoveryOutcomesToBasing(playerAssets,recoveryOutcomes,squadrons)
  for(const f of flights){const u=byId.get(f.id)!;Object.assign(f,{aircraft:u.aircraft,strength:u.strength,morale:u.morale,status:u.mode==='destroyed'?'destroyed':'rtb',...(cpuActive?sortieCondition(u.source as Squadron,!!u.trapped||u.mode==='grounded'): {})})}
  if(cpuReport)cpuReport={...cpuReport,confirmedKills:deriveFormationAttrition(state.squadrons,squadrons,confirmedDamageTargets(squadrons,sequences)).filter(item=>item.confirmed).reduce((n,item)=>n+item.aircraftLost,0),strikes:cpuStrikeReleases.filter(s=>recoveredCpu.some(u=>u.id===s.sourceId)),recoveryOutcomes:allRecoveryOutcomes.filter(o=>flights.some(f=>f.id===o.formationId)),mappedAreas:recoveredCpu.filter(u=>u.role==='recon').flatMap(u=>sampleRoute(u.frames.map(f=>f.position)))}
  const unresolved=units.some(unit=>!terminal(unit));add('friendly',unresolved?'ROUND TIME CAP':'RECOVERY COMPLETE',unresolved?'Airborne formations retain an unresolved recovery disposition.':'Surviving formations completed recovery.',base,duration);events.sort((a,b)=>a.time-b.time)
  const executionRoutes=Object.fromEntries(units.map(u=>[u.id,u.frames.map(f=>f.position)]));const mappedAreas=recoveredRecon.flatMap(u=>sampleRoute(executionRoutes[u.id])).filter(point=>point[0]>=state.world.bounds.minX&&point[0]<=state.world.bounds.maxX&&point[1]>=state.world.bounds.minZ&&point[1]<=state.world.bounds.maxZ);const confirmedEnemyIds=confirmedDamageTargets(flights,sequences);const friendlyAttrition=deriveFormationAttrition(state.squadrons,squadrons);const enemyAttrition=deriveFormationAttrition(flights.map(flight=>({...flight,aircraft:flight.initialAircraft})),flights,confirmedEnemyIds);const friendlyLosses=friendlyAttrition.reduce((total,item)=>total+item.aircraftLost,0);const enemyLosses=enemyAttrition.filter(item=>item.confirmed).reduce((total,item)=>total+item.aircraftLost,0);const logisticsIncome=deriveLogisticsIncome(state,{enemyLosses,intelReports,assets,combatSequences:sequences});const result:RoundResult={cpuReport,round:state.round,duration,tickSeconds:TICK_SECONDS,unitTracks:units.map(u=>({unitId:u.id,frames:u.frames})),contactIntervals:intervals,behaviorIntervals:behavior,events,squadrons,assets,enemyLosses,friendlyLosses,friendlyAttrition,enemyAttrition,friendlyFormationsDestroyed:friendlyAttrition.filter(item=>item.destroyed).length,enemyFormationsDestroyed:enemyAttrition.filter(item=>item.destroyed&&item.confirmed).length,intelGained:intelReports.filter(x=>x.recovered).map(x=>x.detail),baseDamage,enemyBaseDamage,logisticsIncome,command:Math.min(3,state.command+1),executionRoutes,enemyFlights:flights,defenseCues:[],defensiveAwareness:0,lessons:events.filter(e=>['DOGFIGHT ENDS','CAP BREAKS PURSUIT','FIGHTER TRACK LOST','INTEL RECOVERED','INTEL LOST','RECOVERY DIVERSION','RECON RTB CONDITION','FORMATION LOST'].includes(e.title)).slice(0,4).map(e=>({title:e.title,detail:e.detail,tone:e.tone==='danger'?'danger':e.tone==='warning'?'warning':'friendly'})),playerAssets,reinforcementCalls:[],roundScore:0,baseExposure,baseExposureDelta,combatSequences:sequences,weaponEffects:effects,contactObservations:observations,interceptPlans:plans,intelReports,mappedAreas,discoveredBoundaries,recoveryOutcomes,simulationCommands:commands,threatAlerts};result.roundScore=battleScoreAt(result,Infinity);return result
}

export interface RoundSimulationController {result:RoundResult;complete:boolean;advance:(commands?:SimulationCommand[])=>RoundResult;nextTick:()=>number}
export function createRoundSimulation(state:MatchState, { recordOpponentView = false } = {}):RoundSimulationController{
  const iterator=simulateRoundTicks(state,recordOpponentView);let cursor=iterator.next(),tick=0;const controller:RoundSimulationController={result:cursor.value,complete:cursor.done??false,advance:(next=[])=>{if(!controller.complete){cursor=iterator.next(next);tick+=1;controller.result=cursor.value;controller.complete=cursor.done??false}return controller.result},nextTick:()=>tick+1};return controller
}
export function resolveRound(state:MatchState,commands:SimulationCommand[]=[],options?:{recordOpponentView:boolean}):RoundResult{
  const controller=createRoundSimulation(state,options);while(!controller.complete){const tick=controller.nextTick();controller.advance(commands.filter(command=>command.issuedAtTick===tick))}return controller.result
}

export function applyRound(state:MatchState,result:RoundResult):MatchState{
  if(result.round!==state.round||state.lastResult?.round===result.round)return state
  const playerAssets=result.playerAssets.map(asset=>asset.kind==='base'?{...asset,health:Math.max(0,Math.min(asset.health,state.playerBaseHealth-result.baseDamage))}:asset)
  const enemyAssets=result.assets.map(asset=>asset.kind==='base'?{...asset,health:Math.max(0,Math.min(asset.health,state.enemyBaseHealth-result.enemyBaseDamage))}:asset)
  const home=playerAssets.find(asset=>asset.kind==='base')
  const enemy=enemyAssets.find(asset=>asset.kind==='base')
  const applied={...state,phase:'debrief' as const,aaaMove:undefined,squadrons:result.squadrons,enemyAssets,playerAssets,playerBaseHealth:home?.health??Math.max(0,state.playerBaseHealth-result.baseDamage),enemyBaseHealth:enemy?.health??Math.max(0,state.enemyBaseHealth-result.enemyBaseDamage),baseExposure:result.baseExposure,lastResult:result,command:result.command,campaignScore:state.campaignScore+result.roundScore,seed:state.seed+97,mappedAreas:mergeMappedAreas(state.mappedAreas??[],result.mappedAreas),discoveredBoundaries:mergeBoundarySegments(state.discoveredBoundaries??[],result.discoveredBoundaries??[])}
  return settleCpuRound(settleLogisticsIncome(applied,result),result)
}
export function callReinforcement(result:RoundResult,type:ReinforcementType,time:number,base:Point):RoundResult{if(result.reinforcementCalls.some(call=>call.type===type))return result;const next=structuredClone(result);const option=REINFORCEMENT_OPTIONS[type];const target=next.squadrons.find(s=>s.aircraft<s.maxAircraft);if(type==='replacement-flight'&&!target)return result;if(target&&type==='replacement-flight')target.aircraft=Math.min(target.maxAircraft,target.aircraft+1);const call:ReinforcementCall={id:`reserve-${next.reinforcementCalls.length}`,type,time:Math.min(19,time+.5),scoreCost:option.scoreCost,title:type==='alert-cap'?'ALERT FIGHTERS ARRIVE':'REPLACEMENT FLIGHT INBOUND',detail:type==='alert-cap'?'A reserve fighter pair is ready for the next contact.':`One replacement aircraft ferries into ${target!.callsign}.`,route:[base,[-4,5],base],targetSquadronId:target?.id};next.reinforcementCalls.push(call);next.events.push({id:call.id,time:call.time,tone:'friendly',title:call.title,detail:call.detail,position:base});next.events.sort((a,b)=>a.time-b.time);return next}
export function serviceSquadronCost(sq:Squadron){return sq.damaged>0?2:sq.aircraft<sq.maxAircraft?4:0}
export function repairSquadron(state:MatchState,id:string):MatchState{const target=state.squadrons.find(s=>s.id===id);const cost=target?serviceSquadronCost(target):0;if(!target||cost===0||state.logistics<cost)return state;return {...state,logistics:state.logistics-cost,squadrons:state.squadrons.map(s=>s.id!==id?s:s.damaged>0?{...s,damaged:s.damaged-1,readiness:Math.min(100,s.readiness+14)}:{...s,aircraft:Math.min(s.maxAircraft,s.aircraft+1),strength:Math.min(100,strengthOf(s)+25)})}}
export function rearmSquadron(state:MatchState,id:string):MatchState{return state.logistics<1?state:{...state,logistics:state.logistics-1,squadrons:state.squadrons.map(s=>s.id===id?{...s,ammo:100}:s)}}
export function restoreReadiness(state:MatchState,id:string):MatchState{return state.logistics<1?state:{...state,logistics:state.logistics-1,squadrons:state.squadrons.map(s=>s.id===id?{...s,readiness:Math.min(100,s.readiness+16)}:s)}}
