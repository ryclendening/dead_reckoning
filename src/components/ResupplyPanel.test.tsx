import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { createMatch } from '../game/data'
import { economyQuotesFor, formationRepairQuotes, purchaseEconomyAction } from '../game/economy'
import type { EconomyTarget, MatchState } from '../game/types'
import { PurchaseCatalog, type PurchaseCategory } from './PurchaseCatalog'
import { FormationRoster } from './FormationRoster'
import * as layout from './usePhoneLayout'
import { ResupplyPanel } from './ResupplyPanel'

const noop=()=>{}
const state=()=>({...createMatch(),phase:'adapt' as const,logistics:20})
function render(match=state(),selectedTarget:EconomyTarget={kind:'campaign',id:'campaign'}, mode:'closed'|'catalog'='closed'){
  return renderToStaticMarkup(<ResupplyPanel match={match} selectedTarget={selectedTarget} purchaseCategory="Aircraft" onPurchaseCategoryChange={noop} onPurchase={noop} onNextRound={noop} procurementMode={mode} onProcurementMode={noop} onProcurementAction={noop} hasPlacementPreview={false} onConfirmPlacement={noop} onCancelPlacement={noop}/> )
}

function serviceList(match: MatchState, busy = false) {
  return renderToStaticMarkup(<FormationRoster squadrons={match.squadrons} bases={match.playerAssets}
    activeBaseId="p-base" service={{ repairs: formationRepairQuotes(match), busy, onRepair: noop }} reviewedIds={new Set()}
    onSelect={noop} onClose={noop}/>)
}

function renderCatalog(category: PurchaseCategory, match: MatchState = state(), initialUpgradeTarget?: EconomyTarget) {
  const quotes = economyQuotesFor(match, { kind: 'campaign', id: 'campaign' })
  return renderToStaticMarkup(<PurchaseCatalog category={category} quotes={quotes} match={match} busy={false} initialUpgradeTarget={initialUpgradeTarget}
    onCategoryChange={noop} onChoose={noop} onClose={noop}/>)
}

