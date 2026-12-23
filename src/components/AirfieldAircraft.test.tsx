import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { createMatch } from '../game/data'
import { AirfieldAircraft } from './AirfieldAircraft'

vi.mock('@react-three/drei', () => ({ Html: ({ children }: { children: ReactNode }) => children }))
vi.mock('@react-three/fiber', () => ({
  useThree: (select: (state: unknown) => unknown) => select({ gl: {}, size: { width: 844, height: 330 } }),
}))

const match = createMatch()
const props = {
  assets: match.playerAssets,
  squadrons: match.squadrons.slice(0, 3),
  plannedIds: ['raven'],
  rosterId: 'p-base',
  onOpenBase: vi.fn(),
}
const phoneRoster = { onDismiss: vi.fn() }

describe('airfield popup', () => {
  it('uses the open runway for the phone popup and leaves the desktop roster separate', () => {
    const desktop = renderToStaticMarkup(<AirfieldAircraft {...props} mode="plan"/>)
    expect(desktop).toContain('aria-expanded="true"')
    expect(desktop).not.toContain('airfield-aircraft-fan')
    const phone = renderToStaticMarkup(<AirfieldAircraft {...props} mode="plan" phoneRoster={phoneRoster}/>)
    expect(phone).toContain('airfield-aircraft-fan')
    expect(phone).toContain('RAVEN 3, planned')
    expect(phone).toContain('VIPER 1, fighter')
    const closed = renderToStaticMarkup(<AirfieldAircraft {...props} mode="plan" phoneRoster={phoneRoster} rosterId={undefined}/>)
    expect(closed).not.toContain('airfield-aircraft-fan')
  })

  it('puts page arrows beside larger rosters on a short map', () => {
    const flights = [...props.squadrons, { ...props.squadrons[0], id: 'fourth', callsign: 'GHOST 4' }]
    const popup = renderToStaticMarkup(<AirfieldAircraft {...props} squadrons={flights} mode="plan" phoneRoster={phoneRoster}/>)
    expect(popup).toContain('data-inline-pager="true"')
    expect(popup).toContain('Next formations at home base page')
    expect(popup).not.toContain('GHOST 4')
  })

  it('keeps tutorial restrictions on the popup and shows repair cues in Resupply', () => {
    const guided = renderToStaticMarkup(<AirfieldAircraft {...props} mode="plan" phoneRoster={{...phoneRoster, requiredFlight: 'raven'}}/>)
    expect(guided).toMatch(/aria-label="VIPER 1,[^>]+disabled=""/)
    expect(guided).not.toMatch(/aria-label="RAVEN 3,[^>]+disabled=""/)
    const service = renderToStaticMarkup(<AirfieldAircraft {...props} mode="service" phoneRoster={phoneRoster} repairIds={new Set(['viper'])}/>)
    expect(service).toContain('VIPER 1, repair available')
    expect(service).not.toContain('RAVEN 3, planned')
  })
})
