import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { dateTime } from '../../lib/format'
import { Badge, Button, Card, Field, inputCls } from '../ui'

const SCOPE_OPTIONS = [
  'Farmer name & state/district location (no full address)',
  'Selected financial product purpose & indicative loan requirement',
  'Preferred callback window (where supported)',
]

export default function DocumentsAndConnectPanel({
  institutions,
  products,
  checklists,
  consents,
  focusProduct,
  onSaveChecklist,
  onConnectConsent,
  onWithdrawConsent,
  busy,
}) {
  const { t } = useTranslation()
  const [selectedProdId, setSelectedProdId] = useState(focusProduct?.id || products?.[0]?.id || '')
  const [checks, setChecks] = useState({})
  const [docNote, setDocNote] = useState('')

  const [instId, setInstId] = useState(focusProduct?.institution_id || institutions?.[0]?.id || '')
  const [reqType, setReqType] = useState('official_link_visit')
  const [consentChecked, setConsentChecked] = useState(false)
  const [selectedScope, setSelectedScope] = useState([...SCOPE_OPTIONS.slice(0, 2)])
  const [preferredWindow, setPreferredWindow] = useState('')
  const [purposeNote, setPurposeNote] = useState('')

  useEffect(() => {
    if (focusProduct) {
      setSelectedProdId(focusProduct.id)
      setInstId(focusProduct.institution_id)
    }
  }, [focusProduct])

  useEffect(() => {
    const existing = checklists?.[selectedProdId]
    setChecks(existing?.checked_items || {})
    setDocNote(existing?.notes || '')
  }, [selectedProdId, checklists])

  const selectedProduct = (products || []).find((p) => p.id === selectedProdId) || products?.[0]
  const selectedInst = (institutions || []).find((i) => i.id === instId) || institutions?.[0]

  async function saveChecklist(e) {
    e.preventDefault()
    if (!selectedProduct) return
    await onSaveChecklist(selectedProduct.id, checks, docNote)
  }

  async function submitConsent(e) {
    e.preventDefault()
    if (!selectedInst || !consentChecked) return
    await onConnectConsent({
      institution_id: selectedInst.id,
      product_id: selectedProduct?.id || null,
      request_type: reqType,
      consent_given: consentChecked,
      consent_scope: selectedScope,
      preferred_contact_window: preferredWindow,
      purpose_note: purposeNote,
    })
    setConsentChecked(false)
    setPurposeNote('')
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 min-w-0">
      {/* Financial Document Preparation Checklist */}
      <Card className="p-4 sm:p-5 space-y-4 min-w-0">
        <div>
          <h2 className="text-lg font-bold text-stone-900">{t('agrifinance.docsTitle')}</h2>
          <p className="text-xs text-stone-500 mt-0.5">{t('agrifinance.docsSub')}</p>
        </div>

        <Field label={t('agrifinance.selectProductChecklist')}>
          <select
            className={inputCls}
            value={selectedProdId}
            onChange={(e) => setSelectedProdId(e.target.value)}
          >
            {(products || []).map((p) => (
              <option key={p.id} value={p.id}>{p.product_name}</option>
            ))}
          </select>
        </Field>

        <p className="text-xs text-red-900 bg-red-50 border border-red-200 rounded-xl p-3">
          {t('agrifinance.docsSafetyBanner')}
        </p>

        {selectedProduct && (
          <form onSubmit={saveChecklist} className="space-y-3">
            <div className="space-y-2 border border-stone-200 rounded-xl p-3.5 bg-stone-50/70">
              {selectedProduct.required_documents.map((doc) => (
                <label key={doc} className="flex items-start gap-2.5 text-sm text-stone-800 cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={Boolean(checks[doc])}
                    onChange={(e) => setChecks((prev) => ({ ...prev, [doc]: e.target.checked }))}
                  />
                  <span className={checks[doc] ? 'line-through text-stone-500' : ''}>{doc}</span>
                </label>
              ))}
            </div>

            <Field label={t('agrifinance.prepNotes')}>
              <input
                type="text"
                maxLength={350}
                className={inputCls}
                placeholder={t('agrifinance.prepNotesPlaceholder')}
                value={docNote}
                onChange={(e) => setDocNote(e.target.value)}
              />
            </Field>

            <div className="flex justify-end">
              <Button type="submit" size="sm" loading={busy}>
                {t('agrifinance.saveChecklistBtn')}
              </Button>
            </div>
          </form>
        )}
      </Card>

      {/* Authorized Institution Connection & Explicit Consent */}
      <div className="space-y-4 min-w-0">
        <Card className="p-4 sm:p-5 space-y-4 min-w-0">
          <div>
            <h2 className="text-lg font-bold text-stone-900">{t('agrifinance.connectTitle')}</h2>
            <p className="text-xs text-stone-500 mt-0.5">{t('agrifinance.connectSub')}</p>
          </div>

          <Field label={t('agrifinance.institutionLabel')}>
            <select
              className={inputCls}
              value={instId}
              onChange={(e) => setInstId(e.target.value)}
            >
              {(institutions || []).map((inst) => (
                <option key={inst.id} value={inst.id}>{inst.name}</option>
              ))}
            </select>
          </Field>

          {selectedInst && (
            <div className="rounded-xl border border-stone-200 bg-stone-50 p-3.5 space-y-1.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-stone-900">{selectedInst.name}</span>
                <Badge tone="green">{selectedInst.regulator}</Badge>
              </div>
              <div className="text-stone-700"><b>{t('agrifinance.officialPortal')}:</b>{' '}
                <a href={selectedInst.official_website} target="_blank" rel="noreferrer" className="underline text-green-800">
                  {selectedInst.official_website}
                </a>
              </div>
              <div className="text-stone-700"><b>{t('agrifinance.contactInfo')}:</b> {selectedInst.contact_info}</div>
              <div className="text-stone-700"><b>{t('agrifinance.branchInfo')}:</b> {selectedInst.branch_info}</div>
              <div className="text-amber-900 pt-1">
                {selectedInst.callback_supported
                  ? t('agrifinance.callbackSupportedNote')
                  : t('agrifinance.officialRedirectOnlyNote')}
              </div>
            </div>
          )}

          <form onSubmit={submitConsent} className="space-y-3 border-t border-stone-200 pt-3">
            <Field label={t('agrifinance.connectionMode')}>
              <select
                className={inputCls}
                value={reqType}
                onChange={(e) => setReqType(e.target.value)}
              >
                <option value="official_link_visit">{t('agrifinance.modeOfficialPortal')}</option>
                {selectedInst?.callback_supported && (
                  <option value="callback_request">{t('agrifinance.modeCallback')}</option>
                )}
                {selectedInst?.callback_supported && (
                  <option value="partner_referral">{t('agrifinance.modePartnerReferral')}</option>
                )}
              </select>
            </Field>

            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-stone-700">{t('agrifinance.whatWillBeShared')}:</div>
              {SCOPE_OPTIONS.map((item) => (
                <label key={item} className="flex items-start gap-2 text-xs text-stone-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={selectedScope.includes(item)}
                    onChange={(e) => setSelectedScope((prev) =>
                      e.target.checked ? [...prev, item] : prev.filter((x) => x !== item),
                    )}
                  />
                  <span>{item}</span>
                </label>
              ))}
            </div>

            <Field label={t('agrifinance.purposeNoteOpt')}>
              <input
                type="text"
                maxLength={350}
                className={inputCls}
                value={purposeNote}
                onChange={(e) => setPurposeNote(e.target.value)}
                placeholder={t('agrifinance.purposeNotePlaceholder')}
              />
            </Field>

            <label className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950 cursor-pointer">
              <input
                type="checkbox"
                checked={consentChecked}
                onChange={(e) => setConsentChecked(e.target.checked)}
              />
              <span>
                {t('agrifinance.explicitConsentText', { institution: selectedInst?.name || 'selected institution' })}
              </span>
            </label>

            <div className="flex flex-wrap gap-2 justify-end">
              {selectedInst && (
                <a
                  href={selectedInst.official_website}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center justify-center rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs font-semibold text-green-900 hover:bg-green-50"
                >
                  {t('agrifinance.visitOfficialSite')}
                </a>
              )}
              <Button type="submit" size="sm" loading={busy} disabled={!consentChecked || selectedScope.length === 0}>
                {t('agrifinance.recordConsentBtn')}
              </Button>
            </div>
          </form>
        </Card>

        {/* Consent & Referral History with Withdraw Action */}
        <Card className="p-4 sm:p-5 space-y-3 min-w-0">
          <h3 className="font-bold text-stone-900">{t('agrifinance.consentHistoryTitle', { count: consents?.length || 0 })}</h3>
          {!consents?.length ? (
            <p className="text-xs text-stone-500">{t('agrifinance.noConsentsYet')}</p>
          ) : (
            <ul className="space-y-2.5">
              {consents.map((c) => (
                <li key={c.id} className="rounded-xl border border-stone-200 p-3 text-xs space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-stone-900">{c.receiving_institution_name}</span>
                    <Badge tone={c.consent_withdrawn ? 'red' : 'amber'}>{c.status}</Badge>
                  </div>
                  <p className="text-stone-700">{c.status_note}</p>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-stone-500">
                    <span>{dateTime(c.consent_recorded_at)}</span>
                    {!c.consent_withdrawn && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => onWithdrawConsent(c.id)}
                      >
                        {t('agrifinance.withdrawConsentBtn')}
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  )
}
