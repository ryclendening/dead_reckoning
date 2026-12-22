import { ChevronLeft, ChevronRight, GraduationCap, LocateFixed, Minus } from 'lucide-react'
import { useImperativeHandle, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { MapAnchor } from './MapAnchor'
import { confirmedStrikeTarget, CAMPAIGN_ROUND_LIMIT } from '../game/campaign'
import { FIGHTER_CAP_DEFENSE_DELTA, FIGHTER_PATROL_ATTACK_DELTA, FIGHTER_PATROL_EXPOSURE_DELTA } from '../game/combat'
import { initialPlacementValidator } from '../game/campaignPlacement'
import { axialToPoint, snapToHex } from '../game/hex'
import { SETUP_REQUIRED_ASSET_IDS } from '../game/campaignSetup'
import { LOGISTICS_COSTS, LOGISTICS_EFFECTS, formatCash } from '../game/economyRules'
import { effectiveDefenseProfile } from '../game/equipmentRules'
import { DEFENSIVE_CAP_PURSUIT_BUFFER } from '../game/missionResponsibility'
import { RECON_GROUND_OBSERVATION_RANGE } from '../game/siteObservation'
import { BOMBER_BASE_DAMAGE, BOMBER_DAMAGE, FIGHTER_STRIKE_DAMAGE, MAX_BOMBING_TARGETS } from '../game/strikeRules'
import { type TrainingOrder, forwardSiteHint, targetsBase, TRAINING_SEARCH, TUTORIAL_DEFENSE_ROUND, TUTORIAL_ROUNDS, trainingBombTarget, trainingDefenseStation, tutorialDebrief, visitsSearchArea } from '../game/tutorial'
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
  pages: string[]
  focus?: { label: string; point: Point }
  anchor?: Point
  control?: string
  finalControl?: string
  finalPoint?: Point
}

// Use the same hex grid and legality checks as a real placement.
function placementHint(match: MatchState, id: string, near: Point) {
  const validate = initialPlacementValidator(match, id)
  const center = snapToHex(near)
  const extent = Math.ceil(match.world.friendlyTerritory.radius * 2)
  let best: Point | undefined
  let distance = Infinity
  for (let q = -extent; q <= extent; q++) for (let r = -extent; r <= extent; r++) {
    const [dx, dy] = axialToPoint(q, r)
    const point: Point = [center[0] + dx, center[1] + dy]
    const d = Math.hypot(point[0] - near[0], point[1] - near[1])
    if (d < distance && !validate(point).length) { best = point; distance = d }
  }
  return best
}

function deployment({ match, placementId }: GuideState): Lesson {
  const placed = match.playerAssets.filter(site => match.setup?.placedAssetIds.includes(site.id))
  const runway = placed.find(site => site.kind === 'base')?.position
  const radar = placed.find(site => site.kind === 'radar')?.position
  if (placed.length === SETUP_REQUIRED_ASSET_IDS.length) {
    const gap = placed.find(site => effectiveDefenseProfile(site, placed)?.radarLinks.length === 0)
    return gap ? {
      title: 'Close the gap', finalControl: '.deployment-strip .phase-primary', anchor: gap.position,
      pages: [`Your ${gap.kind.toUpperCase()} is outside radar coverage. Move it inside the dashed circle to extend its range.`,
        'Tap a placed site to move it, or choose Plan round 1 to keep this layout.'],
    } : {
      title: 'Both defenses linked', finalControl: '.deployment-strip .phase-primary', anchor: radar,
      pages: ['The lines connect your radar to the weapons it supports.', 'Choose Plan round 1 to lock the layout and give flight orders.'],
    }
  }
  const kind = match.playerAssets.find(asset => asset.id === placementId)?.kind
  const finalPoint = placementHint(match, placementId, (kind === 'sam' ? radar : runway) ?? match.world.friendlyTerritory.center)
  switch (kind) {
    case 'radar': return {
      title: 'Spot incoming aircraft', finalPoint, anchor: runway,
      pages: ['Radar detects aircraft and supports weapons inside its dashed circle.', 'Place radar on a marked hex near your runway.'],
    }
    case 'sam': return {
      title: 'Cover the approach', finalPoint, anchor: radar,
      pages: ['A linked surface-to-air missile launcher (SAM) can fire across the entire radar circle.',
        'It reloads three missiles each round. Place the SAM inside the dashed circle.'],
    }
    case 'aaa': return {
      title: 'Guard the runway', finalPoint, anchor: runway,
      pages: ['Anti-aircraft guns (AAA) defend at close range. Radar extends their range by 50%.',
        'From round two you can move one operational AAA for free each Plan.', 'Place the guns near the runway, inside radar coverage.'],
    }
    default: return {
      title: 'Establish your base', finalPoint, anchor: match.world.friendlyTerritory.center,
      pages: [`Destroy the enemy airfield within ${CAMPAIGN_ROUND_LIMIT} rounds while protecting yours.`,
        'You’ll practice scouting, striking, air defense and bombing. Start by setting up your home base.',
        'Tap a highlighted hex near the center of your territory to place the runway.'],
    }
  }
}

