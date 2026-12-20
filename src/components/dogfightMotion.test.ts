import { describe, expect, it } from 'vitest'
import { createRoundSimulation, resolveRound } from '../game/engine'
import { sampleUnitTrack, unitTrackFor } from '../game/executionProjection'
import { createScenario } from '../game/scenarios'
import type { RoundResult, UnitFrame, UnitTrack } from '../game/types'
import { headingAngle, weaponPath } from './graphicsPresentation'
import { dogfightFlightAt, dogfightPose, dogfightPosition, dogfightShot, formationPosition, rejoinSeconds } from './dogfightMotion'

const duel = resolveRound(createScenario('fighter-duel'))
const fight = duel.combatSequences.find(item => item.kind === 'dogfight')!
const track = unitTrackFor(duel, 'viper')!
const motion = dogfightFlightAt(duel, track, fight.start + 1, false, false)!
const distance = (a: {x:number; y:number; z:number}, b: typeof a) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)

describe('dogfight choreography', () => {
  it('breaks formation into sustained, bounded, forward-facing passes without changing track data', () => {
    const original = structuredClone(track.frames)
    for (let slot = 0; slot < 4; slot++) {
      const start = dogfightPose(motion, slot, motion.entry.time, motion.entry)
      expect(distance(start, formationPosition(motion.entry, slot))).toBeLessThan(.0001)
      expect(start.yaw).toBeCloseTo(headingAngle(motion.entry.position, motion.entry.facing))
      let path = 0, maxBank = 0, maxHeight = 0
      for (let t = fight.start + 1.2; t < fight.start + 4; t += .025) {
        const pose = dogfightPose(motion, slot, t, motion.entry)
        const next = dogfightPosition(motion, slot, t + .025)
        expect(Math.hypot(pose.x - fight.location[0], pose.z - fight.location[1])).toBeLessThan(1.9)
        expect((next.x - pose.x) * Math.sin(pose.yaw) + (next.z - pose.z) * Math.cos(pose.yaw)).toBeGreaterThan(0)
        expect(distance(pose, next)).toBeLessThan(.2)
        path += distance(pose, next)
        maxHeight = Math.max(maxHeight, pose.y)
        maxBank = Math.max(maxBank, Math.abs(pose.bank))
      }
      expect(path).toBeGreaterThan(4.5)
      expect(maxBank).toBeGreaterThan(.5)
      expect(maxHeight).toBeGreaterThan(1.2)
    }
    expect(track.frames).toEqual(original)
  })

  it('uses the same paths in live and recorded 2v1 combat and separates same-side aircraft', () => {
    const match = createScenario('fighter-2v1')
    const live = createRoundSimulation(match)
    const replay = resolveRound(match)
    const combat = replay.combatSequences.find(item => item.kind === 'dogfight')!
    while (!live.complete && live.result.duration < combat.start + 1.3) live.advance()
    const time = live.result.duration
    const paths = combat.participantIds.map(id => {
      const plan = (result: RoundResult) => dogfightFlightAt(result, unitTrackFor(result, id)!, time, id.startsWith('red-'), false)!
      const active = plan(live.result), recorded = plan(replay)
      expect(active.end).toBe(Infinity)
      expect(recorded.end).toBe(Infinity)
      const pose = dogfightPose(active, 0, time, active.entry)
      expect(dogfightPose(recorded, 0, time, recorded.entry)).toEqual(pose)
      return pose
    })
    expect(paths).toHaveLength(3)
    expect(distance(paths[0], paths[1])).toBeGreaterThan(.2)
  })

  it('rejoins the moving survivor slot smoothly after the recorded exit', () => {
    const survivor = fight.engagement.participants.find(item => item.finalDisposition !== 'destroyed')!
    const flight = unitTrackFor(duel, survivor.id)!
    const exit = dogfightFlightAt(duel, flight, fight.end + .5, survivor.side === 'hostile', false)!
    const end = exit.end + rejoinSeconds
    const route = sampleUnitTrack(flight, end)!
    const final = dogfightPose(exit, 0, end, route)
    expect(distance(final, formationPosition(route, 0))).toBeLessThan(.0001)
    expect(final.yaw).toBeCloseTo(headingAngle(route.position, route.facing))
    expect(Math.abs(final.bank)).toBeLessThan(.001)
    expect(distance(dogfightPosition(exit, 0, exit.end), dogfightPosition(exit, 0, exit.end + .001, sampleUnitTrack(flight, exit.end + .001)))).toBeLessThan(.01)
    expect(dogfightFlightAt(duel, flight, end + .1, false, false)).toBeUndefined()
  })

  it('does not use a later fight or movement before the current visual contact', () => {
    const frame = (time:number, mode:UnitFrame['mode']):UnitFrame => ({...motion.entry, time, mode})
    const frames = [frame(1,'dogfighting'), frame(2,'following-route'), frame(4,'dogfighting'), frame(4.5,'dogfighting'), frame(5,'following-route')]
    const unit:UnitTrack = { unitId:'fixture', frames }
    expect(dogfightFlightAt(duel, unit, .8, true, false)).toBeUndefined()
    expect(dogfightFlightAt(duel, unit, 3.9, true, false)).toBeUndefined()
    expect(dogfightFlightAt(duel, unit, 4.6, true, false)?.entry.time).toBe(4)
    expect(dogfightFlightAt(duel, unit, 4.6, true, false, 4.4)?.entry.time).toBe(4.5)
    expect(dogfightFlightAt(duel, unit, 4.6, true, false, 4.55)).toBeUndefined()
  })

  it('anchors resolved fire to visible jets and preserves the recorded outcome and timing', () => {
    const gun = duel.weaponEffects.find(item => item.kind === 'gun' && item.hit && item.sourceId === 'viper')!
    const target = dogfightFlightAt(duel, unitTrackFor(duel, gun.targetId)!, gun.start, true, false)!
    expect(dogfightShot(gun, motion, undefined)).toBe(gun)
    const shot = dogfightShot(gun, motion, target)
    expect(shot).toMatchObject({id:gun.id, start:gun.start, end:gun.end, damage:gun.damage, hit:gun.hit})
    expect(shot.from).not.toEqual(gun.from)
    const actual = dogfightPosition(target, shot.targetSlot!, shot.start)
    expect(weaponPath(shot, 1)).toMatchObject({position: [actual.x, actual.z], height: actual.y})
    expect(dogfightShot(gun, motion, {...target, end:gun.start-.1})).toBe(gun)
  })
})
