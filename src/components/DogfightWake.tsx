import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import {
  BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, type Mesh,
} from 'three'
import type { FrameClock } from '../game/frameClock'
import { combatManeuver } from './graphicsPresentation'

type Slot = [number, number, number]
const segments = 12
const verticesPerWake = (segments + 1) * 2

export function DogfightWake({ id, slots, enemy, clock, combat }: {
  id: string
  slots: Slot[]
  enemy: boolean
  clock: FrameClock
  combat: { start: number; end: number }
}) {
  const mesh = useRef<Mesh>(null)
  const { geometry, positions, colors } = useMemo(() => {
    const count = slots.length * verticesPerWake
    const positions = new BufferAttribute(new Float32Array(count * 3), 3).setUsage(DynamicDrawUsage)
    const colors = new BufferAttribute(new Float32Array(count * 4), 4).setUsage(DynamicDrawUsage)
    const indices = new Uint16Array(slots.length * segments * 6)
    const tint = new Color(enemy ? '#ff825f' : '#71e8ed')

    for (let slot = 0; slot < slots.length; slot++) {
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
  }, [enemy, slots.length])
  useEffect(() => () => geometry.dispose(), [geometry])

  useFrame(() => {
    if (!mesh.current) return
    const time = clock.time
    mesh.current.visible = time > combat.start && time < combat.end + .55
    if (!mesh.current.visible) return

    // Each ribbon samples the cosmetic maneuver in formation space. It has
    // no access to a unit's trajectory or to an opposing contact.
    for (let slot = 0; slot < slots.length; slot++) {
      const [x, y, z] = slots[slot]
      const slotId = `${id}:${slot}`
      const head = combatManeuver(slotId, time, combat.start, combat.end, .85)
      for (let sample = 0; sample <= segments; sample++) {
        const tail = sample / segments
        const maneuver = combatManeuver(slotId, time - tail * .46, combat.start, combat.end, .85)
        const wakeX = x + maneuver.x + Math.sin(maneuver.yaw) * tail * .63
        const wakeY = y + maneuver.lift + .025 - tail * .11
        const wakeZ = z + maneuver.z - .25 - tail * 1.06
        const width = .063 * (1 - tail * .92)
        const alpha = Math.min(head.blend, maneuver.blend) * (1 - tail) ** 1.4 * .74
        const index = slot * verticesPerWake + sample * 2
        positions.setXYZ(index, wakeX - width, wakeY, wakeZ)
        positions.setXYZ(index + 1, wakeX + width, wakeY, wakeZ)
        colors.setW(index, alpha)
        colors.setW(index + 1, alpha)
      }
    }
    positions.needsUpdate = true
    colors.needsUpdate = true
  })

  return <mesh ref={mesh} geometry={geometry} frustumCulled={false} raycast={() => {}} visible={false} renderOrder={3}>
    <meshBasicMaterial transparent depthWrite={false} side={DoubleSide} vertexColors toneMapped={false}/>
  </mesh>
}
