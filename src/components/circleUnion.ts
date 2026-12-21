import type { CoverageCircle } from '../game/equipmentRules'
import type { Point } from '../game/types'

const TURN = 2 * Math.PI
const EPSILON = 1e-9
type Interval = [start: number, end: number]

/** Sample only the exposed arcs of the union. Each path stays on its source circle. */
export function circleUnionPaths(circles: readonly CoverageCircle[]): Point[][] {
  return circles.flatMap((circle, circleIndex) => {
    const { position: [x, z], radius } = circle
    const covered: Interval[] = []

    for (const [index, other] of circles.entries()) {
      if (index === circleIndex) continue
      const dx = other.position[0] - x
      const dz = other.position[1] - z
      const distance = Math.hypot(dx, dz)
      if (distance <= EPSILON && Math.abs(radius - other.radius) <= EPSILON) {
        if (index < circleIndex) return []
        continue
      }
      if (distance + radius <= other.radius + EPSILON) return []
      if (distance >= radius + other.radius - EPSILON || distance + other.radius <= radius + EPSILON) continue

      const cosine = (distance ** 2 + radius ** 2 - other.radius ** 2) / (2 * distance * radius)
      const halfAngle = Math.acos(Math.max(-1, Math.min(1, cosine)))
      const start = (Math.atan2(dz, dx) - halfAngle + TURN) % TURN
      const end = start + 2 * halfAngle
      covered.push([start, Math.min(end, TURN)])
      if (end > TURN) covered.push([0, end - TURN])
    }

    const exposed: Interval[] = []
    let cursor = 0
    for (const [start, end] of covered.sort((a, b) => a[0] - b[0])) {
      if (start > cursor + EPSILON) exposed.push([cursor, start])
      cursor = Math.max(cursor, end)
    }
    if (cursor < TURN - EPSILON) exposed.push([cursor, TURN])

    // Avoid cutting a single exposed arc at the angle wrap.
    const first = exposed[0]
    const last = exposed[exposed.length - 1]
    if (exposed.length > 1 && first[0] === 0 && last[1] === TURN) {
      last[1] = TURN + first[1]
      exposed.shift()
    }

    return exposed.map(([start, end]) => {
      const segments = Math.ceil((end - start) / TURN * 128)
      return Array.from({ length: segments + 1 }, (_, index): Point => {
        const angle = start + (end - start) * index / segments
        return [x + Math.cos(angle) * radius, z + Math.sin(angle) * radius]
      })
    })
  })
}
