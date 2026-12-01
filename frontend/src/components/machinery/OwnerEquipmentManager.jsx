import { machinePhoto } from '../../lib/machinePhotos'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../lib/api'
import { publicUrl, supabase, unwrap } from '../../lib/supabase'
import { useAuth } from '../../context/AuthContext'
import { date, rupees } from '../../lib/format'
import { Badge, Button, Card, Empty, ErrorBox, Field, inputCls, Stat, Success } from '../ui'

const CATS = [
  'tractor', 'harvester', 'rotavator', 'power_tiller', 'seed_drill',
  'irrigation_pump', 'sprayer', 'drone', 'thresher', 'other',
]
const todayIso = () => new Date().toISOString().slice(0, 10)

/**
 * Equipment Owner Workspace inside the Farmer Portal:
 * handles My Equipment (+ registration & photo uploads & booking requests),
 * Rental Earnings, and Maintenance Records.
 */
export default function OwnerEquipmentManager({ activeSection }) {
  const { t } = useTranslation()
  const { profile } = useAuth()

  const [machines, setMachines] = useState([])
  const [requests, setRequests] = useState([])
  const [earnings, setEarnings] = useState(null)
  const [maintLogs, setMaintLogs] = useState([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [msg, setMsg] = useState(null)

  const [showRegister, setShowRegister] = useState(false)
  const [files, setFiles] = useState([])
  const [form, setForm] = useState({
    name: '', category: 'tractor', brand_model: '', spec_summary: '', description: '',
    daily_rate: '', hourly_rate: '', operator_available: false, operator_name: '',
    operator_daily_rate: 0, village: profile?.village || '', district: profile?.district || 'Shivamogga',
    state: profile?.state || 'Karnataka', pin_code: '', lat: profile?.farmer?.lat ?? null,
    lng: profile?.farmer?.lng ?? null, available_from: todayIso(), available_to: '',
  })

  const [svcForm, setSvcForm] = useState({
    machine_id: '', service_date: todayIso(), service_type: '', description: '',
    cost: 0, hours_meter: '', next_service_date: '',
  })

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [m, reqs, earn, mt] = await Promise.all([
        api('/machinery/equipment?owner_only=true'),
        api('/machinery/bookings?mode=owner'),
        api('/machinery/earnings'),
        api('/machinery/maintenance'),
      ])
      setMachines(m || [])
      setRequests(reqs || [])
      setEarnings(earn)
      setMaintLogs(mt || [])
      if (m?.[0] && !svcForm.machine_id) setSvcForm((s) => ({ ...s, machine_id: m[0].id }))
    } catch (err) {
      setError(err)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const captureGps = () => navigator.geolocation?.getCurrentPosition(
    (p) => setForm((f) => ({ ...f, lat: +p.coords.latitude.toFixed(5), lng: +p.coords.longitude.toFixed(5) })),
    (err) => setError(err.message),
  )

  const registerEquipment = async (e) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    setMsg(null)
    try {
      const photos = []
      for (const fl of files.slice(0, 4)) {
        const path = `${profile.id}/${Date.now()}-${fl.name.replace(/[^\w.-]/g, '_')}`
        unwrap(await supabase.storage.from('machinery-images').upload(path, fl, { contentType: fl.type }))
        photos.push(publicUrl('machinery-images', path))
      }
      await api('/machinery/equipment', {
        method: 'POST',
        body: {
          ...form,
          photos,
          daily_rate: Number(form.daily_rate),
          hourly_rate: form.hourly_rate ? Number(form.hourly_rate) : null,
          operator_daily_rate: Number(form.operator_daily_rate || 0),
          available_to: form.available_to || null,
        },
      })
      setMsg(t('machine.equipmentAdded'))
      setShowRegister(false)
      setFiles([])
      load()
    } catch (err) {
      setError(err)
    } finally {
      setBusy(false)
    }
  }

  const toggleAvailability = async (m) => {
    setError(null)
    try {
      await api(`/machinery/equipment/${m.id}`, { method: 'PATCH', body: { is_available: !m.is_available } })
      load()
    } catch (err) {
      setError(err)
    }
  }

  const updateRate = async (m, nextRate) => {
    const val = Number(nextRate)
    if (!val || val <= 0) return
    try {
      await api(`/machinery/equipment/${m.id}`, { method: 'PATCH', body: { daily_rate: val } })
      setMsg(t('common.saved'))
      load()
    } catch (err) {
      setError(err)
    }
  }

  const actBooking = async (b, nextStatus) => {
    setError(null)
    try {
      await api(`/machinery/bookings/${b.id}/status`, { method: 'POST', body: { status: nextStatus } })
      setMsg(t('common.saved'))
      load()
    } catch (err) {
      setError(err)
    }
  }

  const submitMaintenance = async (e) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api('/machinery/maintenance', {
        method: 'POST',
        body: {
          ...svcForm,
          cost: Number(svcForm.cost || 0),
          hours_meter: svcForm.hours_meter ? Number(svcForm.hours_meter) : null,
          next_service_date: svcForm.next_service_date || null,
        },
      })
      setMsg(t('machine.serviceSaved'))
      setSvcForm((s) => ({ ...s, service_type: '', description: '', cost: 0, hours_meter: '', next_service_date: '' }))
      load()
    } catch (err) {
      setError(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-5">
      {msg && <Success>{msg}</Success>}
      <ErrorBox error={error} />

      {activeSection === 'my-equipment' && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-bold text-stone-900">{t('machine.ownerMyMachines')} ({machines.length})</h2>
            <Button onClick={() => setShowRegister((v) => !v)}>
              {showRegister ? t('common.cancel') : t('machine.addEquipmentBtn')}
            </Button>
          </div>

          {showRegister && (
            <Card className="p-5">
              <h3 className="font-bold text-stone-900 mb-3">{t('machine.addEquipmentBtn')}</h3>
              <form onSubmit={registerEquipment} className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <Field label={t('machine.equipmentName')}><input className={inputCls} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></Field>
                <Field label={t('indiaPrices.category')}>
                  <select className={inputCls} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                    {CATS.map((c) => <option key={c} value={c}>{t(`machine.cat_${c}`)}</option>)}
                  </select>
                </Field>
                <Field label={t('machine.brandModel')}><input className={inputCls} value={form.brand_model} onChange={(e) => setForm({ ...form, brand_model: e.target.value })} /></Field>
                <Field label={t('machine.specs')}><input className={inputCls} value={form.spec_summary} onChange={(e) => setForm({ ...form, spec_summary: e.target.value })} placeholder="e.g. 45 HP · 4WD" /></Field>
                <Field label={t('machine.dailyRate')}><input type="number" min="1" className={inputCls} value={form.daily_rate} onChange={(e) => setForm({ ...form, daily_rate: e.target.value })} required /></Field>
                <Field label={t('machine.hourlyRate')}><input type="number" min="1" className={inputCls} value={form.hourly_rate} onChange={(e) => setForm({ ...form, hourly_rate: e.target.value })} /></Field>
                <Field label={t('profile.village')}><input className={inputCls} value={form.village} onChange={(e) => setForm({ ...form, village: e.target.value })} /></Field>
                <Field label={t('profile.district')}><input className={inputCls} value={form.district} onChange={(e) => setForm({ ...form, district: e.target.value })} required /></Field>
                <Field label={t('machine.pinCode')}><input className={inputCls} value={form.pin_code} onChange={(e) => setForm({ ...form, pin_code: e.target.value })} /></Field>
                <Field label={t('machine.availFrom')}><input type="date" className={inputCls} value={form.available_from} onChange={(e) => setForm({ ...form, available_from: e.target.value })} /></Field>
                <Field label={t('machine.availTo')}><input type="date" className={inputCls} value={form.available_to} onChange={(e) => setForm({ ...form, available_to: e.target.value })} /></Field>
                <Field label={t('listing.photos')}>
                  <input type="file" accept="image/*" multiple className={inputCls} onChange={(e) => setFiles([...e.target.files])} />
                </Field>
                <div className="sm:col-span-2 lg:col-span-3 flex flex-wrap items-center gap-4">
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" className="w-4 h-4 accent-green-800" checked={form.operator_available} onChange={(e) => setForm({ ...form, operator_available: e.target.checked })} />
                    <span>{t('machine.operatorIncludedOpt')}</span>
                  </label>
                  {form.operator_available && (
                    <>
                      <input className={`${inputCls} !w-48`} placeholder={t('machine.operatorName')} value={form.operator_name} onChange={(e) => setForm({ ...form, operator_name: e.target.value })} />
                      <input type="number" min="0" className={`${inputCls} !w-36`} placeholder={t('machine.opDailyRate')} value={form.operator_daily_rate} onChange={(e) => setForm({ ...form, operator_daily_rate: e.target.value })} />
                    </>
                  )}
                  <Button type="button" variant="secondary" size="sm" onClick={captureGps}>{t('profile.useGps')}</Button>
                </div>
                <div className="sm:col-span-2 lg:col-span-3">
                  <Field label={t('listing.description')}><textarea rows={2} className={inputCls} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
                </div>
                <div className="sm:col-span-2 lg:col-span-3">
                  <Button type="submit" loading={busy}>{t('machine.publishEquipment')}</Button>
                </div>
              </form>
            </Card>
          )}

          {loading ? <p className="text-sm text-stone-500">{t('common.loading')}</p> : machines.length === 0 ? (
            <Card><Empty>{t('common.none')}</Empty></Card>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {machines.map((m) => (
                <Card key={m.id} className="p-4 space-y-2">
                  <img src={machinePhoto(m).src} title={machinePhoto(m).credit}
                    onError={(e) => { e.currentTarget.src = `/images/machinery/${m.category}.svg` }} alt={m.name} className="w-full h-36 object-cover rounded-xl bg-stone-100" />
                  <div className="flex justify-between items-start gap-2">
                    <div className="min-w-0">
                      <Badge tone="stone">{t(`machine.cat_${m.category}`)}</Badge>
                      <h3 className="font-bold text-stone-900 truncate mt-1">{m.name}</h3>
                      <div className="text-xs text-stone-500">{[m.village, m.district].filter(Boolean).join(', ')}</div>
                    </div>
                    <Badge tone={m.is_available ? 'green' : 'amber'}>{m.is_available ? t('machine.statusAvailable') : t('machine.statusUnavailable')}</Badge>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-stone-100">
                    <span className="font-bold text-green-900 tabular-nums">{rupees(m.daily_rate)}/{t('machine.day')}</span>
                    <div className="flex gap-1.5">
                      <Button size="sm" variant="secondary" onClick={() => {
                        const val = window.prompt(t('machine.newDailyRate'), String(m.daily_rate))
                        if (val) updateRate(m, val)
                      }}>{t('common.edit')}</Button>
                      <Button size="sm" variant="ghost" onClick={() => toggleAvailability(m)}>
                        {m.is_available ? t('machine.pauseBtn') : t('machine.enableBtn')}
                      </Button>
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          )}

          {/* Manage Booking Requests */}
          <Card className="p-5 space-y-3">
            <h2 className="font-bold text-stone-900">{t('machine.incomingRequests')} ({requests.length})</h2>
            {requests.length === 0 ? <Empty>{t('common.none')}</Empty> : (
              <div className="divide-y divide-stone-100">
                {requests.map((b) => (
                  <div key={b.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <b className="ref text-xs">{b.booking_no}</b>
                        <Badge tone={b.status === 'confirmed' ? 'green' : b.status === 'requested' ? 'amber' : b.status === 'completed' ? 'sky' : 'stone'}>
                          {t(`machine.bookingStatus_${b.status}`)}
                        </Badge>
                      </div>
                      <div className="font-semibold text-stone-900 mt-0.5">
                        {b.machine_name || b.operator_name} · <span className="text-green-900">{rupees(b.total_cost)}</span>
                      </div>
                      <div className="text-xs text-stone-500">
                        {b.renter_name} · {date(b.start_date)} → {date(b.end_date)} · {[b.farm_village, b.farm_district].filter(Boolean).join(', ')}
                      </div>
                    </div>
                    <div className="flex gap-2">
                      {b.status === 'requested' && (
                        <>
                          <Button size="sm" onClick={() => actBooking(b, 'confirmed')}>{t('listing.accept')}</Button>
                          <Button size="sm" variant="ghost" onClick={() => actBooking(b, 'rejected')}>{t('listing.reject')}</Button>
                        </>
                      )}
                      {b.status === 'confirmed' && (
                        <Button size="sm" variant="secondary" onClick={() => actBooking(b, 'completed')}>{t('machine.markCompleted')}</Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </>
      )}

      {activeSection === 'earnings' && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <Stat label={t('machine.completedEarnings')} value={rupees(earnings?.completed_earnings || 0)} tone="green" />
            <Stat label={t('machine.confirmedUpcoming')} value={rupees(earnings?.confirmed_upcoming || 0)} tone="sky" />
            <Stat label={t('machine.pendingRequestsVal')} value={rupees(earnings?.pending_value || 0)} tone="amber" />
            <Stat label={t('machine.maintenanceCost')} value={rupees(earnings?.maintenance_spent || 0)} tone="stone" />
            <Stat label={t('machine.netEarnings')} value={rupees(earnings?.net_earnings || 0)} tone="green" />
          </div>
          <Card className="p-5">
            <h2 className="font-bold mb-3">{t('machine.earningsLedger')}</h2>
            {requests.length === 0 ? <Empty>{t('common.none')}</Empty> : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-xs text-stone-500 border-b border-stone-200">
                    <tr>
                      <th className="text-start py-2">{t('admin.orderCol')}</th>
                      <th className="text-start px-2">{t('machine.equipmentName')}</th>
                      <th className="text-start px-2">{t('common.date')}</th>
                      <th className="text-start px-2">{t('common.status')}</th>
                      <th className="text-end py-2">{t('common.amount')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {requests.map((b) => (
                      <tr key={b.id} className="border-t border-stone-100">
                        <td className="ref text-xs py-2">{b.booking_no}</td>
                        <td className="px-2">{b.machine_name || b.operator_name}</td>
                        <td className="px-2 ref text-xs">{date(b.start_date)} → {date(b.end_date)}</td>
                        <td className="px-2"><Badge>{t(`machine.bookingStatus_${b.status}`)}</Badge></td>
                        <td className="py-2 text-end font-bold tabular-nums">{rupees(b.total_cost)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}

      {activeSection === 'maintenance' && (
        <>
          <Card className="p-5 space-y-3">
            <h2 className="font-bold text-stone-900">{t('machine.addMaintenanceTitle')}</h2>
            <form onSubmit={submitMaintenance} className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <Field label={t('machine.selectEquipment')}>
                <select className={inputCls} value={svcForm.machine_id} onChange={(e) => setSvcForm({ ...svcForm, machine_id: e.target.value })} required>
                  <option value="">{t('machine.chooseOne')}</option>
                  {machines.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
              </Field>
              <Field label={t('common.date')}><input type="date" className={inputCls} value={svcForm.service_date} onChange={(e) => setSvcForm({ ...svcForm, service_date: e.target.value })} required /></Field>
              <Field label={t('machine.serviceType')}><input className={inputCls} value={svcForm.service_type} onChange={(e) => setSvcForm({ ...svcForm, service_type: e.target.value })} placeholder="Oil Change / Blade Inspection" required /></Field>
              <Field label={t('machine.serviceCost')}><input type="number" min="0" className={inputCls} value={svcForm.cost} onChange={(e) => setSvcForm({ ...svcForm, cost: e.target.value })} /></Field>
              <Field label={t('machine.hoursMeter')}><input type="number" min="0" className={inputCls} value={svcForm.hours_meter} onChange={(e) => setSvcForm({ ...svcForm, hours_meter: e.target.value })} /></Field>
              <Field label={t('machine.nextServiceDate')}><input type="date" className={inputCls} value={svcForm.next_service_date} onChange={(e) => setSvcForm({ ...svcForm, next_service_date: e.target.value })} /></Field>
              <div className="sm:col-span-2 lg:col-span-3">
                <Field label={t('listing.description')}><input className={inputCls} value={svcForm.description} onChange={(e) => setSvcForm({ ...svcForm, description: e.target.value })} /></Field>
              </div>
              <div className="sm:col-span-2 lg:col-span-3">
                <Button type="submit" loading={busy}>{t('machine.logServiceBtn')}</Button>
              </div>
            </form>
          </Card>

          <Card className="p-5">
            <h2 className="font-bold mb-3">{t('machine.maintenanceHistory')} ({maintLogs.length})</h2>
            {maintLogs.length === 0 ? <Empty>{t('common.none')}</Empty> : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-xs text-stone-500 border-b border-stone-200">
                    <tr>
                      <th className="text-start py-2">{t('common.date')}</th>
                      <th className="text-start px-2">{t('machine.equipmentName')}</th>
                      <th className="text-start px-2">{t('machine.serviceType')}</th>
                      <th className="text-end px-2">{t('machine.hoursMeter')}</th>
                      <th className="text-end px-2">{t('machine.serviceCost')}</th>
                      <th className="text-start py-2">{t('machine.nextServiceDate')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {maintLogs.map((mt) => (
                      <tr key={mt.id} className="border-t border-stone-100">
                        <td className="ref text-xs py-2">{date(mt.service_date)}</td>
                        <td className="px-2 font-semibold">{mt.machine_name}</td>
                        <td className="px-2">
                          <div>{mt.service_type}</div>
                          {mt.description && <div className="text-xs text-stone-500">{mt.description}</div>}
                        </td>
                        <td className="px-2 text-end tabular-nums">{mt.hours_meter ?? '—'}</td>
                        <td className="px-2 text-end tabular-nums font-semibold">{rupees(mt.cost)}</td>
                        <td className="ref text-xs py-2">{mt.next_service_date ? date(mt.next_service_date) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  )
}
