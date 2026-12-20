import type { CpuPlanningView } from './planningView'
import type { TacticalPackage } from './types'
import { differentStrikeIngress } from './routes'

/** Keep a bounded, deterministic set of complete packages for Hard's final
 * race comparison. The incumbent always survives ordinary score pruning. */
export function strikeRaceShortlist(
  view:CpuPlanningView,
  plans:readonly TacticalPackage[],
  incumbent:TacticalPackage,
  score:(p:TacticalPackage)=>number,
):TacticalPackage[] {
  if(view.cpu.difficulty!=='hard')return [incumbent]
  const base=view.cpu.sites.find(site=>site.kind==='base'&&site.health>0)
  if(!base)return [incumbent]
  const ordered=[...plans].sort((a,b)=>score(b)-score(a)||a.id.localeCompare(b.id))
  const shortlist:TacticalPackage[]=[]
  const payloads=(p:TacticalPackage)=>p.orders.filter(o=>o.sortieOrdered!==false&&(
    o.mission==='base-strike'&&o.strikeTargetId===base.id||o.role==='bomber'&&o.mission==='bomb'&&o.bombingTargets?.some(t=>t.targetId===base.id)))
  const strikes=(p:TacticalPackage)=>payloads(p).filter(o=>o.mission==='base-strike')
  const finishTime=(p:TacticalPackage)=>{
    let hp=base.health
    for(const r of [...(p.baseReleases??[])].sort((a,b)=>a.seconds-b.seconds)){
      hp-=r.damage
      if(hp<=0)return r.seconds
    }
    return Infinity
  }
  const completes=(p:TacticalPackage)=>Number.isFinite(finishTime(p))
  // Swapping equivalent fighter callsigns or changing a recon order does
  // not buy another forecast. Preserve wing condition, fields and stations.
  const routeKey=(p:TacticalPackage)=>{
    const assigned=payloads(p)
    return p.orders.filter(o=>o.sortieOrdered!==false&&(assigned.includes(o)||
      o.role==='fighter'&&(o.mission==='defensive-cap'||o.mission==='forward-patrol')))
      .map(o=>JSON.stringify([o.role,o.strength,o.aircraftTypeId,o.upgrades,o.plannedRecoveryFieldId,
        o.mission,o.protectedTargetId,o.protectedPoint,o.protectRadius,o.routeIngress])).sort().join('|')
  }
  const keys=new Set<string>()
  const keep=(plan:TacticalPackage|undefined)=>{
    if(!plan||shortlist.includes(plan)||shortlist.length>=16)return
    const key=routeKey(plan)
    if(keys.has(key))return
    keys.add(key);shortlist.push(plan)
  }
  keep(incumbent)
  keep(ordered.filter(completes).sort((a,b)=>finishTime(a)-finishTime(b))[0])
  // Keep one fast direct pair and one pair with meaningfully separated ingress.
  const pairs=ordered.filter(p=>strikes(p).length>=2)
  keep(pairs.slice().sort((a,b)=>(a.baseAttack?.releaseSeconds??Infinity)-(b.baseAttack?.releaseSeconds??Infinity)||score(b)-score(a))[0])
  const separated=pairs.filter(p=>{
    const [a,b]=strikes(p)
    return differentStrikeIngress(a,b,base.position)
  })
  keep(separated[0])
  // Preserve a fast crossing flight paired with an independent flank.
  const firstRelease=(p:TacticalPackage)=>Math.min(...(p.baseReleases??[]).map(r=>r.seconds))
  keep(separated.sort((a,b)=>firstRelease(a)-firstRelease(b))[0])
  keep(ordered.find(p=>(p.baseReleases?.length??0)>1&&payloads(p).some(o=>o.role==='bomber')&&completes(p)))
  keep(ordered.find(p=>payloads(p).length>0&&p.orders.some(o=>o.sortieOrdered!==false&&!o.protectedTargetId&&o.mission==='defensive-cap')))
  keep(ordered.find(p=>payloads(p).length>0&&p.orders.some(o=>o.sortieOrdered!==false&&o.mission==='forward-patrol')))
  keep(ordered.find(p=>!payloads(p).length&&p.predicted.ownBaseRiskReduced>0))

  const addDistinct=(candidate:TacticalPackage)=>{
    const orders=strikes(candidate)
    if(!orders.length)return
    for(const prior of shortlist){
      const previous=strikes(prior)
      if(previous.length===orders.length&&previous.length>1&&previous.every(a=>orders.some(b=>a.id===b.id&&!differentStrikeIngress(a,b,base.position))))return
    }
    keep(candidate)
  }
  for(const candidate of ordered){
    if(shortlist.length>=16)break
    addDistinct(candidate)
  }
  return shortlist
}