function planning(state: GuideState): Lesson {
  const { match, editing, returning, ready, order, rosterOpen } = state
  const base = confirmedStrikeTarget(match)
  const home = match.playerAssets.find(site => site.kind === 'base')!
  const fob = match.playerAssets.find(site => site.kind === 'fob')
  const locateHome = { label: 'Center on home', point: home.position }
  const pickFlight = rosterOpen ? '.planning-roster .formation-chip:enabled' : '.airfield-aircraft-count[data-home="true"]'
  const done = '.planning-done'
  const commit = '.planning-strip .shelf-primary'
  if (returning) return {
    title: 'Plan the landing', finalControl: done,
    pages: ['Tap open ground to add a detour home. Tap a friendly runway to land there after the mission.',
      'Outbound lets you edit the approach again. Done confirms both legs.'],
    focus: fob ? { label: 'Center on FOB', point: fob.position } : locateHome,
  }
  if (match.round === TUTORIAL_DEFENSE_ROUND) {
    const protect = ready ? match.selectedId === 'falcon' : order === 'protect'
    const focusPass = { label: 'Center on the pass', point: trainingDefenseStation(match) }
    if (!ready && !editing) return {
      title: 'Defend Ridge Airfield', control: pickFlight,
      pages: rosterOpen ? [protect ? 'Select FALCON 2 to hold the pass.' : 'Select VIPER 1 to patrol the same pass.']
        : ['An enemy fighter is approaching through the mountains.', 'Tap the aircraft count over Ridge Airfield to open your flight list.'],
      focus: rosterOpen ? undefined : locateHome,
    }
    if (editing && editing.routeIngress.length < 2) return {
      title: protect ? 'Set the Protect center' : 'Plot a Forward Patrol',
      pages: [protect ? 'Tap inside the gold marker at the pass. This point will be the center of FALCON’s patrol.'
        : 'Tap the gold marker to send VIPER through the pass on Forward Patrol.'],
      focus: focusPass,
    }
    if (protect && editing && editing.protectRadius === undefined) return {
      title: 'Draw the Protect ring', focus: focusPass,
      pages: ['The ring marks the area FALCON will defend.', 'Drag out from the waypoint and release. With a mouse, click the waypoint and then the ring edge.'],
    }
    const action = ready ? 'Choose Commit round to launch both fighters.' : 'Choose Done to confirm the order.'
    return {
      title: protect ? 'Protect the pass' : 'Hunt for contacts', finalControl: ready ? commit : done, anchor: focusPass.point,
      pages: protect ? [
        `Inside the ring, enemy fighter shots lose ${-FIGHTER_CAP_DEFENSE_DELTA * 100} percentage points of hit chance.`,
        `FALCON stops chasing ${DEFENSIVE_CAP_PURSUIT_BUFFER} map units beyond the ring. A dogfight already underway continues.`, action,
      ] : [
        'VIPER can chase a visible aircraft beyond the corridor if fuel allows. Radar-only tracks must stay inside.',
        `Patrolling raises VIPER’s hit chance by ${FIGHTER_PATROL_ATTACK_DELTA * 100} percentage points. Enemy fighters gain ${FIGHTER_PATROL_EXPOSURE_DELTA * 100} points against VIPER.`, action,
      ],
    }
  }
  if (match.round === TUTORIAL_ROUNDS) {
    if (ready) return { title: 'Commit round', control: commit, pages: ['Launch BISON. It will release in the order you selected and return to its runway.'] }
    if (!editing) return {
      title: 'Plan a bombing run', control: pickFlight,
      pages: rosterOpen ? ['Select BISON 1. Bombers fly slower and have less range than fighters.']
        : ['Tap the aircraft count over your home runway to find BISON 1.'],
      focus: rosterOpen ? undefined : locateHome,
    }
    const target = match.enemyAssets.find(site => site.id === trainingBombTarget(editing))
    if (target) return {
      title: target.kind === 'radar' ? 'Add a bomb target' : 'Add the second target',
      pages: target.kind === 'radar'
        ? [`BISON visits up to ${MAX_BOMBING_TARGETS} confirmed sites in the order you select them.`, 'Tap the radar to add the first release point.']
        : ['Tap open ground to add a waypoint before a target. Tap an assigned site again to remove it.', 'Tap the enemy runway to add the next release point.'],
      focus: { label: 'Center on target', point: target.position },
    }
    return {
      title: 'Check the bomb run', finalControl: done, anchor: editing.routeIngress.at(-1),
      pages: ['BISON drops one bomb at each numbered point within two map units of its target.',
        'Choose Return to plot a detour home, or Done to confirm.'],
    }
  }
  if (!editing) {
    if (ready) return {
      title: 'Commit round', control: commit,
      pages: base ? ['Launch VIPER. It must reach the release point without being engaged to fire its missile.']
        : ['Launch RAVEN and VIPER together. The third flight stays grounded. Orders lock at launch.'],
    }
    const name = base || order === 'escort' ? 'VIPER 1' : 'RAVEN 3'
    if (!rosterOpen) return {
      title: 'Open the aircraft list', control: pickFlight, focus: locateHome,
      pages: [`Tap the count above the runway to see its flights. You’ll need ${name}.`],
    }
    return {
      title: `Select ${name}`, control: pickFlight,
      pages: [base ? 'Choose your strike fighter in the side list. It can fire from six map units away.'
        : order === 'escort' ? 'RAVEN’s check mark means its order is saved. Switch to VIPER in the list without moving the map.'
        : 'Choose the scout in the side list. It must spot the runway and land before fighters can target it next round.'],
    }
  }
  if (!base && editing.role === 'recon') {
    if (visitsSearchArea(editing)) return {
      title: 'Bring the report home', control: '.planning-posture', finalControl: done, anchor: TRAINING_SEARCH.position,
      pages: ['Passive turns RAVEN back on seeing a fighter or drawing SAM or AAA fire. Aggressive keeps searching.',
        'Fuel left already reserves the trip home. Use Return to add waypoints, or Done to confirm.'],
    }
    return {
      title: 'Plot a recon route',
      pages: [`RAVEN spots sites within ${RECON_GROUND_OBSERVATION_RANGE} map units. Landing preserves sightings and terrain maps.`,
        'Tap inside the gold ring to set the waypoint. Use Center to find it again.'],
      focus: { label: 'Center on search area', point: TRAINING_SEARCH.position },
    }
  }
  if (base) {
    if (!targetsBase(editing, base.id)) return {
      title: 'Select the enemy airfield',
      pages: ['Hitting radar first can weaken enemy defenses. This time, go straight for the runway.',
        'Tap the runway inside the gold ring to set Ground Strike.'],
      focus: { label: 'Center on target', point: base.position },
    }
    return {
      title: 'Check the release point', finalControl: done,
      focus: { label: 'Center on release point', point: editing.routeIngress.at(-1)! },
      pages: ['Drag S inside the circle to change where VIPER fires.',
        fob ? 'To land forward, choose Return and tap the new runway. Choose Done to confirm the strike.' : 'Choose Done to confirm the strike.'],
    }
  }
  if (editing.protectedTargetId) return {
    title: 'Confirm the escort', control: '.planning-escort', finalControl: done,
    pages: ['VIPER follows RAVEN and can intercept threats while both are on mission.',
      'Keep another fighter near home in a campaign. Tap Done to save the escort.'],
  }
  return {
    title: 'Escort the scout', control: '.planning-escort',
    pages: ['An escort protects a flight with a confirmed route. Open Escort and choose RAVEN 3.'],
  }
}


