import { canMoveAaa, legalAaaDestinations } from '../aaaRelocation'
import { effectiveDefenseProfile, type DefenseSite } from '../equipmentRules'
import { FLIGHT_SPEED, flightRangeFor } from '../flightRules'
import { FIGHTER_STRIKE_DAMAGE, GROUND_ATTACK_IMPACT_SECONDS, groundAttackDamage, groundAttackProfile } from '../strikeRules'
import { routeFuelCost } from '../terrain'
import { BASE_STRIKE_RANGE, CAMPAIGN_ROUND_LIMIT } from '../campaign'
import { axialToPoint } from '../hex'
import { validateAssetPlacement } from '../sideEconomy'
import { formationField, isOperationalAirfield } from '../forwardBasing'
import { RECON_GROUND_OBSERVATION_RANGE } from '../siteObservation'
import type { AaaMove, ConstructibleAssetKind, Point, Squadron } from '../types'
import type { CpuPlanningView } from './planningView'
import { distance, cpuRouteRisk, defenseDamageBy } from './routes'
import type { HomeStrikeWindow } from './types'

const recentHomeTraffic = (view: CpuPlanningView) => view.cpu.traffic.filter(t =>
  view.round - t.observedRound <= 2 && distance(t.position, view.home) < 14)

/** Weighted recent contacts only, excluding damage already taken at home. */
export function observedContactThreat(view: CpuPlanningView): number {
  const recent=recentHomeTraffic(view)
  const identities=new Map(recent.filter(t=>t.identity&&t.trackId).map(t=>[t.trackId!,t.identity!]))
  const contacts=new Map<string,number>()
  for(const t of recent) {
    const key=t.identity??identities.get(t.trackId??'')??t.trackId??`${t.observedRound}:${t.sector}`
    const weight=(t.role==='bomber'?.5:t.role==='fighter'?.35:t.role==='recon'?.2:.15)/(1+Math.max(0,view.round-t.observedRound-1))
    contacts.set(key,Math.max(contacts.get(key)??0,weight))
  }
  return Math.min(1,[...contacts.values()].reduce((a,b)=>a+b,0))
}

export function observedThreat(view: CpuPlanningView): number {
  return Math.min(1,(100-view.homeHealth)/100+observedContactThreat(view))
}
function batteries(sites:readonly DefenseSite[]) {
  return sites.flatMap(site=>{const profile=effectiveDefenseProfile(site,sites);return profile?[{site,profile}]:[]})
}
function radialRoute(home:Point,angle:number,radii:number[]):Point[]{
  return radii.map(radius=>[home[0]+Math.cos(angle)*radius,home[1]+Math.sin(angle)*radius])
}
function forecastDamage(defenses:ReturnType<typeof batteries>,route:Point[],speed:number,deadline:number):number{
  return defenses.reduce((n,{site,profile})=>n+defenseDamageBy(route,speed,site.kind,deadline,profile),0)
}
function approachSurvival(view:CpuPlanningView,angle:number,defenses:ReturnType<typeof batteries>):number {
  const route=radialRoute(view.home,angle,[20,BASE_STRIKE_RANGE])
  const damage=forecastDamage(defenses,route,FLIGHT_SPEED.fighter,(20-BASE_STRIKE_RANGE)/FLIGHT_SPEED.fighter)
  // The opening opponent has two fighter formations. Coverage is shared capacity,
  // rather than assuming every missile protects against every aircraft at once.
  return Math.max(0,1-damage/200)
}
function approachBearings(view:CpuPlanningView):number[] {
  const recent=view.cpu.traffic.filter(t=>view.round-t.observedRound<=2)
  const identifiedRecon=new Set(recent.filter(t=>t.role==='recon'&&t.trackId).map(t=>t.trackId))
  const contacts=recent.filter(t=>distance(t.position,view.home)<14&&t.role!=='recon'&&!(t.role==='unknown'&&t.trackId&&identifiedRecon.has(t.trackId)))
  const base=view.cpu.sites.find(s=>s.kind==='base'&&s.health>0),bearings:number[]=[]
  for(const angle of new Set(contacts.map(t=>t.bearing??Math.atan2(t.position[1]-view.home[1],t.position[0]-view.home[0])))) {
    const fighter=contacts.some(t=>t.role==='fighter'&&(t.bearing??Math.atan2(t.position[1]-view.home[1],t.position[0]-view.home[0]))===angle)
    for(const spread of [-Math.PI/8,0,Math.PI/8])bearings.push(...Array.from({length:fighter?3:1},()=>angle+spread))
  }
  if(base){const angle=Math.atan2(base.position[1]-view.home[1],base.position[0]-view.home[0]);for(const spread of [-.15,0,.15])bearings.push(angle+spread,angle+spread)}
  if(!bearings.length)bearings.push(...new Set(recent.filter(t=>distance(t.position,view.home)<14).map(t=>t.bearing??Math.atan2(t.position[1]-view.home[1],t.position[0]-view.home[0]))))
  return bearings.length?bearings:Array.from({length:8},(_,i)=>i*Math.PI/4)
}
export function residualApproachRisk(view:CpuPlanningView):number {
  const angles=approachBearings(view),defenses=batteries(view.assets)
  return angles.reduce((n,a)=>n+approachSurvival(view,a,defenses),0)/angles.length
}

