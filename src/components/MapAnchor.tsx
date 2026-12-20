import { useRef, type RefObject } from 'react'
import { useFrame } from '@react-three/fiber'
import { Vector3 } from 'three'
import type { Point } from '../game/types'

export interface MapAnchor {
  point: Point
  card: HTMLElement
  line: SVGLineElement
}

// Prefer the opposite side of the map from the site. On narrow screens leave
// the left edge free for the formation list and switch between top and bottom.
export function calloutPosition(x: number, y: number, width: number, height: number, w: number, h: number) {
  const right = width - w - 8
  const bottom = height - h - 8
  const left = width >= 740 && x > width / 2 ? 144 : right
  const top = y > height * .56 && y > h + 88 ? 62 : bottom
  return { left, top, visible: x >= 0 && x <= width && y >= 0 && y <= height &&
    (x < left - 12 || x > left + w + 12 || y < top - 12 || y > top + h + 12) }
}

export function MapAnchorTracker({ projection }: { projection: RefObject<MapAnchor | null> }) {
  const position = useRef(new Vector3())
  const last = useRef('')
  const previous = useRef<MapAnchor | null>(null)
  useFrame(({ camera, size }) => {
    const active = projection.current
    if (!active) return
    const { point, card, line } = active
    const projected = position.current.set(point[0], .15, point[1]).project(camera)
    const x = Math.round((1 + projected.x) * size.width / 2)
    const y = Math.round((1 - projected.y) * size.height / 2)
    const w = card.offsetWidth, h = card.offsetHeight
    const key = [x, y, size.width, size.height, w, h].join('/')
    if (previous.current === active && last.current === key) return
    previous.current = active
    last.current = key
    const { left, top, visible } = calloutPosition(x, y, size.width, size.height, w, h)
    card.style.left = left + 'px'
    card.style.top = top + 'px'
    line.style.visibility = visible ? 'visible' : 'hidden'
    line.setAttribute('x1', String(left + w / 2))
    line.setAttribute('y1', String(top + h / 2))
    line.setAttribute('x2', String(x))
    line.setAttribute('y2', String(y))
  })
  return null
}