export function tutorialLesson(state: GuideState): Lesson {
  const { match, building, preview } = state
  switch (match.phase) {
    case 'deploy': return deployment(state)
    case 'plan': return planning(state)
    case 'execute': return match.round === 1 ? {
      title: 'Watch for the airfield', control: '.execution-track', finalControl: '.execute-view-controls button:last-child',
      pages: ['Follow RAVEN. New sightings are temporary until the observer lands.', 'Free look lets you pan. Use 2× to speed up the flight.'],
    } : match.round === TUTORIAL_DEFENSE_ROUND ? {
      title: 'Watch the 2v1 dogfight', control: '.execution-identity',
      pages: ['After the opening missile, each formation fires on its own cooldown.',
        'Both fighters can fire at one opponent in the same volley. The extra flight adds shots at normal hit odds.'],
    } : match.round === TUTORIAL_ROUNDS ? {
      title: 'Watch the bomb releases', control: '.execution-identity',
      pages: ['BISON makes one pass through its targets. Fighters can interrupt the run.',
        'Bombers have weak defensive guns and no air-to-air missiles. An escort helps them reach the target.'],
    } : {
      title: 'Watch the attack', control: '.execution-identity',
      pages: ['A dogfight can delay a strike. Send an escort through contested airspace.', 'Check the impact in Debrief.'],
    }
    case 'adapt': {
      const suggested = building === 'fob' && !preview ? forwardSiteHint(match) : undefined
      if (building) return {
        focus: suggested ? { label: 'Center on suggested site', point: suggested } : undefined,
        control: preview ? '.campaign-placement-confirm .phase-primary' : undefined,
        title: building === 'fob' ? 'Extend your reach' : 'Add a ground site',
        pages: preview ? ['Confirm build spends the cash. Tap another marked hex to reposition first.']
          : building === 'fob' ? ['Surveyed land up to seven units beyond your territory can host a forward base.',
            'Tap a marked hex toward the target. Water and mountains block construction.']
            : ['Tap a marked hex in your territory. Keep guns and launchers within radar coverage.'],
      }
      const fob = match.playerAssets.find(site => site.kind === 'fob')
      if (fob) return {
        title: 'Forward base ready', finalControl: '.adapt-next', anchor: fob.position,
        pages: ['This runway holds two formations and opens nearby land for construction.',
          'Choose Plan round 2. Use Return during strike planning to land VIPER here.'],
      }
      return {
        title: 'Invest in the next round', control: '.resupply-controls button:enabled',
        pages: match.logistics >= LOGISTICS_COSTS.fobConstruction
          ? [`A Forward base costs ${formatCash(LOGISTICS_COSTS.fobConstruction)}. You pay when you confirm construction.`, 'Choose Buy, then Ground, Forward base and Place.']
          : ['Choose Plan round 2. Your fighters can reach the target from home.'],
      }
    }
    case 'debrief': {
      const result = tutorialDebrief(match)
      const finalControl = '.debrief-summary .phase-primary'
      if (result === 'finish') return {
        title: 'Tutorial complete', control: '.debrief-campaign', finalControl,
        pages: [`One bomb can destroy a ${BOMBER_DAMAGE}-HP support site. A full-strength bomber deals ${BOMBER_BASE_DAMAGE} per hit to the main base.`,
          'Base damage scales with formation strength. Choose Finish tutorial to return to the menu.'],
      }
      if (result === 'defense') return {
        title: 'Strike complete', control: '.debrief-campaign', finalControl,
        pages: [`VIPER dealt ${match.lastResult!.enemyBaseDamage} base damage. A full-strength fighter deals ${FIGHTER_STRIKE_DAMAGE}. Damage carries over between rounds.`,
          'Choose Practice air defense to stop an enemy fighter approaching Ridge Airfield.'],
      }
      if (result === 'bomber') return {
        title: 'Review the dogfight', control: '.debrief-site[data-kind="dogfight"]', finalControl,
        pages: ['Tap the dogfight report to locate the fight. A wingman can keep fighting if the lead is lost.',
          'Choose Practice bombing to plan a run with multiple targets.'],
      }
      if (result === 'resupply') return {
        title: 'Target confirmed', control: '.debrief-payout', finalControl,
        pages: [`Each new site earns ${formatCash(LOGISTICS_EFFECTS.intelRecovery)} on top of ${formatCash(LOGISTICS_EFFECTS.baseIncome)} round pay. Tap an intel report to locate the site.`,
          'RAVEN mapped land for construction. Choose Open Resupply.'],
      }
      return match.round === TUTORIAL_ROUNDS
        ? { finalControl, title: 'Retry the bomb run', pages: ['Choose Retry flight and plot a direct route through both targets.'] }
        : match.round === 2
          ? { finalControl, title: 'Retry the strike', pages: ['Choose Retry flight. Tap the confirmed runway and keep the approach short.'] }
          : { finalControl, title: 'Retry the search', pages: ['Choose Retry flight. Plot a direct route into the gold ring and leave fuel to land.'] }
    }
    default: return { title: 'Training ended', pages: ['Return to the menu to play a campaign.'] }
  }
}

