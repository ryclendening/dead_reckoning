import { useEffect, useId, useRef, useState } from 'react'
import { Bomb, Check, ChevronRight, Crosshair, Eye, LockKeyhole, Package, Radar, RadioTower, Rocket, Warehouse, Wrench, X } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { economyQuotesFor } from '../game/economy'
import { formatCash } from '../game/economyRules'
import type { EconomyActionQuote, EconomyTarget, MatchState } from '../game/types'
import { upgradesFor } from '../game/upgrades'
import { GamePicker } from './GamePicker'
import { RepairButton } from './FormationRoster'
import { usePhoneLayout } from './usePhoneLayout'
import './PurchaseCatalog.css'

const categories = ['Aircraft', 'Ground', 'Upgrades'] as const
export type PurchaseCategory = typeof categories[number]

const aircraft = {
  fighter: { label: 'Fighter', icon: Crosshair, purpose: 'Patrol, escort a flight, or strike a confirmed site.' },
  recon: { label: 'Recon', icon: Eye, purpose: 'Scout at long range. Land safely to keep new intelligence.' },
  bomber: { label: 'Bomber', icon: Bomb, purpose: 'Bomb up to three confirmed sites in the order you select them.' },
}

const ground = {
  fob: { label: 'Forward base', icon: Warehouse },
  decoy: { label: 'Decoy', icon: RadioTower },
  aaa: { label: 'AAA', icon: Crosshair },
  sam: { label: 'SAM', icon: Rocket },
  radar: { label: 'Radar', icon: Radar },
}

const upgradeIcons: Readonly<Record<string, LucideIcon>> = {
  'maintenance-wing': Wrench,
  'supply-depot': Package,
}

interface Offer {
  id: string
  label: string
  icon: LucideIcon
  cost: number
  detail: string
  purpose?: string
  quote?: EconomyActionQuote
  installed?: boolean
  reason?: string
  deployment?: string
}

function upgradeTargets(match: MatchState) {
  return [
    ...match.playerAssets.filter(asset => asset.health > 0 && asset.operational !== false && upgradesFor(asset.kind).length).map(asset => ({
      target: { kind: 'asset', id: asset.id } as EconomyTarget,
      name: asset.name ?? (asset.kind === 'base' ? 'Main airfield' : asset.kind.toUpperCase()), installed: asset.upgrades ?? [],
      definitions: upgradesFor(asset.kind),
    })),
    ...match.squadrons.filter(formation => formation.aircraft > 0 && formation.status !== 'trapped').map(formation => ({
      target: { kind: 'squadron', id: formation.id } as EconomyTarget, name: formation.callsign, installed: formation.upgrades ?? [],
      definitions: upgradesFor('squadron', formation.role),
    })),
  ]
}

function upgradeOffers(match: MatchState, owner: ReturnType<typeof upgradeTargets>[number] | undefined): Offer[] {
  if (!owner) return []
  const quotes = economyQuotesFor(match, owner.target)
  return owner.definitions.map(upgrade => {
    const quote = quotes.find(item => item.upgradeId === upgrade.id)
    const installed = owner.installed.includes(upgrade.id)
    return {
      id: upgrade.id, label: upgrade.label.toLowerCase(), icon: upgradeIcons[upgrade.id] ?? Wrench,
      cost: upgrade.cost, detail: upgrade.detail, quote, installed,
      reason: quote?.reason ?? (!quote && !installed ? 'Upgrade slot filled' : undefined),
    }
  })
}

function storeOffers(category: PurchaseCategory, quotes: EconomyActionQuote[]): Offer[] {
  return quotes.flatMap<Offer>(quote => {
    const effect = quote.effect
    if (category === 'Aircraft' && effect.kind === 'formation-purchase') return [{
      ...aircraft[effect.role], id: quote.id, cost: quote.cost, quote, reason: quote.reason,
      detail: '4 aircraft · Home base next round',
    }]
    if (category === 'Ground' && effect.kind === 'asset-construction') return [{
      ...ground[effect.assetKind], id: quote.id, cost: quote.cost, quote, reason: quote.reason, detail: quote.detail,
      deployment: effect.deployment ? `${effect.deployment.active}/${effect.deployment.limit} operational` : undefined,
    }]
    return []
  })
}

