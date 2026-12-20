import { headingAngle } from '../game/heading'
import type { Point, RoundResult, UnitFrame, UnitTrack, WeaponEffect } from '../game/types'
import { clamp01, lerp, stableUnitPhase, type RenderWeapon } from './graphicsPresentation'

export const formationSlots: [number, number, number][] = [[0, 0, .35], [-.57, 0, -.045], [.57, 0, -.045], [0, 0, -.53]]
export const rejoinSeconds = .95
export const flightHeight = .6
const dogfightHorizontalScale = .72

export interface DogfightFlight {
  engagementId?: string
  entry: UnitFrame
  end: number
  center: Point
  start: number
  enemy: boolean
  variation: number
  bomber: boolean
}

interface Position { x: number; y: number; z: number }

// Use the same stationary merge point and clock in live play and replay. A
// mid-fight joiner flies in from its own track without resetting anyone else.
export function dogfightFlightAt(result: RoundResult, track: UnitTrack, seconds: number, enemy: boolean, bomber: boolean, visibleSince = 0): DogfightFlight | undefined {
  const frames = track.frames
  // A recorded replay already has future frames. Ignore those, including
  // the end of a fight, until the same tick that would publish it live.
  let low = 0, high = frames.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (frames[mid].time <= seconds) low = mid + 1
    else high = mid
  }
  let i = low - 1
  while (i >= 0 && frames[i].mode !== 'dogfighting') {
    if (frames[i].time < seconds - rejoinSeconds) return
    i--
  }
  if (i < 0 || frames[i].time < visibleSince) return
  const end = i + 1 < low ? frames[i + 1].time : Infinity
  while (i > 0 && frames[i - 1].mode === 'dogfighting' && frames[i - 1].time >= visibleSince) i--
  const entry = frames[i]
  const engagement = result.activeDogfights?.find(item => item.participantIds.includes(track.unitId))
    ?? result.combatSequences.find(item => item.kind === 'dogfight' && item.start <= entry.time && item.end >= entry.time && item.participantIds.includes(track.unitId))
  return {
    entry, end, enemy, bomber, engagementId: engagement?.id,
    center: engagement?.location ?? entry.position,
    start: engagement?.start ?? entry.time,
    variation: stableUnitPhase(track.unitId + ':flight'),
  }
}

export function formationPosition(frame: UnitFrame, index: number): Position {
  const [right, , forward] = frame.aircraft === 1 ? [0, 0, 0] : formationSlots[index]
  const yaw = headingAngle(frame.position, frame.facing)
  return {
    x: frame.position[0] + right * Math.cos(yaw) + forward * Math.sin(yaw),
    y: flightHeight,
    z: frame.position[1] + forward * Math.cos(yaw) - right * Math.sin(yaw),
  }
}

// Each pair shares a line of pursuit. Split the flights across high and low
// passes, with the other side leading on alternate passes. The long axis
// runs roughly across the angled map camera, keeping the turns legible.
function pursuit(flight: DogfightFlight, index: number, time: number): Position {
  const t = time - flight.start
  const high = index >= 2
  const wing = index % 2 === 1
  const lead = flight.enemy === wing
  const phase = flight.variation + index * 1.7
  const rate = flight.bomber ? 1.08 : high ? 1.53 : 1.66
  const angle = (t - .9) * rate + (wing ? Math.PI : 0) + (high ? (wing ? 2.35 : 1.48) : 0)
    + (lead ? .4 : -.4) + .16 * Math.sin(phase + t * 1.27) + .5 * Math.cos(flight.variation)
  // Low pairs sweep around the merge. The high pair cuts back through
  // the middle in a climbing figure eight, reversing its bank each pass.
  const across = (high ? 1.84 : 2.2) * Math.cos(angle) + .15 * Math.sin(t * 1.8 + index)
  const depth = high ? 1.17 * Math.sin(2 * angle) : 1.68 * Math.sin(angle) + .34 * Math.sin(2 * angle + .9)
  const tilt = .52 + (high ? .47 : -.23) + .32 * Math.sin(t * .97) + .15 * Math.cos(phase)
  const climb = .5 + .5 * Math.sin(high ? angle : 2 * angle - .8)
  return {
    x: flight.center[0] + dogfightHorizontalScale * (across * Math.cos(tilt) + depth * Math.sin(tilt)),
    y: .64 + (high ? .39 : 0) + climb * (flight.bomber ? .23 : .64),
    z: flight.center[1] + dogfightHorizontalScale * (-across * Math.sin(tilt) + depth * Math.cos(tilt)),
  }
}

function curve(from: Position, to: Position, v0: Position, v1: Position, duration: number, u: number): Position {
  const blend = u * u * (3 - 2 * u)
  const a = duration * u * (1 - u) ** 2
  const b = -duration * u ** 2 * (1 - u)
  return {
    x: lerp(from.x, to.x, blend) + a * v0.x + b * v1.x,
    y: lerp(from.y, to.y, blend) + a * v0.y + b * v1.y,
    z: lerp(from.z, to.z, blend) + a * v0.z + b * v1.z,
  }
}

