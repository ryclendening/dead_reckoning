import { CAMPAIGN_ROUND_LIMIT, BASE_STRIKE_RANGE } from '../campaign'
import { FLIGHT_SPEED, flightRangeFor, flightSpeedFor, routeDistance } from '../flightRules'
import { formationField, isOperationalAirfield, validateRecoveryPackage } from '../forwardBasing'
import { groundObservationRange } from '../siteObservation'
import { routeFuelCost } from '../terrain'
import { maxEscortRoute } from '../escortRoute'
import { groundAttackDamage, groundAttackProfile } from '../strikeRules'
import { validateBomberOrder } from '../routeTemplates'
import { estimateEscortCoverage } from '../missionResponsibility'
import type { Asset, Squadron, Point } from '../types'
import type { CpuPlanningView } from './planningView'
import type { BaseAttackEstimate, BaseRelease, CpuSiteReport, PredictedEffects, TacticalPackage } from './types'
import { CPU_PROFILES, cpuRouteRisk, differentStrikeIngress, distance, hold, missionOrders, orderRisk, recoveryView, strikeOrders, type RouteWork } from './routes'
import { combineAttacks, combineReleases, mixedPackages } from './combinedArms'
import { searchPrior, collectionScorer, covers } from './search'
import { contribution, discoveryAttackValue } from './strategy'
import { homeStrikeWindow, observedThreat, residualApproachRisk, releaseToward, stagingGain } from './placement'
import { reconForecasts, type ReconForecasts } from './recon'
export const emptyEffects = (): PredictedEffects => ({ informationGain:0,baseDamage:0,ownBaseRiskReduced:0,defenseCoverageGain:0,futureStrikeAccessGain:0,expectedAircraftLoss:0,logisticsSpent:0,roundsUntilPayoff:0 })
export const SEARCH_SECTORS:Point[]=[[0,0],[-6,8],[0,8],[6,8],[-6,0],[6,0],[-6,-8],[0,-8],[6,-8],[-10,12],[0,12],[10,12],[-10,0],[10,0],[-10,-12],[0,-12],[10,-12]]
export function estimateBaseAttack(view:CpuPlanningView,order:Squadron,sites:CpuSiteReport[]=view.cpu.sites,whole=orderRisk(view,order,sites)):BaseAttackEstimate {
  const strength=order.strength??100,ingress=orderRisk(view,order,sites,false)
  const delivered=(condition:number)=>groundAttackDamage(order,'base',condition)*Math.max(0,1-ingress/Math.max(1,condition))
  return {damageNow:delivered(strength),followupDamage:delivered(Math.max(0,strength-whole)),preparationRounds:0,releaseSeconds:routeDistance(order.route)/flightSpeedFor(order)}
}
function baseReleases(order: Squadron, attack: BaseAttackEstimate | undefined, homeId: string | undefined): BaseRelease[] | undefined {
  if (!attack || attack.damageNow <= 0) return
  return [{damage: attack.damageNow, seconds: attack.releaseSeconds, recoversAtHome: order.plannedRecoveryFieldId === homeId}]
}
/** Escort coverage reduces the air-threat part of collection risk, never SAM
 * exposure. Both single and joint packages use this same capability estimate. */
