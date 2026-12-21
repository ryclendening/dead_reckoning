import { useRef, type RefObject } from 'react'
import { useFrame } from '@react-three/fiber'
import { Vector3 } from 'three'
import type { Point } from '../game/types'

export interface MapAnchor {
  point?: Point
  control?: string
  card: HTMLElement
  line: SVGLineElement
}

type Rect = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(v, max))
const middle = (r: Rect) => ({ x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 })
const overlap = (a: Rect, b: Rect, gap = 0) =>
  Math.max(0, Math.min(a.right, b.right + gap) - Math.max(a.left, b.left - gap)) *
  Math.max(0, Math.min(a.bottom, b.bottom + gap) - Math.max(a.top, b.top - gap))

// Start centered on each side of the actual target. Slide along that edge
// past obstructions before considering a more distant spot.
export function calloutPosition(target: Rect, bounds: Rect, w: number, h: number, obstacles: Rect[]) {
  const { x, y } = middle(target)
  const gap = 16
  const xs = [x - w / 2, target.right + gap, target.left - gap - w]
  const ys = [y - h / 2, target.top - gap - h, target.bottom + gap]
  for (const r of obstacles) {
    xs.push(r.left - w - 8, r.right + 8)
    ys.push(r.top - h - 8, r.bottom + 8)
  }
  const columns = new Set(xs.map(v => clamp(v, bounds.left + 8, bounds.right - w - 8)))
  const rows = new Set(ys.map(v => clamp(v, bounds.top + 8, bounds.bottom - h - 8)))
  let best = Infinity
  let position = { left: 0, top: 0 }
  for (const top of rows) for (const left of columns) {
    const box = { left, top, right: left + w, bottom: top + h }
    const dx = Math.max(target.left - box.right, box.left - target.right, 0)
    const dy = Math.max(target.top - box.bottom, box.top - target.bottom, 0)
    const distance = Math.hypot(dx, dy)
    const offCenter = Math.hypot(x - left - w / 2, y - top - h / 2)
    let score = Math.abs(distance - gap) * 4 + offCenter + overlap(box, target, 10) * 10000
    if (score >= best) continue
    for (const r of obstacles) score += overlap(box, r, 6) * 3
    if (score < best) { best = score; position = { left, top } }
  }
  const { left, top } = position
  const startX = clamp(x, left + 12, left + w - 12)
  const startY = clamp(y, top + 12, top + h - 12)
  return { left, top, startX, startY,
    endX: clamp(startX, target.left, target.right), endY: clamp(startY, target.top, target.bottom) }
}

const floating = [
  '.map-tools', '.map-tools details[open] > div', '.planning-roster', '.airfield-aircraft-count',
  '.ground-site-label', '.unit-inspector', '.execution-shelf', '.execution-detail', '.execution-roster',
  '.execution-chits', '.execute-view-controls', '.phase-panel-footer', '.deployment-sites',
  '.debrief-report', '.debrief-preview',
].join(',')

export function MapAnchorTracker({ projection }: { projection: RefObject<MapAnchor | null> }) {
  const position = useRef(new Vector3())
  const previous = useRef<MapAnchor | null>(null)
  const last = useRef('')
  const checked = useRef(0)
  useFrame(({ camera, gl, clock }) => {
    const active = projection.current
    if (!active) return
    const { point, control, card, line } = active
    const projected = point && position.current.set(point[0], .15, point[1]).project(camera)
    const key = projected ? projected.x.toFixed(4) + '/' + projected.y.toFixed(4) : ''
    // Follow camera movement every frame. Check idle HUD layout less often.
    if (previous.current === active && last.current === key && clock.elapsedTime - checked.current < .1) return
    previous.current = active
    last.current = key
    checked.current = clock.elapsedTime
    const workspace = card.closest('.battlefield-workspace')
    if (!workspace) return
    const bounds = workspace.getBoundingClientRect()
    const map = gl.domElement.getBoundingClientRect()
    const button = control && workspace.querySelector(control)?.getBoundingClientRect()
    const controlVisible = button && overlap(button, bounds) > 0
    const x = Math.round(map.left + map.width * (1 + (projected?.x ?? 0)) / 2)
    const y = Math.round(map.top + map.height * (1 - (projected?.y ?? 0)) / 2)
    const inView = projected && x >= map.left && x <= map.right && y >= map.top && y <= map.bottom
    const target = controlVisible ? button : {
      left: x - 22, right: x + 22, top: y - 22, bottom: y + 22,
    }
    const obstacles = Array.from(workspace.querySelectorAll(floating), el => el.getBoundingClientRect())
      .filter(r => overlap(r, bounds) > 0)
    const panel = workspace.querySelector(':scope > .phase-panel')?.getBoundingClientRect()
    if (panel && !controlVisible) obstacles.push(panel)
    const { left, top, startX, startY, endX, endY } = calloutPosition(target, bounds, card.offsetWidth, card.offsetHeight, obstacles)
    card.style.transform = `translate(${Math.round(left - bounds.left)}px,${Math.round(top - bounds.top)}px)`
    card.style.visibility = 'visible'
    line.style.visibility = controlVisible || inView ? 'visible' : 'hidden'
    line.setAttribute('x1', String(startX - bounds.left))
    line.setAttribute('y1', String(startY - bounds.top))
    line.setAttribute('x2', String((controlVisible ? endX : x) - bounds.left))
    line.setAttribute('y2', String((controlVisible ? endY : y) - bounds.top))
  })
  return null
}