/** The public direct flight sets an earliest impact, conditional on a fighter
 * strike. Recovered traffic describes a possible approach in a later sortie. */
export function homeStrikeWindow(view: CpuPlanningView, groundRisk: number): HomeStrikeWindow | undefined {
  if (view.homeHealth > 2 * FIGHTER_STRIKE_DAMAGE) return
  const base = view.cpu.sites.find(site => site.kind === 'base' && site.health > 0)
  if (!base) return
  const witnesses = recentHomeTraffic(view).filter(track => track.role === 'fighter')
  if (!witnesses.length) return
  const age = Math.min(...witnesses.map(track => view.round - track.observedRound))
  const freshness = 1 / (1 + Math.max(0, age - 1))
  return {
    impactSeconds: Math.max(0, distance(view.home, base.position) - BASE_STRIKE_RANGE) / FLIGHT_SPEED.fighter
      + GROUND_ATTACK_IMPACT_SECONDS,
    pressure: observedThreat(view) * freshness * groundRisk,
  }
}
export function defenseCoverage(view:CpuPlanningView,point:Point,kind:'sam'|'aaa'):number {
  return coverageGain(view,batteries(view.assets),batteries([...view.assets,prospectiveBattery(point,kind)]))
}
function coverageGain(view:CpuPlanningView,before:ReturnType<typeof batteries>,after:ReturnType<typeof batteries>):number {
  const angles=approachBearings(view)
  return angles.reduce((n,a)=>n+approachSurvival(view,a,before)-approachSurvival(view,a,after),0)/angles.length
}
const prospectiveBattery=(position:Point,kind:'sam'|'aaa'):DefenseSite=>({id:'prospective-defense',kind,position,health:100})
export interface DefenseBenefits { coverage:number; reconDenial:number; opponentAttrition:number }
/** Marginal effects on observed approaches, never the opponent's actual route
 * or recovered knowledge. Late hits are deliberately separate from protection. */
