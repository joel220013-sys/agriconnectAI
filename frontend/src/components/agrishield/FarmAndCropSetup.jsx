import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { date } from '../../lib/format'
import { Badge, Button, Card, Field, inputCls } from '../ui'

const SOIL_TYPES = ['red', 'black', 'alluvial', 'laterite', 'loamy', 'clay', 'sandy', 'unknown']
const RETENTIONS = ['low', 'moderate', 'high']
const DRAINAGES = ['poor', 'moderate', 'good']
const IRRIGATIONS = ['rainfed', 'canal', 'drip', 'sprinkler', 'borewell', 'other']
export const GROWTH_STAGES = [
  'seedling', 'vegetative', 'flowering', 'fruiting_grain_fill', 'maturity_harvest', 'post_harvest',
]

export default function FarmAndCropSetup({
  farms,
  selectedFarm,
  crops,
  profileDefaults,
  cropCatalogue,
  onCreateFarm,
  onUpdateFarm,
  onAddCrop,
  onUpdateCrop,
  busy,
}) {
  const { t } = useTranslation()
  const [gpsStatus, setGpsStatus] = useState('')
  const [newFarmMode, setNewFarmMode] = useState(!selectedFarm)
  const [farmForm, setFarmForm] = useState({
    farm_name: selectedFarm?.farm_name || t('agrishield.defaultFarmName'),
    state: selectedFarm?.state || profileDefaults?.state || '',
    district: selectedFarm?.district || profileDefaults?.district || '',
    village: selectedFarm?.village || profileDefaults?.village || '',
    lat: selectedFarm?.lat ?? '',
    lng: selectedFarm?.lng ?? '',
    gps_permission_granted: selectedFarm?.gps_permission_granted || false,
    soil_type: selectedFarm?.soil_type || 'unknown',
    water_retention: selectedFarm?.water_retention || 'moderate',
    drainage_quality: selectedFarm?.drainage_quality || 'moderate',
    irrigation_method: selectedFarm?.irrigation_method || profileDefaults?.irrigation || 'rainfed',
    area_acres: selectedFarm?.area_acres ?? profileDefaults?.land_acres ?? '',
    notes: selectedFarm?.notes || '',
  })

  const [cropForm, setCropForm] = useState({
    crop_id: profileDefaults?.suggested_crops?.[0] || cropCatalogue?.[0]?.id || '',
    variety: '',
    growth_stage: 'vegetative',
    sowing_date: '',
    expected_harvest_date: '',
    irrigation_method: selectedFarm?.irrigation_method || 'rainfed',
    notes: '',
  })

  useEffect(() => {
    if (!newFarmMode && selectedFarm) {
      setFarmForm({
        farm_name: selectedFarm.farm_name || '',
        state: selectedFarm.state || '',
        district: selectedFarm.district || '',
        village: selectedFarm.village || '',
        lat: selectedFarm.lat ?? '',
        lng: selectedFarm.lng ?? '',
        gps_permission_granted: Boolean(selectedFarm.gps_permission_granted),
        soil_type: selectedFarm.soil_type || 'unknown',
        water_retention: selectedFarm.water_retention || 'moderate',
        drainage_quality: selectedFarm.drainage_quality || 'moderate',
        irrigation_method: selectedFarm.irrigation_method || 'rainfed',
        area_acres: selectedFarm.area_acres ?? '',
        notes: selectedFarm.notes || '',
      })
    }
  }, [selectedFarm, newFarmMode])

  useEffect(() => {
    if (!cropForm.crop_id && (profileDefaults?.suggested_crops?.[0] || cropCatalogue?.[0]?.id)) {
      setCropForm((prev) => ({
        ...prev,
        crop_id: profileDefaults?.suggested_crops?.[0] || cropCatalogue?.[0]?.id || '',
      }))
    }
  }, [profileDefaults, cropCatalogue, cropForm.crop_id])

  function requestGps() {
    if (!navigator.geolocation) {
      setGpsStatus(t('agrishield.gpsUnsupported'))
      return
    }
    setGpsStatus(t('agrishield.gpsRequesting'))
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setFarmForm((prev) => ({
          ...prev,
          lat: Number(pos.coords.latitude.toFixed(5)),
          lng: Number(pos.coords.longitude.toFixed(5)),
          gps_permission_granted: true,
        }))
        setGpsStatus(t('agrishield.gpsCaptured'))
      },
      () => {
        setFarmForm((prev) => ({ ...prev, gps_permission_granted: false }))
        setGpsStatus(t('agrishield.gpsDeniedFallback'))
      },
      { enableHighAccuracy: false, timeout: 8000 },
    )
  }

  async function submitFarm(e) {
    e.preventDefault()
    const payload = {
      farm_name: farmForm.farm_name,
      state: farmForm.state,
      district: farmForm.district,
      village: farmForm.village,
      lat: farmForm.lat === '' || farmForm.lat === null ? null : Number(farmForm.lat),
      lng: farmForm.lng === '' || farmForm.lng === null ? null : Number(farmForm.lng),
      gps_permission_granted: Boolean(farmForm.gps_permission_granted),
      soil_type: farmForm.soil_type,
      water_retention: farmForm.water_retention,
      drainage_quality: farmForm.drainage_quality,
      irrigation_method: farmForm.irrigation_method,
      area_acres: farmForm.area_acres === '' || farmForm.area_acres === null ? null : Number(farmForm.area_acres),
      notes: farmForm.notes,
    }
    if (newFarmMode || !selectedFarm) {
      await onCreateFarm(payload)
      setNewFarmMode(false)
    } else {
      await onUpdateFarm(selectedFarm.id, payload)
    }
  }

  async function submitCrop(e) {
    e.preventDefault()
    if (!selectedFarm?.id || !cropForm.crop_id) return
    await onAddCrop({
      farm_id: selectedFarm.id,
      crop_id: cropForm.crop_id,
      variety: cropForm.variety,
      growth_stage: cropForm.growth_stage,
      sowing_date: cropForm.sowing_date || null,
      expected_harvest_date: cropForm.expected_harvest_date || null,
      irrigation_method: cropForm.irrigation_method || null,
      notes: cropForm.notes,
    })
    setCropForm((prev) => ({ ...prev, variety: '', sowing_date: '', expected_harvest_date: '', notes: '' }))
  }

  const suggested = profileDefaults?.suggested_crops || []

  return (
    <section aria-labelledby="agrishield-setup-heading" className="grid grid-cols-1 lg:grid-cols-2 gap-4 min-w-0">
      {/* Farm Profile & Location Setup */}
      <Card className="p-4 sm:p-5 space-y-4 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 id="agrishield-setup-heading" className="text-lg font-bold text-stone-900">
              {newFarmMode ? t('agrishield.addNewFarm') : t('agrishield.farmLocationSoil')}
            </h2>
            <p className="text-xs text-stone-500 mt-0.5">{t('agrishield.locationPrivacyNote')}</p>
          </div>
          {farms?.length > 0 && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => {
                if (newFarmMode) {
                  setNewFarmMode(false)
                } else {
                  setNewFarmMode(true)
                  setFarmForm({
                    farm_name: '',
                    state: profileDefaults?.state || '',
                    district: profileDefaults?.district || '',
                    village: profileDefaults?.village || '',
                    lat: '',
                    lng: '',
                    gps_permission_granted: false,
                    soil_type: 'unknown',
                    water_retention: 'moderate',
                    drainage_quality: 'moderate',
                    irrigation_method: profileDefaults?.irrigation || 'rainfed',
                    area_acres: '',
                    notes: '',
                  })
                }
              }}
            >
              {newFarmMode ? t('agrishield.editCurrentFarm') : t('agrishield.addAnotherPlot')}
            </Button>
          )}
        </div>

        <form onSubmit={submitFarm} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label={t('agrishield.farmName')}>
              <input
                required
                className={inputCls}
                value={farmForm.farm_name}
                onChange={(e) => setFarmForm({ ...farmForm, farm_name: e.target.value })}
                placeholder={t('agrishield.defaultFarmName')}
              />
            </Field>
            <Field label={t('agrishield.areaAcres')}>
              <input
                type="number"
                min="0.05"
                max="10000"
                step="0.1"
                className={inputCls}
                value={farmForm.area_acres}
                onChange={(e) => setFarmForm({ ...farmForm, area_acres: e.target.value })}
              />
            </Field>
            <Field label={t('profile.state')}>
              <input
                required
                className={inputCls}
                value={farmForm.state}
                onChange={(e) => setFarmForm({ ...farmForm, state: e.target.value })}
              />
            </Field>
            <Field label={t('profile.district')}>
              <input
                required
                className={inputCls}
                value={farmForm.district}
                onChange={(e) => setFarmForm({ ...farmForm, district: e.target.value })}
              />
            </Field>
            <Field label={t('profile.village')}>
              <input
                className={inputCls}
                value={farmForm.village}
                onChange={(e) => setFarmForm({ ...farmForm, village: e.target.value })}
              />
            </Field>
            <Field label={t('agrishield.irrigationMethod')}>
              <select
                className={inputCls}
                value={farmForm.irrigation_method}
                onChange={(e) => setFarmForm({ ...farmForm, irrigation_method: e.target.value })}
              >
                {IRRIGATIONS.map((m) => (
                  <option key={m} value={m}>
                    {t(`agrishield.irrigations.${m}`, { defaultValue: m })}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t('agrishield.soilType')}>
              <select
                className={inputCls}
                value={farmForm.soil_type}
                onChange={(e) => setFarmForm({ ...farmForm, soil_type: e.target.value })}
              >
                {SOIL_TYPES.map((s) => (
                  <option key={s} value={s}>
                    {t(`agrishield.soilTypes.${s}`, { defaultValue: s.replace('_', ' ') })}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t('agrishield.waterRetention')}>
              <select
                className={inputCls}
                value={farmForm.water_retention}
                onChange={(e) => setFarmForm({ ...farmForm, water_retention: e.target.value })}
              >
                {RETENTIONS.map((r) => (
                  <option key={r} value={r}>
                    {t(`agrishield.levels.${r}`, { defaultValue: r })}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t('agrishield.drainage')}>
              <select
                className={inputCls}
                value={farmForm.drainage_quality}
                onChange={(e) => setFarmForm({ ...farmForm, drainage_quality: e.target.value })}
              >
                {DRAINAGES.map((d) => (
                  <option key={d} value={d}>
                    {t(`agrishield.drainages.${d}`, { defaultValue: d })}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          <div className="rounded-xl border border-stone-200 bg-stone-50 p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-stone-700">
              <div className="font-semibold">
                {farmForm.lat && farmForm.lng
                  ? `${t('agrishield.coordsActive')}: ${Number(farmForm.lat).toFixed(3)}, ${Number(farmForm.lng).toFixed(3)}`
                  : t('agrishield.coordsManualFallback')}
              </div>
              {gpsStatus && <div className="text-stone-500 mt-0.5">{gpsStatus}</div>}
            </div>
            <Button type="button" size="sm" variant="secondary" onClick={requestGps}>
              {t('agrishield.useGps')}
            </Button>
          </div>

          <div className="flex justify-end">
            <Button type="submit" loading={busy}>
              {newFarmMode ? t('agrishield.saveNewFarm') : t('agrishield.updateFarm')}
            </Button>
          </div>
        </form>
      </Card>

      {/* Crop Registration & Growth Stage Manager */}
      <Card className="p-4 sm:p-5 space-y-4 min-w-0">
        <div>
          <h3 className="text-lg font-bold text-stone-900">{t('agrishield.cropsTitle')}</h3>
          <p className="text-xs text-stone-500 mt-0.5">{t('agrishield.cropsSub')}</p>
        </div>

        {suggested.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-xs font-medium text-stone-600">{t('agrishield.fromYourProfile')}:</div>
            <div className="flex flex-wrap gap-1.5">
              {suggested.map((cid) => {
                const match = cropCatalogue?.find((c) => c.id === cid)
                return (
                  <button
                    key={cid}
                    type="button"
                    onClick={() => setCropForm((prev) => ({ ...prev, crop_id: cid }))}
                    className={`px-2.5 py-1 rounded-full text-xs font-semibold border transition ${
                      cropForm.crop_id === cid
                        ? 'bg-green-800 text-white border-green-800'
                        : 'bg-green-50 text-green-900 border-green-200 hover:bg-green-100'
                    }`}
                  >
                    + {match?.name_en || cid}
                  </button>
                )
              })}
            </div>
          </div>
        )}

        <form onSubmit={submitCrop} className="space-y-3 border-b border-stone-200 pb-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label={t('agrishield.selectCrop')}>
              <select
                required
                className={inputCls}
                value={cropForm.crop_id}
                onChange={(e) => setCropForm({ ...cropForm, crop_id: e.target.value })}
              >
                {(cropCatalogue || []).map((c) => (
                  <option key={c.id} value={c.id}>{c.name_en}</option>
                ))}
              </select>
            </Field>
            <Field label={t('agrishield.growthStage')}>
              <select
                className={inputCls}
                value={cropForm.growth_stage}
                onChange={(e) => setCropForm({ ...cropForm, growth_stage: e.target.value })}
              >
                {GROWTH_STAGES.map((s) => (
                  <option key={s} value={s}>
                    {t(`agrishield.stages.${s}`, { defaultValue: s.replace(/_/g, ' ') })}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t('agrishield.variety')}>
              <input
                className={inputCls}
                placeholder={t('agrishield.varietyPlaceholder')}
                value={cropForm.variety}
                onChange={(e) => setCropForm({ ...cropForm, variety: e.target.value })}
              />
            </Field>
            <Field label={t('agrishield.irrigationMethod')}>
              <select
                className={inputCls}
                value={cropForm.irrigation_method}
                onChange={(e) => setCropForm({ ...cropForm, irrigation_method: e.target.value })}
              >
                {IRRIGATIONS.map((m) => (
                  <option key={m} value={m}>
                    {t(`agrishield.irrigations.${m}`, { defaultValue: m })}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t('agrishield.sowingDate')}>
              <input
                type="date"
                className={inputCls}
                value={cropForm.sowing_date}
                onChange={(e) => setCropForm({ ...cropForm, sowing_date: e.target.value })}
              />
            </Field>
            <Field label={t('agrishield.expectedHarvestDate')}>
              <input
                type="date"
                className={inputCls}
                value={cropForm.expected_harvest_date}
                onChange={(e) => setCropForm({ ...cropForm, expected_harvest_date: e.target.value })}
              />
            </Field>
          </div>
          <div className="flex justify-end">
            <Button type="submit" size="sm" loading={busy} disabled={!selectedFarm}>
              {t('agrishield.addCrop')}
            </Button>
          </div>
        </form>

        {/* Registered Crops on Selected Farm */}
        <div className="space-y-2.5">
          <div className="text-xs font-bold uppercase tracking-wide text-stone-600">
            {t('agrishield.registeredCrops', { count: crops?.length || 0 })}
          </div>
          {!crops?.length ? (
            <p className="text-sm text-stone-500">{t('agrishield.noCropsYet')}</p>
          ) : (
            <ul className="space-y-2.5">
              {crops.map((c) => (
                <li key={c.id} className="rounded-xl border border-stone-200 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-stone-900">{c.crop_name}</span>
                      {c.variety && <Badge tone="stone">{c.variety}</Badge>}
                    </div>
                    <div className="text-xs text-stone-500 mt-0.5">
                      {c.sowing_date ? `${t('agrishield.sowingDate')}: ${date(c.sowing_date)} · ` : ''}
                      {c.expected_harvest_date ? `${t('agrishield.expectedHarvestDate')}: ${date(c.expected_harvest_date)}` : ''}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0 max-w-full">
                    <select
                      aria-label={`${c.crop_name} ${t('agrishield.growthStage')}`}
                      className="max-w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-800"
                      value={c.growth_stage}
                      disabled={busy}
                      onChange={(e) => onUpdateCrop(c.id, { growth_stage: e.target.value })}
                    >
                      {GROWTH_STAGES.map((s) => (
                        <option key={s} value={s}>
                          {t(`agrishield.stages.${s}`, { defaultValue: s.replace(/_/g, ' ') })}
                        </option>
                      ))}
                    </select>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => onUpdateCrop(c.id, { active: false })}
                    >
                      {t('agrishield.archiveCrop')}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Card>
    </section>
  )
}
