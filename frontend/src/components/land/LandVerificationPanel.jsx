import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../lib/api'
import { date } from '../../lib/format'
import { Badge, Button, Card, ErrorBox, Field, inputCls, Success } from '../ui'
import { StageNav } from '../Stages'

const DECLS = ['is_owner', 'no_dispute', 'family_consent', 'info_true']

// status -> which of the 4 steps the land is on
const STEP_OF = {
  not_submitted: 'upload', rejected: 'upload',
  documents_submitted: 'staff', under_review: 'staff',
  documents_reviewed: 'survey', survey_submitted: 'survey',
  site_inspection_completed: 'verified',
}

/** One upload button: a styled label around a hidden file input. */
function UploadButton({ label, busy, onFile }) {
  return (
    <label className={`inline-flex items-center px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer
      ${busy ? 'opacity-50 pointer-events-none' : 'bg-white border-green-700 text-green-800 hover:bg-green-50'}`}>
      {busy ? '…' : label}
      <input type="file" className="hidden" accept=".pdf,image/jpeg,image/png,image/webp"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onFile(f) }} />
    </label>
  )
}

/**
 * Land verification for the OWNER (and a read-only view for admins):
 *   1 upload title papers + declaration -> 2 staff check online -> 3 official survey report -> 4 verified.
 * Buyers only see the land after step 4. AgriConnect checks papers; it is not a government approval.
 */
