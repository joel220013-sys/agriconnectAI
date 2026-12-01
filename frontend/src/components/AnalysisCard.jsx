import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { num, rupees } from '../lib/format'
import { Badge } from './ui'

const VERDICT = { yes: ['green', '✓'], no: ['red', '✕'], not_enough_data: ['amber', '?'] }
const TREND = { rising: ['green', '▲'], falling: ['red', '▼'], stable: ['sky', '■'] }

/** The numbers behind an answer. The server calculates every one of them; the AI only adds the short explanation. */
export default function AnalysisCard({ a }) {
  const { t } = useTranslation()
  if (!a) return null
  const unit = a.unit ? t(`common.${a.unit}`, { defaultValue: a.unit }) : ''
  const price = (v) => `${rupees(v, v % 1 ? 2 : 0)}${unit ? ` / ${unit}` : ''}`
  const rows = []
  if (a.type === 'bid' && a.bid != null) {
    rows.push([t('analysis.bid'), price(a.bid)])
    if (a.average != null) rows.push([t('analysis.average'), price(a.average)])
    rows.push([t('analysis.highestLowest'), `${rupees(a.highest_bid)} / ${rupees(a.lowest_bid)}`])
    if (a.hours_left != null) rows.push([t('analysis.timeLeft'), t('analysis.hours', { n: num(a.hours_left) })])
  }
  if ((a.type === 'price' || a.type === 'photo') && a.average != null) {
    rows.push([t('analysis.range'), `${rupees(a.low)} – ${price(a.high)}`], [t('analysis.average'), price(a.average)])
  }
  if (a.type === 'photo' && a.crop_seen) {
    rows.push([t('analysis.grade'), a.grade || '—'])
    if (a.defects?.length) rows.push([t('analysis.defects'), a.defects.join(', ')])
    if (a.disease) rows.push([t('analysis.disease'), a.disease])
  }
  if (a.type === 'trend' && a.change_pct != null) rows.push([t('analysis.change7'), `${num(a.change_pct, 1)}%`])
  if (a.type === 'find') rows.push([t('analysis.found'), num(a.found)])
  if (a.comparables != null && a.type !== 'find') rows.push([t('analysis.basedOn'), t('analysis.comparables', { n: num(a.comparables) })])
  if (a.mandi) rows.push([t('analysis.mandi', { date: a.mandi.date }), `${rupees(a.mandi.price_per_quintal)} / ${t('common.quintal')}`])

  const demo = a.demo_data || a.source === 'demo'
  return (
    <div className="mt-2 rounded-xl border border-stone-200 bg-white p-3 text-sm text-stone-800 whitespace-normal" data-testid="analysis-card">
      <div className="flex flex-wrap items-center gap-1.5 mb-2">
        {a.crop_label && <b className="me-1">{a.crop_label}</b>}
        {VERDICT[a.verdict] && <Badge tone={VERDICT[a.verdict][0]}><span aria-hidden="true">{VERDICT[a.verdict][1]}</span> {t(`analysis.verdict_${a.verdict}`)}</Badge>}
        {TREND[a.trend] && <Badge tone={TREND[a.trend][0]}><span aria-hidden="true">{TREND[a.trend][1]}</span> {t(`analysis.trend_${a.trend}`)}</Badge>}
        <Badge>{t(`analysis.confidence_${a.confidence}`)}</Badge>
        {demo && <Badge tone="amber">{t('analysis.demo')}</Badge>}
      </div>
      {rows.length > 0 && (
        <dl className="space-y-1">
          {rows.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-3"><dt className="text-stone-500">{k}</dt><dd className="font-semibold text-end tabular-nums">{v}</dd></div>
          ))}
        </dl>
      )}
      {a.ai_explained && a.recommendation && <p className="mt-2 text-stone-700">{a.summary}</p>}
      <p className="mt-2 text-[11px] text-stone-500">{t(a.type === 'photo' ? (a.ai_explained ? 'analysis.photoNote' : 'analysis.photoBasic') : 'analysis.note')}</p>
    </div>
  )
}

/** Buttons that open the listings an answer is about. */
export function ListingLinks({ actions, onOpen }) {
  const nav = useNavigate()
  const links = (actions || []).filter((x) => x.type === 'open_listing')
  return links.map((x) => (
    <button key={x.listing_id} type="button" onClick={() => { onOpen?.(); nav(`/listing/${x.listing_id}`) }}
      className="rounded-full border border-green-700 text-green-900 bg-white text-sm font-semibold px-3 py-1.5 hover:bg-green-50">{x.label}</button>
  ))
}
