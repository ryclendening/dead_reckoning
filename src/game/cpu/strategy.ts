import { CAMPAIGN_ROUND_LIMIT } from '../campaign'
import { formationField, isOperationalAirfield } from '../forwardBasing'
import { observedContactThreat, observedThreat } from './placement'
import { groundAttackDamage, FIGHTER_STRIKE_DAMAGE, GROUND_ATTACK_IMPACT_SECONDS } from '../strikeRules'
import type { CpuPlanningView } from './planningView'
import type { BaseAttackEstimate, CpuDecisionTrace, CpuIntent, HomeStrikeWindow, TacticalPackage } from './types'
import { forecastStrikeRace } from './strikeForecast'

const intentions:CpuIntent[]=['discover','protect-base','expand-defense','forward-position','suppress-defenses','strike-base','contest-air']
/** Discounted base HP removed by a repeated, currently achievable capability.
 * Preparation consumes real campaign rounds. No invented repairs, opponent
 * actions, or future observations are included in this estimate. */
export function baseAttackValue(view:CpuPlanningView,p:TacticalPackage,attack=p.baseAttack):number {
  const base=view.cpu.sites.find(s=>s.kind==='base'&&s.health>0)
  if(!base||!attack)return p.predicted.baseDamage
  const remaining=(CAMPAIGN_ROUND_LIMIT + 1 - view.round),discount=.72
  let health=base.health,value=0
  for(let offset=0;offset<remaining;offset++) {
    const available=offset===0?attack.damageNow:offset>=Math.max(1,attack.preparationRounds)?attack.followupDamage:0
    const damage=Math.min(health,Math.max(0,available))
    value+=damage/base.health*discount**offset
    health-=damage
    if(health<=.001){value+=.75*discount**offset;break}
  }
  // Among otherwise equivalent strikes, prefer releasing earlier. A lengthy
  // recovery does not delay the current payload; ingress time does.
  return value*(attack.confidence??1)/(1+attack.releaseSeconds/100)
}

function currentRoundAttack(
  p: TacticalPackage, health: number, impactSeconds: number, pressure: number,
): BaseAttackEstimate | undefined {
  if (!p.baseAttack || !p.baseReleases?.length) return p.baseAttack
  const releases = p.baseReleases.length > 1 ? [...p.baseReleases].sort((a,b)=>a.seconds-b.seconds) : p.baseReleases
  let damageNow = 0
  let releaseSeconds = 0
  for (const release of releases) {
    // The existing half-second transition is in simulation time. Field loss
    // can prevent a release, while a payload already away still resolves.
    const late = pressure && release.recoversAtHome ? 1 / (1 + Math.exp((impactSeconds - release.seconds) / .5)) : 0
    damageNow += release.damage * (1 - pressure * late)
    releaseSeconds = release.seconds
    if (damageNow >= health) break
  }
  return {...p.baseAttack,damageNow:Math.min(health,damageNow),releaseSeconds}
}
/** Value a recovered discovery by the currently owned strike capability it
 * could enable next round. Public opening geography is within fighter reach;
 * a subsequently recovered outlying target still needs real routes/staging. */