function protectedRisks(view:CpuPlanningView,orders:Squadron[],riskOf:(o:Squadron)=>number,launchRisk:(o:Squadron)=>number):(o:Squadron)=>number {
  const adjusted=new Map<Squadron,number>()
  return target=>{
    const saved=adjusted.get(target);if(saved!==undefined)return saved
    let result=riskOf(target)
    for(const escort of orders.filter(o=>o.sortieOrdered!==false&&o.protectedTargetId===target.id)) {
      const field=view.assets.find(a=>a.id===escort.plannedRecoveryFieldId),recovery=view.assets.find(a=>a.id===target.plannedRecoveryFieldId)
      if(!field)continue
      const coverage=estimateEscortCoverage({escortRoute:escort.route,protectedRoute:[...target.route,recovery?.position??view.home],escortSpeed:flightSpeedFor(escort),protectedSpeed:flightSpeedFor(target),recoveryPoint:field.position,maxDistance:flightRangeFor(escort)})
      const ground=Math.max(launchRisk(target),cpuRouteRisk([...target.route,recovery?.position??view.home],target.role,view.cpu.sites,target))
      const risk=riskOf(target),protectedRisk=risk-Math.max(0,risk-ground)*coverage.percent/100*.6
      result=Math.min(result,protectedRisk)
    }
    adjusted.set(target,result);return result
  }
}
function fighterActions(view: CpuPlanningView, work: RouteWork, fighter: Squadron,forecasts:ReconForecasts,groundRisk:number): TacticalPackage[] {
  const cpu=view.cpu, profile=CPU_PROFILES[cpu.difficulty]
  const recons=cpu.formations.filter(f=>f.role==='recon')
  const recon=recons.find(f=>f.aircraft>0&&f.status!=='trapped')??recons[0]
  const packages:TacticalPackage[]=[],base=cpu.sites.find(s=>s.kind==='base'&&s.health>0),threat=observedThreat(view)*groundRisk, remaining=(CAMPAIGN_ROUND_LIMIT + 1 - view.round)
  const homeId=view.assets.find(site=>site.kind==='base')?.id
  const baseOrders=base?strikeOrders(view,fighter,base,work):[]
  const prior=searchPrior(view),collect=collectionScorer(view,prior,forecasts.paths),risks=new WeakMap<Squadron,number>()
  const priorWeight=prior.reduce((n,p)=>n+p.weight,0)
  const militaryRegion=base?[{point:base.position,weight:1}]:prior
  const militaryWeight=base?1:priorWeight
  const witnessedFighters=cpu.traffic.some(t=>t.role==='fighter'&&view.round-t.observedRound<=2)
  const riskOf=(o:Squadron)=>{let risk=risks.get(o);if(risk===undefined){
    // Public opening forces can defend an unobserved operating region. This
    // uncertainty is not a hidden contact and disappears into observed risk.
    const uncertain=o.sortieOrdered!==false&&!witnessedFighters&&militaryWeight?militaryRegion.reduce((n,p)=>n+(covers(o.route,p.point,4.5)?p.weight:0),0)/militaryWeight*(o.role==='fighter'?60:25):0
    const recovery=view.assets.find(a=>a.id===o.plannedRecoveryFieldId)?.position??view.home
    const launch=forecasts.launchRisk(o),extra=launch>0?Math.max(0,launch-cpuRouteRisk([...o.route,recovery],o.role,view.cpu.sites,o)):0
    risk=orderRisk(view,o)+uncertain+extra;risks.set(o,risk)
  }return risk}
  const ingressRisks=new WeakMap<Squadron,number>()
  const ingressRisk=(o:Squadron)=>{let value=ingressRisks.get(o);if(value===undefined){value=orderRisk(view,o,view.cpu.sites,false);ingressRisks.set(o,value)}return value}
  const confidence=(o:Squadron)=>Math.max(0,1-riskOf(o)/Math.max(25,(o.strength??100)+20))

  const sectors=SEARCH_SECTORS.filter(p=>distance(p,view.home)>=10)
  const clusters=cpu.sites.filter(s=>s.health>0&&s.kind!=='base'&&s.kind!=='decoy').map(s=>s.position)
  const candidates=[...sectors,...prior.filter(p=>p.weight>.15).map(p=>p.point),...clusters]
  const interest=new Map(candidates.map(p=>[p,prior.reduce((n,c)=>n+(distance(p,c.point)<5.5?c.weight:0),0)]))
  const searches=base
    ? Array.from({length:8},(_,i)=>[base.position[0]+Math.cos((i+cpu.searchIndex)*Math.PI/4)*3.4,base.position[1]+Math.sin((i+cpu.searchIndex)*Math.PI/4)*3.4] as Point)
    : [] as Point[]
  if(!base)for(const point of candidates.sort((a,b)=>interest.get(b)!-interest.get(a)!||distance(a,view.home)-distance(b,view.home))) {
    // Rejected neighboring grid points must not suppress later alternatives.
    if(searches.every(selected=>distance(point,selected)>3.5))searches.push(point)
    if(searches.length>=profile.sectors)break
  }
  const reconBudget=cpu.lastReconLost?Math.min(48,flightRangeFor(recon)):flightRangeFor(recon)
  const searchRoutes=remaining===1?[]:searches.slice(0,profile.sectors).flatMap(point=>{
    const routes=missionOrders(view,recon,'search-area',point,work,reconBudget)
    if(witnessedFighters)routes.push(...missionOrders(view,recon,'search-area',point,work,36))
    // A short pass can observe a likely cluster without orbiting over its defenses.
    const field=formationField(view.assets,recon.id)
    if(field && isOperationalAirfield(field) && recon.aircraft>0 && recon.status!=='trapped'){
      const from=field.position, d=distance(from,point)
      const radius=groundObservationRange(recon.role,recon)
      if(d>radius){
        const center=releaseToward(from,point,radius*.75)
        const x=(point[0]-from[0])/d, y=(point[1]-from[1])/d
        const edge=(offset:number):Point=>[center[0]-y*offset,center[1]+x*offset]
        for(const width of [radius,-radius]){
          const route=[from,edge(width),edge(-width)]
          const order={...recon,mission:'search-area' as const,route,routeIngress:route,sortieOrdered:true,plannedRecoveryFieldId:field.id}
          const recovery=recoveryView(view,order)
          if(recovery?.valid&&recovery.missionDistance<=reconBudget+.001){
            routes.push(order)
            work.rankedRoutes=(work.rankedRoutes??0)+1
          }
        }
      }
    }
    return routes
  })
  const reconOptions=[hold(view,recon),...searchRoutes.flatMap(o=>(['aggressive','conservative'] as const).map(reconPosture=>({...o,reconPosture})))]
  function information(order:Squadron):number {
    if(order.sortieOrdered===false)return 0
    return collect([order],confidence)*Math.min(1,(remaining-1)/2)
  }
  const rankedRecon=reconOptions.sort((a,b)=>information(b)-information(a)||riskOf(a)-riskOf(b)||routeDistance(a.route)-routeDistance(b.route))
  const sortedRecon:Squadron[]=[]
  for(const order of rankedRecon)if(sortedRecon.filter(o=>o.reconPosture===order.reconPosture).length<3&&sortedRecon.every(o=>o.reconPosture!==order.reconPosture||distance(o.routeIngress.at(-1)!,order.routeIngress.at(-1)!)>2.5)){sortedRecon.push(order);if(sortedRecon.length===6)break}
  const pairedRecon=(['aggressive','conservative'] as const).flatMap(posture=>{const order=sortedRecon.find(o=>o.sortieOrdered!==false&&o.reconPosture===posture);return order?[order]:[]})
  const add=(id:string,summary:string,order:Squadron,predicted:Partial<PredictedEffects>,reconOrder?:Squadron,baseAttack?:BaseAttackEstimate):void=>{
    if(!reconOrder){
      add(id+':recon-hold',summary,order,predicted,hold(view,recon),baseAttack)
      for(const r of pairedRecon)add(`${id}:recon-${r.reconPosture}`,summary,order,predicted,r,baseAttack)
      return
    }
    const orders=cpu.formations.map(f=>f.id===order.id?order:f.id===reconOrder.id?reconOrder:hold(view,f)),ids=new Set(orders.filter(o=>o.sortieOrdered!==false).map(o=>o.id))
    const check=validateRecoveryPackage({playerAssets:view.assets,squadrons:orders,terrain:view.context.terrain},flightRangeFor,ids)
    if(!check.valid){work.rejected.push(`${id}: ${check.reason}`);return}
    const protectedRisk=protectedRisks(view,orders,riskOf,forecasts.launchRisk),returnConfidence=(o:Squadron)=>Math.max(0,1-protectedRisk(o)/Math.max(25,(o.strength??100)+20))
    const loss=(o:Squadron)=>forecasts.paths(o).reduce((n,f)=>n+f.probability*Math.min(o.aircraft,protectedRisk(f.order)/100*o.maxAircraft),0)
    const effects={...emptyEffects(),informationGain:Math.min(1,collect(orders,returnConfidence))*Math.min(1,(remaining-1)/2),expectedAircraftLoss:orders.reduce((n,o)=>n+(o.sortieOrdered===false?0:loss(o)),0),ingressAircraftLoss:orders.reduce((n,o)=>n+(o.sortieOrdered===false?0:o.mission==='base-strike'?Math.min(o.aircraft,ingressRisk(o)/100*o.maxAircraft):loss(o)),0),...predicted}
    packages.push({id,summary,orders,purchases:[],baseAttack,baseReleases:baseReleases(order,baseAttack,homeId),predicted:effects,checks:['shared recovery / capacity / fuel','recovered targets','one order per formation']})
  }
  add('save','Hold aircraft and preserve cash.',hold(view,fighter),{},hold(view,recon))
  add('search','Collect actionable reconnaissance.',hold(view,fighter),{})
  if(!base&&remaining>1) {
    for(const point of searches.slice(0,profile.sectors)) {
      const origin=formationField(view.assets,fighter.id)?.position??view.home
      const length=Math.max(.01,distance(origin,point)), scale=Math.min(1,18/length)
      const station:Point=[origin[0]+(point[0]-origin[0])*scale,origin[1]+(point[1]-origin[1])*scale]
      for(const order of missionOrders(view,fighter,'transit',station,work))for(const r of sortedRecon)
        add(`collect:${station}:${r.route.at(-1)}`,'Collect actionable base intelligence and return to the operating field.',order,{},r)
    }
  }
  const traffic=cpu.traffic.filter(t=>view.round-t.observedRound<=2)
  const points=[view.home,...(base?[[view.home[0]+(base.position[0]-view.home[0])/distance(base.position,view.home)*8,view.home[1]+(base.position[1]-view.home[1])/distance(base.position,view.home)*8] as Point]:[]),...view.assets.filter(a=>a.kind==='sam'&&a.health>0).map(a=>a.position),...traffic.filter(t=>distance(t.position,view.home)<12).slice(-2).map(t=>{
    const angle=t.bearing??Math.atan2(t.position[1]-view.home[1],t.position[0]-view.home[0]);return [view.home[0]+Math.cos(angle)*8,view.home[1]+Math.sin(angle)*8] as Point
  })]
  const nearbyBearings=traffic.filter(t=>distance(t.position,view.home)<14).map(t=>t.bearing??Math.atan2(t.position[1]-view.home[1],t.position[0]-view.home[0]))
  if(nearbyBearings.length){const angle=Math.atan2(nearbyBearings.reduce((n,a)=>n+Math.sin(a),0),nearbyBearings.reduce((n,a)=>n+Math.cos(a),0));points.push([view.home[0]+Math.cos(angle)*8,view.home[1]+Math.sin(angle)*8])}
  // Credit defense at the time it can reach the approach. A contested
  // corridor is often exactly where an interceptor needs to be.
  if(!nearbyBearings.length&&base&&view.homeHealth<100)
    nearbyBearings.push(Math.atan2(base.position[1]-view.home[1],base.position[0]-view.home[0]))
  const interceptReadiness=(order:Squadron)=>{
    const path=order.routeIngress
    const direct=distance(path[0],path.at(-1)!)
    const travel=routeDistance(path)
    if(travel<.001)return 1
    const release=base?Math.max(0,distance(view.home,base.position)-BASE_STRIKE_RANGE)/FLIGHT_SPEED.fighter:Infinity
    return Math.min(1,direct/travel,release*flightSpeedFor(order)/travel)
  }
  for(const point of points)for(const order of missionOrders(view,fighter,'defensive-cap',point,work)) {
    const coverage=nearbyBearings.length?nearbyBearings.reduce((n,a)=>{
      const approach:Point=[view.home[0]+Math.cos(a)*7,view.home[1]+Math.sin(a)*7]
      return n+Math.exp(-((distance(approach,point)/4)**2))
    },0)/nearbyBearings.length:1
    add(`protect:${point}`,'Protect home and the observed approach.',order,{ownBaseRiskReduced:Math.min(1,threat*.35+.02)*coverage*interceptReadiness(order)*Math.min(1,(fighter.strength??100)/100)})
  }
  for(const contact of traffic.slice(-2))for(const order of missionOrders(view,fighter,'forward-patrol',contact.position,work))add(`patrol:${contact.position}`,'Contest a recently observed traffic sector.',order,{ownBaseRiskReduced:threat*.2*interceptReadiness(order),futureStrikeAccessGain:0})
  for(const r of sortedRecon.filter(o=>o.sortieOrdered!==false)) {
    if(!fighter.aircraft||fighter.status==='trapped')continue
    const field=formationField(view.assets,fighter.id)
    if(!field||!isOperationalAirfield(field))continue
    const route=maxEscortRoute(field.position,r.route,field.position,flightRangeFor(fighter))
    if(route.length>1) {
      const escort={...fighter,mission:'defensive-cap' as const,route,routeIngress:route,protectedTargetId:recon.id,protectedPoint:undefined,strikeTargetId:undefined,sortieOrdered:true,plannedRecoveryFieldId:field.id}
      if(recoveryView(view,escort)?.valid)add(`escort:${r.route.at(-1)}`,'Cover collection against observed or uncertain public fighter capability.',escort,{},r)
    }
  }
  const bestBaseRisk=baseOrders.length?Math.min(...baseOrders.map(o=>orderRisk(view,o))):0
  for(const site of cpu.sites.filter(s=>s.health>0&&s.kind!=='decoy')) {
    const after=cpu.sites.filter(s=>s.id!==site.id)
    const followups=base&&site.kind!=='base'&&baseOrders.length?baseOrders.map(o=>estimateBaseAttack(view,o,after)):[]
    const followup=followups.sort((a,b)=>b.damageNow-a.damageNow||a.releaseSeconds-b.releaseSeconds)[0]
    for(const order of site.kind==='base'?baseOrders:strikeOrders(view,fighter,site,work)) {
      const attack=estimateBaseAttack(view,order),payload=groundAttackDamage(fighter,site.kind)
      const delivered=site.kind==='base'?attack.damageNow:payload*Math.max(0,1-ingressRisk(order)/Math.max(1,fighter.strength??100))
      const survive=payload?delivered/payload:0
      const baseDamage=site.kind==='base'?Math.min(1,attack.damageNow/site.health):0
      const suppressionTurns=Math.ceil(site.health/Math.max(1,delivered)), payoff=suppressionTurns+1
      const reduction=baseOrders.length?Math.max(0,bestBaseRisk-Math.min(...baseOrders.map(o=>orderRisk(view,o,after))))/100:0
      const suppression=base&&remaining>=payoff?reduction*survive/suppressionTurns:0
      const operation=site.kind==='base'?attack
        :suppression>0&&followup?{damageNow:0,followupDamage:followup.damageNow*Math.max(0,1-orderRisk(view,order)/Math.max(1,fighter.strength??100)),preparationRounds:suppressionTurns,releaseSeconds:followup.releaseSeconds}:undefined
      add(`strike:${site.id}:${order.route.at(-1)}`,`Strike recovered ${site.kind} ${site.id}; expected ${Math.round(survive*payload)} damage.`,order,{baseDamage,futureStrikeAccessGain:suppression,roundsUntilPayoff:site.kind==='base'?0:suppressionTurns},undefined,operation)
    }
  }
  for(const field of view.assets.filter(a=>a.kind==='fob'&&isOperationalAirfield(a))) {
    if(formationField(view.assets,fighter.id)?.id===field.id)continue
    const gain=stagingGain(view,fighter,field.position)
    if(gain<=0)continue
    for(const order of missionOrders(view,fighter,'transit',field.position,work))if(order.plannedRecoveryFieldId===field.id)add(`transit:${field.id}`,`Transit to ${field.id} to improve strike access to ${base?.id}.`,order,{futureStrikeAccessGain:gain,roundsUntilPayoff:1})
  }
  return packages
}

