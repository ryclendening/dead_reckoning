import { CAMPAIGN_ROUND_LIMIT } from '../game/campaign'
import { TUTORIAL_ROUNDS } from '../game/tutorial'
import { useRef, useState } from 'react'
import { ArrowRight, GraduationCap, Save } from 'lucide-react'
import { ConfirmAction } from './ConfirmAction'
import coverArt from '../assets/dead-reckoning-coast.webp'
import compactCoverArt from '../assets/dead-reckoning-coast-mobile.webp'
import './CampaignMenu.css'
import type { MatchState } from '../game/types'
import type { CpuDifficulty } from '../game/cpu/types'
import { OnlineMenu } from './OnlineClient'
import type { OnlineEntry, OnlineSession, OnlineView } from '../online/protocol'

const OPTIONS: Array<{ id: CpuDifficulty; label: string; detail: string }> = [
  { id: 'easy', label: 'Easy', detail: 'Flies predictable routes and simpler missions.' },
  { id: 'medium', label: 'Medium', detail: 'Balances reconnaissance and defense.' },
  { id: 'hard', label: 'Hard', detail: 'Tests more routes and adapts to known threats.' },
]

export function CampaignMenu({ saved, savedOnline = false, onContinueOnline, onContinue, onStart, onTutorial, onCreateOnline, onJoinOnline }: { saved?: MatchState; savedOnline?: boolean; onContinueOnline?: () => void; onContinue: () => void; onTutorial?: () => void; onStart: (difficulty: CpuDifficulty) => void; onCreateOnline?: (entry: OnlineEntry) => void; onJoinOnline?: (entry: { session: OnlineSession; view: OnlineView }) => void }) {
  const [difficulty, setDifficulty] = useState<CpuDifficulty>(saved?.cpu?.difficulty ?? 'medium')
  const replaceDialog = useRef<HTMLDialogElement>(null)
  const selected = OPTIONS.find(option => option.id === difficulty)!
  const ended = saved && ['victory', 'defeat', 'draw'].includes(saved.phase)
  return <main className="campaign-menu">
    <picture className="menu-art" aria-hidden="true">
      <source media="(max-width: 700px) and (orientation: portrait)" srcSet={compactCoverArt}/>
      <img src={coverArt} alt="" fetchPriority="high"/>
    </picture>
    <section aria-labelledby="campaign-menu-title">
      <h1 id="campaign-menu-title">DEAD<i className="rank-stripes" aria-hidden="true"/> RECKONING</h1>
      <p className="menu-intro">Find and destroy the enemy airfield in {CAMPAIGN_ROUND_LIMIT} rounds. Keep your own base standing.</p>
      {onTutorial && <button type="button" className="menu-tutorial" onClick={onTutorial}>
        <GraduationCap aria-hidden="true"/>Play tutorial · {saved ? 'Keeps your save' : `${TUTORIAL_ROUNDS} practice rounds`}
      </button>}
      {saved && <div className="menu-resume"><button type="button" onClick={onContinue}>
        {ended ? 'VIEW RESULTS' : 'CONTINUE CAMPAIGN'}
        <span>ROUND {saved.round} · {(saved.cpu?.difficulty ?? 'medium').toUpperCase()}</span>
      </button></div>}
      {savedOnline && onContinueOnline && <div className="menu-resume online-resume"><button type="button" onClick={onContinueOnline}>
        CONTINUE ONLINE MATCH <span>RESTORE SAVED SEAT</span>
      </button></div>}
      <fieldset>
        <legend>CPU DIFFICULTY</legend>
        <div className="difficulty-options">{OPTIONS.map((option, level) =>
          <label key={option.id} className={difficulty === option.id ? 'selected' : ''}>
            <input type="radio" name="difficulty" value={option.id} checked={difficulty === option.id}
              onChange={() => setDifficulty(option.id)} aria-describedby="difficulty-detail"/>
            <svg viewBox="0 0 24 20" aria-hidden="true" fill="currentColor">
              {[0, 1, 2].map(i => <rect key={i} x={i * 9} y={12 - i * 6} width="5" height={7 + i * 6} opacity={i <= level ? 1 : .3}/>)}
            </svg>
            {option.label}
          </label>)}
        </div>
        <p id="difficulty-detail" aria-live="polite">{selected.detail}</p>
      </fieldset>
      <button type="button" className="menu-start" onClick={() => saved ? replaceDialog.current?.showModal() : onStart(difficulty)}>
        START NEW CAMPAIGN <ArrowRight aria-hidden="true"/>
      </button>
      <p className="menu-footnote"><Save aria-hidden="true"/>Progress saves automatically on this device</p>
      {saved && <ConfirmAction dialog={replaceDialog} title="Replace saved campaign?"
        description={`Starting a new campaign on ${selected.label} will replace your round ${saved.round} save on this device.`}
        action="Start new campaign" onConfirm={() => onStart(difficulty)}/>}
      {onCreateOnline && onJoinOnline && <OnlineMenu onCreate={onCreateOnline} onJoin={onJoinOnline}/>}
    </section>
  </main>
}