export function discoveryAttackValue(view:CpuPlanningView):number {
  const payload=view.cpu.formations.filter(f=>(f.role==='fighter'||f.role==='bomber')&&f.aircraft>0&&f.status!=='trapped'&&view.assets.some(a=>a.id===formationField(view.assets,f.id)?.id&&isOperationalAirfield(a)))
    .reduce((n,f)=>n+groundAttackDamage(f,'base'),0)
  let health=100,value=0
  for(let offset=1;offset<(CAMPAIGN_ROUND_LIMIT + 1 - view.round);offset++) {
    const damage=Math.min(health,payload)
    value+=damage/100*.72**offset;health-=damage
    if(health<=0){value+=.75*.72**offset;break}
  }
  return value
}
function advances(intent:CpuIntent,p:TacticalPackage,c:Record<string,number>):boolean {
  const e=p.predicted
  switch(intent) {
    case 'discover':return e.informationGain>0&&e.baseDamage===0&&c.survival<c.discovery&&c.discovery>=c.access
    case 'protect-base':return e.ownBaseRiskReduced>0&&c.survival>=c.discovery&&e.baseDamage===0
    case 'expand-defense':return e.defenseCoverageGain>0||(e.reconDenial??0)>0||(e.opponentAttrition??0)>0
    case 'forward-position':return e.futureStrikeAccessGain>0&&(p.orders.some(o=>o.mission==='transit'&&o.sortieOrdered!==false)||p.purchases.some(c=>c.actionId==='build-fob'))
    case 'suppress-defenses':return e.futureStrikeAccessGain>0&&e.baseDamage===0&&p.orders.some(o=>o.sortieOrdered!==false&&(o.mission==='base-strike'||o.mission==='bomb'))
    case 'strike-base':return e.baseDamage>0
    case 'contest-air':return e.baseDamage===0&&p.orders.some(o=>o.mission==='forward-patrol'&&o.sortieOrdered!==false)
  }
}
/** All goals use the same measured effects and common campaign contribution scale. */
export function contribution(view:CpuPlanningView,p:TacticalPackage,strikeWindow=p.homeStrikeWindow):Record<string,number> {
  return evaluateContribution(view,p,strikeWindow).components
}
function evaluateContribution(view:CpuPlanningView,p:TacticalPackage,strikeWindow:HomeStrikeWindow|undefined) {
  const e=p.predicted,remaining=(CAMPAIGN_ROUND_LIMIT + 1 - view.round), horizon=Math.max(0,(remaining-e.roundsUntilPayoff)/remaining)
  const health=view.homeHealth
  // The second useful defensive layer can matter; saturation prevents spending
  // every remaining Logistics point on capacity beyond the immediate need.
  const protection=(1-Math.exp(-3*e.ownBaseRiskReduced))*(.6+.4*(100-health)/100)
  const base=view.cpu.sites.find(s=>s.kind==='base'&&s.health>0)
  const airCover=p.preReleaseAirCover??e.ownBaseRiskReduced
  const pressure=strikeWindow ? strikeWindow.pressure*(1-airCover) : 0
  const attack=base ? currentRoundAttack(p,base.health,strikeWindow?.impactSeconds??Infinity,pressure) : p.baseAttack
  let operation=baseAttackValue(view,p,attack)
  const finishesNow=!!base&&e.baseDamage>0&&!!attack&&attack.damageNow>=base.health
  const opposingRelease=(strikeWindow?.impactSeconds??Infinity)-GROUND_ATTACK_IMPACT_SECONDS
  // A nonlethal hit cannot break a deadline draw. Test the actual payload
  // of the assigned formations before applying uncertain ingress losses.
  const finalRound=remaining===1
  const capacity=base&&finalRound?p.orders.reduce((sum,o)=>{
    if(o.sortieOrdered===false)return sum
    const aimed=o.mission==='base-strike'&&o.strikeTargetId===base.id
      || o.mission==='bomb'&&o.bombingTargets?.some(t=>t.targetId===base.id)
    return sum+(aimed?groundAttackDamage(o,'base'):0)
  },0):0
  const futile=finalRound&&base&&capacity<base.health&&e.baseDamage>0&&observedThreat(view)>0
  // Follow-up sorties depend on the airfield surviving the current round.
  // Discount only the part that requires another turn, and only by observed
  // inbound contacts: damage already taken at home does not by itself make a
  // follow-up impossible, and defense is already credited in survival above.
  if(!finalRound&&base&&attack&&!finishesNow&&health<=FIGHTER_STRIKE_DAMAGE){
    const current=attack.damageNow/base.health/(1+attack.releaseSeconds/100)
    operation-=Math.max(0,operation-current)*observedContactThreat(view)*(1-e.ownBaseRiskReduced)
  }
  const resourceLoss=finishesNow?(e.ingressAircraftLoss??e.expectedAircraftLoss):e.expectedAircraftLoss
  const future=finishesNow?0:Math.max(0,((CAMPAIGN_ROUND_LIMIT - view.round))/5)
  const collecting=p.baseAttack&&e.baseDamage===0&&!p.orders.some(o=>o.mission==='base-strike'&&o.sortieOrdered!==false)
  const components = {
    strike:futile?-.01:e.baseDamage>0?operation:0,
    survival:protection,
    // Once the opponent could have released, mutual destruction is possible.
    // A draw is halfway between a loss and a win on the completion bonus.
    drawRisk:finishesNow&&pressure>0&&attack.releaseSeconds+GROUND_ATTACK_IMPACT_SECONDS>=opposingRelease
      ? -.75*pressure/2/(1+attack.releaseSeconds/100) : 0,
    // A risky last volley can still win. Use forecast delivery as a
    // bonus only when the assigned payload is actually sufficient.
    finish:finishesNow&&remaining<=2?1:finalRound&&base&&capacity>=base.health?(attack?.damageNow??0)/base.health:0,
    // A late hit cannot stop this payload. Its value is a reduced future
    // attack or an unreturned report, and expires at the campaign deadline.
    denial:(e.reconDenial??0)*.72*future,
    enemyAttrition:(e.opponentAttrition??0)*.8*future,
    discovery:finishesNow?0:e.informationGain*(view.cpu.sites.some(s=>s.kind==='base'&&s.health>0)?.85:(p.discoveryPayoff??discoveryAttackValue(view)))*horizon,
    // A concrete base operation already includes the follow-through. Do not
    // count suppression's risk reduction again as an independent reward.
    access:p.baseAttack?collecting||e.baseDamage>0?0:operation:e.futureStrikeAccessGain*.85*horizon,
    // Concrete operations already lose value through ingress damage, reduced
    // follow-up capability or failed report recovery. Keep a residual resource
    // cost without charging the old full penalty a second time.
    attrition:finalRound?0:-resourceLoss*(p.baseAttack?.12:.26),
    spending:-e.logisticsSpent/Math.max(10,view.cpu.logistics)*(finalRound?.01:.18),
    income:(e.futureLogisticsIncome??0)/Math.max(10,view.cpu.logistics)*.18,
    delay:-e.roundsUntilPayoff/Math.max(1,remaining)*.04,
  }
  return {components:Object.fromEntries(Object.entries(components).map(([k,v])=>[k,v===0?0:v])),baseAttack:attack}
}
export function choosePackage(view:CpuPlanningView,packages:TacticalPackage[],rejected:string[],expansions:number,searches:Iterable<{optimal:boolean}|undefined>=[],phase:'plan'|'resupply'='resupply'):{package:TacticalPackage;intent:CpuIntent;trace:CpuDecisionTrace} {
  const searchResults=[...searches].filter((s):s is {optimal:boolean}=>!!s)
  const evaluations=new WeakMap<TacticalPackage,ReturnType<typeof evaluateContribution>&{score:number}>()
  const evaluate=(p:TacticalPackage)=>{let result=evaluations.get(p);if(!result){const value=evaluateContribution(view,p,p.homeStrikeWindow);result={...value,score:Object.values(value.components).reduce((a,b)=>a+b,0)};evaluations.set(p,result)}return result}
  const score=(p:TacticalPackage)=>evaluate(p).score
  const alternatives=intentions.flatMap(intent=>{
    const options=packages.filter(p=>advances(intent,p,evaluate(p).components)).sort((a,b)=>score(b)-score(a)||a.id.localeCompare(b.id))
    const best=options[0];return best?[{intent,package:best,...evaluate(best)}]:[]
  })
  const prior=view.cpu.intent??view.cpu.plan?.intent
  const validPrior=alternatives.find(c=>c.intent===prior)
  // Friction is bounded to 3 contribution points; impossible/completed goals have no entry.
  alternatives.sort((a,b)=>(b.score+(validPrior&&b.intent===prior?.03:0))-(a.score+(validPrior&&a.intent===prior?.03:0))||a.intent.localeCompare(b.intent))
  const saving=packages.find(p=>p.id==='save')??packages[0]
  const top=alternatives[0]
  const near=alternatives.filter(c=>top.score-c.score<=.06)
  const chosen=view.cpu.difficulty==='easy'&&near.length?near[Math.abs(Math.imul(view.cpu.seed+view.round,31))%near.length]:top
  const incumbent=chosen&&chosen.score>score(saving)?chosen:{intent:'protect-base' as const,package:saving,score:score(saving),components:evaluate(saving).components}
  const race=phase==='plan'?forecastStrikeRace(view,packages,incumbent.package,score):undefined
  const override=race&&race.plan!==incumbent.package?race.plan:undefined
  const selected=override?{intent:(override.baseReleases?.length?'strike-base':'protect-base') as CpuIntent,package:override,...evaluate(override)}:incumbent
  return {package:selected.package,intent:selected.intent,trace:{round:view.round,
    observedEvidenceIds:[...view.cpu.sites.map(s=>`site:${s.id}:r${s.observedRound}`),...view.cpu.traffic.map((t,i)=>`traffic:r${t.observedRound}:${t.sector??i}`),...(view.homeHealth<100?[`own-base-health:${view.homeHealth}`]:[])],
    alternatives:alternatives.map(c=>({intent:c.intent,bestPackageScore:c.score,reason:c.package.summary,components:c.components,baseAttack:c.baseAttack})),selected:selected.intent,previous:prior,scoreDelta:selected.score-(validPrior?.score??0),switchReason:override?'Changed package after comparing direct, split and screened strikes.':prior===selected.intent?'Continue feasible intent.':!validPrior?'Previous intent completed or has no feasible payoff.':'A stronger achievable package exceeds commitment friction.',chosenEffects:selected.package.predicted,chosenBaseAttack:evaluate(selected.package).baseAttack,chosenChecks:selected.package.checks,chosenReconPosture:selected.package.orders.find(o=>o.role==='recon'&&o.sortieOrdered!==false)?.reconPosture,
    chosenPackageSummary:selected.package.summary,rejected:[...new Set(rejected)].slice(0,24),work:{...(race?{strikeRacePackages:race.count}:{}),packages:packages.length,routeExpansions:expansions,routeSearches:searchResults.length,optimalRouteSearches:searchResults.filter(s=>s.optimal).length}}}
}
