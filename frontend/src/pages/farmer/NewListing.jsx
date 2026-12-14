import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { supabase, unwrap, publicUrl } from '../../lib/supabase'
import { api } from '../../lib/api'
import { useAuth } from '../../context/AuthContext'
import { Button, Card, ErrorBox, Field, inputCls, PageTitle, Success } from '../../components/ui'
import { date, dateTime, localInput, rupees } from '../../lib/format'
import { cropName, getCrop } from '../../lib/crops'
import CropPicker from '../../components/CropPicker'
import CropImage from '../../components/CropImage'
import SpeakButton from '../../components/SpeakButton'
import { Icon3D, StageFooter, StageHead, StageNav } from '../../components/Stages'

const STEPS = [['crop', 'sheaf-of-rice'], ['details', 'balance-scale'], ['price', 'coin'], ['delivery', 'delivery-truck']]
const DELIVERY = [['farm_pickup', 'farmPickup'], ['deliver_to_buyer', 'deliverToBuyer'], ['mandi_handover', 'mandiHandover']]
export default function NewListing() {
  const { t } = useTranslation()
  const nav = useNavigate()
  const { state } = useLocation()            // prefill from the AI assistant
  const { profile } = useAuth()
  const [f, setF] = useState({
    crop_id: '', variety: '', quantity: '', unit: 'quintal', quality_grade: 'B', harvest_date: '',
    expected_price: '', min_price: '', description: '', delivery_options: ['farm_pickup'], bid_end_at: '',
    ...(state?.prefill || {}),
  })
  const [files, setFiles] = useState([])
  const [previews, setPreviews] = useState([])
  const [hint, setHint] = useState(null)
  const [quality, setQuality] = useState(null)
  const [busy, setBusy] = useState(false)
  const [aiBusy, setAiBusy] = useState(false)
  const [error, setError] = useState(null)
  const [step, setStep] = useState(state?.prefill?.crop_id ? 1 : 0)
  const [reached, setReached] = useState(state?.prefill?.crop_id ? 1 : 0)

  useEffect(() => {
    const urls = files.map((fl) => URL.createObjectURL(fl))
    setPreviews(urls)
    return () => urls.forEach((u) => URL.revokeObjectURL(u))
  }, [files])

  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const unitFactor = { kg: 0.01, quintal: 1, tonne: 10 }[f.unit]   // market prices are per quintal

  const suggest = async () => {
    if (!f.crop_id) return
    setAiBusy(true); setError(null)
    try {
      const d = await api(`/market/insights?crop=${f.crop_id}`)
      if (!d.markets?.length) throw new Error('No market data for this crop yet')
      const best = Math.max(...d.markets.map((m) => m.modal_price))
      const g = { A: 1.08, B: 1, C: 0.88 }[f.quality_grade]
      setF((x) => ({ ...x, expected_price: Math.round(best * g * unitFactor * 100) / 100,
        min_price: Math.round(d.average_price * g * 0.95 * unitFactor * 100) / 100 }))
      setHint(t('listing.suggested', { avg: rupees(d.average_price), best: rupees(best) })
        + (d.data_source !== 'real' ? ` ${t('listing.suggestedDemo')}` : ''))
    } catch (e) { setError(e) } finally { setAiBusy(false) }
  }

  const checkQuality = async () => {
    if (!files[0]) return
    setAiBusy(true); setError(null)
    try {
      const form = new FormData(); form.append('image', files[0])
      const q = await api('/quality/grade', { method: 'POST', form })
      setQuality(q)
      if (q.grade) setF((x) => ({ ...x, quality_grade: q.grade }))
    } catch (e) { setError(e) } finally { setAiBusy(false) }
  }

  // what must be filled before moving on from each stage
  const stepError = (i) => {
    if (i === 0 && !f.crop_id) return t('stages.needCrop')
    if (i === 1 && !(Number(f.quantity) > 0)) return t('stages.needQuantity')
    if (i === 2 && !(Number(f.expected_price) > 0 && Number(f.min_price) > 0)) return t('stages.needPrice')
    if (i === 2 && Number(f.min_price) > Number(f.expected_price)) return t('stages.minAboveExpected')
    if (i === 3 && !f.delivery_options.length) return t('stages.needDelivery')
    return null
  }
  const go = (i) => { setError(null); setStep(i); setReached((r) => Math.max(r, i)); window.scrollTo({ top: 0, behavior: 'smooth' }) }
  const next = () => {
    const msg = stepError(step)
    if (msg) { setError(new Error(msg)); return }
    go(step + 1)
  }

  const submit = async (e) => {
    e.preventDefault()
    if (step < STEPS.length - 1) { next(); return }      // Enter key on an earlier stage = Next
    for (let i = 0; i < STEPS.length; i++) {
      const msg = stepError(i)
      if (msg) { setError(new Error(msg)); go(i); return }
    }
    if (f.bid_end_at && new Date(f.bid_end_at) < new Date(Date.now() + 15 * 60 * 1000)) {
      setError(new Error(t('listing.deadlineTooSoon'))); return
    }
    setBusy(true); setError(null)
    try {
      const images = []
      for (const file of files.slice(0, 5)) {
        const path = `${profile.id}/${Date.now()}-${file.name.replace(/[^\w.-]/g, '_')}`
        unwrap(await supabase.storage.from('listing-images').upload(path, file, { contentType: file.type }))
        images.push(publicUrl('listing-images', path))
      }
      const row = unwrap(await supabase.from('listings').insert({
        farmer_id: profile.id, crop_id: f.crop_id, variety: f.variety || null, quantity: Number(f.quantity), unit: f.unit,
        quality_grade: f.quality_grade, harvest_date: f.harvest_date || null, expected_price: Number(f.expected_price),
        min_price: Number(f.min_price), description: f.description || null, delivery_options: f.delivery_options, images,
        bid_end_at: f.bid_end_at ? new Date(f.bid_end_at).toISOString() : null,
      }).select('id').single())
      nav(`/listing/${row.id}`, { state: { justPublished: true } })
    } catch (err) { setError(err) } finally { setBusy(false) }
  }

  const steps = STEPS.map(([key, icon]) => ({ key, icon, label: t(`stages.sell.${key}`) }))
  const unitLabel = t(`common.${f.unit}`)

  return (
    <div>
      <PageTitle>{t('listing.new')}</PageTitle>
      <StageNav steps={steps} current={STEPS[step][0]} onSelect={(_, i) => go(i)} reachable={(i) => i <= reached} />
      <form onSubmit={submit} className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] items-start">
        <div className="min-w-0">
          <Card key={step} className="stage-panel p-4 sm:p-6">
            {step === 0 && (
              <>
                <StageHead icon="sheaf-of-rice" title={t('stages.sell.cropTitle')} sub={t('stages.sell.cropSub')} />
                <CropPicker value={f.crop_id} onChange={(c) => {
                  setF({ ...f, crop_id: c?.id || '', unit: c?.default_unit || f.unit })
                  if (c) setTimeout(() => go(1), 350)      // picked: move on by itself
                }} />
              </>
            )}

            {step === 1 && (
              <div className="space-y-5">
                <StageHead icon="balance-scale" title={t('stages.sell.detailsTitle')} sub={t('stages.sell.detailsSub')} />
                <div className="grid grid-cols-2 gap-3 sm:gap-4">
                  <Field label={t('listing.quantity')}><input className={inputCls} type="number" inputMode="decimal" min="0.01" step="0.01" value={f.quantity} onChange={set('quantity')} autoFocus /></Field>
                  <Field label={t('listing.unit')}>
                    <select className={inputCls} value={f.unit} onChange={set('unit')}>{(getCrop(f.crop_id)?.units?.length ? getCrop(f.crop_id).units : ['kg', 'quintal', 'tonne']).map((u) => <option key={u} value={u}>{t(`common.${u}`)}</option>)}</select>
                  </Field>
                </div>
                <Field group label={t('listing.grade')}>
                  <div className="grid grid-cols-3 gap-2">
                    {['A', 'B', 'C'].map((g) => (
                      <button type="button" key={g} aria-pressed={f.quality_grade === g} onClick={() => setF({ ...f, quality_grade: g })} className="choice !px-2 text-center">{t(`listing.grade${g}`)}</button>
                    ))}
                  </div>
                </Field>
                <div className="grid sm:grid-cols-2 gap-3 sm:gap-4">
                  <Field label={t('listing.variety')}><input className={inputCls} value={f.variety} onChange={set('variety')} placeholder={t('common.optional')} /></Field>
                  <Field label={t('listing.harvestDate')}><input className={inputCls} type="date" value={f.harvest_date} onChange={set('harvest_date')} /></Field>
                </div>
                <Field label={t('listing.photos')}>
                  <label className="flex items-center gap-3 rounded-2xl border-2 border-dashed border-stone-300 bg-stone-50 p-4 cursor-pointer hover:border-green-400 hover:bg-green-50/40 transition">
                    <Icon3D name="camera-with-flash" size={48} />
                    <span className="min-w-0">
                      <b className="block text-stone-900">{files.length ? t('stages.photosChosen', { count: files.length }) : t('stages.addPhotos')}</b>
                      <span className="block text-xs text-stone-500">{t('stages.photosHelp')}</span>
                    </span>
                    <input type="file" accept="image/*" capture="environment" multiple className="sr-only"
                      onChange={(e) => { setFiles([...e.target.files]); setQuality(null) }} />
                  </label>
                </Field>
                {previews.length > 0 && (
                  <div className="flex gap-2 overflow-x-auto">{previews.map((src) => <img key={src} src={src} alt="" className="w-20 h-20 shrink-0 object-cover rounded-xl" />)}</div>
                )}
                {files.length > 0 && <Button type="button" variant="secondary" size="sm" onClick={checkQuality} loading={aiBusy}>{t('listing.checkQuality')}</Button>}
                {quality && (
                  <div className="rounded-2xl bg-amber-50 border border-amber-200 p-3 text-sm text-amber-950">
                    {quality.grade ? t('listing.qualityResult', { grade: quality.grade, score: quality.score }) : quality.message}
                    {quality.tips?.map((tip) => <div key={tip}>• {tip}</div>)}
                  </div>
                )}
              </div>
            )}

            {step === 2 && (
              <div className="space-y-5">
                <StageHead icon="coin" title={t('stages.sell.priceTitle')} sub={t('stages.sell.priceSub', { unit: unitLabel })} />
                <button type="button" onClick={suggest} disabled={aiBusy || !f.crop_id || !unitFactor}
                  className="w-full flex items-center gap-3 rounded-2xl p-4 text-start text-white shadow-md transition hover:-translate-y-0.5 disabled:opacity-60" style={{ background: 'var(--grad-night)' }}>
                  <Icon3D name="light-bulb" size={44} hot />
                  <span className="min-w-0 flex-1">
                    <b className="block">{t('listing.suggest')}</b>
                    <span className="block text-xs text-stone-300">{t('stages.suggestHelp')}</span>
                  </span>
                  {aiBusy ? <span className="inline-block w-5 h-5 animate-spin rounded-full border-2 border-white border-r-transparent" /> : <span aria-hidden="true">→</span>}
                </button>
                {hint && <Success>{hint}</Success>}
                <div className="grid sm:grid-cols-2 gap-3 sm:gap-4">
                  <Field label={t('listing.expectedPrice', { unit: unitLabel })}>
                    <input className={`${inputCls} text-lg font-bold`} type="number" inputMode="decimal" min="1" step="0.01" value={f.expected_price} onChange={set('expected_price')} />
                  </Field>
                  <Field label={t('listing.minPrice', { unit: unitLabel })} hint={t('listing.minHelp')}>
                    <input className={`${inputCls} text-lg font-bold`} type="number" inputMode="decimal" min="1" step="0.01" value={f.min_price} onChange={set('min_price')} />
                  </Field>
                </div>
                {f.quantity && f.expected_price && (
                  <div className="flex items-baseline justify-between gap-3 rounded-2xl bg-green-50 border border-green-200 px-4 py-3">
                    <span className="text-sm font-semibold text-green-900">{t('listing.totalValue')}</span>
                    <b className="font-heading text-2xl text-green-900 tabular-nums">{rupees(f.quantity * f.expected_price)}</b>
                  </div>
                )}
              </div>
            )}

            {step === 3 && (
              <div className="space-y-5">
                <StageHead icon="delivery-truck" title={t('stages.sell.deliveryTitle')} sub={t('stages.sell.deliverySub')} />
                <Field group label={t('listing.delivery')}>
                  <div className="grid sm:grid-cols-3 gap-2">
                    {DELIVERY.map(([v, k]) => {
                      const on = f.delivery_options.includes(v)
                      return (
                        <button type="button" key={v} aria-pressed={on} className="choice"
                          onClick={() => setF({ ...f, delivery_options: on ? f.delivery_options.filter((x) => x !== v) : [...f.delivery_options, v] })}>
                          {on && <span aria-hidden="true">✓</span>}{t(`listing.${k}`)}
                        </button>
                      )
                    })}
                  </div>
                </Field>
                <Field group label={t('listing.deadline')} hint={t('listing.deadlineHelp')}>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-2">
                    {[[0, 'noDeadline'], [1, 'in1Day'], [3, 'in3Days'], [7, 'in7Days']].map(([days, k]) => {
                      const v = days ? localInput(days * 24) : ''
                      const on = days ? f.bid_end_at?.slice(0, 10) === v.slice(0, 10) : !f.bid_end_at
                      return <button type="button" key={k} aria-pressed={on} onClick={() => setF({ ...f, bid_end_at: v })} className="choice !min-h-11 !text-sm">{t(`listing.${k}`)}</button>
                    })}
                  </div>
                  <input className={inputCls} type="datetime-local" min={localInput(1)} value={f.bid_end_at} onChange={set('bid_end_at')} aria-label={t('listing.deadline')} />
                </Field>
                <Field label={t('listing.description')}><textarea className={inputCls} rows={3} value={f.description} onChange={set('description')} placeholder={t('common.optional')} /></Field>
                <div className="lg:hidden"><ListingPreview f={f} /></div>
              </div>
            )}
          </Card>

          {error && <div className="mt-4"><ErrorBox error={error} /></div>}
          <StageFooter
            onBack={step > 0 ? () => go(step - 1) : undefined}
            onNext={step < STEPS.length - 1 ? next : () => {}}
            nextType={step === STEPS.length - 1 ? 'submit' : 'button'}
            nextLabel={step === STEPS.length - 1 ? (busy ? t('listing.publishing') : t('listing.publish')) : undefined}
            nextDisabled={step === 0 && !f.crop_id}
            loading={busy}
            hint={f.crop_id ? cropName(f.crop_id) : undefined}
          />
        </div>

        <aside className="hidden lg:block lg:sticky lg:top-24">
          <ListingPreview f={f} />
        </aside>
      </form>
    </div>
  )
}