/** Bounded multi-site bomber sorties. Coordinates come only from recovered CPU reports. */
export function bomberActions(view:CpuPlanningView,work:RouteWork,bomber:Squadron):TacticalPackage[] {
  const field=formationField(view.assets,bomber.id)
  if(!field||!isOperationalAirfield(field)||bomber.aircraft<=0||bomber.status==='trapped')return []
  const known=view.cpu.sites.filter(site=>site.health>0).map(site=>({
    ...site,intel:'confirmed' as const,confidence:100,hidden:false,struck:false,
  } as Asset))
  const reports=view.cpu.sites.filter(site=>site.health>0&&site.kind!=='decoy').sort((a,b)=>
    (a.kind==='base'?0:a.kind==='sam'?1:a.kind==='radar'?2:a.kind==='aaa'?3:4)-
    (b.kind==='base'?0:b.kind==='sam'?1:b.kind==='radar'?2:b.kind==='aaa'?3:4)||
    distance(field.position,a.position)-distance(field.position,b.position)||a.id.localeCompare(b.id)).slice(0,6)
  const sequences=new Map<string,CpuSiteReport[]>()
  for(const first of reports){
    const sequence:CpuSiteReport[]=[first];let current=first.position
    sequences.set(first.id,[...sequence])
    const remaining=reports.filter(site=>site.id!==first.id)
    while(sequence.length<3&&remaining.length){
      remaining.sort((a,b)=>distance(current,a.position)-distance(current,b.position)||a.id.localeCompare(b.id))
      const target=remaining.shift()!
      sequence.push(target);current=target.position
      sequences.set(sequence.map(site=>site.id).join('|'),[...sequence])
    }
  }
  const packages:TacticalPackage[]=[]
  const homeId=view.assets.find(site=>site.kind==='base')?.id
  const objective=view.cpu.sites.find(site=>site.kind==='base'&&site.health>0)
  const range=groundAttackProfile(bomber).releaseRange
  const followup=objective&&view.round<CAMPAIGN_ROUND_LIMIT
    ? [field.position,releaseToward(field.position,objective.position,range),field.position] : undefined
  const approach=followup&&routeFuelCost(followup,view.context.terrain)<=flightRangeFor(bomber)+.001?followup:undefined
  for(const sequence of sequences.values()){
    const route:Point[]=[field.position]
    for(const site of sequence)route.push(releaseToward(route.at(-1)!,site.position,range))
    const assignments=sequence.map((site,index)=>({targetId:site.id,routeIndex:index+1}))
    let order:Squadron={...bomber,mission:'bomb',route,routeIngress:route,bombingTargets:assignments,sortieOrdered:true,
      protectedTargetId:undefined,protectedPoint:undefined,strikeTargetId:undefined,plannedRecoveryFieldId:field.id}
    const recovery=recoveryView(view,order)
    if(!recovery?.valid){work.rejected.push(recovery?.reason??'No legal bomber recovery');continue}
    order={...order,route:recovery.normalizedRoute,routeIngress:recovery.normalizedRoute,plannedRecoveryFieldId:recovery.intendedField.id}
    if(validateBomberOrder(order,field,known,recovery.intendedField,view.context.terrain))continue
    const orders=view.cpu.formations.map(formation=>formation.id===bomber.id?order:hold(view,formation))
    const active=new Set([bomber.id])
    const valid=validateRecoveryPackage({playerAssets:view.assets,squadrons:orders,terrain:view.context.terrain},flightRangeFor,active)
    if(!valid.valid){work.rejected.push(valid.reason??'Bomber package failed shared recovery validation');continue}
    const baseIndex=sequence.findIndex(site=>site.kind==='base')
    const base=sequence[baseIndex]
    const defenses=sequence.filter(site=>site.kind==='sam'||site.kind==='aaa'||site.kind==='radar')
    let access=0
    if(!base&&approach&&defenses.length){
      const remaining=view.cpu.sites.filter(site=>!defenses.includes(site))
      access=Math.min(1,Math.max(0,cpuRouteRisk(approach,bomber.role,view.cpu.sites,bomber)-cpuRouteRisk(approach,bomber.role,remaining,bomber))/100)
    }
    const risk=orderRisk(view,order)
    // Later releases and recovery cannot damage a payload already away.
    const ingress=base?{...order,route:route.slice(0,baseIndex+2)}:order
    const attack=base?estimateBaseAttack(view,ingress,view.cpu.sites,risk):undefined
    const baseDamage=attack?.damageNow??0
    packages.push({id:`bomb:${assignments.map(a=>a.targetId).join('|')}:${JSON.stringify(route)}`,
      summary:`Bomb ${sequence.map(site=>`${site.kind} ${site.id}`).join(', ')} with ${bomber.callsign}.`,orders,purchases:[],baseAttack:attack,baseReleases:baseReleases(order,attack,homeId),
      predicted:{...emptyEffects(),baseDamage:base?Math.min(1,baseDamage/base.health):0,
        futureStrikeAccessGain:access,roundsUntilPayoff:access>0?1:0,expectedAircraftLoss:Math.min(bomber.aircraft,risk/100*bomber.maxAircraft),
        ingressAircraftLoss:Math.min(bomber.aircraft,orderRisk(view,ingress,view.cpu.sites,false)/100*bomber.maxAircraft)},
      checks:['confirmed CPU site reports','ordered three-payload limit','shared recovery and range validation']})
  }
  // A bomber may also reposition to an operational forward field. CPU site and
  // territory knowledge remain restricted to its planning view.
  if(objective)for(const destination of view.assets.filter(asset=>asset.kind==='fob'&&isOperationalAirfield(asset)&&asset.id!==field.id)){
    for(const order of missionOrders(view,bomber,'transit',destination.position,work)){
      if(order.plannedRecoveryFieldId!==destination.id)continue
      const access=stagingGain(view,bomber,destination.position)
      if(access<=0)continue
      const orders=view.cpu.formations.map(formation=>formation.id===bomber.id?order:hold(view,formation))
      packages.push({id:`bomber-transit:${destination.id}`,summary:`Stage ${bomber.callsign} at ${destination.id} for shorter bombing runs.`,orders,purchases:[],
        predicted:{...emptyEffects(),futureStrikeAccessGain:access,roundsUntilPayoff:1},checks:['operational recovery field','shared recovery and capacity validation']})
    }
  }
  return packages
}
/** One shared capability library per fighter, then compatible joint packages.
 * Retain diverse single-actor options before the bounded Cartesian product;
 * a second fighter can strike, screen, collect or stage independently. */
