import { describe, expect, it } from 'vitest'
import { createMatch } from '../game/data'
import { resolveRound } from '../game/engine'
import { projectHostileUnitAt } from '../game/executionProjection'
import type { CombatSequence, Point } from '../game/types'
import { groundDamageAt } from './groundDamagePresentation'

describe('ground damage visuals', () => {
  it('starts at the actual impact of an untracked strike and keeps a destroyed runway burning', () => {
    const match = createMatch(7301, 'medium')
    const origin: Point = [0, 0]
    const base = { ...match.playerAssets.find(asset => asset.kind === 'base')!, position: [12, 0] as Point, health: 70 }
    const enemyBase = { ...match.enemyAssets.find(asset => asset.kind === 'base')!, position: origin }
    match.playerAssets = [base]
    match.enemyAssets = [enemyBase]
    match.squadrons = match.squadrons.map(formation => ({ ...formation, sortieOrdered: false }))
    match.world = { ...match.world, terrain: undefined }
    match.cpu!.sites = [{ ...base, observedRound: 1 }]
    const route: Point[] = [origin, [6.5, 0]]
    match.cpu!.plan = {
      round: match.round, objective: 'strike', reason: 'Confirmed home airfield', candidates: [],
      orders: match.cpu!.formations.map(formation => formation.role === 'fighter'
        ? { ...formation, mission: 'base-strike', route, routeIngress: route,
          strikeTargetId: base.id, plannedRecoveryFieldId: enemyBase.id, sortieOrdered: true }
        : { ...formation, sortieOrdered: false }),
    }

    const replay = resolveRound(match)
    expect(replay.baseDamage).toBe(70)
    const strikes = replay.combatSequences.filter(sequence => sequence.kind === 'strike')
    const shots = strikes.flatMap(sequence => sequence.exchanges)
    expect(shots).toHaveLength(2)
    for (const shot of shots) expect(projectHostileUnitAt(replay, shot.attackerId, shot.time)).toBeUndefined()

    const impactAt = Math.min(...shots.map(shot => shot.time))
    expect(groundDamageAt([base], strikes, impactAt - .01)).toEqual([])
    expect(groundDamageAt([base], strikes, impactAt)).toEqual([
      { site: base, impactAt, damage: 70, severity: 1 },
    ])
    const destroyed = replay.playerAssets.find(asset => asset.id === base.id)!
    expect(destroyed.health).toBe(0)
    expect(groundDamageAt([destroyed], strikes, replay.duration)[0]).toMatchObject({ severity: 1 })
  })

  it('ignores unknown targets and unapplied hits and uses the site position', () => {
    const site = { id: 'base', kind: 'base' as const, position: [1, 2] as Point, maxHealth: 100 }
    const sequence: CombatSequence = {
      id: 'strike', kind: 'strike', participantIds: ['hostile-aircraft', site.id],
      location: [9, 9], start: 1, end: 2, finalDisposition: {},
      exchanges: [{
        id: 'hit', attackerId: 'hostile-aircraft', defenderId: site.id, time: 2, weapon: 'bomb',
        position: [9, 9], damage: 40, hit: true, targetStrength: 60, moraleDamage: 0, targetMorale: 0,
      }],
    }
    expect(groundDamageAt([], [sequence], 2)).toEqual([])
    expect(groundDamageAt([site], [{ ...sequence, kind: 'defense' }], 2)).toEqual([])
    expect(groundDamageAt([site], [{ ...sequence, exchanges: [
      { ...sequence.exchanges[0], damage: 0 },
      { ...sequence.exchanges[0], hit: false },
    ] }], 2)).toEqual([])
    expect(groundDamageAt([site], [sequence], 2)).toEqual([{ site, impactAt: 2, damage: 40, severity: .4 }])
  })
})
