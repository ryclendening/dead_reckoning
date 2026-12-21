import { FormationChip } from './FormationChip'
import { useEffect, useRef, useState } from 'react'
import { ConfirmAction } from './ConfirmAction'
import { PhaseHelp } from './PhaseHelp'
import { ClipboardList, Menu, X, Plane, PlaneLanding, PlaneTakeoff, Fuel, AlertTriangle, Bomb as BombIcon, Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Crosshair, Eye, List, LocateFixed, RotateCcw, Trash2, Undo2 } from 'lucide-react'
import type { RouteBudget } from '../game/forwardBasing'
import { formationStatus, recoveryReasonLabel } from '../game/formationStatus'
import { contactTracksAt } from '../game/contactTracks'
import { airfieldLabel, formationBaseGroups } from '../game/formationBasing'
import { projectFriendlyUnitAt } from '../game/executionProjection'
import { templateFor } from '../game/routeTemplates'
import { groundAttackDamage, groundAttackStrength } from '../game/strikeRules'
import {DEBUG_SCENARIOS,DEBUG_SCENARIO_LABELS} from '../game/scenarios'
import { CAMPAIGN_ROUND_LIMIT } from '../game/campaign'
import { TUTORIAL_ROUNDS } from '../game/tutorial'
import type { Asset, CombatEvent, DebugScenario, Phase, Point, ReconPosture, RoundResult, Squadron } from '../game/types'

const ROLE_ICONS={fighter:Crosshair,recon:Eye,bomber:BombIcon}

export function ContactTracks({result,seconds,home,onFocus}:{result?:RoundResult;seconds:number;home:Point;onFocus:(point:Point)=>void}){
  const tracks=contactTracksAt(result,seconds,home)
  if(!tracks.length)return null
  const visual=tracks.filter(track=>track.visibility==='visual').length,radar=tracks.filter(track=>track.visibility==='radar').length
  return <details name="map-tools" className="contact-tracks" aria-label="Enemy contact tracks">
    <summary>Tracks {visual+radar}</summary>
    <div>{tracks.map(track=><button key={track.unitId} className={track.visibility} onClick={()=>onFocus(track.position)} aria-label={`Locate ${track.trackId}, ${track.identification}, ${track.visibility==='lost'?'last known position':track.visibility}`}>
      <b>{track.trackId} · {track.identification}</b>
      <span>{track.callsign?`${track.callsign} · `:''}{track.visibility==='lost'?`CONTACT LOST · LAST SEEN ${Math.max(0,seconds-track.lastSeen).toFixed(1)}s AGO`:`${track.visibility.toUpperCase()} · ${track.course}${track.aircraft===undefined?'':` · ${track.aircraft} AIRCRAFT`}`}</span>
    </button>)}</div>
  </details>
}

const phases: Partial<Record<Phase, string>> = {
  deploy: 'Deploy', plan: 'Plan', execute: 'Execute', debrief: 'Debrief', adapt: 'Resupply',
}