/** Live summary of what buyers will see, kept beside the form on wide screens. */
function ListingPreview({ f }) {
  const { t } = useTranslation()
  const crop = f.crop_id ? getCrop(f.crop_id) : null
  const unit = t(`common.${f.unit}`)
  const qty = Number(f.quantity) || 0
  const price = Number(f.expected_price) || 0
  const rows = [
    [t('listing.quantity'), qty ? `${qty} ${unit}` : '—'],
    [t('listing.grade'), t(`listing.grade${f.quality_grade}`)],
    [t('listing.harvestDate'), f.harvest_date ? date(f.harvest_date) : '—'],
    [t('listing.expectedPrice', { unit }), price ? rupees(price, 2) : '—'],
    [t('listing.minPrice', { unit }), f.min_price ? rupees(f.min_price, 2) : '—'],
    [t('listing.deadline'), f.bid_end_at ? dateTime(f.bid_end_at) : t('listing.noDeadline')],
  ]
  return (
    <Card className="overflow-hidden">
      <div className="px-5 pt-4 pb-3 flex items-center justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-stone-500">{t('listing.preview')}</span>
        {crop && <SpeakButton compact label={t('voice.hearMyListing')}
          text={() => `${cropName(crop.id)}. ${rows.map(([k, v]) => `${k}: ${v}`).join('. ')}. ${t('listing.totalValue')}: ${qty && price ? rupees(qty * price) : '—'}.`} />}
      </div>
      {crop ? (
        <div className="px-5">
          <CropImage id={crop.id} className="w-full aspect-[16/10]" rounded="rounded-xl" />
          <div className="mt-3 font-heading text-lg font-bold text-stone-900">{cropName(crop.id)}{f.variety ? <span className="font-normal text-stone-500"> · {f.variety}</span> : null}</div>
          <div className="text-xs text-stone-500">{t(`cropCat.${crop.category}`)}</div>
        </div>
      ) : (
        <div className="mx-5 rounded-xl border-2 border-dashed border-stone-200 py-8 px-4 text-center text-sm text-stone-500">{t('listing.previewEmpty')}</div>
      )}
      <dl className="px-5 py-4 space-y-2 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3">
            <dt className="text-stone-500">{k}</dt>
            <dd className="font-medium text-stone-900 text-right tabular-nums">{v}</dd>
          </div>
        ))}
        <div className="flex justify-between gap-3">
          <dt className="text-stone-500">{t('listing.delivery')}</dt>
          <dd className="font-medium text-stone-900 text-right">{f.delivery_options.length ? f.delivery_options.map((v) => t(`listing.${DELIVERY.find(([d]) => d === v)?.[1]}`)).join(', ') : '—'}</dd>
        </div>
      </dl>
      <div className="flex items-baseline justify-between gap-3 border-t border-stone-200 bg-green-50 px-5 py-3">
        <span className="text-sm font-medium text-green-900">{t('listing.totalValue')}</span>
        <span className="font-heading text-xl font-bold text-green-900 tabular-nums">{qty && price ? rupees(qty * price) : '—'}</span>
      </div>
    </Card>
  )
}
