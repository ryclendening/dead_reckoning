import { useEffect, useEffectEvent, useState } from 'react'
import { useThree } from '@react-three/fiber'
import { Plane, Raycaster, Vector2, Vector3 } from 'three'
import { protectRadiusForPointer } from '../game/mapPlanning'
import type { Point } from '../game/types'

export const WAYPOINT_HEIGHT = .18
export const WAYPOINT_HIT_RADIUS = .58
const DRAG_SLOP = 8
const waypointPlane = new Plane(new Vector3(0, 1, 0), -WAYPOINT_HEIGHT)

type ProtectDraft = { center: Point; radius: number; atLimit: boolean }
type ProtectGesture = {
  id: number
  x: number
  y: number
  center: Point
  fromCenter: boolean
  touch: boolean
  moved: boolean
}

function radiusAt(center: Point, edge: Point) {
  return Math.hypot(edge[0] - center[0], edge[1] - center[1])
}

export function useProtectGesture(
  waypoint: Point | undefined,
  armed: boolean,
  radii: readonly number[] | undefined,
  onConfirm: ((center: Point, radius: number) => boolean) | undefined,
  onToggle: () => void,
  onDeselect: () => void,
) {
  const camera = useThree(state => state.camera)
  const canvas = useThree(state => state.gl.domElement)
  const [preview, setPreview] = useState<ProtectDraft>()
  const [usingTouch, setUsingTouch] = useState(false)
  const currentWaypoint = useEffectEvent(() => onConfirm ? waypoint : undefined)
  const isArmed = useEffectEvent(() => armed)
  const fitRing = useEffectEvent((center: Point, edge: Point): ProtectDraft | undefined => {
    if (!radii?.length) return
    const requested = radiusAt(center, edge)
    const radius = protectRadiusForPointer(radii, requested)
    if (radius === undefined) return
    return { center, radius, atLimit: radius === radii.at(-1) }
  })
  const confirm = useEffectEvent((center: Point, radius: number) => onConfirm?.(center, radius))
  const toggle = useEffectEvent(() => onToggle())
  const deselect = useEffectEvent(() => onDeselect())
  const enabled = Boolean(waypoint && onConfirm)

  useEffect(() => {
    if (!enabled) return
    const ray = new Raycaster()
    const ndc = new Vector2()
    const hit = new Vector3()
    let gesture: ProtectGesture | undefined
    let suppressClickUntil = 0

    function position(x: number, y: number): Point | undefined {
      const bounds = canvas.getBoundingClientRect()
      if (!bounds.width || !bounds.height) return
      ndc.set((x - bounds.left) / bounds.width * 2 - 1, 1 - (y - bounds.top) / bounds.height * 2)
      ray.setFromCamera(ndc, camera)
      return ray.ray.intersectPlane(waypointPlane, hit) ? [hit.x, hit.z] : undefined
    }

    function cancel() {
      const previous = gesture
      gesture = undefined
      if (previous?.touch && canvas.hasPointerCapture(previous.id)) canvas.releasePointerCapture(previous.id)
      setPreview(undefined)
    }

    function down(event: PointerEvent) {
      if (!event.isPrimary) {
        cancel()
        return
      }
      if (event.button !== 0) return
      suppressClickUntil = 0
      const center = currentWaypoint()
      if (!center) return
      const { clientX: x, clientY: y, pointerId: id } = event
      const point = position(x, y)
      if (!point) return
      const fromCenter = radiusAt(center, point) <= WAYPOINT_HIT_RADIUS
      const touch = event.pointerType === 'touch'
      setUsingTouch(touch)
      if (touch ? !fromCenter : !isArmed()) return

      gesture = { id, x, y, center, fromCenter, touch, moved: false }
      if (touch) {
        // Keep a drag starting on the handle separate from map panning.
        event.stopImmediatePropagation()
        canvas.setPointerCapture(id)
      }
    }

    function move(event: PointerEvent) {
      const active = gesture?.id === event.pointerId ? gesture : undefined
      if (active) {
        active.moved ||= Math.hypot(event.clientX - active.x, event.clientY - active.y) >= DRAG_SLOP
        if (active.touch) event.stopImmediatePropagation()
      }
      const center = currentWaypoint()
      if (!center) return
      const sizing = active?.touch ? active.moved && center === active.center
        : event.pointerType !== 'touch' && event.buttons === 0 && isArmed()
      if (!sizing) {
        if (active?.moved) setPreview(undefined)
        return
      }
      const edge = position(event.clientX, event.clientY)
      const ring = edge && fitRing(center, edge)
      setPreview(previous => previous?.center === ring?.center && previous?.radius === ring?.radius ? previous : ring)
    }

    function up(event: PointerEvent) {
      const active = gesture
      if (active?.id !== event.pointerId) return
      const { center, touch, fromCenter } = active
      const moved = active.moved || Math.hypot(event.clientX - active.x, event.clientY - active.y) >= DRAG_SLOP
      const edge = position(event.clientX, event.clientY)
      cancel()
      if (!touch && moved) return
      // Let MapControls receive the mouse up to release its pan gesture.
      if (touch) event.stopImmediatePropagation()
      suppressClickUntil = performance.now() + 400
      if (!edge || center !== currentWaypoint()) return
      if (touch ? !moved : fromCenter) toggle()
      else {
        const ring = fitRing(center, edge)
        if (ring && confirm(center, ring.radius)) deselect()
      }
    }

    function cancelPointer(event: PointerEvent) {
      if (event.pointerId === gesture?.id) cancel()
    }

    function leave() {
      if (!gesture?.touch) setPreview(undefined)
    }

    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || !isArmed() && !gesture?.touch) return
      cancel()
      deselect()
    }

    function click(event: MouseEvent) {
      if (performance.now() >= suppressClickUntil) return
      event.stopImmediatePropagation()
      suppressClickUntil = 0
    }

    canvas.addEventListener('pointerdown', down, true)
    canvas.addEventListener('pointermove', move, true)
    canvas.addEventListener('pointerup', up, true)
    canvas.addEventListener('pointercancel', cancelPointer, true)
    canvas.addEventListener('lostpointercapture', cancelPointer, true)
    canvas.addEventListener('pointerleave', leave)
    canvas.addEventListener('click', click, true)
    window.addEventListener('keydown', escape)
    return () => {
      canvas.removeEventListener('pointerdown', down, true)
      canvas.removeEventListener('pointermove', move, true)
      canvas.removeEventListener('pointerup', up, true)
      canvas.removeEventListener('pointercancel', cancelPointer, true)
      canvas.removeEventListener('lostpointercapture', cancelPointer, true)
      canvas.removeEventListener('pointerleave', leave)
      canvas.removeEventListener('click', click, true)
      window.removeEventListener('keydown', escape)
      cancel()
    }
  }, [camera, canvas, enabled])

  return { preview: preview?.center === waypoint ? preview : undefined, usingTouch }
}
