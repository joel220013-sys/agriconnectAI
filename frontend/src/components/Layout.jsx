import { NavLink, Outlet, Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../context/AuthContext'
import Notifications from './Notifications'
import LanguagePicker from './LanguagePicker'
import VoiceFab from './VoiceFab'
import { rupees, num } from '../lib/format'

const NAV = {
  farmer: [['/', 'nav.home'], ['/sell', 'nav.sell'], ['/deals', 'nav.deals'], ['/market', 'nav.market'],
    ['/india-prices', 'nav.indiaPrices'], ['/machinery', 'nav.machinery'], ['/rewards', 'nav.rewards'], ['/store', 'nav.store'], ['/assistant', 'nav.assistant'], ['/land', 'nav.land']],
  buyer: [['/', 'nav.home'], ['/browse', 'nav.browse'], ['/deals', 'nav.deals'], ['/wallet', 'nav.wallet'],
    ['/market', 'nav.market'], ['/india-prices', 'nav.indiaPrices'], ['/assistant', 'nav.assistant'], ['/land', 'nav.land']],
  admin: [['/admin', 'nav.admin'], ['/market', 'nav.market'], ['/india-prices', 'nav.indiaPrices'], ['/browse', 'nav.browse'], ['/land', 'nav.land']],
}
const MOBILE = { farmer: [0, 1, 2, 6, 4], buyer: [0, 1, 2, 3, 5], admin: [0, 1, 2] }

export default function Layout() {
  const { t } = useTranslation()
  const { profile, signOut } = useAuth()
  const role = profile?.role || 'farmer'
  const items = NAV[role] || NAV.farmer

  return (
    <div className="app-shell min-h-screen flex flex-col">
      <header className="app-header sticky top-0 z-30">
        <div className="app-header-inner max-w-7xl mx-auto px-4 sm:px-6 min-h-16 flex items-center gap-x-3 sm:gap-x-4">
          <Link to="/" className="brand-lockup flex items-center gap-2 font-bold shrink-0">
            <img src="/favicon.svg" alt="" className="w-8 h-8" />
            <span>{t('app.name')}</span>
          </Link>
          <nav className="primary-nav hidden xl:flex items-center gap-0.5 min-w-0 flex-1 overflow-x-auto" aria-label="Main navigation">
            {items.map(([to, key]) => (
              <NavLink key={to} to={to} end={to === '/'}
                className={({ isActive }) => `nav-link ${isActive ? 'is-active' : ''}`}>
                {t(key)}
              </NavLink>
            ))}
          </nav>
          <div className="header-tools ms-auto flex items-center gap-1.5 sm:gap-2 shrink-0">
            {role === 'farmer' && profile?.farmer && (
              <Link to="/rewards" className="account-chip tabular-nums whitespace-nowrap"><span className="account-chip-label">{t('farmer.points')}</span>{num(profile.farmer.reward_points)}</Link>
            )}
            {role === 'buyer' && profile?.wallet && (
              <Link to="/wallet" className="account-chip tabular-nums whitespace-nowrap"><span className="account-chip-label">{t('wallet.balance')}</span>{rupees(profile.wallet.balance)}</Link>
            )}
            <LanguagePicker compact />
            <Notifications />
            <Link to="/profile" className="profile-avatar shrink-0" aria-label={t('nav.profile')}>
              {(profile?.full_name || '?').slice(0, 1).toUpperCase()}
            </Link>
            <button onClick={signOut} className="logout-button hidden sm:block whitespace-nowrap">{t('common.logout')}</button>
          </div>
        </div>
        <nav className="mobile-top-nav xl:hidden max-w-7xl mx-auto px-4 sm:px-6 flex gap-1 overflow-x-auto" aria-label="Main navigation">
          {items.map(([to, key]) => (
            <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => `nav-link ${isActive ? 'is-active' : ''}`}>
              {t(key)}
            </NavLink>
          ))}
        </nav>
      </header>

      <VoiceFab />
      <main className="app-main flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-7 sm:py-9 pb-28">
        <Outlet />
      </main>
      <nav className="mobile-bottom-nav xl:hidden fixed bottom-0 inset-x-0 z-30 grid" aria-label="Quick navigation"
        style={{ gridTemplateColumns: `repeat(${MOBILE[role].length}, 1fr)` }}>
        {MOBILE[role].map((i) => {
          const [to, key] = items[i]
          return <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => `mobile-nav-link ${isActive ? 'is-active' : ''}`}>{t(key)}</NavLink>
        })}
      </nav>
    </div>
  )
}
