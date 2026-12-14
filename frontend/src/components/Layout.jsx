import { useEffect, useState } from 'react'
import { NavLink, Outlet, Link, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../context/AuthContext'
import Notifications from './Notifications'
import LanguagePicker from './LanguagePicker'
import VoiceFab, { MicIcon } from './VoiceFab'
import { rupees, num } from '../lib/format'
import { Icon3D } from './Stages'

const PageIcon = ({ name, size, hot }) => <Icon3D name={name} size={size} hot={hot} />

// Simple line icons: every menu item shows an icon AND its name (easier for first-time users)
const ICON_PATHS = {
  home: 'M3 11l9-7 9 7M5 10v10h5v-6h4v6h5V10',
  tag: 'M20 12l-8 8-9-9V3h8l9 9zM7.5 7.5h.01',
  deals: 'M8 7h8M8 11h8M8 15h5M6 3h12v18H6z',
  chart: 'M4 19V5M4 19h16M8 15l3-4 3 2 5-7',
  live: 'M4 19h16M6 15l3-6 3 4 3-7 3 9',
  tractor: 'M5 17a2 2 0 1 0 4 0 2 2 0 0 0-4 0zM14 17a3 3 0 1 0 6 0 3 3 0 0 0-6 0zM4 13V8h6l2 5h5v-3h2',
  land: 'M3 20l5-11 4 6 3-4 6 9zM14 6a2 2 0 1 0 4 0 2 2 0 0 0-4 0',
  bag: 'M5 8h14l-1 12H6zM9 8V6a3 3 0 0 1 6 0v2',
  gift: 'M4 11h16v9H4zM3 7h18v4H3zM12 7v13M12 7c-2-4-6-3-5 0M12 7c2-4 6-3 5 0',
  chat: 'M4 5h16v11H9l-5 4z',
  wallet: 'M4 7h15v12H4zM4 7l11-3v3M15 13h2',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c1-4 4-6 8-6s7 2 8 6',
  grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  group: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM16 11a2.5 2.5 0 1 0 0-5M3 20c.8-3.5 3.2-5 6-5s5.2 1.5 6 5M15.5 15c2.8 0 4.7 1.6 5.5 5',
}
export function NavIcon({ name, size = 20 }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICON_PATHS[name]} />
    </svg>
  )
}

const ITEMS = {
  '/': ['nav.home', 'home'], '/sell': ['nav.sell', 'sell'], '/deals': ['nav.deals', 'deals'],
  '/market': ['nav.market', 'market'], '/india-prices': ['nav.indiaPrices', 'rupee'], '/machinery': ['nav.machinery', 'tractor'],
  '/land': ['nav.land', 'land'], '/store': ['nav.store', 'store'], '/rewards': ['nav.rewards', 'gift'],
  '/assistant': ['nav.assistant', 'chat'], '/browse': ['nav.browse', 'search'], '/wallet': ['nav.wallet', 'wallet'],
  '/admin': ['nav.admin', 'admin'], '/profile': ['nav.profile', 'user'], '/agricollect': ['nav.agricollect', 'group'], '/agrishield': ['nav.agrishield', 'shield'], '/agrifinance': ['nav.agrifinance', 'finance'],
}
const NAV = {
  farmer: ['/', '/sell', '/deals', '/agricollect', '/agrishield', '/agrifinance', '/market', '/india-prices', '/machinery', '/land', '/store', '/rewards', '/assistant'],
  buyer: ['/', '/browse', '/deals', '/agricollect', '/wallet', '/market', '/india-prices', '/land', '/assistant'],
  admin: ['/admin', '/market', '/india-prices', '/browse', '/land'],
}
// phone bottom bar: the most-used pages + "More" (everything else, in big tiles)
const BOTTOM = { farmer: ['/', '/sell', '/deals', '/assistant'], buyer: ['/', '/browse', '/deals', '/wallet'], admin: ['/admin', '/browse', '/land'] }

// sidebar groups (desktop): keeps a long menu easy to scan
const GROUPS = {
  farmer: [['nav.groupTrade', ['/', '/sell', '/deals', '/agricollect']], ['nav.groupGrow', ['/agrishield', '/agrifinance', '/machinery', '/land']],
    ['nav.groupInsights', ['/market', '/india-prices', '/assistant']], ['nav.groupPerks', ['/store', '/rewards']]],
  buyer: [['nav.groupTrade', ['/', '/browse', '/deals', '/agricollect', '/wallet']], ['nav.groupInsights', ['/market', '/india-prices', '/assistant']],
    ['nav.groupGrow', ['/land']]],
  admin: [['nav.groupAdmin', ['/admin', '/browse', '/land']], ['nav.groupInsights', ['/market', '/india-prices']]],
}

function LogoutIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H3" />
    </svg>
  )
}

