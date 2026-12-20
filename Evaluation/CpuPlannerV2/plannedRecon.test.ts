import { describe,it,expect } from 'vitest'
import { createCampaignDraft } from '../../src/game/data'
import { confirmCampaignSetup } from '../../src/game/campaignSetup'
import { resolveRound,applyRound } from '../../src/game/engine'
import { CAMPAIGN_ROUND_LIMIT, campaignOutcome } from '../../src/game/campaign'
import { openAdaptPhase,beginNextRound,economyQuotesFor,executeEconomyCommand } from '../../src/game/economy'
import { normalizeMatch } from '../../src/game/persistence'
import { validateRecoveryPackage } from '../../src/game/forwardBasing'
import { flightRangeFor } from '../../src/game/flightRules'
import { sidePlanningContext } from '../../src/game/sideContext'
import { competitivePlayerOrders, type PlayerPolicy } from './competitiveOpponents'
import type { CpuDifficulty } from '../../src/game/cpu/types'
import type { ReconPosture } from '../../src/game/types'

/** Asynchronous smoke coverage, not a competitive-rate benchmark. Both sides'
 * routes and conditions are locked before execution; no advance/RTB commands. */
function campaign(seed:number,difficulty:CpuDifficulty,posture:ReconPosture,policy?:PlayerPolicy) {
  const draft=createCampaignDraft(seed,difficulty)
  let s=confirmCampaignSetup({...draft,setup:{...draft.setup!,stage:'review',placedAssetIds:[...draft.setup!.selectedAssetIds]}})
  const rounds=[]
  while(!campaignOutcome(s)) {
    const committed=JSON.stringify(s.cpu!.plan)
    s=competitivePlayerOrders(s,policy??'recon-strike')
    s.squadrons=s.squadrons.map(f=>f.role==='recon'?{...f,reconPosture:posture}:f)
    expect(JSON.stringify(s.cpu!.plan)).toBe(committed)
    for(const side of ['player','cpu'] as const) {
      const {assets,terrain}=sidePlanningContext(s,side)
      const orders=side==='cpu'?s.cpu!.plan!.orders:s.squadrons
      expect(validateRecoveryPackage({playerAssets:assets,squadrons:orders,terrain},flightRangeFor,new Set(orders.filter(o=>o.sortieOrdered!==false).map(o=>o.id))).valid).toBe(true)
    }
    const reloaded=normalizeMatch(JSON.parse(JSON.stringify(s)))
    expect(reloaded.cpu!.plan).toEqual(s.cpu!.plan)
    const result=resolveRound(reloaded)
    expect(result.simulationCommands).toEqual([])
    expect(result.behaviorIntervals.some(i=>i.reason==='cpu-preserve-recon')).toBe(false)
    rounds.push({round:s.round,posture:s.cpu!.plan!.orders.find(o=>o.role==='recon'&&o.sortieOrdered!==false)?.reconPosture,baseDamage:result.baseDamage,homeDamage:result.enemyBaseDamage})
    s=applyRound(reloaded,result)
    expect(applyRound(s,result)).toBe(s)
    s=openAdaptPhase({...s,phase:'debrief'})
    if(!campaignOutcome(s)){
      expect(openAdaptPhase(s)).toBe(s)
      if(policy){
        // The comparison scripts repair each surviving flight once and try
        // to replace a missing role through normal paid campaign commands.
        for(const f of s.squadrons){
          const repair=economyQuotesFor(s,{kind:'squadron',id:f.id}).find(q=>q.eligible&&q.id==='repair-formation')
          if(repair)s=executeEconomyCommand(s,{actionId:repair.id,target:repair.target})
        }
        for(const role of ['fighter','recon'] as const){
          if(!s.squadrons.some(f=>f.aircraft>0&&f.role===role)){
            s=executeEconomyCommand(s,{actionId:role==='fighter'?'buy-fighter':'buy-recon',target:{kind:'campaign',id:'campaign'}})
          }
        }
      }else if(s.squadrons.every(formation=>formation.aircraft<=0)){
        const target={kind:'campaign',id:'campaign'} as const
        const bought=executeEconomyCommand(s,{actionId:'buy-fighter',target})
        s=bought===s?executeEconomyCommand(s,{actionId:'buy-recon',target}):bought
      }
      const next=beginNextRound(s)
      expect(next.round).toBe(s.round+1)
      s=next
    }
    expect(s.round).toBeLessThanOrEqual(CAMPAIGN_ROUND_LIMIT)
  }
  return {rounds,outcome:campaignOutcome(s),cpu:s.cpu,player:s.squadrons}
}
describe('committed recon campaign smoke',()=>{
  it.each(['easy','medium','hard'] as const)('runs %s against both preselected player conditions without live input',difficulty=>{
    for(const [seed,posture] of [[3,'aggressive'],[11,'conservative']] as const) {
      const result=campaign(seed,difficulty,posture)
      expect(result.outcome).toBeDefined()
      expect(result.rounds.some(r=>r.posture==='aggressive'||r.posture==='conservative')).toBe(true)
      if(seed===3)expect(campaign(seed,difficulty,posture)).toEqual(result)
    }
  },180000)
})

// Opt-in matched diagnostic across three geographies, separate from the
// historical competitive benchmark that issues live recon commands.
it.runIf(process.env.CPU_ADAPTATION==='1')('compares locked orders against three resupplying opponents',()=>{
  for(const seed of [3,11,103])for(const difficulty of ['easy','medium','hard'] as const){
    for(const policy of ['direct-rush','recon-strike','recon-denial'] as const){
      const {rounds,outcome}=campaign(seed,difficulty,policy==='direct-rush'?'aggressive':'conservative',policy)
      expect(outcome).toBeDefined()
      console.log('CPU_ADAPTATION',JSON.stringify({seed,difficulty,policy,outcome,rounds:rounds.length}))
    }
  }
},900000)
