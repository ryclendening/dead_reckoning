import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { createTutorial, createTutorialExercise, trainingDefenseStation, TRAINING_SEARCH } from '../game/tutorial'
import { placeInitialAsset, validateInitialPlacement } from '../game/campaignPlacement'
import { resetMapOrder } from '../game/mapPlanning'
import { FormationRoster } from './FormationRoster'
import { CommandShelf, TopBar } from './Hud'
import { calloutPosition } from './MapAnchor'
import { campaignLesson, TutorialGuide, tutorialLesson } from './TutorialGuide'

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
    expect(guide).toContain('Next')
    expect(guide).toContain('Minimize tip')
    expect(guide).not.toContain('air defense and bombing')
    const intro = tutorialLesson({ ...defaults, match: draft })
    expect(intro.anchor).toEqual(home)
    expect(intro.pages[1]).toContain('air defense and bombing')
    expect(intro.pages.at(-1)).toContain('place the runway')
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
    const list = renderToStaticMarkup(<FormationRoster {...props} selectedId="viper"/>)
    expect(list).toContain('3 flights')
    expect(list).toContain('RAVEN 3, planned, Recon')
    expect(list).toContain('VIPER 1, Editing route, Fighter, 4 of 4 aircraft, 100% strength')
    expect(list).toContain('FALCON 2, No orders')
    expect(list).toContain('class="flight-status"')
    expect(list).toMatch(/aria-label="VIPER 1,[^"]+" aria-pressed="true"/)
    expect(list).not.toContain('disabled=""')
    const guided = renderToStaticMarkup(<FormationRoster {...props} requiredId="viper"/>)
    expect(guided).toMatch(/aria-label="RAVEN 3,[^>]*disabled=""/)
    expect(guided.match(/disabled=""/g)).toHaveLength(2)
    expect(renderToStaticMarkup(<TutorialGuide {...defaults} order="escort" rosterOpen/>)).toContain('Select VIPER 1')
  })

  it('only lists flights assigned to the chosen runway', () => {
    const fob = { ...plan.playerAssets[0], kind: 'fob' as const, id: 'forward', basedFormationIds: ['viper'] }
    const bases = [...plan.playerAssets, fob]
    const list = renderToStaticMarkup(<FormationRoster {...props} bases={bases} activeBaseId="forward"/>)
    expect(list).toContain('1 flight')
    expect(list).toContain('VIPER 1')
    expect(list).not.toContain('RAVEN 3')
    expect(renderToStaticMarkup(<FormationRoster {...props} bases={bases}/>)).not.toContain('VIPER 1')
  })

  it('gates Done while the required order is incomplete', () => {
    const shelf = renderToStaticMarkup(<CommandShelf squadrons={plan.squadrons} squadron={viper} step="route"
      reviewedIds={props.reviewedIds} reviewedCount={1} totalCount={3} onClear={noop} onCommit={noop}
      onClose={noop} trainingOrder="escort" doneDisabled/>)
    expect(shelf).toMatch(/planning-done" disabled=""/)
    expect(shelf).toContain('>RAVEN 3</button>')
  })
})


