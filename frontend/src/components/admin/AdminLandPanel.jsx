import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { api } from '../../lib/api'
import { dateTime, num, rupees } from '../../lib/format'
import { Badge, Button, Card, Empty, ErrorBox, Field, inputCls, Modal, Stat, Success } from '../ui'

// statuses staff can set; the server only allows them in order:
// submitted -> under review -> papers checked -> (owner sends survey report) -> verified. Reject works at any step.
const VERIFY_OPTS = ['under_review', 'documents_reviewed', 'site_inspection_completed', 'rejected']
const NEXT_STEP = { documents_submitted: 'under_review', under_review: 'documents_reviewed', survey_submitted: 'site_inspection_completed' }
const BUYER_TONE ={ submitted: 'amber', under_review: 'sky', verified: 'green', rejected: 'red' }

/**
 * Isolated Admin panel for AgriLand Marketplace moderation, private document
 * review via signed URLs, verification status tracking, reports, and enquiries.
 */
export default function AdminLandPanel({ onError }) {
  const { t } = useTranslation()
  const [data, setData] = useState(null)
  const [subTab, setSubTab] = useState('listings')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)
  const [err, setErr] = useState(null)

  const [verifying, setVerifying] = useState(null)
  const [verifyStatus, setVerifyStatus] = useState('under_review')
  const [verifyNote, setVerifyNote] = useState('')
  const [handovers, setHandovers] = useState([])
  useEffect(() => { api('/land/handovers?open_only=true').then(setHandovers).catch(() => {}) }, [])
  const [buyers, setBuyers] = useState([])

  const load = useCallback(async () => {
    setBusy(true)
    setErr(null)
    try {
      const [overview, buyerList] = await Promise.all([api('/land/admin/overview'), api('/land/admin/buyer-verifications')])
      setBuyers(buyerList)
      setData(overview)
    } catch (e) {
      setErr(e)
      onError?.(e)
    } finally {
      setBusy(false)
    }
  }, [onError])

  useEffect(() => { load() }, [load])

  const openDocument = async (docId) => {
    setErr(null)
    try {
      const { signed_url } = await api(`/land/documents/${docId}/signed-url`)
      window.open(signed_url, '_blank', 'noopener,noreferrer')
    } catch (e) {
      setErr(e)
    }
  }

  const moderate = async (listingId, action, reason = null) => {
    setErr(null)
    setMsg(null)
    try {
      await api('/land/admin/moderate', { method: 'POST', body: { listing_id: listingId, action, reason } })
      setMsg(t('common.saved'))
      load()
    } catch (e) {
      setErr(e)
    }
  }

  const saveVerify = async (e) => {
    e.preventDefault()
    if (!verifying) return
    setErr(null)
    setMsg(null)
    try {
      await api('/land/admin/verify', {
        method: 'POST',
        body: {
          property_id: verifying.property_id,
          verification_status: verifyStatus,
          admin_note: verifyNote.trim() || null,
        },
      })
      setMsg(t('common.saved'))
      setVerifying(null)
      load()
    } catch (e2) {
      setErr(e2)
    }
  }

  // buyer verification: start review -> record the phone call -> verify (ID checked, last 4 only) / reject
  const reviewBuyer = async (b, action) => {
    const prompts = { record_call: 'land.trust.callPrompt', verify: 'land.trust.idCheckPrompt', reject: 'land.trust.rejectPrompt' }
    let note = ''
    if (prompts[action]) {
      note = window.prompt(t(prompts[action])) ?? null
      if (note === null) return
    }
    setErr(null)
    setMsg(null)
    try {
      await api(`/land/admin/buyer-verifications/${b.user_id}`, { method: 'POST', body: { action, note } })
      setMsg(t('common.saved'))
      load()
    } catch (e) {
      setErr(e)
    }
  }

  const openPcc = async (b) => {
    setErr(null)
    try {
      const { signed_url } = await api(`/land/admin/buyer-verifications/${b.user_id}/pcc-url`)
      window.open(signed_url, '_blank', 'noopener,noreferrer')
    } catch (e) {
      setErr(e)
    }
  }

  const updateReport = async (reportId, status) => {
    try {
      await api('/land/admin/report', { method: 'POST', body: { report_id: reportId, status } })
      setMsg(t('common.saved'))
      load()
    } catch (e) {
      setErr(e)
    }
  }

  const counts = data?.counts || {}
  const listings = data?.listings || []
  const docs = data?.documents || []
  const reports = data?.reports || []
  const enquiries = data?.enquiries || []

  return (
    <div className="space-y-5 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold text-stone-900">🌾 {t('land.adminTitle')}</h2>
          <p className="text-xs text-stone-500">{t('land.adminVerifyDisclaimer')}</p>
        </div>
        <Button size="sm" variant="secondary" loading={busy} onClick={load}>{t('common.refresh', { defaultValue: 'Refresh' })}</Button>
      </div>

      <Success>{msg}</Success>
      <ErrorBox error={err} />

      {/* Land handovers in progress: papers waiting for an admin check */}
      <Card className="p-4 space-y-2">
        <h3 className="font-bold text-stone-900">{t('land.ho.adminTitle')} ({handovers.length})</h3>
        {handovers.length === 0 ? <Empty>{t('common.none')}</Empty> : (
          <ul className="divide-y divide-stone-100 text-sm">
            {handovers.map((h) => {
              const waiting = h.items.filter((i) => i.status === 'uploaded' || (!i.doc_type && i.status === 'pending')).length
              return (
                <li key={h.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <b className="text-stone-900">{h.listing_title}</b>
                    <div className="text-xs text-stone-500">{t('land.ho.parties', { owner: h.owner_name || '—', party: h.party_name || '—' })} · {t(`land.ho.status_${h.status}`)}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    {waiting > 0 && <Badge tone="amber">{t('land.ho.waitingReview', { count: waiting })}</Badge>}
                    <Link to={`/land/${h.listing_id}`} className="text-xs font-semibold text-green-800 hover:underline">{t('land.ho.openBtn')}</Link>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </Card>

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <Stat label={t('land.adminTotalListings')} value={num(counts.total_listings || 0)} sub={`S:${counts.sale || 0} R:${counts.rent || 0} L:${counts.lease || 0}`} />
        <Stat label={t('land.adminPendingDocs')} value={num(counts.pending_docs || 0)} tone="amber" />
        <Stat label={t('land.trust.adminPendingBuyers')} value={num(counts.pending_buyers || 0)} tone="amber" />
        <Stat label={t('land.adminFlagged')} value={num(counts.flagged || 0)} tone="sky" />
        <Stat label={t('land.adminOpenReports')} value={num(counts.open_reports || 0)} tone="stone" />
      </div>

      <div className="flex flex-wrap gap-2">
        {[
          ['listings', t('admin.listings')],
          ['buyers', `${t('land.trust.adminBuyersTab')} (${counts.pending_buyers || 0})`],
          ['documents', `${t('land.adminDocsTab')} (${docs.length})`],
          ['reports', `${t('land.adminReportsTab')} (${reports.length})`],
          ['enquiries', `${t('land.adminEnquiriesTab')} (${enquiries.length})`],
        ].map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setSubTab(k)}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold border ${subTab === k ? 'bg-green-800 text-white border-green-800' : 'bg-white text-stone-700 border-stone-200'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {subTab === 'listings' && (
        <Card className="overflow-x-auto min-w-0">
          {listings.length === 0 ? <Empty>{t('common.none')}</Empty> : (
            <table className="w-full text-sm">
              <thead className="text-xs text-stone-500">
                <tr>
                  <th className="text-start px-4 py-2.5">{t('land.landTitle')}</th>
                  <th className="text-start px-4 py-2.5">{t('land.ownerLabel')}</th>
                  <th className="text-start px-4 py-2.5">{t('land.verificationLabel')}</th>
                  <th className="text-start px-4 py-2.5">{t('common.status')}</th>
                  <th className="text-end px-4 py-2.5" />
                </tr>
              </thead>
              <tbody>
                {listings.map((l) => (
                  <tr key={l.id} className="border-t border-stone-100 align-top">
                    <td className="px-4 py-3">
                      <Link to={`/land/${l.id}`} className="font-bold text-green-800 hover:underline">{l.title}</Link>
                      <div className="text-xs text-stone-500">
                        {t(`land.type_${l.listing_type}`)} · {l.district}, {l.state} · {l.total_area_acres} {t('land.acres')}
                      </div>
                      <div className="text-xs font-semibold tabular-nums text-stone-800 mt-0.5">
                        {l.price_total ? rupees(l.price_total) : l.rent_amount ? rupees(l.rent_amount) : rupees(l.lease_amount)}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <div className="font-semibold">{l.owner_name}</div>
                      {l.owner_suspended && <Badge tone="red">{t('admin.suspended')}</Badge>}
                    </td>
                    <td className="px-4 py-3 text-xs space-y-1">
                      <Badge tone={l.verification_status === 'site_inspection_completed' || l.verification_status === 'documents_reviewed' ? 'green' : 'amber'}>
                        {t(`land.verify_${l.verification_status}`)}
                      </Badge>
                      <div className="text-stone-500">{l.documents_count} docs</div>
                      <button
                        type="button"
                        onClick={() => { setVerifying(l); setVerifyStatus(NEXT_STEP[l.verification_status] || 'rejected'); setVerifyNote('') }}
                        className="text-green-800 font-semibold hover:underline block"
                      >
                        {t('land.updateVerifyBtn')}
                      </button>
                    </td>
                    <td className="px-4 py-3 text-xs space-y-1">
                      <Badge tone={l.status === 'active' ? 'green' : l.status === 'rejected' ? 'red' : 'stone'}>{l.status}</Badge>
                      {l.is_flagged && <Badge tone="amber">Flagged</Badge>}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-end space-x-1">
                      <Button size="sm" onClick={() => moderate(l.id, 'approve')}>{t('admin.approve')}</Button>
                      <Button size="sm" variant="ghost" onClick={() => moderate(l.id, l.is_flagged ? 'unflag' : 'flag', 'Flagged for review')}>
                        {l.is_flagged ? t('land.unflagBtn') : t('land.flagBtn')}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => moderate(l.id, 'reject', 'Rejected by admin')}>{t('admin.rejectV')}</Button>
                      {!l.owner_suspended && l.owner_role !== 'admin' && (
                        <Button size="sm" variant="danger" onClick={() => window.confirm(t('land.confirmSuspend')) && moderate(l.id, 'suspend_owner', 'Fraudulent land listing activity')}>
                          {t('admin.suspend')}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {subTab === 'buyers' && (
        <Card className="overflow-x-auto min-w-0">
          {buyers.length === 0 ? <Empty>{t('common.none')}</Empty> : (
            <table className="w-full text-sm">
              <thead className="text-xs text-stone-500">
                <tr>
                  <th className="text-start px-4 py-2.5">{t('land.trust.legalName')}</th>
                  <th className="text-start px-4 py-2.5">{t('land.trust.idType')}</th>
                  <th className="text-start px-4 py-2.5">{t('land.trust.homeState')}</th>
                  <th className="text-start px-4 py-2.5">{t('common.status')}</th>
                  <th className="text-end px-4 py-2.5" />
                </tr>
              </thead>
              <tbody>
                {buyers.map((b) => {
                  const open = b.status === 'submitted' || b.status === 'under_review'
                  return (
                    <tr key={b.user_id} className="border-t border-stone-100 align-top text-xs">
                      <td className="px-4 py-3">
                        <div className="font-bold text-stone-900 text-sm">{b.legal_name}</div>
                        <div className="text-stone-500">{b.profile_name} · {b.role} · <span className="ref">{b.phone ? `+${b.phone}` : '—'}</span></div>
                        <div className="text-stone-500">{t(`land.trust.purpose_${b.purpose}`)} · {b.is_agriculturist ? t('land.trust.farmerYes') : t('land.trust.farmerNo')}</div>
                      </td>
                      <td className="px-4 py-3">
                        {t(`land.trust.id_${b.id_type}`)} ••••{b.id_last4}
                        {b.id_check_note && <div className="text-stone-500">{b.id_check_note}</div>}
                      </td>
                      <td className="px-4 py-3">{[b.home_district, b.home_state].filter(Boolean).join(', ')}</td>
                      <td className="px-4 py-3 space-y-1">
                        <Badge tone={BUYER_TONE[b.status] || 'stone'}>{t(`land.trust.bstatus_${b.status}`)}</Badge>
                        <div className="text-stone-500">{b.call_done ? `${t('land.trust.callDone')}: ${b.call_note || ''}` : t('land.trust.noCall')}</div>
                        {b.admin_note && <div className="text-red-700">{b.admin_note}</div>}
                        <div className="text-stone-400 ref">{dateTime(b.submitted_at)}</div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-end space-x-1">
                        {b.has_pcc && <Button size="sm" variant="secondary" onClick={() => openPcc(b)}>{t('land.trust.viewPcc')}</Button>}
                        {b.status === 'submitted' && <Button size="sm" variant="secondary" onClick={() => reviewBuyer(b, 'start_review')}>{t('land.trust.startReview')}</Button>}
                        {open && <Button size="sm" variant="secondary" onClick={() => reviewBuyer(b, 'record_call')}>{t('land.trust.recordCall')}</Button>}
                        {open && <Button size="sm" disabled={!b.call_done} onClick={() => reviewBuyer(b, 'verify')}>{t('land.trust.verifyBuyer')}</Button>}
                        {b.status !== 'rejected' && <Button size="sm" variant="ghost" onClick={() => reviewBuyer(b, 'reject')}>{t('land.trust.rejectBuyer')}</Button>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {subTab === 'documents' && (
        <Card className="overflow-x-auto min-w-0">
          {docs.length === 0 ? <Empty>{t('common.none')}</Empty> : (
            <table className="w-full text-sm">
              <thead className="text-xs text-stone-500">
                <tr>
                  <th className="text-start px-4 py-2">{t('land.docTypeLabel')}</th>
                  <th className="text-start px-4 py-2">{t('land.landTitle')}</th>
                  <th className="text-start px-4 py-2">{t('common.date')}</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody>
                {docs.map((d) => (
                  <tr key={d.id} className="border-t border-stone-100">
                    <td className="px-4 py-2.5">
                      <div className="font-semibold">{d.doc_label}</div>
                      <div className="text-xs text-stone-500">{t(`land.doc_${d.doc_type}`)}</div>
                    </td>
                    <td className="px-4 py-2.5 text-xs">{d.property_title}</td>
                    <td className="px-4 py-2.5 text-xs ref">{dateTime(d.created_at)}</td>
                    <td className="px-4 py-2.5 text-end">
                      <Button size="sm" variant="secondary" onClick={() => openDocument(d.id)}>{t('land.viewPrivateDoc')}</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {subTab === 'reports' && (
        <Card className="overflow-x-auto min-w-0">
          {reports.length === 0 ? <Empty>{t('common.none')}</Empty> : (
            <table className="w-full text-sm">
              <thead className="text-xs text-stone-500">
                <tr>
                  <th className="text-start px-4 py-2">{t('land.landTitle')}</th>
                  <th className="text-start px-4 py-2">{t('land.reportReason')}</th>
                  <th className="text-start px-4 py-2">{t('common.status')}</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody>
                {reports.map((r) => (
                  <tr key={r.id} className="border-t border-stone-100">
                    <td className="px-4 py-2.5 text-xs font-semibold">{r.listing_title}</td>
                    <td className="px-4 py-2.5 text-xs">
                      <b>{r.reason}</b>
                      <div className="text-stone-500">{r.details} · by {r.reporter_name}</div>
                    </td>
                    <td className="px-4 py-2.5"><Badge tone={r.status === 'open' ? 'amber' : 'green'}>{r.status}</Badge></td>
                    <td className="px-4 py-2.5 text-end whitespace-nowrap space-x-1">
                      <Button size="sm" onClick={() => updateReport(r.id, 'reviewed')}>{t('land.markReviewed')}</Button>
                      <Button size="sm" variant="ghost" onClick={() => updateReport(r.id, 'dismissed')}>{t('land.dismissReport')}</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {subTab === 'enquiries' && (
        <Card className="overflow-x-auto min-w-0">
          {enquiries.length === 0 ? <Empty>{t('common.none')}</Empty> : (
            <table className="w-full text-sm">
              <thead className="text-xs text-stone-500">
                <tr>
                  <th className="text-start px-4 py-2">{t('land.landTitle')}</th>
                  <th className="text-start px-4 py-2">{t('land.requesterLabel')}</th>
                  <th className="text-start px-4 py-2">{t('land.messageToOwner')}</th>
                  <th className="text-start px-4 py-2">{t('common.status')}</th>
                </tr>
              </thead>
              <tbody>
                {enquiries.map((e) => (
                  <tr key={e.id} className="border-t border-stone-100 text-xs">
                    <td className="px-4 py-2.5 font-semibold">{e.listing_title} ({e.enquiry_type})</td>
                    <td className="px-4 py-2.5">{e.requester_name} · {e.requester_phone}</td>
                    <td className="px-4 py-2.5">{e.message}</td>
                    <td className="px-4 py-2.5"><Badge tone={e.status === 'accepted' ? 'green' : 'stone'}>{e.status}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      <Modal open={!!verifying} onClose={() => setVerifying(null)} title={t('land.updateVerifyTitle')}>
        {verifying && (
          <form onSubmit={saveVerify} className="space-y-4">
            <div className="text-xs text-stone-600">
              {verifying.title} · {t('land.verificationLabel')}: <b>{t(`land.verify_${verifying.verification_status}`)}</b>
            </div>
            <p className="text-xs text-stone-500">
              {t('land.trust.adminStepHelp')}{' '}
              <Link to={`/land/${verifying.id}`} className="font-semibold text-green-800 hover:underline">{t('land.docsAndDetails')}</Link>
            </p>
            <Field label={t('land.verificationLabel')}>
              <select className={inputCls} value={verifyStatus} onChange={(e) => setVerifyStatus(e.target.value)}>
                {VERIFY_OPTS.map((s) => <option key={s} value={s}>{t(`land.verify_${s}`)}</option>)}
              </select>
            </Field>
            <Field label={t('land.trust.staffNote')}>
              <textarea rows={3} className={inputCls} value={verifyNote} onChange={(e) => setVerifyNote(e.target.value)} />
            </Field>
            <p className="text-xs text-stone-500">{t('land.adminVerifyDisclaimer')}</p>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setVerifying(null)}>{t('common.cancel')}</Button>
              <Button type="submit">{t('common.save')}</Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  )
}
