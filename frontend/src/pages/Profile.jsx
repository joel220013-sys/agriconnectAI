import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { supabase, rpc, unwrap } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { Badge, Button, Card, ErrorBox, Field, inputCls, PageTitle, Success } from '../components/ui'
import LanguagePicker from '../components/LanguagePicker'
import { num } from '../lib/format'
import { allCrops, cropName, searchCrops } from '../lib/crops'
import { tStateName } from '../lib/dbText'

const STATES = ['Andhra Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Delhi', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh',
  'Jammu and Kashmir', 'Jharkhand', 'Karnataka', 'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram',
  'Nagaland', 'Odisha', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal']

export default function Profile() {
  const { t } = useTranslation()
  const { user, profile, refreshProfile, signOut } = useAuth()
  const [cropQ, setCropQ] = useState('')
  const [f, setF] = useState(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    if (!profile) return
    setF({
      full_name: profile.full_name || '', state: profile.state || 'Karnataka', district: profile.district || '', village: profile.village || '',
      land_acres: profile.farmer?.land_acres ?? '', crops: profile.farmer?.crops || [], farming_type: profile.farmer?.farming_type || '',
      irrigation: profile.farmer?.irrigation || '', lat: profile.farmer?.lat ?? null, lng: profile.farmer?.lng ?? null,
      business_name: profile.buyer?.business_name || '', buyer_type: profile.buyer?.buyer_type || '', gstin: profile.buyer?.gstin || '',
    })
  }, [profile])

  if (!f) return null
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const toggleCrop = (id) => setF({ ...f, crops: f.crops.includes(id) ? f.crops.filter((c) => c !== id) : [...f.crops, id] })

  const gps = () => navigator.geolocation?.getCurrentPosition(
    (p) => setF((x) => ({ ...x, lat: +p.coords.latitude.toFixed(5), lng: +p.coords.longitude.toFixed(5) })),
    (e) => setError(e.message))

  const save = async (e) => {
    e.preventDefault()
    setBusy(true); setError(null); setMsg(null)
    try {
      unwrap(await supabase.from('profiles').update({ full_name: f.full_name, state: f.state, district: f.district || null, village: f.village || null }).eq('id', profile.id))
      if (profile.role === 'farmer') {
        unwrap(await supabase.from('farmer_profiles').update({
          land_acres: f.land_acres === '' ? null : Number(f.land_acres), crops: f.crops,
          farming_type: f.farming_type || null, irrigation: f.irrigation || null, lat: f.lat, lng: f.lng,
        }).eq('id', profile.id))
      } else if (profile.role === 'buyer') {
        unwrap(await supabase.from('buyer_profiles').update({ business_name: f.business_name || null, buyer_type: f.buyer_type || null, gstin: f.gstin || null }).eq('id', profile.id))
      }
      await refreshProfile()
      setMsg(t('common.saved'))
    } catch (err) { setError(err) } finally { setBusy(false) }
  }

  const requestVerify = async () => {
    try { await rpc('request_buyer_verification', { p_gstin: f.gstin }); await refreshProfile(); setMsg(t('common.saved')) } catch (e) { setError(e) }
  }

  return (
    <div>
      <PageTitle>{t('profile.title')}</PageTitle>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] items-start">
      <div className="min-w-0">
      {profile.role === 'farmer' && (
        <div className="mb-4">{profile.profile_completed
          ? <Badge tone="green">{t('profile.completed')}</Badge>
          : <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-amber-900 font-medium">{t('profile.complete', { points: 100 })}</div>}
        </div>
      )}
      <form onSubmit={save} className="space-y-4">
        <Card className="p-5 grid sm:grid-cols-2 gap-4">
          <Field label={t('auth.name')}><input className={inputCls} value={f.full_name} onChange={set('full_name')} required /></Field>
          <Field label={t('profile.state')}>
            <select className={inputCls} value={f.state} onChange={set('state')}>{STATES.map((s) => <option key={s} value={s}>{tStateName(s)}</option>)}</select>
          </Field>
          <Field label={t('profile.district')}><input className={inputCls} value={f.district} onChange={set('district')} /></Field>
          <Field label={t('profile.village')}><input className={inputCls} value={f.village} onChange={set('village')} /></Field>
        </Card>

        {profile.role === 'farmer' && (
          <Card className="p-5 space-y-4">
            <div className="grid sm:grid-cols-3 gap-4">
              <Field label={t('profile.land')}><input className={inputCls} type="number" min="0" step="0.1" value={f.land_acres} onChange={set('land_acres')} /></Field>
              <Field label={t('profile.farmingType')}>
                <select className={inputCls} value={f.farming_type} onChange={set('farming_type')}>
                  <option value="">—</option>{['organic', 'conventional', 'mixed'].map((x) => <option key={x} value={x}>{t(`profile.${x}`)}</option>)}
                </select>
              </Field>
              <Field label={t('profile.irrigation')}>
                <select className={inputCls} value={f.irrigation} onChange={set('irrigation')}>
                  <option value="">—</option>{['rainfed', 'borewell', 'canal', 'drip', 'sprinkler', 'other'].map((x) => <option key={x} value={x}>{t(`profile.${x}`)}</option>)}
                </select>
              </Field>
            </div>
            <div>
              <div className="text-sm font-medium text-stone-700 mb-2">{t('profile.crops')}</div>
              <input className={`${inputCls} mb-2`} type="search" value={cropQ} onChange={(e) => setCropQ(e.target.value)} placeholder={t('listing.searchCrop')} aria-label={t('listing.searchCrop')} />
              <div className="flex flex-wrap gap-2">
                {[...new Set([...f.crops, ...(cropQ ? searchCrops(cropQ).slice(0, 18) : allCrops().filter((c) => c.india_rank && !c.blocked).slice(0, 30)).map((c) => c.id)])].map((id) => (
                  <button type="button" key={id} onClick={() => toggleCrop(id)} aria-pressed={f.crops.includes(id)}
                    className={`px-3 py-1.5 rounded-full border text-sm ${f.crops.includes(id) ? 'bg-green-700 text-white border-green-700' : 'bg-white border-stone-300'}`}>
                    {cropName(id)}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-3">
              <Button type="button" variant="secondary" onClick={gps}> {t('profile.useGps')}</Button>
              <span className="text-sm text-stone-600 tabular-nums">{f.lat ? `${f.lat}, ${f.lng}` : t('profile.location')}</span>
            </div>
          </Card>
        )}

        {profile.role === 'buyer' && (
          <Card className="p-5 grid sm:grid-cols-2 gap-4">
            <Field label={t('auth.business')}><input className={inputCls} value={f.business_name} onChange={set('business_name')} /></Field>
            <Field label={t('auth.buyerType')}>
              <select className={inputCls} value={f.buyer_type} onChange={set('buyer_type')}>
                <option value="">—</option>{['retailer', 'wholesaler', 'company', 'consumer', 'exporter', 'processor'].map((x) => <option key={x} value={x}>{t(`buyerTypes.${x}`)}</option>)}
              </select>
            </Field>
            <Field label={t('profile.gstin')}><input className={inputCls} value={f.gstin} onChange={set('gstin')} /></Field>
            <div className="flex items-end gap-3">
              <Badge tone={profile.buyer?.verification === 'approved' ? 'green' : 'amber'}>{t('profile.verification')}: {profile.buyer?.verification}</Badge>
              {['unverified', 'rejected'].includes(profile.buyer?.verification) && <Button type="button" size="sm" variant="secondary" onClick={requestVerify}>{t('profile.requestVerify')}</Button>}
            </div>
          </Card>
        )}

        <ErrorBox error={error} /><Success>{msg}</Success>
        <Button type="submit" size="lg" loading={busy}>{t('common.save')}</Button>
      </form>
      </div>

      <aside className="space-y-4 lg:sticky lg:top-24">
        <Card className="p-5">
          <div className="flex items-center gap-3">
            <div className="w-14 h-14 shrink-0 rounded-full bg-green-100 text-green-900 grid place-items-center font-heading text-xl font-bold">
              {(profile.full_name || '?').trim().slice(0, 1).toUpperCase()}
            </div>
            <div className="min-w-0">
              <div className="font-heading text-lg font-bold text-stone-900 truncate">{profile.full_name || '—'}</div>
              <Badge tone={profile.role === 'buyer' ? 'sky' : profile.role === 'admin' ? 'violet' : 'green'}>
                {profile.role === 'admin' ? t('nav.admin') : t(`auth.${profile.role}`)}
              </Badge>
            </div>
          </div>
          <dl className="mt-4 space-y-2 text-sm">
            {user?.phone && (
              <div className="flex justify-between gap-3"><dt className="text-stone-500">{t('auth.phone')}</dt><dd className="ref text-stone-900">+{user.phone}</dd></div>
            )}
            {profile.role === 'farmer' && (
              <div className="flex justify-between gap-3"><dt className="text-stone-500">{t('farmer.points')}</dt><dd className="font-semibold text-stone-900 tabular-nums">{num(profile.farmer?.reward_points)}</dd></div>
            )}
            {(f.district || f.state) && (
              <div className="flex justify-between gap-3"><dt className="text-stone-500">{t('listing.location')}</dt><dd className="text-stone-900 text-right">{[f.village, f.district, tStateName(f.state)].filter(Boolean).join(', ')}</dd></div>
            )}
          </dl>
          <Button variant="secondary" className="w-full mt-5" onClick={signOut}>{t('common.logout')}</Button>
        </Card>
      </aside>

      <Card className="p-5 lg:col-span-2">
        <h2 className="font-bold mb-3">{t('common.language')}</h2>
        <LanguagePicker />
      </Card>
      </div>
    </div>
  )
}