export default function Layout() {
  const { t } = useTranslation()
  const { profile, signOut } = useAuth()
  const { pathname } = useLocation()
  const [moreOpen, setMoreOpen] = useState(false)
  const role = profile?.role || 'farmer'
  const items = NAV[role] || NAV.farmer
  const bottom = BOTTOM[role] || BOTTOM.farmer
  const groups = GROUPS[role] || GROUPS.farmer

  useEffect(() => { setMoreOpen(false) }, [pathname])
  useEffect(() => {
    if (!moreOpen) return
    const onKey = (e) => e.key === 'Escape' && setMoreOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [moreOpen])

  // the page we are on (longest matching menu path), shown in the top bar
  const current = Object.keys(ITEMS).filter((p) => (p === '/' ? pathname === '/' : pathname.startsWith(p)))
    .sort((a, b) => b.length - a.length)[0]
  const initial = (profile?.full_name || '?').slice(0, 1).toUpperCase()

  const link = (to, cls, size) => (
    <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => `${cls} ${isActive ? 'is-active' : ''}`}>
      {({ isActive }) => (<><PageIcon name={ITEMS[to][1]} size={size} hot={isActive} /><span>{t(ITEMS[to][0])}</span></>)}
    </NavLink>
  )

  return (
    <div className="app-shell">
      {/* desktop: dark sidebar with every page, grouped */}
      <aside className="app-sidebar hidden lg:flex" aria-label={t('nav.main')}>
        <Link to="/" className="sidebar-brand">
          <img src="/logo-192.png" alt="" />
          <span>{t('app.name')}<small>{t(`auth.${role}`, role)}</small></span>
        </Link>
        <nav className="sidebar-nav">
          {groups.map(([label, paths]) => (
            <div key={label}>
              <div className="sidebar-section">{t(label)}</div>
              {paths.filter((p) => items.includes(p)).map((to) => link(to, 'side-link', 42))}
            </div>
          ))}
        </nav>
        <div className="sidebar-user">
          <Link to="/profile" className="profile-avatar" aria-label={t('nav.profile')}>{initial}</Link>
          <Link to="/profile" className="min-w-0">
            <b>{profile?.full_name || t('nav.profile')}</b>
            <span>{t(`auth.${role}`, role)}</span>
          </Link>
          <button onClick={signOut} className="sidebar-logout" aria-label={t('common.logout')} title={t('common.logout')}><LogoutIcon /></button>
        </div>
      </aside>

      <div className="app-body">
        <header className="app-header">
          <div className="app-header-inner max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex items-center gap-x-3">
            <Link to="/" className="brand-lockup lg:hidden flex items-center gap-2 font-extrabold shrink-0">
              <img src="/logo-192.png" alt="" className="w-8 h-8" />
              <span className="hidden min-[400px]:inline">{t('app.name')}</span>
            </Link>
            {current && (
              <div className="topbar-title hidden lg:flex">
                <PageIcon name={ITEMS[current][1]} size={38} />
                <span>{t(ITEMS[current][0])}</span>
              </div>
            )}
            <div className="header-tools ms-auto flex items-center gap-1.5 sm:gap-2 shrink-0">
              {role === 'farmer' && profile?.farmer && (
                <Link to="/rewards" className="account-chip tabular-nums whitespace-nowrap"><span className="account-chip-label">{t('farmer.points')}</span>{num(profile.farmer.reward_points)}</Link>
              )}
              {role === 'buyer' && profile?.wallet && (
                <Link to="/wallet" className="account-chip tabular-nums whitespace-nowrap"><span className="account-chip-label">{t('wallet.balance')}</span>{rupees(profile.wallet.balance)}</Link>
              )}
              {!pathname.startsWith('/assistant') && (
                <button type="button" onClick={() => window.dispatchEvent(new Event('agri:voice'))} className="voice-pill hidden lg:inline-flex">
                  <MicIcon size={17} /> {t('voice.fab')}
                </button>
              )}
              <LanguagePicker compact />
              <Notifications />
              <Link to="/profile" className="profile-avatar lg:hidden" aria-label={t('nav.profile')}>{initial}</Link>
            </div>
          </div>
        </header>

        <VoiceFab />
        <main className="app-main flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 pb-32 lg:pb-14">
          <Outlet />
        </main>
      </div>

      {/* phone/tablet: floating dock with the most-used pages + More */}
      <nav className="mobile-bottom-nav lg:hidden" aria-label={t('nav.main')}
        style={{ gridTemplateColumns: `repeat(${bottom.length + 1}, 1fr)` }}>
        {bottom.map((to) => link(to, 'mobile-nav-link', 34))}
        <button type="button" onClick={() => setMoreOpen(true)} aria-expanded={moreOpen} className={`mobile-nav-link ${moreOpen ? 'is-active' : ''}`}>
          <PageIcon name="grid" size={34} hot={moreOpen} /><span>{t('nav.more')}</span>
        </button>
      </nav>

      {moreOpen && (
        <div className="lg:hidden fixed inset-0 z-40 bg-stone-950/50 backdrop-blur-sm grid place-items-end" onClick={() => setMoreOpen(false)}>
          <div role="dialog" aria-modal="true" aria-label={t('nav.more')} onClick={(e) => e.stopPropagation()}
            className="more-sheet w-full p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] max-h-[82vh] overflow-auto">
            <div className="mx-auto mb-4 h-1.5 w-12 rounded-full bg-stone-200" aria-hidden="true" />
            <div className="flex items-center justify-between mb-4">
              <b className="font-heading text-xl text-stone-950">{t('nav.allPages')}</b>
              <button onClick={() => setMoreOpen(false)} className="w-10 h-10 rounded-xl bg-stone-100 text-2xl leading-none" aria-label={t('common.close')}>×</button>
            </div>
            <div className="grid grid-cols-3 gap-2.5">
              {[...items, '/profile'].map((to) => (
                <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => `more-tile ${isActive ? 'is-active' : ''}`}>
                  {({ isActive }) => (<><PageIcon name={ITEMS[to][1]} size={52} hot={isActive} /><span className="leading-tight">{t(ITEMS[to][0])}</span></>)}
                </NavLink>
              ))}
            </div>
            <button onClick={signOut} className="mt-4 w-full rounded-2xl border border-stone-200 py-3 text-sm font-bold text-stone-700 inline-flex items-center justify-center gap-2"><LogoutIcon />{t('common.logout')}</button>
          </div>
        </div>
      )}
    </div>
  )
}
