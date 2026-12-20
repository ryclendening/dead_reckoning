import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { createTutorial, TRAINING_SEARCH } from '../game/tutorial'
import { resetMapOrder } from '../game/mapPlanning'
import { CommandShelf, PlanningChitRail, TopBar } from './Hud'
import { TutorialGuide } from './TutorialGuide'

const noop = () => {}
const draft = createTutorial()
const plan = { ...draft, squadrons: draft.squadrons.filter(s => draft.setup!.selectedFormationIds.includes(s.id)), phase: 'plan' as const, setup: undefined }
const home = draft.world.friendlyTerritory.center
const raven = resetMapOrder(plan.squadrons.find(flight => flight.id === 'raven')!, home)
const viper = resetMapOrder(plan.squadrons.find(flight => flight.id === 'viper')!, home)
const defaults = { match: plan, placementId: 'p-base', returning: false, ready: false, preview: false, onFocus: noop }

describe('tutorial coaching', () => {
  it('labels the practice session and removes reboot and scenario controls', () => {
    const header = renderToStaticMarkup(<TopBar tutorial phase="deploy" round={1} debugScenario="campaign"
      onDebugScenario={noop} onReboot={noop} onMenu={noop}/>)
    expect(header).toContain('Exit tutorial')
    expect(header).toContain('Round 1/4')
    expect(header).not.toMatch(/Reboot|Debug scenario/)
    const guide = renderToStaticMarkup(<TutorialGuide {...defaults} match={draft}/>)
    expect(guide).toContain('10 rounds')
    expect(guide).toContain('air defense and bombing')
  })

  it('checks the actual radar links after placement', () => {
    const placed = { ...draft, setup: { ...draft.setup!, placedAssetIds: draft.setup!.selectedAssetIds } }
    expect(renderToStaticMarkup(<TutorialGuide {...defaults} match={placed}/>)).toContain('Both defenses linked')
    const gap = { ...placed, playerAssets: placed.playerAssets.map(site => site.kind === 'aaa'
      ? { ...site, position: TRAINING_SEARCH.position } : site) }
    expect(renderToStaticMarkup(<TutorialGuide {...defaults} match={gap}/>)).toContain('AAA is outside radar coverage')
  })

  it('teaches recon, recovery, fighter protection and the transition to execution', () => {
    expect(renderToStaticMarkup(<TutorialGuide {...defaults}/>)).toContain('RAVEN 3')
    expect(renderToStaticMarkup(<TutorialGuide {...defaults} editing={raven}/>)).toContain('Center on search area')
    const route = [home, TRAINING_SEARCH.position]
    const plotted = { ...raven, route, routeIngress: route }
    expect(renderToStaticMarkup(<TutorialGuide {...defaults} editing={plotted}/>)).toContain('Passive')
    expect(renderToStaticMarkup(<TutorialGuide {...defaults} editing={plotted} returning/>)).toContain('Plan the landing')
    expect(renderToStaticMarkup(<TutorialGuide {...defaults} ready editing={viper}/>)).toContain('Escort')
    expect(renderToStaticMarkup(<TutorialGuide {...defaults} ready/>)).toContain('Commit round')
    const shelf = renderToStaticMarkup(<CommandShelf squadrons={plan.squadrons} squadron={viper} step="idle"
      reviewedIds={new Set(['viper'])} reviewedCount={1} totalCount={3} onClear={noop} onCommit={noop}
      onClose={noop} commitDisabled/>)
    expect(shelf).toMatch(/class="shelf-primary" disabled="">Commit round/)
  })

  it('switches from construction to an authorized strike and forward recovery', () => {
    const store = { ...plan, phase: 'adapt' as const }
    expect(renderToStaticMarkup(<TutorialGuide {...defaults} match={store}/>)).toContain('Forward base')
    expect(renderToStaticMarkup(<TutorialGuide {...defaults} match={store} building="fob" preview/>)).toContain('Confirm build')
    const next = { ...plan, round: 2, enemyAssets: plan.enemyAssets.map(site => ({ ...site, intel: 'confirmed' as const, hidden: false })),
      playerAssets: [...plan.playerAssets, { ...plan.playerAssets[0], id: 'forward', kind: 'fob' as const }] }
    expect(renderToStaticMarkup(<TutorialGuide {...defaults} match={next} editing={viper}/>)).toContain('Center on target')
    const striker = { ...viper, mission: 'base-strike' as const, strikeTargetId: 'e-base' }
    expect(renderToStaticMarkup(<TutorialGuide {...defaults} match={next} editing={striker}/>)).toContain('Drag S')
    expect(renderToStaticMarkup(<TutorialGuide {...defaults} match={next} editing={striker} returning/>)).toContain('Center on FOB')
  })
})

describe('planning side list', () => {
  const props = { squadrons: plan.squadrons, bases: plan.playerAssets, activeBaseId: 'p-base',
    reviewedIds: new Set(['raven']), onSelect: noop, onClose: noop }

  it('shows saved orders and keeps other flights selectable in normal play', () => {
    const list = renderToStaticMarkup(<PlanningChitRail {...props} selectedId="viper"/>)
    expect(list).toContain('RAVEN 3, planned')
    expect(list).toMatch(/aria-label="VIPER 1,[^"]+" aria-pressed="true"/)
    expect(list).not.toContain('disabled=""')
    const guided = renderToStaticMarkup(<PlanningChitRail {...props} requiredId="viper"/>)
    expect(guided).toMatch(/aria-label="RAVEN 3,[^>]*disabled=""/)
    expect(guided.match(/disabled=""/g)).toHaveLength(2)
    expect(renderToStaticMarkup(<TutorialGuide {...defaults} order="escort" rosterOpen/>)).toContain('Select VIPER 1')
  })

  it('only lists flights assigned to the chosen runway', () => {
    const fob = { ...plan.playerAssets[0], kind: 'fob' as const, id: 'forward', basedFormationIds: ['viper'] }
    const bases = [...plan.playerAssets, fob]
    const list = renderToStaticMarkup(<PlanningChitRail {...props} bases={bases} activeBaseId="forward"/>)
    expect(list).toContain('VIPER 1')
    expect(list).not.toContain('RAVEN 3')
    expect(renderToStaticMarkup(<PlanningChitRail {...props} bases={bases}/>)).not.toContain('VIPER 1')
  })

  it('gates Done while the required order is incomplete', () => {
    const shelf = renderToStaticMarkup(<CommandShelf squadrons={plan.squadrons} squadron={viper} step="route"
      reviewedIds={props.reviewedIds} reviewedCount={1} totalCount={3} onClear={noop} onCommit={noop}
      onClose={noop} trainingOrder="escort" doneDisabled/>)
    expect(shelf).toMatch(/planning-done" disabled=""/)
    expect(shelf).toContain('>RAVEN 3</option>')
  })
})
