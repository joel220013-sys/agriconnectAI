import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../lib/api'
import { date, rupees } from '../../lib/format'
import { Badge, Button, Card, Field, inputCls } from '../ui'

const CATS = [
  'tractor', 'harvester', 'rotavator', 'power_tiller', 'seed_drill',
  'irrigation_pump', 'sprayer', 'drone', 'thresher', 'other',
]

/**
 * AI Equipment Recommendations + Seasonal Demand & Availability Prediction.
 * Clearly separates confirmed bookings from seasonal forecast estimates.
 */
export default function MachineryInsights({ userLoc, onBook }) {
  const { t } = useTranslation()
  const [recBudget, setRecBudget] = useState('')
  const [recCat, setRecCat] = useState('')
  const [recs, setRecs] = useState(null)

  const [predCat, setPredCat] = useState('tractor')
  const [pred, setPred] = useState(null)

  useEffect(() => {
    const qs = new URLSearchParams()
    if (recCat) qs.set('category', recCat)
    if (recBudget) qs.set('max_daily_rate', recBudget)
    if (userLoc) { qs.set('lat', userLoc.lat); qs.set('lng', userLoc.lng) }
    api(`/machinery/recommend?${qs.toString()}`).then(setRecs).catch(() => {})
  }, [recCat, recBudget, userLoc])

  useEffect(() => {
    api(`/machinery/predict?category=${predCat}`).then(setPred).catch(() => {})
  }, [predCat])

  return (
    <div className="grid gap-5 lg:grid-cols-2 min-w-0">
      {/* Module G: AI Recommendations */}
      <Card className="p-5 space-y-3 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-bold text-stone-900">{t('machine.aiRecTitle')}</h2>
            <p className="text-xs text-stone-500">
              {recs ? t('machine.aiRecSub', { season: recs.season }) : t('common.loading')}
            </p>
          </div>
          {recs?.season && <Badge tone="green">{recs.season}</Badge>}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <Field label={t('indiaPrices.category')}>
            <select className={inputCls} value={recCat} onChange={(e) => setRecCat(e.target.value)}>
              <option value="">{t('common.all')}</option>
              {CATS.map((c) => <option key={c} value={c}>{t(`machine.cat_${c}`)}</option>)}
            </select>
          </Field>
          <Field label={t('machine.maxBudget')}>
            <input type="number" min="100" className={inputCls} placeholder="₹ / day" value={recBudget} onChange={(e) => setRecBudget(e.target.value)} />
          </Field>
        </div>

        <div className="space-y-2.5 max-h-80 overflow-y-auto">
          {(recs?.recommendations || []).map((m) => (
            <div key={m.id} className="rounded-xl border border-stone-200 p-3 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-stone-900 truncate">{m.name}</div>
                <div className="text-xs text-stone-500">
                  {m.district} {m.distance_km != null ? `· ${m.distance_km} km` : ''} · {rupees(m.daily_rate)}/{t('machine.day')}
                </div>
                {m.reasons?.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-1.5">
                    {m.reasons.map((r) => <Badge key={r} tone="stone">{r}</Badge>)}
                  </div>
                )}
              </div>
              <Button size="sm" onClick={() => onBook?.(m.id)}>{t('machine.bookNow')}</Button>
            </div>
          ))}
        </div>
      </Card>

      {/* Module H: Availability & Seasonal Demand Prediction */}
      <Card className="p-5 space-y-3 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-bold text-stone-900">{t('machine.predictTitle')}</h2>
            <p className="text-xs text-stone-500">{t('machine.predictSub')}</p>
          </div>
          <select className={`${inputCls} !w-auto text-sm py-1.5`} value={predCat} onChange={(e) => setPredCat(e.target.value)} aria-label={t('indiaPrices.category')}>
            {CATS.map((c) => <option key={c} value={c}>{t(`machine.cat_${c}`)}</option>)}
          </select>
        </div>

        {pred && (
          <>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-xl bg-green-50 border border-green-200 p-2.5">
                <div className="text-stone-600">{t('machine.confirmedSection')}</div>
                <div className="font-bold text-green-950 text-sm mt-0.5 tabular-nums">
                  {pred.available_now} / {pred.total_machines} {t('machine.statusAvailable')} · {pred.confirmed_active_bookings} {t('machine.reserved')}
                </div>
              </div>
              <div className="rounded-xl bg-amber-50 border border-amber-200 p-2.5">
                <div className="text-stone-600">{t('machine.predictedSection')}</div>
                <div className="font-semibold text-amber-950 mt-0.5">
                  {t('machine.highDemandMonths')}: {pred.high_demand_periods.join(', ') || '—'}
                </div>
                <div className="text-stone-600">
                  {t('machine.lowDemandMonths')}: {pred.low_demand_periods.join(', ') || '—'}
                </div>
              </div>
            </div>

            <div className="space-y-2">
              {pred.weekly_outlook.map((w) => {
                const tone = w.predicted_availability === 'tight' ? 'amber' : w.predicted_availability === 'high' ? 'green' : 'sky'
                return (
                  <div key={w.start_date} className="rounded-xl border border-stone-200 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="font-semibold text-stone-900">{w.week_label}</div>
                      <div className="text-stone-500">
                        {t('machine.confirmedFree', { free: w.confirmed_free_machines, total: w.total_machines })}
                        {w.seasonal_activity ? ` · ${w.seasonal_activity}` : ''}
                      </div>
                    </div>
                    <Badge tone={tone}>
                      {t('machine.predictedTag')}: {t(`machine.demand_${w.predicted_demand_level}`)}
                    </Badge>
                  </div>
                )
              })}
            </div>
            <p className="text-[11px] text-stone-500">{t('machine.predictionDisclaimer')}</p>
          </>
        )}
      </Card>
    </div>
  )
}
