import { Link, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

const LINKS = [
  ['/land', 'land.navOverview', '🌾'],
  ['/land/buy', 'land.navBuy', '🏡'],
  ['/land/sell', 'land.navSell', '📢'],
  ['/land/rent', 'land.navRent', '🌱'],
  ['/land/lease', 'land.navLease', '📜'],
  ['/land/verify', 'land.trust.navVerify', '✅'],
]

/**
 * Friendly horizontal sub-navigation inside the Agricultural Land Marketplace.
 */
export default function LandNavBar({ savedCount = 0, compareCount = 0, onOpenCompare }) {
  const { t } = useTranslation()
  const { pathname } = useLocation()

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
      <nav className="flex gap-2 flex-wrap max-w-full" aria-label={t('land.title')}>
        {LINKS.map(([to, key, icon]) => {
          const active = pathname === to
          return (
            <Link
              key={to}
              to={to}
              className={`inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-xl text-sm font-bold whitespace-nowrap border transition ${
                active
                  ? 'bg-green-800 text-white border-green-800 shadow-sm'
                  : 'bg-white text-stone-800 border-stone-200 hover:border-green-700 hover:bg-green-50/50'
              }`}
            >
              <span aria-hidden="true">{icon}</span>
              <span>{t(key)}</span>
            </Link>
          )
        })}
      </nav>

      <div className="flex items-center gap-2 shrink-0">
        {savedCount > 0 && (
          <Link
            to="/land?saved=1"
            className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-xl bg-amber-50 border border-amber-200 text-xs font-bold text-amber-950"
          >
            ★ {t('land.savedCount', { count: savedCount })}
          </Link>
        )}
        {compareCount > 0 && (
          <button
            type="button"
            onClick={onOpenCompare}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-xl bg-green-900 text-white text-xs font-bold shadow-sm hover:bg-green-950"
          >
            ⚖️ {t('land.compareCount', { count: compareCount })}
          </button>
        )}
      </div>
    </div>
  )
}