type GuideProps = GuideState & {
  onFocus: (point: Point) => void
  projection?: RefObject<MapAnchor | null>
}

export function TutorialGuide({ onFocus, projection, ...state }: GuideProps) {
  const lesson = tutorialLesson(state)
  // A new objective starts at page one. Live simulation ticks and map gestures keep the current page.
  const key = [state.match.round, state.match.phase, lesson.title, state.order, state.rosterOpen, state.preview, state.ready].join('/')
  return <MapLesson key={key} lesson={lesson} projection={projection} onFocus={onFocus}/>
}

type CampaignProps = GuideProps & { available: boolean; invalid: boolean; muted: boolean; requestTip: RefObject<(() => void) | null>; onMute: () => void }

export function campaignLesson(state: GuideState & { available: boolean; invalid: boolean }): Lesson | undefined {
  const { match, editing, ready, returning, rosterOpen, available, invalid } = state
  switch (match.phase) {
    case 'deploy': {
      const lesson = deployment(state)
      if (!lesson.finalControl) return {
        title: lesson.title, anchor: lesson.finalPoint, pages: [lesson.finalPoint ? lesson.pages.at(-1)! : 'Select a site in the deployment list and tap a highlighted hex. Move another site if you need more room.'],
      }
      return lesson
    }
    case 'plan': {
      if (!editing) {
        if (ready || !available) return {
          title: ready ? 'Launch your flights' : 'Keep defenses active', control: '.planning-strip .shelf-primary',
          pages: [ready ? 'Commit round launches the flights you ordered. The others stay grounded.'
            : 'Commit round to let your ground defenses fight and collect round pay for Resupply.'],
        }
        return rosterOpen
          ? { title: 'Choose a flight', control: '.planning-roster .formation-chip:enabled',
              pages: ['Select a formation to plot its route. Recon can spot enemy sites from farther away than fighters.'] }
          : { title: 'Find your aircraft', control: '.airfield-aircraft-count',
              pages: ['Tap the aircraft count at a runway to open its flight list. You can also use Airfield to find a runway.'] }
      }
      if (editing.routeIngress.length < 2 && !editing.protectedTargetId) {
        if (editing.role === 'recon') return { title: 'Scout the fog',
          pages: ['Tap unexplored ground to plot a search route. Your scout must land to keep its reports.'] }
        if (editing.role === 'bomber') return { title: 'Plot a bombing run',
          pages: ['Tap up to three confirmed sites in flight order. Tap open ground to add waypoints between them.'] }
        return { title: 'Give fighter orders',
          pages: ['Tap open ground to patrol, or tap a confirmed enemy site to strike it.',
            'To defend an area, click the last patrol point and then the ring edge. On touchscreens, drag from the point.'] }
      }
      if (invalid) return { title: 'Check the route',
        pages: ['Shorten the route to leave fuel for landing. Use Return to check the path back to a friendly runway.'] }
      return { title: returning ? 'Finish the return leg' : 'Save this flight', control: '.planning-done',
        pages: [returning ? 'Tap to add waypoints on the way home, or choose Done to keep the current path.'
          : 'Choose Done to confirm this flight. You can then plan another flight or commit the round.'] }
    }
    case 'debrief': return { title: 'Review the round', control: '.debrief-summary .phase-primary',
      pages: ['Open Full Report and tap an event to see where it happened. Use the highlighted button to continue.'] }
    case 'adapt':
      if (state.building) return state.preview
        ? { title: 'Check the site', control: '.campaign-placement-confirm .phase-primary',
            pages: ['Tap another marked hex to move the preview. Confirm build spends the cash.'] }
        : { title: 'Choose a site', pages: ['Tap a marked hex to preview construction. Water and mountains block building.'] }
      return { title: 'Prepare for takeoff', control: '.adapt-next',
        pages: ['Tap the aircraft count to repair or upgrade a flight. Choose Buy for reinforcements, or save your cash for next round.'] }
  }
}

