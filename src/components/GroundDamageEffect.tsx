import { useMemo, useRef } from 'react'
import { Billboard } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { type BufferGeometry, type Mesh, type ShaderMaterial } from 'three'
import type { Asset } from '../game/types'
import type { FrameClock } from '../game/frameClock'
import { clamp01, stableUnitPhase } from './graphicsPresentation'
import type { GroundDamageVisual } from './groundDamagePresentation'
import { groundSiteFootprints, runwayHeading } from './groundModels'

const vertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const fragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uPhase;
  uniform float uSeverity;
  uniform float uAftermath;
  uniform float uBurst;
  varying vec2 vUv;

  // Blend the layers in premultiplied form, then return straight alpha.
  void paint(inout vec4 under, vec3 color, float alpha) {
    under = vec4(color * alpha, alpha) + under * (1.0 - alpha);
  }

  float puff(vec2 p, vec2 center, vec2 radius, float variation) {
    vec2 q = (p - center) / radius;
    float edge = length(q) + 0.09 * sin(q.x * 8.0 + variation) * cos(q.y * 7.0 - variation);
    return 1.0 - smoothstep(0.45, 1.0, edge);
  }

  void main() {
    vec2 p = vUv - vec2(0.5, 0.22);
    vec4 art = vec4(0.0);

    // Drift the smoke above and to the side of the site's status card.
    for (int i = 0; i < 5; i++) {
      float k = float(i);
      float rise = fract(uTime * 0.29 + k * 0.2 + uPhase * 0.17);
      float drift = 0.046 + rise * 0.26 + 0.030 * sin(rise * 8.0 + k);
      vec2 center = vec2(drift, 0.12 + rise * 0.48);
      float spread = mix(0.105, 0.197, rise) * mix(0.78, 1.12, uSeverity);
      float smoke = puff(p, center, vec2(spread, spread * 0.82), k + uPhase);
      float life = smoothstep(0.0, 0.14, rise) * (1.0 - smoothstep(0.61, 1.0, rise));
      float highlight = smoothstep(-0.15, 0.08, p.y - center.y - (p.x - center.x) * 0.5);
      vec3 color = mix(vec3(0.17, 0.16, 0.15), vec3(0.65, 0.62, 0.57), highlight);
      paint(art, color, smoke * life * mix(0.65, 0.92, uSeverity) * uAftermath);
    }

    if (uBurst < 1.0) {
      float expand = 1.0 - pow(1.0 - uBurst, 3.0);
      float fade = 1.0 - smoothstep(0.12, 0.9, uBurst);
      float ring = 1.0 - smoothstep(0.008, 0.027, abs(length(p * vec2(1.0, 1.40)) - mix(0.13, 0.46, expand)));
      paint(art, vec3(1.0, 0.53, 0.20), ring * (1.0 - uBurst) * 0.7);
      for (int i = 0; i < 6; i++) {
        float angle = float(i) * 2.39996 + uPhase;
        vec2 center = vec2(cos(angle) * 0.23, sin(angle) * 0.13 + 0.13) * expand;
        float ball = puff(p, center, vec2(0.085, 0.076) + expand * 0.06, angle);
        vec3 color = mix(vec3(1.0, 0.30, 0.05), vec3(1.0, 0.94, 0.68), smoothstep(0.26, 0.94, ball));
        paint(art, color, ball * fade * 0.95);
        float spark = puff(p, center * 1.52 + vec2(0.0, expand * 0.04), vec2(0.012, 0.024), angle);
        paint(art, vec3(1.0, 0.85, 0.34), spark * fade);
      }
    }

    if (art.a < 0.005) discard;
    gl_FragColor = vec4(art.rgb / art.a, art.a);
  }
