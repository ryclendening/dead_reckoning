import { readdirSync, writeFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { campaign, deploy, development, fingerprint, lockPlayer, scripts, tiers } from './difficultyCampaign'

it('locks the scripted recon posture and keeps the CPU plan private and unchanged', () => {
  const state = deploy(3, 'medium')
  const plan = structuredClone(state.cpu!.plan)
  for (const policy of scripts) {
    const locked = lockPlayer(state, policy)
    const recon = locked.squadrons.find(f => f.role === 'recon')!
    expect(recon.reconPosture).toBe(['heavy-sam', 'recon-denial'].includes(policy) ? 'conservative' : 'aggressive')
    expect(locked.cpu!.plan).toEqual(plan)
    expect(lockPlayer({...state, cpu: undefined}, policy).squadrons).toEqual(locked.squadrons)
  }
})

const output = process.env.CPU_LADDER_OUTPUT
it.runIf(output)('measures matched locked-order difficulty campaigns', () => {
  const seeds = process.env.CPU_SEEDS?.split(',').map(Number) ?? development
  if (seeds.some(seed => !development.includes(seed)) || new Set(seeds).size !== seeds.length)
    throw new Error('Use unique, previously exposed development seeds')
  const candidate = fingerprint(readdirSync('src/game', {recursive: true}).map(String)
    .filter(f => f.endsWith('.ts') && !f.endsWith('.test.ts')).map(f => 'src/game/' + f).sort())
  const harness = fingerprint(['difficulty.test.ts', 'difficultyCampaign.ts', 'competitiveOpponents.ts'].map(f => 'Evaluation/CpuPlannerV2/' + f))
  const rows = []
  for (const seed of seeds) for (const policy of scripts) {
    for (const tier of tiers) rows.push(campaign(seed, policy, tier))
    console.log('Completed', seed, policy)
  }
  expect(campaign(seeds[0], scripts[0], 'medium')).toEqual(rows[1])
  writeFileSync(output!, JSON.stringify({protocol: 'locked-ladder-v1', candidate, harness, seeds, rows}) + '\n')
}, 3600000)
