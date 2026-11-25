import type { Asset, CombatSequence } from '../game/types'
import { clamp01 } from './graphicsPresentation'

export interface GroundDamageVisual {
  site: Pick<Asset, 'id' | 'kind' | 'position' | 'maxHealth'>
  impactAt: number
  damage: number
  severity: number
}

/** Consume resolved hits and map-visible sites only. The source of a strike is irrelevant. */
export function groundDamageAt(
  sites: GroundDamageVisual['site'][],
  sequences: CombatSequence[],
  seconds: number,
): GroundDamageVisual[] {
  const sitesById = new Map(sites.map(site => [site.id, site]))
  const latest = new Map<string, GroundDamageVisual>()
  for (const sequence of sequences) {
    if (sequence.kind !== 'strike') continue
    for (const shot of sequence.exchanges) {
      const site = sitesById.get(shot.defenderId)
      if (!site || !shot.hit || shot.damage <= 0 || shot.time > seconds + .000001) continue
      const previous = latest.get(site.id)
      if (previous && previous.impactAt > shot.time) continue
      const simultaneous = previous?.impactAt === shot.time
      const severity = clamp01(1 - shot.targetStrength / Math.max(1, site.maxHealth))
      latest.set(site.id, {
        site,
        impactAt: shot.time,
        damage: simultaneous ? previous.damage + shot.damage : shot.damage,
        severity: simultaneous ? Math.max(previous.severity, severity) : severity,
      })
    }
  }
  return [...latest.values()]
}