describe('map callouts', () => {
  it('anchors the highlands lesson at the pass and explains Protect before confirmation', () => {
    const match = createTutorialExercise(3)
    const falcon = match.squadrons.find(s => s.id === 'falcon')!
    const pass = trainingDefenseStation(match)
    const state = { ...defaults, match, order: 'protect' as const, editing: falcon }
    expect(tutorialLesson(state).focus?.point).toEqual(pass)
    const editing = { ...falcon, routeIngress: [falcon.route[0], pass] }
    expect(tutorialLesson({ ...state, editing }).pages.at(-1)).toContain('Drag')
    const linked = tutorialLesson({ ...state, editing: { ...editing, protectRadius: 2.5 } })
    expect(linked.anchor).toEqual(pass)
    expect(linked.pages.at(-1)).toContain('Done')
    expect(linked.pages.every(page => page.length < 145)).toBe(true)
  })

  it('locates the first bomber target and separates its rule from its action', () => {
    const match = createTutorialExercise(4)
    const editing = match.squadrons.find(s => s.role === 'bomber')!
    const lesson = tutorialLesson({ ...defaults, match, editing, order: 'bomb' })
    expect(lesson.focus?.point).toEqual(match.enemyAssets.find(site => site.kind === 'radar')?.position)
    expect(lesson.pages[0]).toContain('order')
    expect(lesson.pages[1]).toContain('Tap the radar')
  })

  it('points to legal hexes as sites are placed in sequence', () => {
    let match = draft
    for (const placementId of draft.setup!.selectedAssetIds) {
      const { finalPoint } = tutorialLesson({ ...defaults, match, placementId })
      expect(validateInitialPlacement(match, placementId, finalPoint)).toEqual([])
      match = placeInitialAsset(match, placementId, finalPoint!)
    }
    expect(tutorialLesson({ ...defaults, match }).finalControl).toContain('.phase-primary')
  })

  const phone = { left: 0, top: 56, right: 390, bottom: 844 }
  const roster = { left: 8, top: 120, right: 100, bottom: 312 }
  const tools = { left: 150, top: 68, right: 382, bottom: 112 }

  it('places the tip beside the selected flight without covering the roster or map tools', () => {
    const flight = { left: 12, top: 158, right: 96, bottom: 202 }
    const tip = calloutPosition(flight, phone, 254, 150, [roster, tools])
    expect(tip.left).toBeGreaterThan(roster.right)
    expect(tip.left - flight.right).toBeLessThanOrEqual(20)
    expect(tip.top).toBeGreaterThan(tools.bottom)
    expect(tip.endX).toBe(flight.right)
    expect(tip.endY).toBeGreaterThanOrEqual(flight.top)
    expect(tip.endY).toBeLessThanOrEqual(flight.bottom)
  })

  it('follows a projected site continuously instead of jumping between corners', () => {
    const bounds = { left: 0, top: 0, right: 1280, bottom: 820 }
    const at = (x: number, y: number) => calloutPosition({ left:x-22, right:x+22, top:y-22, bottom:y+22 }, bounds, 300, 140, [])
    const first = at(630, 450)
    const second = at(652, 480)
    expect(first.left).toBe(480)
    expect(first.top + 140).toBe(412)
    expect(second.left - first.left).toBe(22)
    expect(second.top - first.top).toBe(30)
  })

  it('avoids controls on both sides of a map point and stays inside a landscape phone', () => {
    const bounds = { left: 0, top: 52, right: 812, bottom: 375 }
    const target = { left: 380, top: 170, right: 424, bottom: 214 }
    const tip = calloutPosition(target, bounds, 248, 132, [
      { left: 0, top: 52, right: 812, bottom: 100 },
      { left: 0, top: 300, right: 812, bottom: 375 },
      { left: 0, top: 100, right: 160, bottom: 300 },
    ])
    expect(tip.left).toBeGreaterThan(target.right)
    expect(tip.top).toBeGreaterThan(100)
    expect(tip.top + 132).toBeLessThan(300)
    expect(tip.left + 248).toBeLessThan(bounds.right)
  })

  it('points to the actual control for each flight-order step', () => {
    expect(tutorialLesson(defaults).control).toContain('airfield-aircraft-count')
    expect(tutorialLesson({ ...defaults, rosterOpen:true }).control).toContain('.formation-chip:enabled')
    expect(tutorialLesson({ ...defaults, editing:viper, order:'escort' }).control).toBe('.planning-escort')
    expect(tutorialLesson({ ...defaults, ready:true }).control).toContain('.shelf-primary')
    const done = { left: 308, top: 783, right: 382, bottom: 827 }
    const tip = calloutPosition(done, phone, 254, 160, [roster, tools, { ...done, left: 0 }])
    expect(tip.endY).toBe(done.top)
    expect(tip.top + 160).toBe(done.top - 16)
  })
})

describe('campaign tips', () => {
  it('offers an immediate tip in phase help when coaching is available', () => {
    const props = { round: 1, phase: 'plan' as const, debugScenario: 'campaign' as const,
      onDebugScenario: noop, onReboot: noop, onMenu: noop }
    expect(renderToStaticMarkup(<TopBar {...props} onTip={noop}/>)).toContain('Show me a tip')
    expect(renderToStaticMarkup(<TopBar {...props}/>)).not.toContain('Show me a tip')
  })
  const state = { ...defaults, available: true, invalid: false }
  it('points at a legal hex without practice objectives', () => {
    const tip = campaignLesson({ ...state, match: draft })!
    expect(validateInitialPlacement(draft, 'p-base', tip.anchor!)).toEqual([])
    expect(tip.pages.join(' ')).not.toMatch(/practice|tutorial/i)
  })
  it('follows planning progress without forcing a training flight', () => {
    expect(campaignLesson(state)?.control).toBe('.airfield-aircraft-count')
    expect(campaignLesson({ ...state, rosterOpen: true })?.control).toContain('formation-chip')
    expect(campaignLesson({ ...state, editing: raven })?.title).toBe('Scout the fog')
    const editing = { ...raven, routeIngress: [home, TRAINING_SEARCH.position] }
    expect(campaignLesson({ ...state, editing })?.control).toBe('.planning-done')
    expect(campaignLesson({ ...state, editing, invalid: true })?.control).toBeUndefined()
    expect(campaignLesson({ ...state, ready: true })?.control).toContain('shelf-primary')
    expect(campaignLesson({ ...state, available: false })?.pages[0]).toContain('ground defenses')
  })
  it('stays silent during execution and distinguishes build previews', () => {
    expect(campaignLesson({ ...state, match: { ...plan, phase: 'execute' } })).toBeUndefined()
    const match = { ...plan, phase: 'adapt' as const }
    expect(campaignLesson({ ...state, match })?.control).toBe('.adapt-next')
    expect(campaignLesson({ ...state, match, building: 'sam', preview: true })?.control).toContain('placement-confirm')
  })
})
