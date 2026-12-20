import { GraduationCap, LocateFixed } from 'lucide-react'
import { confirmedStrikeTarget, CAMPAIGN_ROUND_LIMIT } from '../game/campaign'
import { SETUP_REQUIRED_ASSET_IDS } from '../game/campaignSetup'
import { LOGISTICS_COSTS, LOGISTICS_EFFECTS, formatCash } from '../game/economyRules'
import { effectiveDefenseProfile } from '../game/equipmentRules'
import { RECON_GROUND_OBSERVATION_RANGE } from '../game/siteObservation'
import { FIGHTER_STRIKE_DAMAGE } from '../game/strikeRules'
import { type TrainingOrder, forwardSiteHint, targetsBase, TRAINING_SEARCH, tutorialDebrief, visitsSearchArea } from '../game/tutorial'
import type { ConstructibleAssetKind, MatchState, Point, Squadron } from '../game/types'
import './TutorialGuide.css'

interface GuideState {
  match: MatchState
  placementId: string
  editing?: Squadron
  order?: TrainingOrder
  rosterOpen?: boolean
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

function planning({ match, editing, returning, ready, order, rosterOpen }: GuideState): Lesson {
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
      title: 'Commit round',
      text: base ? 'Launch VIPER. The strike damages the runway only if VIPER reaches the release point.'
        : 'Launch RAVEN and VIPER together. The third flight stays grounded. You cannot change orders after launch.',
    }
    const name = base || order === 'escort' ? 'VIPER 1' : 'RAVEN 3'
    if (!rosterOpen) return {
      title: 'Open the aircraft list',
      text: `Tap the aircraft count over your home runway to see its flights. You’ll need ${name}.`,
      focus: locateHome,
    }
    return {
      title: `Select ${name}`,
      text: base ? 'Use the side list to choose your strike fighter. A fighter can fire from six map units away.'
        : order === 'escort' ? 'RAVEN’s check mark means its order is saved. Switch to VIPER in the side list without moving the map.'
        : 'Choose the scout in the side list. It must spot the enemy runway and land before fighters can target it next round.',
    }
  }
  if (!base && editing.role === 'recon') {
    if (visitsSearchArea(editing)) return {
      title: 'Bring the report home',
      text: 'Tap Done to save the search. Fuel left already covers the trip home. Passive turns back when threatened. Aggressive keeps searching.',
    }
    return {
      title: 'Plot a recon route',
      text: editing.routeIngress.length > 1
        ? 'Choose Find zone, then tap inside the gold ring to replace the waypoint.'
        : `Choose Find zone, then tap inside the gold ring to add a waypoint. RAVEN spots sites within ${RECON_GROUND_OBSERVATION_RANGE} map units. In a campaign, search one unexplored area at a time.`,
      focus: { label: 'Find zone', point: TRAINING_SEARCH.position },
    }
  }
  if (base) {
    if (!targetsBase(editing, base.id)) return {
      title: 'Select the enemy airfield',
      text: 'Choose Find target, then tap the runway inside the gold ring. Striking radar first can weaken enemy defenses in a campaign.',
      focus: { label: 'Find target', point: base.position },
    }
    return {
      title: 'Check the release point',
      focus: { label: 'Find S', point: editing.routeIngress.at(-1)! },
      text: `Tap Done to accept the strike. Drag S inside the circle to change where VIPER fires.${fob ? ' To land forward, choose Return and tap the new runway before Done.' : ''}`,
    }
  }
  if (editing.protectedTargetId) return {
    title: 'Confirm the escort',
    text: 'Tap Done. VIPER will follow RAVEN until it needs to return for fuel. In a campaign, keep another fighter on patrol near home.',
  }
  return {
    title: 'Escort the scout',
    text: 'Open Escort below and choose RAVEN 3. An escort protects a flight that already has a confirmed route.',
  }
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
        text: 'The runway holds two formations. Tap it on Outbound for Transit or on Return to land after a mission. Choose Plan round 2. In a campaign, you can build defenses nearby.',
      }
      return {
        title: 'Invest in the next round',
        text: match.logistics >= LOGISTICS_COSTS.fobConstruction
          ? `Tap Buy. Choose Ground, then Forward base. Spend ${formatCash(LOGISTICS_COSTS.fobConstruction)} to give your flights a closer landing site.`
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
