import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { api } from '../../lib/api'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../context/AuthContext'
import { dateTime, num, rupees } from '../../lib/format'
import { Badge, Button, Card, ErrorBox, Field, inputCls, Loading, Success } from '../../components/ui'
import LandNavBar from '../../components/land/LandNavBar'
import LandMap from '../../components/land/LandMap'
import LandSmartTools from '../../components/land/LandSmartTools'
import HandoverPanel from '../../components/land/HandoverPanel'
import LandVerificationPanel from '../../components/land/LandVerificationPanel'
import { LandEnquiryModal, ReportListingModal, SiteVisitModal } from '../../components/land/LandActionModals'

const DOC_TYPES = ['rtc_pahani', 'mutation_record', 'survey_sketch', 'ownership_deed', 'encumbrance_certificate', 'survey_report',
  'conversion_order', 'sale_agreement', 'lease_agreement', 'stamp_duty_receipt', 'registered_deed', 'mutation_order', 'payment_proof', 'other']

/**
 * Detailed Agricultural Property View.
 * Shows full land & arrangement info, approximate privacy map, owner/admin-only
 * private document submission/access, preliminary smart tools, and enquiries/visits.
 */
export default function LandDetail() {
  const { id } = useParams()
  const { t } = useTranslation()
  const { profile, role } = useAuth()

  const [item, setItem] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [msg, setMsg] = useState(null)

  const [showContact, setShowContact] = useState(false)
  const [showVisit, setShowVisit] = useState(false)
  const [showReport, setShowReport] = useState(false)

  const [docType, setDocType] = useState('rtc_pahani')
  const [docLabel, setDocLabel] = useState('')
  const [docUploading, setDocUploading] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setItem(await api(`/land/listings/${id}`))
    } catch (err) {
      setError(err)
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => { load() }, [load])

  // only verified buyers may contact the owner or visit (the server enforces this too)
  const [buyerStatus, setBuyerStatus] = useState(null)
  useEffect(() => {
    if (item && !item.is_owner) api('/land/buyer-verification/me').then((b) => setBuyerStatus(b.status)).catch(() => {})
  }, [item])

  const toggleSave = async () => {
    const res = await api(`/land/saved/${id}`, { method: 'POST' })
    setItem((prev) => ({ ...prev, is_saved: res.is_saved }))
  }

  // upload a paper to the private bucket, then register it (used by the documents card and the verification panel)
  const uploadFile = async (type, label, file) => {
    const ext = (file.name.split('.').pop() || 'pdf').toLowerCase()
    const storagePath = `${profile.id}/${item.property_id}/${Date.now()}.${ext}`
    const { error: upErr } = await supabase.storage.from('land-documents').upload(storagePath, file)
    if (upErr) throw upErr
    await api(`/land/properties/${item.property_id}/documents`, {
      method: 'POST',
      body: {
        doc_type: type,
        doc_label: label || file.name,
        storage_path: storagePath,
        mime_type: file.type || '',
        file_size_bytes: file.size || 0,
      },
    })
  }

  const uploadDocument = async (e) => {
    const file = e.target.files?.[0]
    if (!file || !profile || !item) return
    setDocUploading(true)
    setError(null)
    setMsg(null)
    try {
      await uploadFile(docType, docLabel.trim(), file)
      setDocLabel('')
      setMsg(t('land.docUploadedOk'))
      await load()
    } catch (err) {
      setError(err)
    } finally {
      setDocUploading(false)
      e.target.value = ''
    }
  }

  const openPrivateDoc = async (docId) => {
    try {
      const { signed_url } = await api(`/land/documents/${docId}/signed-url`)
      window.open(signed_url, '_blank', 'noopener,noreferrer')
    } catch (err) {
      setError(err)
    }
  }

  if (loading) return <Loading />
  if (!item) return <ErrorBox error={error || t('common.none')} />

  const isPrivileged = item.is_owner || role === 'admin'
  const imgs = item.images?.length ? item.images : [`/images/land/${item.listing_type || 'sale'}.svg`]

  return (
    <div className="space-y-6 min-w-0 max-w-full">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link to={`/land/${item.listing_type === 'sale' ? 'buy' : item.listing_type}`} className="text-sm font-semibold text-green-800 hover:underline">
          ← {t('common.back')}
        </Link>
        {!item.is_owner && (
          <button type="button" onClick={() => setShowReport(true)} className="text-xs text-red-700 font-semibold hover:underline">
            🚩 {t('land.reportListingBtn')}
          </button>
        )}
      </div>

      <LandNavBar />
      <Success>{msg}</Success>
      <ErrorBox error={error} />

      <div className="grid lg:grid-cols-5 gap-5">
        {/* Photos + Map */}
        <div className="lg:col-span-2 space-y-4 min-w-0">
          <Card className="overflow-hidden">
            <img src={imgs[0]} alt={item.title} className="w-full h-60 object-cover bg-stone-100" />
            {imgs.length > 1 && (
              <div className="flex gap-2 p-2.5 overflow-x-auto">
                {imgs.slice(1).map((u) => <img key={u} src={u} alt="" className="w-16 h-16 rounded-lg object-cover border" />)}
              </div>
            )}
          </Card>
          <LandMap listings={[item]} />
        </div>

        {/* Full Specifications & Actions */}
        <div className="lg:col-span-3 space-y-4 min-w-0">
          {isPrivileged && (
            <LandVerificationPanel item={item} onUpload={(type, file) => uploadFile(type, '', file)} onChanged={load} />
          )}
          <HandoverPanel listing={item} onChanged={load} />
          <Card className="p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="flex flex-wrap gap-1.5 mb-2">
                  <Badge tone="green">{t(`land.type_${item.listing_type}`)}</Badge>
                  <Badge tone={item.status === 'active' ? 'green' : 'stone'}>{item.status}</Badge>
                  <Badge tone={item.is_verified_land ? 'green' : 'amber'}>
                    {t(`land.verify_${item.verification_status}`)}
                  </Badge>
                </div>
                <h1 className="text-2xl font-bold text-stone-900">{item.title}</h1>
                <p className="text-sm text-stone-600 mt-0.5">
                  📍 {[item.village, item.district, item.state].filter(Boolean).join(', ')}
                  {item.landmark ? ` · ${item.landmark}` : ''}
                </p>
              </div>
              <Button type="button" variant="secondary" size="sm" onClick={toggleSave}>
                {item.is_saved ? `★ ${t('land.savedBtn')}` : `☆ ${t('land.saveFavourite')}`}
              </Button>
            </div>

            <div className="rounded-xl bg-green-50 border border-green-200 p-4 flex flex-wrap justify-between items-center gap-3">
              <div>
                <div className="text-xs text-stone-600">{t('land.priceOrRent')}</div>
                <div className="text-2xl font-extrabold text-green-950 tabular-nums">
                  {item.listing_type === 'sale'
                    ? rupees(item.price_total)
                    : item.listing_type === 'rent'
                      ? `${rupees(item.rent_amount)} / ${t(`land.period_${item.rent_period || 'season'}`)}`
                      : rupees(item.lease_amount)}
                </div>
                {item.price_per_acre && <div className="text-xs text-stone-600 tabular-nums">{rupees(item.price_per_acre)} / {t('land.acre')}</div>}
              </div>
              <div className="text-end">
                <div className="text-xs text-stone-600">{t('land.totalArea')}</div>
                <div className="text-xl font-bold text-stone-900 tabular-nums">{num(item.total_area_acres)} {t('land.acres')}</div>
              </div>
            </div>

            <dl className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-sm">
              <div><dt className="text-xs text-stone-500">{t('land.soilType')}</dt><dd className="font-semibold">{t(`land.soil_${item.soil_type}`)}</dd></div>
              <div><dt className="text-xs text-stone-500">{t('land.waterSource')}</dt><dd className="font-semibold">{t(`land.water_${item.water_source}`)}</dd></div>
              <div><dt className="text-xs text-stone-500">{t('land.waterAvailability')}</dt><dd className="font-semibold">{t(`land.waterAvail_${item.water_availability}`)}</dd></div>
              <div><dt className="text-xs text-stone-500">{t('land.borewellAvailable')}</dt><dd className="font-semibold">{item.has_borewell ? t('land.yes') : t('land.no')}</dd></div>
              <div><dt className="text-xs text-stone-500">{t('land.electricity')}</dt><dd className="font-semibold">{item.has_electricity ? t('land.yes') : t('land.no')}</dd></div>
              <div><dt className="text-xs text-stone-500">{t('land.roadAccess')}</dt><dd className="font-semibold">{item.has_road_access ? t('land.yes') : t('land.no')}</dd></div>
              {item.current_crops && <div><dt className="text-xs text-stone-500">{t('land.currentCrops')}</dt><dd className="font-semibold">{item.current_crops}</dd></div>}
              {item.rental_duration_text && <div><dt className="text-xs text-stone-500">{t('land.rentalDuration')}</dt><dd className="font-semibold">{item.rental_duration_text}</dd></div>}
              {item.lease_duration_months && <div><dt className="text-xs text-stone-500">{t('land.leaseDuration')}</dt><dd className="font-semibold">{item.lease_duration_months} {t('land.months')}</dd></div>}
            </dl>

            {item.permitted_crop_use && <p className="text-xs text-stone-700"><b>{t('land.permittedUse')}:</b> {item.permitted_crop_use}</p>}
            {item.usage_conditions && <p className="text-xs text-stone-700"><b>{t('land.usageConditions')}:</b> {item.usage_conditions}</p>}
            {item.description && <p className="text-sm text-stone-700">{item.description}</p>}

            <div className="rounded-xl bg-stone-50 border border-stone-200 p-3 text-xs text-stone-600">
              <b>{t('land.ownerLabel')}:</b> {item.owner_name}
              {item.contact_phone && <> · <b>{t('land.phoneLabel')}:</b> <span className="ref">{item.contact_phone}</span></>}
              <div className="mt-1 text-[11px] text-stone-500">{t('land.legalTitleDisclaimer')}</div>
            </div>

            {!item.is_owner && buyerStatus && buyerStatus !== 'verified' && role !== 'admin' && (
              <div className="rounded-xl bg-amber-50 border border-amber-200 p-4 space-y-2">
                <div className="font-bold text-amber-950">{t('land.trust.needVerifyTitle')}</div>
                <p className="text-sm text-amber-900">{t('land.trust.needVerifyBody')}</p>
                <Link to="/land/verify" className="inline-flex px-4 py-2.5 rounded-xl bg-green-800 text-white text-sm font-bold hover:bg-green-900">
                  {t('land.trust.needVerifyBtn')} · {t(`land.trust.bstatus_${buyerStatus}`)}
                </Link>
              </div>
            )}
            {!item.is_owner && buyerStatus === 'verified' && (
              <div className="flex flex-wrap gap-3 pt-1">
                <Button type="button" className="min-h-[46px] flex-1" onClick={() => setShowContact(true)}>
                  {t('land.contactOwner')}
                </Button>
                <Button type="button" variant="secondary" className="min-h-[46px] flex-1" onClick={() => setShowVisit(true)}>
                  📅 {t('land.scheduleVisit')}
                </Button>
              </div>
            )}
          </Card>

          {/* Private Ownership Documents Section (Strictly Owner + Admin Access Only) */}
          <Card className="p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-bold text-stone-900">🔒 {t('land.docsSectionTitle')}</h2>
                <p className="text-xs text-stone-500">{t('land.docsPrivacyNote')}</p>
              </div>
              <Badge tone="amber">{t(`land.verify_${item.verification_status}`)}</Badge>
            </div>

            {isPrivileged ? (
              <>
                {item.is_owner && (
                  <div className="grid sm:grid-cols-3 gap-2.5 items-end bg-stone-50 border border-stone-200 rounded-xl p-3">
                    <Field label={t('land.docTypeLabel')}>
                      <select className={inputCls} value={docType} onChange={(e) => setDocType(e.target.value)}>
                        {DOC_TYPES.map((dt) => <option key={dt} value={dt}>{t(`land.doc_${dt}`)}</option>)}
                      </select>
                    </Field>
                    <Field label={t('land.docNameOpt')}>
                      <input className={inputCls} value={docLabel} onChange={(e) => setDocLabel(e.target.value)} placeholder="RTC / Survey PDF" />
                    </Field>
                    <div>
                      <input type="file" accept=".pdf,image/jpeg,image/png,image/webp" onChange={uploadDocument} className="text-xs w-full" disabled={docUploading} />
                    </div>
                  </div>
                )}

                {item.documents?.length > 0 ? (
                  <div className="divide-y divide-stone-100">
                    {item.documents.map((d) => (
                      <div key={d.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                        <div>
                          <b>{d.doc_label}</b> · {t(`land.doc_${d.doc_type}`)} · <span className="ref">{dateTime(d.created_at)}</span>
                        </div>
                        <Button size="sm" variant="secondary" onClick={() => openPrivateDoc(d.id)}>{t('land.viewPrivateDoc')}</Button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-stone-500">{t('land.noDocsUploaded')}</p>
                )}
              </>
            ) : (
              <p className="text-xs text-stone-600">
                {t('land.docsHiddenToPublic', { count: item.documents_count || 0 })}
              </p>
            )}
          </Card>
        </div>
      </div>

      <LandSmartTools defaults={item} />

      <LandEnquiryModal listing={showContact ? item : null} onClose={() => setShowContact(false)} onSent={() => setMsg(t('land.enquirySentOk'))} />
      <SiteVisitModal listing={showVisit ? item : null} onClose={() => setShowVisit(false)} onScheduled={() => setMsg(t('land.visitScheduledOk'))} />
      <ReportListingModal listing={showReport ? item : null} onClose={() => setShowReport(false)} onReported={() => {}} />
    </div>
  )
}