export function TopBar({ round, phase, debugScenario, onDebugScenario, onReboot, onMenu, onlineStatus, tutorial, onTip }: {
  round: number
  phase: Phase
  debugScenario: DebugScenario
  onDebugScenario: (scenario: DebugScenario) => void
  onReboot: () => void
  onMenu: () => void
  onTip?: () => void
  tutorial?: boolean
  onlineStatus?: string
}) {
  const menuLabel = tutorial ? 'Exit tutorial' : onlineStatus ? 'Exit match' : 'Menu'
  const steps = Object.entries(phases).filter(([id]) => round === 1 || id !== 'deploy')
  return <header className="topbar match-header">
    <div className="match-round">
      <i className="rank-stripes" aria-hidden="true"/>
      <button type="button" className="menu-button" aria-label={menuLabel}
        title={menuLabel} onClick={onMenu}>{tutorial ? <X aria-hidden="true"/> : <Menu aria-hidden="true"/>}</button>
      <span>Round {round}/{tutorial ? TUTORIAL_ROUNDS : CAMPAIGN_ROUND_LIMIT}</span>
    </div>
    <ol className="phase-track" aria-label="Round phases">
      {phases[phase] ? steps.map(([id, label], index) =>
        <li key={id} aria-current={phase === id ? 'step' : undefined}>
          {index > 0 && <ChevronRight aria-hidden="true"/>}<span>{label}</span>
        </li>
      ) : <li aria-current="step"><span>Results</span></li>}
    </ol>
    <div className="match-header-actions">
      {tutorial ? <span className="match-connection">Tutorial</span> : onlineStatus ? <span className="match-connection" role="status">{onlineStatus}</span> : <details className="dev-menu">
        <summary>Dev <ChevronDown/></summary>
        <div><select value={debugScenario} onChange={event => onDebugScenario(event.target.value as DebugScenario)} aria-label="Debug scenario">
          {DEBUG_SCENARIOS.map(scenario => <option key={scenario} value={scenario}>{DEBUG_SCENARIO_LABELS[scenario]}</option>)}
        </select><button className="reboot" onClick={onReboot}><RotateCcw/> Reboot</button></div>
      </details>}
      <PhaseHelp onTip={onTip} phase={phase} online={Boolean(onlineStatus)}/>
    </div>
  </header>
}

export type PlanningStep = 'idle' | 'route'

export function PlanningChitRail({squadrons,bases,activeBaseId,selectedId,reviewedIds,onSelect,onClose,requiredId}:{
  squadrons:Squadron[]; bases:Asset[]; activeBaseId:string; selectedId?:string; reviewedIds:Set<string>
  onSelect:(id:string)=>void; onClose:()=>void; requiredId?:string
}){
  const roster=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    if(requiredId)roster.current?.querySelector('button:enabled')?.scrollIntoView({block:'nearest'})
  },[requiredId])
  const group=formationBaseGroups(squadrons,bases).find(item=>item.base.id===activeBaseId)
  if(!group)return null
  const flights=squadrons.filter(item=>item.aircraft>0&&group.formationIds.includes(item.id))
  return <aside className="planning-roster" aria-label={`${airfieldLabel(group.base)} planning queue`}>
    <button type="button" aria-label="Close aircraft list" onClick={onClose}>{airfieldLabel(group.base)}<X/></button>
    <div ref={roster}>{flights.length ? flights.map(item=><FormationChip key={item.id} flight={item} showCount
      selected={item.id===selectedId} cue={reviewedIds.has(item.id)?'planned':undefined}
      disabled={item.status==='trapped'||(requiredId!==undefined&&requiredId!==item.id)}
      onSelect={()=>onSelect(item.id)}/>) : <small>No aircraft</small>}</div>
  </aside>
}

interface CommandShelfProps {
  squadrons: Squadron[]
  squadron: Squadron
  routeNotice?: string
  routeBudget?: RouteBudget
  editingReturn?: boolean
  onRouteLegChange?: (leg:'route'|'return')=>void
  onProtectFlight?: (id:string)=>void
  onReconPosture?: (posture:ReconPosture)=>void
  onClear: ()=>void
  onUndoWaypoint?: ()=>void
  onCommit: ()=>void
  onClose: ()=>void
  step: PlanningStep
  reviewedIds: Set<string>
  reviewedCount: number
  totalCount: number
  groundTargets?: Asset[]
  allowEmptyCommit?: boolean
  onlineLock?: boolean
  trainingOrder?: import('../game/tutorial').TrainingOrder
  doneDisabled?: boolean
  commitDisabled?: boolean
  cpuPlanning?: boolean
}

