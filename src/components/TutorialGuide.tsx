import { GraduationCap, LocateFixed } from 'lucide-react'
import { confirmedStrikeTarget, CAMPAIGN_ROUND_LIMIT } from '../game/campaign'
import { SETUP_REQUIRED_ASSET_IDS } from '../game/campaignSetup'
import { LOGISTICS_COSTS, LOGISTICS_EFFECTS, formatCash } from '../game/economyRules'
import { effectiveDefenseProfile } from '../game/equipmentRules'
import { RECON_GROUND_OBSERVATION_RANGE } from '../game/siteObservation'
import { FIGHTER_STRIKE_DAMAGE } from '../game/strikeRules'
import { forwardSiteHint, targetsBase, TRAINING_SEARCH, tutorialDebrief, visitsSearchArea } from '../game/tutorial'
import type { ConstructibleAssetKind, MatchState, Point, Squadron } from '../game/types'
import './TutorialGuide.css'

interface GuideState {
  match: MatchState
  placementId: string
  editing?: Squadron
  returning: boolean
  ready: boolean
  building?: ConstructibleAssetKind
  preview: boolean
}

interface Lesson {
  title: string
  text: string
  focus?: { label: string; point: Point }
}

function deployment({ match, placementId }: GuideState): Lesson {
  const placed = match.playerAssets.filter(site => match.setup?.placedAssetIds.includes(site.id))
  if (placed.length === SETUP_REQUIRED_ASSET_IDS.length) {
    const gap = placed.find(site => effectiveDefenseProfile(site, placed)?.radarLinks.length === 0)
    return gap ? {
      title: 'Close the gap',
      text: `Your ${gap.kind.toUpperCase()} is outside radar coverage. Select it and move it inside the dashed circle for extra range, or choose Plan round 1 to keep this layout.`,
    } : {
      title: 'Both defenses linked',
      text: 'The lines show which weapons radar supports. You can still reposition any site. Choose Plan round 1 to lock your layout and give flight orders.',
    }
  }
  const site = match.playerAssets.find(asset => asset.id === placementId)
  switch (site?.kind) {
    case 'radar': return {
      title: 'Spot incoming aircraft',
      text: 'Place radar on a highlighted hex near the runway. Its dashed circle shows where it can detect aircraft and support your weapons.',
    }
    case 'sam': return {
      title: 'Cover the approach',
      text: 'Place the surface-to-air missile launcher (SAM) inside the radar circle. It can fire across that whole circle, but starts with only three missiles each round.',
    }
    case 'aaa': return {
      title: 'Guard the runway',
      text: 'Put the anti-aircraft guns (AAA) near your airfield for close defense. Inside the radar circle they gain 50% more range. From round two, you can move one AAA for free during Plan.',
    }
    default: return {
      title: 'Establish your base',
      text: `Find and destroy the enemy airfield in ${CAMPAIGN_ROUND_LIMIT} rounds while protecting yours. These two practice rounds have no enemy fire. Tap a highlighted hex near the center to place your runway.`,
    }
  }
}

function planning({ match, editing, returning, ready }: GuideState): Lesson {
  const base = confirmedStrikeTarget(match)
  const home = match.playerAssets.find(site => site.kind === 'base')!
  const fob = match.playerAssets.find(site => site.kind === 'fob')
  const locateHome = { label: 'Find home', point: home.position }
  if (returning) return {
    title: 'Plan the landing',
    text: 'Tap the map to add a detour home, or tap a friendly runway to land there and keep your mission. Outbound takes you back to the approach. Done confirms both legs.',
    focus: fob ? { label: 'Find FOB', point: fob.position } : locateHome,
  }
  if (!editing) {
    if (ready) return {
      title: 'Check your orders',
      text: base
        ? 'Commit round locks your orders. In a campaign, weigh a second strike against keeping a fighter near home. Flights without orders stay grounded.'
        : 'Use a fighter to keep enemy scouts away from home or escort RAVEN. You can also choose Commit round now. Only confirmed flights launch. Orders then lock.',
      focus: locateHome,
    }
    return base ? {
      title: 'Plan a ground strike',
      text: 'Tap the aircraft count above your runway and choose VIPER 1. A fighter can target a confirmed base from six map units away. Stay outside enemy fire when possible.',
      focus: locateHome,
    } : {
      title: 'Send out a scout',
      text: 'Tap the aircraft count above your runway and choose RAVEN 3. Both sides need a flight to bring back coordinates before they can attack a site in a later round.',
      focus: locateHome,
    }
  }
  if (editing.mission === 'transit') return {
    title: 'Transfer a formation',
    text: ready ? 'Transit ends at the runway you tapped. The formation will be based there after landing. Choose Done to confirm.'
      : 'Tapping a friendly runway on the way out sets Transit. Choose Reset to clear it. For a mission that lands elsewhere, plot the mission first and select the runway on Return.',
  }
  if (!base && editing.role === 'recon') {
    if (visitsSearchArea(editing)) return {
      title: 'Bring the report home',
      text: 'Fuel left accounts for the return trip. Passive turns back on spotting a fighter or a SAM or AAA launch. Aggressive keeps searching. Edit the way back with Return or choose Done.',
    }
    return {
      title: 'Plot a recon route',
      text: editing.routeIngress.length > 1
        ? 'Your route needs a waypoint in the gold ring. Tap a numbered point, choose Find zone, then tap inside the ring to move it. Reset clears the order.'
        : `Choose Find zone, then tap inside the gold ring to add a waypoint. RAVEN spots sites within ${RECON_GROUND_OBSERVATION_RANGE} map units. In a campaign, search one unexplored area at a time.`,
      focus: { label: 'Find zone', point: TRAINING_SEARCH.position },
    }
  }
  if (base && editing.role !== 'recon' && (!ready || targetsBase(editing, base.id) || editing.role === 'bomber')) {
    if (!targetsBase(editing, base.id)) return {
      title: 'Select the enemy airfield',
      text: 'Use Find target and tap the confirmed enemy runway. You can plot approach points first to avoid defenses. If fuel runs short, reset and try a direct approach.',
      focus: { label: 'Find target', point: base.position },
    }
    return {
      title: 'Check the release point',
      focus: editing.role === 'fighter' ? { label: 'Find S', point: editing.routeIngress.at(-1)! } : undefined,
      text: editing.role === 'bomber'
        ? 'Each bomb drops within two units of its target. Tap up to three different confirmed sites in flight order. Choose Done to confirm.'
        : `Drag S inside the circle to adjust where the fighter fires. It must reach S to launch.${fob ? ' To land forward, choose Return and tap the new runway.' : ''} Choose Done to confirm.`,
    }
  }
  if (editing.role === 'fighter') {
    if (editing.protectedTargetId || editing.protectRadius !== undefined) return {
      title: 'Confirm protection',
      text: 'Protect keeps the fighter near its assigned area or flight. An escort can run out of patrol fuel before the flight turns back. Choose Done to confirm.',
    }
    return {
      title: 'Give the fighter a job',
      text: editing.routeIngress.length > 1
        ? 'Forward Patrol chases visible contacts. For Protect, click the last waypoint and then the ring edge, or drag from the point on touch. Choose Done.'
        : base ? 'Tap near home to guard against enemy scouts, choose Escort to cover the strike flight, or tap the enemy base for a second strike.'
        : ready ? 'Tap open ground near home for a patrol, or choose RAVEN 3 under Escort to cover the scout. Escorts need a confirmed flight first.'
          : 'Tap near home to patrol, then choose Done. Select RAVEN 3 from the aircraft count to plot the required search.',
      focus: locateHome,
    }
  }
  return { title: 'Choose a strike aircraft', text: 'Choose Done, then tap the aircraft count and select a fighter. Recon can scout and map terrain, but carries no strike weapons.', focus: locateHome }
}

