import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../lib/api'
import { useAuth } from '../../context/AuthContext'
import { date, rupees } from '../../lib/format'
import { Badge, Button, Card, Empty, ErrorBox, Field, inputCls, Modal, Success } from '../ui'

const SPECIALTIES = ['tractor', 'harvester', 'drone', 'sprayer', 'other']
const todayIso = () => new Date().toISOString().slice(0, 10)

/**
 * Module E — Find & book skilled agricultural machinery operators (Tractor, Harvester, Drone, Spraying, Other).
 */
export default function OperatorDirectory({ userLoc, onBooked }) {
  const { t } = useTranslation()
  const { profile } = useAuth()
  const [rows, setRows] = useState([])
  const [specialty, setSpecialty] = useState('')
  const [q, setQ] = useState('')
  const [district, setDistrict] = useState('')
  const [pin, setPin] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [msg, setMsg] = useState(null)

  const [selected, setSelected] = useState(null)
  const [startDate, setStartDate] = useState(todayIso())
  const [endDate, setEndDate] = useState(todayIso())
  const [durationMode, setDurationMode] = useState('daily')
  const [durationHours, setDurationHours] = useState(4)
  const [farmDistrict, setFarmDistrict] = useState(profile?.district || 'Shivamogga')
  const [farmVillage, setFarmVillage] = useState(profile?.village || '')
  const [farmPin, setFarmPin] = useState('')
  const [busy, setBusy] = useState(false)

  const [showAdd, setShowAdd] = useState(false)
  const [opForm, setOpForm] = useState({
    full_name: profile?.full_name || '', specialty: 'tractor', experience_years: 3,
    certifications: '', daily_rate: 700, hourly_rate: 120,
    village: profile?.village || '', district: profile?.district || 'Shivamogga',
    state: profile?.state || 'Karnataka', pin_code: '', phone: '',
  })

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams()
      if (specialty) qs.set('specialty', specialty)
      if (q.trim()) qs.set('q', q.trim())
      if (district.trim()) qs.set('district', district.trim())
      if (pin.trim()) qs.set('pin_code', pin.trim())
      if (userLoc) { qs.set('lat', userLoc.lat); qs.set('lng', userLoc.lng) }
      setRows(await api(`/machinery/operators?${qs.toString()}`))
    } catch (err) {
      setError(err)
    } finally {
      setLoading(false)
    }
  }, [specialty, q, district, pin, userLoc])

  useEffect(() => { load() }, [load])

  const submitBook = async (e) => {
    e.preventDefault()
    if (!selected) return
    setBusy(true)
    setError(null)
    try {
      const b = await api('/machinery/bookings', {
        method: 'POST',
        body: {
          operator_id: selected.id,
          start_date: startDate,
          end_date: endDate,
          duration_mode: durationMode,
          duration_hours: durationMode === 'hourly' ? Number(durationHours) : null,
          farm_village: farmVillage,
          farm_district: farmDistrict || 'Shivamogga',
          farm_state: profile?.state || 'Karnataka',
          farm_pin_code: farmPin,
          include_operator: true,
        },
      })
      setMsg(t('machine.bookingConfirmedTitle', { no: b.booking_no }))
      setSelected(null)
      onBooked?.(b)
    } catch (err) {
      setError(err)
    } finally {
      setBusy(false)
    }
  }

  const submitOperator = async (e) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api('/machinery/operators', {
        method: 'POST',
        body: {
          ...opForm,
          experience_years: Number(opForm.experience_years),
          daily_rate: Number(opForm.daily_rate),
          hourly_rate: opForm.hourly_rate ? Number(opForm.hourly_rate) : null,
          lat: userLoc?.lat ?? profile?.farmer?.lat ?? null,
          lng: userLoc?.lng ?? profile?.farmer?.lng ?? null,
        },
      })
      setShowAdd(false)
      setMsg(t('machine.operatorRegistered'))
      load()
    } catch (err) {
      setError(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-stone-600">{t('machine.operatorsSub')}</p>
        <Button size="sm" variant="secondary" onClick={() => setShowAdd((v) => !v)}>
          {showAdd ? t('common.cancel') : t('machine.registerOperatorBtn')}
        </Button>
      </div>

      {msg && <Success>{msg}</Success>}
      <ErrorBox error={error} />

      {showAdd && (
        <Card className="p-4">
          <h3 className="font-bold mb-3">{t('machine.registerOperatorTitle')}</h3>
          <form onSubmit={submitOperator} className="grid sm:grid-cols-3 gap-3">
            <Field label={t('auth.name')}><input className={inputCls} value={opForm.full_name} onChange={(e) => setOpForm({ ...opForm, full_name: e.target.value })} required /></Field>
            <Field label={t('machine.specialty')}>
              <select className={inputCls} value={opForm.specialty} onChange={(e) => setOpForm({ ...opForm, specialty: e.target.value })}>
                {SPECIALTIES.map((s) => <option key={s} value={s}>{t(`machine.op_${s}`)}</option>)}
              </select>
            </Field>
            <Field label={t('machine.expYears')}><input type="number" min="0" className={inputCls} value={opForm.experience_years} onChange={(e) => setOpForm({ ...opForm, experience_years: e.target.value })} /></Field>
            <Field label={t('machine.dailyRate')}><input type="number" min="100" className={inputCls} value={opForm.daily_rate} onChange={(e) => setOpForm({ ...opForm, daily_rate: e.target.value })} required /></Field>
            <Field label={t('machine.certifications')}><input className={inputCls} value={opForm.certifications} onChange={(e) => setOpForm({ ...opForm, certifications: e.target.value })} /></Field>
            <Field label={t('profile.district')}><input className={inputCls} value={opForm.district} onChange={(e) => setOpForm({ ...opForm, district: e.target.value })} required /></Field>
            <Field label={t('profile.village')}><input className={inputCls} value={opForm.village} onChange={(e) => setOpForm({ ...opForm, village: e.target.value })} /></Field>
            <Field label={t('machine.pinCode')}><input className={inputCls} value={opForm.pin_code} onChange={(e) => setOpForm({ ...opForm, pin_code: e.target.value })} /></Field>
            <Field label={t('auth.phone')}><input className={inputCls} value={opForm.phone} onChange={(e) => setOpForm({ ...opForm, phone: e.target.value })} /></Field>
            <div className="sm:col-span-3"><Button type="submit" loading={busy}>{t('common.save')}</Button></div>
          </form>
        </Card>
      )}

      <Card className="p-4 grid sm:grid-cols-4 gap-3">
        <Field label={t('machine.specialty')}>
          <select className={inputCls} value={specialty} onChange={(e) => setSpecialty(e.target.value)}>
            <option value="">{t('common.all')}</option>
            {SPECIALTIES.map((s) => <option key={s} value={s}>{t(`machine.op_${s}`)}</option>)}
          </select>
        </Field>
        <Field label={t('common.search')}><input className={inputCls} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('machine.searchOpPlaceholder')} /></Field>
        <Field label={t('profile.district')}><input className={inputCls} value={district} onChange={(e) => setDistrict(e.target.value)} /></Field>
        <Field label={t('machine.pinCode')}><input className={inputCls} value={pin} onChange={(e) => setPin(e.target.value)} /></Field>
      </Card>

      {loading ? (
        <p className="text-sm text-stone-500">{t('common.loading')}</p>
      ) : rows.length === 0 ? (
        <Card><Empty>{t('common.none')}</Empty></Card>
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {rows.map((op) => (
            <Card key={op.id} className="p-4 flex flex-col gap-2">
              <div className="flex justify-between items-start gap-2">
                <div>
                  <Badge tone="green">{t(`machine.op_${op.specialty}`)}</Badge>
                  <h3 className="font-bold text-stone-900 text-lg mt-1">{op.full_name}</h3>
                </div>
                <Badge tone={op.is_available ? 'green' : 'stone'}>
                  {op.is_available ? t('machine.statusAvailable') : t('machine.statusUnavailable')}
                </Badge>
              </div>
              <p className="text-xs text-stone-600">{op.certifications || t('machine.experiencedOp')}</p>
              <div className="text-xs text-stone-500 space-y-0.5 flex-1">
                <div>{t('machine.expBadge', { years: op.experience_years })}</div>
                <div>{[op.village, op.district, op.pin_code].filter(Boolean).join(', ')}{op.distance_km != null ? ` · ${op.distance_km} km` : ''}</div>
              </div>
              <div className="flex items-center justify-between pt-2 border-t border-stone-100">
                <div>
                  <div className="text-lg font-extrabold text-green-900 tabular-nums">{rupees(op.daily_rate)}<span className="text-xs font-normal text-stone-500">/{t('machine.day')}</span></div>
                  {op.hourly_rate && <div className="text-xs text-stone-500 tabular-nums">{rupees(op.hourly_rate)}/{t('machine.hour')}</div>}
                </div>
                <Button size="sm" disabled={!op.is_available} onClick={() => setSelected(op)}>{t('machine.bookOperatorBtn')}</Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal open={Boolean(selected)} onClose={() => setSelected(null)} title={selected ? `${t('machine.bookOperatorBtn')}: ${selected.full_name}` : ''}>
        {selected && (
          <form onSubmit={submitBook} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('machine.startDate')}><input type="date" className={inputCls} min={todayIso()} value={startDate} onChange={(e) => { setStartDate(e.target.value); if (endDate < e.target.value) setEndDate(e.target.value) }} required /></Field>
              <Field label={t('machine.endDate')}><input type="date" className={inputCls} min={startDate} value={endDate} onChange={(e) => setEndDate(e.target.value)} required /></Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('machine.durationMode')}>
                <select className={inputCls} value={durationMode} onChange={(e) => setDurationMode(e.target.value)}>
                  <option value="daily">{t('machine.byDay')}</option>
                  <option value="hourly">{t('machine.byHour')}</option>
                </select>
              </Field>
              {durationMode === 'hourly' && (
                <Field label={t('machine.hoursNeeded')}><input type="number" min="1" max="24" className={inputCls} value={durationHours} onChange={(e) => setDurationHours(e.target.value)} /></Field>
              )}
            </div>
            <div className="grid grid-cols-3 gap-2">
              <Field label={t('profile.village')}><input className={inputCls} value={farmVillage} onChange={(e) => setFarmVillage(e.target.value)} /></Field>
              <Field label={t('profile.district')}><input className={inputCls} value={farmDistrict} onChange={(e) => setFarmDistrict(e.target.value)} required /></Field>
              <Field label={t('machine.pinCode')}><input className={inputCls} value={farmPin} onChange={(e) => setFarmPin(e.target.value)} /></Field>
            </div>
            <ErrorBox error={error} />
            <Button type="submit" className="w-full" loading={busy}>{t('machine.submitBooking')}</Button>
          </form>
        )}
      </Modal>
    </div>
  )
}
