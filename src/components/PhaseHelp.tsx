import { useId, useRef } from 'react'
import { CircleHelp, GraduationCap } from 'lucide-react'
import type { Phase } from '../game/types'
import { DebriefLegend } from './DebriefSymbols'
import { RADAR_PLACEMENT_HELP } from './DefenseSiteDetails'
import { FIXED_ASSET_OBSERVATION_RANGE, RECON_GROUND_OBSERVATION_RANGE } from '../game/siteObservation'

type PlayPhase = 'deploy' | 'plan' | 'execute' | 'debrief' | 'adapt'

const defenseCoverageTip: [string, string] = ['Defense coverage', 'Defense shows the green perimeter of your combined SAM and AAA engagement areas. A blue border with a link symbol marks a radar-linked battery. Select a site to see its local weapon range or radar scan.']
const territoryBordersTip: [string, string] = ['Territory borders', 'Use Borders to show or hide the home and forward airfield territory outlines.']

const help: Record<PlayPhase, { title: string; tips: [string, string][]; online?: string }> = {
  deploy: {
    title: 'Deployment',
    tips: [
      ['Place your sites', 'Tap a highlighted hex to place the selected site. The next unplaced site is selected automatically. Drag to pan. You can move any site until you start planning.'],
      ['Radar coverage', RADAR_PLACEMENT_HELP],
      defenseCoverageTip,
      territoryBordersTip,
    ],
    online: 'Planning starts after both players lock their deployments.',
  },
  plan: {
    title: 'Planning',
    tips: [
      ['Choose a formation', 'Tap a runway or its aircraft count to open the side list. Choose a flight, plot its route, then select the next flight to confirm and switch. Done confirms the last route. Use Airfield to find a runway. Flights without orders stay grounded. Tap the runway itself to set a destination while editing.'],
      ['Fighter orders', 'Plot a patrol on the map. For Protect, click the last waypoint, then click the ring edge. On a touch screen, drag from the last waypoint and release at the edge. Use the P marker to resize an existing ring. Drag open map space to pan. Select a friendly airfield for Transit or use Escort for a flight with a confirmed order.'],
      ['Hunting and patrol time', 'The solid Protect ring marks the area to hold. Forward Patrol follows the arrows and can chase visible aircraft beyond the shaded band. Fighters repeat the patrol until they need the remaining fuel to land. Escorts also leave when the flight they’re protecting turns back.'],
      ['Inspect a site', 'Tap a site to see HP and status. A recovered Survey Pod flight reveals the site’s range ring, dated to the round it was surveyed.'],
      defenseCoverageTip,
      territoryBordersTip,
      ['Move AAA', 'From round two, select an operational AAA battery and choose Move AAA. Each side can make one free move per plan. Pick a hex within two map units or around another operational forward airfield. Tap a runway or use Airfields to center it. The move locks with flight orders. Enemy AAA reports show the last confirmed position.'],
      ['Earn cash', 'Objectives shows the one-time payouts for destroying enemy defenses and recovering evidence of an upgrade.'],
      ['Ground targets', 'Tap a confirmed enemy site to finish a fighter’s approach as Ground Strike. Drag S inside the marked release circle to adjust. Bombers take up to three targets in tap order. Tap a selected site again to remove it.'],
      ['Recon and recovery', 'Recon flies the route you plot. Aggressive continues through threats. Passive returns when it sees a fighter or a SAM or AAA battery fires at it.'],
      ['Spot ground sites', `Recon spots sites within ${RECON_GROUND_OBSERVATION_RANGE} map units and can pick up an operating radar beyond its coverage. Fighters and bombers spot sites within ${FIXED_ASSET_OBSERVATION_RANGE} units.`],
      ['Budget fuel', 'Fighters and recon can add five approach waypoints. Bombers have 12 outbound points including takeoff and releases. You can add five return waypoints. Outbound travel, the mission pattern, and the return all use fuel. Shorten a leg if a waypoint exceeds the budget.'],
      ['Choose where to land', 'Tap a friendly airfield on Return to change recovery while keeping the mission. Bombers return to their launch field on new orders.'],
    ],
    online: 'Lock orders to commit your plan. Execution starts when both players have locked.',
  },
  execute: {
    title: 'Execution',
    tips: [
      ['Follow the action', 'Select a flight to track it. Free look lets you pan the map. Use 1× or 2× to change playback speed.'],
      ['Aircraft detection range', 'The green sweep and its four range marks show the tracked flight’s visual detection radius. Ground radar can separately share radar contacts with fighters.'],
      ['Read contacts', 'Ground radar can show an unknown track before its aircraft type is identified. Newly spotted ground sites appear while an aircraft can observe them.'],
      defenseCoverageTip,
      territoryBordersTip,
      ['Read the opening position', 'A green aircraft outline marks an advantageous entry into the dogfight. A dashed red outline marks a disadvantaged entry. The outlines stay visible through the fight.'],
      ['Watch for recovery', 'Passive recon turns back when it sees an enemy fighter or comes under ground fire. Flights must land to bring their new intelligence home.'],
    ],
  },
  debrief: {
    title: 'Debrief',
    tips: [
      ['Review the round', 'Open Full Report and scroll the event feed to review the round in time order. Tap a report to locate it. At wide zoom, tap a numbered circle to zoom into nearby sites. Tap a stack at one site to fan out its reports. The totals include losses without a reported location.'],
      ['Read your payout', 'Round pay, recovered site intelligence, and confirmed enemy aircraft losses appear separately. A Supply Depot adds to round pay.'],
      territoryBordersTip,
    ],
  },
  adapt: {
    title: 'Resupply',
    tips: [
      ['Purchase and build', 'In Buy, select an offer for details. In Upgrades, choose an airfield, defense site, or formation. Each can install one of its two branches. This round shows your purchases. To build, pick a site in Ground, tap a marked hex, then select Confirm build.'],
      defenseCoverageTip,
      territoryBordersTip,
      ['Preview a defense site', 'The dashed green perimeter shows combined weapon coverage if you build at the previewed hex.'],
      ['Service aircraft', 'Tap an airfield’s aircraft count to see each flight’s strength. Tap a flight to view its upgrades. An amber dot marks a field with repairs available. Repair shows the cost and strength gain. Ground site damage persists. SAM missiles replenish each round.'],
      ['Prepare to launch', 'You can plan the next round even with no aircraft. A forward base holds up to two formations.'],
    ],
  },
}