export function generateActions(view:CpuPlanningView,work:RouteWork):TacticalPackage[] {
  const roster=view.cpu.formations.filter(f=>f.role==='fighter')
  // Bound coordinated searches to two aircraft while evaluating each usable
  // fighter's individual routes, including freshly purchased formations.
  const active=roster.filter(f=>f.aircraft>0&&f.status!=='trapped')
  const fighters=active.length?active:roster.slice(0,1)
  const forecasts=reconForecasts(view)
  const discoveryPayoff=discoveryAttackValue(view)
  const groundRisk=residualApproachRisk(view)
  const strikeWindow=homeStrikeWindow(view,groundRisk)
  const homeId=view.assets.find(site=>site.kind==='base')?.id
  const libraries=fighters.map(f=>fighterActions(view,work,f,forecasts,groundRisk).map(p=>({...p,discoveryPayoff})))
  const bomberPackages=view.cpu.formations.filter(f=>f.role==='bomber').flatMap(bomber=>bomberActions(view,work,bomber))
  const scores=new WeakMap<TacticalPackage,number>()
  const score=(p:TacticalPackage)=>{let value=scores.get(p);if(value===undefined){value=Object.values(contribution(view,p,strikeWindow)).reduce((n,v)=>n+v,0);scores.set(p,value)}return value}
  for(const candidate of [...bomberPackages]){
    const bomber=candidate.orders.find(o=>o.sortieOrdered!==false&&o.mission==='bomb')
    if(!bomber)continue
    for(const fighter of active){
      const field=formationField(view.assets,fighter.id)
      if(!field||!isOperationalAirfield(field))continue
      const route=maxEscortRoute(field.position,bomber.route,field.position,flightRangeFor(fighter))
      if(route.length<=1)continue
      const escort:Squadron={...fighter,mission:'defensive-cap',route,routeIngress:route,sortieOrdered:true,
        plannedRecoveryFieldId:field.id,protectedTargetId:bomber.id,protectedPoint:undefined,strikeTargetId:undefined}
      const orders=candidate.orders.map(o=>o.id===fighter.id?escort:o)
      const valid=validateRecoveryPackage({playerAssets:view.assets,squadrons:orders,terrain:view.context.terrain},flightRangeFor,new Set([bomber.id,fighter.id]))
      if(!valid.valid)continue
      const risk=protectedRisks(view,orders,o=>orderRisk(view,o),()=>0)
      const loss=(o:Squadron)=>Math.min(o.aircraft,risk(o)/100*o.maxAircraft)
      const predicted={...candidate.predicted,expectedAircraftLoss:loss(bomber)+loss(escort)}
      const base=view.cpu.sites.find(s=>s.kind==='base'&&s.health>0)
      let attack=candidate.baseAttack
      if(base&&attack){
        const index=bomber.bombingTargets!.find(t=>t.targetId===base.id)!.routeIndex
        const ingress={...bomber,route:bomber.route.slice(0,index+1)}
        const exposure=orderRisk(view,ingress,view.cpu.sites,false)
        const ground=cpuRouteRisk(ingress.route,bomber.role,view.cpu.sites,bomber,attack.releaseSeconds)
        const coverage=estimateEscortCoverage({escortRoute:route,protectedRoute:ingress.route,escortSpeed:flightSpeedFor(fighter),
          protectedSpeed:flightSpeedFor(bomber),recoveryPoint:field.position,maxDistance:flightRangeFor(fighter)})
        const protectedRisk=exposure-Math.max(0,exposure-ground)*coverage.percent/100*.6
        const strength=bomber.strength??100
        attack={...attack,damageNow:groundAttackDamage(bomber,'base')*Math.max(0,1-protectedRisk/Math.max(1,strength))}
        predicted.baseDamage=Math.min(1,attack.damageNow/base.health)
        predicted.ingressAircraftLoss=loss(escort)+Math.min(bomber.aircraft,protectedRisk/100*bomber.maxAircraft)
      }
      bomberPackages.push({...candidate,id:`${candidate.id}:escort:${fighter.id}`,orders,baseAttack:attack,baseReleases:baseReleases(bomber,attack,homeId),predicted,
        summary:`${fighter.callsign} escorts ${bomber.callsign} on the bombing run.`})
    }
  }
  const complete=(plans:TacticalPackage[])=>{
    const packages=bomberPackages.length ? [...plans,...bomberPackages,...mixedPackages(view,plans,bomberPackages,score)] : plans
    return strikeWindow ? packages.map(plan=>plan.baseReleases ? {...plan,homeStrikeWindow:strikeWindow} : plan) : packages
  }
  if(libraries.length===1)return complete(libraries[0])
  const result:TacticalPackage[]=libraries.flatMap((library,i)=>library.map(p=>({...p,id:i===0&&p.id==='save'?'save':fighters[i].id+':'+p.id})))
  const reconKey=(p:TacticalPackage)=>JSON.stringify(p.orders.find(o=>o.role==='recon'&&o.sortieOrdered!==false))
  const scoutingStation=(o:Squadron)=>o.routeIngress.reduce((best,p)=>distance(p,o.routeIngress[0])>distance(best,o.routeIngress[0])?p:best,o.routeIngress[0])
  const shortlist=(library:TacticalPackage[],fighter:Squadron,key:string)=>{
    const ranked=library.filter(p=>reconKey(p)===key).sort((a,b)=>score(b)-score(a)||a.id.localeCompare(b.id))
    const categories=new Map<string,TacticalPackage>()
    for(const p of ranked){
      const o=p.orders.find(o=>o.id===fighter.id)!
      const category=o.sortieOrdered===false?'hold':o.protectedTargetId?'escort':o.mission+':'+(o.strikeTargetId??o.plannedRecoveryFieldId??'')
      if(!categories.has(category))categories.set(category,p)
    }
    const diverse=[...categories.values()].sort((a,b)=>score(b)-score(a)||a.id.localeCompare(b.id)).slice(0,8)
    // A fast release can become the best option only when another fighter
    // supplies the finishing payload. Preserve it before joint evaluation.
    const strikeTargets=[...new Set(ranked.flatMap(p=>{const o=p.orders.find(o=>o.id===fighter.id)!;return o.sortieOrdered!==false&&o.mission==='base-strike'?[o.strikeTargetId]:[]}))]
    for(const target of strikeTargets){
      const fastest=ranked.filter(p=>{const o=p.orders.find(o=>o.id===fighter.id)!;return o.sortieOrdered!==false&&o.mission==='base-strike'&&o.strikeTargetId===target}).sort((a,b)=>routeDistance(a.orders.find(o=>o.id===fighter.id)!.route)-routeDistance(b.orders.find(o=>o.id===fighter.id)!.route))[0]
      if(fastest&&!diverse.includes(fastest)&&diverse.length<12)diverse.push(fastest)
    }
    // Independent scouts can cover different regions. Keep spatial alternatives
    // until joint collection is evaluated instead of collapsing all Transit
    // scouting routes into the same single-actor mission category.
    for(const p of ranked){
      const o=p.orders.find(o=>o.id===fighter.id)!
      if(diverse.length>=8)break
      if(o.sortieOrdered===false||o.mission!=='transit')continue
      if(diverse.every(q=>{const other=q.orders.find(o=>o.id===fighter.id)!;return other.mission!=='transit'||distance(scoutingStation(other),scoutingStation(o))>3.5}))diverse.push(p)
    }
    if(view.cpu.difficulty==='hard'&&base?.health) {
      const best=ranked.find(p=>{const o=p.orders.find(o=>o.id===fighter.id)!;return o.mission==='base-strike'&&o.strikeTargetId===base.id})
      const bestOrder=best?.orders.find(o=>o.id===fighter.id)
      if(bestOrder&&diverse.length<12) {
        const alternative=ranked.find(p=>{
          const o=p.orders.find(o=>o.id===fighter.id)!
          return o.mission==='base-strike'&&o.strikeTargetId===base.id&&differentStrikeIngress(o,bestOrder,base.position)
        })
        if(alternative&&!diverse.includes(alternative))diverse.push(alternative)
      }
    }
    return diverse
  }
  const collect=collectionScorer(view,undefined,forecasts.paths),base=view.cpu.sites.find(s=>s.kind==='base'&&s.health>0)
  // Same conservative, authorized-information uncertainty as the single-actor library.
  const prior=base?[{point:base.position,weight:1}]:searchPrior(view),total=prior.reduce((n,p)=>n+p.weight,0)
  const witnessed=view.cpu.traffic.some(t=>t.role==='fighter'&&view.round-t.observedRound<=2)
  const risks=new WeakMap<Squadron,number>()
  const risk=(o:Squadron)=>{let value=risks.get(o);if(value===undefined){const recovery=view.assets.find(a=>a.id===o.plannedRecoveryFieldId)?.position??view.home;const launch=forecasts.launchRisk(o),extra=launch>0?Math.max(0,launch-cpuRouteRisk([...o.route,recovery],o.role,view.cpu.sites,o)):0;value=orderRisk(view,o)+extra+(o.sortieOrdered!==false&&!witnessed&&total?prior.reduce((n,p)=>n+(covers(o.route,p.point,4.5)?p.weight:0),0)/total*(o.role==='fighter'?60:25):0);risks.set(o,value)}return value}
  const ingressRisks=new WeakMap<Squadron,number>()
  const ingressRisk=(o:Squadron)=>{let value=ingressRisks.get(o);if(value===undefined){value=orderRisk(view,o,view.cpu.sites,false);ingressRisks.set(o,value)}return value}
  const keys=[...new Set(libraries[0].map(reconKey))]
  const secondShortlists = new Map(keys.map(key => [key, shortlist(libraries[1], fighters[1], key)]))
  for(const key of keys)for(const a of shortlist(libraries[0],fighters[0],key))for(const b of secondShortlists.get(key)!) {
    const orders=a.orders.map(o=>o.id===fighters[1].id?b.orders.find(f=>f.id===o.id)!:o)
    const ids=new Set(orders.filter(o=>o.sortieOrdered!==false).map(o=>o.id))
    if(!validateRecoveryPackage({playerAssets:view.assets,squadrons:orders,terrain:view.context.terrain},flightRangeFor,ids).valid)continue
    const protectedRisk=protectedRisks(view,orders,risk,forecasts.launchRisk),confidence=(o:Squadron)=>Math.max(0,1-protectedRisk(o)/Math.max(25,(o.strength??100)+20))
    const loss=(o:Squadron)=>forecasts.paths(o).reduce((n,f)=>n+f.probability*Math.min(o.aircraft,protectedRisk(f.order)/100*o.maxAircraft),0)
    const baseAttack=combineAttacks(base?.health??100,a,b)
    result.push({id:`joint:${a.id}|${b.id}`,summary:`${fighters[0].callsign}: ${a.summary} ${fighters[1].callsign}: ${b.summary}`,orders,purchases:[],baseAttack,baseReleases:combineReleases(a,b),discoveryPayoff,
      predicted:{...emptyEffects(),informationGain:Math.min(1,collect(orders,confidence))*Math.min(1,((CAMPAIGN_ROUND_LIMIT - view.round))/2),baseDamage:Math.min(1,a.predicted.baseDamage+b.predicted.baseDamage),
        ownBaseRiskReduced:Math.min(1,a.predicted.ownBaseRiskReduced+b.predicted.ownBaseRiskReduced),futureStrikeAccessGain:Math.min(1,a.predicted.futureStrikeAccessGain+b.predicted.futureStrikeAccessGain),
        expectedAircraftLoss:orders.reduce((n,o)=>n+(o.sortieOrdered===false?0:loss(o)),0),ingressAircraftLoss:orders.reduce((n,o)=>n+(o.sortieOrdered===false?0:o.mission==='base-strike'?Math.min(o.aircraft,ingressRisk(o)/100*o.maxAircraft):loss(o)),0),roundsUntilPayoff:Math.max(a.predicted.roundsUntilPayoff,b.predicted.roundsUntilPayoff)},checks:a.checks})
  }
  return complete(result)
}