export default function LandVerificationPanel({ item, onUpload, onChanged }) {
  const { t } = useTranslation()
  const v = item.verification
  const [decl, setDecl] = useState({})
  const [survey, setSurvey] = useState({ survey_reference: '', survey_office: '', survey_date: '' })
  const [busy, setBusy] = useState(null)
  const [err, setErr] = useState(null)
  const [msg, setMsg] = useState(null)
  if (!v) return null

  const isOwner = item.is_owner
  const step = STEP_OF[v.status] || 'upload'
  const steps = [
    { key: 'upload', label: t('land.trust.step_upload'), icon: 'file-folder' },
    { key: 'staff', label: t('land.trust.step_staff'), icon: 'search' },
    { key: 'survey', label: t('land.trust.step_survey'), icon: 'land' },
    { key: 'verified', label: t('land.trust.step_verified'), icon: 'shield' },
  ]

  const run = async (key, fn, okText) => {
    setBusy(key); setErr(null); setMsg(null)
    try { await fn(); if (okText) setMsg(okText); await onChanged?.() } catch (e) { setErr(e) } finally { setBusy(null) }
  }
  const upload = (docType, file) => run(docType, () => onUpload(docType, file))
  const submit = () => run('submit', () => api(`/land/properties/${item.property_id}/verification/submit`,
    { method: 'POST', body: { declarations: Object.fromEntries(DECLS.map((k) => [k, !!decl[k]])) } }), t('land.trust.submittedOk'))
  const sendSurvey = (e) => {
    e.preventDefault()
    run('survey', () => api(`/land/properties/${item.property_id}/verification/survey`,
      { method: 'POST', body: { ...survey, survey_date: survey.survey_date || null } }), t('land.trust.surveySubmittedOk'))
  }

  const allDecl = DECLS.every((k) => decl[k])

  return (
    <Card className="p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-bold text-stone-900">{t('land.trust.panelTitle')}</h2>
          <p className="text-xs text-stone-500">{t('land.trust.panelSub')}</p>
        </div>
        <Badge tone={v.is_verified ? 'green' : v.status === 'rejected' ? 'red' : 'amber'}>{t(`land.verify_${v.status}`)}</Badge>
      </div>

      <StageNav steps={steps} current={step} onSelect={() => {}} reachable={() => false} ariaLabel={t('land.trust.panelTitle')} />
      <Success>{msg}</Success>
      <ErrorBox error={err} />

      {v.admin_note && !v.is_verified && (
        <div className={`rounded-xl border p-3 text-sm ${v.status === 'rejected' ? 'bg-red-50 border-red-200 text-red-900' : 'bg-amber-50 border-amber-200 text-amber-950'}`}>
          <b>{v.status === 'rejected' ? t('land.trust.rejectedTitle') : t('land.trust.staffNoteTitle')}:</b> {v.admin_note}
        </div>
      )}

      {/* Step 1: papers + declaration */}
      {step === 'upload' && (
        <div className="space-y-4">
          <div>
            <h3 className="text-sm font-bold text-stone-900 mb-2">{t('land.trust.requiredDocs')}</h3>
            <ul className="divide-y divide-stone-100 rounded-xl border border-stone-200">
              {Object.entries(v.required_docs).map(([docType, have]) => (
                <li key={docType} className="px-3 py-2.5 flex items-center justify-between gap-2 text-sm">
                  <span className="min-w-0">{have ? '✅' : '⬜'} {t(`land.doc_${docType}`)}</span>
                  {isOwner && (have
                    ? <Badge tone="green">{t('land.trust.uploaded')}</Badge>
                    : <UploadButton label={t('land.trust.uploadBtn')} busy={busy === docType} onFile={(f) => upload(docType, f)} />)}
                  {!isOwner && !have && <Badge tone="stone">{t('land.trust.missing')}</Badge>}
                </li>
              ))}
            </ul>
          </div>

          {isOwner && (
            <div className="space-y-2">
              <h3 className="text-sm font-bold text-stone-900">{t('land.trust.declTitle')}</h3>
              {DECLS.map((k) => (
                <label key={k} className="flex items-start gap-2.5 text-sm text-stone-800">
                  <input type="checkbox" className="mt-1 h-4 w-4 accent-green-700" checked={!!decl[k]}
                    onChange={(e) => setDecl({ ...decl, [k]: e.target.checked })} />
                  <span>{t(`land.trust.decl_${k}`)}</span>
                </label>
              ))}
              <p className="text-xs text-stone-500">{t('land.trust.lockedNote')}</p>
              <Button type="button" loading={busy === 'submit'} disabled={!v.can_submit || !allDecl} onClick={submit}>
                {t('land.trust.submitBtn')}
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Step 2: staff check */}
      {step === 'staff' && <p className="text-sm text-stone-700">{t('land.trust.staffChecking')}</p>}

      {/* Step 3: official survey report */}
      {step === 'survey' && (
        v.status === 'survey_submitted' ? (
          <div className="space-y-1 text-sm text-stone-700">
            <p>{t('land.trust.surveyChecking')}</p>
            <p className="text-xs text-stone-500">{t('land.trust.surveyInfo', { ref: v.survey_reference, office: v.survey_office })}
              {v.survey_date ? ` · ${date(v.survey_date)}` : ''}</p>
          </div>
        ) : (
          <div className="space-y-3">
            <h3 className="text-sm font-bold text-stone-900">{t('land.trust.surveyTitle')}</h3>
            <p className="text-sm text-stone-700">{t('land.trust.surveyHelp')}</p>
            {isOwner ? (
              <form onSubmit={sendSurvey} className="space-y-3">
                <div className="flex items-center gap-2 text-sm">
                  {v.survey_report_uploaded
                    ? <Badge tone="green">{t('land.trust.surveyUploaded')}</Badge>
                    : <UploadButton label={t('land.trust.surveyUploadBtn')} busy={busy === 'survey_report'} onFile={(f) => upload('survey_report', f)} />}
                </div>
                <div className="grid sm:grid-cols-3 gap-3">
                  <Field label={t('land.trust.surveyRef')}>
                    <input className={inputCls} required minLength={2} maxLength={80} value={survey.survey_reference}
                      onChange={(e) => setSurvey({ ...survey, survey_reference: e.target.value })} />
                  </Field>
                  <Field label={t('land.trust.surveyOffice')}>
                    <input className={inputCls} required minLength={2} maxLength={160} value={survey.survey_office}
                      onChange={(e) => setSurvey({ ...survey, survey_office: e.target.value })} />
                  </Field>
                  <Field label={t('land.trust.surveyDate')}>
                    <input type="date" className={inputCls} value={survey.survey_date}
                      onChange={(e) => setSurvey({ ...survey, survey_date: e.target.value })} />
                  </Field>
                </div>
                <Button type="submit" loading={busy === 'survey'} disabled={!v.can_submit_survey}>{t('land.trust.surveySubmitBtn')}</Button>
              </form>
            ) : (
              <p className="text-xs text-stone-500">{v.survey_report_uploaded ? t('land.trust.surveyUploaded') : t('land.trust.missing')}</p>
            )}
          </div>
        )
      )}

      {/* Step 4: verified */}
      {step === 'verified' && (
        <div className="rounded-xl bg-green-50 border border-green-200 p-3 text-sm text-green-950">
          <b>{t('land.trust.verifiedTitle')}</b> — {t('land.trust.verifiedBody')}
          {v.survey_reference && <div className="text-xs text-green-900 mt-1">{t('land.trust.surveyInfo', { ref: v.survey_reference, office: v.survey_office })}</div>}
        </div>
      )}
    </Card>
  )
}