export function PurchaseCatalog({ guided, category, quotes, match, busy, initialUpgradeTarget, onCategoryChange, onChoose, onClose }: {
  guided?: boolean
  category: PurchaseCategory
  quotes: EconomyActionQuote[]
  match: MatchState
  busy: boolean
  initialUpgradeTarget?: EconomyTarget
  onCategoryChange: (category: PurchaseCategory) => void
  onChoose: (quote: EconomyActionQuote) => void
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const receipt = useId()
  const [selectedIds, setSelectedIds] = useState<Partial<Record<Exclude<PurchaseCategory, 'Upgrades'>, string>>>({})
  const [receiptOpen, setReceiptOpen] = useState(false)
  const [upgradeTargetId, setUpgradeTargetId] = useState(initialUpgradeTarget?.id)
  const [upgradeChoice, setUpgradeChoice] = useState<{ targetId: string; offerId: string }>()
  const showUpgrades = category === 'Upgrades'
  const owners = showUpgrades ? upgradeTargets(match) : []
  const owner = owners.find(item => item.target.id === upgradeTargetId) ?? owners[0]
  const phoneLayout = usePhoneLayout()
  const serviceFlight = phoneLayout && owner?.target.kind === 'squadron'
    ? match.squadrons.find(flight => flight.id === owner.target.id) : undefined
  const repair = serviceFlight && owner ? economyQuotesFor(match, owner.target).find(quote => quote.id === 'repair-formation') : undefined
  const choices = owners.map(item => ({
    id: item.target.id,
    label: item.name + (item.installed.length ? ' · Upgraded' : ''),
    group: item.target.kind === 'asset' ? 'Ground sites' : 'Aircraft formations',
  }))
  const offers = showUpgrades ? upgradeOffers(match, owner) : storeOffers(category, quotes)
  const selectedUpgradeId = upgradeChoice?.targetId === owner?.target.id ? upgradeChoice?.offerId : undefined
  const selectedId = showUpgrades ? selectedUpgradeId : selectedIds[category]
  const installed = offers.find(offer => offer.installed)
  const selected = guided && !selectedId ? undefined : installed ?? offers.find(offer => offer.id === selectedId) ?? (showUpgrades ? undefined : offers[0])
  const purchases = match.economy.statement.filter(entry => entry.round === match.round && entry.direction === 'spend')
  const spent = purchases.reduce((sum, entry) => sum + entry.amount, 0)
  const quote = selected?.quote
  const balanceAfter = quote?.eligible ? formatCash(quote.projected.logistics) : undefined
  const action = category === 'Ground' ? 'Place' : 'Buy'

  useEffect(() => {
    const store = dialog.current
    store?.showModal()
    return () => { store?.close() }
  }, [])

  return <dialog ref={dialog} className="resupply-store" aria-labelledby={title} onCancel={event => { event.preventDefault(); onClose() }}>
    <header className="store-heading">
      <h2 id={title}>{guided ? category !== 'Ground' ? 'Choose Ground' : selected ? 'Choose Place' : 'Choose Forward base' : 'Resupply'}</h2>
      <strong aria-label="Cash balance" aria-live="polite">{formatCash(match.logistics)}</strong>
      <button type="button" aria-label="Close store" onClick={onClose}><X/></button>
    </header>
    <div className="store-tabs" role="group" aria-label="Purchase type">
      {categories.map(item => <button type="button" key={item} disabled={guided && item !== 'Ground'} data-next={guided && item === 'Ground' && category !== item || undefined} aria-pressed={!receiptOpen && category === item} onClick={() => {
        setReceiptOpen(false)
        onCategoryChange(item)
      }}>{item}</button>)}
    </div>
    <div className="store-body" data-receipt={receiptOpen}>
      <div className="store-stage" key={receiptOpen ? receipt : category}>
        {receiptOpen ? <section className="store-receipt" id={receipt} aria-label="This round's purchases">
          <h3>Purchases</h3>
          <ul>{purchases.map(entry => <li key={entry.id}><span>{entry.label.toLowerCase()}</span><strong>{formatCash(entry.amount)}</strong></li>)}</ul>
        </section> : <div className={showUpgrades ? 'store-upgrades' : 'store-catalog'}>
          {showUpgrades ? <>
            <div className="store-root">
              <span>Upgrade target{serviceFlight && ` · ${Math.round(serviceFlight.strength ?? 100)}% strength`}</span>
              <GamePicker label="Upgrade target" value={owner?.target.id} disabled={!owners.length || busy}
                trigger={choices.find(choice => choice.id === owner?.target.id)?.label ?? 'No eligible units'}
                choices={choices} onChange={id => {
                  setUpgradeTargetId(id)
                  setUpgradeChoice(undefined)
                }}/>
              {serviceFlight && repair && <RepairButton callsign={serviceFlight.callsign} repair={repair} busy={busy} onRepair={onChoose}/>}
            </div>
            {owner ? <>
              <p className="store-upgrade-rule">{installed ? 'Fully upgraded' : 'Choose one permanent upgrade'}<span>No further tiers</span></p>
              <svg className="store-fork" viewBox="0 0 100 16" preserveAspectRatio="none" aria-hidden="true">
                <path d="M50 0V8 M25 16V8H75V16" fill="none" vectorEffect="non-scaling-stroke"/>
              </svg>
            </> : null}
          </> : null}
          <div className="store-offers" role="group" aria-label={category}>
            {offers.map(offer => <button key={offer.id} type="button" className="store-offer"
              data-status={offer.installed ? 'installed' : offer.reason ? (showUpgrades && offer.quote ? 'unavailable' : 'locked') : undefined}
              data-next={guided && offer.id === 'build-fob' && !selected || undefined}
              disabled={guided ? offer.id !== 'build-fob' : showUpgrades && (busy || (!offer.quote && !offer.installed))}
              aria-pressed={offer.id === selected?.id} onClick={() => {
                if (showUpgrades && owner) setUpgradeChoice({ targetId: owner.target.id, offerId: offer.id })
                else if (!showUpgrades) setSelectedIds(ids => ({ ...ids, [category]: offer.id }))
              }}>
              <span className="store-offer-icon"><offer.icon aria-hidden="true"/></span>
              <span className="store-offer-label">
                <b>{offer.label}</b>
                {showUpgrades ? <small>{offer.detail}</small> : offer.deployment ? <small>{offer.deployment}</small> : null}
              </span>
              <span className="store-offer-price">
                {offer.installed ? <Check aria-hidden="true"/> : offer.reason && (!showUpgrades || !offer.quote) ? <LockKeyhole aria-hidden="true"/> : null}
                {offer.installed ? 'Installed' : offer.quote ? formatCash(offer.cost) : 'Locked'}
              </span>
            </button>)}
          </div>
        </div>}
      </div>
      <footer className="store-footer">
        {showUpgrades && owner && !receiptOpen ? <div className="store-upgrade-selection">
          {selected?.installed ? <p role="status"><Check aria-hidden="true"/> {selected.label} installed</p> : <>
            {selected ? <p className="store-upgrade-summary"><b>{selected.label}</b>
              <span>{selected.reason ?? (balanceAfter ? `${balanceAfter} left after purchase` : '')}</span>
            </p> : null}
            <button type="button" className="store-action" disabled={!quote?.eligible || busy}
              onClick={() => { if (quote?.eligible && !busy) onChoose(quote) }}>
              {quote ? (busy ? 'Installing…' : `Install · ${formatCash(quote.cost)}`) : 'Select an upgrade'}
            </button>
            {quote?.eligible ? <p className="store-upgrade-final">Installing permanently locks the other branch.</p> : null}
          </>}
        </div> : selected && !receiptOpen ? <div className="store-selection">
          <h3>{selected.label}</h3>
          {quote ? <button type="button" className="store-action" data-next={guided || undefined} disabled={busy || !quote.eligible} onClick={() => onChoose(quote)}>
            {action} · {formatCash(quote.cost)}
          </button> : null}
          <p>{selected.detail}{selected.purpose && <span className="store-purpose">{selected.purpose}</span>}</p>
          {balanceAfter && <p className="store-balance-after">{balanceAfter} left after {category === 'Ground' ? 'building' : 'purchase'}</p>}
          {selected.reason ? <p className="store-reason">{selected.reason.toLowerCase()}</p> : null}
        </div> : null}
      </footer>
      {purchases.length ? <button type="button" className="store-round" aria-expanded={receiptOpen} aria-controls={receiptOpen ? receipt : undefined} onClick={() => setReceiptOpen(open => !open)}>
          <b>This round</b>
          <span aria-live="polite">{purchases.length} {purchases.length === 1 ? 'purchase' : 'purchases'} · {formatCash(spent)}</span>
          <ChevronRight aria-hidden="true"/>
        </button> : <div className="store-round"><b>This round</b><span>No purchases yet</span></div>}
    </div>
  </dialog>
}
