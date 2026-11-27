import { useFrame } from '@react-three/fiber'
import { useLayoutEffect, useRef, type ReactNode } from 'react'
import type { Group } from 'three'
import type { Point } from '../game/types'

const duration = .32

export function AaaSlide({ position: [x, z], children }: { position: Point; children: ReactNode }) {
  const group = useRef<Group>(null)
  const origin = useRef<[number, number, number]>([x, 0, z])
  const motion = useRef<{ from: Point; to: Point; elapsed: number } | undefined>(undefined)

  useLayoutEffect(() => {
    if (!group.current) return
    const { position } = group.current
    if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      position.set(x, 0, z)
      motion.current = undefined
    } else {
      motion.current = position.x !== x || position.z !== z
        ? { from: [position.x, position.z], to: [x, z], elapsed: 0 } : undefined
    }
  }, [x, z])

  useFrame((_state, delta) => {
    const movement = motion.current
    if (!group.current || !movement) return
    movement.elapsed += delta
    const progress = Math.min(1, movement.elapsed / duration)
    const ease = 1 - (1 - progress) ** 3
    const { from, to } = movement
    group.current.position.set(from[0] + (to[0] - from[0]) * ease, 0, from[1] + (to[1] - from[1]) * ease)
    if (progress === 1) motion.current = undefined
  })

  return <group ref={group} position={origin.current}>{children}</group>
}
