import { Html, Line } from '@react-three/drei'
import { memo, useMemo } from 'react'
import { DoubleSide, Vector2 } from 'three'
import { fighterResponsibilityFor } from '../game/missionResponsibility'
import type { Point, Squadron } from '../game/types'
import { flightLineLayer } from './flightRenderLayers'

const PROTECT_COLOR = '#89dbff'
export const PATROL_ROUTE_COLOR = '#f4bd65'
const DARK_STROKE = '#142023'
const onMap = ([x, z]: Point, height: number): [number, number, number] => [x, height, z]

function OrderLabel({ point, kind, title, detail }: {
  point: Point
  kind: 'protect' | 'patrol' | 'radar'
  title: string
  detail?: string
}) {
  return <Html center position={onMap(point, .36)} zIndexRange={[3, 3]} style={{ pointerEvents: 'none' }}>
    <div className={`fighter-order-label ${kind}`}>
      <strong>{title}</strong>
      {detail ? <span>{detail}</span> : null}
    </div>
  </Html>
}

export function ProtectArea({ center, radius, showLabel = false }: { center: Point; radius: number; showLabel?: boolean }) {
  const boundary = useMemo(() => Array.from({ length: 65 }, (_, index) => {
    const angle = index * Math.PI / 32
    return [Math.cos(angle) * radius, .085, Math.sin(angle) * radius] as [number, number, number]
  }), [radius])

  return <>
    <group position={onMap(center, 0)}>
      <mesh position={[0, .055, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={7}>
        <circleGeometry args={[radius, 64]}/>
        <meshBasicMaterial color={PROTECT_COLOR} transparent opacity={.10} {...flightLineLayer}/>
      </mesh>
      <Line points={boundary} color={DARK_STROKE} lineWidth={5} transparent renderOrder={8} {...flightLineLayer}/>
      <Line points={boundary} color={PROTECT_COLOR} lineWidth={2.7} transparent renderOrder={9} {...flightLineLayer}/>
    </group>
    {showLabel ? <OrderLabel point={[center[0], center[1] - radius]} kind="protect" title="Protect" detail="Hold this area"/> : null}
  </>
}

const corridorVertexShader = `
  varying vec2 mapPosition;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    mapPosition = world.xz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`

const corridorFragmentShader = `
  varying vec2 mapPosition;
  uniform vec2 route[64];
  uniform int pointCount;
  uniform float halfWidth;

  void main() {
    float distanceToRoute = 1.0e6;
    for (int i = 0; i < 63; i++) {
      if (i >= pointCount - 1) break;
      vec2 delta = route[i + 1] - route[i];
      vec2 relative = mapPosition - route[i];
      float along = clamp(dot(relative, delta) / max(dot(delta, delta), 0.00001), 0.0, 1.0);
      distanceToRoute = min(distanceToRoute, length(relative - along * delta));
    }
    float fade = 1.0 - smoothstep(halfWidth - .22, halfWidth + .04, distanceToRoute);
    gl_FragColor = vec4(.96, .65, .28, .15 * fade);
  }
`

function PatrolCorridor({ path, halfWidth, approach, showLabels }: {
  path: Point[]
  halfWidth: number
  approach: Point[]
  showLabels: boolean
}) {
  const corridor = useMemo(() => {
    const points = path.slice(0, 64)
    const xs = points.map(point => point[0])
    const zs = points.map(point => point[1])
    const minX = Math.min(...xs) - halfWidth
    const maxX = Math.max(...xs) + halfWidth
    const minZ = Math.min(...zs) - halfWidth
    const maxZ = Math.max(...zs) + halfWidth
    return {
      center: [(minX + maxX) / 2, (minZ + maxZ) / 2] as Point,
      width: maxX - minX,
      depth: maxZ - minZ,
      uniforms: {
        route: { value: Array.from({ length: 64 }, (_, index) => new Vector2(...(points[index] ?? [0, 0]))) },
        pointCount: { value: points.length },
        halfWidth: { value: halfWidth },
      },
    }
  }, [path, halfWidth])

  const { arrows, patrolLabel, radarLabel } = useMemo(() => {
    const outbound = approach.length > 1 ? approach : path
    const arrows: [number, number, number][] = []
    let longestLeg = 0
    let patrolLabel = outbound.at(-1)!
    let radarLabel = patrolLabel

    for (let index = 1; index < outbound.length; index++) {
      const [x, z] = outbound[index - 1]
      const dx = outbound[index][0] - x
      const dz = outbound[index][1] - z
      const length = Math.hypot(dx, dz)
      if (length < .01) continue
      const forwardX = dx / length
      const forwardZ = dz / length
      const sideX = -forwardZ
      const sideZ = forwardX

      if (length > longestLeg) {
        longestLeg = length
        const side = sideZ > 0 ? -1 : 1
        const midX = x + dx / 2
        const midZ = z + dz / 2
        patrolLabel = [x + dx * .68 + side * sideX * 1.25, z + dz * .68 + side * sideZ * 1.25]
        radarLabel = [midX - side * sideX * halfWidth * .78, midZ - side * sideZ * halfWidth * .78]
      }

      if (length < .65) continue
      const count = Math.min(3, Math.ceil(length / 3.6))
      for (let mark = 0; mark < count; mark++) {
        const fraction = (mark + .5) / count
        const tipX = x + dx * fraction
        const tipZ = z + dz * fraction
        const tailX = tipX - forwardX * .24
        const tailZ = tipZ - forwardZ * .24
        const tip: [number, number, number] = [tipX, .1, tipZ]
        arrows.push([tailX + sideX * .17, .1, tailZ + sideZ * .17], tip,
          tip, [tailX - sideX * .17, .1, tailZ - sideZ * .17])
      }
    }
    return { arrows, patrolLabel, radarLabel }
  }, [approach, path, halfWidth])

  return <>
    <mesh position={onMap(corridor.center, .045)} rotation={[-Math.PI / 2, 0, 0]} renderOrder={6}>
      <planeGeometry args={[corridor.width, corridor.depth]}/>
      <shaderMaterial transparent side={DoubleSide} uniforms={corridor.uniforms} vertexShader={corridorVertexShader}
        fragmentShader={corridorFragmentShader} {...flightLineLayer}/>
    </mesh>
    {arrows.length ? <>
      <Line points={arrows} segments color={DARK_STROKE} transparent lineWidth={5} renderOrder={9} {...flightLineLayer}/>
      <Line points={arrows} segments color={PATROL_ROUTE_COLOR} transparent lineWidth={2.4} renderOrder={10} {...flightLineLayer}/>
    </> : null}
    {showLabels ? <>
      <OrderLabel point={patrolLabel} kind="patrol" title="Forward Patrol" detail="Chase visual contacts"/>
      <OrderLabel point={radarLabel} kind="radar" title="Radar-only tracks"/>
    </> : null}
  </>
}

export const FighterOrderOverlay = memo(function FighterOrderOverlay({ squadron, protectedPosition, showLabels = true }: {
  squadron: Squadron
  protectedPosition?: Point
  showLabels?: boolean
}) {
  const area = useMemo(() => fighterResponsibilityFor(squadron, protectedPosition), [squadron, protectedPosition])
  if (!area) return null

  return area.kind === 'circle'
    ? <ProtectArea center={area.center} radius={area.radius} showLabel={showLabels && !squadron.protectedTargetId}/>
    : <PatrolCorridor path={area.path} halfWidth={area.halfWidth} approach={squadron.routeIngress} showLabels={showLabels}/>
})
