import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { tMarketName, tStateName } from '../lib/dbText'
import { Line } from 'react-chartjs-2'
import { MapContainer, TileLayer, CircleMarker, Tooltip as MapTip } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import { api } from '../lib/api'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { Badge, Button, Card, ErrorBox, Field, inputCls, Loading, PhotoBanner, Stat } from '../components/ui'
import { date, rupees, num } from '../lib/format'
import { C, baseScales, lineInteraction } from '../lib/chartTheme'
import { cropName } from '../lib/crops'

const DEMAND_TONE = { strong: 'green', weak: 'red', steady: 'stone', unknown: 'stone' }
// sequential forest-moss ramp (light -> dark = low -> high price)
const SEQ = ['#d8e6da', '#b0cfb5', '#7fb08a', '#4c8a5e', '#2a6744', '#1b3d31']

/** Module 8 — AI market intelligence dashboard. */
export default function Market() {
  const { t } = useTranslation()
  const { profile } = useAuth() || {}
  const [crops, setCrops] = useState([])
  const [crop, setCrop] = useState(profile?.farmer?.crops?.[0] || 'tomato')
  const [ins, setIns] = useState(null)
  const [hist, setHist] = useState([])
  const [fc, setFc] = useState(null)
  const [tradeStats, setTradeStats] = useState([])
  const [error, setError] = useState(null)

  useEffect(() => { api('/market/crops').then(setCrops).catch(setError) }, [])
  useEffect(() => {
    setIns(null); setError(null)
    Promise.all([
      api(`/market/insights?crop=${crop}`),
      api(`/market/history?crop=${crop}&days=120`),
      api(`/market/forecast?crop=${crop}`),
      supabase.rpc('platform_trade_stats', { p_crop_id: crop, p_days: 90 }).then((r) => r.data || []).catch(() => []),
    ])
      .then(([a, b, c, ts]) => { setIns(a); setHist(b); setFc(c); setTradeStats(ts) }).catch(setError)
  }, [crop])

  const best = ins?.markets?.[0]
  const avg30 = useMemo(() => {
    const xs = ins?.markets?.map((m) => m.change_30d_pct).filter((x) => x !== null) || []
    return xs.length ? xs.reduce((a, b) => a + Number(b), 0) / xs.length : null
  }, [ins])

  return (
    <div className="space-y-5">
      <PhotoBanner image="/images/produce-market.png" label={t('landing.featuresEyebrow')} title={t('market.title')} className="market-banner" />
      <ErrorBox error={error} />
      {/* phones: one dropdown instead of many rows of crop buttons */}
      <label className="sm:hidden block">
        <span className="block text-sm font-medium text-stone-700 mb-1">{t('market.selectCrop')}</span>
        <select className={inputCls} value={crop} onChange={(e) => setCrop(e.target.value)}>
          {crops.map((c) => <option key={c.id} value={c.id}>{cropName(c.id)}</option>)}
        </select>
      </label>
      <div className="hidden sm:flex gap-2 flex-wrap" role="tablist" aria-label={t('market.selectCrop')}>
        {crops.map((c) => (
          <button key={c.id} role="tab" aria-selected={crop === c.id} onClick={() => setCrop(c.id)}
            className={`px-3 py-2 rounded-full border whitespace-nowrap font-medium ${crop === c.id ? 'bg-green-700 text-white border-green-700' : 'bg-white border-stone-300'}`}>
            {cropName(c.id)}
          </button>
        ))}
      </div>

      {!ins ? <Loading /> : (
        <>
          {ins.data_source !== 'real' && (
            <div role="note" className="rounded-2xl border-2 border-amber-300 bg-amber-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="font-bold text-amber-950">{t('market.simulatedTitle')}</div>
                <p className="text-sm text-amber-900">{t(ins.data_source === 'mixed' ? 'market.mixedBody' : 'market.simulatedBody')}</p>
              </div>
              <Link to="/india-prices" className="shrink-0 rounded-xl bg-amber-900 text-white text-sm font-semibold px-4 py-2 hover:bg-amber-950">{t('market.seeRealPrices')}</Link>
            </div>
          )}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Stat label={t('market.avg')} value={rupees(ins.average_price)} sub={`/ ${t('common.quintal')}`} />
            <Stat label={t('market.best')} value={rupees(best?.modal_price)} sub={tMarketName(best?.market)} tone="amber" />
            <Stat label={t('market.trend30')} value={avg30 === null ? '—' : `${avg30 > 0 ? '+' : ''}${avg30.toFixed(1)}%`} tone="sky" />
            <Stat label={t('market.forecast')} tone="stone"
              value={fc?.trend ? `${fc.trend.change_pct > 0 ? '+' : ''}${fc.trend.change_pct}%` : '—'}
              sub={fc?.trend ? `${t(`market.${fc.trend.direction}`)} → ${rupees(fc.trend.in_14_days)}` : null} />
          </div>

          <PriceChart hist={hist} fc={fc} simulated={ins.data_source !== 'real'} />
          <Recommend crop={crop} />

          <div className="grid lg:grid-cols-2 gap-5">
            <Card>
              <h2 className="font-bold px-5 pt-4 pb-2">{t('market.markets')}</h2>
              <div className="overflow-x-auto max-h-[420px]">
                <table className="w-full text-sm">
                  <thead className="text-xs text-stone-500 sticky top-0 bg-white"><tr>
                    <th className="text-start px-5 py-2">{t('market.mandiCol')}</th><th className="text-end px-2">{t('common.price')}</th>
                    <th className="text-end px-2">7d</th><th className="text-end px-2">30d</th><th className="text-start px-5">{t('market.demand')}</th></tr></thead>
                  <tbody>
                    {ins.markets.map((m) => (
                      <tr key={m.market_id} className="border-t border-stone-100">
                        <td className="px-5 py-2"><div className="font-semibold">{tMarketName(m.market)}</div><div className="text-xs text-stone-500">{tStateName(m.state)}</div></td>
                        <td className="px-2 text-end font-bold tabular-nums">{rupees(m.modal_price)}</td>
                        <Pct v={m.change_7d_pct} /><Pct v={m.change_30d_pct} />
                        <td className="px-5"><Badge tone={DEMAND_TONE[m.demand_signal]}>{t(`market.demand_${m.demand_signal}`)}</Badge></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
            <MandiMap markets={ins.markets} />
          </div>
          {tradeStats.length > 0 && <PlatformBidStats rows={tradeStats} />}
          <p className="text-xs text-stone-500">{t('market.modelNote')} {t('market.dataNote')}</p>
        </>
      )}
    </div>
  )
}

function Pct({ v }) {
  if (v === null || v === undefined) return <td className="px-2 text-end text-stone-400">—</td>
  const n = Number(v)
  return <td className={`px-2 text-end tabular-nums ${n > 0 ? 'text-green-700' : n < 0 ? 'text-red-700' : ''}`}>{n > 0 ? '▲' : n < 0 ? '▼' : ''}{Math.abs(n)}%</td>
}

/** One series (all-India average modal price): solid = history, dashed = forecast, band = 95% range. */
function PriceChart({ hist, fc, simulated }) {
  const { t } = useTranslation()
  const f = fc?.forecast || []
  const labels = [...hist.map((h) => h.date), ...f.map((x) => x.date)]
  const pad = (arr, before) => [...Array(before).fill(null), ...arr]
  const last = hist.at(-1)?.price
  const data = {
    labels: labels.map((d) => date(d)),
    datasets: [
      { label: t('market.history'), data: [...hist.map((h) => h.price), ...Array(f.length).fill(null)], borderColor: C.series1, backgroundColor: C.series1 },
      // the forecast continues the same series from the last real point
      { label: t('market.forecast'), data: pad([last, ...f.map((x) => x.price)], hist.length - 1), borderColor: C.series1, borderDash: [6, 4], backgroundColor: C.series1 },
      { label: 'high', data: pad([last, ...f.map((x) => x.high)], hist.length - 1), borderWidth: 0, pointHitRadius: 0, fill: '+1', backgroundColor: C.series1Soft },
      { label: 'low', data: pad([last, ...f.map((x) => x.low)], hist.length - 1), borderWidth: 0, pointHitRadius: 0, fill: false },
    ],
  }
  return (
    <Card className="p-5">
      <h2 className="font-bold flex flex-wrap items-center gap-2">{t('market.history')}
        {simulated && <Badge tone="amber">{t('market.simulatedTag')}</Badge>}</h2>
      <p className="text-xs text-stone-500 mb-3">
        <span className="inline-block w-4 h-0.5 align-middle me-1" style={{ background: C.series1 }} />{t('common.price')} ·{' '}
        <span className="inline-block w-4 border-t-2 border-dashed align-middle me-1" style={{ borderColor: C.series1 }} />{t('market.forecast')} ·{' '}
        <span className="inline-block w-4 h-2 align-middle me-1" style={{ background: C.series1Soft }} />95%
      </p>
      <div className="h-72">
        <Line data={data} options={{
          interaction: lineInteraction, scales: baseScales((v) => rupees(v)),
          plugins: { tooltip: { filter: (i) => i.datasetIndex < 2 && i.parsed.y !== null,
            callbacks: { label: (c) => `${c.dataset.label}: ${rupees(c.parsed.y)}` } } },
        }} />
      </div>
    </Card>
  )
}

function Recommend({ crop }) {
  const { t } = useTranslation()
  const { profile } = useAuth() || {}
  const [qty, setQty] = useState(10)
  const [loc, setLoc] = useState(profile?.farmer?.lat ? { lat: profile.farmer.lat, lng: profile.farmer.lng } : null)
  const [res, setRes] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const run = async () => {
    setBusy(true); setError(null)
    try {
      const q = new URLSearchParams({ crop, quantity: qty, unit: 'quintal', ...(loc || {}) })
      setRes(await api(`/market/recommend?${q}`))
    } catch (e) { setError(e) } finally { setBusy(false) }
  }
  useEffect(() => { setRes(null) }, [crop])

  return (
    <Card className="p-5 space-y-3">
      <h2 className="font-bold">{t('market.recommend')}</h2>
      <div className="flex flex-wrap gap-3 items-end">
        <Field label={`${t('market.quantity')} (${t('common.quintal')})`}><input className={`${inputCls} w-32`} type="number" min="1" value={qty} onChange={(e) => setQty(e.target.value)} /></Field>
        {!loc && <Button variant="secondary" onClick={() => navigator.geolocation?.getCurrentPosition((p) => setLoc({ lat: p.coords.latitude, lng: p.coords.longitude }), (e) => setError(e))}> {t('profile.useGps')}</Button>}
        <Button onClick={run} loading={busy}> {t('market.recommend')}</Button>
      </div>
      <ErrorBox error={error} />
      {res && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-xs text-stone-500"><tr>
              <th className="text-start py-2">{t('market.mandiCol')}</th><th className="text-end px-2">{t('common.price')}</th><th className="text-end px-2">{t('market.distance')}</th>
              <th className="text-end px-2">{t('market.transport')}</th><th className="text-end px-2">{t('market.deduction')}</th><th className="text-end px-2">{t('market.net')}</th></tr></thead>
            <tbody>
              {res.recommendations.map((r, i) => (
                <tr key={r.market_id} className={`border-t border-stone-100 ${i === 0 ? 'bg-green-50 font-semibold' : ''}`}>
                  <td className="py-2">{i === 0 && ' '}{tMarketName(r.market)}<div className="text-xs text-stone-500 font-normal">{tStateName(r.state)}</div></td>
                  <td className="px-2 text-end tabular-nums">{rupees(r.modal_price)}</td>
                  <td className="px-2 text-end tabular-nums">{r.distance_km === null ? '—' : `${num(r.distance_km)} km`}</td>
                  <td className="px-2 text-end tabular-nums">−{rupees(r.transport_per_quintal)}</td>
                  <td className="px-2 text-end tabular-nums">−{rupees(r.mandi_deduction_per_quintal)}</td>
                  <td className="px-2 text-end tabular-nums text-green-800">{rupees(r.net_per_quintal)}<div className="text-xs">{rupees(r.net_total)}</div></td>
                </tr>
              ))}
            </tbody>
          </table>
          {res.agriconnect?.open_listings > 0 && (
            <p className="mt-3 rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-sm"> <b>{t('market.platform')}:</b> {t('market.platformNote', { bid: rupees(res.agriconnect.best_bid), count: res.agriconnect.open_listings })}</p>
          )}
        </div>
      )}
    </Card>
  )
}

function MandiMap({ markets }) {
  const { t } = useTranslation()
  const mapped = markets.filter((m) => m.lat != null && m.lng != null)
  const prices = mapped.map((m) => m.modal_price)
  const lo = prices.length ? Math.min(...prices) : 0, hi = prices.length ? Math.max(...prices) : 0
  const step = (p) => SEQ[Math.min(SEQ.length - 1, Math.floor(((p - lo) / (hi - lo || 1)) * SEQ.length))]
  return (
    <Card className="overflow-hidden">
      <div className="flex justify-between items-center px-5 pt-4 pb-2">
        <h2 className="font-bold">{t('market.map')}</h2>
        <div className="flex items-center gap-1 text-xs text-stone-500" aria-hidden>
          {rupees(lo)} {SEQ.map((c) => <span key={c} className="w-4 h-3 inline-block" style={{ background: c }} />)} {rupees(hi)}
        </div>
      </div>
      <div className="h-[380px]">
        <MapContainer center={[17.5, 77.5]} zoom={5} scrollWheelZoom={false} className="h-full w-full">
          <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
          {mapped.map((m) => (
            <CircleMarker key={m.market_id} center={[m.lat, m.lng]} radius={10}
              pathOptions={{ color: '#ffffff', weight: 2, fillColor: step(m.modal_price), fillOpacity: 1 }}>
              <MapTip>{tMarketName(m.market)}: <b>{rupees(m.modal_price)}</b> / {t('common.quintal')}</MapTip>
            </CircleMarker>
          ))}
        </MapContainer>
      </div>
    </Card>
  )
}

function PlatformBidStats({ rows }) {
  const { t } = useTranslation()
  const recent = rows.slice(-14).reverse()
  return (
    <Card className="p-5 space-y-3">
      <div>
        <h2 className="font-bold">{t('market.platformBids')}</h2>
        <p className="text-xs text-stone-500">{t('market.platformBidsSub')}</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-xs text-stone-500"><tr>
            <th className="text-start py-2">{t('common.date')}</th>
            <th className="text-end px-2">{t('market.avgBid')}</th>
            <th className="text-end px-2">{t('market.maxBid')}</th>
            <th className="text-end px-2">{t('market.acceptedAvg')}</th>
            <th className="text-end ps-2">{t('market.bidEvents')}</th>
          </tr></thead>
          <tbody>
            {recent.map((r) => (
              <tr key={r.day} className="border-t border-stone-100">
                <td className="ref text-xs py-2">{date(r.day)}</td>
                <td className="px-2 text-end tabular-nums">{rupees(r.avg_bid)}</td>
                <td className="px-2 text-end tabular-nums font-semibold">{rupees(r.max_bid)}</td>
                <td className="px-2 text-end tabular-nums text-green-800">{r.accepted_avg ? rupees(r.accepted_avg) : '—'}</td>
                <td className="ps-2 text-end tabular-nums">{num(r.bids)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  )
}
