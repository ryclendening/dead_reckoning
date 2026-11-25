import { useMemo } from 'react'
import { Line, useGLTF } from '@react-three/drei'
import { EdgesGeometry, type BufferGeometry, type Material, type Mesh } from 'three'
import type { OpeningPositionCue } from '../game/engagementPresentation'
import { aircraftStencil, flightLineLayer } from './flightRenderLayers'

const flightMaterials = new WeakMap<Material, Material>()
const silhouetteEdges = new WeakMap<BufferGeometry, [number, number, number][]>()

function flightMaterial(source: Material) {
  const existing = flightMaterials.get(source)
  if (existing) return existing
  const material = source.clone()
  material.setValues(aircraftStencil)
  flightMaterials.set(source, material)
  return material
}

function silhouettePerimeter(geometry: BufferGeometry) {
  const cached = silhouetteEdges.get(geometry)
  if (cached) return cached
  const edges = new EdgesGeometry(geometry)
  const positions = edges.getAttribute('position')
  const points = Array.from({ length: positions.count }, (_, index): [number, number, number] =>
    [positions.getX(index), positions.getY(index), positions.getZ(index)])
  edges.dispose()
  silhouetteEdges.set(geometry, points)
  return points
}

interface FighterAirframeProps {
  enemy: boolean
  silhouette: boolean
  silhouetteMaterial: Material
  openingPosition?: OpeningPositionCue
}

export function FighterAirframe({ enemy, silhouette, silhouetteMaterial, openingPosition }: FighterAirframeProps) {
  const filename = enemy ? 'mig23' : 'f16'
  const { nodes } = useGLTF(`/assets/aircraft/${filename}.glb`, false, false)
  const model = useMemo(() => {
    const airframe = nodes.Airframe.clone()
    airframe.traverse(object => {
      const mesh = object as Mesh
      if (!mesh.isMesh) return
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(flightMaterial) : flightMaterial(mesh.material)
    })
    return airframe
  }, [nodes.Airframe])
  const outline = nodes.Silhouette as Mesh

  const disadvantaged = openingPosition === 'disadvantage'
  return <>
    {silhouette
      ? <mesh geometry={outline.geometry} material={silhouetteMaterial} dispose={null}/>
      : <primitive object={model} dispose={null}/>}
    {openingPosition ? <Line points={silhouettePerimeter(outline.geometry)} segments
      color={disadvantaged ? '#ff7771' : '#83eb9f'} lineWidth={2.2}
      dashed={disadvantaged} dashSize={.1} gapSize={.04} transparent {...flightLineLayer}/> : null}
  </>
}
