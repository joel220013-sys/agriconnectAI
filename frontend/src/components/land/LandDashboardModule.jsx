import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { api } from '../../lib/api'
import { date, rupees } from '../../lib/format'
import { Badge, Button, Card, Empty, Stat } from '../ui'

/**
 * Integrated Land Marketplace section embedded inside FarmerDashboard & BuyerDashboard.
 * Surfaces Landowner listings/enquiries/transactions alongside Searcher saved items/visits.
 */
export default function LandDashboardModule({ defaultView = 'owner' }) {
  const { t } = useTranslation()
  const [view, setView] = useState(defaultView)
  const [data, setData] = useState(null)

  const load = () => {
    api('/land/dashboard').then(setData).catch(() => {})
  }

  useEffect(() => { load() }, [])

  const updateEnq = async (id, status) => {
    await api(`/land/enquiries/${id}`, { method: 'PATCH', body: { status } }).catch(() => {})
    load()
  }

  const updateVisit = async (id, status) => {
    await api(`/land/visits/${id}`, { method: 'PATCH', body: { status } }).catch(() => {})
    load()
  }

  if (!data) return null
  const owner = data.owner || {}
  const searcher = data.searcher || {}

  return (
    <section className="space-y-4 pt-2 border-t border-stone-200 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold text-stone-900">🌾 {t('land.dashboardTitle')}</h2>
          <p className="text-xs text-stone-500">{t('land.dashboardSub')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl bg-stone-100 p-1 gap-1">
            <button
              type="button"
              onClick={() => setView('owner')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold ${view === 'owner' ? 'bg-green-800 text-white' : 'text-stone-700'}`}
            >
              {t('land.modeLandowner')}
            </button>
            <button
              type="button"
              onClick={() => setView('searcher')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold ${view === 'searcher' ? 'bg-green-800 text-white' : 'text-stone-700'}`}
            >
              {t('land.modeSearcher')}
            </button>
          </div>
          <Link to="/land" className="px-3 py-2 rounded-xl bg-green-800 text-white text-xs font-bold hover:bg-green-900">
            {t('land.openMarketplace')} →
          </Link>
        </div>
      </div>

      {view === 'owner' ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Stat label={t('land.ownerListings')} value={owner.my_listings?.length || 0} tone="green" sub={`${owner.active_listings?.length || 0} ${t('admin.active')}`} />
            <Stat label={t('land.pendingEnquiries')} value={owner.pending_enquiries?.length || 0} tone="amber" />
            <Stat label={t('land.rentLeaseEnquiries')} value={`${owner.rental_enquiries?.length || 0} / ${owner.lease_enquiries?.length || 0}`} tone="sky" />
            <Stat label={t('land.completedTxns')} value={owner.completed_transactions?.length || 0} tone="stone" />
          </div>

          <div className="grid lg:grid-cols-2 gap-4">
            <Card className="p-4 space-y-2.5 min-w-0">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-sm text-stone-900">{t('land.enquiriesAndBuyers')}</h3>
                <Link to="/land/sell" className="text-xs font-semibold text-green-800 hover:underline">{t('land.manageBtn')}</Link>
              </div>
              {!(owner.enquiries?.length) ? (
                <Empty>{t('common.none')}</Empty>
              ) : (
                <div className="divide-y divide-stone-100 max-h-60 overflow-y-auto">
                  {owner.enquiries.slice(0, 6).map((e) => (
                    <div key={e.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="font-bold text-stone-900 truncate">
                          {e.requester_name} ({e.enquiry_type.toUpperCase()}) · {e.listing_title}
                        </div>
                        <div className="text-stone-600">{e.message}</div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Badge tone={e.status === 'accepted' ? 'green' : e.status === 'pending' ? 'amber' : 'stone'}>{e.status}</Badge>
                        {e.status === 'pending' && (
                          <>
                            <Button size="sm" onClick={() => updateEnq(e.id, 'accepted')}>{t('listing.accept')}</Button>
                            <Button size="sm" variant="ghost" onClick={() => updateEnq(e.id, 'declined')}>{t('listing.reject')}</Button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card className="p-4 space-y-2.5 min-w-0">
              <h3 className="font-bold text-sm text-stone-900">{t('land.scheduledVisitsOwner')}</h3>
              {!(owner.site_visits?.length) ? (
                <Empty>{t('common.none')}</Empty>
              ) : (
                <div className="divide-y divide-stone-100 max-h-60 overflow-y-auto">
                  {owner.site_visits.slice(0, 6).map((v) => (
                    <div key={v.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="font-bold text-stone-900 truncate">{v.visitor_name} · {v.listing_title}</div>
                        <div className="text-stone-600">{date(v.preferred_date)} ({v.preferred_slot})</div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Badge tone={v.status === 'confirmed' ? 'green' : 'amber'}>{v.status}</Badge>
                        {v.status === 'requested' && (
                          <Button size="sm" onClick={() => updateVisit(v.id, 'confirmed')}>{t('common.confirm')}</Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Stat label={t('land.savedProperties')} value={searcher.saved_properties?.length || 0} tone="amber" />
            <Stat label={t('land.myEnquiries')} value={searcher.my_enquiries?.length || 0} tone="sky" />
            <Stat label={t('land.scheduledVisits')} value={searcher.scheduled_visits?.length || 0} tone="green" />
            <Stat label={t('land.interestedProps')} value={searcher.interested_count || 0} tone="stone" />
          </div>

          <div className="grid lg:grid-cols-2 gap-4">
            <Card className="p-4 space-y-2 min-w-0">
              <h3 className="font-bold text-sm text-stone-900">{t('land.savedProperties')}</h3>
              {!(searcher.saved_properties?.length) ? (
                <Empty>{t('common.none')}</Empty>
              ) : (
                <div className="divide-y divide-stone-100">
                  {searcher.saved_properties.slice(0, 5).map((p) => (
                    <Link key={p.id} to={`/land/${p.id}`} className="py-2 flex items-center justify-between gap-2 text-xs hover:bg-stone-50">
                      <span className="font-semibold text-green-900 truncate">{p.title} ({p.district})</span>
                      <span className="font-bold tabular-nums">{p.price_total ? rupees(p.price_total) : p.rent_amount ? rupees(p.rent_amount) : rupees(p.lease_amount)}</span>
                    </Link>
                  ))}
                </div>
              )}
            </Card>

            <Card className="p-4 space-y-2 min-w-0">
              <h3 className="font-bold text-sm text-stone-900">{t('land.myVisitsAndEnquiries')}</h3>
              {!(searcher.scheduled_visits?.length || searcher.my_enquiries?.length) ? (
                <Empty>{t('common.none')}</Empty>
              ) : (
                <div className="divide-y divide-stone-100 text-xs">
                  {(searcher.scheduled_visits || []).slice(0, 3).map((v) => (
                    <div key={v.id} className="py-2 flex items-center justify-between gap-2">
                      <span className="truncate">📅 {v.listing_title} · {date(v.preferred_date)}</span>
                      <Badge tone={v.status === 'confirmed' ? 'green' : 'amber'}>{v.status}</Badge>
                    </div>
                  ))}
                  {(searcher.my_enquiries || []).slice(0, 3).map((e) => (
                    <div key={e.id} className="py-2 flex items-center justify-between gap-2">
                      <span className="truncate">✉️ {e.listing_title}</span>
                      <Badge tone={e.status === 'accepted' ? 'green' : 'stone'}>{e.status}</Badge>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}
    </section>
  )
}
