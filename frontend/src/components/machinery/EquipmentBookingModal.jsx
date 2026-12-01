import { machinePhoto } from '../../lib/machinePhotos'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../lib/api'
import { useAuth } from '../../context/AuthContext'
import { date, rupees } from '../../lib/format'
import { Badge, Button, Card, ErrorBox, Field, inputCls, Modal, Success } from '../ui'

const todayIso = () => new Date().toISOString().slice(0, 10)

/**
 * Equipment detail + availability checker + cost calculator + double-booking-safe reservation modal/panel.
 */
export default function EquipmentBookingPanel({ machineId, machines = [], onSelectMachineId, onBooked, onClose, modal = false }) {
  const { t } = useTranslation()
  const { profile } = useAuth()
  const [detail, setDetail] = useState(null)
  const [loading, setLoading] = useState(false)

  const [startDate, setStartDate] = useState(todayIso())
  const [endDate, setEndDate] = useState(todayIso())
  const [durationMode, setDurationMode] = useState('daily')
  const [durationHours, setDurationHours] = useState(4)
  const [includeOperator, setIncludeOperator] = useState(false)
  const [farmVillage, setFarmVillage] = useState(profile?.village || '')
  const [farmDistrict, setFarmDistrict] = useState(profile?.district || 'Shivamogga')
  const [farmState, setFarmState] = useState(profile?.state || 'Karnataka')
  const [farmPin, setFarmPin] = useState('')
  const [notes, setNotes] = useState('')

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [confirmed, setConfirmed] = useState(null)

  useEffect(() => {
    setConfirmed(null)
    setError(null)
    if (!machineId) { setDetail(null); return }
    setLoading(true)
    api(`/machinery/equipment/${machineId}`)
      .then((d) => {
        setDetail(d)
        setIncludeOperator(Boolean(d.operator_available && d.operator_daily_rate === 0))
      })
      .catch(setError)
      .finally(() => setLoading(false))
  }, [machineId])

  const conflictReason = useMemo(() => {
    if (!detail) return null
    if (!detail.is_available) return t('machine.errNotAvailable')
    if (endDate < startDate) return t('machine.errDateOrder')
    if (detail.available_from && startDate < detail.available_from) return t('machine.errOutsideWindow')
    if (detail.available_to && endDate > detail.available_to) return t('machine.errOutsideWindow')
    for (const d of detail.unavailable_dates || []) {
      if (d >= startDate && d <= endDate) return t('machine.errBlockedDate', { date: date(d) })
    }
    for (const b of detail.booked_ranges || []) {
      if (b.start_date <= endDate && b.end_date >= startDate) {
        return t('machine.errConflictDates', { start: date(b.start_date), end: date(b.end_date) })
      }
    }
    return null
  }, [detail, startDate, endDate, t])

  const estimate = useMemo(() => {
    if (!detail) return null
    const d1 = new Date(`${startDate}T00:00:00`)
    const d2 = new Date(`${endDate}T00:00:00`)
    const days = Math.max(1, Math.round((d2 - d1) / 86400000) + 1)
    if (durationMode === 'hourly') {
      const hr = detail.hourly_rate || detail.daily_rate / 6
      const mCost = Math.round(hr * durationHours * 100) / 100
      const oCost = includeOperator && detail.operator_available ? Math.round((detail.operator_daily_rate / 6) * durationHours * 100) / 100 : 0
      return { days, mCost, oCost, total: Math.round((mCost + oCost) * 100) / 100 }
    }
    const mCost = Math.round(detail.daily_rate * days * 100) / 100
    const oCost = includeOperator && detail.operator_available ? Math.round(detail.operator_daily_rate * days * 100) / 100 : 0
    return { days, mCost, oCost, total: Math.round((mCost + oCost) * 100) / 100 }
  }, [detail, startDate, endDate, durationMode, durationHours, includeOperator])

  const submit = async (e) => {
    e.preventDefault()
    if (!detail) return
    setBusy(true)
    setError(null)
    try {
      const b = await api('/machinery/bookings', {
        method: 'POST',
        body: {
          machine_id: detail.id,
          start_date: startDate,
          end_date: endDate,
          duration_mode: durationMode,
          duration_hours: durationMode === 'hourly' ? Number(durationHours) : null,
          farm_village: farmVillage,
          farm_district: farmDistrict || 'Shivamogga',
          farm_state: farmState || 'Karnataka',
          farm_pin_code: farmPin,
          farm_lat: profile?.farmer?.lat ?? null,
          farm_lng: profile?.farmer?.lng ?? null,
          include_operator: includeOperator,
          notes,
        },
      })
      setConfirmed(b)
      onBooked?.(b)
    } catch (err) {
      setError(err)
    } finally {
      setBusy(false)
    }
  }

  const content = (
    <div className="space-y-4">
      {!modal && machines.length > 0 && (
        <Card className="p-4">
          <Field label={t('machine.selectEquipment')}>
            <select className={inputCls} value={machineId || ''} onChange={(e) => onSelectMachineId?.(e.target.value)}>
              <option value="">{t('machine.chooseOne')}</option>
              {machines.map((m) => (
                <option key={m.id} value={m.id}>{m.name} — {m.district} ({rupees(m.daily_rate)}/{t('machine.day')})</option>
              ))}
            </select>
          </Field>
        </Card>
      )}

      {loading && <p className="text-sm text-stone-500 py-4">{t('common.loading')}</p>}
      <ErrorBox error={error} />

      {confirmed && (
        <Success>
          <div className="font-bold">{t('machine.bookingConfirmedTitle', { no: confirmed.booking_no })}</div>
          <div className="text-xs mt-1">
            {date(confirmed.start_date)} → {date(confirmed.end_date)} · {rupees(confirmed.total_cost)} · {t(`machine.bookingStatus_${confirmed.status}`)}
          </div>
        </Success>
      )}

      {detail && (
        <div className="grid gap-4 lg:grid-cols-2">
          {/* Equipment Info, Owner, Operator & Maintenance */}
          <Card className="p-4 space-y-3">
            <img
              src={machinePhoto(detail).src} title={machinePhoto(detail).credit}
              onError={(e) => { e.currentTarget.src = `/images/machinery/${detail.category}.svg` }}
              alt={detail.name}
              className="w-full h-44 object-cover rounded-xl bg-stone-100"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <Badge tone={detail.is_available ? 'green' : 'stone'}>
                  {detail.is_available ? t('machine.statusAvailable') : t('machine.statusUnavailable')}
                </Badge>
                <h3 className="text-lg font-bold text-stone-900 mt-1">{detail.name}</h3>
                <p className="text-xs text-stone-500">{[detail.brand_model, detail.spec_summary].filter(Boolean).join(' · ')}</p>
              </div>
              <div className="text-end">
                <div className="text-xl font-extrabold text-green-900 tabular-nums">{rupees(detail.daily_rate)}<span className="text-xs font-normal text-stone-500">/{t('machine.day')}</span></div>
                {detail.hourly_rate && <div className="text-xs text-stone-500 tabular-nums">{rupees(detail.hourly_rate)}/{t('machine.hour')}</div>}
              </div>
            </div>

            {detail.description && <p className="text-sm text-stone-600">{detail.description}</p>}

            <dl className="grid grid-cols-2 gap-2 text-xs bg-stone-50 p-3 rounded-xl">
              <div><dt className="text-stone-500">{t('machine.ownerLabel')}</dt><dd className="font-semibold text-stone-900">{detail.owner_name}</dd></div>
              <div><dt className="text-stone-500">{t('listing.location')}</dt><dd className="font-semibold text-stone-900">{[detail.village, detail.district, detail.pin_code].filter(Boolean).join(', ')}</dd></div>
              <div><dt className="text-stone-500">{t('machine.operatorLabel')}</dt><dd className="font-semibold text-stone-900">{detail.operator_available ? `${detail.operator_name || t('common.yes')} (${rupees(detail.operator_daily_rate)}/${t('machine.day')})` : t('common.no')}</dd></div>
              <div><dt className="text-stone-500">{t('common.rating')}</dt><dd className="font-semibold text-stone-900 tabular-nums">{detail.rating_count > 0 ? `${detail.rating_avg} ★ (${detail.rating_count})` : '—'}</dd></div>
            </dl>

            {detail.booked_ranges?.length > 0 && (
              <div>
                <h4 className="text-xs font-bold text-stone-700 mb-1">{t('machine.confirmedBusyDates')}</h4>
                <div className="flex flex-wrap gap-1.5">
                  {detail.booked_ranges.map((b) => (
                    <Badge key={b.id} tone="amber">{date(b.start_date)} → {date(b.end_date)}</Badge>
                  ))}
                </div>
              </div>
            )}

            <div>
              <h4 className="text-xs font-bold text-stone-700 mb-1.5">{t('machine.maintenanceHistory')}</h4>
              {(!detail.maintenance || detail.maintenance.length === 0) ? (
                <p className="text-xs text-stone-400">{t('common.none')}</p>
              ) : (
                <div className="space-y-1.5 max-h-36 overflow-y-auto">
                  {detail.maintenance.map((mt) => (
                    <div key={mt.id} className="text-xs border border-stone-200 rounded-lg px-2.5 py-2">
                      <div className="flex justify-between font-semibold">
                        <span>{mt.service_type}</span>
                        <span className="ref text-stone-500">{date(mt.service_date)}</span>
                      </div>
                      {mt.description && <p className="text-stone-600 mt-0.5">{mt.description}</p>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </Card>

          {/* Interactive Booking Form */}
          <Card className="p-4">
            <h3 className="font-bold text-stone-900 mb-3">{t('machine.bookingFormTitle')}</h3>
            <form onSubmit={submit} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <Field label={t('machine.startDate')}>
                  <input type="date" className={inputCls} min={todayIso()} value={startDate} onChange={(e) => { setStartDate(e.target.value); if (endDate < e.target.value) setEndDate(e.target.value) }} required />
                </Field>
                <Field label={t('machine.endDate')}>
                  <input type="date" className={inputCls} min={startDate} value={endDate} onChange={(e) => setEndDate(e.target.value)} required />
                </Field>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <Field label={t('machine.durationMode')}>
                  <select className={inputCls} value={durationMode} onChange={(e) => setDurationMode(e.target.value)}>
                    <option value="daily">{t('machine.byDay')}</option>
                    <option value="hourly">{t('machine.byHour')}</option>
                  </select>
                </Field>
                {durationMode === 'hourly' && (
                  <Field label={t('machine.hoursNeeded')}>
                    <input type="number" min="1" max="24" className={inputCls} value={durationHours} onChange={(e) => setDurationHours(Math.max(1, Number(e.target.value)))} required />
                  </Field>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <Field label={t('profile.village')}>
                  <input className={inputCls} value={farmVillage} onChange={(e) => setFarmVillage(e.target.value)} />
                </Field>
                <Field label={t('profile.district')}>
                  <input className={inputCls} value={farmDistrict} onChange={(e) => setFarmDistrict(e.target.value)} required />
                </Field>
                <Field label={t('profile.state')}>
                  <input className={inputCls} value={farmState} onChange={(e) => setFarmState(e.target.value)} />
                </Field>
                <Field label={t('machine.pinCode')}>
                  <input className={inputCls} maxLength={10} value={farmPin} onChange={(e) => setFarmPin(e.target.value)} />
                </Field>
              </div>

              {detail.operator_available && (
                <label className="flex items-center gap-2 text-sm text-stone-800 cursor-pointer bg-stone-50 p-2.5 rounded-xl border border-stone-200">
                  <input type="checkbox" className="w-4 h-4 accent-green-800" checked={includeOperator} onChange={(e) => setIncludeOperator(e.target.checked)} />
                  <span>{t('machine.includeOperatorOpt', { rate: rupees(detail.operator_daily_rate) })}</span>
                </label>
              )}

              <Field label={t('machine.notes')}>
                <input className={inputCls} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t('common.optional')} />
              </Field>

              {conflictReason ? (
                <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs font-semibold text-red-800">
                  {conflictReason}
                </div>
              ) : (
                <div className="rounded-xl bg-green-50 border border-green-200 px-3 py-2 text-xs font-semibold text-green-900">
                  {t('machine.datesAvailableBadge')}
                </div>
              )}

              {estimate && (
                <div className="rounded-xl border border-stone-200 p-3 text-sm space-y-1 bg-white">
                  <div className="flex justify-between text-stone-600">
                    <span>{t('machine.machineCost')} ({durationMode === 'hourly' ? `${durationHours}h` : `${estimate.days}d`})</span>
                    <span className="tabular-nums">{rupees(estimate.mCost)}</span>
                  </div>
                  {includeOperator && (
                    <div className="flex justify-between text-stone-600">
                      <span>{t('machine.operatorCost')}</span>
                      <span className="tabular-nums">{rupees(estimate.oCost)}</span>
                    </div>
                  )}
                  <div className="flex justify-between font-extrabold text-green-900 border-t border-stone-100 pt-1.5">
                    <span>{t('machine.totalEstimatedCost')}</span>
                    <span className="tabular-nums">{rupees(estimate.total)}</span>
                  </div>
                </div>
              )}

              <Button type="submit" size="lg" className="w-full" loading={busy} disabled={Boolean(conflictReason)}>
                {t('machine.submitBooking')}
              </Button>
            </form>
          </Card>
        </div>
      )}
    </div>
  )

  if (modal) {
    return (
      <Modal open={Boolean(machineId)} onClose={onClose} title={detail?.name || t('machine.tab_book')} wide>
        {content}
      </Modal>
    )
  }
  return content
}