export function defenseBenefits(view:CpuPlanningView,point:Point,kind:'sam'|'aaa'|'radar'):DefenseBenefits {
  return defenseNetworkBenefits(view,[...view.assets,{id:'prospective-defense',kind,position:point,health:100}])
}
export function defenseNetworkBenefits(view:CpuPlanningView,nextSites:readonly DefenseSite[]):DefenseBenefits {
  const before=batteries(view.assets),after=batteries(nextSites)
  const reconTracks=new Set(view.cpu.traffic.filter(t=>t.role==='recon'&&t.trackId).map(t=>`${t.observedRound}:${t.trackId}`))
  const fighterView={...view,cpu:{...view.cpu,traffic:view.cpu.traffic.filter(t=>t.role!=='recon'&&!(t.role==='unknown'&&t.trackId&&reconTracks.has(`${t.observedRound}:${t.trackId}`)))}}
  const angles=approachBearings(fighterView),fighterThreat=observedThreat(fighterView)
  const opponentAttrition=angles.reduce((n,angle)=>{
    const route=radialRoute(view.home,angle,[20,BASE_STRIKE_RANGE,20]),release=(20-BASE_STRIKE_RANGE)/FLIGHT_SPEED.fighter,end=release*2
    const late=(defenses:typeof before)=>Math.min(200,forecastDamage(defenses,route,FLIGHT_SPEED.fighter,end))-Math.min(200,forecastDamage(defenses,route,FLIGHT_SPEED.fighter,release))
    // Two opening fighter formations share finite defensive capacity. Do not
    // reward a pre-release hit again as damage to a future attacker.
    return n+Math.max(0,late(after)-late(before))/200
  },0)/angles.length*fighterThreat
  const recon=new Map<string,typeof view.cpu.traffic[number]>()
  for(const t of [...view.cpu.traffic].sort((a,b)=>a.observedRound-b.observedRound||(a.observedAt??0)-(b.observedAt??0)))if(t.role==='recon'&&view.round-t.observedRound<=2&&distance(t.position,view.home)<14)recon.set(t.identity??t.trackId??t.position.join(','),t)
  let reconDenial=0
  for(const t of recon.values()) {
    const angle=t.bearing??Math.atan2(t.position[1]-view.home[1],t.position[0]-view.home[0])
    // A radial collect-and-return envelope is an uncertain opportunity, not a
    // claim that this aircraft saw home or will repeat its previous mission.
    const closest=Math.min(RECON_GROUND_OBSERVATION_RANGE,distance(t.position,view.home))
    const route=radialRoute(view.home,angle,[20,closest,20]),end=2*(20-closest)/FLIGHT_SPEED.recon
    const strength=Math.max(25,Math.min(100,(t.strength??100)+25*Math.max(0,view.round-t.observedRound)))
    reconDenial+=(Math.min(strength,forecastDamage(after,route,FLIGHT_SPEED.recon,end))-Math.min(strength,forecastDamage(before,route,FLIGHT_SPEED.recon,end)))/strength/(1+view.round-t.observedRound)
  }
  return {coverage:coverageGain(view,before,after),opponentAttrition,reconDenial:reconDenial/Math.max(1,recon.size)}
}
export function legalPlacements(view: CpuPlanningView, kind: ConstructibleAssetKind, centers:Point[]=[view.home,...(view.cpu.mappedAreas??[]),...view.assets.filter(a=>a.kind==='fob'&&isOperationalAirfield(a)).map(a=>a.position)]): Point[] {
  // Sample only known regions. Bounds of the actual world are deliberately unavailable.
  const candidates=new Map<string,Point>(),visited=new Set<string>()
  for(const center of centers) {
    const row=Math.round(center[1]/1.17), col=Math.round(center[0]/(Math.sqrt(3)*.78)-row/2)
    for(let q=col-4;q<=col+4;q++)for(let r=row-4;r<=row+4;r++) {
      const p=axialToPoint(q,r),key=p.join(',')
      if(visited.has(key))continue
      visited.add(key)
      if(validateAssetPlacement(view.context,kind,p).valid)candidates.set(key,p)
    }
  }
  return [...candidates.values()].sort((a,b)=>a[0]-b[0]||a[1]-b[1])
}
export function planAaaMove(view: CpuPlanningView): AaaMove | undefined {
  const traffic = view.cpu.traffic.filter(contact => contact.observedRound === view.round - 1)
  const reconTracks = new Set(traffic.filter(contact => contact.role === 'recon').map(contact => contact.trackId).filter(Boolean))
  const threats = traffic.filter(contact => contact.role !== 'recon' && !reconTracks.has(contact.trackId))
  // Compare observed approach sectors for each operating airfield, including forward fields.
  const routes = view.assets.filter(isOperationalAirfield).flatMap(field => {
    const radius = field.kind === 'base' ? 14 : 8
    const bearings = new Set(threats.filter(contact => distance(contact.position, field.position) < radius)
      .map(contact => field.kind === 'base' && contact.bearing !== undefined ? contact.bearing
        : Math.atan2(contact.position[1] - field.position[1], contact.position[0] - field.position[0])))
    return [...bearings].flatMap(bearing => [-.2, 0, .2].map(spread => radialRoute(field.position, bearing + spread, [11, 2])))
  })
  if (!routes.length) return
  const end = 9 / FLIGHT_SPEED.bomber
  const score = (site: DefenseSite) => {
    const profile = effectiveDefenseProfile(site, view.assets)
    return profile ? routes.reduce((sum, route) => sum + defenseDamageBy(route, FLIGHT_SPEED.bomber, 'aaa', end, profile), 0) / routes.length : 0
  }
  let best: AaaMove | undefined
  let bestGain = 2
  for (const battery of view.assets.filter(asset => canMoveAaa(asset, view.context.phase, view.round))) {
    const baseline = score(battery)
    for (const position of legalAaaDestinations(view.context, battery.id)) {
      const gain = score({ ...battery, position }) - baseline
      if (gain > bestGain) {
        best = { assetId: battery.id, position }
        bestGain = gain
      }
    }
  }
  return best
}

