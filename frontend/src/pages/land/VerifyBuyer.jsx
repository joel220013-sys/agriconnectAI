import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../lib/api'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../context/AuthContext'
import { Badge, Button, Card, ErrorBox, Field, inputCls, Loading, Success } from '../../components/ui'
import { StageNav } from '../../components/Stages'
import LandNavBar from '../../components/land/LandNavBar'

const ID_TYPES = ['aadhaar', 'voter_id', 'pan', 'passport', 'driving_licence']
const PURPOSES = ['cultivation', 'rent_or_lease', 'investment', 'other']
const DECLS = ['info_true', 'no_land_fraud_case', 'consent_call', 'consent_data']
const STEP_OF = { not_submitted: 'details', rejected: 'details', submitted: 'check', under_review: 'check', verified: 'verified' }

/**
 * Buyer verification for AgriLand: details + self-declaration + consent -> staff check and phone call -> verified.
 * Only the ID type and its LAST 4 characters are collected; never the full number or an ID photo.
 * Staff do not search police records: the buyer declares it and may add a Police Clearance Certificate.
 */
export default function VerifyBuyer() {
  const { t } = useTranslation()
  const { profile } = useAuth()
  const [me, setMe] = useState(null)
  const [form, setForm] = useState({
    legal_name: '', id_type: 'aadhaar', id_last4: '', home_state: '', home_district: '',
    is_agriculturist: false, purpose: 'cultivation', pcc_document_path: null,
  })
  const [decl, setDecl] = useState({})
  const [busy, setBusy] = useState(false)
  const [pccBusy, setPccBusy] = useState(false)
  const [err, setErr] = useState(null)
  const [msg, setMsg] = useState(null)

  const load = useCallback(async () => {
    try {
      const b = await api('/land/buyer-verification/me')
      setMe(b)
      if (b.status !== 'not_submitted') {
        setForm((f) => ({ ...f, legal_name: b.legal_name || '', id_type: b.id_type || 'aadhaar', id_last4: b.id_last4 || '',
          home_state: b.home_state || '', home_district: b.home_district || '', is_agriculturist: !!b.is_agriculturist,
          purpose: b.purpose || 'cultivation' }))
      }
    } catch (e) { setErr(e) }
  }, [])
  useEffect(() => { load() }, [load])

  const uploadPcc = async (file) => {
    if (!file || !profile) return
    setPccBusy(true); setErr(null)
    try {
      const ext = (file.name.split('.').pop() || 'pdf').toLowerCase()
      const path = `${profile.id}/buyer/pcc-${Date.now()}.${ext}`
      const { error } = await supabase.storage.from('land-documents').upload(path, file)
      if (error) throw error
      setForm((f) => ({ ...f, pcc_document_path: path }))
    } catch (e) { setErr(e) } finally { setPccBusy(false) }
  }

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true); setErr(null); setMsg(null)
    try {
      const body = { ...form, declarations: Object.fromEntries(DECLS.map((k) => [k, !!decl[k]])) }
      setMe(await api('/land/buyer-verification/me', { method: 'PUT', body }))
      setMsg(t('land.trust.buyerSubmittedOk'))
    } catch (e2) { setErr(e2) } finally { setBusy(false) }
  }

  if (!me) return err ? <ErrorBox error={err} /> : <Loading />

  const step = STEP_OF[me.status] || 'details'
  const steps = [
    { key: 'details', label: t('land.trust.bstep_details'), icon: 'user' },
    { key: 'check', label: t('land.trust.bstep_check'), icon: 'search' },
    { key: 'verified', label: t('land.trust.bstep_verified'), icon: 'shield' },
  ]
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })

  return (
    <div className="space-y-6 min-w-0 max-w-3xl">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold text-stone-900">{t('land.trust.buyerTitle')}</h1>
        <p className="text-sm text-stone-600 mt-0.5">{t('land.trust.buyerSub')}</p>
      </div>
      <LandNavBar />

      <Card className="p-5 space-y-4">
        <div className="flex justify-end">
          <Badge tone={me.status === 'verified' ? 'green' : me.status === 'rejected' ? 'red' : 'amber'}>{t(`land.trust.bstatus_${me.status}`)}</Badge>
        </div>
        <StageNav steps={steps} current={step} onSelect={() => {}} reachable={() => false} ariaLabel={t('land.trust.buyerTitle')} />
        <Success>{msg}</Success>
        <ErrorBox error={err} />

        {me.status === 'rejected' && me.admin_note && (
          <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-sm text-red-900">
            <b>{t('land.trust.rejectedTitle')}:</b> {me.admin_note}
          </div>
        )}

        {step === 'check' && <p className="text-sm text-stone-700">{t('land.trust.buyerWaiting')}</p>}
        {step === 'verified' && (
          <div className="rounded-xl bg-green-50 border border-green-200 p-3 text-sm text-green-950">{t('land.trust.buyerVerifiedBody')}</div>
        )}

        {step === 'details' && (
          <form onSubmit={submit} className="space-y-4">
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label={t('land.trust.legalName')}>
                <input className={inputCls} required minLength={2} maxLength={120} value={form.legal_name} onChange={set('legal_name')} />
              </Field>
              <Field label={t('land.trust.idType')}>
                <select className={inputCls} value={form.id_type} onChange={set('id_type')}>
                  {ID_TYPES.map((k) => <option key={k} value={k}>{t(`land.trust.id_${k}`)}</option>)}
                </select>
              </Field>
              <Field label={t('land.trust.idLast4')} hint={t('land.trust.idLast4Hint')}>
                <input className={inputCls} required inputMode="text" autoComplete="off" pattern="[0-9A-Za-z]{4}" maxLength={4}
                  value={form.id_last4} onChange={(e) => setForm({ ...form, id_last4: e.target.value.replace(/[^0-9A-Za-z]/g, '').slice(0, 4) })} />
              </Field>
              <Field label={t('land.trust.purpose')}>
                <select className={inputCls} value={form.purpose} onChange={set('purpose')}>
                  {PURPOSES.map((k) => <option key={k} value={k}>{t(`land.trust.purpose_${k}`)}</option>)}
                </select>
              </Field>
              <Field label={t('land.trust.homeState')}>
                <input className={inputCls} required minLength={2} maxLength={100} value={form.home_state} onChange={set('home_state')} />
              </Field>
              <Field label={t('land.trust.homeDistrict')}>
                <input className={inputCls} maxLength={100} value={form.home_district} onChange={set('home_district')} />
              </Field>
            </div>

            <label className="flex items-start gap-2.5 text-sm text-stone-800">
              <input type="checkbox" className="mt-1 h-4 w-4 accent-green-700" checked={form.is_agriculturist} onChange={set('is_agriculturist')} />
              <span>{t('land.trust.isAgriculturist')}<span className="block text-xs text-stone-500">{t('land.trust.agriHint')}</span></span>
            </label>

            <div className="rounded-xl border border-stone-200 p-3 space-y-2">
              <div className="text-sm font-bold text-stone-900">{t('land.trust.pccLabel')}</div>
              <p className="text-xs text-stone-500">{t('land.trust.pccHint')}</p>
              {form.pcc_document_path || me.has_pcc
                ? <Badge tone="green">{t('land.trust.pccUploaded')}</Badge>
                : <input type="file" accept=".pdf,image/jpeg,image/png,image/webp" disabled={pccBusy} className="text-xs"
                    onChange={(e) => uploadPcc(e.target.files?.[0])} />}
            </div>

            <div className="space-y-2">
              {DECLS.map((k) => (
                <label key={k} className="flex items-start gap-2.5 text-sm text-stone-800">
                  <input type="checkbox" className="mt-1 h-4 w-4 accent-green-700" checked={!!decl[k]}
                    onChange={(e) => setDecl({ ...decl, [k]: e.target.checked })} />
                  <span>{t(`land.trust.bdecl_${k}`)}</span>
                </label>
              ))}
            </div>

            <Button type="submit" loading={busy} disabled={pccBusy || !DECLS.every((k) => decl[k])}>{t('land.trust.buyerSubmitBtn')}</Button>
          </form>
        )}
      </Card>
    </div>
  )
}
