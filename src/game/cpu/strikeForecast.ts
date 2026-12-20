import { aircraftSensorRange } from '../aircraftTypes'
import { BASE_STRIKE_RANGE } from '../campaign'
import { effectiveDefenseProfile, isOperationalSite, radarRange, type DefenseSite } from '../equipmentRules'
import { EXECUTION_SECONDS, FLIGHT_SPEED, flightRangeFor, flightSpeedFor, routeDistance } from '../flightRules'
import { fighterResponsibilityFor, responsibilityContains } from '../missionResponsibility'
import { FIGHTER_STRIKE_DAMAGE, GROUND_ATTACK_IMPACT_SECONDS, groundAttackDamage } from '../strikeRules'
import type { Point, Squadron } from '../types'
import type { CpuPlanningView } from './planningView'
import { defenseDamageBy, distance } from './routes'
import { strikeRaceShortlist } from './strikeRace'
import type { CpuSiteReport, TacticalPackage } from './types'

interface Payload { seconds:number; damage:number; recoversAtHome:boolean }
interface Flight { path:Point[]; payload:Payload }
interface Guard { path:Point[]; speed:number; sensor:number; radar?:DefenseSite[]; area?:ReturnType<typeof fighterResponsibilityFor> }
interface Force { strikes:Flight[]; guards:Guard[] }

// One sample per quarter second up to release. An engagement is assumed to
// occupy the participants for this volley. No random combat is resolved.
const STEP = .25
// Approximate the engine's 1.2-unit forced merge at the sample points.
const MERGE = 1.2
function pathSamples(route:Point[], speed:number, seconds:number) {
  const path:Point[]=[]
  let i=1, start=0
  for(let t=0;t<Math.min(EXECUTION_SECONDS,seconds);t+=STEP){
    while(i<route.length && start+distance(route[i-1],route[i])<=speed*t){
      start+=distance(route[i-1],route[i])
      i++
    }
    if(i===route.length) break
    const a=route[i-1], b=route[i], fraction=(speed*t-start)/distance(a,b)
    path.push([a[0]+fraction*(b[0]-a[0]),a[1]+fraction*(b[1]-a[1])])
  }
  return path
}

function flight(route:Point[], aircraft:Pick<Squadron,'role'|'strength'|'upgrades'|'aircraftTypeId'>,
  defenses:readonly DefenseSite[], recoversAtHome:boolean):Flight {
  const speed=flightSpeedFor(aircraft), seconds=routeDistance(route)/speed
  // Start from actual payload, since the ordinary estimate already discounts
  // for air contacts. Only count known ground fire arriving before release.
  let strength=aircraft.strength??100
  for(const site of defenses){
    const profile=effectiveDefenseProfile(site,defenses)
    if(profile)strength-=defenseDamageBy(route,speed,site.kind,seconds,profile)
  }
  return {path:pathSamples(route,speed,seconds),payload:{seconds,recoversAtHome,damage:groundAttackDamage(aircraft,'base',strength)}}
}

function patrolPath(view:CpuPlanningView,o:Squadron){
  // A station circuit repeats until the recovery reserve is needed. A
  // single trip around a short loop would erase the guard before contact.
  const path=o.route.slice()
  const station=path[o.routeIngress.length]
  const field=view.assets.find(s=>s.id===o.plannedRecoveryFieldId)?.position??view.home
  const reserve=distance(path.at(-1)!,field)
  const limit=flightRangeFor(o)-reserve
  if(station&&distance(station,path.at(-1)!)<.001){
    const circuit=path.slice(o.routeIngress.length)
    const length=routeDistance(circuit)
    if(length>.1)for(let d=routeDistance(path);d<limit;d+=length)path.push(...circuit.slice(1))
  }
  const speed=flightSpeedFor(o)
  return pathSamples(path,speed,limit/speed)
}