export function CommandShelf({
  squadrons,squadron,routeNotice,routeBudget,editingReturn=false,onRouteLegChange,
  onProtectFlight,onReconPosture,onClear,onUndoWaypoint,onCommit,onClose,step,reviewedIds,
  reviewedCount,totalCount,groundTargets=[],allowEmptyCommit=false,onlineLock=false,cpuPlanning=false,commitDisabled=false,trainingOrder,doneDisabled,
}:CommandShelfProps){
  const groundOnly = useRef<HTMLDialogElement>(null)
  const editing=step==='route'
  const isFighter=squadron.role==='fighter'
  const isBomber=squadron.role==='bomber'
  const hasRoute=squadron.route.length>=2
  const strikeTarget=groundTargets.find(asset=>asset.id===squadron.strikeTargetId)
  const strikePlanning=(isFighter&&squadron.mission==='base-strike')||(isBomber&&squadron.mission==='bomb')
  const strikeTargets=isFighter
    ? strikeTarget?[{asset:strikeTarget,label:'MISSILE'}]:[]
    : (squadron.bombingTargets??[]).flatMap((assignment,index)=>{
      const asset=groundTargets.find(target=>target.id===assignment.targetId)
      return asset?[{asset,label:`BOMB ${index+1}`}]:[]
    })
  const eligibleEscorts=squadrons.filter(item=>item.id!==squadron.id&&reviewedIds.has(item.id)&&item.aircraft>0)
  const routeStatus=trainingOrder==='escort'&&!squadron.protectedTargetId?'Select Escort':trainingOrder==='strike'&&!strikeTarget?'Tap enemy runway':editingReturn?'Return'
    :trainingOrder==='protect'&&squadron.protectRadius===undefined?hasRoute?'Draw Protect ring':'Tap the pass'
    :isBomber?`Bomb · ${squadron.bombingTargets?.length??0} / 3`
    :strikeTarget?`Strike · ${strikeTarget.name??strikeTarget.kind.toUpperCase()}`
    :squadron.protectRadius!==undefined?`Protect · ${squadron.protectRadius.toFixed(1)} units`
    :squadron.protectedTargetId?'Escort'
    :hasRoute?templateFor(squadron.mission).label
    :isFighter?'Tap to plot patrol':'Tap to plot recon'
  const confirmGroundOnly = !reviewedCount && totalCount > 0
  const commitButton=reviewedCount>0||allowEmptyCommit
    ?<button type="button" className="shelf-primary" disabled={cpuPlanning || commitDisabled} onClick={() => confirmGroundOnly ? groundOnly.current?.showModal() : onCommit()}>{cpuPlanning?'CPU orders…':onlineLock?'Lock orders':'Commit round'} <ChevronRight/></button>
    :null

  return <section className="phase-panel planning-strip" aria-label="Planning command shelf">
    <div className="planning-strip-status" aria-live="polite">
      {editing ? <>
        <span className="order-name"><Plane aria-hidden="true"/>{squadron.callsign} · {routeStatus}</span>
        {hasRoute && routeBudget && <b className="fuel-budget" data-low={routeBudget.remainingRange<5} title="Fuel remaining after reserving recovery">
          <Fuel aria-hidden="true"/>{routeBudget.remainingRange.toFixed(1)} fuel left
          <meter min="0" max={routeBudget.maxDistance} value={Math.max(0,routeBudget.remainingRange)} aria-label="Fuel remaining after recovery"/>
        </b>}
      </> : <>
        <span className="order-name"><ClipboardList aria-hidden="true"/>Flight orders</span>
        {totalCount > 0 && <b>{reviewedCount} / {totalCount} ready</b>}
        {!routeNotice && <span className="order-hint">{!totalCount ? 'No aircraft available' : reviewedCount === totalCount
          ? 'All flights have orders.' : reviewedCount ? 'Flights without orders stay grounded.' : 'Tap an airfield’s aircraft count'}</span>}
      </>}
      {routeNotice && <span className="order-warning" role="alert">{routeNotice}</span>}
    </div>
    {strikePlanning?<div className="strike-preview-panel" role="status" aria-label="Conditional strike estimate" aria-live="polite">
      <header><span>CONDITIONAL STRIKE ESTIMATE</span><small>{squadron.callsign} · {Math.round(groundAttackStrength(squadron))}% strength now</small></header>
      {strikeTargets.length?strikeTargets.map(({asset,label})=>{
        const damage=groundAttackDamage(squadron,asset.kind,groundAttackStrength(squadron))
        const expectedDamage=Math.min(Math.round(asset.health),damage)
        const remaining=Math.max(0,Math.round(asset.health)-damage)
        return <div className="strike-preview-target" key={`${squadron.id}-${asset.id}`}>
          <b>{asset.name??asset.kind.toUpperCase()} <small>{label}</small></b>
          <span>Known HP <strong>{Math.round(asset.health)}</strong></span>
          <span>Est. damage <strong>{expectedDamage} HP</strong></span>
          <span>Est. after impact <strong>{remaining} HP{remaining===0?' · DESTROYED':''}</strong></span>
        </div>
      }):<p>Select a confirmed enemy site to see estimated damage and remaining HP.</p>}
      <p>{isFighter
        ? 'Fighter damage scales with strength at release. Aircraft losses before release can lower the estimate.'
        : strikeTargets.some(({asset})=>asset.kind==='base')
          ? 'Base-bomb damage scales with strength at release. Aircraft losses can lower the estimate; non-base bomb damage is fixed per payload.'
          : strikeTargets.length
            ? 'Non-base bomb damage is fixed per payload. Formation losses can still interrupt or prevent a release.'
            : 'Base-bomb damage scales with strength; non-base bomb damage is fixed per payload.'}</p>
      <p className="strike-preview-caveat">Assumes a release on the confirmed target position. Combat can change strength before release or prevent a release.</p>
    </div>:null}
    <div key={step} className={`phase-panel-footer planning-strip-actions${onlineLock&&!editing?' online-commit-first':''}`}>
      {editing?<>
        <button type="button" className="plan-icon" aria-label="Undo last waypoint" title="Undo waypoint" disabled={!onUndoWaypoint} onClick={onUndoWaypoint}><Undo2/><span>Undo</span></button>
        <button type="button" className="plan-icon" aria-label={editingReturn?'Clear return':isBomber?'Clear route':'Reset order'} title={editingReturn?'Clear return':isBomber?'Clear route':'Reset order'} disabled={!hasRoute} onClick={onClear}><Trash2/><span>Reset</span></button>
        {onRouteLegChange?<button type="button" className="plan-icon" aria-pressed={editingReturn} aria-label={editingReturn?'Edit outbound route':'Edit return route'}
          title={editingReturn?'Outbound':'Return'} onClick={()=>onRouteLegChange(editingReturn?'route':'return')}>
          {editingReturn?<PlaneTakeoff/>:<PlaneLanding/>}
          <span>{editingReturn?'Outbound':'Return'}</span>
        </button>:null}
        {isFighter&&!editingReturn&&(!trainingOrder||trainingOrder==='escort')?<select className="planning-escort" aria-label="Escort flight" value={squadron.protectedTargetId??''} onChange={event=>onProtectFlight?.(event.target.value)}>
          <option value="" disabled>Escort</option>
          {eligibleEscorts.map(flight=><option key={flight.id} value={flight.id}>{flight.callsign}</option>)}
          {!eligibleEscorts.length?<option disabled>Confirm another flight first</option>:null}
        </select>:null}
        {squadron.role==='recon'&&!editingReturn?<div className="planning-posture" role="group" aria-label="Recon posture">
          <button type="button" aria-pressed={squadron.reconPosture!=='conservative'} onClick={()=>onReconPosture?.('aggressive')}>Aggressive</button>
          <button type="button" aria-pressed={squadron.reconPosture==='conservative'} onClick={()=>onReconPosture?.('conservative')}>Passive</button>
        </div>:null}
        <button type="button" className="phase-primary planning-done" disabled={doneDisabled} onClick={onClose}><Check/>Done</button>
      </>:commitButton}
    </div>
    {confirmGroundOnly && !editing && <ConfirmAction dialog={groundOnly} title="Keep all aircraft grounded?"
      description="No flights have orders. Your ground defenses will still operate, but no aircraft will launch this round."
      action={onlineLock ? 'Lock orders' : 'Commit round'} onConfirm={onCommit}/>}
  </section>
}

