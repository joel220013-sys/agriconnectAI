import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Bank, Basket, Calculator, CalendarCheck, CalendarDots, Camera, ChartBar, ChatCircleDots, CheckCircle, ClipboardText, CloudSun, Coins,
  CurrencyInr, FolderOpen, Gear, Gift, GlobeHemisphereEast, Grains, Handshake, House, HouseLine, Lightbulb, MagnifyingGlass, MapPin,
  MapPinArea, Money, NotePencil, Plant, Scales, Scroll, ShieldCheck, SquaresFour, Target, Toolbox, Tractor, TrendUp, Truck, User,
  UsersThree, Wallet, Warning, Wrench,
} from '@phosphor-icons/react'
import { Button } from './ui'

// Glass-style icons: a dark frosted tile with a glowing mint glyph (Phosphor Icons, MIT, "fill" weight).
const GLYPHS = {
  // pages
  house: House, home: House, sell: Grains, label: Grains, deals: Handshake, receipt: Handshake,
  'busts-in-silhouette': UsersThree, group: UsersThree, shield: ShieldCheck, finance: ChartBar, tractor: Tractor,
  'national-park': MapPinArea, land: MapPinArea, 'chart-increasing': TrendUp, market: TrendUp, 'bar-chart': CurrencyInr, rupee: CurrencyInr,
  'shopping-bags': Basket, store: Basket, 'wrapped-gift': Gift, gift: Gift, 'speech-balloon': ChatCircleDots, chat: ChatCircleDots,
  'magnifying-glass-tilted-left': MagnifyingGlass, search: MagnifyingGlass, 'credit-card': Wallet, wallet: Wallet,
  gear: Gear, admin: Gear, 'bust-in-silhouette': User, user: User, 'card-index-dividers': SquaresFour, grid: SquaresFour,
  // stages & cards
  'sheaf-of-rice': Grains, 'balance-scale': Scales, coin: Coins, 'delivery-truck': Truck, 'camera-with-flash': Camera,
  calendar: CalendarDots, 'round-pushpin': MapPin, 'sun-behind-rain-cloud': CloudSun, seedling: Plant, warning: Warning,
  satellite: GlobeHemisphereEast, 'file-folder': FolderOpen, abacus: Calculator, bank: Bank, 'light-bulb': Lightbulb,
  'spiral-calendar': CalendarCheck, clipboard: ClipboardText, wrench: Wrench, 'hammer-and-wrench': Toolbox, bullseye: Target,
  memo: NotePencil, 'check-mark-button': CheckCircle, 'house-with-garden': HouseLine, 'money-bag': Money, scroll: Scroll,
}

// one shared gradient for every glyph (injected once)
if (typeof document !== 'undefined' && !document.getElementById('glass-defs')) {
  const holder = document.createElement('div')
  holder.innerHTML = `<svg id="glass-defs" width="0" height="0" style="position:absolute;width:0;height:0" aria-hidden="true" focusable="false"><defs>
    <linearGradient id="glass-grad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#e3fff1"/><stop offset=".45" stop-color="#6ee7b7"/><stop offset="1" stop-color="#10b981"/></linearGradient>
    <linearGradient id="glass-grad-hot" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".55" stop-color="#bbf7d0"/><stop offset="1" stop-color="#4ade80"/></linearGradient>
  </defs></svg>`
  document.body.appendChild(holder.firstChild)
}

/** Glass icon tile. `hot` = brighter glyph (active item). Decorative: hidden from screen readers. */
export function Icon3D({ name, size = 28, hot = false, className = '' }) {
  const Glyph = GLYPHS[name] || SquaresFour
  return (
    <span className={`glass-tile ${hot ? 'is-hot' : ''} ${className}`} style={{ width: size, height: size }} aria-hidden="true">
      <Glyph weight="fill" size={Math.round(size * 0.6)} color={hot ? 'url(#glass-grad-hot)' : 'url(#glass-grad)'} />
    </span>
  )
}
export const GlassIcon = Icon3D

/**
 * Step-by-step header used by every multi-stage flow (Sell crop, AgriShield, AgriFinance, AgriMachine, AgriLand).
 * steps: [{ key, label, icon }]. `reachable(i)` decides which steps can be tapped (default: all).
 * Phones: a swipeable strip + "Step 2 of 4" progress bar. Laptop: one connected row.
 */
export function StageNav({ steps, current, onSelect, reachable = () => true, ariaLabel }) {
  const { t } = useTranslation()
  const track = useRef(null)
  const idx = Math.max(0, steps.findIndex((s) => s.key === current))

  // keep the active step visible on a narrow phone strip
  useEffect(() => {
    const el = track.current?.querySelector('[aria-current="step"]')
    el?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' })
  }, [idx])

  return (
    <nav className="stage-nav" aria-label={ariaLabel || t('stages.progress')}>
      <div className="stage-meta">
        <span>{t('stages.stepOf', { step: idx + 1, total: steps.length })}</span>
        <b>{steps[idx]?.label}</b>
      </div>
      <div className="stage-bar" aria-hidden="true"><i style={{ width: `${((idx + 1) / steps.length) * 100}%` }} /></div>
      <ol ref={track} className="stage-track">
        {steps.map((s, i) => {
          const state = i < idx ? 'is-done' : i === idx ? 'is-current' : ''
          const can = i !== idx && reachable(i)
          return (
            <li key={s.key} className={`stage-item ${state}`}>
              <button type="button" onClick={() => can && onSelect(s.key, i)} disabled={!can && i !== idx}
                aria-current={i === idx ? 'step' : undefined}>
                <span className="stage-icon">
                  <Icon3D name={s.icon} size={40} hot={i === idx} />
                  <em>{i < idx ? '✓' : i + 1}</em>
                </span>
                <span className="stage-label">{s.label}</span>
              </button>
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

/** Back / Next bar. Sticks above the phone dock so the main action is always one tap away. */
export function StageFooter({ onBack, onNext, nextLabel, backLabel, nextDisabled, loading, nextType = 'button', hint }) {
  const { t } = useTranslation()
  return (
    <div className="stage-footer">
      {onBack ? (
        <Button type="button" variant="secondary" onClick={onBack} className="stage-back">
          <span aria-hidden="true" className="rtl:rotate-180">←</span> {backLabel || t('common.back')}
        </Button>
      ) : <span />}
      {hint && <span className="stage-hint">{hint}</span>}
      {onNext !== undefined && (
        <Button type={nextType} onClick={nextType === 'submit' ? undefined : onNext} disabled={nextDisabled} loading={loading} className="stage-next">
          {nextLabel || t('stages.next')} <span aria-hidden="true" className="rtl:rotate-180">→</span>
        </Button>
      )}
    </div>
  )
}

/** Title block at the top of a stage's content: big 3D icon + heading + one-line help. */
export function StageHead({ icon, title, sub }) {
  return (
    <div className="stage-head">
      {icon && <Icon3D name={icon} size={60} className="stage-head-icon" />}
      <div className="min-w-0">
        <h2>{title}</h2>
        {sub && <p>{sub}</p>}
      </div>
    </div>
  )
}
