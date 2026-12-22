import type { Asset, MatchState, MissionId, Point, Role, Squadron, TerrainMap } from './types'
import { flightRangeFor } from './flightRules'
import { BASE_STRIKE_RANGE, groundStrikeTargets, selectedStrikeTarget } from './campaign'
import { formationField, recoveryPath, routeDistanceForBasing } from './forwardBasing'
import { terrainKnownWithin } from './terrain'
import { friendlyTerritoryForAssets } from './territory'
import { groundAttackProfile, MAX_BOMBING_TARGETS } from './strikeRules'

export interface RouteBounds { minX:number; maxX:number; minZ:number; maxZ:number }
export interface RouteTemplateDefinition { id:MissionId; label:string; shortLabel:string; description:string; roles:Role[]; requiresTarget:boolean }
export type RouteAdjustment = 'none' | 'pattern-shrunk' | 'ingress-shortened' | 'ingress-clamped'
export interface RouteGenerationResult { route:Point[]; ingress:Point[]; requestedIngress:Point[]; adjustment:RouteAdjustment }

export const ROUTE_TEMPLATES:RouteTemplateDefinition[]=[
  {id:'base-strike',label:'Ground Strike',shortLabel:'GROUND STRIKE',description:'Choose a confirmed ground target, then edit the ingress and place the strike point inside its six-unit release circle. Avoid voluntary air combat.',roles:['fighter'],requiresTarget:true},
  {id:'bomb',label:'Bomb',shortLabel:'BOMB',description:'Plot up to twelve route points. Tap confirmed sites for releases; map taps add waypoints before the latest release.',roles:['bomber'],requiresTarget:false},
  {id:'transit',label:'Transit',shortLabel:'TRANSIT',description:'Fly to a friendly airfield without diverting to intercept contacts.',roles:['fighter','recon','bomber'],requiresTarget:true},
  {id:'defensive-cap',label:'Protect',shortLabel:'PROTECT',description:'Intercept contacts inside the cover ring. Stay on station until it’s time to refuel, or follow a friendly flight on escort.',roles:['fighter'],requiresTarget:true},
  {id:'forward-patrol',label:'Forward Patrol',shortLabel:'FORWARD PATROL',description:'Chase radar contacts inside the shaded corridor and aircraft you see. Patrol until it’s time to refuel. Shots +10 points; incoming hits +6 points.',roles:['fighter'],requiresTarget:true},
  {id:'search-area',label:'Recon',shortLabel:'RECON',description:'Plot a route to observe enemy sites and map terrain.',roles:['recon'],requiresTarget:true},
]

export const templatesForRole=(role:Role)=>ROUTE_TEMPLATES.filter(template=>template.roles.includes(role))
export const templateFor=(id:MissionId)=>ROUTE_TEMPLATES.find(template=>template.id===id)??ROUTE_TEMPLATES[0]

export function buildGroundStrikeRoute(state:MatchState,squadronId:string,targetId?:string,waypoints:Point[]=[]):Point[]|undefined{
  const squadron=state.squadrons.find(item=>item.id===squadronId),target=selectedStrikeTarget(state,targetId)
  if(!squadron||squadron.role!=='fighter'||squadron.aircraft<=0||!target)return undefined
  const launch=formationField(state.playerAssets,squadron.id)
  if(!launch||launch.health<=0||launch.operational===false)return undefined
  const origin=launch.position,approach=waypoints.slice(0,5),last=approach.at(-1)??origin
  const d=distance(last,target.position),releaseRange=groundAttackProfile(squadron).releaseRange
  const travel=d<=releaseRange?Math.min(.25,d):d-(releaseRange-.1)
  const release:Point=d>.001?[last[0]+(target.position[0]-last[0])*travel/d,last[1]+(target.position[1]-last[1])*travel/d]:[last[0]+.05,last[1]]
  const route:Point[]=[[...origin],...approach,release]
  const terrain=terrainKnownWithin(state.world.terrain,state.mappedAreas,2.65,friendlyTerritoryForAssets(state.world.friendlyTerritory,state.playerAssets))
  return routeDistanceForBasing([...route,origin],terrain)<=flightRangeFor(squadron)+.001?route:undefined
}

