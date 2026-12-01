import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { api } from '../lib/api'
import { useAuth } from '../context/AuthContext'
import { allCrops, CATEGORIES, cropName, searchCrops } from '../lib/crops'
import { date, rupees } from '../lib/format'
import { tMarketName, tStateName } from '../lib/dbText'
import { Badge, Button, Card, Empty, ErrorBox, Field, inputCls, Loading, PhotoBanner, Stat, Success } from '../components/ui'
import { MandiComparisonChart, PriceTrendChart } from '../components/indiaPrices/PriceCharts'

const PERIODS = ['daily', 'weekly', 'monthly']
const WINDOWS = [30, 90, 180, 365]

function signedRupees(val) {
  if (val === null || val === undefined) return '—'
  const n = Number(val)
  const prefix = n > 0 ? '+' : n < 0 ? '−' : ''
  return `${prefix}${rupees(Math.abs(n))}`
}

function pctLabel(val) {
  if (val === null || val === undefined) return '—'
  const n = Number(val)
  const arrow = n > 0 ? '▲ ' : n < 0 ? '▼ ' : ''
  return `${arrow}${Math.abs(n).toFixed(2)}%`
}

/**
 * Isolated Indian Agricultural Market Price Tracking System.
 * Preserves the full 1,253-crop catalogue and strictly renders verified API / saved DB prices.
 */
