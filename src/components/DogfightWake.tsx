import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import {
  BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, type Mesh,
} from 'three'
import type { FrameClock } from '../game/frameClock'
import { dogfightPosition, type DogfightFlight } from './dogfightMotion'
import { clamp01 } from './graphicsPresentation'
import { flightLineLayer } from './flightRenderLayers'

const segments = 18
const verticesPerWake = (segments + 1) * 2

export function DogfightWake({ count: aircraft, clock, flight }: {
  count: number
  clock: FrameClock
  flight: DogfightFlight
}) {
  const mesh = useRef<Mesh>(null)
  const { geometry, positions, colors } = useMemo(() => {
    const count = aircraft * verticesPerWake
    const positions = new BufferAttribute(new Float32Array(count * 3), 3).setUsage(DynamicDrawUsage)
    const colors = new BufferAttribute(new Float32Array(count * 4), 4).setUsage(DynamicDrawUsage)
    const indices = new Uint16Array(aircraft * segments * 6)
    const tint = new Color(flight.enemy ? '#ff8b68' : '#7cf6ff')

    for (let slot = 0; slot < aircraft; slot++) {
      for (let sample = 0; sample <= segments; sample++) {
        const a = slot * verticesPerWake + sample * 2
        colors.setXYZW(a, tint.r, tint.g, tint.b, 0)
        colors.setXYZW(a + 1, tint.r, tint.g, tint.b, 0)
        if (sample < segments) indices.set([a, a + 1, a + 2, a + 2, a + 1, a + 3], (slot * segments + sample) * 6)
      }
    }
    const geometry = new BufferGeometry()
    geometry.setIndex(new BufferAttribute(indices, 1))
    geometry.setAttribute('position', positions)
    geometry.setAttribute('color', colors)
    return { geometry, positions, colors }
  }, [flight.enemy, aircraft])
  useEffect(() => () => geometry.dispose(), [geometry])

  useFrame(() => {
    if (!mesh.current) return
    const time = clock.time
    const fade = clamp01((flight.end + .38 - time) / .38)
    mesh.current.visible = time > flight.entry.time && fade > 0
    if (!mesh.current.visible) return

    // Sample the actual flown curve in world space so the ribbon stays
    // behind the jet through a bank. Dissipate in place on disengagement.
    for (let slot = 0; slot < aircraft; slot++) {
      const head = Math.min(time, flight.end)
      let previous = dogfightPosition(flight, slot, head)
      for (let sample = 0; sample <= segments; sample++) {
        const tail = sample / segments
        const t = Math.max(flight.entry.time, head - .055 - tail * .62)
        const point = dogfightPosition(flight, slot, t)
        const dx = previous.x - point.x, dz = previous.z - point.z
        const width = .049 * (1 - tail * .87) / Math.max(.001, Math.hypot(dx, dz))
        const alpha = fade * (1 - tail) ** 1.45 * .9 * clamp01((t - flight.entry.time) / .14)
        const index = slot * verticesPerWake + sample * 2
        positions.setXYZ(index, point.x - dz * width, point.y, point.z + dx * width)
        positions.setXYZ(index + 1, point.x + dz * width, point.y, point.z - dx * width)
        colors.setW(index, alpha)
        colors.setW(index + 1, alpha)
        previous = point
      }
    }
    positions.needsUpdate = true
    colors.needsUpdate = true
  })

  return <mesh ref={mesh} geometry={geometry} frustumCulled={false} raycast={() => {}} visible={false} renderOrder={3}>
    <meshBasicMaterial transparent {...flightLineLayer} side={DoubleSide} vertexColors toneMapped={false}/>
  </mesh>
}