/** Preserve both mission anchors while replacing only optional ingress waypoints. */
export function groundStrikeRoute(anchors:Point[],waypoints:Point[],releasePoint:Point=anchors.at(-1)!):Point[]{
  return anchors.length<2?anchors:[anchors[0],...waypoints.slice(0,5),releasePoint]
}

/** Shared geometry and payload-role validation; callers supply only authorized target knowledge. */
export function validateStrikeGeometry(squadron:Squadron,launch:Asset|undefined,target:Pick<Asset,'position'>|undefined,recoveryField=launch,terrain?:TerrainMap):string|undefined {
  if(squadron.mission!=='base-strike')return undefined
  if(!target)return 'SELECT A CONFIRMED GROUND TARGET'
  if(squadron.role!=='fighter')return 'GROUND STRIKE REQUIRES A FIGHTER'
  if(!launch||launch.health<=0||launch.operational===false||squadron.aircraft<=0)return 'NO LEGAL STRIKE INGRESS FROM THIS FIELD'
  const route=squadron.route
  if(route.length<2||route.length>7||distance(route[0],launch.position)>.001)return 'KEEP THE FIXED TAKEOFF POINT'
  const releaseRange=groundAttackProfile(squadron).releaseRange
  if(distance(route.at(-1)!,target.position)>releaseRange+.001)return `KEEP THE STRIKE POINT INSIDE THE ${releaseRange}-UNIT RELEASE CIRCLE`
  const recovery = recoveryPath(route.at(-1)!, recoveryField?.position??launch.position, squadron.recoveryWaypoints)
  if(routeDistanceForBasing(route,terrain)+routeDistanceForBasing(recovery,terrain)>flightRangeFor(squadron)+.001)return 'GROUND STRIKE ROUTE EXCEEDS AVAILABLE RANGE'
  return undefined
}
export function validateGroundStrikeOrder(state:MatchState,squadron:Squadron):string|undefined {
  const terrain=terrainKnownWithin(state.world.terrain,state.mappedAreas,2.65,friendlyTerritoryForAssets(state.world.friendlyTerritory,state.playerAssets))
  return validateStrikeGeometry(squadron,formationField(state.playerAssets,squadron.id),selectedStrikeTarget(state,squadron.strikeTargetId),state.playerAssets.find(asset=>asset.id===squadron.plannedRecoveryFieldId&&(asset.kind==='base'||asset.kind==='fob')),terrain)
}

export function validateBomberOrder(squadron:Squadron,launch:Asset|undefined,targets:readonly Asset[],recoveryField=launch,terrain?:TerrainMap):string|undefined {
  if(squadron.mission!=='bomb')return undefined
  if(squadron.role!=='bomber')return 'BOMBING REQUIRES A BOMBER'
  if(!launch||launch.health<=0||launch.operational===false||squadron.aircraft<=0)return 'NO LEGAL BOMBING INGRESS FROM THIS FIELD'
  const assignments=squadron.bombingTargets??[]
  if(assignments.length>MAX_BOMBING_TARGETS)return 'A BOMBER CARRIES ONLY THREE PAYLOADS'
  if(squadron.route.length<2||squadron.route.length>12||distance(squadron.route[0],launch.position)>.001)return 'KEEP THE FIXED TAKEOFF POINT'
  const seen=new Set<string>();let previous=0
  for(const assignment of assignments){
    if(!assignment||typeof assignment.targetId!=='string'||!Number.isInteger(assignment.routeIndex)||assignment.routeIndex<=previous||assignment.routeIndex>=squadron.route.length)return 'BOMB RELEASES MUST FOLLOW ROUTE ORDER'
    if(seen.has(assignment.targetId))return 'SELECT EACH GROUND TARGET ONLY ONCE'
    seen.add(assignment.targetId);previous=assignment.routeIndex
    const target=targets.find(asset=>asset.id===assignment.targetId&&asset.health>0&&asset.intel==='confirmed'&&!asset.hidden)
    if(!target)return 'BOMBING TARGET MUST BE ALIVE AND CONFIRMED'
    if(distance(squadron.route[assignment.routeIndex],target.position)>groundAttackProfile(squadron).releaseRange+.001)return 'KEEP EACH BOMB RELEASE INSIDE THE TWO-UNIT DELIVERY RANGE'
  }
  const recovery=recoveryPath(squadron.route.at(-1)!,recoveryField?.position??launch.position,squadron.recoveryWaypoints)
  if(routeDistanceForBasing(squadron.route,terrain)+routeDistanceForBasing(recovery,terrain)>flightRangeFor(squadron)+.001)return 'BOMBING ROUTE EXCEEDS AVAILABLE RANGE'
  return undefined
}
export function validateBomberOrderForPlayer(state:MatchState,squadron:Squadron):string|undefined {
  if(squadron.mission!=='bomb')return undefined
  const terrain=terrainKnownWithin(state.world.terrain,state.mappedAreas,2.65,friendlyTerritoryForAssets(state.world.friendlyTerritory,state.playerAssets))
  return validateBomberOrder(squadron,formationField(state.playerAssets,squadron.id),groundStrikeTargets(state),state.playerAssets.find(asset=>asset.id===squadron.plannedRecoveryFieldId&&(asset.kind==='base'||asset.kind==='fob')),terrain)
}