function ownForce(view:CpuPlanningView,plan:TacticalPackage,base:CpuSiteReport):Force {
  const strikes:Flight[]=[], guards:Guard[]=[]
  const homeId=view.assets.find(s=>s.kind==='base')?.id
  for(const o of plan.orders){
    if(o.sortieOrdered===false)continue
    const index=o.mission==='bomb'?o.bombingTargets?.find(t=>t.targetId===base.id)?.routeIndex:undefined
    const route=index!==undefined?o.route.slice(0,index+1):o.mission==='base-strike'&&o.strikeTargetId===base.id?o.route:undefined
    if(route)strikes.push(flight(route,o,view.cpu.sites,!o.plannedRecoveryFieldId||o.plannedRecoveryFieldId===homeId))
    else if(o.role==='fighter'&&(o.mission==='forward-patrol'||o.mission==='defensive-cap'&&!o.protectedTargetId)){
      const speed=flightSpeedFor(o)
      guards.push({path:patrolPath(view,o),speed,sensor:aircraftSensorRange(o),
        area:fighterResponsibilityFor(o),radar:view.assets.filter(s=>s.kind==='radar'&&isOperationalSite(s))})
    }
  }
  return {strikes,guards}
}

function responses(view:CpuPlanningView,base:CpuSiteReport,paired:boolean) {
  const from=base.position, home=view.home
  const bearing=Math.atan2(from[1]-home[1],from[0]-home[0])
  const incoming=(angle:number)=>{
    const point:Point=[home[0]+BASE_STRIKE_RANGE*Math.cos(bearing+angle),home[1]+BASE_STRIKE_RANGE*Math.sin(bearing+angle)]
    return flight([from,point],{role:'fighter'},view.assets,true)
  }
  const direct=incoming(0)
  const speed=FLIGHT_SPEED.fighter
  const screen:Guard={path:pathSamples([from,home],speed,distance(from,home)/(2*speed)),speed,sensor:aircraftSensorRange({role:'fighter'})}
  // Two public opening fighters. Distinct sightings increase the weight
  // of a concentrated attack. Past positions are never future waypoints.
  const flanks=[incoming(-.7),incoming(.7)]
  const range=flightRangeFor({role:'fighter'})
  const split=flanks.every(f=>2*f.payload.seconds*speed<=range) ? .25 : 0
  const screened=paired ? .20 : .40
  return [
    {weight:1-split-screened,strikes:[direct,direct],guards:[]},
    {weight:split,strikes:flanks,guards:[]},
    {weight:screened,strikes:[direct],guards:[screen]},
  ]
}

function screen(strikes:Flight[], guards:Guard[], blocked:Set<Flight>){
  for(const guard of guards){
    // A guard has one commitment. Co-located attackers can be caught in
    // the same merge, while a second ingress needs its own interception.
    let earliest=Infinity, target:Flight|undefined
    for(const f of strikes){
      if(blocked.has(f))continue
      for(let i=0;i<Math.min(guard.path.length,f.path.length,earliest);i++){
        const pos=guard.path[i], contact=f.path[i]
        const visual=distance(pos,contact)<=guard.sensor
        if(!visual&&!guard.radar?.some(r=>distance(r.position,contact)<=radarRange(r)))continue
        if(guard.area&&(!visual||guard.area.kind==='circle')&&!responsibilityContains(guard.area,contact))continue
        for(let j=i;j<Math.min(f.path.length,earliest);j++){
          if(guard.area?.kind==='circle'&&!responsibilityContains(guard.area,f.path[j]))break
          if(distance(pos,f.path[j])<=MERGE+(j-i)*STEP*guard.speed){
            target=f
            earliest=j
            break
          }
        }
      }
    }
    if(target)for(const f of strikes)if(f.path[earliest]&&distance(f.path[earliest],target.path[earliest])<=MERGE)blocked.add(f)
  }
}

function finish(releases:Payload[], hp:number, homeLost=Infinity){
  for(const p of releases){
    if(p.recoversAtHome&&p.seconds>=homeLost)continue
    hp-=p.damage
    if(hp<=0)return p.seconds+GROUND_ATTACK_IMPACT_SECONDS
  }
  return Infinity
}

