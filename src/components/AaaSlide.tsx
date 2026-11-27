import { useFrame } from '@react-three/fiber'
import { useLayoutEffect, useRef, type ReactNode } from 'react'
import type { Group } from 'three'
import type { Point } from '../game/types'

export function AaaSlide({ position: [x, z], children }: { position: Point; children: ReactNode }) {
  const group = useRef<Group>(null)
  const origin = useRef<[number, number, number]>([x, 0, z])
  const motion = useRef<{ from: Point; to: Point; elapsed: number; duration: number } | undefined>(undefined)

  useLayoutEffect(() => {
    if (!group.current) return
    const { position } = group.current
    if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      position.set(x, 0, z)
      motion.current = undefined
    } else {
      const distance = Math.hypot(x - position.x, z - position.z)
      motion.current = distance > 0
        ? { from: [position.x, position.z], to: [x, z], elapsed: 0, duration: Math.max(.32, Math.min(.75, distance * .065)) }
        : undefined
    }
  }, [x, z])

  useFrame((_state, delta) => {
    const movement = motion.current
    if (!group.current || !movement) return
    movement.elapsed += delta
    const progress = Math.min(1, movement.elapsed / movement.duration)
    const ease = 1 - (1 - progress) ** 3
    const { from, to } = movement
    group.current.position.set(from[0] + (to[0] - from[0]) * ease, 0, from[1] + (to[1] - from[1]) * ease)
    if (progress === 1) motion.current = undefined
  })

  return <group ref={group} position={origin.current}>{children}</group>
}
