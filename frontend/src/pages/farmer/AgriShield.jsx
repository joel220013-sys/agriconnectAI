import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../../context/AuthContext'
import { api } from '../../lib/api'
import { dateTime, num } from '../../lib/format'
import FarmAndCropSetup from '../../components/agrishield/FarmAndCropSetup'
import SoilAndSatellitePanel from '../../components/agrishield/SoilAndSatellitePanel'
import WeatherIntelligencePanel from '../../components/agrishield/WeatherIntelligencePanel'
import { Badge, Button, Card, Empty, ErrorBox, Loading, PhotoBanner, Stat, Success } from '../../components/ui'
import { StageFooter, StageNav } from '../../components/Stages'

const STAGES = [['farm', 'round-pushpin'], ['alerts', 'warning'], ['risks', 'shield'], ['weather', 'sun-behind-rain-cloud'], ['soil', 'seedling']]

const SEV_TONE = {
  Critical: 'red',
  High: 'amber',
  Moderate: 'sky',
  Low: 'green',
}

const SEV_ORDER = { Critical: 4, High: 3, Moderate: 2, Low: 1 }

/**
 * AgriShield – Predictive Agricultural Risk Management (EXCLUSIVELY FOR FARMER PORTAL).
 * Never exposed to Buyers or Admins.
 */
