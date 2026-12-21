import type { CombatExchange, MatchState, RoundResult, Squadron } from './types'

export interface MissionOrderDebrief { id:string; callsign:string; purpose:string; result:string }

const distance=(a:[number,number],b:[number,number])=>Math.hypot(a[0]-b[0],a[1]-b[1])

function groundStrikeComparison(match:MatchState,result:RoundResult,exchange:CombatExchange){
  const assessment=exchange.strikeAssessment
  if(!assessment)return `${exchange.damage} DAMAGE`
  const target=result.assets.find(asset=>asset.id===exchange.defenderId)||match.enemyAssets.find(asset=>asset.id===exchange.defenderId)
  const estimate=Math.min(assessment.planTargetHealth,assessment.planDamage)
  const actual=exchange.hit?exchange.damage:0
  const strengthChanged=assessment.releaseStrength<assessment.planStrength-.5||assessment.releaseAircraft<assessment.planAircraft
  const strengthBased=exchange.weapon==='air-to-ground-missile'||target?.kind==='base'
  const releaseNote=strengthChanged
    ?strengthBased&&exchange.hit&&actual<estimate
      ?` · STRENGTH-BASED DAMAGE LOWER AT RELEASE (${Math.round(assessment.planStrength)}→${Math.round(assessment.releaseStrength)}%, ${assessment.planAircraft}→${assessment.releaseAircraft} AIRCRAFT)`
      :` · AT RELEASE ${Math.round(assessment.releaseStrength)}% STRENGTH · ${assessment.releaseAircraft} AIRCRAFT`
    :''
  return `${target?.name??target?.kind.toUpperCase()??'TARGET'} · EST. DAMAGE ${estimate} → APPLIED ${actual} HP${releaseNote}`
}