function velocity(before: Position, after: Position, dt: number) {
  return { x: (after.x - before.x) / dt, y: (after.y - before.y) / dt, z: (after.z - before.z) / dt }
}

function passPosition(flight: DogfightFlight, index: number, time: number) {
  const duration = .88 + index * .065
  const join = flight.entry.time + duration
  if (time >= join) return pursuit(flight, index, time)
  const from = formationPosition(flight.entry, index)
  const yaw = headingAngle(flight.entry.position, flight.entry.facing)
  const incoming = { x: Math.sin(yaw) * 2, y: 0, z: Math.cos(yaw) * 2 }
  const to = pursuit(flight, index, join)
  const tangent = velocity(to, pursuit(flight, index, join + .01), .01)
  return curve(from, to, incoming, tangent, duration, clamp01((time - flight.entry.time) / duration))
}

// The route can resume in any direction. Carry momentum through the break
// and converge on the moving slot, even if only one aircraft survived.
export function dogfightPosition(flight: DogfightFlight, index: number, time: number, route?: UnitFrame): Position {
  if (!route || time <= flight.end) return passPosition(flight, index, time)
  const from = passPosition(flight, index, flight.end)
  const tangent = velocity(passPosition(flight, index, flight.end - .01), from, .01)
  const fraction = clamp01((time - flight.end) / rejoinSeconds)
  const to = formationPosition(route, index)
  const yaw = headingAngle(route.position, route.facing)
  const remaining = Math.max(0, flight.end + rejoinSeconds - route.time)
  const outgoing = { x: Math.sin(yaw) * 1.8, y: 0, z: Math.cos(yaw) * 1.8 }
  to.x += remaining * outgoing.x
  to.z += remaining * outgoing.z
  return curve(from, to, tangent, outgoing, rejoinSeconds, fraction)
}

export function dogfightPose(flight: DogfightFlight, index: number, time: number, route: UnitFrame) {
  const position = dogfightPosition(flight, index, time, route)
  const before = dogfightPosition(flight, index, Math.max(flight.entry.time, time - .055), route)
  const after = dogfightPosition(flight, index, time + .055, route)
  const dx = after.x - before.x, dz = after.z - before.z
  const turn = Math.atan2((position.z - before.z) * (after.x - position.x) - (position.x - before.x) * (after.z - position.z),
    (position.z - before.z) * (after.z - position.z) + (position.x - before.x) * (after.x - position.x))
  const fade = clamp01((time - flight.entry.time) / .24) * clamp01((flight.end + rejoinSeconds - time) / .28)
  return {
    ...position,
    yaw: time <= flight.entry.time ? headingAngle(flight.entry.position, flight.entry.facing)
      : time >= flight.end + rejoinSeconds ? headingAngle(route.position, route.facing) : Math.atan2(dx, dz),
    pitch: -Math.atan2(after.y - before.y, Math.hypot(dx, dz)) * fade,
    bank: -(flight.bomber ? .36 : .93) * Math.tanh(turn * 9) * fade,
  }
}

// A recorded burst belongs to two formations. Draw it between the visible
// jets with the clearest forward shot, fixed at the instant of gunfire.
export function dogfightShot(effect: WeaponEffect, source?: DogfightFlight, target?: DogfightFlight): RenderWeapon {
  if (!source || !target || source.engagementId !== target.engagementId ||
      (effect.kind !== 'gun' && effect.kind !== 'air-to-air-missile') ||
      effect.start < Math.max(source.entry.time, target.entry.time) ||
      effect.start > Math.min(source.end, target.end)) return effect
  const time = effect.start
  let best = -Infinity
  let shot: RenderWeapon = effect
  const targets = formationSlots.slice(0, target.entry.aircraft).map((_, i) => dogfightPosition(target, i, time))
  for (let i = 0; i < Math.min(source.entry.aircraft, formationSlots.length); i++) {
    const from = dogfightPosition(source, i, time)
    const v = velocity(from, dogfightPosition(source, i, time + .02), .02)
    const speed = Math.hypot(v.x, v.y, v.z) || 1
    for (const [targetSlot, to] of targets.entries()) {
      const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z
      const range = Math.hypot(dx, dy, dz) || .001
      const score = (dx * v.x + dy * v.y + dz * v.z) / (speed * range) - .12 * Math.abs(range - 1.5)
      if (score <= best) continue
      best = score
      const nose = Math.min(.3, range * .24) / speed
      shot = { ...effect, from: [from.x + v.x * nose, from.z + v.z * nose], fromHeight: from.y + v.y * nose,
        to: [to.x, to.z], toHeight: to.y, targetSlot }
    }
  }
  return shot
}
