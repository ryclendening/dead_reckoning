import { describe, expect, it } from 'vitest'
import type { CoverageCircle } from '../game/equipmentRules'
import type { Point } from '../game/types'
import { circleUnionPaths } from './circleUnion'

const circle = (x: number, z: number, radius: number): CoverageCircle => ({ position: [x, z], radius })
const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1])

describe('circleUnionPaths', () => {
  it('removes duplicate and fully contained circles', () => {
    const radar = circle(0, 0, 6.4)
    expect(circleUnionPaths([radar, circle(1.5, 0, 3.2), radar])).toEqual(circleUnionPaths([radar]))
    expect(circleUnionPaths([])).toEqual([])
  })

  it('joins overlap arcs at the intersections without drawing the buried sides', () => {
    const circles = [circle(0, 0, 2), circle(2, 0, 2)]
    const paths = circleUnionPaths(circles)
    expect(paths).toHaveLength(2)
    const [left, right] = paths
    expect(distance(left[0], right.at(-1)!)).toBeLessThan(1e-9)
    expect(distance(left.at(-1)!, right[0])).toBeLessThan(1e-9)
    for (const point of paths.flat()) {
      expect(Math.min(...circles.map(({ position }) => distance(position, point)))).toBeCloseTo(2, 9)
    }
  })

  it.each([4, 5])('keeps separate closed rings with centers %s units apart', separation => {
    const paths = circleUnionPaths([circle(0, 0, 2), circle(separation, 0, 2)])
    expect(paths).toHaveLength(2)
    for (const path of paths) expect(distance(path[0], path.at(-1)!)).toBeLessThan(1e-9)
  })

  it('keeps the boundary of an uncovered pocket inside a connected group', () => {
    const paths = circleUnionPaths([circle(0, 0, 1.05), circle(2, 0, 1.05), circle(1, Math.sqrt(3), 1.05)])
    const center: Point = [1, 1 / Math.sqrt(3)]
    expect(paths).toHaveLength(6)
    expect(paths.filter(path => path.every(point => distance(center, point) < .4))).toHaveLength(3)
  })
})