const distance=(a:Point,b:Point)=>Math.hypot(a[0]-b[0],a[1]-b[1])
const clamp=(value:number,min:number,max:number)=>Math.max(min,Math.min(max,value))
const add=(a:Point,b:Point)=>[a[0]+b[0],a[1]+b[1]] as Point
const scale=(a:Point,value:number)=>[a[0]*value,a[1]*value] as Point
const within=(point:Point,bounds:RouteBounds)=>point[0]>=bounds.minX&&point[0]<=bounds.maxX&&point[1]>=bounds.minZ&&point[1]<=bounds.maxZ
const clampPoint=(point:Point,bounds:RouteBounds):Point=>[clamp(point[0],bounds.minX,bounds.maxX),clamp(point[1],bounds.minZ,bounds.maxZ)]

function basis(base:Point,target:Point){
  const length=distance(base,target)
  const forward=length<.001?[0,1] as Point:scale([target[0]-base[0],target[1]-base[1]],1/length)
  return {forward,side:[-forward[1],forward[0]] as Point}
}

function offset(center:Point,forward:Point,side:Point,forwardAmount:number,sideAmount:number):Point{
  return add(center,add(scale(forward,forwardAmount),scale(side,sideAmount)))
}

function patrolLoop(center:Point,forward:Point,side:Point,sideRadius:number,forwardRadius:number):Point[]{
  return Array.from({length:33},(_,index)=>{
    const angle=-Math.PI/2+index*Math.PI*2/32
    return offset(center,forward,side,Math.sin(angle)*forwardRadius,Math.cos(angle)*sideRadius)
  })
}

function searchSweep(center:Point,forward:Point,side:Point,sideRadius:number,forwardRadius:number):Point[]{
  const passes:Point[]=[]
  for(let index=0;index<5;index++){
    const depth=-forwardRadius+(forwardRadius*2)*(index/4)
    const left=offset(center,forward,side,depth,-sideRadius)
    const right=offset(center,forward,side,depth,sideRadius)
    passes.push(index%2===0?left:right,index%2===0?right:left)
  }
  return passes
}

export function protectOrbit(ingress:Point[],radius:number):Point[]{
  const center=ingress.at(-1)
  if(!center||ingress.length<2)return ingress
  const {forward,side}=basis(ingress[0],center)
  return [...ingress,...patrolLoop(center,forward,side,radius,radius)]
}

export function patrolLoopStart(order:Squadron,route:Point[],bounds:RouteBounds):number|undefined{
  if(order.role!=='fighter'||order.protectedTargetId||!['defensive-cap','forward-patrol'].includes(order.mission))return undefined
  const start=order.routeIngress.length,loop=route.slice(start),first=loop[0],last=loop.at(-1)
  if(start<2||loop.length<3||!last||distance(first,last)>.001||!within(first,bounds))return undefined
  if(loop.some(waypoint=>within(waypoint,bounds)&&distance(waypoint,first)>.03))return start
  return undefined
}