export function CampaignGuide({ projection, onFocus, onMute, muted, requestTip, ...state }: CampaignProps) {
  const [request, setRequest] = useState(0)
  const [pausedAt, setPausedAt] = useState<MatchState>()
  useImperativeHandle(requestTip, () => () => {
    setRequest(count => count + 1)
    setPausedAt(state.match)
  }, [state.match])
  useEffect(() => {
    const schedule = () => {
      window.clearTimeout(timer)
      setPausedAt(undefined)
      if (!muted && !document.hidden) timer = window.setTimeout(() => setPausedAt(state.match), 25000)
    }
    let timer: number | undefined
    schedule()
    document.addEventListener('visibilitychange', schedule)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', schedule)
    }
  }, [state.match, muted])
  if (pausedAt !== state.match) return null
  const lesson = campaignLesson(state)
  return lesson ? <MapLesson key={request} muted={muted} lesson={lesson} projection={projection} onFocus={onFocus} onMute={onMute}/> : null
}

function MapLesson({ lesson, projection, onFocus, onMute, muted }: Pick<GuideProps, 'projection' | 'onFocus'> & { lesson: Lesson; muted?: boolean; onMute?: () => void }) {
  const { title, pages, focus } = lesson
  const [page, setPage] = useState(0)
  const [collapsed, setCollapsed] = useState(false)
  const card = useRef<HTMLElement>(null)
  const line = useRef<SVGLineElement>(null)
  const final = page === pages.length - 1
  const control = final ? lesson.finalControl ?? lesson.control : lesson.control
  const anchor = (final && lesson.finalPoint) || focus?.point || lesson.anchor
  const showLocator = focus && (!control || control.includes('airfield-aircraft-count'))
  const centered = useRef(false)
  useEffect(() => {
    if (centered.current || !showLocator) return
    centered.current = true
    onFocus(focus.point)
  }, [focus, showLocator, onFocus])
  useLayoutEffect(() => {
    if (!projection || !card.current || !line.current) return
    projection.current = { point: anchor, control, card: card.current, line: line.current }
    return () => { projection.current = null }
  }, [projection, anchor, control, collapsed, page])
  return <div className="tutorial-overlay">
    <svg className="tutorial-leader" aria-hidden="true">
      <defs>
        <marker id="tutorial-point" markerWidth="10" markerHeight="10" refX="5" refY="5" markerUnits="userSpaceOnUse">
          <circle cx="5" cy="5" r="4" fill="#ffbd58" stroke="#10232e"/>
        </marker>
      </defs>
      <line ref={line} markerEnd="url(#tutorial-point)"/>
    </svg>
    <aside className={collapsed ? 'tutorial-mini' : 'tutorial-guide'} aria-label={onMute ? "Campaign tip" : "Tutorial"} ref={card}>
      {collapsed ? <button type="button" className="tutorial-reopen" onClick={() => setCollapsed(false)}>
        <GraduationCap/> Show tip
      </button> : <>
      <header><GraduationCap aria-hidden="true"/><strong>{title}</strong>
        <button type="button" aria-label="Minimize tip" onClick={() => setCollapsed(true)}><Minus/></button>
      </header>
      <p key={page} aria-live="polite" aria-atomic="true">{pages[page]}</p>
      <footer>
        {onMute && !muted && <button type="button" onClick={onMute}>Mute auto tips</button>}
        {page > 0 && <button type="button" aria-label="Previous tip" onClick={() => setPage(page - 1)}><ChevronLeft/></button>}
        {pages.length > 1 && <small>{page + 1} / {pages.length}</small>}
        {showLocator && <button type="button" className="tutorial-locate" aria-label={focus.label} title={focus.label}
          onClick={() => onFocus(focus.point)}><LocateFixed/>{page === pages.length - 1 && <span>Center</span>}</button>}
        {page < pages.length - 1 && <button type="button" className="tutorial-next" onClick={() => setPage(page + 1)}>Next <ChevronRight/></button>}
      </footer>
      </>}
    </aside>
  </div>
}
