import { NavLink, Outlet, Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../context/AuthContext'
import Notifications from './Notifications'
import LanguagePicker from './LanguagePicker'
import { rupees, num } from '../lib/format'

const NAV = {
  farmer: [['/', '🏠', 'nav.home'], ['/sell', '➕', 'nav.sell'], ['/deals', '🤝', 'nav.deals'], ['/market', '📈', 'nav.market'],
    ['/rewards', '⭐', 'nav.rewards'], ['/store', '🛒', 'nav.store'], ['/assistant', '🤖', 'nav.assistant']],
  buyer: [['/', '🏠', 'nav.home'], ['/browse', '🔎', 'nav.browse'], ['/deals', '🤝', 'nav.deals'], ['/wallet', '💳', 'nav.wallet'],
    ['/market', '📈', 'nav.market'], ['/assistant', '🤖', 'nav.assistant']],
  admin: [['/admin', '🛡️', 'nav.admin'], ['/market', '📈', 'nav.market'], ['/browse', '🔎', 'nav.browse']],
}
// bottom bar on phones: the 5 most important
const MOBILE = { farmer: [0, 1, 2, 6, 4], buyer: [0, 1, 2, 3, 5], admin: [0, 1, 2] }

export default function Layout() {
  const { t } = useTranslation()
  const { profile, signOut } = useAuth()
  const role = profile?.role || 'farmer'
  const items = NAV[role]

  return (
    <div className="min-h-screen flex flex-col">
      <header className="bg-green-800 text-white sticky top-0 z-30 shadow">
        <div className="max-w-6xl mx-auto px-4 h-16 flex items-center gap-3">
          <Link to="/" className="flex items-center gap-2 font-extrabold text-lg shrink-0">
            <img src="/favicon.svg" alt="" className="w-8 h-8" /> <span className="hidden sm:inline">{t('app.name')}</span>
          </Link>
          <nav className="hidden lg:flex gap-1 ms-4" aria-label="main">
            {items.map(([to, icon, key]) => (
              <NavLink key={to} to={to} end={to === '/'}
                className={({ isActive }) => `px-3 py-2 rounded-lg text-sm font-medium ${isActive ? 'bg-white/15' : 'hover:bg-white/10'}`}>
                <span aria-hidden>{icon}</span> {t(key)}
              </NavLink>
            ))}
          </nav>
          <div className="ms-auto flex items-center gap-1 sm:gap-2">
            {role === 'farmer' && profile?.farmer && (
              <Link to="/rewards" className="px-3 py-1.5 rounded-full bg-amber-400 text-stone-900 text-sm font-bold tabular-nums">⭐ {num(profile.farmer.reward_points)}</Link>
            )}
            {role === 'buyer' && profile?.wallet && (
              <Link to="/wallet" className="px-3 py-1.5 rounded-full bg-white/15 text-sm font-bold tabular-nums">💳 {rupees(profile.wallet.balance)}</Link>
            )}
            <LanguagePicker compact />
            <Notifications />
            <Link to="/profile" className="w-10 h-10 rounded-full bg-white/15 grid place-items-center font-bold" aria-label={t('nav.profile')}>
              {(profile?.full_name || '?').slice(0, 1).toUpperCase()}
            </Link>
            <button onClick={signOut} className="hidden sm:block text-sm px-2 py-1 rounded hover:bg-white/10">{t('common.logout')}</button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 py-6 pb-28 lg:pb-10">
        <Outlet />
      </main>

      <nav className="lg:hidden fixed bottom-0 inset-x-0 bg-white border-t border-stone-200 z-30 grid" aria-label="bottom"
        style={{ gridTemplateColumns: `repeat(${MOBILE[role].length}, 1fr)` }}>
        {MOBILE[role].map((i) => {
          const [to, icon, key] = items[i]
          return (
            <NavLink key={to} to={to} end={to === '/'}
              className={({ isActive }) => `py-2 flex flex-col items-center text-[11px] font-medium ${isActive ? 'text-green-800' : 'text-stone-500'}`}>
              <span className="text-2xl leading-7" aria-hidden>{icon}</span>{t(key)}
            </NavLink>
          )
        })}
      </nav>
    </div>
  )
}
