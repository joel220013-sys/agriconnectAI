import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../lib/api'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../context/AuthContext'
import { dateTime, rupees } from '../../lib/format'
import { Badge, Button, Card, ErrorBox, Field, inputCls, Success } from '../ui'

const OPEN = ['awaiting_buyer', 'signed', 'registered']
const ITEM_TONE = { pending: 'stone', uploaded: 'amber', verified: 'green', rejected: 'red', not_applicable: 'stone' }

/**
 * Land handover checklist for one listing: who the buyer/tenant is, which papers are needed,
 * which are uploaded and which an admin has verified. Legal transfer still happens at the
 * Sub-Registrar; the app never stores Aadhaar numbers.
 */
export default function HandoverPanel({ listing, onChanged }) {
  const { t } = useTranslation()
  const { profile, role } = useAuth()
  const [ho, setHo] = useState(null)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(null)
  const [error, setError] = useState(null)
  const [msg, setMsg] = useState(null)
  const [reg, setReg] = useState({})

  const load = useCallback(async () => {
    try {
      const list = await api(`/land/handovers?listing_id=${listing.id}`)
      setHo(list.find((h) => OPEN.includes(h.status)) || list[0] || null)
    } catch (e) { setError(e) } finally { setLoaded(true) }
  }, [listing.id])
  useEffect(() => { load() }, [load])

  if (!loaded) return null
  const isAdmin = role === 'admin'
  if (!ho) {
    return listing.is_owner && listing.status === 'active'
      ? <Card className="p-4 text-sm text-stone-600"><b className="text-stone-900">{t('land.ho.title')}</b> — {t('land.ho.howToStart')}</Card>
      : null
  }
  const isOwner = ho.owner_id === profile?.id
  const isParty = ho.party_id === profile?.id
  const open = OPEN.includes(ho.status)

  const run = async (key, fn, okMsg) => {
    setBusy(key); setError(null); setMsg(null)
    try { setHo(await fn()); if (okMsg) setMsg(okMsg); onChanged?.() } catch (e) { setError(e) } finally { setBusy(null) }
  }

  const upload = (it) => async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    await run(it.item_code, async () => {
      const ext = (file.name.split('.').pop() || 'pdf').toLowerCase()
      const path = `${profile.id}/${ho.property_id}/${Date.now()}.${ext}`
      const { error: upErr } = await supabase.storage.from('land-documents').upload(path, file)
      if (upErr) throw upErr
      const doc = await api(`/land/properties/${ho.property_id}/documents`, {
        method: 'POST', body: { doc_type: it.doc_type, doc_label: file.name.slice(0, 150), storage_path: path, mime_type: file.type || '', file_size_bytes: file.size || 0 },
      })
      return api(`/land/handovers/${ho.id}/items/${it.item_code}/document`, { method: 'POST', body: { document_id: doc.id } })
    }, t('land.ho.uploaded'))
  }

  const review = (it, status) => {
    let note = ''
    if (status === 'rejected' || !it.doc_type) {
      note = window.prompt(it.doc_type ? t('land.ho.rejectReason') : t('land.ho.idNotePrompt')) ?? null
      if (note === null) return
    }
    run(it.item_code, () => api(`/land/handovers/${ho.id}/items/${it.item_code}/review`, { method: 'POST', body: { status, note } }))
  }

  const openDoc = async (docId) => {
    try { window.open((await api(`/land/documents/${docId}/signed-url`)).signed_url, '_blank', 'noopener,noreferrer') } catch (e) { setError(e) }
  }

  const steps = ['awaiting_buyer', 'signed', ...(ho.needs_registration ? ['registered'] : []), 'completed']
  const stepIdx = ho.status === 'cancelled' ? -1 : steps.indexOf(ho.status === 'registered' && !ho.needs_registration ? 'signed' : ho.status)
  const done = ho.items.filter((i) => i.status === 'verified' || i.status === 'not_applicable').length

  return (
    <Card className="p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold text-stone-900">{t('land.ho.title')}</h2>
          <p className="text-xs text-stone-500">
            {t('land.ho.parties', { owner: ho.owner_name || '—', party: ho.party_name || '—' })}
            {ho.agreed_amount ? ` · ${rupees(ho.agreed_amount)}` : ''}{ho.duration_months ? ` · ${ho.duration_months} ${t('land.ho.months')}` : ''}
          </p>
        </div>
        <Badge tone={ho.status === 'completed' ? 'green' : ho.status === 'cancelled' ? 'stone' : 'amber'}>{t(`land.ho.status_${ho.status}`)}</Badge>
      </div>

      <ol className="flex text-xs" aria-label={t('land.ho.title')}>
        {steps.map((s, i) => (
          <li key={s} className={`flex-1 border-t-4 pt-1 ${i <= stepIdx ? 'border-green-600 text-green-800 font-semibold' : 'border-stone-200 text-stone-400'}`}>
            {t(`land.ho.step_${s}`)}
          </li>
        ))}
      </ol>

      <div className="rounded-xl bg-sky-50 border border-sky-200 px-3 py-2 text-xs text-sky-950">{t('land.ho.legalNote')}</div>
      <Success>{msg}</Success>
      <ErrorBox error={error} />

      {isParty && ho.status === 'awaiting_buyer' && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm text-amber-950">{t('land.ho.confirmAsk')}</span>
          <Button size="sm" loading={busy === 'confirm'} onClick={() => run('confirm', () => api(`/land/handovers/${ho.id}/confirm`, { method: 'POST' }), t('land.ho.confirmed'))}>
            {t('land.ho.confirmBtn')}
          </Button>
        </div>
      )}

      <div>
        <div className="text-sm font-semibold text-stone-800 mb-2">{t('land.ho.papers', { done, total: ho.items.length })}</div>
        <ul className="divide-y divide-stone-100">
          {ho.items.map((it) => (
            <li key={it.item_code} className="py-2 flex flex-wrap items-center justify-between gap-2 text-sm">
              <div className="min-w-0">
                <div className="font-medium text-stone-900">
                  {t(`land.ho.item_${it.item_code}`)} {!it.required && <span className="text-xs text-stone-500">({t('common.optional')})</span>}
                </div>
                <div className="text-xs text-stone-500">
                  {it.doc_type ? t('land.ho.byOwner') : t('land.ho.byAdmin')}
                  {it.doc_label && <> · <button type="button" className="text-green-800 underline" onClick={() => openDoc(it.document_id)}>{it.doc_label}</button></>}
                  {it.note && <> · “{it.note}”</>}
                  {it.verified_at && <> · <span className="ref">{dateTime(it.verified_at)}</span></>}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge tone={ITEM_TONE[it.status]}>{t(`land.ho.itemStatus_${it.status}`)}</Badge>
                {open && isOwner && it.doc_type && it.status !== 'verified' && (
                  <label className="cursor-pointer rounded-lg border border-stone-300 px-2.5 py-1 text-xs font-semibold hover:bg-stone-50">
                    {busy === it.item_code ? t('land.ho.uploading') : it.document_id ? t('land.ho.replace') : t('land.ho.upload')}
                    <input type="file" accept="application/pdf,image/*" className="hidden" onChange={upload(it)} disabled={!!busy} />
                  </label>
                )}
                {open && isAdmin && it.status !== 'verified' && (it.document_id || !it.doc_type) && (
                  <Button size="sm" loading={busy === it.item_code} onClick={() => review(it, 'verified')}>{t('land.ho.verify')}</Button>
                )}
                {open && isAdmin && ['uploaded', 'verified'].includes(it.status) && (
                  <Button size="sm" variant="ghost" onClick={() => review(it, 'rejected')}>{t('land.ho.reject')}</Button>
                )}
                {open && isAdmin && !it.required && it.status === 'pending' && (
                  <Button size="sm" variant="ghost" onClick={() => review(it, 'not_applicable')}>{t('land.ho.notApplicable')}</Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      </div>

      {ho.needs_registration && (isOwner || ho.registration_no) && (
        <div className="rounded-xl border border-stone-200 p-3 space-y-2">
          <div className="text-sm font-semibold text-stone-800">{t('land.ho.registrationTitle')}</div>
          {open && isOwner ? (
            <form className="grid sm:grid-cols-2 gap-2" onSubmit={(e) => { e.preventDefault(); run('reg', () => api(`/land/handovers/${ho.id}/registration`, { method: 'PATCH', body: reg }), t('common.saved')) }}>
              <Field label={t('land.ho.regNo')}><input className={inputCls} defaultValue={ho.registration_no || ''} onChange={(e) => setReg({ ...reg, registration_no: e.target.value })} /></Field>
              <Field label={t('land.ho.regDate')}><input type="date" className={inputCls} defaultValue={ho.registered_on || ''} onChange={(e) => setReg({ ...reg, registered_on: e.target.value || null })} /></Field>
              <Field label={t('land.ho.subRegistrar')}><input className={inputCls} defaultValue={ho.sub_registrar_office || ''} onChange={(e) => setReg({ ...reg, sub_registrar_office: e.target.value })} /></Field>
              <Field label={t('land.ho.stampDuty')}><input type="number" min="0" className={inputCls} defaultValue={ho.stamp_duty_paid ?? ''} onChange={(e) => setReg({ ...reg, stamp_duty_paid: e.target.value === '' ? null : Number(e.target.value) })} /></Field>
              {ho.agreement_type === 'sale' && (
                <Field label={t('land.ho.mutationNo')}><input className={inputCls} defaultValue={ho.mutation_no || ''} onChange={(e) => setReg({ ...reg, mutation_no: e.target.value })} /></Field>
              )}
              <div className="sm:col-span-2"><Button size="sm" type="submit" loading={busy === 'reg'}>{t('common.save')}</Button></div>
            </form>
          ) : (
            <p className="text-xs text-stone-600">
              {[ho.registration_no && `${t('land.ho.regNo')}: ${ho.registration_no}`, ho.registered_on && ho.registered_on,
                ho.sub_registrar_office, ho.mutation_no && `${t('land.ho.mutationNo')}: ${ho.mutation_no}`].filter(Boolean).join(' · ')}
            </p>
          )}
        </div>
      )}

      {open && (isOwner || isParty || isAdmin) && (
        <button type="button" className="text-xs text-red-700 font-semibold hover:underline"
          onClick={() => window.confirm(t('land.ho.cancelConfirm')) && run('cancel', () => api(`/land/handovers/${ho.id}/cancel`, { method: 'POST' }))}>
          {t('land.ho.cancel')}
        </button>
      )}
    </Card>
  )
}
