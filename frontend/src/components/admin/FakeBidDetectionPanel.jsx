import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Bar } from 'react-chartjs-2'
import { api } from '../../lib/api'
import { cropName } from '../../lib/crops'
import { C, baseScales } from '../../lib/chartTheme'
import { dateTime, num, rupees } from '../../lib/format'
import { Badge, Button, Card, Empty, ErrorBox, Field, inputCls, Modal, Stat, Success } from '../ui'

const STATUS_KEYS = ['Suspicious', 'Under Review', 'Verified', 'Normal']
const STATUS_TONE = {
  Normal: 'green',
  Suspicious: 'red',
  'Under Review': 'sky',
  Verified: 'violet',
}

/**
 * Isolated Admin Dashboard panel for AI-Based Fake-Bid Detection.
 * Combines live IsolationForest + 6-rule behavioural signals with admin
 * verification workflows (Normal / Suspicious / Under Review / Verified).
 */
export default function FakeBidDetectionPanel({ onError }) {
  const { t } = useTranslation()
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState('ALL')
  const [reviewing, setReviewing] = useState(null)
  const [reviewStatus, setReviewStatus] = useState('Under Review')
  const [reviewNote, setReviewNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState(null)
  const [localError, setLocalError] = useState(null)

  const [simResult, setSimResult] = useState(null)
  const [simLoading, setSimLoading] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setLocalError(null)
    try {
      const res = await api('/fake-bid/overview')
      setData(res)
    } catch (e) {
      setLocalError(e)
      onError?.(e)
    } finally {
      setLoading(false)
    }
  }, [onError])

  useEffect(() => { load() }, [load])

  const openReview = (rec) => {
    setReviewing(rec)
    setReviewStatus(rec.status || 'Under Review')
    setReviewNote(rec.admin_note || '')
    setMsg(null)
    setLocalError(null)
  }

  const submitReview = async (e) => {
    e.preventDefault()
    if (!reviewing) return
    setSaving(true)
    setLocalError(null)
    try {
      await api('/fake-bid/review', {
        method: 'POST',
        body: {
          listing_id: reviewing.listing_id,
          buyer_id: reviewing.buyer_id,
          status: reviewStatus,
          admin_note: reviewNote.trim() || null,
        },
      })
      setMsg(t('fakeBid.reviewSaved'))
      setReviewing(null)
      await load()
    } catch (err) {
      setLocalError(err)
    } finally {
      setSaving(false)
    }
  }

  const runDemoScenario = async (kind) => {
    setSimLoading(true)
    setLocalError(null)
    try {
      const body = kind === 'suspicious'
        ? {
            crop_id: 'tomato',
            quantity: 100,
            unit: 'kg',
            min_price: 1800,
            expected_price: 2200,
            bids: [
              { buyer_name: 'Buyer A', price: 2100 },
              { buyer_name: 'Buyer B', price: 3500 },
              { buyer_name: 'Buyer C', price: 3600 },
            ],
          }
        : {
            crop_id: 'tomato',
            quantity: 100,
            unit: 'kg',
            min_price: 1800,
            expected_price: 2200,
            bids: [
              { buyer_name: 'Buyer A', price: 2000 },
              { buyer_name: 'Buyer B', price: 2120 },
              { buyer_name: 'Buyer C', price: 2210 },
            ],
          }
      setSimResult(await api('/fake-bid/simulate', { method: 'POST', body }))
    } catch (err) {
      setLocalError(err)
    } finally {
      setSimLoading(false)
    }
  }

  const summary = data?.summary || {}
  const records = data?.records || []

  const filtered = useMemo(() => {
    if (filter === 'ALERTS') return data?.alerts || []
    if (filter === 'ALL') return records
    return records.filter((r) => r.status === filter)
  }, [data, records, filter])

  const chartData = useMemo(() => ({
    labels: [
      t('fakeBid.status_Normal'),
      t('fakeBid.status_Suspicious'),
      t('fakeBid.status_Under_Review'),
      t('fakeBid.status_Verified'),
    ],
    datasets: [{
      label: t('fakeBid.bidsCount'),
      data: [
        summary.normal_bids || 0,
        summary.suspicious_bids || 0,
        summary.under_review_count || 0,
        summary.verified_count || 0,
      ],
      backgroundColor: [C.series1, '#dc2626', '#0284c7', '#059669'],
      borderRadius: 8,
    }],
  }), [summary, t])

  return (
    <div className="space-y-5 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-stone-900">{t('fakeBid.adminHeading')}</h2>
          <p className="text-xs text-stone-500">
            {summary.detection_method || t('fakeBid.engineDesc')} · {t('fakeBid.advisoryOnly')}
          </p>
        </div>
        <Button size="sm" variant="secondary" loading={loading} onClick={load}>
          {t('fakeBid.rescan')}
        </Button>
      </div>

      <Success>{msg}</Success>
      <ErrorBox error={localError} />

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label={t('fakeBid.totalAnalysed')} value={num(summary.total_bids_analyzed || 0)} tone="stone" />
        <Stat label={t('fakeBid.normalBids')} value={num(summary.normal_bids || 0)} tone="green" />
        <Stat label={t('fakeBid.suspiciousBids')} value={num(summary.suspicious_bids || 0)} tone="amber" sub={`${num(summary.flagged_auctions || 0)} ${t('fakeBid.auctionsFlagged')}`} />
        <Stat
          label={t('fakeBid.reviewProgress')}
          value={`${num(summary.under_review_count || 0)} / ${num(summary.verified_count || 0)}`}
          tone="sky"
          sub={`${t('fakeBid.status_Under_Review')} / ${t('fakeBid.status_Verified')}`}
        />
      </div>

      {/* Distribution Chart & Detection Parameters Overview */}
      <div className="grid lg:grid-cols-5 gap-4">
        <Card className="p-4 lg:col-span-3 min-w-0">
          <h3 className="font-bold text-sm text-stone-900 mb-2">{t('fakeBid.chartTitle')}</h3>
          <div className="h-44">
            <Bar
              data={chartData}
              options={{
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { display: false } },
                scales: baseScales((v) => String(Math.round(v))),
              }}
            />
          </div>
        </Card>

        <Card className="p-4 lg:col-span-2 space-y-2.5 min-w-0">
          <h3 className="font-bold text-sm text-stone-900">{t('fakeBid.paramsHeading')}</h3>
          <ul className="text-xs text-stone-600 space-y-1 list-disc ps-4">
            <li>{t('fakeBid.param1')}</li>
            <li>{t('fakeBid.param2')}</li>
            <li>{t('fakeBid.param3')}</li>
            <li>{t('fakeBid.param4')}</li>
            <li>{t('fakeBid.param5')}</li>
            <li>{t('fakeBid.param6')}</li>
          </ul>
          <p className="text-[11px] text-stone-500 pt-1 border-t border-stone-100">
            {t('fakeBid.highBidSafeguard')}
          </p>
        </Card>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap gap-2">
        {[
          ['ALL', t('common.all')],
          ['ALERTS', t('fakeBid.alertsOnly')],
          ...STATUS_KEYS.map((s) => [s, t(`fakeBid.status_${s.replace(/\s+/g, '_')}`)]),
        ].map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setFilter(k)}
            className={`px-3 py-1.5 rounded-full border text-xs font-semibold transition ${
              filter === k ? 'bg-green-800 text-white border-green-800' : 'bg-white border-stone-300 text-stone-700 hover:bg-stone-50'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Analyzed Bids & Alerts Table */}
      <Card className="overflow-x-auto min-w-0">
        {filtered.length === 0 ? (
          <Empty>{t('fakeBid.noRecords')}</Empty>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-xs text-stone-500">
              <tr>
                <th className="text-start px-4 py-2.5">{t('fakeBid.colAuction')}</th>
                <th className="text-start px-4 py-2.5">{t('fakeBid.colBuyer')}</th>
                <th className="text-end px-4 py-2.5">{t('fakeBid.colBid')}</th>
                <th className="text-start px-4 py-2.5">{t('fakeBid.colReasons')}</th>
                <th className="text-start px-4 py-2.5">{t('fakeBid.colStatus')}</th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => (
                <tr key={`${r.listing_id}-${r.buyer_id}`} className="border-t border-stone-100 align-top">
                  <td className="px-4 py-3">
                    <Link className="font-semibold text-green-800 hover:underline" to={`/listing/${r.listing_id}`}>
                      {cropName(r.crop_id)} · {num(r.listing_quantity)} {r.listing_unit}
                    </Link>
                    <div className="ref text-[11px] text-stone-500 mt-0.5" title={r.listing_id}>
                      {t('fakeBid.auctionId')}: {r.listing_id.slice(0, 8)}…
                    </div>
                    <div className="text-xs text-stone-500">
                      {t('farmer.minPrice')}: {rupees(r.min_price)} · Exp: {rupees(r.expected_price)}
                    </div>
                  </td>

                  <td className="px-4 py-3">
                    <div className="font-semibold text-stone-900">{r.buyer_name}</div>
                    <div className="ref text-[11px] text-stone-500" title={r.buyer_id}>
                      {t('fakeBid.buyerId')}: {r.buyer_id.slice(0, 8)}…
                    </div>
                    <div className="text-xs text-stone-500 mt-0.5">
                      W: {r.metrics?.withdraw_count || 0} · Uncomp: {r.metrics?.uncompleted_tx || 0}
                    </div>
                  </td>

                  <td className="px-4 py-3 text-end whitespace-nowrap">
                    <div className="font-bold tabular-nums">{rupees(r.price_per_unit)}/{r.listing_unit}</div>
                    <div className="text-xs text-stone-500 tabular-nums">{rupees(r.total_amount)}</div>
                    <div className="text-[11px] text-stone-500 mt-0.5">
                      ML {Math.round(r.ml_anomaly_score)}/100 · Risk {r.risk_score}/100
                    </div>
                  </td>

                  <td className="px-4 py-3 max-w-sm">
                    {r.reasons?.length ? (
                      <ul className="text-xs text-stone-700 space-y-1">
                        {r.reasons.map((rs, idx) => (
                          <li key={`${rs.code}-${idx}`}>
                            <b className="text-stone-900">{rs.label}:</b> {rs.detail}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <span className="text-xs text-stone-500">{r.reason_summary}</span>
                    )}
                    {r.admin_note && (
                      <div className="mt-1.5 text-xs text-sky-900 bg-sky-50 border border-sky-200 rounded-lg px-2 py-1">
                        <b>Note:</b> {r.admin_note}
                      </div>
                    )}
                  </td>

                  <td className="px-4 py-3 whitespace-nowrap">
                    <Badge tone={STATUS_TONE[r.status] || 'stone'}>
                      {t(`fakeBid.status_${r.status.replace(/\s+/g, '_')}`)}
                    </Badge>
                    {r.reviewed_at && (
                      <div className="ref text-[11px] text-stone-400 mt-1">{dateTime(r.reviewed_at)}</div>
                    )}
                  </td>

                  <td className="px-4 py-3 whitespace-nowrap text-end">
                    <Button size="sm" variant="secondary" onClick={() => openReview(r)}>
                      {t('fakeBid.reviewBtn')}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      {/* Scenario Tester (Dry-Run Evaluator for Admin Verification) */}
      <Card className="p-4 space-y-3 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-bold text-sm text-stone-900">{t('fakeBid.simTitle')}</h3>
            <p className="text-xs text-stone-500">{t('fakeBid.simSub')}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="amber" loading={simLoading} onClick={() => runDemoScenario('suspicious')}>
              {t('fakeBid.simSuspiciousBtn')}
            </Button>
            <Button size="sm" variant="secondary" loading={simLoading} onClick={() => runDemoScenario('normal')}>
              {t('fakeBid.simNormalBtn')}
            </Button>
          </div>
        </div>

        {simResult && (
          <div className="rounded-xl border border-stone-200 bg-stone-50/70 p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-stone-800">
                100 {simResult.records?.[0]?.listing_unit} {cropName(simResult.crop_id)} · {t('fakeBid.bidsAnalysedCount', { count: simResult.total_bids })}
              </span>
              <Badge tone={simResult.has_suspicious_activity ? 'amber' : 'green'}>
                {simResult.has_suspicious_activity
                  ? `${simResult.suspicious_bids} ${t('fakeBid.status_Suspicious')}`
                  : t('fakeBid.status_Normal')}
              </Badge>
            </div>
            <div className="grid sm:grid-cols-3 gap-2">
              {(simResult.records || []).map((rec) => (
                <div key={rec.buyer_id} className="rounded-lg border border-stone-200 bg-white p-2.5 text-xs space-y-1">
                  <div className="flex items-center justify-between gap-1">
                    <b>{rec.buyer_name}</b>
                    <Badge tone={STATUS_TONE[rec.status] || 'stone'}>{t(`fakeBid.status_${rec.status.replace(/\s+/g, '_')}`)}</Badge>
                  </div>
                  <div className="tabular-nums font-semibold text-stone-900">{rupees(rec.price_per_unit)} · Risk {rec.risk_score}/100 (ML {Math.round(rec.ml_anomaly_score)})</div>
                  {rec.reasons?.length > 0 && (
                    <div className="text-stone-600">{rec.reasons.map((r) => r.label).join(' · ')}</div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </Card>

      {/* Admin Review Modal */}
      <Modal open={!!reviewing} onClose={() => setReviewing(null)} title={t('fakeBid.reviewModalTitle')}>
        {reviewing && (
          <form onSubmit={submitReview} className="space-y-4">
            <div className="text-xs text-stone-600 space-y-1 rounded-xl bg-stone-50 border border-stone-200 p-3">
              <div><b>{t('deal.buyer')}:</b> {reviewing.buyer_name} (<span className="ref">{reviewing.buyer_id}</span>)</div>
              <div><b>{t('fakeBid.auctionId')}:</b> <span className="ref">{reviewing.listing_id}</span> · {cropName(reviewing.crop_id)}</div>
              <div><b>{t('common.price')}:</b> {rupees(reviewing.price_per_unit)}/{reviewing.listing_unit} · Risk {reviewing.risk_score}/100</div>
              <div><b>{t('fakeBid.reasonHeading')}:</b> {reviewing.reason_summary}</div>
            </div>

            <Field label={t('fakeBid.colStatus')}>
              <select className={inputCls} value={reviewStatus} onChange={(e) => setReviewStatus(e.target.value)}>
                {STATUS_KEYS.map((s) => (
                  <option key={s} value={s}>{t(`fakeBid.status_${s.replace(/\s+/g, '_')}`)}</option>
                ))}
              </select>
            </Field>

            <Field label={t('fakeBid.reviewNote')}>
              <textarea
                rows={3}
                maxLength={1000}
                className={inputCls}
                value={reviewNote}
                onChange={(e) => setReviewNote(e.target.value)}
                placeholder={t('fakeBid.reviewNotePlaceholder')}
              />
            </Field>

            <p className="text-xs text-stone-500">{t('fakeBid.advisoryOnly')}</p>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setReviewing(null)}>{t('common.cancel')}</Button>
              <Button type="submit" loading={saving}>{t('common.save')}</Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  )
}
