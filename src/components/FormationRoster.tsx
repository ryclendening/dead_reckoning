import { useEffect, useRef } from 'react'
import { Bomb, Check, ChevronRight, Crosshair, Eye, Plane, Wrench, X } from 'lucide-react'
import { formatCash } from '../game/economyRules'
import { airfieldLabel, formationBaseGroups } from '../game/formationBasing'
import { formationStatus } from '../game/formationStatus'
import { templateFor } from '../game/routeTemplates'
import type { Asset, EconomyActionQuote, Squadron } from '../game/types'
import { upgradeDefinition } from '../game/upgrades'

const roles = {
  fighter: { Icon: Crosshair, label: 'Fighter' },
  recon: { Icon: Eye, label: 'Recon' },
  bomber: { Icon: Bomb, label: 'Bomber' },
}

interface Service {
  repairs: ReadonlyMap<string, EconomyActionQuote>
  busy: boolean
  onRepair: (quote: EconomyActionQuote) => void
}

interface RosterProps {
  squadrons: Squadron[]
  bases: Asset[]
  activeBaseId: string
  selectedId?: string
  requiredId?: string
  reviewedIds: ReadonlySet<string>
  service?: Service
  onSelect: (id: string) => void
  onClose: () => void
}

export function FormationRoster({ squadrons, bases, activeBaseId, selectedId, requiredId, reviewedIds, service, onSelect, onClose }: RosterProps) {
  const roster = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // Opening the route tools can reduce the space below the last visible card.
    const target = requiredId ? 'button:enabled' : 'button[aria-pressed="true"]'
    roster.current?.querySelector(target)?.scrollIntoView({ block: 'nearest' })
  }, [activeBaseId, requiredId, selectedId])
  const group = formationBaseGroups(squadrons, bases).find(item => item.base.id === activeBaseId)
  if (!group) return null
  const flights = squadrons.filter(item => item.aircraft > 0 && group.formationIds.includes(item.id))
  const field = airfieldLabel(group.base)
  return <aside className="planning-roster" aria-label={`${field} ${service ? 'aircraft' : 'planning'} list`}>
    <button type="button" aria-label="Close aircraft list" onClick={onClose}>
      {field}<small>{flights.length} {flights.length === 1 ? 'flight' : 'flights'}</small><X aria-hidden="true"/>
    </button>
    <div key={activeBaseId} ref={roster}>
      {flights.length ? flights.map(flight => <FlightCard key={flight.id} flight={flight}
        selected={flight.id === selectedId} planned={!service && reviewedIds.has(flight.id)}
        restricted={requiredId !== undefined && requiredId !== flight.id} service={service}
        onSelect={() => onSelect(flight.id)}/>) : <small>No aircraft</small>}
    </div>
  </aside>
}

function FlightCard({ flight, selected, planned, restricted, service, onSelect }: {
  flight: Squadron
  selected: boolean
  planned: boolean
  restricted: boolean
  service?: Service
  onSelect: () => void
}) {
  const { Icon, label } = roles[flight.role]
  const { aircraft, maxAircraft, aircraftFraction } = formationStatus(flight)
  const strength = Math.round(flight.strength ?? aircraftFraction * 100)
  const trapped = flight.status === 'trapped'
  const installed = upgradeDefinition(flight.upgrades?.[0])
  const repair = trapped ? undefined : service?.repairs.get(flight.id)
  const mission = flight.protectedTargetId ? 'Escort' : templateFor(flight.mission).label
  const status = trapped ? 'Trapped' : service ? installed?.label ?? 'Upgrades'
    : planned ? mission : selected ? 'Editing route' : 'No orders'
  const action = service && installed && !trapped ? `Upgrades, ${status} installed`
    : planned ? `planned, ${status}` : status
  return <div className="roster-flight" data-repair={!!repair}>
    <button type="button" className="formation-chip" data-role={flight.role} data-planned={planned}
      aria-label={`${flight.callsign}, ${action}, ${label}, ${aircraft} of ${maxAircraft} aircraft, ${strength}% strength`}
      aria-pressed={service ? undefined : selected} aria-haspopup={service && !trapped ? 'dialog' : undefined}
      disabled={trapped || restricted || service?.busy} onClick={onSelect}>
      <span className="flight-heading"><Icon className="formation-role" aria-hidden="true"/><b>{flight.callsign}</b>
        <span><Plane aria-hidden="true"/>{aircraft}/{maxAircraft}</span>
      </span>
      <span className="flight-condition">{label}<span>{strength}% strength</span></span>
      <span className="flight-strength" aria-hidden="true"><span style={{ width: `${strength}%` }}/></span>
      <span className="flight-status">
        {planned || (service && installed) ? <Check aria-hidden="true"/> : null}
        {status}{service && !trapped ? <ChevronRight aria-hidden="true"/> : null}
      </span>
    </button>
    {service && repair ? <RepairButton callsign={flight.callsign} repair={repair} busy={service.busy} onRepair={service.onRepair}/> : null}
  </div>
}

export function RepairButton({ callsign, repair, busy, onRepair }: Pick<Service, 'busy' | 'onRepair'> & {
  callsign: string
  repair: EconomyActionQuote
}) {
  return <button type="button" className="formation-repair" disabled={busy || !repair.eligible}
    aria-label={`Repair ${callsign} · ${formatCash(repair.cost)}. ${repair.detail} ${repair.reason ?? ''}`}
    onClick={() => onRepair(repair)}>
    <span><Wrench aria-hidden="true"/>Repair · {formatCash(repair.cost)}</span>
    <small>{repair.detail}</small>
    {repair.reason && <small>{repair.reason}</small>}
  </button>
}
