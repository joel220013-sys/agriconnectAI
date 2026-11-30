import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../lib/api'
import { rupees } from '../../lib/format'
import { Badge, Button, Card, Field, inputCls } from '../ui'

const SOILS = ['red', 'black', 'alluvial', 'laterite', 'loamy', 'clay', 'sandy']
const WATER_AVAIL = ['year_round', 'seasonal', 'limited', 'none']
const TERRAINS = ['flat', 'gentle_slope', 'terraced', 'undulating', 'wetland']

/**
 * Smart Features A (Land Suitability) and B (Indicative Comparable Price Estimator).
 * Strictly avoids mock data and includes explicit preliminary disclaimers.
 */
export default function LandSmartTools({ defaults = {} }) {
  const { t } = useTranslation()

  const [soil, setSoil] = useState(defaults.soil_type && defaults.soil_type !== 'unknown' ? defaults.soil_type : 'red')
  const [water, setWater] = useState(defaults.water_availability || 'seasonal')
  const [terrain, setTerrain] = useState(defaults.terrain || 'flat')
  const [rainfall, setRainfall] = useState(defaults.rainfall_mm || '')
  const [intendedCrop, setIntendedCrop] = useState('')
  const [suitRes, setSuitRes] = useState(null)
  const [suitBusy, setSuitBusy] = useState(false)

  const [estType, setEstType] = useState(defaults.listing_type || 'sale')
  const [estState, setEstState] = useState(defaults.state || '')
  const [estDist, setEstDist] = useState(defaults.district || '')
  const [estArea, setEstArea] = useState(defaults.total_area_acres || '2')
  const [estRes, setEstRes] = useState(null)
  const [estBusy, setEstBusy] = useState(false)

  const checkSuitability = async (e) => {
    e.preventDefault()
    setSuitBusy(true)
    try {
      const res = await api('/land/suitability', {
        method: 'POST',
        body: {
          soil_type: soil,
          water_availability: water,
          terrain,
          rainfall_mm: rainfall ? Number(rainfall) : null,
          intended_crop: intendedCrop.trim() || null,
        },
      })
      setSuitRes(res)
    } finally {
      setSuitBusy(false)
    }
  }

  const checkEstimate = async (e) => {
    e.preventDefault()
    setEstBusy(true)
    try {
      const qs = new URLSearchParams({
        listing_type: estType,
        area_acres: String(Number(estArea) || 1),
      })
      if (estState.trim()) qs.set('state', estState.trim())
      if (estDist.trim()) qs.set('district', estDist.trim())
      qs.set('water_availability', water)
      setEstRes(await api(`/land/price-estimate?${qs.toString()}`))
    } finally {
      setEstBusy(false)
    }
  }

  return (
    <div className="grid lg:grid-cols-2 gap-4 min-w-0">
      {/* A. Land Suitability */}
      <Card className="p-4 sm:p-5 space-y-3 min-w-0">
        <div>
          <h3 className="font-bold text-stone-900">🌱 {t('land.suitabilityTitle')}</h3>
          <p className="text-xs text-stone-500">{t('land.suitabilitySub')}</p>
        </div>

        <form onSubmit={checkSuitability} className="space-y-3">
          <div className="grid grid-cols-2 gap-2.5">
            <Field label={t('land.soilType')}>
              <select className={inputCls} value={soil} onChange={(e) => setSoil(e.target.value)}>
                {SOILS.map((s) => <option key={s} value={s}>{t(`land.soil_${s}`)}</option>)}
              </select>
            </Field>
            <Field label={t('land.waterAvailability')}>
              <select className={inputCls} value={water} onChange={(e) => setWater(e.target.value)}>
                {WATER_AVAIL.map((w) => <option key={w} value={w}>{t(`land.waterAvail_${w}`)}</option>)}
              </select>
            </Field>
            <Field label={t('land.terrainLabel')}>
              <select className={inputCls} value={terrain} onChange={(e) => setTerrain(e.target.value)}>
                {TERRAINS.map((tr) => <option key={tr} value={tr}>{t(`land.terrain_${tr}`)}</option>)}
              </select>
            </Field>
            <Field label={t('land.intendedCrop')}>
              <input className={inputCls} value={intendedCrop} onChange={(e) => setIntendedCrop(e.target.value)} placeholder="e.g. Ragi" />
            </Field>
          </div>
          <Field label={t('land.rainfallOpt')}>
            <input type="number" className={inputCls} value={rainfall} onChange={(e) => setRainfall(e.target.value)} placeholder="mm / year" />
          </Field>
          <Button type="submit" size="sm" loading={suitBusy} className="min-h-[42px]">{t('land.checkSuitabilityBtn')}</Button>
        </form>

        {suitRes && (
          <div className="rounded-xl bg-green-50 border border-green-200 p-3 space-y-2 text-xs">
            {suitRes.intended_crop_note && <div className="font-semibold text-green-950">{suitRes.intended_crop_note}</div>}
            <div className="flex flex-wrap gap-1.5">
              {(suitRes.recommended_crops || []).map((c) => (
                <Badge key={c.crop_id} tone="green">{c.crop_name} ({c.suitability})</Badge>
              ))}
            </div>
            <p className="text-[11px] text-stone-600">{suitRes.disclaimer}</p>
          </div>
        )}
      </Card>

      {/* B. Land Price Estimator */}
      <Card className="p-4 sm:p-5 space-y-3 min-w-0">
        <div>
          <h3 className="font-bold text-stone-900">📊 {t('land.estimatorTitle')}</h3>
          <p className="text-xs text-stone-500">{t('land.estimatorSub')}</p>
        </div>

        <form onSubmit={checkEstimate} className="space-y-3">
          <div className="grid grid-cols-2 gap-2.5">
            <Field label={t('land.typeLabel')}>
              <select className={inputCls} value={estType} onChange={(e) => setEstType(e.target.value)}>
                <option value="sale">{t('land.type_sale')}</option>
                <option value="rent">{t('land.type_rent')}</option>
                <option value="lease">{t('land.type_lease')}</option>
              </select>
            </Field>
            <Field label={`${t('land.totalArea')} (${t('land.acres')})`}>
              <input type="number" step="0.1" min="0.1" className={inputCls} value={estArea} onChange={(e) => setEstArea(e.target.value)} />
            </Field>
            <Field label={t('profile.state')}>
              <input className={inputCls} value={estState} onChange={(e) => setEstState(e.target.value)} placeholder="e.g. Karnataka" />
            </Field>
            <Field label={t('profile.district')}>
              <input className={inputCls} value={estDist} onChange={(e) => setEstDist(e.target.value)} placeholder="e.g. Mandya" />
            </Field>
          </div>
          <Button type="submit" size="sm" variant="secondary" loading={estBusy} className="min-h-[42px]">{t('land.checkEstimateBtn')}</Button>
        </form>

        {estRes && (
          <div className={`rounded-xl border p-3 space-y-1.5 text-xs ${estRes.has_sufficient_data ? 'bg-amber-50 border-amber-200' : 'bg-stone-50 border-stone-200'}`}>
            {estRes.has_sufficient_data ? (
              <>
                <div className="font-bold text-stone-900">
                  {rupees(estRes.estimated_total_low)} – {rupees(estRes.estimated_total_high)}
                </div>
                <div className="text-stone-700">
                  {rupees(estRes.per_acre_low)}–{rupees(estRes.per_acre_high)} / {t('land.acre')} ({estRes.comparable_count} comparables)
                </div>
              </>
            ) : (
              <div className="font-semibold text-stone-700">{estRes.message}</div>
            )}
            <p className="text-[11px] text-stone-500">{estRes.disclaimer}</p>
          </div>
        )}
      </Card>
    </div>
  )
}
