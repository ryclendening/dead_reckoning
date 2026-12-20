import { readFileSync, writeFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { campaignOutcome } from '../../src/game/campaign'
import { generateActions } from '../../src/game/cpu/actions'
import { cpuPlanningView, planCpu, prepareCpuRound } from '../../src/game/cpu/planner'
import { differentStrikeIngress } from '../../src/game/cpu/routes'
import { contribution } from '../../src/game/cpu/strategy'
import { advanceToNextRound, openAdaptPhase } from '../../src/game/economy'
import { active, type campaign, deploy, execute, lockPlayer, resupply } from './difficultyCampaign'

type Row = ReturnType<typeof campaign>

// Hindsight diagnostic only. Rank the generated packages before applying the
// actual opponent orders. Never pass replay results back to the planner.
function replay(row: Row) {
  let s = deploy(row.seed, 'hard')
  for (let turn = 1; turn < row.rounds.length; turn++) {
    const {settled, decision} = execute(lockPlayer(s, row.policy))
    expect(decision).toEqual(row.rounds[turn - 1])
    const next = advanceToNextRound(resupply(openAdaptPhase(settled), row.policy))
    if (turn === row.rounds.length - 1) {
      // Retain any AAA relocation, but give the generator the previous plan
      // and Resupply intent it saw before preparing this round's orders.
      const ready = prepareCpuRound(next)
      const view = cpuPlanningView({...ready, cpu: next.cpu})!
      expect(planCpu(view)).toEqual(ready.cpu!.plan)
      const target = view.cpu.sites.find(a => a.kind === 'base')!
      const packages = generateActions(view, {expansions: 0, rejected: []})
      const signatures = new Set<string>()
      const candidates = packages.flatMap(p => {
        const flights = p.orders.filter(active)
        const strikes = flights.filter(o => o.mission === 'base-strike' && o.strikeTargetId === target.id)
        if (!strikes.length) return []
        const key = JSON.stringify(flights)
        if (signatures.has(key)) return []
        signatures.add(key)
        const kind = strikes.length === 2
          ? (differentStrikeIngress(strikes[0], strikes[1], target.position) ? 'split' : 'paired')
          : flights.find(o => o.role === 'fighter' && o.id !== strikes[0].id)?.mission ?? 'single'
        const score = Object.values(contribution(view, p)).reduce((n, v) => n + v, 0)
        return [{orders: p.orders, kind, score}]
      }).sort((a, b) => b.score - a.score)
      const locked = lockPlayer(ready, row.policy)
      expect(execute(locked).decision).toEqual(row.rounds.at(-1))
      const results = candidates.map(({orders, kind, score}, i) => {
        const state = {...locked, cpu: {...ready.cpu!, plan: {...ready.cpu!.plan!, orders}}}
        const {settled} = execute(state)
        return {rank: i + 1, kind, score, outcome: campaignOutcome(settled) ?? 'continue'}
      })
      const wins = results.filter(r => r.outcome === 'home-base-destroyed')
      return {seed: row.seed, policy: row.policy, round: ready.round, candidates: results.length,
        winning: wins.length, firstWinningRank: wins[0]?.rank, winningKinds: [...new Set(wins.map(w => w.kind))],
        draws: results.filter(r => r.outcome === 'mutual-destruction' || r.outcome === 'deadline').length,
        continued: results.filter(r => r.outcome === 'continue').length}
    }
    s = prepareCpuRound(next)
  }
  throw new Error('A first-round strike cannot have a recovered target')
}

const input = process.env.CPU_FINISH_INPUT
it.runIf(input)('replays Hard losses with a forecast finishing strike and no release', () => {
  const {protocol, candidate, harness, rows} = JSON.parse(readFileSync(input!, 'utf8'))
  expect(protocol).toBe('locked-ladder-v1')
  const misses = (rows as Row[]).filter(row => {
    const turn = row.rounds.at(-1)!
    return row.difficulty === 'hard' && row.policy !== 'recon-denial' && row.outcome === 'enemy-base-destroyed'
      && turn.cpu.ordered && !turn.cpu.released && turn.player.ordered && turn.forecast >= turn.target
  })
  const results = misses.map(replay)
  console.log('Finishing strike replays', results)
  if (process.env.CPU_FINISH_OUTPUT) writeFileSync(process.env.CPU_FINISH_OUTPUT,
    JSON.stringify({candidate, harness, results}, null, 2) + '\n')
}, 1800000)
