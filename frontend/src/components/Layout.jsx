import { useEffect, useState } from 'react'
import { NavLink, Outlet, Link, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../context/AuthContext'
import Notifications from './Notifications'
import LanguagePicker from './LanguagePicker'
import VoiceFab, { MicIcon } from './VoiceFab'
import { rupees, num } from '../lib/format'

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
  '/': ['nav.home', 'home'], '/sell': ['nav.sell', 'tag'], '/deals': ['nav.deals', 'deals'],
  '/market': ['nav.market', 'chart'], '/india-prices': ['nav.indiaPrices', 'live'], '/machinery': ['nav.machinery', 'tractor'],
  '/land': ['nav.land', 'land'], '/store': ['nav.store', 'bag'], '/rewards': ['nav.rewards', 'gift'],
  '/assistant': ['nav.assistant', 'chat'], '/browse': ['nav.browse', 'search'], '/wallet': ['nav.wallet', 'wallet'],
  '/admin': ['nav.admin', 'shield'], '/profile': ['nav.profile', 'user'], '/agricollect': ['nav.agricollect', 'group'], '/agrishield': ['nav.agrishield', 'shield'], '/agrifinance': ['nav.agrifinance', 'wallet'],
}
const NAV = {
  farmer: ['/', '/sell', '/deals', '/agricollect', '/agrishield', '/agrifinance', '/market', '/india-prices', '/machinery', '/land', '/store', '/rewards', '/assistant'],
  buyer: ['/', '/browse', '/deals', '/agricollect', '/wallet', '/market', '/india-prices', '/land', '/assistant'],
  admin: ['/admin', '/market', '/india-prices', '/browse', '/land'],
}
// phone bottom bar: the most-used pages + "More" (everything else, in big tiles)
const BOTTOM = { farmer: ['/', '/sell', '/deals', '/assistant'], buyer: ['/', '/browse', '/deals', '/wallet'], admin: ['/admin', '/browse', '/land'] }

export default function Layout() {
  const { t } = useTranslation()
  const { profile, signOut } = useAuth()
  const { pathname } = useLocation()
  const [moreOpen, setMoreOpen] = useState(false)
  const role = profile?.role || 'farmer'
  const items = NAV[role] || NAV.farmer
  const bottom = BOTTOM[role] || BOTTOM.farmer

  useEffect(() => { setMoreOpen(false) }, [pathname])
  useEffect(() => {
    if (!moreOpen) return
    const onKey = (e) => e.key === 'Escape' && setMoreOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [moreOpen])

  const link = (to, cls) => (
    <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => `${cls} ${isActive ? 'is-active' : ''}`}>
      <NavIcon name={ITEMS[to][1]} size={cls === 'nav-link' ? 17 : 22} />
      <span>{t(ITEMS[to][0])}</span>
    </NavLink>
  )

  return (
    <div className="app-shell min-h-screen flex flex-col">
      <header className="app-header sticky top-0 z-30">
        <div className="app-header-inner max-w-7xl mx-auto px-4 sm:px-6 min-h-16 flex items-center gap-x-3 sm:gap-x-4">
          <Link to="/" className="brand-lockup flex items-center gap-2 font-bold shrink-0">
            <img src="/favicon.svg" alt="" className="w-8 h-8" />
            <span>{t('app.name')}</span>
          </Link>
          <div className="header-tools ms-auto flex items-center gap-1.5 sm:gap-2 shrink-0">
            {role === 'farmer' && profile?.farmer && (
              <Link to="/rewards" className="account-chip tabular-nums whitespace-nowrap"><span className="account-chip-label">{t('farmer.points')}</span>{num(profile.farmer.reward_points)}</Link>
            )}
            {role === 'buyer' && profile?.wallet && (
              <Link to="/wallet" className="account-chip tabular-nums whitespace-nowrap"><span className="account-chip-label">{t('wallet.balance')}</span>{rupees(profile.wallet.balance)}</Link>
            )}
            {!pathname.startsWith('/assistant') && (
              <button type="button" onClick={() => window.dispatchEvent(new Event('agri:voice'))}
                className="hidden lg:inline-flex items-center gap-1.5 rounded-full bg-amber-400 hover:bg-amber-300 text-stone-900 text-sm font-bold px-3.5 py-2">
                <MicIcon size={17} /> {t('voice.fab')}
              </button>
            )}
            <LanguagePicker compact />
            <Notifications />
            <Link to="/profile" className="profile-avatar shrink-0" aria-label={t('nav.profile')}>
              {(profile?.full_name || '?').slice(0, 1).toUpperCase()}
            </Link>
            <button onClick={signOut} className="logout-button hidden sm:block whitespace-nowrap">{t('common.logout')}</button>
          </div>
        </div>
        {/* laptop/desktop: every page on its own row, nothing cut off */}
        <nav className="hidden lg:flex flex-wrap items-center gap-1 max-w-7xl mx-auto px-6 pb-2" aria-label={t('nav.main')}>
          {items.map((to) => link(to, 'nav-link'))}
        </nav>
      </header>

      <VoiceFab />
      <main className="app-main flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 pb-32 lg:pb-12">
        <Outlet />
      </main>

      {/* phone/tablet: most-used pages + More */}
      <nav className="mobile-bottom-nav lg:hidden fixed bottom-0 inset-x-0 z-30 grid" aria-label={t('nav.main')}
        style={{ gridTemplateColumns: `repeat(${bottom.length + 1}, 1fr)` }}>
        {bottom.map((to) => link(to, 'mobile-nav-link'))}
        <button type="button" onClick={() => setMoreOpen(true)} aria-expanded={moreOpen} className={`mobile-nav-link ${moreOpen ? 'is-active' : ''}`}>
          <NavIcon name="grid" size={22} /><span>{t('nav.more')}</span>
        </button>
      </nav>

      {moreOpen && (
        <div className="lg:hidden fixed inset-0 z-40 bg-black/40 grid place-items-end" onClick={() => setMoreOpen(false)}>
          <div role="dialog" aria-modal="true" aria-label={t('nav.more')} onClick={(e) => e.stopPropagation()}
            className="w-full bg-white rounded-t-3xl p-4 pb-[max(1rem,env(safe-area-inset-bottom))] max-h-[80vh] overflow-auto">
            <div className="flex items-center justify-between mb-3">
              <b className="text-stone-900">{t('nav.allPages')}</b>
              <button onClick={() => setMoreOpen(false)} className="w-10 h-10 rounded-full hover:bg-stone-100 text-2xl leading-none" aria-label={t('common.close')}>×</button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {[...items, '/profile'].map((to) => (
                <NavLink key={to} to={to} end={to === '/'}
                  className={({ isActive }) => `flex flex-col items-center justify-center gap-1.5 rounded-2xl border p-3 min-h-[84px] text-center text-xs font-semibold ${isActive ? 'border-green-700 bg-green-50 text-green-900' : 'border-stone-200 text-stone-700'}`}>
                  <NavIcon name={ITEMS[to][1]} size={26} />
                  <span className="leading-tight">{t(ITEMS[to][0])}</span>
                </NavLink>
              ))}
            </div>
            <button onClick={signOut} className="mt-3 w-full rounded-xl border border-stone-300 py-2.5 text-sm font-semibold text-stone-700">{t('common.logout')}</button>
          </div>
        </div>
      )}
    </div>
  )
}
