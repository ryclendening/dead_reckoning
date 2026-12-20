import { GraduationCap, LocateFixed } from 'lucide-react'
import { confirmedStrikeTarget, CAMPAIGN_ROUND_LIMIT } from '../game/campaign'
import { FIGHTER_CAP_DEFENSE_DELTA, FIGHTER_PATROL_ATTACK_DELTA, FIGHTER_PATROL_EXPOSURE_DELTA } from '../game/combat'
import { SETUP_REQUIRED_ASSET_IDS } from '../game/campaignSetup'
import { LOGISTICS_COSTS, LOGISTICS_EFFECTS, formatCash } from '../game/economyRules'
import { effectiveDefenseProfile } from '../game/equipmentRules'
import { RECON_GROUND_OBSERVATION_RANGE } from '../game/siteObservation'
import { BOMBER_BASE_DAMAGE, BOMBER_DAMAGE, FIGHTER_STRIKE_DAMAGE, MAX_BOMBING_TARGETS } from '../game/strikeRules'
import { type TrainingOrder, forwardSiteHint, targetsBase, TRAINING_SEARCH, TUTORIAL_DEFENSE_ROUND, TUTORIAL_ROUNDS, trainingBombTarget, tutorialDebrief, visitsSearchArea } from '../game/tutorial'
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
      text: 'Place the surface-to-air missile launcher (SAM) inside the radar circle. It can fire across that whole circle and reloads three missiles each round.',
    }
    case 'aaa': return {
      title: 'Guard the runway',
      text: 'Put the anti-aircraft guns (AAA) near your airfield for close defense. When linked to radar, they gain 50% more range. From round two, you can move one operational AAA for free each Plan.',
    }
    default: return {
      title: 'Establish your base',
      text: `Tap a highlighted hex near the center to place your runway. You'll practice scouting, striking, air defense and bombing. In a campaign, destroy the enemy airfield within ${CAMPAIGN_ROUND_LIMIT} rounds while protecting yours.`,
    }
  }
}