function build(template:MissionId,ingress:Point[],patternScale:number,cpuSearchSweep:boolean):Point[]{
  if(template==='base-strike'||template==='bomb'||template==='transit'||(template==='search-area'&&!cpuSearchSweep))return ingress
  const base=ingress[0]
  const target=ingress.at(-1)!
  if(template==='defensive-cap')return protectOrbit(ingress,4.5*patternScale)
  const {forward,side}=basis(base,target)
  if(template==='forward-patrol'){
    const patrolCenter=add(target,scale(forward,.55*patternScale))
    return [...ingress,...patrolLoop(patrolCenter,forward,side,1.55*patternScale,.42*patternScale)]
  }
  return [...ingress,...searchSweep(target,forward,side,2.2*patternScale,2*patternScale)]
}

function valid(route: Point[], base: Point, maxDistance: number, bounds: RouteBounds, terrain?: TerrainMap) {
  return route.every(point => within(point, bounds)) &&
    routeDistanceForBasing([...route, base], terrain) <= maxDistance + .001
}

function prefixAtRatio(route:Point[],ratio:number):Point[]{
  if(route.length<2)return route
  const total=route.slice(1).reduce((sum,point,index)=>sum+distance(route[index],point),0)
  let remaining=total*ratio
  const prefix:Point[]=[route[0]]
  for(let index=1;index<route.length;index++){
    const from=route[index-1],to=route[index],segment=distance(from,to)
    if(remaining>=segment){prefix.push(to);remaining-=segment;continue}
    if(remaining>.001)prefix.push([from[0]+(to[0]-from[0])*remaining/segment,from[1]+(to[1]-from[1])*remaining/segment])
    break
  }
  return prefix
}

export function generateRouteTemplate({template,ingress,maxDistance,bounds,cpuSearchSweep=false,terrain}:{template:MissionId;ingress:Point[];maxDistance:number;bounds:RouteBounds;cpuSearchSweep?:boolean;terrain?:TerrainMap}):RouteGenerationResult{
  const safeIngress=ingress.map(point=>clampPoint(point,bounds))
  const clampedIngress=safeIngress.some((point,index)=>point[0]!==ingress[index]?.[0]||point[1]!==ingress[index]?.[1])
  const base=safeIngress[0]??[0,0] as Point
  if(safeIngress.length<2)return {route:safeIngress,ingress:safeIngress,requestedIngress:ingress,adjustment:clampedIngress?'ingress-clamped':'none'}
  const initial=build(template,safeIngress,1,cpuSearchSweep)
  if(valid(initial,base,maxDistance,bounds,terrain))return {route:initial,ingress:safeIngress,requestedIngress:ingress,adjustment:clampedIngress?'ingress-clamped':'none'}

  let low=.25,high=1
  if(valid(build(template,safeIngress,low,cpuSearchSweep),base,maxDistance,bounds,terrain)){
    for(let index=0;index<24;index++){
      const midpoint=(low+high)/2
      if(valid(build(template,safeIngress,midpoint,cpuSearchSweep),base,maxDistance,bounds,terrain))low=midpoint
      else high=midpoint
    }
    return {route:build(template,safeIngress,low,cpuSearchSweep),ingress:safeIngress,requestedIngress:ingress,adjustment:clampedIngress?'ingress-clamped':'pattern-shrunk'}
  }
  low=0;high=1
  for(let index=0;index<24;index++){
    const midpoint=(low+high)/2
    const shortened=prefixAtRatio(safeIngress,midpoint)
    if(valid(build(template,shortened,.25,cpuSearchSweep),base,maxDistance,bounds,terrain))low=midpoint
    else high=midpoint
  }
  const shortened=prefixAtRatio(safeIngress,low)
  return {route:build(template,shortened,.25,cpuSearchSweep),ingress:shortened,requestedIngress:ingress,adjustment:clampedIngress?'ingress-clamped':'ingress-shortened'}
}