const campaignEnd: (typeof help)[PlayPhase] = {
  title: 'Campaign results',
  tips: [['Review the outcome', 'The result explains what ended the campaign. Return to the menu to start a new match.']],
}

export function PhaseHelp({ phase, online, onTip }: { onTip?: () => void; phase: Phase; online: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const dialogId = useId()
  const titleId = `${dialogId}-title`
  const content = phase === 'victory' || phase === 'defeat' || phase === 'draw' ? campaignEnd : help[phase]

  return <>
    <button type="button" className="phase-help-toggle" aria-label={`Help for ${content.title}`} aria-haspopup="dialog" aria-controls={dialogId}
      onClick={() => dialog.current?.showModal()}><CircleHelp aria-hidden="true"/></button>
    <dialog id={dialogId} ref={dialog} className="phase-help-dialog" aria-labelledby={titleId}>
      <header>
        <h2 id={titleId}>{content.title} help</h2>
        <button type="button" aria-label="Close help" onClick={() => dialog.current?.close()}>Done</button>
      </header>
      {onTip && <button type="button" className="request-tip" onClick={() => {
        dialog.current?.close()
        onTip()
      }}><GraduationCap aria-hidden="true"/> Show me a tip</button>}
      <dl>
        {content.tips.map(([label, tip]) => <div key={label}><dt>{label}</dt><dd>{tip}</dd></div>)}
        {online && content.online ? <div><dt>Multiplayer</dt><dd>{content.online}</dd></div> : null}
      </dl>
      {phase==='debrief'?<DebriefLegend/>:null}
    </dialog>
  </>
}
