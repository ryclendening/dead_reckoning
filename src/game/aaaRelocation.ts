import { isOperationalSite } from './equipmentRules'
import { axialToPoint, HEX_ROW, snapToHex } from './hex'
import { constructionPlacementValidator } from './sideEconomy'
import { sidePlanningContext, type SidePlanningContext } from './sideContext'
import { friendlyTerritoryForAssets, territoryRegions } from './territory'
import { GAMEPLAY_FEATURES } from './featureFlags'
import type { AaaMove, Asset, MatchState, Point } from './types'

export const AAA_MOVE_RANGE = 2
export const AAA_RELOCATION_ENABLED = GAMEPLAY_FEATURES.aaaRelocation
const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1])

export function canMoveAaa(asset: Asset, phase: MatchState['phase'], round: number) {
  return AAA_RELOCATION_ENABLED && phase === 'plan' && round > 1 && asset.kind === 'aaa' && isOperationalSite(asset)
}

function aaaMoveAreas(context: SidePlanningContext, battery: Asset) {
  const territory = friendlyTerritoryForAssets(context.territory, context.assets)
  const forwardFields = territoryRegions(territory).filter(region =>
    region.kind === 'fob' && distance(battery.position, region.center) > region.radius + 1e-7)
  return [{ center: battery.position, radius: AAA_MOVE_RANGE + .001 }, ...forwardFields]
}

export function aaaDestinationValidator(context: SidePlanningContext, assetId: string) {
  const battery = context.assets.find(asset => asset.id === assetId)
  if (!battery || !canMoveAaa(battery, context.phase, context.round)) {
    return () => 'Choose an operational AAA battery from round two onward.'
  }
  const areas = aaaMoveAreas(context, battery)
  const placement = constructionPlacementValidator({
    ...context, assets: context.assets.filter(asset => asset.id !== assetId),
  }, 'aaa')
  return (point: Point): string | undefined => {
    if (!Number.isFinite(point[0]) || !Number.isFinite(point[1]) || distance(snapToHex(point), point) > .001) {
      return 'Choose a highlighted map hex.'
    }
    if (distance(point, battery.position) <= .001) return 'Choose a different hex.'
    if (!areas.some(area => distance(point, area.center) <= area.radius + 1e-7)) {
      return 'Choose a hex within 2 map units or at another operational forward airfield.'
    }
    return placement(point).reason
  }
}

export function legalAaaDestinations(context: SidePlanningContext, assetId: string): Point[] {
  const battery = context.assets.find(asset => asset.id === assetId)
  if (!battery || !canMoveAaa(battery, context.phase, context.round)) return []
  const validate = aaaDestinationValidator(context, assetId)
  const destinations = new Map<string, Point>()
  for (const area of aaaMoveAreas(context, battery)) {
    const [x, z] = snapToHex(area.center)
    const steps = Math.ceil(area.radius / HEX_ROW) + 1
    for (let q = -steps; q <= steps; q++) {
      for (let r = -steps; r <= steps; r++) {
        const [dx, dz] = axialToPoint(q, r)
        const point = snapToHex([x + dx, z + dz])
        const key = point.join(',')
        if (!destinations.has(key) && !validate(point)) destinations.set(key, point)
      }
    }
  }
  return [...destinations.values()]
}

export function moveAaa(assets: Asset[], move: AaaMove | undefined) {
  if (!AAA_RELOCATION_ENABLED || !move) return assets
  return assets.map(asset => asset.kind === 'aaa' && asset.id === move.assetId ? { ...asset, position: [...move.position] as Point } : asset)
}

export function validateAaaMove(state: MatchState, move: AaaMove) {
  return aaaDestinationValidator(sidePlanningContext(state, 'player'), move.assetId)(move.position)
}
