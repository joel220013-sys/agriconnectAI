import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../lib/api'
import { rupees } from '../../lib/format'
import { Badge, Card } from '../ui'

const STATUS_TONE = {
  Normal: 'green',
  Suspicious: 'red',
  'Under Review': 'sky',
  Verified: 'green',
}

/**
 * Isolated advisory AI Fake-Bid Alert widget for ListingDetail.
 * Displays non-punitive verification alerts for unusual bidding behaviour
 * without modifying the live bidding flow or blocking buyers.
 */
export default function FakeBidAlertPanel({ listingId, isAuthenticated, refreshKey, unit }) {
  const { t } = useTranslation()
  const [data, setData] = useState(null)

  useEffect(() => {
    if (!isAuthenticated || !listingId) return
    let active = true
    api(`/fake-bid/listing/${listingId}`)
      .then((res) => { if (active) setData(res) })
      .catch(() => { /* silently fail when offline so existing page stays uninterrupted */ })
    return () => { active = false }
  }, [listingId, isAuthenticated, refreshKey])

  if (!isAuthenticated || !data || data.total_bids === 0) return null

  const activeAlerts = (data.alerts || []).filter((a) => ['Suspicious', 'Under Review', 'Verified'].includes(a.status))

  if (activeAlerts.length === 0) {
    return (
      <div className="rounded-xl border border-green-200 bg-green-50/70 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-green-900">
        <span className="font-semibold flex items-center gap-2">
          <Badge tone="green">{t('fakeBid.status_Normal')}</Badge>
          {t('fakeBid.auctionNormalNote')}
        </span>
        <span className="text-stone-500">
          {t('fakeBid.bidsAnalysedCount', { count: data.total_bids })} · {t('fakeBid.mlShortLabel')}
        </span>
      </div>
    )
  }

  const hasOpenAlert = activeAlerts.some((a) => ['Suspicious', 'Under Review'].includes(a.status))

  return (
    <Card
      role="region"
      aria-label={t('fakeBid.alertTitle')}
      className={`p-5 space-y-3 min-w-0 border ${hasOpenAlert ? 'border-amber-300 bg-amber-50/60' : 'border-green-200 bg-green-50/40'}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-bold text-stone-900 flex items-center gap-2 flex-wrap">
            <span>{t('fakeBid.alertTitle')}</span>
            <Badge tone={hasOpenAlert ? 'amber' : 'green'}>
              {hasOpenAlert ? t('fakeBid.status_Suspicious') : t('fakeBid.status_Verified')}
            </Badge>
          </h2>
          <p className="text-xs text-stone-600 mt-0.5">{t('fakeBid.advisoryOnly')}</p>
        </div>
        <div className="text-xs text-stone-500 ref">
          {t('fakeBid.auctionId')}: {data.listing_id.slice(0, 8)}…
        </div>
      </div>

      <div className="space-y-2.5">
        {activeAlerts.map((a) => (
          <div key={`${a.listing_id}-${a.buyer_id}`} className="rounded-xl border border-amber-200 bg-white p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <Badge tone={STATUS_TONE[a.status] || 'amber'}>{t(`fakeBid.status_${a.status.replace(/\s+/g, '_')}`)}</Badge>
                <span className="font-semibold text-stone-900 truncate">{a.buyer_name}</span>
                <span className="ref text-xs text-stone-500" title={a.buyer_id}>
                  {t('fakeBid.buyerId')}: {a.buyer_id.slice(0, 8)}…
                </span>
              </div>
              <div className="text-xs font-semibold tabular-nums text-stone-700">
                {rupees(a.price_per_unit)}/{unit || a.listing_unit} · ML {Math.round(a.ml_anomaly_score)}/100
              </div>
            </div>

            <div className="text-xs text-stone-700 space-y-1">
              <div className="font-semibold text-stone-600">{t('fakeBid.reasonHeading')}:</div>
              <ul className="list-disc ps-4 space-y-0.5">
                {(a.reasons || []).map((r, idx) => (
                  <li key={`${r.code}-${idx}`}>
                    <span className="font-semibold">{r.label}:</span> {r.detail}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        ))}
      </div>
    </Card>
  )
}
