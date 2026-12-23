import { useEffect, useState } from 'react'
import { Html } from '@react-three/drei'
import { useThree } from '@react-three/fiber'
import { ChevronDown, Plane } from 'lucide-react'
import { MathUtils, Vector3, type Camera, type Object3D } from 'three'
import { airfieldLabel, formationBaseGroups } from '../game/formationBasing'
import type { Asset, Squadron } from '../game/types'
import { FormationChip } from './FormationChip'
import { PanelPages } from './PanelPages'

const projected = new Vector3()

function fanPosition(object: Object3D, camera: Camera, { width, height }: { width: number; height: number }, fanWidth: number, paged: boolean) {
  object.getWorldPosition(projected).project(camera)
  const x = (projected.x + 1) * width / 2
  const y = (1 - projected.y) * height / 2 - 16
  if (x < 0 || x > width || y < 0 || y > height) return [-260, -260]
  // Keep the formation chips on screen when a runway is near an edge.
  const inset = Math.min(fanWidth / 2 + 6, width / 2)
  const distance = paged ? 74 : 49
  // Leave room for map tools above and the order bar below, even on short screens.
  const topSpace = Math.min(paged ? 196 : 142, (height - 36) / 2)
  return [MathUtils.clamp(x, inset, width - inset), y < topSpace ? y + distance : y - distance]
}

export interface PhoneRoster {
  onDismiss: () => void
  requiredFlight?: string
}

export function AirfieldAircraft({ assets, squadrons, selectedId, plannedIds, repairIds, mode, onSelect, onOpenBase, rosterId, phoneRoster }: {
  assets: Asset[]
  squadrons: Squadron[]
  selectedId?: string
  plannedIds: string[]
  repairIds?: ReadonlySet<string>
  mode: 'plan' | 'review' | 'service'
  phoneRoster?: PhoneRoster
  rosterId?: string
  onOpenBase?: (id: string) => void
  onSelect?: (id: string) => void
}) {
  const canvas = useThree(state => state.gl.domElement)
  const shortMap = useThree(state => state.size.width >= 420 && state.size.height <= 500)
  const [reviewId, setReviewId] = useState<string>()
  const expandedId = mode === 'review' ? reviewId : phoneRoster ? rosterId : undefined
  const dismiss = phoneRoster?.onDismiss
  const groups = formationBaseGroups(squadrons, assets)
  const flightById = new Map(squadrons.filter(flight => flight.aircraft > 0).map(flight => [flight.id, flight]))

  useEffect(() => {
    if (!expandedId) return
    const close = () => dismiss ? dismiss() : setReviewId(undefined)
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') close() }
    canvas.addEventListener('pointerdown', close)
    canvas.ownerDocument.addEventListener('keydown', escape)
    return () => {
      canvas.removeEventListener('pointerdown', close)
      canvas.ownerDocument.removeEventListener('keydown', escape)
    }
  }, [canvas, expandedId, dismiss])

  return <group>{groups.map(({ base, formationIds }) => {
    const flights = formationIds.flatMap(id => flightById.get(id) ?? [])
    const count = flights.reduce((total, flight) => total + flight.aircraft, 0)
    const field = airfieldLabel(base)
    const needsRepair = mode === 'service' && flights.some(flight => repairIds?.has(flight.id))
    const label = `${field}: ${count} aircraft${needsRepair ? ' · Repairs available' : ''}`
    const open = expandedId === base.id && count > 0
    const current = flights.some(flight => flight.id === selectedId)
    const paged = flights.length > 3
    const inlinePager = paged && shortMap
    const fanWidth = Math.min(flights.length, 3) * 80 - 4 + (inlinePager ? 96 : 0)
    const position: [number, number, number] = [base.position[0], 1.15, base.position[1]]
    if (base.health <= 0) return null
    return <group key={base.id}>
      <Html position={position} center zIndexRange={open ? [8, 8] : [7, 7]} style={{ pointerEvents: 'none' }}>
        {count > 0 ? <button type="button" className="airfield-aircraft-count" data-home={base.kind==='base'} data-current={current} data-repair={needsRepair}
          aria-label={label} aria-expanded={onOpenBase ? rosterId === base.id : open} title={label} onPointerDown={event => event.stopPropagation()}
          onClick={event => { event.stopPropagation(); if (open && dismiss) return dismiss(); if (onOpenBase) return onOpenBase(base.id); setReviewId(open ? undefined : base.id) }}>
          <Plane aria-hidden="true"/><b>{count}</b><ChevronDown aria-hidden="true"/>
        </button> : <span className="airfield-aircraft-count empty" aria-label={label}><Plane aria-hidden="true"/><b>0</b></span>}
      </Html>
      {open ? <Html position={position} center calculatePosition={(object, camera, size) => fanPosition(object, camera, size, fanWidth, paged && !inlinePager)} zIndexRange={shortMap ? [12, 12] : [9, 9]} style={{ pointerEvents: 'none' }}>
        <div className="airfield-aircraft-fan" data-inline-pager={inlinePager} style={{ width: fanWidth }} role="group" aria-label={`Formations at ${field}`}>
          <PanelPages pageSize={3} label={`Formations at ${field}`} className="airfield-fan-chips">
            {flights.map(flight => <FormationChip key={flight.id} flight={flight} selected={flight.id === selectedId}
              cue={mode === 'service' ? (repairIds?.has(flight.id) ? 'repair' : undefined) : plannedIds.includes(flight.id) ? 'planned' : undefined}
              disabled={flight.status === 'trapped' || (phoneRoster?.requiredFlight !== undefined && phoneRoster.requiredFlight !== flight.id)} showCount
              onSelect={() => { if (dismiss) dismiss(); else setReviewId(undefined); onSelect?.(flight.id) }}/>)}
          </PanelPages>
        </div>
      </Html> : null}
    </group>
  })}</group>
}