function modeLabel(mode:string|undefined){return mode==='grounded'?'STATIONED':mode==='dogfighting'?'ENGAGED':mode==='intercepting'?'INTERCEPTING':mode==='recovering'?'RETURNING':mode==='recovered'?'LANDED':mode==='stranded'?'NO RECOVERY':mode==='trapped'?'TRAPPED':mode==='destroyed'?'DESTROYED':mode==='attacking-recon'?'PURSUING':'ON ROUTE'}
function frameFor(squadron:Squadron,result:RoundResult|undefined,progress:number){
  const seconds=progress*(result?.duration??22)
  return projectFriendlyUnitAt(result,squadron.id,seconds)?.frame??{aircraft:squadron.aircraft,strength:squadron.strength??100,morale:squadron.morale??70,mode:squadron.status,traveledDistance:0}
}

export function ExecutionChitRail({squadrons,bases,result,progress,activeBaseId,selectedId,followId,threatenedIds=new Set(),onSelect}:{squadrons:Squadron[];bases:Asset[];result?:RoundResult;progress:number;activeBaseId:string;selectedId:string;followId?:string;threatenedIds?:Set<string>;onSelect:(id:string)=>void}){
  const group=formationBaseGroups(squadrons,bases).find(item=>item.base.id===activeBaseId)
  if(!group)return null
  const squadronById=new globalThis.Map(squadrons.map(item=>[item.id,item]))
  const sortieIds=new Set(result?result.unitTracks.filter(track=>track.frames[0]?.aircraft>0&&track.frames[0]?.mode!=='trapped'&&track.frames[0]?.mode!=='grounded').map(track=>track.unitId):squadrons.filter(item=>item.aircraft>0&&item.status!=='trapped'&&item.route.length>=2&&item.sortieOrdered!==false).map(item=>item.id))
  const formationIds=group.formationIds.filter(id=>sortieIds.has(id))
  return <aside className="planning-chits execution-chits" aria-label={`${airfieldLabel(group.base)} launched formations`}>
    <header><LocateFixed/><span>{airfieldLabel(group.base)}</span></header>
    <div>{formationIds.map(id=>{const item=squadronById.get(id);if(!item)return null;const frame=frameFor(item,result,progress);const RoleIcon=ROLE_ICONS[item.role];const destroyed=frame.aircraft<=0,threatened=threatenedIds.has(id);const healthTone=frame.strength<40?'critical':frame.strength<70?'damaged':'healthy';return <button key={id} className={`${id===selectedId&&followId===id?'active':''} ${destroyed?'destroyed':''} ${threatened?'threatened':''}`} onClick={()=>onSelect(id)} aria-label={`${item.callsign}, ${modeLabel(frame.mode)}, ${Math.round(frame.strength)} percent strength${threatened?', threat alert':''}`}><RoleIcon/><b>{item.callsign}</b>{threatened?<strong className="formation-threat">!</strong>:null}<small>{frame.aircraft}/{item.maxAircraft} · {modeLabel(frame.mode)}</small><i className={`formation-health ${healthTone}`}><span style={{width:`${Math.max(0,frame.strength)}%`}}/></i></button>})}</div>
    {!formationIds.length?<p className="execution-chits-empty">NO SORTIES</p>:null}
  </aside>
}

