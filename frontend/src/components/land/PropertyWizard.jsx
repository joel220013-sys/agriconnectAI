import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../lib/api'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../context/AuthContext'
import { rupees } from '../../lib/format'
import { Badge, Button, Card, ErrorBox, Field, inputCls, Success } from '../ui'

const SOILS = ['red', 'black', 'alluvial', 'laterite', 'loamy', 'clay', 'sandy', 'unknown']
const WATERS = ['borewell', 'canal', 'river', 'open_well', 'drip', 'rainfed', 'multiple', 'none']
const WATER_AVAIL = ['year_round', 'seasonal', 'limited', 'none']
const TERRAINS = ['flat', 'gentle_slope', 'terraced', 'undulating', 'wetland']

/**
 * Simple 6-Step Agricultural Property Listing Wizard.
 * Supports Sell Land, Rent Land, Lease Land, and editing an existing listing.
 */
export default function PropertyWizard({ initialType = 'sale', editing = null, onSaved, onCancel }) {
  const { t } = useTranslation()
  const { profile } = useAuth()
  const [step, setStep] = useState(editing ? 2 : 1)
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState(null)
  const [msg, setMsg] = useState(null)

  const [form, setForm] = useState({
    listing_type: editing?.listing_type || initialType,
    title: editing?.title || '',
    state: editing?.state || profile?.state || '',
    district: editing?.district || profile?.district || '',
    village: editing?.village || profile?.village || '',
    landmark: editing?.landmark || '',
    lat: editing?.lat ?? '',
    lng: editing?.lng ?? '',
    exact_location_shared: editing?.exact_location_shared ?? false,
    total_area_acres: editing?.total_area_acres ?? '',
    soil_type: editing?.soil_type || 'red',
    water_source: editing?.water_source || 'borewell',
    water_availability: editing?.water_availability || 'year_round',
    has_borewell: editing?.has_borewell ?? true,
    has_electricity: editing?.has_electricity ?? true,
    has_road_access: editing?.has_road_access ?? true,
    road_type: editing?.road_type || 'village_road',
    current_crops: editing?.current_crops || '',
    terrain: editing?.terrain || 'flat',
    rainfall_mm: editing?.rainfall_mm ?? '',
    description: editing?.description || '',
    price_total: editing?.price_total ?? '',
    price_per_acre: editing?.price_per_acre ?? '',
    rent_amount: editing?.rent_amount ?? '',
    rent_period: editing?.rent_period || 'season',
    rental_duration_text: editing?.rental_duration_text || '',
    lease_amount: editing?.lease_amount ?? '',
    lease_duration_months: editing?.lease_duration_months ?? 24,
    permitted_crop_use: editing?.permitted_crop_use || '',
    usage_conditions: editing?.usage_conditions || '',
    available_from: editing?.available_from || new Date().toISOString().slice(0, 10),
    contact_phone: editing?.contact_phone || '',
    images: editing?.images || [],
  })

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))

  const autoCalcPrice = (nextTotal, nextAcres) => {
    const a = Number(nextAcres)
    const p = Number(nextTotal)
    if (a > 0 && p > 0) set('price_per_acre', String(Math.round(p / a)))
  }

  const useGps = () => {
    if (!navigator.geolocation) return
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        set('lat', Number(pos.coords.latitude.toFixed(5)))
        set('lng', Number(pos.coords.longitude.toFixed(5)))
      },
      () => {},
    )
  }

  const uploadPhotos = async (e) => {
    const files = [...(e.target.files || [])]
    if (!files.length || !profile) return
    setUploading(true)
    setError(null)
    try {
      const urls = [...form.images]
      for (const file of files.slice(0, 6)) {
        const ext = (file.name.split('.').pop() || 'jpg').toLowerCase()
        const path = `${profile.id}/land-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.${ext}`
        const { error: upErr } = await supabase.storage.from('land-images').upload(path, file)
        if (upErr) throw upErr
        const { data } = supabase.storage.from('land-images').getPublicUrl(path)
        urls.push(data.publicUrl)
      }
      set('images', urls)
    } catch (err) {
      setError(err)
    } finally {
      setUploading(false)
      e.target.value = ''
    }
  }

  const validateStep = (s) => {
    setError(null)
    if (s === 2 && (!form.state.trim() || !form.district.trim())) {
      setError(t('land.errLocationRequired'))
      return false
    }
    if (s === 3 && (!form.title.trim() || !(Number(form.total_area_acres) > 0))) {
      setError(t('land.errInfoRequired'))
      return false
    }
    if (s === 4) {
      if (form.listing_type === 'sale' && !(Number(form.price_total) > 0)) {
        setError(t('land.errPriceRequired'))
        return false
      }
      if (form.listing_type === 'rent' && !(Number(form.rent_amount) > 0)) {
        setError(t('land.errRentRequired'))
        return false
      }
      if (form.listing_type === 'lease' && !(Number(form.lease_amount) > 0)) {
        setError(t('land.errLeaseRequired'))
        return false
      }
    }
    return true
  }

  const next = () => {
    if (validateStep(step)) setStep((s) => Math.min(6, s + 1))
  }

  const publish = async () => {
    setBusy(true)
    setError(null)
    setMsg(null)
    try {
      const payload = {
        listing_type: form.listing_type,
        title: form.title.trim(),
        state: form.state.trim(),
        district: form.district.trim(),
        village: form.village.trim(),
        landmark: form.landmark.trim(),
        lat: form.lat !== '' ? Number(form.lat) : null,
        lng: form.lng !== '' ? Number(form.lng) : null,
        exact_location_shared: !!form.exact_location_shared,
        total_area_acres: Number(form.total_area_acres),
        soil_type: form.soil_type,
        water_source: form.water_source,
        water_availability: form.water_availability,
        has_borewell: !!form.has_borewell,
        has_electricity: !!form.has_electricity,
        has_road_access: !!form.has_road_access,
        road_type: form.road_type,
        current_crops: form.current_crops.trim(),
        terrain: form.terrain,
        rainfall_mm: form.rainfall_mm !== '' ? Number(form.rainfall_mm) : null,
        description: form.description.trim(),
        price_total: form.listing_type === 'sale' && form.price_total ? Number(form.price_total) : null,
        price_per_acre: form.listing_type === 'sale' && form.price_per_acre ? Number(form.price_per_acre) : null,
        rent_amount: form.listing_type === 'rent' && form.rent_amount ? Number(form.rent_amount) : null,
        rent_period: form.listing_type === 'rent' ? form.rent_period : null,
        rental_duration_text: form.rental_duration_text.trim(),
        lease_amount: form.listing_type === 'lease' && form.lease_amount ? Number(form.lease_amount) : null,
        lease_duration_months: form.listing_type === 'lease' && form.lease_duration_months ? Number(form.lease_duration_months) : null,
        permitted_crop_use: form.permitted_crop_use.trim(),
        usage_conditions: form.usage_conditions.trim(),
        available_from: form.available_from || null,
        contact_phone: form.contact_phone.trim(),
        images: form.images,
      }

      const saved = editing
        ? await api(`/land/listings/${editing.id}`, { method: 'PATCH', body: payload })
        : await api('/land/listings', { method: 'POST', body: payload })

      setMsg(t('land.publishedOk'))
      onSaved?.(saved)
    } catch (err) {
      setError(err)
    } finally {
      setBusy(false)
    }
  }

  const steps = [1, 2, 3, 4, 5, 6]

  return (
    <Card className="p-4 sm:p-6 space-y-5 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold text-stone-900">
            {editing ? t('land.editListingTitle') : t('land.wizardTitle')}
          </h2>
          <p className="text-xs text-stone-500">{t('land.stepProgress', { step, total: 6 })}</p>
        </div>
        {onCancel && <Button type="button" variant="ghost" size="sm" onClick={onCancel}>{t('common.cancel')}</Button>}
      </div>

      {/* Step progress strip */}
      <div className="grid grid-cols-6 gap-1.5">
        {steps.map((n) => (
          <button
            key={n}
            type="button"
            onClick={() => (n < step ? setStep(n) : null)}
            className={`h-2.5 rounded-full transition ${n <= step ? 'bg-green-700' : 'bg-stone-200'}`}
            aria-label={`${t('land.stepWord')} ${n}`}
          />
        ))}
      </div>

      <Success>{msg}</Success>
      <ErrorBox error={error} />

      {/* STEP 1: Choose purpose */}
      {step === 1 && (
        <div className="space-y-3">
          <h3 className="font-bold text-base text-stone-900">{t('land.step1Title')}</h3>
          <div className="grid sm:grid-cols-3 gap-3">
            {[
              ['sale', '🏡', t('land.optSell'), t('land.optSellDesc')],
              ['rent', '🌱', t('land.optRent'), t('land.optRentDesc')],
              ['lease', '📜', t('land.optLease'), t('land.optLeaseDesc')],
            ].map(([val, icon, title, desc]) => (
              <button
                key={val}
                type="button"
                onClick={() => { set('listing_type', val); setStep(2) }}
                className={`text-start p-4 rounded-2xl border-2 transition min-h-[110px] space-y-1.5 ${
                  form.listing_type === val ? 'border-green-800 bg-green-50' : 'border-stone-200 bg-white hover:border-green-700'
                }`}
              >
                <div className="text-2xl">{icon}</div>
                <div className="font-bold text-base text-stone-900">{title}</div>
                <div className="text-xs text-stone-600">{desc}</div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* STEP 2: Location */}
      {step === 2 && (
        <div className="space-y-4">
          <h3 className="font-bold text-base text-stone-900">{t('land.step2Title')}</h3>
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label={t('profile.state')}><input className={inputCls} value={form.state} onChange={(e) => set('state', e.target.value)} required /></Field>
            <Field label={t('profile.district')}><input className={inputCls} value={form.district} onChange={(e) => set('district', e.target.value)} required /></Field>
            <Field label={t('profile.village')}><input className={inputCls} value={form.village} onChange={(e) => set('village', e.target.value)} /></Field>
            <Field label={t('land.landmark')}><input className={inputCls} value={form.landmark} onChange={(e) => set('landmark', e.target.value)} placeholder={t('land.landmarkPlaceholder')} /></Field>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-stone-50 border border-stone-200 p-3 text-xs">
            <div className="space-y-1">
              <label className="flex items-center gap-2 font-semibold text-stone-800 cursor-pointer">
                <input type="checkbox" className="w-4 h-4 accent-green-800" checked={form.exact_location_shared} onChange={(e) => set('exact_location_shared', e.target.checked)} />
                <span>{t('land.shareExactPin')}</span>
              </label>
              <div className="text-stone-500">{t('land.privacyPinHint')}</div>
            </div>
            <Button type="button" size="sm" variant="secondary" onClick={useGps}>{t('machine.useGpsBtn')}</Button>
          </div>
        </div>
      )}

      {/* STEP 3: Land information */}
      {step === 3 && (
        <div className="space-y-4">
          <h3 className="font-bold text-base text-stone-900">{t('land.step3Title')}</h3>
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label={t('land.landTitle')} className="sm:col-span-2">
              <input className={inputCls} value={form.title} onChange={(e) => set('title', e.target.value)} placeholder={t('land.titlePlaceholder')} required />
            </Field>
            <Field label={`${t('land.totalArea')} (${t('land.acres')})`}>
              <input
                type="number"
                step="0.01"
                min="0.05"
                className={inputCls}
                value={form.total_area_acres}
                onChange={(e) => { set('total_area_acres', e.target.value); autoCalcPrice(form.price_total, e.target.value) }}
                required
              />
            </Field>
            <Field label={t('land.soilType')}>
              <select className={inputCls} value={form.soil_type} onChange={(e) => set('soil_type', e.target.value)}>
                {SOILS.map((s) => <option key={s} value={s}>{t(`land.soil_${s}`)}</option>)}
              </select>
            </Field>
            <Field label={t('land.waterSource')}>
              <select className={inputCls} value={form.water_source} onChange={(e) => set('water_source', e.target.value)}>
                {WATERS.map((w) => <option key={w} value={w}>{t(`land.water_${w}`)}</option>)}
              </select>
            </Field>
            <Field label={t('land.waterAvailability')}>
              <select className={inputCls} value={form.water_availability} onChange={(e) => set('water_availability', e.target.value)}>
                {WATER_AVAIL.map((w) => <option key={w} value={w}>{t(`land.waterAvail_${w}`)}</option>)}
              </select>
            </Field>
            <Field label={t('land.currentCrops')}>
              <input className={inputCls} value={form.current_crops} onChange={(e) => set('current_crops', e.target.value)} placeholder="e.g. Ragi, Arecanut" />
            </Field>
            <Field label={t('land.terrainLabel')}>
              <select className={inputCls} value={form.terrain} onChange={(e) => set('terrain', e.target.value)}>
                {TERRAINS.map((tr) => <option key={tr} value={tr}>{t(`land.terrain_${tr}`)}</option>)}
              </select>
            </Field>
          </div>
          <div className="flex flex-wrap gap-4 pt-1 text-sm">
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" className="w-5 h-5 accent-green-800" checked={form.has_borewell} onChange={(e) => set('has_borewell', e.target.checked)} />
              <span>💧 {t('land.borewellAvailable')}</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" className="w-5 h-5 accent-green-800" checked={form.has_electricity} onChange={(e) => set('has_electricity', e.target.checked)} />
              <span>⚡ {t('land.electricity')}</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" className="w-5 h-5 accent-green-800" checked={form.has_road_access} onChange={(e) => set('has_road_access', e.target.checked)} />
              <span>🛣️ {t('land.roadAccess')}</span>
            </label>
          </div>
          <Field label={t('listing.description')}>
            <textarea rows={2} className={inputCls} value={form.description} onChange={(e) => set('description', e.target.value)} />
          </Field>
        </div>
      )}

      {/* STEP 4: Price and availability */}
      {step === 4 && (
        <div className="space-y-4">
          <h3 className="font-bold text-base text-stone-900">{t('land.step4Title')}</h3>
          <div className="grid sm:grid-cols-2 gap-3">
            {form.listing_type === 'sale' && (
              <>
                <Field label={t('land.expectedPrice')}>
                  <input
                    type="number"
                    min="1000"
                    className={inputCls}
                    value={form.price_total}
                    onChange={(e) => { set('price_total', e.target.value); autoCalcPrice(e.target.value, form.total_area_acres) }}
                    required
                  />
                </Field>
                <Field label={t('land.pricePerAcre')}>
                  <input type="number" min="100" className={inputCls} value={form.price_per_acre} onChange={(e) => set('price_per_acre', e.target.value)} />
                </Field>
              </>
            )}

            {form.listing_type === 'rent' && (
              <>
                <Field label={t('land.rentAmount')}>
                  <input type="number" min="500" className={inputCls} value={form.rent_amount} onChange={(e) => set('rent_amount', e.target.value)} required />
                </Field>
                <Field label={t('land.rentPeriod')}>
                  <select className={inputCls} value={form.rent_period} onChange={(e) => set('rent_period', e.target.value)}>
                    <option value="season">{t('land.period_season')}</option>
                    <option value="month">{t('land.period_month')}</option>
                    <option value="year">{t('land.period_year')}</option>
                  </select>
                </Field>
                <Field label={t('land.rentalDuration')}>
                  <input className={inputCls} value={form.rental_duration_text} onChange={(e) => set('rental_duration_text', e.target.value)} placeholder="e.g. 6–12 months" />
                </Field>
                <Field label={t('land.permittedUse')}>
                  <input className={inputCls} value={form.permitted_crop_use} onChange={(e) => set('permitted_crop_use', e.target.value)} placeholder="e.g. Seasonal crops, vegetables" />
                </Field>
              </>
            )}

            {form.listing_type === 'lease' && (
              <>
                <Field label={t('land.leaseAmount')}>
                  <input type="number" min="1000" className={inputCls} value={form.lease_amount} onChange={(e) => set('lease_amount', e.target.value)} required />
                </Field>
                <Field label={`${t('land.leaseDuration')} (${t('land.months')})`}>
                  <input type="number" min="6" max="360" className={inputCls} value={form.lease_duration_months} onChange={(e) => set('lease_duration_months', e.target.value)} required />
                </Field>
                <Field label={t('land.usageConditions')} className="sm:col-span-2">
                  <input className={inputCls} value={form.usage_conditions} onChange={(e) => set('usage_conditions', e.target.value)} placeholder={t('land.usageConditionsPlaceholder')} />
                </Field>
              </>
            )}

            <Field label={t('land.availableFrom')}>
              <input type="date" className={inputCls} value={form.available_from} onChange={(e) => set('available_from', e.target.value)} />
            </Field>
            <Field label={t('land.contactPhoneLabel')}>
              <input type="tel" className={inputCls} value={form.contact_phone} onChange={(e) => set('contact_phone', e.target.value)} placeholder="98XXXXXXXX" />
            </Field>
          </div>
        </div>
      )}

      {/* STEP 5: Upload photos */}
      {step === 5 && (
        <div className="space-y-4">
          <h3 className="font-bold text-base text-stone-900">{t('land.step5Title')}</h3>
          <p className="text-xs text-stone-600">{t('land.photoHelp')}</p>
          <input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={uploadPhotos} className="block text-sm" />
          {uploading && <p className="text-xs text-green-800">{t('common.loading')}</p>}
          {form.images.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {form.images.map((src, i) => (
                <div key={src} className="relative rounded-xl overflow-hidden border border-stone-200 h-28 bg-stone-50">
                  <img src={src} alt="" className="w-full h-full object-cover" />
                  <button
                    type="button"
                    onClick={() => set('images', form.images.filter((_, idx) => idx !== i))}
                    className="absolute top-1 end-1 bg-black/70 text-white rounded-full w-6 h-6 text-xs"
                    aria-label="Remove"
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* STEP 6: Review & Publish */}
      {step === 6 && (
        <div className="space-y-4">
          <h3 className="font-bold text-base text-stone-900">{t('land.step6Title')}</h3>
          <div className="rounded-2xl border border-stone-200 bg-stone-50 p-4 space-y-2 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-bold text-lg text-stone-900">{form.title}</div>
              <Badge tone="green">{t(`land.type_${form.listing_type}`)}</Badge>
            </div>
            <div className="text-stone-600">📍 {[form.village, form.district, form.state].filter(Boolean).join(', ')}</div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-2 text-xs">
              <div><b>{t('land.totalArea')}:</b> {form.total_area_acres} {t('land.acres')}</div>
              <div><b>{t('land.soilType')}:</b> {t(`land.soil_${form.soil_type}`)}</div>
              <div><b>{t('land.waterSource')}:</b> {t(`land.water_${form.water_source}`)}</div>
              <div>
                <b>{t('land.priceOrRent')}:</b>{' '}
                {form.listing_type === 'sale'
                  ? rupees(form.price_total)
                  : form.listing_type === 'rent'
                    ? `${rupees(form.rent_amount)} / ${form.rent_period}`
                    : `${rupees(form.lease_amount)} (${form.lease_duration_months}m)`}
              </div>
              <div><b>{t('land.availableFrom')}:</b> {form.available_from}</div>
              <div><b>{t('land.photosCount')}:</b> {form.images.length}</div>
            </div>
          </div>
        </div>
      )}

      {/* Navigation Buttons (Large Farmer-Friendly Tap Targets) */}
      <div className="flex flex-wrap justify-between gap-3 pt-2 border-t border-stone-100">
        {step > 1 ? (
          <Button type="button" variant="secondary" className="min-h-[46px] px-5" onClick={() => setStep((s) => s - 1)}>
            ← {t('land.backStep')}
          </Button>
        ) : <div />}

        {step < 6 ? (
          <Button type="button" className="min-h-[46px] px-6" onClick={next}>
            {t('land.nextStep')} →
          </Button>
        ) : (
          <Button type="button" className="min-h-[46px] px-6" loading={busy} onClick={publish}>
            {editing ? t('land.saveChanges') : t('land.publishNow')}
          </Button>
        )}
      </div>
    </Card>
  )
}