export function missionOrderDebrief(match:MatchState,result:RoundResult):MissionOrderDebrief[]{
  return result.squadrons.filter(squadron=>squadron.sortieOrdered!==false).map(squadron=>{
    const protectedFlight=squadron.protectedTargetId?match.squadrons.find(item=>item.id===squadron.protectedTargetId):undefined
    const protectedAsset=squadron.protectedPoint?match.playerAssets.find(asset=>distance(asset.position,squadron.protectedPoint!)<.02):undefined
    const recovery=result.recoveryOutcomes.find(item=>item.formationId===squadron.id)
    const field=match.playerAssets.find(asset=>asset.id===recovery?.plannedFieldId)
    let purpose=''
    if(squadron.mission==='defensive-cap')purpose=`PROTECT ${protectedFlight?.callsign??protectedAsset?.name??protectedAsset?.kind.toUpperCase()??'MAP POINT'}`
    else if(squadron.mission==='forward-patrol')purpose='PATROL ASSIGNED CORRIDOR'
    else if(squadron.mission==='base-strike')purpose=`STRIKE ${match.enemyAssets.find(asset=>asset.id===squadron.strikeTargetId)?.name??match.enemyAssets.find(asset=>asset.id===squadron.strikeTargetId)?.kind.toUpperCase()??'UNSELECTED GROUND TARGET'}`
    else if(squadron.mission==='bomb'){
      const targets=(squadron.bombingTargets??[]).map(entry=>match.enemyAssets.find(asset=>asset.id===entry.targetId)).filter(Boolean)
      purpose=`BOMB ${targets.map(asset=>asset!.name??asset!.kind.toUpperCase()).join(' → ')||'NO ASSIGNED TARGETS'}`
    }
    else if(squadron.mission==='transit')purpose=`TRANSIT TO ${field?.name??(field?.kind==='base'?'HOME BASE':field?.kind.toUpperCase()??'RECOVERY FIELD')}`
    else purpose='SEARCH ASSIGNED ROUTE'

    const related=(title:string)=>result.events.find(event=>event.title===title&&event.detail.includes(squadron.callsign))
    let outcome='NO CONTACTS · ORDER COMPLETED'
    if(squadron.mission==='base-strike'){
      const launch=related('GROUND STRIKE LAUNCHED'),failure=related('GROUND STRIKE FAILED')
      const strikes=result.combatSequences.filter(sequence=>sequence.kind==='strike').flatMap(sequence=>sequence.exchanges).filter(exchange=>exchange.attackerId===squadron.id&&exchange.weapon==='air-to-ground-missile')
      const comparison=strikes.some(exchange=>exchange.strikeAssessment)?strikes.map(exchange=>groundStrikeComparison(match,result,exchange)).join(' · '):''
      const legacy=strikes.length&&strikes.every(exchange=>!exchange.strikeAssessment)?`LAUNCHED · ${strikes.reduce((total,exchange)=>total+exchange.damage,0)} DAMAGE`:undefined
      outcome=launch?comparison||legacy||'STRIKE RELEASED · IMPACT UNRESOLVED':failure?.detail.replace(`${squadron.callsign}: `,'').replace(/\.$/,'')??'RELEASE WINDOW NOT REACHED'
    }else if(squadron.mission==='bomb'){
      const exchanges=result.combatSequences.filter(sequence=>sequence.kind==='strike').flatMap(sequence=>sequence.exchanges).filter(exchange=>exchange.attackerId===squadron.id&&exchange.weapon==='bomb')
      const missed=result.events.filter(event=>event.title==='BOMB RELEASE MISSED'&&event.detail.includes(squadron.callsign)).length
      const destroyed=result.events.filter(event=>event.title==='BOMB TARGET DESTROYED'&&event.detail.includes(squadron.callsign)).length
      const comparison=exchanges.some(exchange=>exchange.strikeAssessment)?exchanges.map(exchange=>groundStrikeComparison(match,result,exchange)).join(' · '):''
      const legacy=exchanges.length&&exchanges.every(exchange=>!exchange.strikeAssessment)?`${exchanges.length} BOMB${exchanges.length===1?'':'S'} RELEASED · ${exchanges.reduce((total,exchange)=>total+exchange.damage,0)} DAMAGE`:undefined
      const partial=[missed?`${missed} RELEASE WINDOW${missed===1?'':'S'} MISSED`:undefined,
        destroyed?`${destroyed} TARGET${destroyed===1?'':'S'} DESTROYED BEFORE RELEASE`:undefined].filter(Boolean).join(' · ')
      outcome=exchanges.length?[comparison||legacy||'BOMB RELEASED',...(partial?[partial]:[])].join(' · '):partial||'NO BOMB RELEASES'
    }else if(squadron.mission==='defensive-cap'||squadron.mission==='forward-patrol'){
      const interceptions=result.events.filter(event=>event.title==='FIGHTER INTERCEPT'&&event.detail.includes(squadron.callsign)).length
      const contactSummary=interceptions?`${interceptions} INTERCEPT${interceptions===1?'':'S'}`:'NO THREAT ENGAGED'
      if(protectedFlight){
        const targetRecovery=result.recoveryOutcomes.find(item=>item.formationId===protectedFlight.id)?.outcome
        const targetResult=targetRecovery==='recovered'||targetRecovery==='diverted'?'FRIENDLY FLIGHT RECOVERED':targetRecovery==='lost'||targetRecovery==='destroyed'?'FRIENDLY FLIGHT LOST':'FRIENDLY FLIGHT OUTCOME UNRESOLVED'
        outcome=`${targetResult} · ${contactSummary}`
      }else if(squadron.mission==='defensive-cap'&&protectedAsset?.kind==='base'){
        const baseResult=result.baseDamage>0?`HOME BASE −${result.baseDamage} HEALTH`:result.baseExposureDelta>0?`HOME EXPOSURE +${result.baseExposureDelta}`:'NO HOME BASE DAMAGE'
        outcome=`${baseResult} · ${contactSummary}`
      }else outcome=contactSummary
    }else if(squadron.role==='recon'){
      const reports=result.intelReports.filter(report=>report.observerId===squadron.id)
      const recovered=reports.filter(report=>report.recovered).length,lost=reports.length-recovered
      outcome=recovered?`${recovered} INTEL REPORT${recovered===1?'':'S'} RECOVERED`:lost?`${lost} OBSERVATION${lost===1?'':'S'} LOST`:'NO INTEL COLLECTED'
    }else if(squadron.mission==='transit'){
      const recovery=result.recoveryOutcomes.find(item=>item.formationId===squadron.id)
      outcome=recovery?.outcome==='recovered'||recovery?.outcome==='diverted'?'RECOVERED':recovery?.outcome==='trapped'?'COULD NOT LAUNCH':recovery?.outcome==='lost'?'LOST':'RECOVERY UNRESOLVED'
    }
    if(squadron.role==='fighter'){
      const reports=result.intelReports.filter(report=>report.observerId===squadron.id)
      const recovered=reports.filter(report=>report.recovered).length,lost=reports.length-recovered
      if(recovered)outcome+=` · ${recovered} INTEL REPORT${recovered===1?'':'S'} RECOVERED`
      else if(lost)outcome+=` · ${lost} OBSERVATION${lost===1?'':'S'} LOST`
    }
    const attrition=result.friendlyAttrition.find(item=>item.id===squadron.id)
    if(attrition?.destroyed)outcome=`FORMATION LOST · ${outcome}`
    return {id:squadron.id,callsign:squadron.callsign,purpose,result:outcome}
  })
}