export function ObserveEventFeed({events,progress,duration=22,onFocus}:{events:CombatEvent[];progress:number;duration?:number;onFocus:(event:CombatEvent)=>void}){
  const [cursorId,setCursorId]=useState<string>()
  const [historyOpen,setHistoryOpen]=useState(false)
  const seconds=progress*duration
  const visible=events.filter(event=>event.time<=seconds)
  const cursorIndex=cursorId?visible.findIndex(event=>event.id===cursorId):-1
  const index=cursorIndex>=0?cursorIndex:visible.length-1
  const event=visible[index]
  const navigate=(offset:number)=>{const next=Math.max(0,Math.min(visible.length-1,index+offset));setCursorId(next===visible.length-1?undefined:visible[next]?.id)}
  if(!event)return null
  const EventIcon=event.tone==='danger'||event.tone==='warning'?AlertTriangle:CheckCircle2
  return <section className={`observe-feed ${event.tone} ${historyOpen?'history-open':''}`} aria-label="Tactical event navigator">
    <header className="event-feed-head"><span><i/> LIVE FEED</span><b>{index+1} / {visible.length}</b><button disabled={index<=0} onClick={()=>navigate(-1)} aria-label="Previous event"><ChevronLeft/></button><button disabled={index>=visible.length-1} onClick={()=>navigate(1)} aria-label="Next event"><ChevronRight/></button><button className="event-history-toggle" aria-expanded={historyOpen} onClick={()=>setHistoryOpen(open=>!open)} aria-label="Toggle event history"><List/>{historyOpen?<ChevronUp/>:<ChevronDown/>}</button></header>
    <div className="event-feed-body"><div className="event-severity"><EventIcon/></div><button className="event-current" onClick={()=>onFocus(event)} aria-label={`Focus event: ${event.title}`}><b>{event.title}</b><small>{event.detail}</small></button><button className="event-focus" onClick={()=>onFocus(event)} aria-label="Focus current event"><LocateFixed/></button></div>
    <div className="event-timeline" aria-label="Event severity timeline">{visible.slice(-12).map(item=><button key={item.id} className={`${item.tone} ${item.id===event.id?'active':''}`} onClick={()=>setCursorId(item.id===visible.at(-1)?.id?undefined:item.id)} aria-label={`Show ${item.title}`}/>)}</div>
    {historyOpen?<div className="event-history">{[...visible].reverse().map(item=><button key={item.id} className={`${item.tone} ${item.id===event.id?'active':''}`} onClick={()=>{setCursorId(item.id===visible.at(-1)?.id?undefined:item.id);onFocus(item)}}><span>{item.time.toFixed(1)}s</span><b>{item.title}</b><small>{item.detail}</small><LocateFixed/></button>)}</div>:null}
  </section>
}