/** Closest point on the delivery circle from a field or preceding release. */
export function releaseToward(from: Point, target: Point, range: number): Point {
  const d = distance(from, target)
  if (d <= range) return target
  return [target[0] + (from[0] - target[0]) * range / d, target[1] + (from[1] - target[1]) * range / d]
}

/** Compare the same aircraft's round trips from its actual and proposed fields. */
export function stagingGain(view: CpuPlanningView, aircraft: Squadron, point: Point): number {
  const base = view.cpu.sites.find(s => s.kind === 'base' && s.health > 0)
  const field = formationField(view.assets, aircraft.id)
  if (!base || !field || !isOperationalAirfield(field) || aircraft.role === 'recon'
      || !aircraft.aircraft || aircraft.status === 'trapped' || view.round >= CAMPAIGN_ROUND_LIMIT) return 0
  const range = flightRangeFor(aircraft)
  const fits = (path: Point[]) => routeFuelCost(path, view.context.terrain) <= range + .001
  if (!fits([field.position, point])) return 0
  const path = (from: Point) => [from, releaseToward(from, base.position, groundAttackProfile(aircraft).releaseRange), from]
  const before = path(field.position), after = path(point)
  if (!fits(after)) return 0
  const effect = Math.min(1, groundAttackDamage(aircraft, 'base') / base.health)
  if (!fits(before)) return effect
  const risk = (route: Point[]) => cpuRouteRisk(route, aircraft.role, view.cpu.sites, aircraft)
  const saved = risk(before) - risk(after)
  return saved > 20 ? effect * Math.min(1, saved / 100) : 0
}

/** Resupply must leave a round to transfer and another to attack. */
export function forwardValue(view: CpuPlanningView, point: Point): { gain: number; target: Point; name: string } | undefined {
  const base = view.cpu.sites.find(s => s.kind === 'base' && s.health > 0)
  if (!base || view.round + 2 > CAMPAIGN_ROUND_LIMIT) return
  const gain = Math.max(0, ...view.cpu.formations.map(f => stagingGain(view, f, point)))
  if (gain > 0) return { gain, target: base.position, name: base.id }
}
