import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { date, num } from '../../lib/format'
import { Badge, Button, Card, Field, inputCls } from '../ui'

const SURFACE_CONDS = ['dry', 'moist', 'saturated', 'waterlogged', 'cracked']
const DRAINAGE_STATS = ['clear', 'normal', 'blocked', 'standing_water']

export default function SoilAndSatellitePanel({
  farm,
  soil,
  satellite,
  onLogSoil,
  submittingSoil,
}) {
  const { t } = useTranslation()
  const [showSoilForm, setShowSoilForm] = useState(false)
  const [form, setForm] = useState({
    soil_moisture_pct: '',
    soil_temp_c: '',
    surface_condition: 'moist',
    drainage_status: 'normal',
    notes: '',
  })

  const modelled = soil?.modelled_estimate || {}
  const manualList = soil?.manual_observations || []
  const nasa = satellite?.nasa_agro || {}
  const scenes = satellite?.latest_sentinel_scenes || []

  async function submitSoil(e) {
    e.preventDefault()
    if (!farm?.id) return
    await onLogSoil({
      farm_id: farm.id,
      soil_moisture_pct: form.soil_moisture_pct === '' ? null : Number(form.soil_moisture_pct),
      soil_temp_c: form.soil_temp_c === '' ? null : Number(form.soil_temp_c),
      surface_condition: form.surface_condition,
      drainage_status: form.drainage_status,
      notes: form.notes,
    })
    setForm({
      soil_moisture_pct: '',
      soil_temp_c: '',
      surface_condition: 'moist',
      drainage_status: 'normal',
      notes: '',
    })
    setShowSoilForm(false)
  }

  return (
    <section aria-labelledby="agrishield-soil-sat-heading" className="space-y-4 min-w-0">
      <h2 id="agrishield-soil-sat-heading" className="text-lg sm:text-xl font-bold text-stone-900">
        {t('agrishield.soilAndSatTitle')}
      </h2>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Soil Condition Card: Manual Field Checks vs Estimated Model */}
        <Card className="p-4 sm:p-5 space-y-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-bold text-stone-900">{t('agrishield.soilTitle')}</h3>
              <p className="text-xs text-stone-500 mt-0.5">{t('agrishield.soilSub')}</p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setShowSoilForm((v) => !v)}
            >
              {showSoilForm ? t('common.cancel') : t('agrishield.logSoilCheck')}
            </Button>
          </div>

          <div className="flex flex-wrap gap-2">
            <Badge tone="stone">
              {t('agrishield.soilType')}: {t(`agrishield.soilTypes.${soil?.farm_soil_type || 'unknown'}`, { defaultValue: soil?.farm_soil_type || 'unknown' })}
            </Badge>
            <Badge tone="stone">
              {t('agrishield.waterRetention')}: {soil?.water_retention || 'moderate'}
            </Badge>
            <Badge tone="stone">
              {t('agrishield.drainage')}: {soil?.drainage_quality || 'moderate'}
            </Badge>
          </div>

          {/* Modelled Estimate Box */}
          <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wide text-amber-900">
                {t('agrishield.modelledSoilTitle')}
              </span>
              <Badge tone="amber">{t('agrishield.estimatedBadge')}</Badge>
            </div>
            <div className="grid grid-cols-2 gap-3 pt-1">
              <div>
                <div className="text-xs text-stone-600">{t('agrishield.surfaceMoistureEst')}</div>
                <div className="text-lg font-bold text-stone-900 tabular-nums">
                  {modelled.moisture_pct != null ? `${num(modelled.moisture_pct, 1)}%` : '—'}
                </div>
              </div>
              <div>
                <div className="text-xs text-stone-600">{t('agrishield.surfaceTempEst')}</div>
                <div className="text-lg font-bold text-stone-900 tabular-nums">
                  {modelled.temp_c != null ? `${num(modelled.temp_c, 1)}°C` : '—'}
                </div>
              </div>
            </div>
            <p className="text-xs text-stone-600">
              {modelled.source || t('agrishield.modelledSoilSource')}
            </p>
          </div>

          {showSoilForm && (
            <form onSubmit={submitSoil} className="rounded-xl border border-stone-200 bg-stone-50 p-3.5 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Field label={t('agrishield.manualMoisturePct')}>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.5"
                    className={inputCls}
                    placeholder="e.g. 38"
                    value={form.soil_moisture_pct}
                    onChange={(e) => setForm({ ...form, soil_moisture_pct: e.target.value })}
                  />
                </Field>
                <Field label={t('agrishield.manualSoilTempC')}>
                  <input
                    type="number"
                    min="-10"
                    max="70"
                    step="0.5"
                    className={inputCls}
                    placeholder="e.g. 27"
                    value={form.soil_temp_c}
                    onChange={(e) => setForm({ ...form, soil_temp_c: e.target.value })}
                  />
                </Field>
                <Field label={t('agrishield.surfaceCondition')}>
                  <select
                    className={inputCls}
                    value={form.surface_condition}
                    onChange={(e) => setForm({ ...form, surface_condition: e.target.value })}
                  >
                    {SURFACE_CONDS.map((c) => (
                      <option key={c} value={c}>
                        {t(`agrishield.surfaceConds.${c}`, { defaultValue: c.replace('_', ' ') })}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label={t('agrishield.drainageStatus')}>
                  <select
                    className={inputCls}
                    value={form.drainage_status}
                    onChange={(e) => setForm({ ...form, drainage_status: e.target.value })}
                  >
                    {DRAINAGE_STATS.map((d) => (
                      <option key={d} value={d}>
                        {t(`agrishield.drainageStats.${d}`, { defaultValue: d })}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              <Field label={t('agrishield.fieldNotes')}>
                <input
                  type="text"
                  maxLength={300}
                  className={inputCls}
                  placeholder={t('agrishield.soilNotesPlaceholder')}
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                />
              </Field>
              <div className="flex justify-end">
                <Button type="submit" size="sm" loading={submittingSoil}>
                  {t('agrishield.saveSoilCheck')}
                </Button>
              </div>
            </form>
          )}

          {/* Manual Field Observations History */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wide text-green-900">
                {t('agrishield.manualSoilTitle')}
              </span>
              <Badge tone="green">{t('agrishield.fieldVerifiedBadge')}</Badge>
            </div>
            {manualList.length === 0 ? (
              <p className="text-xs text-stone-500">{t('agrishield.noManualSoilYet')}</p>
            ) : (
              <ul className="divide-y divide-stone-100 border border-stone-200 rounded-xl bg-white">
                {manualList.slice(0, 4).map((obs) => (
                  <li key={obs.id} className="px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <div className="font-semibold text-stone-900">
                        {date(obs.observed_at)} · {t(`agrishield.surfaceConds.${obs.surface_condition}`, { defaultValue: obs.surface_condition })}
                        {' · '}
                        {t('agrishield.drainage')}: {t(`agrishield.drainageStats.${obs.drainage_status}`, { defaultValue: obs.drainage_status })}
                      </div>
                      {obs.notes && <div className="text-stone-500">{obs.notes}</div>}
                    </div>
                    <div className="font-mono text-stone-700">
                      {obs.soil_moisture_pct != null ? `${obs.soil_moisture_pct}%` : ''}
                      {obs.soil_temp_c != null ? ` ${obs.soil_temp_c}°C` : ''}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {soil?.disclaimer && (
            <p className="text-xs text-stone-500 border-t border-stone-100 pt-2.5">
              {soil.disclaimer}
            </p>
          )}
        </Card>

        {/* Satellite Observation Card */}
        <Card className="p-4 sm:p-5 space-y-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-bold text-stone-900">{t('agrishield.satelliteTitle')}</h3>
              <p className="text-xs text-stone-500 mt-0.5">{t('agrishield.satelliteSub')}</p>
            </div>
            <Badge tone="sky">{t('agrishield.satelliteEstimateBadge')}</Badge>
          </div>

          {!satellite?.available ? (
            <div className="rounded-xl border border-stone-200 bg-stone-50 p-4 text-sm text-stone-600">
              {t('agrishield.satelliteUnavailable')}
            </div>
          ) : (
            <div className="space-y-3">
              {/* NASA POWER Agroclimatology */}
              <div className="rounded-xl border border-sky-200 bg-sky-50/50 p-3.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase tracking-wide text-sky-900">
                    NASA POWER Agroclimatology
                  </span>
                  {nasa.observed_date && (
                    <span className="text-xs font-mono text-stone-600">
                      {date(nasa.observed_date)}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <div className="text-xs text-stone-500">{t('agrishield.surfaceWetness')}</div>
                    <div className="text-base font-bold text-stone-900 tabular-nums">
                      {nasa.surface_wetness_index != null ? `${Math.round(nasa.surface_wetness_index * 100)}%` : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-stone-500">{t('agrishield.solarEnergy')}</div>
                    <div className="text-base font-bold text-stone-900 tabular-nums">
                      {nasa.solar_radiation_mj != null ? `${num(nasa.solar_radiation_mj, 1)} MJ` : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-stone-500">{t('agrishield.satPrecip')}</div>
                    <div className="text-base font-bold text-stone-900 tabular-nums">
                      {nasa.satellite_precip_mm != null ? `${num(nasa.satellite_precip_mm, 1)} mm` : '—'}
                    </div>
                  </div>
                </div>
              </div>

              {/* Copernicus Sentinel-2 Overpass Scenes */}
              <div className="space-y-2">
                <div className="text-xs font-bold uppercase tracking-wide text-stone-700">
                  {t('agrishield.sentinelOverpasses')}
                </div>
                {scenes.length === 0 ? (
                  <p className="text-xs text-stone-500">{t('agrishield.noRecentSentinel')}</p>
                ) : (
                  <ul className="divide-y divide-stone-100 border border-stone-200 rounded-xl bg-white">
                    {scenes.map((sc) => (
                      <li key={sc.scene_id} className="px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-stone-900 truncate max-w-[230px]" title={sc.scene_id}>
                            {sc.observed_date ? date(sc.observed_date) : '—'} · Sentinel-2 L2A
                          </div>
                          <div className="font-mono text-[11px] text-stone-500 truncate max-w-[230px]">
                            {sc.scene_id}
                          </div>
                        </div>
                        <Badge tone={sc.cloud_cover_pct > 50 ? 'amber' : 'green'}>
                          {t('agrishield.cloudCoverShort')}: {sc.cloud_cover_pct != null ? `${num(sc.cloud_cover_pct, 0)}%` : '—'}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {satellite.sources?.length > 0 && (
                <div className="text-[11px] text-stone-500 space-y-0.5">
                  {satellite.sources.map((src) => <div key={src}>• {src}</div>)}
                </div>
              )}
            </div>
          )}

          {satellite?.disclaimer && (
            <p className="text-xs text-stone-500 border-t border-stone-100 pt-2.5">
              {satellite.disclaimer}
            </p>
          )}
        </Card>
      </div>
    </section>
  )
}
