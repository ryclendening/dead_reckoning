import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { createTutorial, TRAINING_SEARCH } from '../game/tutorial'
import { resetMapOrder } from '../game/mapPlanning'
import { CommandShelf, TopBar } from './Hud'
import { TutorialGuide } from './TutorialGuide'

const noop = () => {}
const draft = createTutorial()
const plan = { ...draft, phase: 'plan' as const, setup: undefined }
const home = draft.world.friendlyTerritory.center
const raven = resetMapOrder(plan.squadrons.find(flight => flight.id === 'raven')!, home)
const viper = resetMapOrder(plan.squadrons.find(flight => flight.id === 'viper')!, home)
const defaults = { match: plan, placementId: 'p-base', returning: false, ready: false, preview: false, onFocus: noop }

describe('tutorial coaching', () => {
  it('labels the practice session and removes reboot and scenario controls', () => {
    const header = renderToStaticMarkup(<TopBar tutorial phase="deploy" round={1} debugScenario="campaign"
      onDebugScenario={noop} onReboot={noop} onMenu={noop}/>)
    expect(header).toContain('Exit tutorial')
    expect(header).toContain('Round 1/2')
    expect(header).not.toMatch(/Reboot|Debug scenario/)
    const guide = renderToStaticMarkup(<TutorialGuide {...defaults} match={draft}/>)
    expect(guide).toContain('10 rounds')
    expect(guide).toContain('no enemy fire')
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
    expect(renderToStaticMarkup(<TutorialGuide {...defaults} editing={raven}/>)).toContain('Find zone')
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
    expect(renderToStaticMarkup(<TutorialGuide {...defaults} match={next} editing={viper}/>)).toContain('Find target')
    const striker = { ...viper, mission: 'base-strike' as const, strikeTargetId: 'e-base' }
    expect(renderToStaticMarkup(<TutorialGuide {...defaults} match={next} editing={striker}/>)).toContain('Drag S')
    expect(renderToStaticMarkup(<TutorialGuide {...defaults} match={next} editing={striker} returning/>)).toContain('Find FOB')
  })
})
