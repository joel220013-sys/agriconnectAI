import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { api } from '../../lib/api'
import { Card, Empty, ErrorBox, Loading, PhotoBanner } from '../../components/ui'
import LandNavBar from '../../components/land/LandNavBar'
import LandCard from '../../components/land/LandCard'
import LandCompareModal from '../../components/land/LandCompareModal'
import LandMap from '../../components/land/LandMap'
import LandSmartTools from '../../components/land/LandSmartTools'
import { LandEnquiryModal, SiteVisitModal } from '../../components/land/LandActionModals'

/**
 * AgriLand — Agricultural Land Marketplace Hub.
 * Simple 4-card portal (Buy / Sell / Rent / Lease) + Map, Favourites & Smart Tools.
 */
export default function LandMarketplace() {
  const { t } = useTranslation()
  const [searchParams] = useSearchParams()
  const savedOnly = searchParams.get('saved') === '1'

  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [compareIds, setCompareIds] = useState([])
  const [showCompare, setShowCompare] = useState(false)
  const [contactTarget, setContactTarget] = useState(null)
  const [visitTarget, setVisitTarget] = useState(null)

  const load = async () => {
    setLoading(true)
    try {
      setItems((await api(`/land/listings${savedOnly ? '?saved_only=true' : ''}`)) || [])
    } catch (err) {
      setError(err)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [savedOnly])

  const toggleSave = async (l) => {
    const res = await api(`/land/saved/${l.id}`, { method: 'POST' })
    setItems((xs) => xs.map((x) => (x.id === l.id ? { ...x, is_saved: res.is_saved } : x)))
  }

  const toggleCompare = (l) => {
    setCompareIds((prev) => (prev.includes(l.id) ? prev.filter((x) => x !== l.id) : prev.length < 3 ? [...prev, l.id] : prev))
  }

  const actions = [
    ['/land/buy', '🏡', t('land.navBuy'), t('land.hubBuyDesc'), 'border-green-300 bg-green-50/70'],
    ['/land/sell', '📢', t('land.navSell'), t('land.hubSellDesc'), 'border-emerald-300 bg-emerald-50/70'],
    ['/land/rent', '🌱', t('land.navRent'), t('land.hubRentDesc'), 'border-amber-300 bg-amber-50/70'],
    ['/land/lease', '📜', t('land.navLease'), t('land.hubLeaseDesc'), 'border-sky-300 bg-sky-50/70'],
  ]

  const compareItems = items.filter((x) => compareIds.includes(x.id))
  const savedCount = items.filter((x) => x.is_saved).length

  return (
    <div className="space-y-6 min-w-0 max-w-full">
      <PhotoBanner
        image="/images/farmer-field-hero.png"
        label={t('land.badgeLabel')}
        title={t('land.title')}
        detail={t('land.subtitle')}
      />

      <LandNavBar savedCount={savedCount} compareCount={compareItems.length} onOpenCompare={() => setShowCompare(true)} />

      {/* 4 Big Simple Farmer-Friendly Option Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {actions.map(([to, icon, title, desc, cls]) => (
          <Link
            key={to}
            to={to}
            className={`rounded-2xl border-2 p-5 transition hover:shadow-md flex flex-col justify-between min-h-[140px] ${cls}`}
          >
            <div>
              <div className="text-3xl mb-2" aria-hidden="true">{icon}</div>
              <h2 className="text-lg font-extrabold text-stone-900">{title}</h2>
              <p className="text-xs text-stone-700 mt-1">{desc}</p>
            </div>
            <div className="text-xs font-bold text-green-900 mt-3">{t('land.openOption')} →</div>
          </Link>
        ))}
      </div>

      <ErrorBox error={error} />

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold text-stone-900">
            {savedOnly ? `★ ${t('land.savedProperties')}` : t('land.recentListings')}
          </h2>
          {savedOnly && <Link to="/land" className="text-xs font-semibold text-green-800 hover:underline">{t('common.seeAll')}</Link>}
        </div>

        {loading ? (
          <Loading />
        ) : items.length === 0 ? (
          <Card className="p-8 text-center space-y-3">
            <Empty>{savedOnly ? t('land.noSavedYet') : t('land.noListingsYet')}</Empty>
            <Link to="/land/sell" className="inline-flex items-center justify-center min-h-[44px] px-5 rounded-xl bg-green-800 text-white text-sm font-bold hover:bg-green-900">
              + {t('land.publishFirstBtn')}
            </Link>
          </Card>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {items.slice(0, 6).map((l) => (
              <LandCard
                key={l.id}
                listing={l}
                onContact={setContactTarget}
                onScheduleVisit={setVisitTarget}
                onToggleSave={toggleSave}
                onToggleCompare={toggleCompare}
                inCompare={compareIds.includes(l.id)}
              />
            ))}
          </div>
        )}
      </section>

      <LandMap listings={items} />

      <section className="space-y-2">
        <h2 className="text-lg font-bold text-stone-900">{t('land.smartToolsHeading')}</h2>
        <LandSmartTools />
      </section>

      <LandEnquiryModal listing={contactTarget} onClose={() => setContactTarget(null)} onSent={load} />
      <SiteVisitModal listing={visitTarget} onClose={() => setVisitTarget(null)} onScheduled={load} />
      {showCompare && (
        <LandCompareModal items={compareItems} onClose={() => setShowCompare(false)} onRemove={(rid) => setCompareIds((prev) => prev.filter((id) => id !== rid))} />
      )}
    </div>
  )
}