function lesson(state: GuideState): Lesson {
  const { match, building, preview } = state
  switch (match.phase) {
    case 'deploy': return deployment(state)
    case 'plan': return planning(state)
    case 'execute': return match.round === 1 ? {
      title: 'Watch for the airfield',
      text: 'New sightings are temporary until the observer lands. Follow RAVEN to watch the search. Use Free look to pan or 2× to speed up the flight.',
    } : {
      title: 'Watch the attack',
      text: 'A dogfight can delay a strike. In a campaign, send an escort through contested airspace or attack a radar first to cut missile coverage. Check the impact in Debrief.',
    }
    case 'adapt': {
      const suggested = building === 'fob' && !preview ? forwardSiteHint(match) : undefined
      if (building) return {
        focus: suggested ? { label: 'Find site', point: suggested } : undefined,
        title: building === 'fob' ? 'Extend your reach' : 'Add a ground site',
        text: preview ? 'Tap another marked hex to reposition. Confirm build spends the cash and makes the site permanent.'
          : building === 'fob' ? 'Tap a marked hex toward the target. A forward base can use surveyed land up to seven units beyond your territory. Water and mountains block construction.'
            : 'Tap a marked hex inside your territory. A forward base expands where you can build. Keep new guns and launchers within radar coverage.',
      }
      if (match.playerAssets.some(site => site.kind === 'fob')) return {
        title: 'Your forward base is ready',
        text: 'The runway holds two formations. Tap it on Outbound for Transit or on Return to land after a mission. You can build defenses nearby now. Choose Plan round 2.',
      }
      return {
        title: 'Invest in the next round',
        text: match.logistics >= LOGISTICS_COSTS.fobConstruction
          ? `Try building a forward base (FOB) to shorten future flights. Open Buy, choose Ground, select Forward base and press Place · ${formatCash(LOGISTICS_COSTS.fobConstruction)}. Or save your cash and plan round 2.`
          : 'You’ve spent your construction budget. Choose Plan round 2. Your fighters can reach the target from home.',
      }
    }
    case 'debrief': {
      const result = tutorialDebrief(match)
      if (result === 'finish') return {
        title: 'Tutorial complete',
        text: `You dealt ${match.lastResult!.enemyBaseDamage} base damage. It carries over. Each full-strength fighter can deal ${FIGHTER_STRIKE_DAMAGE} per round. If both bases survive round ${CAMPAIGN_ROUND_LIMIT} or fall together, it’s a draw.`,
      }
      if (result === 'resupply') return {
        title: 'Target confirmed',
        text: `Tap an intel report to locate the site. Each new site earns ${formatCash(LOGISTICS_EFFECTS.intelRecovery)} on top of ${formatCash(LOGISTICS_EFFECTS.baseIncome)} round pay. RAVEN mapped land for construction. Choose Open Resupply.`,
      }
      return { title: 'Try a shorter route', text: 'The mission fell short. Retry with a direct route to the marked area and leave fuel for recovery.' }
    }
    default: return { title: 'Training ended', text: 'Return to the menu to play a campaign.' }
  }
}

export function TutorialGuide({ onFocus, ...state }: GuideState & { onFocus: (point: Point) => void }) {
  const { title, text, focus } = lesson(state)
  return <aside className="tutorial-guide" aria-label="Tutorial">
    <GraduationCap aria-hidden="true"/>
    <div aria-live="polite" aria-atomic="true"><strong>{title}</strong> {text}</div>
    {focus && <button type="button" onClick={() => onFocus(focus.point)}><LocateFixed aria-hidden="true"/>{focus.label}</button>}
  </aside>
}
