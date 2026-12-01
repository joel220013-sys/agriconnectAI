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

  const submit = async (e) => {
    e.preventDefault()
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

  return (
    <div>
      <PageTitle>{t('listing.new')}</PageTitle>
      <form onSubmit={submit} className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] items-start">
        <div className="space-y-4 min-w-0">
        <Card className="p-5 space-y-4">
          <Field group label={t('listing.crop')}>
            <CropPicker value={f.crop_id} onChange={(c) => setF({ ...f, crop_id: c?.id || '', unit: c?.default_unit || f.unit })} />
          </Field>
          <div className="grid sm:grid-cols-3 gap-4">
            <Field label={t('listing.quantity')}><input className={inputCls} type="number" min="0.01" step="0.01" value={f.quantity} onChange={set('quantity')} required /></Field>
            <Field label={t('listing.unit')}>
              <select className={inputCls} value={f.unit} onChange={set('unit')}>{(getCrop(f.crop_id)?.units?.length ? getCrop(f.crop_id).units : ['kg', 'quintal', 'tonne']).map((u) => <option key={u} value={u}>{t(`common.${u}`)}</option>)}</select>
            </Field>
            <Field label={t('listing.variety')}><input className={inputCls} value={f.variety} onChange={set('variety')} placeholder={t('common.optional')} /></Field>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field group label={t('listing.grade')}>
              <div className="grid grid-cols-3 gap-2">
                {['A', 'B', 'C'].map((g) => (
                  <button type="button" key={g} aria-pressed={f.quality_grade === g} onClick={() => setF({ ...f, quality_grade: g })}
                    className={`rounded-xl border-2 py-2 text-sm font-semibold ${f.quality_grade === g ? 'border-green-700 bg-green-50' : 'border-stone-200'}`}>{t(`listing.grade${g}`)}</button>
                ))}
              </div>
            </Field>
            <Field label={t('listing.harvestDate')}><input className={inputCls} type="date" value={f.harvest_date} onChange={set('harvest_date')} /></Field>
          </div>
        </Card>

        <Card className="p-5 space-y-3">
          <Field label={t('listing.photos')}>
            <input type="file" accept="image/*" capture="environment" multiple className={inputCls}
              onChange={(e) => { setFiles([...e.target.files]); setQuality(null) }} />
          </Field>
          {previews.length > 0 && (
            <div className="flex gap-2 overflow-x-auto">{previews.map((src, i) => <img key={src} src={src} alt="" className="w-20 h-20 object-cover rounded-lg" />)}</div>
          )}
          {files.length > 0 && <Button type="button" variant="secondary" size="sm" onClick={checkQuality} loading={aiBusy}>{t('listing.checkQuality')}</Button>}
          {quality && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-sm text-amber-950">
              {quality.grade ? t('listing.qualityResult', { grade: quality.grade, score: quality.score }) : quality.message}
              {quality.tips?.map((tip) => <div key={tip}>• {tip}</div>)}
            </div>
          )}
        </Card>

        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <b>{t('common.price')}</b>
            <Button type="button" variant="secondary" size="sm" onClick={suggest} loading={aiBusy} disabled={!f.crop_id || !unitFactor}> {t('listing.suggest')}</Button>
          </div>
          {hint && <Success>{hint}</Success>}
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label={t('listing.expectedPrice', { unit: t(`common.${f.unit}`) })}>
              <input className={inputCls} type="number" min="1" step="0.01" value={f.expected_price} onChange={set('expected_price')} required />
            </Field>
            <Field label={t('listing.minPrice', { unit: t(`common.${f.unit}`) })} hint={t('listing.minHelp')}>
              <input className={inputCls} type="number" min="1" step="0.01" max={f.expected_price || undefined} value={f.min_price} onChange={set('min_price')} required />
            </Field>
          </div>
          {f.quantity && f.expected_price && <p className="text-sm text-stone-600">{t('common.total')}: <b className="tabular-nums">{rupees(f.quantity * f.expected_price)}</b></p>}
        </Card>

        <Card className="p-5 space-y-4">
          <Field label={t('listing.delivery')}>
            <div className="flex flex-wrap gap-2">
              {DELIVERY.map(([v, k]) => {
                const on = f.delivery_options.includes(v)
                return (
                  <button type="button" key={v} aria-pressed={on}
                    onClick={() => setF({ ...f, delivery_options: on ? f.delivery_options.filter((x) => x !== v) : [...f.delivery_options, v] })}
                    className={`px-3 py-2 rounded-xl border text-sm ${on ? 'bg-green-700 text-white border-green-700' : 'border-stone-300'}`}>{t(`listing.${k}`)}</button>
                )
              })}
            </div>
          </Field>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label={t('listing.deadline')} hint={t('listing.deadlineHelp')}>
              <div className="flex flex-wrap gap-1.5 mb-2">
                {[[0, 'noDeadline'], [1, 'in1Day'], [3, 'in3Days'], [7, 'in7Days']].map(([days, k]) => {
                  const v = days ? localInput(days * 24) : ''
                  const on = days ? f.bid_end_at?.slice(0, 10) === v.slice(0, 10) : !f.bid_end_at
                  return (
                    <button type="button" key={k} aria-pressed={on} onClick={() => setF({ ...f, bid_end_at: v })}
                      className={`px-3 py-1.5 rounded-full border text-xs font-semibold ${on ? 'bg-green-800 text-white border-green-800' : 'bg-white border-stone-300 text-stone-700'}`}>
                      {t(`listing.${k}`)}
                    </button>
                  )
                })}
              </div>
              <input className={inputCls} type="datetime-local" min={localInput(1)} value={f.bid_end_at} onChange={set('bid_end_at')} />
            </Field>
            <Field label={t('listing.description')}><textarea className={inputCls} rows={2} value={f.description} onChange={set('description')} /></Field>
          </div>
        </Card>
        </div>

        <aside className="space-y-4 lg:sticky lg:top-24">
          <ListingPreview f={f} />
          <ErrorBox error={error} />
          <Button type="submit" size="lg" className="w-full" loading={busy} disabled={!f.crop_id}>{busy ? t('listing.publishing') : `${t('listing.publish')}`}</Button>
          <Card className="p-5">
            <h2 className="font-semibold text-stone-900 mb-3">{t('listing.howTitle')}</h2>
            <ol className="space-y-3 text-sm text-stone-600">
              {[1, 2, 3].map((n) => (
                <li key={n} className="flex gap-3">
                  <span className="shrink-0 w-6 h-6 rounded-full bg-green-100 text-green-900 text-xs font-bold grid place-items-center">{n}</span>
                  <span>{t(`listing.how${n}`)}</span>
                </li>
              ))}
            </ol>
          </Card>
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
