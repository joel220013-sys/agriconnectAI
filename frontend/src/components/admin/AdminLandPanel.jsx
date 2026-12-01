import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { api } from '../../lib/api'
import { dateTime, num, rupees } from '../../lib/format'
import { Badge, Button, Card, Empty, ErrorBox, Field, inputCls, Modal, Stat, Success } from '../ui'

const VERIFY_OPTS = [
  'not_submitted',
  'documents_submitted',
  'under_review',
  'documents_reviewed',
  'site_inspection_completed',
  'rejected',
]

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

  const load = useCallback(async () => {
    setBusy(true)
    setErr(null)
    try {
      setData(await api('/land/admin/overview'))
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

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label={t('land.adminTotalListings')} value={num(counts.total_listings || 0)} sub={`S:${counts.sale || 0} R:${counts.rent || 0} L:${counts.lease || 0}`} />
        <Stat label={t('land.adminPendingDocs')} value={num(counts.pending_docs || 0)} tone="amber" />
        <Stat label={t('land.adminFlagged')} value={num(counts.flagged || 0)} tone="sky" />
        <Stat label={t('land.adminOpenReports')} value={num(counts.open_reports || 0)} tone="stone" />
      </div>

      <div className="flex flex-wrap gap-2">
        {[
          ['listings', t('admin.listings')],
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
                        onClick={() => { setVerifying(l); setVerifyStatus(l.verification_status || 'under_review'); setVerifyNote(l.verification_note || '') }}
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
            <div className="text-xs text-stone-600">{verifying.title}</div>
            <Field label={t('land.verificationLabel')}>
              <select className={inputCls} value={verifyStatus} onChange={(e) => setVerifyStatus(e.target.value)}>
                {VERIFY_OPTS.map((s) => <option key={s} value={s}>{t(`land.verify_${s}`)}</option>)}
              </select>
            </Field>
            <Field label={t('fakeBid.reviewNote')}>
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