export function FormationDock({squadrons,bases,result,progress,selectedId,onSelect}:{squadrons:Squadron[];bases:Asset[];result?:RoundResult;progress:number;selectedId:string;onSelect:(id:string)=>void}){
  const [view,setView]=useState<'closed'|'details'|'roster'>('closed')
  const active=squadrons.find(s=>s.id===selectedId)??squadrons[0]
  if(!active)return null
  const ActiveRoleIcon=ROLE_ICONS[active.role]
  const frame=frameFor(active,result,progress)
  const seconds=progress*(result?.duration??22)
  const behavior=result?.behaviorIntervals.filter(interval=>interval.unitId===active.id&&seconds>=interval.start&&seconds<=interval.end).at(-1)
  const activity=frame.mode==='recovering'?`${modeLabel(frame.mode)} · ${recoveryReasonLabel(behavior?.reason)}`:modeLabel(frame.mode)
  const targetContext=behavior?.targetId?(behavior.source==='visual'?'VISUAL CONTACT':behavior.source==='radar'?'RADAR TRACK':'ASSIGNED CONTACT'):'NO ACTIVE CONTACT'
  const groups=formationBaseGroups(squadrons,bases)
  const squadronById=new globalThis.Map(squadrons.map(item=>[item.id,item]))
  const protectedFlight=active.protectedTargetId?squadronById.get(active.protectedTargetId):undefined
  const protectedAsset=active.protectedPoint?bases.find(asset=>Math.hypot(asset.position[0]-active.protectedPoint![0],asset.position[1]-active.protectedPoint![1])<.01):undefined
  const missionLabel=templateFor(active.mission).label.toUpperCase()
  return <section className={`execution-shelf ${view!=='closed'?'expanded':''}`} aria-label="Formation command shelf">
    {view==='details'?<div className="execution-detail"><div className="execution-detail-head"><span>FORMATION STATUS</span><b>{active.callsign}</b></div><div className="execution-detail-grid"><div><small>ACTIVITY</small><b>{activity}</b><span>{targetContext}</span></div><div><small>MISSION</small><b>{missionLabel}</b><span>{active.mission==='base-strike'?'ATTACK SELECTED GROUND TARGET · NO VOLUNTARY INTERCEPTS':active.mission==='bomb'?`BOMBING ${active.bombingTargets?.length??0} TARGETS · NO VOLUNTARY INTERCEPTS`:active.mission==='transit'?'FLY TO AIRFIELD · NO VOLUNTARY INTERCEPTS':active.mission==='defensive-cap'?`${protectedFlight?`ESCORT ${protectedFlight.callsign}`:`PROTECT ${protectedAsset?.name??protectedAsset?.kind.toUpperCase()??'MAP POINT'}`} · VISIBLE AREA · BREAK AT EDGE`:active.mission==='forward-patrol'?'CHASE VISUAL CONTACTS · RADAR TRACKS INSIDE CORRIDOR':active.role==='fighter'?'INTERCEPTS CONTACTS INSIDE RESPONSIBILITY':active.role==='recon'?`SEARCH · ${active.reconPosture==='conservative'?'PASSIVE':'AGGRESSIVE'} RTB CONDITION`:'TRANSIT OR BOMBING FORMATION'}</span></div><div><small>FORMATION</small><b>{frame.aircraft} / {active.maxAircraft} AIRCRAFT</b><span>{Math.round(frame.strength)}% STRENGTH · {Math.round(frame.morale)} MORALE</span></div><div><small>ROUTE</small><b>{frame.traveledDistance.toFixed(1)} RANGE FLOWN</b><span>{missionLabel}</span></div></div><div className="activity-key" aria-label="Tactical glyph key"><span>〉 CLOSE</span><span>⊗ ENGAGED</span><span>△ CHASE</span><span>◇ RETURN</span></div></div>:null}
    {view==='roster'?<div className="execution-roster"><header><span><List/> ALL FORMATIONS</span><button onClick={()=>setView('closed')}>CLOSE</button></header><div>{groups.map(group=><section key={group.base.id} className="formation-base-group"><div className="formation-base-heading"><b>{airfieldLabel(group.base)}</b><span>{group.formationIds.length} BASED</span></div>{group.formationIds.map(id=>{const item=squadronById.get(id);if(!item)return null;const itemFrame=frameFor(item,result,progress),RoleIcon=ROLE_ICONS[item.role];return <button key={id} className={`observe-roster-row ${id===active.id?'active':''}`} onClick={()=>{onSelect(id);setView('closed')}}><span><RoleIcon/></span><b>{item.callsign}</b><small>{modeLabel(itemFrame.mode)} · {itemFrame.aircraft} AIRCRAFT</small><ChevronRight/></button>})}</section>)}</div></div>:null}
    <div className="execution-shelf-main">
      <button className="execution-identity" aria-expanded={view==='details'} onClick={()=>setView(current=>current==='details'?'closed':'details')}>
        <span><ActiveRoleIcon/></span><b>{active.callsign}</b>
        <small>{activity} · {frame.aircraft} AIRCRAFT</small>
        {view==='details'?<ChevronDown className="execution-disclosure"/>:<ChevronUp className="execution-disclosure"/>}
      </button>
      <button className={`execution-roster-toggle ${view==='roster'?'active':''}`} aria-expanded={view==='roster'}
        onClick={()=>setView(current=>current==='roster'?'closed':'roster')}>
        All {squadrons.length}{view==='roster'?<ChevronDown/>:<ChevronUp/>}
      </button>
    </div>
  </section>
}