export default function IndiaPrices() {
  const { t, i18n } = useTranslation()
  const { session } = useAuth()          // refreshing from data.gov.in requires login (server-enforced too)

  const [query, setQuery] = useState('')
  const [catFilter, setCatFilter] = useState('')
  const [cropId, setCropId] = useState('tomato')
  const [stateFilter, setStateFilter] = useState('')
  const [districtFilter, setDistrictFilter] = useState('')
  const [marketFilter, setMarketFilter] = useState('')
  const [period, setPeriod] = useState('daily')
  const [days, setDays] = useState(180)

  const [statusInfo, setStatusInfo] = useState(null)
  const [catAvailability, setCatAvailability] = useState({})
  const [tracker, setTracker] = useState(null)
  const [loading, setLoading] = useState(true)
  const [syncing, setSyncing] = useState(false)
  const [syncMsg, setSyncMsg] = useState(null)
  const [error, setError] = useState(null)

  const refreshStatusAndAvailability = useCallback(() => {
    Promise.all([
      api('/india-prices/status').then(setStatusInfo).catch(() => {}),
      api('/india-prices/catalogue?only_with_prices=true&limit=250')
        .then((rows) => {
          const map = {}
          for (const r of rows || []) map[r.id] = r
          setCatAvailability(map)
        })
        .catch(() => {}),
    ])
  }, [])

  useEffect(() => {
    refreshStatusAndAvailability()
  }, [refreshStatusAndAvailability])

  const matchingCrops = useMemo(() => {
    const base = searchCrops(query, { category: catFilter || undefined })
    return base.slice(0, 60)
  }, [query, catFilter, i18n.language])

  const loadTracker = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams({
        crop_id: cropId,
        period,
        days: String(days),
      })
      if (stateFilter) qs.set('state', stateFilter)
      if (districtFilter) qs.set('district', districtFilter)
      if (marketFilter) qs.set('market', marketFilter)
      const data = await api(`/india-prices/tracker?${qs.toString()}`)
      setTracker(data)
    } catch (err) {
      setError(err)
    } finally {
      setLoading(false)
    }
  }, [cropId, stateFilter, districtFilter, marketFilter, period, days])

  useEffect(() => {
    loadTracker()
  }, [loadTracker])

  const selectCrop = (id) => {
    setCropId(id)
    setStateFilter('')
    setDistrictFilter('')
    setMarketFilter('')
    setSyncMsg(null)
  }

  const handleStateChange = (nextState) => {
    setStateFilter(nextState)
    setDistrictFilter('')
    setMarketFilter('')
  }

  const handleDistrictChange = (nextDistrict) => {
    setDistrictFilter(nextDistrict)
    setMarketFilter('')
  }

  const triggerSync = async () => {
    setSyncing(true)
    setError(null)
    setSyncMsg(null)
    try {
      const cropMeta = allCrops().find((c) => c.id === cropId)
      const res = await api('/india-prices/sync', {
        method: 'POST',
        body: {
          state: stateFilter,
          district: districtFilter,
          commodity: cropMeta?.name_en || '',
          limit: 500,
          force: true,
        },
      })
      setSyncMsg(res.message)
      refreshStatusAndAvailability()
      await loadTracker()
    } catch (err) {
      setError(err)
    } finally {
      setSyncing(false)
    }
  }

  const activeCropMeta = tracker?.crop || allCrops().find((c) => c.id === cropId)
  const summary = tracker?.summary
  const deltaTone = summary?.price_change > 0 ? 'green' : summary?.price_change < 0 ? 'red' : 'stone'
  const deltaColorCls = summary?.price_change > 0 ? 'text-green-800' : summary?.price_change < 0 ? 'text-red-700' : 'text-stone-800'

  return (
    <div className="space-y-5">
      <PhotoBanner
        image="/images/produce-market.png"
        label={t('indiaPrices.sourceLabel')}
        title={t('indiaPrices.title')}
        detail={t('indiaPrices.subtitle')}
        className="prices-banner"
        action={session ? (
          <Button variant="secondary" size="sm" loading={syncing} onClick={triggerSync}>{t('indiaPrices.syncBtn')}</Button>
        ) : (
          <Link to="/login" className="photo-banner-action">{t('indiaPrices.loginToSync')}</Link>
        )}
      />

      {statusInfo && !statusInfo.any_api_configured && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-950">
          <b>{t('indiaPrices.apiNoteTitle')}:</b> {t('indiaPrices.apiKeyMissingNote')}
        </div>
      )}

      {syncMsg && <Success>{syncMsg}</Success>}
      <ErrorBox error={error} />

      {/* Step 4 + Step 2: Existing 1,253-crop catalogue search + State / District / Mandi cascading selectors */}
      <Card className="p-4 sm:p-5 space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Field label={t('indiaPrices.searchCommodity')} className="lg:col-span-2">
            <input
              type="search"
              className={inputCls}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('indiaPrices.searchPlaceholder')}
            />
          </Field>
          <Field label={t('indiaPrices.category')}>
            <select className={inputCls} value={catFilter} onChange={(e) => setCatFilter(e.target.value)}>
              <option value="">{t('common.all')}</option>
              {CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>{t(`cropCat.${cat}`, { defaultValue: cat })}</option>
              ))}
            </select>
          </Field>
          <Field label={t('indiaPrices.timeRange')}>
            <select className={inputCls} value={days} onChange={(e) => setDays(Number(e.target.value))}>
              {WINDOWS.map((d) => (
                <option key={d} value={d}>{t('indiaPrices.lastDays', { count: d })}</option>
              ))}
            </select>
          </Field>
          <Field label={t('indiaPrices.timeframe')}>
            <div className="flex rounded-xl border border-stone-300 bg-stone-50 p-1 gap-1" role="tablist" aria-label={t('indiaPrices.timeframe')}>
              {PERIODS.map((p) => (
                <button
                  key={p}
                  type="button"
                  role="tab"
                  aria-selected={period === p}
                  onClick={() => setPeriod(p)}
                  className={`flex-1 py-1.5 px-2 rounded-lg text-xs font-semibold transition ${
                    period === p ? 'bg-green-800 text-white shadow-sm' : 'text-stone-700 hover:bg-white'
                  }`}
                >
                  {t(`indiaPrices.period_${p}`)}
                </button>
              ))}
            </div>
          </Field>
        </div>

        {/* Preserve exact agricultural catalogue entries as clickable chips */}
        <div>
          <div className="flex items-center justify-between text-xs text-stone-500 mb-2">
            <span>{t('indiaPrices.catalogueLabel', { count: allCrops().length })}</span>
            {activeCropMeta && (
              <span className="font-semibold text-stone-800">
                {cropName(activeCropMeta.id)}
                {cropName(activeCropMeta.id) !== activeCropMeta.name_en ? ` (${activeCropMeta.name_en})` : ''}
              </span>
            )}
          </div>
          <div className="flex flex-wrap gap-2 max-h-32 overflow-y-auto pb-1" role="listbox" aria-label={t('indiaPrices.searchCommodity')}>
            {matchingCrops.length === 0 ? (
              <span className="text-sm text-stone-500 py-1">{t('listing.noCropMatch')}</span>
            ) : matchingCrops.map((c) => {
              const selected = cropId === c.id
              const live = catAvailability[c.id]
              const displayName = cropName(c.id)
              return (
                <button
                  key={c.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => selectCrop(c.id)}
                  className={`px-3 py-1.5 rounded-full border text-sm whitespace-nowrap inline-flex items-center gap-1.5 transition ${
                    selected
                      ? 'bg-green-800 text-white border-green-800 font-semibold'
                      : 'bg-white text-stone-800 border-stone-300 hover:border-green-700'
                  }`}
                >
                  <span>{displayName}</span>
                  {displayName !== c.name_en && (
                    <span className={`text-[11px] ${selected ? 'text-green-100' : 'text-stone-400'}`}>({c.name_en})</span>
                  )}
                  {live?.has_real_price && (
                    <span className={`w-2 h-2 rounded-full ${selected ? 'bg-amber-300' : 'bg-green-600'}`} aria-label="Live data saved" />
                  )}
                </button>
              )
            })}
          </div>
        </div>

        {/* Cascading State -> District -> Mandi selectors */}
        <div className="grid gap-3 sm:grid-cols-3 pt-2 border-t border-stone-100">
          <Field label={t('common.state')}>
            <select
              className={inputCls}
              value={stateFilter}
              onChange={(e) => handleStateChange(e.target.value)}
              disabled={!tracker?.filters?.states?.length}
            >
              <option value="">{t('indiaPrices.allStates')}</option>
              {(tracker?.filters?.states || []).map((s) => (
                <option key={s} value={s}>{tStateName(s)}</option>
              ))}
            </select>
          </Field>
          <Field label={t('profile.district')}>
            <select
              className={inputCls}
              value={districtFilter}
              onChange={(e) => handleDistrictChange(e.target.value)}
              disabled={!tracker?.filters?.districts?.length}
            >
              <option value="">{t('indiaPrices.allDistricts')}</option>
              {(tracker?.filters?.districts || []).map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
          </Field>
          <Field label={t('indiaPrices.mandi')}>
            <select
              className={inputCls}
              value={marketFilter}
              onChange={(e) => setMarketFilter(e.target.value)}
              disabled={!tracker?.filters?.markets?.length}
            >
              <option value="">{t('indiaPrices.allMandis')}</option>
              {(tracker?.filters?.markets || []).map((m) => (
                <option key={m} value={m}>{tMarketName(m)}</option>
              ))}
            </select>
          </Field>
        </div>
      </Card>

      {loading ? (
        <Loading />
      ) : !tracker?.available ? (
        <Card className="p-8 text-center space-y-3">
          <Badge tone="stone">{t('indiaPrices.unavailable')}</Badge>
          <h2 className="text-xl font-bold text-stone-900">
            {activeCropMeta ? activeCropMeta.name_en : cropId}: {t('indiaPrices.unavailable')}
          </h2>
          <p className="text-sm text-stone-600 max-w-xl mx-auto">
            {statusInfo?.any_api_configured ? t('indiaPrices.unavailableSubConfigured') : t('indiaPrices.unavailableSubNoKey')}
          </p>
        </Card>
      ) : (
        <>
          {summary?.latest_date && (Date.now() - new Date(summary.latest_date).getTime()) / 86400000 > 14 && (
            <div role="note" className="rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-950">
              <b>{t('indiaPrices.delayedTitle', { date: date(summary.latest_date) })}</b>{' '}
              {t('indiaPrices.delayedBody')}
            </div>
          )}
          {/* Current, Min, Max, Modal, Previous, Price Change & % Change KPI strip */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <Stat
              label={t('indiaPrices.currentModal')}
              value={rupees(summary.modal_price)}
              sub={`${date(summary.latest_date)} · / ${t('common.quintal')}`}
              tone="green"
            />
            <Stat
              label={t('indiaPrices.minPrice')}
              value={rupees(summary.min_price)}
              sub={t('indiaPrices.perQuintal')}
              tone="sky"
            />
            <Stat
              label={t('indiaPrices.maxPrice')}
              value={rupees(summary.max_price)}
              sub={t('indiaPrices.perQuintal')}
              tone="amber"
            />
            <Stat
              label={t('indiaPrices.previousPrice')}
              value={summary.previous_price !== null ? rupees(summary.previous_price) : '—'}
              sub={summary.previous_date ? date(summary.previous_date) : t('indiaPrices.noPriorDay')}
              tone="stone"
            />
            <Stat
              label={t('indiaPrices.priceChange')}
              value={<span className={deltaColorCls}>{signedRupees(summary.price_change)}</span>}
              sub={t('indiaPrices.vsPrevious')}
              tone={deltaTone === 'green' ? 'green' : deltaTone === 'red' ? 'amber' : 'stone'}
            />
            <Stat
              label={t('indiaPrices.pctChange')}
              value={<span className={deltaColorCls}>{pctLabel(summary.pct_change)}</span>}
              sub={t('indiaPrices.marketsTracked', { count: summary.markets_count })}
              tone={deltaTone === 'green' ? 'green' : deltaTone === 'red' ? 'amber' : 'stone'}
            />
          </div>

          {/* Interactive Charts */}
          <div className="grid lg:grid-cols-2 gap-5">
            <PriceTrendChart series={tracker.series || []} period={period} />
            <MandiComparisonChart comparison={tracker.comparison || []} />
          </div>

          {/* Mandi Records Table */}
          <Card>
            <div className="px-5 pt-4 pb-2 flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-bold text-stone-900">{t('indiaPrices.mandiTableTitle')}</h2>
              <span className="ref text-xs text-stone-500">{date(summary.latest_date)}</span>
            </div>
            {(!tracker.records || tracker.records.length === 0) ? (
              <Empty>{t('indiaPrices.unavailable')}</Empty>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-xs text-stone-500 border-b border-stone-200">
                    <tr>
                      <th className="text-start px-5 py-2.5">{t('indiaPrices.mandi')}</th>
                      <th className="text-start px-2">{t('indiaPrices.varietyGrade')}</th>
                      <th className="text-end px-2">{t('indiaPrices.minPrice')}</th>
                      <th className="text-end px-2">{t('indiaPrices.maxPrice')}</th>
                      <th className="text-end px-2">{t('indiaPrices.modalPrice')}</th>
                      <th className="text-end px-2">{t('indiaPrices.previousPrice')}</th>
                      <th className="text-end px-2">{t('indiaPrices.changeCol')}</th>
                      <th className="text-start px-5">{t('indiaPrices.sourceCol')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tracker.records.map((r, i) => {
                      const cls = r.price_change > 0 ? 'text-green-700' : r.price_change < 0 ? 'text-red-700' : 'text-stone-500'
                      return (
                        <tr key={`${r.market}-${r.variety}-${i}`} className="border-t border-stone-100">
                          <td className="px-5 py-2.5">
                            <div className="font-semibold text-stone-900">{tMarketName(r.market)}</div>
                            <div className="text-xs text-stone-500">{r.district}, {tStateName(r.state)}</div>
                          </td>
                          <td className="px-2 text-xs text-stone-600">
                            {[r.variety, r.grade].filter(Boolean).join(' · ') || '—'}
                          </td>
                          <td className="px-2 text-end tabular-nums">{rupees(r.min_price)}</td>
                          <td className="px-2 text-end tabular-nums">{rupees(r.max_price)}</td>
                          <td className="px-2 text-end font-bold tabular-nums text-green-900">{rupees(r.modal_price)}</td>
                          <td className="px-2 text-end tabular-nums text-stone-600">
                            {r.previous_price !== null ? rupees(r.previous_price) : '—'}
                          </td>
                          <td className={`px-2 text-end tabular-nums font-medium ${cls}`}>
                            <div>{signedRupees(r.price_change)}</div>
                            <div className="text-[11px]">{pctLabel(r.pct_change)}</div>
                          </td>
                          <td className="px-5">
                            <Badge tone="stone">{r.source === 'ceda' ? 'CEDA' : 'data.gov.in'}</Badge>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {tracker.attributions?.length > 0 && (
            <p className="text-xs text-stone-500">
              {t('indiaPrices.sourceLabel')}: {tracker.attributions.join(' · ')}
            </p>
          )}
        </>
      )}
    </div>
  )
}