/** The first lethal impact cancels only later home-dependent launches. */
export function strikeOutcome(ours:Payload[],theirs:Payload[],targetHp:number,homeHp:number){
  const a=ours.slice().sort((x,y)=>x.seconds-y.seconds), b=theirs.slice().sort((x,y)=>x.seconds-y.seconds)
  const hit=finish(a,targetHp), loss=finish(b,homeHp)
  if(hit===Infinity&&loss===Infinity)return 'continue'
  if(hit<loss)return finish(b,homeHp,hit)===Infinity?'win':'draw'
  return finish(a,targetHp,loss)===Infinity?'loss':'draw'
}

function compare(own:Force,enemy:Force,base:CpuSiteReport,view:CpuPlanningView){
  const blocked=new Set<Flight>()
  // Resolve crossings in time order. A flight occupied at an earlier
  // merge cannot also block a second, separated approach downrange.
  const steps=Math.max(0,...own.strikes.map(f=>f.path.length))
  for(let i=0;i<steps;i++){
    const merging:Flight[]=[]
    for(const a of own.strikes)for(const b of enemy.strikes){
      if(blocked.has(a)||blocked.has(b)||!a.path[i]||!b.path[i])continue
      if(distance(a.path[i],b.path[i])<=MERGE)merging.push(a,b)
    }
    for(const f of merging)blocked.add(f)
  }
  screen(enemy.strikes,own.guards,blocked)
  screen(own.strikes,enemy.guards,blocked)
  const releases=(force:Force)=>force.strikes.filter(f=>!blocked.has(f)).map(f=>f.payload)
  const outgoing=releases(own)
  const result=strikeOutcome(outgoing,releases(enemy),base.health,view.homeHealth)
  // A merge only buys time. Prefer an early surviving payload before
  // the intercepted flight has a chance to disengage and resume its run.
  if(result==='win')return 1-finish(outgoing.sort((a,b)=>a.seconds-b.seconds),base.health)/100
  return {loss:-1,draw:-.1,continue:0}[result]
}

export function forecastStrikeRace(view:CpuPlanningView,plans:TacticalPackage[],incumbent:TacticalPackage,score:(p:TacticalPackage)=>number){
  if(view.cpu.difficulty!=='hard'||view.homeHealth>2*FIGHTER_STRIKE_DAMAGE)return
  const base=view.cpu.sites.find(s=>s.kind==='base'&&s.health>0)
  if(!base||!plans.some(p=>p.baseReleases&&p.baseReleases.reduce((n,r)=>n+r.damage,0)>=base.health))return
  const separation=distance(base.position,view.home)
  if(separation<=BASE_STRIKE_RANGE||2*(separation-BASE_STRIKE_RANGE)>flightRangeFor({role:'fighter'}))return
  const fighters=new Set(view.cpu.traffic.filter(t=>t.role==='fighter'&&t.source==='visual'&&view.round-t.observedRound<=2&&distance(t.position,view.home)<14)
    .map(t=>t.identity??t.trackId??'unknown'))
  if(fighters.size<2&&view.homeHealth>FIGHTER_STRIKE_DAMAGE)return
  const scenarios=responses(view,base,fighters.size>=2)
  const shortlist=strikeRaceShortlist(view,plans,incumbent,score)
  const ranked=shortlist.map(plan=>{
    const force=ownForce(view,plan,base)
    const value=scenarios.reduce((n,s)=>n+s.weight*compare(force,s,base,view),0)
    return {plan,value}
  })
  const current=ranked[0]
  const best=ranked.sort((a,b)=>b.value-a.value||score(b.plan)-score(a.plan))[0]
  // Keep a favorable incumbent. With only old damage or one witness,
  // demand a larger swing before abandoning the ordinary campaign score.
  const margin=fighters.size>=2 ? .25 : .5
  return {plan:current.value<=0&&best.value-current.value>margin?best.plan:incumbent,count:shortlist.length}
}
