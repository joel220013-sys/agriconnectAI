import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../lib/api'
import { useAuth } from '../../context/AuthContext'
import { rupees } from '../../lib/format'
import { Button, ErrorBox, Field, inputCls, Modal, Success } from '../ui'

/**
 * Simple farmer-friendly modals for contacting landowners, sending Buy/Rent/Lease
 * enquiries, scheduling site visits, and reporting suspicious listings.
 */
export function LandEnquiryModal({ listing, onClose, onSent }) {
  const { t } = useTranslation()
  const { profile } = useAuth()
  const [name, setName] = useState(profile?.full_name || '')
  const [phone, setPhone] = useState('')
  const [offer, setOffer] = useState('')
  const [duration, setDuration] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  if (!listing) return null

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api(`/land/listings/${listing.id}/enquiries`, {
        method: 'POST',
        body: {
          enquiry_type: listing.listing_type === 'sale' ? 'buy' : listing.listing_type,
          requester_name: name.trim(),
          requester_phone: phone.trim(),
          offered_amount: offer ? Number(offer) : null,
          preferred_duration: duration.trim(),
          message: message.trim(),
        },
      })
      onSent?.()
      onClose?.()
    } catch (err) {
      setError(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open={!!listing} onClose={onClose} title={t('land.contactOwnerTitle')}>
      <form onSubmit={submit} className="space-y-4">
        <div className="rounded-xl bg-green-50 border border-green-200 p-3 text-sm space-y-1">
          <div className="font-bold text-stone-900">{listing.title}</div>
          <div className="text-xs text-stone-600">{[listing.village, listing.district, listing.state].filter(Boolean).join(', ')}</div>
          <div className="text-xs text-stone-700">
            <b>{t('land.ownerLabel')}:</b> {listing.owner_name}
            {listing.contact_phone && <> · <b>{t('land.phoneLabel')}:</b> <span className="ref">{listing.contact_phone}</span></>}
          </div>
          {listing.listing_type === 'sale' && listing.price_total && (
            <div className="text-xs font-semibold text-green-900">{t('land.askingPrice')}: {rupees(listing.price_total)}</div>
          )}
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          <Field label={t('land.yourName')}>
            <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} required />
          </Field>
          <Field label={t('land.yourPhone')}>
            <input className={inputCls} type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="98XXXXXXXX" required />
          </Field>
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          <Field label={t('land.offerAmountOpt')}>
            <input className={inputCls} type="number" min="1" value={offer} onChange={(e) => setOffer(e.target.value)} placeholder="₹" />
          </Field>
          {listing.listing_type !== 'sale' && (
            <Field label={t('land.preferredDurationOpt')}>
              <input className={inputCls} value={duration} onChange={(e) => setDuration(e.target.value)} placeholder={t('land.durationPlaceholder')} />
            </Field>
          )}
        </div>

        <Field label={t('land.messageToOwner')}>
          <textarea rows={3} className={inputCls} value={message} onChange={(e) => setMessage(e.target.value)} placeholder={t('land.enquiryPlaceholder')} required />
        </Field>

        <ErrorBox error={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" loading={busy} className="min-h-[44px]">{t('land.sendEnquiry')}</Button>
        </div>
      </form>
    </Modal>
  )
}

export function SiteVisitModal({ listing, onClose, onScheduled }) {
  const { t } = useTranslation()
  const [date, setDate] = useState('')
  const [slot, setSlot] = useState('morning')
  const [phone, setPhone] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  if (!listing) return null

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api(`/land/listings/${listing.id}/visits`, {
        method: 'POST',
        body: {
          preferred_date: date,
          preferred_slot: slot,
          visitor_phone: phone.trim(),
          visitor_note: note.trim(),
        },
      })
      onScheduled?.()
      onClose?.()
    } catch (err) {
      setError(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open={!!listing} onClose={onClose} title={t('land.scheduleVisitTitle')}>
      <form onSubmit={submit} className="space-y-4">
        <div className="rounded-xl bg-stone-50 border border-stone-200 p-3 text-sm">
          <div className="font-bold text-stone-900">{listing.title}</div>
          <div className="text-xs text-stone-500">{[listing.village, listing.district, listing.state].filter(Boolean).join(', ')}</div>
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          <Field label={t('land.visitDate')}>
            <input className={inputCls} type="date" min={new Date().toISOString().slice(0, 10)} value={date} onChange={(e) => setDate(e.target.value)} required />
          </Field>
          <Field label={t('land.visitSlot')}>
            <select className={inputCls} value={slot} onChange={(e) => setSlot(e.target.value)}>
              <option value="morning">{t('land.slotMorning')}</option>
              <option value="afternoon">{t('land.slotAfternoon')}</option>
              <option value="evening">{t('land.slotEvening')}</option>
            </select>
          </Field>
        </div>

        <Field label={t('land.yourPhone')}>
          <input className={inputCls} type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} required />
        </Field>
        <Field label={t('land.visitNoteOpt')}>
          <input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>

        <ErrorBox error={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" loading={busy} className="min-h-[44px]">{t('land.confirmVisitBtn')}</Button>
        </div>
      </form>
    </Modal>
  )
}

export function ReportListingModal({ listing, onClose, onReported }) {
  const { t } = useTranslation()
  const [reason, setReason] = useState('')
  const [details, setDetails] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState(null)

  if (!listing) return null

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api(`/land/listings/${listing.id}/report`, {
        method: 'POST',
        body: { reason: reason.trim(), details: details.trim() },
      })
      setDone(true)
      onReported?.()
    } catch (err) {
      setError(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open={!!listing} onClose={onClose} title={t('land.reportTitle')}>
      {done ? (
        <div className="space-y-3">
          <Success>{t('land.reportSubmitted')}</Success>
          <div className="flex justify-end"><Button onClick={onClose}>{t('common.close')}</Button></div>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <Field label={t('land.reportReason')}>
            <input className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('land.reportReasonPlaceholder')} required />
          </Field>
          <Field label={t('land.reportDetails')}>
            <textarea rows={3} className={inputCls} value={details} onChange={(e) => setDetails(e.target.value)} />
          </Field>
          <ErrorBox error={error} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" variant="danger" loading={busy}>{t('land.submitReport')}</Button>
          </div>
        </form>
      )}
    </Modal>
  )
}