export default function AgriShield() {
  const { role } = useAuth()
  const { t } = useTranslation()

  const [data, setData] = useState(null)
  const [selectedFarmId, setSelectedFarmId] = useState('')
  const [selectedCropId, setSelectedCropId] = useState('')
  const [showAckedAlerts, setShowAckedAlerts] = useState(false)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [soilBusy, setSoilBusy] = useState(false)
  const [err, setErr] = useState(null)
  const [msg, setMsg] = useState('')
  const [stageSel, setStageSel] = useState('alerts')

  const load = useCallback(async (farmId = selectedFarmId, cropId = selectedCropId) => {
    setErr(null)
    try {
      const qs = new URLSearchParams()
      if (farmId) qs.set('farm_id', farmId)
      if (cropId) qs.set('crop_record_id', cropId)
      const q = qs.toString()
      const res = await api(`/agrishield/intelligence${q ? `?${q}` : ''}`)
      setData(res)
      if (res?.selected_farm?.id && !farmId) {
        setSelectedFarmId(res.selected_farm.id)
      }
    } catch (e) {
      setErr(e)
    } finally {
      setLoading(false)
    }
  }, [selectedFarmId, selectedCropId])

  useEffect(() => {
    if (role === 'farmer') load()
  }, [role]) // eslint-disable-line react-hooks/exhaustive-deps

  // Secondary Farmer-only defense (primary routing guard is <Only roles={['farmer']}>)
  if (role && role !== 'farmer') return null
  if (loading && !data) return <Loading />

  const farms = data?.farms || []
  const selectedFarm = data?.selected_farm || farms[0] || null
  const crops = data?.crops || []
  const weather = data?.weather || {}
  const historical = data?.historical || {}
  const soil = data?.soil || {}
  const satellite = data?.satellite || {}
  const assessments = data?.assessments || []
  const allAlerts = data?.alerts || []

  const unackedAlerts = allAlerts.filter((a) => !a.acknowledged)
  const visibleAlerts = showAckedAlerts ? allAlerts : unackedAlerts

  const highestSeverity = assessments.length
    ? assessments.reduce((best, cur) => (
      (SEV_ORDER[cur.overall_severity] || 1) > (SEV_ORDER[best] || 1) ? cur.overall_severity : best
    ), 'Low')
    : 'Low'

  const rain7Total = ((weather?.daily_forecast || []).slice(0, 7))
    .reduce((sum, d) => sum + (Number(d.precipitation_mm) || 0), 0)

  const locationLabel = selectedFarm
    ? [selectedFarm.village, selectedFarm.district, selectedFarm.state].filter(Boolean).join(', ')
    : ''

  async function handleCreateFarm(payload) {
    setBusy(true)
    setErr(null)
    setMsg('')
    try {
      const created = await api('/agrishield/farms', { method: 'POST', body: payload })
      setSelectedFarmId(created.id)
      setSelectedCropId('')
      await load(created.id, '')
      setMsg(t('agrishield.farmSaved'))
    } catch (e) {
      setErr(e)
    } finally {
      setBusy(false)
    }
  }

  async function handleUpdateFarm(farmId, payload) {
    setBusy(true)
    setErr(null)
    setMsg('')
    try {
      await api(`/agrishield/farms/${farmId}`, { method: 'PATCH', body: payload })
      await load(farmId, selectedCropId)
      setMsg(t('agrishield.farmUpdated'))
    } catch (e) {
      setErr(e)
    } finally {
      setBusy(false)
    }
  }

  async function handleAddCrop(payload) {
    setBusy(true)
    setErr(null)
    setMsg('')
    try {
      await api('/agrishield/crops', { method: 'POST', body: payload })
      await load(selectedFarm?.id || '', '')
      setMsg(t('agrishield.cropAdded'))
    } catch (e) {
      setErr(e)
    } finally {
      setBusy(false)
    }
  }

  async function handleUpdateCrop(recordId, payload) {
    setBusy(true)
    setErr(null)
    setMsg('')
    try {
      await api(`/agrishield/crops/${recordId}`, { method: 'PATCH', body: payload })
      await load(selectedFarm?.id || '', payload.active === false ? '' : selectedCropId)
      setMsg(t('agrishield.cropUpdated'))
    } catch (e) {
      setErr(e)
    } finally {
      setBusy(false)
    }
  }

  async function handleLogSoil(payload) {
    setSoilBusy(true)
    setErr(null)
    setMsg('')
    try {
      await api('/agrishield/soil', { method: 'POST', body: payload })
      await load(selectedFarm?.id || '', selectedCropId)
      setMsg(t('agrishield.soilSaved'))
    } catch (e) {
      setErr(e)
    } finally {
      setSoilBusy(false)
    }
  }

  async function handleAckAlert(alertId) {
    setBusy(true)
    setErr(null)
    try {
      await api(`/agrishield/alerts/${alertId}/acknowledge`, { method: 'POST' })
      await load(selectedFarm?.id || '', selectedCropId)
    } catch (e) {
      setErr(e)
    } finally {
      setBusy(false)
    }
  }

  const setupSection = (
    <FarmAndCropSetup
      farms={farms}
      selectedFarm={selectedFarm}
      crops={crops}
      profileDefaults={data?.profile_defaults}
      cropCatalogue={data?.crop_catalogue}
      onCreateFarm={handleCreateFarm}
      onUpdateFarm={handleUpdateFarm}
      onAddCrop={handleAddCrop}
      onUpdateCrop={handleUpdateCrop}
      busy={busy}
    />
  )

  const stageSteps = STAGES.map(([key, icon]) => ({ key, icon, label: t(`stages.shield.${key}`) }))
  const stage = farms.length === 0 ? 'farm' : stageSel
  const stageIdx = STAGES.findIndex(([k]) => k === stage)
  const goStage = (i) => { setStageSel(STAGES[i][0]); window.scrollTo({ top: 0, behavior: 'smooth' }) }

  return (
    <div className="space-y-6 pb-8 min-w-0">
      <PhotoBanner
        image="/images/farmer-field-hero.png"
        label={t('agrishield.badge')}
        title={t('agrishield.title')}
        detail={t('agrishield.subtitle')}
        action={(
          <Button
            type="button"
            variant="secondary"
            loading={loading || busy}
            onClick={() => load(selectedFarm?.id || '', selectedCropId)}
          >
            {t('agrishield.refreshIntel')}
          </Button>
        )}
      />

      <ErrorBox error={err} />
      <Success>{msg}</Success>

      {/* Top KPI Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <Stat
          label={t('agrishield.overallRisk')}
          value={assessments.length ? t(`agrishield.severity.${highestSeverity}`, { defaultValue: highestSeverity }) : t('agrishield.addCropFirst')}
          tone={highestSeverity === 'Critical' || highestSeverity === 'High' ? 'amber' : 'green'}
        />
        <Stat
          label={t('agrishield.activeAlerts')}
          value={num(unackedAlerts.length)}
          sub={t('agrishield.totalAlertsSub', { count: allAlerts.length })}
          tone={unackedAlerts.length > 0 ? 'amber' : 'green'}
        />
        <Stat
          label={t('agrishield.monitoredCrops')}
          value={num(crops.length)}
          sub={selectedFarm?.farm_name || ''}
          tone="green"
        />
        <Stat
          label={t('agrishield.rainNext7Days')}
          value={weather?.available ? `${num(rain7Total, 1)} mm` : '—'}
          sub={weather?.forecast_period || ''}
          tone="green"
        />
      </div>

      <StageNav steps={stageSteps} current={stage} onSelect={(k) => farms.length > 0 && setStageSel(k)} reachable={() => farms.length > 0} />
      <div key={stage} className="stage-panel space-y-5 min-w-0">
        {stage === 'farm' && (
          <>
              {farms.length === 0 && (
                <Card className="p-4 sm:p-5 bg-amber-50/70 border-amber-200">
                  <div className="font-bold text-stone-900">{t('agrishield.farmLocationSoil')}</div>
                  <p className="text-sm text-stone-700 mt-1">{t('agrishield.insufficientData')}</p>
                </Card>
              )}

              {farms.length === 0 && setupSection}

              {/* Farm & Crop Selector Bar */}
              {farms.length > 0 && (
                <Card className="p-4 flex flex-wrap items-center justify-between gap-3 min-w-0">
                  <div className="flex flex-wrap items-center gap-3 min-w-0 w-full sm:w-auto">
                    <div className="min-w-0 w-full sm:w-auto max-w-full">
                      <label className="block text-xs font-semibold text-stone-500 mb-1" htmlFor="agrishield-farm-select">
                        {t('agrishield.activeFarm')}
                      </label>
                      <select
                        id="agrishield-farm-select"
                        className="w-full max-w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm font-medium text-stone-900"
                        value={selectedFarm?.id || ''}
                        onChange={(e) => {
                          const id = e.target.value
                          setSelectedFarmId(id)
                          setSelectedCropId('')
                          load(id, '')
                        }}
                      >
                        {farms.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.farm_name} ({f.district}, {f.state})
                          </option>
                        ))}
                      </select>
                    </div>
                    {crops.length > 0 && (
                      <div className="min-w-0 w-full sm:w-auto max-w-full">
                        <label className="block text-xs font-semibold text-stone-500 mb-1" htmlFor="agrishield-crop-filter">
                          {t('agrishield.filterCrop')}
                        </label>
                        <select
                          id="agrishield-crop-filter"
                          className="w-full max-w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm font-medium text-stone-900"
                          value={selectedCropId}
                          onChange={(e) => {
                            const cid = e.target.value
                            setSelectedCropId(cid)
                            load(selectedFarm?.id || '', cid)
                          }}
                        >
                          <option value="">{t('agrishield.allFarmCrops')}</option>
                          {crops.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.crop_name} ({t(`agrishield.stages.${c.growth_stage}`, { defaultValue: c.growth_stage })})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                  {selectedFarm && (
                    <div className="text-xs text-stone-600 flex flex-wrap items-center gap-2">
                      <Badge tone={selectedFarm.gps_permission_granted ? 'green' : 'stone'}>
                        {selectedFarm.gps_permission_granted ? t('agrishield.gpsActiveBadge') : t('agrishield.districtFallbackBadge')}
                      </Badge>
                      <span>{locationLabel}</span>
                    </div>
                  )}
                </Card>
              )}
              {/* Farm Plot & Crop Growth Stage Management */}
              {farms.length > 0 && setupSection}
          </>
        )}
        {stage === 'alerts' && (
          <>
              {/* Actionable Weather Risk Alerts */}
              <section aria-labelledby="agrishield-alerts-heading" className="space-y-3 min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 id="agrishield-alerts-heading" className="text-lg sm:text-xl font-bold text-stone-900">
                      {t('agrishield.alertsTitle')}
                    </h2>
                    <p className="text-xs text-stone-500">{t('agrishield.alertsSub')}</p>
                  </div>
                  {allAlerts.length > 0 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => setShowAckedAlerts((v) => !v)}
                    >
                      {showAckedAlerts ? t('agrishield.hideAcknowledged') : t('agrishield.showHistory', { count: allAlerts.length })}
                    </Button>
                  )}
                </div>

                {visibleAlerts.length === 0 ? (
                  <Card className="p-4 text-sm text-stone-600">
                    {unackedAlerts.length === 0 ? t('agrishield.noActiveAlerts') : t('agrishield.noAlertsMatch')}
                  </Card>
                ) : (
                  <div className="space-y-3">
                    {visibleAlerts.map((a) => (
                      <Card
                        key={a.id}
                        className={`p-4 border-l-4 ${
                          a.severity === 'Critical'
                            ? 'border-l-red-600'
                            : a.severity === 'High'
                              ? 'border-l-amber-500'
                              : 'border-l-sky-500'
                        }`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="space-y-1 min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge tone={SEV_TONE[a.severity] || 'stone'}>
                                {t(`agrishield.severity.${a.severity}`, { defaultValue: a.severity })}
                              </Badge>
                              <Badge tone="stone">{a.affected_crop}</Badge>
                              {a.acknowledged && <Badge tone="green">{t('agrishield.acknowledgedBadge')}</Badge>}
                              <span className="text-xs text-stone-500">{a.forecast_period}</span>
                            </div>
                            <h3 className="font-bold text-stone-900">{a.title}</h3>
                            <p className="text-sm text-stone-700">{a.reason}</p>
                            {a.recommended_actions?.length > 0 && (
                              <ul className="mt-2 list-disc list-inside text-xs sm:text-sm text-stone-700 space-y-1">
                                {a.recommended_actions.map((step, idx) => <li key={idx}>{step}</li>)}
                              </ul>
                            )}
                            <div className="pt-1 text-xs text-stone-500 flex flex-wrap gap-3">
                              <span>{a.farm_location}</span>
                              <span>{a.forecast_source}</span>
                              {a.issued_at && <span>{dateTime(a.issued_at)}</span>}
                            </div>
                          </div>
                          {!a.acknowledged && (
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              disabled={busy}
                              onClick={() => handleAckAlert(a.id)}
                            >
                              {t('agrishield.acknowledge')}
                            </Button>
                          )}
                        </div>
                      </Card>
                    ))}
                  </div>
                )}
              </section>
          </>
        )}
        {stage === 'risks' && (
          <>
              {/* Crop-Specific Risk Assessments */}
              <section aria-labelledby="agrishield-risks-heading" className="space-y-3 min-w-0">
                <div>
                  <h2 id="agrishield-risks-heading" className="text-lg sm:text-xl font-bold text-stone-900">
                    {t('agrishield.cropRisksTitle')}
                  </h2>
                  <p className="text-xs text-stone-500">{t('agrishield.cropRisksSub')}</p>
                </div>

                {assessments.length === 0 ? (
                  <Card className="p-5">
                    <Empty>{t('agrishield.noCropAssessments')}</Empty>
                  </Card>
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {assessments.map((asmt) => (
                      <Card key={asmt.crop_record_id} className="p-4 sm:p-5 space-y-3 min-w-0">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h3 className="text-base font-bold text-stone-900">{asmt.crop_name}</h3>
                            <div className="text-xs text-stone-500">
                              {t('agrishield.growthStage')}: {t(`agrishield.stages.${asmt.growth_stage}`, { defaultValue: asmt.growth_stage })}
                            </div>
                          </div>
                          <Badge tone={SEV_TONE[asmt.overall_severity] || 'stone'}>
                            {t('agrishield.overallLabel')}: {t(`agrishield.severity.${asmt.overall_severity}`, { defaultValue: asmt.overall_severity })}
                          </Badge>
                        </div>

                        {!asmt.sufficient_data ? (
                          <p className="text-sm text-amber-800 bg-amber-50 rounded-xl p-3 border border-amber-200">
                            {asmt.message || t('agrishield.insufficientData')}
                          </p>
                        ) : (
                          <div className="space-y-3">
                            {asmt.risks.map((r, i) => (
                              <div key={`${r.risk_type}-${i}`} className="rounded-xl border border-stone-200 p-3 space-y-1.5 bg-stone-50/50">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="font-semibold text-sm text-stone-900">{r.title}</span>
                                  <Badge tone={SEV_TONE[r.severity] || 'stone'}>
                                    {t(`agrishield.severity.${r.severity}`, { defaultValue: r.severity })}
                                  </Badge>
                                </div>
                                <div className="text-xs font-mono text-stone-500">{r.forecast_period}</div>
                                <p className="text-xs sm:text-sm text-stone-700">{r.reason}</p>
                                {r.recommended_actions?.length > 0 && (
                                  <div className="pt-1">
                                    <div className="text-xs font-semibold text-green-900 mb-1">
                                      {t('agrishield.preventiveActions')}:
                                    </div>
                                    <ul className="list-disc list-inside text-xs text-stone-700 space-y-0.5">
                                      {r.recommended_actions.map((act, idx) => <li key={idx}>{act}</li>)}
                                    </ul>
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}

                        {asmt.disclaimer && (
                          <p className="text-[11px] text-stone-500 border-t border-stone-100 pt-2">
                            {asmt.disclaimer}
                          </p>
                        )}
                      </Card>
                    ))}
                  </div>
                )}
              </section>
          </>
        )}
        {stage === 'weather' && (
          <>
              {/* Weather & Historical Baseline */}
              <WeatherIntelligencePanel
                weather={weather}
                historical={historical}
                locationLabel={locationLabel}
              />
          </>
        )}
        {stage === 'soil' && (
          <>
              {/* Soil Observations & Public Satellite Insights */}
              <SoilAndSatellitePanel
                farm={selectedFarm}
                soil={soil}
                satellite={satellite}
                onLogSoil={handleLogSoil}
                submittingSoil={soilBusy}
              />
          </>
        )}
      </div>
      {farms.length > 0 && (
        <StageFooter
          onBack={stageIdx > 0 ? () => goStage(stageIdx - 1) : undefined}
          onNext={stageIdx < STAGES.length - 1 ? () => goStage(stageIdx + 1) : undefined}
          nextLabel={stageIdx < STAGES.length - 1 ? stageSteps[stageIdx + 1].label : undefined}
        />
      )}

      {/* Responsible Risk & Data Disclaimer */}
      <Card className="p-4 bg-stone-50 border-stone-200 text-xs text-stone-600 space-y-1">
        <div className="font-semibold text-stone-800">{t('agrishield.disclaimerTitle')}</div>
        <p>{t('agrishield.disclaimerBody')}</p>
      </Card>
    </div>
  )
}