`

export function GroundDamageEffect({ damage, sceneClock, debrief, persistent=false }: {
  damage: GroundDamageVisual
  sceneClock: FrameClock
  debrief: boolean
  persistent?:boolean
}) {
  const { site, impactAt, severity } = damage
  const mesh = useRef<Mesh<BufferGeometry, ShaderMaterial>>(null)
  const [width] = groundSiteFootprints[site.kind]
  const intensity = Math.sqrt(clamp01(damage.damage / Math.max(1, site.maxHealth)))
  const scale = width * (1.18 + .3 * Math.max(severity, intensity))
  const height = scale * 1.35
  const uniforms = useMemo(() => ({
    uTime: { value: 0 },
    uPhase: { value: stableUnitPhase(site.id) },
    uSeverity: { value: 0 },
    uAftermath: { value: 0 },
    uBurst: { value: 1 },
  }), [site.id])

  useFrame(({ clock }) => {
    const visual = mesh.current
    if (!visual) return
    const age = sceneClock.time - impactAt
    visual.visible = debrief || age >= 0
    const { uTime, uSeverity, uAftermath, uBurst } = visual.material.uniforms
    uTime.value = clock.elapsedTime
    uSeverity.value = severity
    uAftermath.value = persistent || debrief ? 1 : clamp01((age - .12) / .72)
    uBurst.value = persistent || debrief ? 1 : clamp01(age / .85)
  })

  return <Billboard position={[site.position[0], .24, site.position[1]]}>
    <mesh ref={mesh} visible={false} scale={[scale, height, 1]} position={[0, height * .28, 0]} raycast={ignoreRaycast} renderOrder={12}>
      <planeGeometry args={[1, 1]}/>
      <shaderMaterial uniforms={uniforms} vertexShader={vertexShader} fragmentShader={fragmentShader}
        transparent depthTest={false} depthWrite={false} toneMapped={false}/>
    </mesh>
  </Billboard>
}

const scorchFragment = /* glsl */ `
  uniform float uSeverity;
  uniform float uPhase;
  varying vec2 vUv;

  void main() {
    float spread = mix(0.14, 0.29, uSeverity);
    vec2 center = vec2(0.47 + 0.09 * sin(uPhase), 0.50);
    vec2 q = (vUv - center) / vec2(spread, spread * 1.4);
    float edge = length(q) + 0.12 * sin(q.x * 11.0 + uPhase) * cos(q.y * 13.0);
    vec2 secondary = (vUv - vec2(0.79, 0.37)) / vec2(spread * 0.51, spread * 0.8);
    edge = min(edge, length(secondary) + 0.10 * sin(secondary.x * 12.0));
    float char = 1.0 - smoothstep(0.47, 1.0, edge);
    float scar = 1.0 - smoothstep(0.72, 1.15, edge);
    float grit = 0.5 + 0.5 * sin(vUv.x * 85.0) * sin(vUv.y * 35.0 + uPhase);
    vec3 ash = mix(vec3(0.4, 0.31, 0.23), vec3(0.08, 0.07, 0.065), char * (0.88 + 0.12 * grit));
    gl_FragColor = vec4(ash, scar * mix(0.62, 0.98, uSeverity));
  }
`

const ignoreRaycast = () => {}

export function GroundScorch({ site }: { site: Asset }) {
  const [width, depth] = groundSiteFootprints[site.kind]
  const runway = site.kind === 'base' || site.kind === 'fob' || site.kind === 'decoy'
  const severity = clamp01(1 - site.health / Math.max(1, site.maxHealth))
  const uniforms = useMemo(() => ({
    uSeverity: { value: severity },
    uPhase: { value: stableUnitPhase(site.id) },
  }), [severity, site.id])

  return <group position={[site.position[0], site.health <= 0 ? .045 : .24, site.position[1]]}
    rotation={[0, runway ? runwayHeading : 0, 0]}>
    <mesh rotation={[-Math.PI / 2, 0, 0]} scale={[width, depth, 1]} raycast={ignoreRaycast} renderOrder={5}>
      <planeGeometry args={[1, 1]}/>
      <shaderMaterial uniforms={uniforms} vertexShader={vertexShader} fragmentShader={scorchFragment}
        transparent depthWrite={false} toneMapped={false}/>
    </mesh>
  </group>
}