function planning(state: GuideState): Lesson {
  const { match, editing, returning, ready, order, rosterOpen } = state
  const base = confirmedStrikeTarget(match)
  const home = match.playerAssets.find(site => site.kind === 'base')!
  const fob = match.playerAssets.find(site => site.kind === 'fob')
  const locateHome = { label: 'Center on home', point: home.position }
  if (returning) return {
    title: 'Plan the landing',
    text: 'Tap the map to add a detour home, or tap a friendly runway to land there and keep your mission. Outbound takes you back to the approach. Done confirms both legs.',
    focus: fob ? { label: 'Center on FOB', point: fob.position } : locateHome,
  }
  if (match.round === TUTORIAL_DEFENSE_ROUND) {
    const fighter = match.squadrons.find(flight => flight.id === match.selectedId)
    const protect = fighter?.mission === 'defensive-cap'
    return {
      title: protect ? 'Protect · Hold this area' : 'Forward Patrol · Hunt for contacts',
      text: protect
        ? `FALCON intercepts contacts inside the ring. Enemy fighter shots lose ${-FIGHTER_CAP_DEFENSE_DELTA * 100} percentage points of hit chance when FALCON fights inside it. Select VIPER in the aircraft list to compare Forward Patrol, then choose Commit round.`
        : `VIPER can chase visible aircraft beyond the corridor. Radar-only tracks must be inside it. VIPER's shots gain ${FIGHTER_PATROL_ATTACK_DELTA * 100} percentage points of hit chance, and incoming fighter shots gain ${FIGHTER_PATROL_EXPOSURE_DELTA * 100}. Choose Commit round.`,
    }
  }
  if (match.round === TUTORIAL_ROUNDS) {
    if (ready) return {
      title: 'Commit round',
      text: 'BISON will fly the route you plotted, release at each marked point in order, and return to its runway.',
    }
    if (!editing) return {
      title: 'Plan a bombing run',
      text: rosterOpen ? 'Select BISON 1. Bombers fly slower and have less range than fighters.'
        : 'Tap the aircraft count over your home runway to find BISON 1.',
      focus: rosterOpen ? undefined : locateHome,
    }
    const target = match.enemyAssets.find(site => site.id === trainingBombTarget(editing))
    if (target) return {
      title: target.kind === 'radar' ? 'Add a bomb target' : 'Add the second target',
      text: target.kind === 'radar'
        ? `Tap the radar to add a release point. You can assign up to ${MAX_BOMBING_TARGETS} confirmed sites, and BISON visits them in the order you tap.`
        : 'Tap the enemy runway to add its release point. Tap open map space before choosing a target to add a waypoint. Tap an assigned site again to remove it.',
      focus: { label: 'Center on target', point: target.position },
    }
    return {
      title: 'Check the bomb run',
      text: 'BISON drops one bomb at each numbered release point within two map units of its target. Use Return if you want to plot a detour back to base. Choose Done to confirm.',
    }
  }
  if (!editing) {
    if (ready) return {
      title: 'Commit round',
      text: base ? 'Launch VIPER. It must reach the release point without being engaged to launch its missile.'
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
      text: base ? 'Use the side list to choose your strike fighter. Its release point can be up to six map units from the target.'
        : order === 'escort' ? 'RAVEN’s check mark means its order is saved. Switch to VIPER in the side list without moving the map.'
        : 'Choose the scout in the side list. It must spot the enemy runway and land before fighters can target it next round.',
    }
  }
  if (!base && editing.role === 'recon') {
    if (visitsSearchArea(editing)) return {
      title: 'Bring the report home',
      text: 'Tap Done to confirm the search order. Fuel left shows what remains after reserving the return trip. Passive turns back if RAVEN sees a hostile fighter or comes under SAM or AAA fire. Aggressive keeps searching through those threats.',
    }
    return {
      title: 'Plot a recon route',
      text: editing.routeIngress.length > 1
        ? 'Use Center on search area to bring the gold ring into view, then tap inside it to replace the waypoint.'
        : `Use Center on search area to bring the gold ring into view, then tap inside it to add a waypoint. RAVEN spots sites within ${RECON_GROUND_OBSERVATION_RANGE} map units. In a campaign, plot through unexplored areas and recover to preserve sightings and terrain mapping.`,
      focus: { label: 'Center on search area', point: TRAINING_SEARCH.position },
    }
  }
  if (base) {
    if (!targetsBase(editing, base.id)) return {
      title: 'Select the enemy airfield',
      text: 'Use Center on target to bring the runway into view, then tap it to select it for Ground Strike. Striking radar first can weaken enemy defenses in a campaign.',
      focus: { label: 'Center on target', point: base.position },
    }
    return {
      title: 'Check the release point',
      focus: { label: 'Center on release point', point: editing.routeIngress.at(-1)! },
      text: `Tap Done to accept the strike. Drag S inside the circle to change where VIPER fires.${fob ? ' To land forward, choose Return and tap the new runway before Done.' : ''}`,
    }
  }
  if (editing.protectedTargetId) return {
    title: 'Confirm the escort',
    text: 'Tap Done. VIPER follows RAVEN and can intercept nearby threats while both flights are on mission. In a campaign, keep another fighter on patrol near home.',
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
    } : match.round === TUTORIAL_DEFENSE_ROUND ? {
      title: 'Watch the 2v1 dogfight',
      text: 'VIPER and FALCON join one fight. After the opening missile, each formation fires on its own cooldown. Both fighters can fire at the same opponent in one volley. The extra formation adds shots. Each shot still uses the usual hit rules.',
    } : match.round === TUTORIAL_ROUNDS ? {
      title: 'Watch the bomb releases',
      text: 'BISON makes one pass through its targets. Enemy fighters can interrupt a bomb run. Bombers have weak defensive guns and no air-to-air missiles.',
    } : {
      title: 'Watch the attack',
      text: 'A dogfight can delay a strike. In a campaign, send an escort through contested airspace or attack a radar first to cut missile coverage. Check the impact in Debrief.',
    }
    case 'adapt': {
      const suggested = building === 'fob' && !preview ? forwardSiteHint(match) : undefined
      if (building) return {
        focus: suggested ? { label: 'Center on suggested site', point: suggested } : undefined,
        title: building === 'fob' ? 'Extend your reach' : 'Add a ground site',
        text: preview ? 'Tap another marked hex to reposition. Confirm build spends the cash and makes the site permanent.'
          : building === 'fob' ? 'Tap a marked hex toward the target. A forward base can use surveyed land up to seven units beyond your territory. Water and mountains block construction.'
            : 'Tap a marked hex inside your territory. A forward base expands where you can build. Keep new guns and launchers within radar coverage.',
      }
      if (match.playerAssets.some(site => site.kind === 'fob')) return {
        title: 'Your forward base is ready',
        text: 'The runway holds two formations and opens nearby land for friendly construction. Choose Plan round 2. Use Return when planning the strike if you want VIPER to land here.',
      }
      return {
        title: 'Invest in the next round',
        text: match.logistics >= LOGISTICS_COSTS.fobConstruction
          ? `Choose Buy, Ground, Forward base, then Place. The new runway costs ${formatCash(LOGISTICS_COSTS.fobConstruction)} when you confirm the build.`
          : 'You’ve spent your construction budget. Choose Plan round 2. Your fighters can reach the target from home.',
      }
    }
    case 'debrief': {
      const result = tutorialDebrief(match)
      if (result === 'finish') return {
        title: 'Tutorial complete',
        text: `One bomb can destroy a ${BOMBER_DAMAGE}-HP support site. A full-strength bomber deals ${BOMBER_BASE_DAMAGE} per hit to the main base. Base damage scales with formation strength. Choose Finish tutorial to return to the menu.`,
      }
      if (result === 'defense') return {
        title: 'Strike complete',
        text: `VIPER dealt ${match.lastResult!.enemyBaseDamage} base damage. A full-strength fighter deals ${FIGHTER_STRIKE_DAMAGE}, and damage carries over between campaign rounds. Choose Practice air defense to fly two fighters against one.`,
      }
      if (result === 'bomber') return {
        title: 'Review the dogfight',
        text: 'Tap the dogfight report to locate the fight. A wingman adds a second source of gunfire and can keep fighting if the lead is lost. Choose Practice bombing to plan a run with multiple targets.',
      }
      if (result === 'resupply') return {
        title: 'Target confirmed',
        text: `Tap an intel report to locate the site. Each new site earns ${formatCash(LOGISTICS_EFFECTS.intelRecovery)} on top of ${formatCash(LOGISTICS_EFFECTS.baseIncome)} round pay. RAVEN mapped land for construction. Choose Open Resupply.`,
      }
      return match.round === TUTORIAL_ROUNDS
        ? { title: 'Retry the bomb run', text: 'Check the order and flight path in Debrief. Choose Retry flight and plot a direct route through both targets.' }
        : match.round === 2
          ? { title: 'Retry the strike', text: 'Choose Retry flight. Tap the confirmed runway and keep the approach to the release point short enough to reach it.' }
          : { title: 'Retry the search', text: 'Choose Retry flight. Plot a direct route into the gold ring and leave enough fuel for RAVEN to land with its report.' }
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
