import { useMemo, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import { AdditiveBlending, ConeGeometry, CylinderGeometry, IcosahedronGeometry, MathUtils, type BufferGeometry, type Mesh, type MeshBasicMaterial, OrthographicCamera, type Points, RingGeometry, type ShaderMaterial, Vector3 } from 'three'
import type { FrameClock } from '../game/frameClock'
import { sampleUnitTrackForRender } from '../game/executionProjection'
import { impactParticleFragment, impactParticleGeometry, impactParticleVertex, updateImpactParticles } from './impactParticles'
import { dogfightPosition, type DogfightFlight } from './dogfightMotion'
import type { Point, UnitTrack } from '../game/types'
import { authorizedWeaponTarget, clamp01, stableUnitPhase, weaponPath, weaponTangent, weaponTrail, weaponVisualLifecycle, type RenderWeapon, type WeaponDisplay } from './graphicsPresentation'

const tracerGeometry = new CylinderGeometry(.65, 1, 1, 6, 1, true)
const projectileGeometry = new ConeGeometry(.075, .3, 6)
const flashGeometry = new IcosahedronGeometry(1)
const impactGeometry = new RingGeometry(.88, 1, 32)
const up = new Vector3(0, 1, 0)

interface WeaponEffectVisualProps {
  effect: RenderWeapon
  dogfightTarget?: DogfightFlight
  seconds: number
  sceneClock: FrameClock
  targetTrack?: UnitTrack
  targetContactStart?: number
  display: WeaponDisplay
  hostile: boolean
}

type EffectMesh = Mesh<BufferGeometry, MeshBasicMaterial>

export function WeaponEffectVisual({ effect, dogfightTarget, seconds, sceneClock, targetTrack, targetContactStart, display, hostile }: WeaponEffectVisualProps) {
  const tracer = useRef<EffectMesh>(null)
  const projectile = useRef<EffectMesh>(null)
  const plume = useRef<EffectMesh>(null)
  const flash = useRef<EffectMesh>(null)
  const particles = useRef<Points<BufferGeometry, ShaderMaterial>>(null)
  const ring = useRef<EffectMesh>(null)
  const [direction] = useState(() => new Vector3())
  const { kind } = effect
  const hitscan = kind === 'gun'
  const dogfightBurst = hitscan && effect.fromHeight !== undefined
  const flak = kind === 'aaa'
  const groundImpact = kind === 'bomb' || kind === 'air-to-ground-missile'
  const blastRadius = (hitscan || flak ? .32 : .48) + Math.sqrt(clamp01(effect.damage / 100)) * .48
  const particleUniforms = useMemo(() => ({
    uAge: { value: 0 },
    uRadius: { value: 0 },
    uPixelsPerUnit: { value: 1 },
    uSpin: { value: stableUnitPhase(effect.id) },
  }), [effect.id])
  const color = hitscan || flak ? '#ffe2a0' : kind === 'bomb' ? '#ffe6a9' : hostile ? '#ff9174' : '#8decef'

  useFrame(({ camera, gl, size }) => {
    const time = sceneClock.time
    const lifecycle = weaponVisualLifecycle(effect, time, display)
    const pixelsPerUnit = camera instanceof OrthographicCamera ? size.height * camera.zoom / (camera.top - camera.bottom) : 30
    const cueScale = MathUtils.clamp(24 / pixelsPerUnit, 1, 2.4)

    if (plume.current) {
      plume.current.visible = dogfightBurst ? lifecycle.trailVisible : lifecycle.launchVisible
      if (plume.current.visible && dogfightBurst) {
        plume.current.position.set(effect.from[0], effect.fromHeight!, effect.from[1])
        plume.current.scale.setScalar(.095 * cueScale * lifecycle.trailOpacity)
        plume.current.material.opacity = lifecycle.trailOpacity
      } else if (lifecycle.launchVisible) {
        const age = lifecycle.launchProgress
        plume.current.position.set(effect.from[0], (flak || kind === 'sam' ? .25 : effect.fromHeight ?? .76) + age * .18, effect.from[1])
        plume.current.scale.set((.10 + age * .12) * cueScale, (.16 + age * .21) * cueScale, (.10 + age * .12) * cueScale)
        plume.current.material.opacity = 1 - age
      }
    }

    if (tracer.current) tracer.current.visible = lifecycle.trailVisible
    if (projectile.current) projectile.current.visible = lifecycle.inFlight
    if (flash.current) flash.current.visible = lifecycle.impactFlashVisible
    if (ring.current) ring.current.visible = lifecycle.impactFlashVisible
    if (particles.current) particles.current.visible = lifecycle.impactBurstVisible
    if (!lifecycle.trailVisible && !lifecycle.inFlight && (groundImpact || !lifecycle.impactFlashVisible && !lifecycle.impactBurstVisible)) return

    const missileTarget = kind === 'air-to-air-missile' && dogfightTarget && effect.targetSlot !== undefined
      ? dogfightPosition(dogfightTarget, effect.targetSlot, Math.min(time, effect.end)) : undefined
    const path = missileTarget ? { ...effect, toHeight: missileTarget.y } : effect
    const trackedTarget: Point = missileTarget ? [missileTarget.x, missileTarget.z]
      : targetTrack ? authorizedWeaponTarget(effect, time, seconds, targetTrack, targetContactStart) : effect.to
    const launchTarget = flak && targetTrack
      ? sampleUnitTrackForRender(targetTrack, effect.start, seconds, targetContactStart === undefined ? undefined : { contactStart: targetContactStart })?.position
      : undefined
    const target: Point = launchTarget
      ? [trackedTarget[0] + effect.to[0] - launchTarget[0], trackedTarget[1] + effect.to[1] - launchTarget[1]]
      : trackedTarget
    const local = hitscan ? 1 : clamp01((time - effect.start) / Math.max(.01, effect.end - effect.start))
    const { position: [x, z], height: y } = weaponPath(path, local, target)

    if (tracer.current && lifecycle.trailVisible) {
      const [[dx, dy, dz]] = weaponTrail(path, local, target)
      direction.set(dx, dy, dz)
      const length = direction.length()
      tracer.current.visible = length > .001
      if (tracer.current.visible) {
        const radius = (flak || dogfightBurst ? .025 : .017) * cueScale
        tracer.current.position.set(x + dx / 2, y + dy / 2, z + dz / 2)
        tracer.current.quaternion.setFromUnitVectors(up, direction.multiplyScalar(-1 / length))
        tracer.current.scale.set(radius, length, radius)
        tracer.current.material.opacity = lifecycle.trailOpacity * (hitscan || flak ? .98 : .8)
      }
    }
    if (projectile.current && lifecycle.inFlight) {
      projectile.current.position.set(x, y, z)
      projectile.current.scale.setScalar((kind === 'bomb' ? .087 : 1) * Math.min(1.45, cueScale))
      projectile.current.quaternion.setFromUnitVectors(up, direction.set(...weaponTangent(path, local, target)))
    }
    if (particles.current && lifecycle.impactBurstVisible) {
      particles.current.position.set(x, y, z)
      updateImpactParticles(particles.current.material, lifecycle.impactBurstProgress, blastRadius * Math.min(1.7, cueScale), pixelsPerUnit * gl.getPixelRatio())
    }
    if (flash.current && ring.current && lifecycle.impactFlashVisible) {
      const age = lifecycle.impactProgress
      flash.current.position.set(x, y, z)
      flash.current.scale.setScalar(blastRadius * .43 * cueScale * (.68 + age * .82))
      flash.current.material.opacity = (1 - age) ** 1.35
      ring.current.position.set(x, y, z)
      ring.current.quaternion.copy(camera.quaternion)
      ring.current.scale.setScalar(blastRadius * cueScale * (.3 + age * .91))
      ring.current.material.opacity = (1 - age) ** 2 * .82
    }
  })

  return <group>
    {display !== 'impact' && (dogfightBurst || flak || kind === 'sam' || kind === 'air-to-ground-missile' || kind === 'air-to-air-missile') ?
      <mesh ref={plume} geometry={flashGeometry} visible={false}>
        <meshBasicMaterial color="#ffd087" transparent depthTest={false} depthWrite={false} toneMapped={false}/>
      </mesh> : null}
    {display === 'full' ? <>
      <mesh ref={tracer} geometry={tracerGeometry} visible={false}>
        <meshBasicMaterial color={color} transparent depthTest={false} depthWrite={false} toneMapped={false}/>
      </mesh>
      {!hitscan && !flak ?
        <mesh ref={projectile} geometry={kind === 'bomb' ? flashGeometry : projectileGeometry} visible={false}>
          <meshBasicMaterial color={color} toneMapped={false}/>
        </mesh> : null}
    </> : null}
    {!groundImpact && display !== 'launch' && effect.hit ? <>
      {effect.damage > 0 ? <points ref={particles} geometry={impactParticleGeometry} visible={false} frustumCulled={false} raycast={() => {}} renderOrder={13}>
        <shaderMaterial vertexShader={impactParticleVertex} fragmentShader={impactParticleFragment} uniforms={particleUniforms} transparent depthWrite={false} toneMapped={false}/>
      </points> : null}
      <mesh ref={flash} geometry={flashGeometry} visible={false} renderOrder={14}>
        <meshBasicMaterial color="#fff2c4" blending={AdditiveBlending} transparent depthTest={false} depthWrite={false} toneMapped={false}/>
      </mesh>
      <mesh ref={ring} geometry={impactGeometry} visible={false}>
        <meshBasicMaterial color="#ffb760" transparent depthTest={false} depthWrite={false} toneMapped={false}/>
      </mesh>
    </> : null}
  </group>
}