describe('Resupply',()=>{
  it('keeps the compact Resupply bar when a ground site is selected',()=>{
    const match=state()
    for(const id of ['p-base','p-sam','e-base']){
      const html=render(match,{kind:'asset',id})
      expect(html).toContain('resupply-panel resupply-bar')
      expect(html).not.toContain('adapt-drawer')
      expect(html).not.toContain('MAINTENANCE WING')
    }
  })

  it('keeps upgrade access and the discounted, capped repair quote in the aircraft list',()=>{
    const match=state()
    match.squadrons=match.squadrons.map(squadron=>squadron.id==='viper'?{...squadron,aircraft:2,strength:30}:squadron)
    match.playerAssets=match.playerAssets.map(asset=>asset.id==='p-base'?{...asset,upgrades:['maintenance-wing']}:asset)
    const flight=serviceList(match)
    expect(flight).toContain('VIPER 1, Upgrades, Fighter, 2 of 4 aircraft, 30% strength')
    expect(flight).toContain('aria-haspopup="dialog"')
    expect(flight).toContain('aria-label="Repair VIPER 1 · $10M')
    expect(render(match,{kind:'squadron',id:'viper'})).not.toContain('VIPER 1')
    expect(flight).toContain('Strength 30 → 50 (+20)')
    expect(flight).toContain('Repair · $10M')
    expect(flight).not.toContain('adapt-drawer')
  })

  it('keeps repair pricing and strength visible when the player cannot afford service', () => {
    const match = state()
    match.logistics = 0
    match.squadrons = match.squadrons.map(flight => flight.id === 'viper' ? { ...flight, strength: 50 } : flight)
    const flight = serviceList(match)
    expect(flight).toContain('Strength 50 → 75 (+25)')
    expect(flight).toContain('class="formation-repair" disabled="" aria-label="Repair VIPER 1 · $20M')
  })

  it('shows installed upgrades, blocks trapped formations and disables service while saving', () => {
    const match = purchaseEconomyAction(state(), 'install-extended-tanks', { kind: 'squadron', id: 'viper' })
    match.squadrons[1].status = 'trapped'
    match.squadrons[2].strength = 80
    const list = serviceList(match)
    expect(list).toContain('VIPER 1, Upgrades, Extended Tanks installed')
    expect(list).toMatch(/FALCON 2, Trapped[^>]*disabled=""/)
    expect(list).not.toContain('FALCON 2, Upgrades')
    expect(list).toContain('Repair RAVEN 3')
    const pending = serviceList(match, true)
    expect(pending).toMatch(/VIPER 1, Upgrades[^>]*disabled=""/)
    expect(pending).toContain('class="formation-repair" disabled=""')
  })

  it('allows planning with no aircraft and no cash',()=>{
    const match=state()
    match.logistics=0
    match.squadrons=match.squadrons.map(formation=>({...formation,aircraft:0,strength:0}))
    const nextButton = render(match).match(/<button[^>]*class="adapt-next"[^>]*>Plan round 2/)?.[0]
    expect(nextButton).toBeDefined()
    expect(nextButton).not.toContain('disabled')
  })

  it('opens the purchase catalog on Aircraft and lists reinforcement prices',()=>{
    const catalog=render(state(),{kind:'campaign',id:'campaign'},'catalog')
    expect(catalog).toContain('aria-pressed="true">Aircraft</button>')
    expect(catalog).toContain('aria-pressed="false">Ground</button>')
    expect(catalog).toContain('<b>Fighter</b></span><span class="store-offer-price">$160M</span>')
    expect(catalog).toContain('<b>Recon</b></span><span class="store-offer-price">$120M</span>')
    expect(catalog).toMatch(/<b>Bomber<\/b><\/span><span class="store-offer-price">.*?<\/svg>\$240M<\/span>/)
    expect(catalog).toContain('4 aircraft · Home base next round')
    expect(catalog).toContain('Patrol, escort a flight, or strike a confirmed site.')
    expect(catalog).toContain('$40M left after purchase')
    expect(catalog).not.toContain('<b>SAM</b>')
  })

  it('lists all ground offers and deployment limits in the store',()=>{
    const catalog = renderCatalog('Ground')
    expect(catalog).toContain('aria-pressed="true">Ground</button>')
    expect(catalog).toContain('<dialog')
    expect(catalog).toContain('$120M left after building')
    expect(catalog).toContain('<b>Forward base</b></span><span class="store-offer-price">$80M</span>')
    expect(catalog).toContain('<b>Decoy</b></span><span class="store-offer-price">$40M</span>')
    expect(catalog).toContain('<b>AAA</b></span><span class="store-offer-price">$60M</span>')
    expect(catalog).toContain('<b>SAM</b><small>1/3 operational</small></span><span class="store-offer-price">$140M')
    expect(catalog).toContain('<b>Radar</b><small>1/2 operational</small></span><span class="store-offer-price">$180M')
    expect(catalog).not.toContain('<b>Fighter</b>')
  })

  it('keeps round advancement out of site placement and requires a preview to confirm', () => {
    const placement = (preview: boolean) => renderToStaticMarkup(<ResupplyPanel match={state()}
      selectedTarget={{ kind: 'campaign', id: 'campaign' }} purchaseCategory="Ground" onPurchaseCategoryChange={noop}
      onPurchase={noop} onNextRound={noop} procurementMode="placing" procurementActionId="build-fob"
      onProcurementMode={noop} onProcurementAction={noop} hasPlacementPreview={preview} onConfirmPlacement={noop} onCancelPlacement={noop}/>)
    expect(placement(false)).toContain('Tap a highlighted hex.')
    expect(placement(false)).toContain('disabled="">Confirm build')
    expect(placement(false)).toContain('disabled="">Clear site')
    const ready = placement(true)
    expect(ready).toContain('class="phase-primary">Confirm build')
    expect(ready).toContain('Clear site')
    expect(ready).not.toContain('Plan round')
  })

  it('shows both upgrade branches and locks the other choice after installing one', () => {
    const match = state()
    const initial = renderCatalog('Upgrades', match)
    expect(initial).toContain('Main airfield')
    expect(initial).toContain('Choose one permanent upgrade')
    expect(initial).toContain('No further tiers')
    expect(initial).toContain('class="store-action" disabled="">Select an upgrade')
    expect(initial).toContain('<h4>Ground sites</h4>')
    expect(initial).toContain('<h4>Aircraft formations</h4>')
    expect(initial).not.toContain('<select')
    expect(initial).toContain('<b>maintenance wing</b><small>Formation repairs cost $10M less.</small>')
    expect(initial).toMatch(/<b>supply depot<\/b><small>Future completed rounds pay an extra .*?<\/small><\/span><span class="store-offer-price">\$120M<\/span>/)
    const installed = purchaseEconomyAction(match, 'install-supply-depot', { kind: 'asset', id: 'p-base' })
    const upgraded = renderCatalog('Upgrades', installed)
    expect(upgraded).toMatch(/data-status="installed"[^>]*>.*?<b>supply depot<\/b>.*?Installed/)
    expect(upgraded).toMatch(/data-status="locked"[^>]*>.*?<b>maintenance wing<\/b>.*?Locked/)
    expect(upgraded).toContain('Main airfield · Upgraded')
    expect(upgraded).toContain('Fully upgraded')
    expect(upgraded).not.toContain('class="store-action"')
  })

  it('opens a formation’s branch directly from its service card target', () => {
    const markup = renderCatalog('Upgrades', state(), { kind: 'squadron', id: 'viper' })

    expect(markup).toContain('value="viper" aria-pressed="true"')
    expect(markup).toContain('<b>extended tanks</b><small>Flight range +20%.</small>')
    expect(markup).toContain('<b>precision ordnance</b>')
    expect(markup).not.toContain('<b>maintenance wing</b>')
  })

  it('offers phone repairs beside upgrades for the selected flight only', () => {
    const match = state()
    match.squadrons[0].strength = 55
    const target = { kind: 'squadron', id: match.squadrons[0].id } as const
    expect(renderCatalog('Upgrades', match, target)).not.toContain('formation-repair')
    const phone = vi.spyOn(layout, 'usePhoneLayout').mockReturnValue(true)
    try {
      const markup = renderCatalog('Upgrades', match, target)
      expect(markup).toContain('55% strength')
      expect(markup).toContain('Repair VIPER 1 · $20M')
      expect(markup).toContain('Strength 55 → 80 (+25)')
      expect(markup).toContain('precision ordnance')
      expect(renderCatalog('Upgrades', match, { kind: 'asset', id: 'p-base' })).not.toContain('formation-repair')
    } finally { phone.mockRestore() }
  })

  it('totals current-round purchases and leaves past spending and income out', () => {
    const match = purchaseEconomyAction(state(), 'buy-recon', { kind: 'campaign', id: 'campaign' })
    match.economy.statement.push(
      { id: 'old', round: 0, direction: 'spend', amount: 16, label: 'Buy fighter formation', source: 'buy-fighter' },
      { id: 'income', round: match.round, direction: 'income', amount: 8, label: 'Round pay', source: 'base' },
    )
    expect(renderCatalog('Aircraft', match)).toContain('1 purchase · $120M')
  })

})

it('guides practice purchases from Ground to the forward base and prevents skipping construction', () => {
  const match = { ...state(), logistics: 100 }
  const panel = (purchaseCategory: PurchaseCategory, mode: 'closed' | 'catalog') => renderToStaticMarkup(
    <ResupplyPanel tutorial match={match} selectedTarget={{kind:'campaign',id:'campaign'}} purchaseCategory={purchaseCategory}
      onPurchaseCategoryChange={noop} onPurchase={noop} onNextRound={noop} procurementMode={mode}
      onProcurementMode={noop} onProcurementAction={noop} hasPlacementPreview={false} onConfirmPlacement={noop} onCancelPlacement={noop}/>)
  expect(panel('Aircraft','closed')).toMatch(/class="adapt-next"[^>]*disabled=""/)
  expect(panel('Aircraft','catalog')).toContain('Choose Ground')
  const ground = panel('Ground','catalog')
  expect(ground).toContain('Choose Forward base')
  expect(ground.match(/class="store-offer" data-next="true"/g)).toHaveLength(1)
  expect(ground).not.toContain('class="store-action"')
})
