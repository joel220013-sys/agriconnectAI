import { machinePhoto } from '../../lib/machinePhotos'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { api } from '../../lib/api'
import { useAuth } from '../../context/AuthContext'
import { date, rupees } from '../../lib/format'
import { StarIcon } from '../../components/Icons'
import { StageFooter, StageNav } from '../../components/Stages'
import { Badge, Button, Card, Empty, ErrorBox, Field, inputCls, Loading, Modal, PhotoBanner, Stat, Success } from '../../components/ui'
import MachineryMap from '../../components/machinery/MachineryMap'
import EquipmentBookingPanel from '../../components/machinery/EquipmentBookingModal'
import OperatorDirectory from '../../components/machinery/OperatorDirectory'
import MachineryInsights from '../../components/machinery/MachineryInsights'
import OwnerEquipmentManager from '../../components/machinery/OwnerEquipmentManager'

const CATS = [
  'tractor', 'harvester', 'rotavator', 'power_tiller', 'seed_drill',
  'irrigation_pump', 'sprayer', 'drone', 'thresher', 'other',
]

const RENTER_TABS = ['find', 'nearby', 'book', 'operators', 'bookings']
const OWNER_TABS = ['my-equipment', 'earnings', 'maintenance']
const TAB_ICONS = { find: 'magnifying-glass-tilted-left', nearby: 'round-pushpin', book: 'calendar', operators: 'wrench', bookings: 'clipboard',
  'my-equipment': 'tractor', earnings: 'money-bag', maintenance: 'hammer-and-wrench' }

/**
 * AgriMachine Sharing Network — EXCLUSIVELY FOR FARMER PORTAL.
 * Denies access if a Buyer or non-farmer user ever navigates directly to /machinery.
 */
export default function AgriMachine() {
  const { t } = useTranslation()
  const { role, profile } = useAuth()
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') || 'find'
  const portalMode = OWNER_TABS.includes(tab) ? 'owner' : 'renter'
  const modeTabs = portalMode === 'owner' ? OWNER_TABS : RENTER_TABS
  const tabIdx = Math.max(0, modeTabs.indexOf(tab))
  const isFarmer = role === 'farmer'

  const [machines, setMachines] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [msg, setMsg] = useState(null)

  const [q, setQ] = useState('')
  const [cat, setCat] = useState('')
  const [district, setDistrict] = useState('')
  const [village, setVillage] = useState('')
  const [pinCode, setPinCode] = useState('')
  const [maxKm, setMaxKm] = useState('')
  const [availableOnly, setAvailableOnly] = useState(false)
  const [maxRate, setMaxRate] = useState('')
  const [userLoc, setUserLoc] = useState(
    profile?.farmer?.lat && profile?.farmer?.lng ? { lat: profile.farmer.lat, lng: profile.farmer.lng } : null,
  )

  const [compareIds, setCompareIds] = useState([])
  const [showCompare, setShowCompare] = useState(false)
  const [bookModalId, setBookModalId] = useState(null)
  const [bookTabId, setBookTabId] = useState('')

  const [bookings, setBookings] = useState([])
  const [bookingFilter, setBookingFilter] = useState('all')
  const [reviewForm, setReviewForm] = useState({ id: null, rating: 5, text: '' })

  const loadMachines = useCallback(async () => {
    if (!isFarmer) return
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams()
      if (q.trim()) qs.set('q', q.trim())
      if (cat) qs.set('category', cat)
      if (district.trim()) qs.set('district', district.trim())
      if (village.trim()) qs.set('village', village.trim())
      if (pinCode.trim()) qs.set('pin_code', pinCode.trim())
      if (maxRate) qs.set('max_daily_rate', maxRate)
      if (availableOnly) qs.set('available_only', 'true')
      if (userLoc) {
        qs.set('lat', userLoc.lat)
        qs.set('lng', userLoc.lng)
        if (maxKm) qs.set('max_km', maxKm)
      }
      const list = await api(`/machinery/equipment?${qs.toString()}`)
      setMachines(list || [])
      if (list?.[0] && !bookTabId) setBookTabId(list[0].id)
    } catch (err) {
      setError(err)
    } finally {
      setLoading(false)
    }
  }, [isFarmer, q, cat, district, village, pinCode, maxRate, availableOnly, userLoc, maxKm])

  const loadBookings = useCallback(async () => {
    if (!isFarmer) return
    try {
      setBookings(await api('/machinery/bookings?mode=renter'))
    } catch (err) {
      setError(err)
    }
  }, [isFarmer])

  useEffect(() => { if (isFarmer) loadMachines() }, [isFarmer, loadMachines])
  useEffect(() => { if (isFarmer && tab === 'bookings') loadBookings() }, [isFarmer, tab, loadBookings])

  const useGps = () => navigator.geolocation?.getCurrentPosition(
    (pos) => setUserLoc({ lat: +pos.coords.latitude.toFixed(5), lng: +pos.coords.longitude.toFixed(5) }),
    (err) => setError(err.message),
  )

  const toggleCompare = (id) => setCompareIds((xs) => (xs.includes(id) ? xs.filter((x) => x !== id) : [...xs, id].slice(-3)))
  const compareItems = machines.filter((m) => compareIds.includes(m.id))

  const cancelBooking = async (b) => {
    try {
      await api(`/machinery/bookings/${b.id}/status`, { method: 'POST', body: { status: 'cancelled' } })
      setMsg(t('common.saved'))
      loadBookings()
      loadMachines()
    } catch (err) {
      setError(err)
    }
  }

  const submitReview = async (e) => {
    e.preventDefault()
    try {
      await api(`/machinery/bookings/${reviewForm.id}/review`, {
        method: 'POST',
        body: { rating: Number(reviewForm.rating), review_text: reviewForm.text },
      })
      setReviewForm({ id: null, rating: 5, text: '' })
      setMsg(t('common.saved'))
      loadBookings()
      loadMachines()
    } catch (err) {
      setError(err)
    }
  }

  const filteredBookings = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10)
    if (bookingFilter === 'upcoming') return bookings.filter((b) => ['requested', 'confirmed'].includes(b.status) && b.end_date >= today)
    if (bookingFilter === 'previous') return bookings.filter((b) => b.status === 'completed' || (b.end_date < today && ['requested', 'confirmed'].includes(b.status)))
    if (bookingFilter === 'cancelled') return bookings.filter((b) => ['cancelled', 'rejected'].includes(b.status))
    return bookings
  }, [bookings, bookingFilter])

  const totalRentalExpense = useMemo(
    () => bookings.filter((b) => ['confirmed', 'completed'].includes(b.status)).reduce((s, b) => s + Number(b.total_cost || 0), 0),
    [bookings],
  )

  if (!isFarmer) {
    return (
      <Card className="p-8 text-center max-w-lg mx-auto my-8 space-y-2">
        <Badge tone="red">403</Badge>
        <h1 className="text-xl font-bold text-stone-900">{t('machine.farmerOnlyTitle')}</h1>
        <p className="text-sm text-stone-600">{t('machine.farmerOnlyBody')}</p>
      </Card>
    )
  }

  return (
    <div className="space-y-5 min-w-0 max-w-full">
      <PhotoBanner
        image="/images/farmer-field-hero.png"
        label={t('machine.farmerPortalBadge')}
        title={t('machine.title')}
        detail={t('machine.subtitle')}
        action={(
          <div className="flex flex-wrap max-w-full rounded-xl bg-white/90 p-1 gap-1 shadow-sm">
            <button
              type="button"
              onClick={() => setParams({ tab: portalMode === 'owner' ? 'find' : tab })}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${portalMode === 'renter' ? 'bg-green-900 text-white' : 'text-stone-700 hover:bg-stone-100'}`}
            >
              {t('machine.modeRenter')}
            </button>
            <button
              type="button"
              onClick={() => setParams({ tab: portalMode === 'renter' ? 'my-equipment' : tab })}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${portalMode === 'owner' ? 'bg-green-900 text-white' : 'text-stone-700 hover:bg-stone-100'}`}
            >
              {t('machine.modeOwner')}
            </button>
          </div>
        )}
      />

      <StageNav
        ariaLabel={t('machine.title')}
        steps={modeTabs.map((k) => ({ key: k, icon: TAB_ICONS[k], label: t(`machine.tab_${k}`) }))}
        current={tab}
        onSelect={(k) => { setParams({ tab: k }); window.scrollTo({ top: 0, behavior: 'smooth' }) }}
      />

      {msg && <Success>{msg}</Success>}
      <ErrorBox error={error} />

      <div key={tab} className="stage-panel min-w-0">
      {OWNER_TABS.includes(tab) ? (
        <OwnerEquipmentManager activeSection={tab} />
      ) : tab === 'nearby' ? (
        <div className="space-y-4">
          <Card className="p-4 grid sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
            <Field label={t('profile.village')}><input className={inputCls} value={village} onChange={(e) => setVillage(e.target.value)} /></Field>
            <Field label={t('profile.district')}><input className={inputCls} value={district} onChange={(e) => setDistrict(e.target.value)} /></Field>
            <Field label={t('machine.pinCode')}><input className={inputCls} value={pinCode} onChange={(e) => setPinCode(e.target.value)} /></Field>
            <Field label={t('machine.distanceFilter')}>
              <select className={inputCls} value={maxKm} onChange={(e) => setMaxKm(e.target.value)}>
                <option value="">{t('common.all')}</option>
                <option value="25">≤ 25 km</option>
                <option value="50">≤ 50 km</option>
                <option value="100">≤ 100 km</option>
                <option value="250">≤ 250 km</option>
              </select>
            </Field>
            <div className="flex flex-col gap-2">
              <Button type="button" variant="secondary" onClick={useGps}>{t('machine.useGpsBtn')}</Button>
            </div>
          </Card>
          <MachineryMap machines={machines} userLoc={userLoc} onSelect={(m) => setBookModalId(m.id)} />
        </div>
      ) : tab === 'book' ? (
        <EquipmentBookingPanel
          machineId={bookTabId}
          machines={machines}
          onSelectMachineId={setBookTabId}
          onBooked={() => { loadMachines(); loadBookings() }}
        />
      ) : tab === 'operators' ? (
        <OperatorDirectory userLoc={userLoc} onBooked={() => loadBookings()} />
      ) : tab === 'bookings' ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Stat label={t('machine.totalBookingsStat')} value={bookings.length} tone="green" />
            <Stat label={t('machine.upcomingBookings')} value={bookings.filter((b) => ['requested', 'confirmed'].includes(b.status)).length} tone="sky" />
            <Stat label={t('machine.rentalExpenses')} value={rupees(totalRentalExpense)} tone="amber" />
            <Stat label={t('machine.completedRentals')} value={bookings.filter((b) => b.status === 'completed').length} tone="stone" />
          </div>

          <div className="flex flex-wrap gap-2">
            {['all', 'upcoming', 'previous', 'cancelled'].map((fKey) => (
              <button
                key={fKey}
                type="button"
                onClick={() => setBookingFilter(fKey)}
                className={`px-3 py-1.5 rounded-full border text-sm font-medium ${bookingFilter === fKey ? 'bg-green-800 text-white border-green-800' : 'bg-white border-stone-300 text-stone-700'}`}
              >
                {t(`machine.history_${fKey}`)}
              </button>
            ))}
          </div>

          {filteredBookings.length === 0 ? (
            <Card><Empty>{t('common.none')}</Empty></Card>
          ) : (
            <div className="space-y-3">
              {filteredBookings.map((b) => (
                <Card key={b.id} className="p-4 flex flex-wrap justify-between items-start gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <b className="ref text-xs">{b.booking_no}</b>
                      <Badge tone={b.status === 'confirmed' ? 'green' : b.status === 'requested' ? 'amber' : b.status === 'completed' ? 'sky' : 'stone'}>
                        {t(`machine.bookingStatus_${b.status}`)}
                      </Badge>
                    </div>
                    <div className="font-bold text-stone-900">{b.machine_name || b.operator_name}</div>
                    <div className="text-xs text-stone-500">
                      {date(b.start_date)} → {date(b.end_date)} · {[b.farm_village, b.farm_district, b.farm_pin_code].filter(Boolean).join(', ')}
                      {b.include_operator && ` · ${t('machine.withOperator')}`}
                    </div>
                    {b.rating && (
                      <div className="text-xs text-amber-800 flex items-center gap-1 pt-1">
                        <StarIcon size={12} className="text-amber-500" /> <b>{b.rating}/5</b> {b.review_text}
                      </div>
                    )}
                  </div>
                  <div className="text-end space-y-2">
                    <div className="text-xl font-extrabold text-green-900 tabular-nums">{rupees(b.total_cost)}</div>
                    <div className="flex gap-2 justify-end">
                      {['requested', 'confirmed'].includes(b.status) && (
                        <Button size="sm" variant="ghost" onClick={() => cancelBooking(b)}>{t('common.cancel')}</Button>
                      )}
                      {b.status === 'completed' && !b.rating && (
                        <Button size="sm" variant="secondary" onClick={() => setReviewForm({ id: b.id, rating: 5, text: '' })}>
                          {t('machine.rateReviewBtn')}
                        </Button>
                      )}
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          )}

          <Modal open={Boolean(reviewForm.id)} onClose={() => setReviewForm({ id: null, rating: 5, text: '' })} title={t('machine.rateReviewBtn')}>
            <form onSubmit={submitReview} className="space-y-3">
              <Field label={t('common.rating')}>
                <select className={inputCls} value={reviewForm.rating} onChange={(e) => setReviewForm({ ...reviewForm, rating: Number(e.target.value) })}>
                  {[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{n} ★</option>)}
                </select>
              </Field>
              <Field label={t('machine.reviewPlaceholder')}>
                <textarea rows={3} className={inputCls} value={reviewForm.text} onChange={(e) => setReviewForm({ ...reviewForm, text: e.target.value })} />
              </Field>
              <Button type="submit" className="w-full">{t('common.submit')}</Button>
            </form>
          </Modal>
        </div>
      ) : (
        /* Module A: Find Equipment + Compare Costs + AI Recommendations + Availability Prediction */
        <div className="space-y-5 min-w-0 max-w-full">
          <Card className="p-4 space-y-3 min-w-0">
            <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
              <Field label={t('common.search')} className="lg:col-span-2">
                <input type="search" className={inputCls} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('machine.searchPlaceholder')} />
              </Field>
              <Field label={t('profile.district')}><input className={inputCls} value={district} onChange={(e) => setDistrict(e.target.value)} /></Field>
              <Field label={t('machine.maxBudget')}><input type="number" min="100" className={inputCls} value={maxRate} onChange={(e) => setMaxRate(e.target.value)} placeholder="₹ / day" /></Field>
              <label className="flex items-center gap-2 text-sm text-stone-700 pb-2.5 cursor-pointer">
                <input type="checkbox" className="w-4 h-4 accent-green-800" checked={availableOnly} onChange={(e) => setAvailableOnly(e.target.checked)} />
                <span>{t('machine.availableOnly')}</span>
              </label>
            </div>
            <div className="flex flex-wrap gap-2 max-w-full">
              <button
                type="button"
                onClick={() => setCat('')}
                className={`px-3 py-1.5 rounded-full border text-xs font-semibold whitespace-nowrap ${!cat ? 'bg-green-800 text-white border-green-800' : 'bg-white border-stone-300 text-stone-700'}`}
              >
                {t('common.all')}
              </button>
              {CATS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setCat(c)}
                  className={`px-3 py-1.5 rounded-full border text-xs font-semibold whitespace-nowrap ${cat === c ? 'bg-green-800 text-white border-green-800' : 'bg-white border-stone-300 text-stone-700'}`}
                >
                  {t(`machine.cat_${c}`)}
                </button>
              ))}
            </div>
          </Card>

          {loading ? (
            <Loading />
          ) : machines.length === 0 ? (
            <Card><Empty>{t('common.none')}</Empty></Card>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {machines.map((m) => {
                const comparing = compareIds.includes(m.id)
                return (
                  <Card key={m.id} className="overflow-hidden flex flex-col">
                    <div className="h-40 bg-stone-100 relative">
                      {(() => {
                        const ph = machinePhoto(m)
                        return (
                          <>
                            <img src={ph.src} alt={m.name} title={ph.credit} loading="lazy" className="w-full h-full object-cover"
                              onError={(e) => { e.currentTarget.src = `/images/machinery/${m.category}.svg` }} />
                            {ph.sample && <span className="absolute bottom-2 end-2 rounded-md bg-black/55 text-white text-xs font-semibold px-2 py-0.5">{t('listing.samplePhoto')}</span>}
                          </>
                        )
                      })()}
                      <div className="absolute top-2 start-2 flex gap-1">
                        <Badge tone={m.is_available ? 'green' : 'stone'}>
                          {m.is_available ? t('machine.statusAvailable') : t('machine.statusUnavailable')}
                        </Badge>
                        {m.operator_available && <Badge tone="sky">{t('machine.operatorBadge')}</Badge>}
                      </div>
                    </div>
                    <div className="p-4 flex flex-col flex-1 gap-2">
                      <div className="text-xs text-stone-500">{t(`machine.cat_${m.category}`)} · {[m.village, m.district].filter(Boolean).join(', ')}</div>
                      <h3 className="font-bold text-stone-900 leading-tight">{m.name}</h3>
                      <p className="text-xs text-stone-600 flex-1">{m.spec_summary || m.description}</p>
                      <div className="flex items-end justify-between pt-2 border-t border-stone-100">
                        <div>
                          <div className="text-lg font-extrabold text-green-900 tabular-nums">
                            {rupees(m.daily_rate)}<span className="text-xs font-normal text-stone-500">/{t('machine.day')}</span>
                          </div>
                          {m.hourly_rate && <div className="text-xs text-stone-500 tabular-nums">{rupees(m.hourly_rate)}/{t('machine.hour')}</div>}
                        </div>
                        <div className="flex gap-1.5">
                          <Button size="sm" variant={comparing ? 'amber' : 'ghost'} onClick={() => toggleCompare(m.id)}>
                            {t('store.compare')}
                          </Button>
                          <Button size="sm" onClick={() => setBookModalId(m.id)}>
                            {t('machine.bookNow')}
                          </Button>
                        </div>
                      </div>
                    </div>
                  </Card>
                )
              })}
            </div>
          )}

          {compareItems.length >= 2 && (
            <div className="fixed bottom-24 lg:bottom-6 end-6 z-30">
              <Button variant="amber" onClick={() => setShowCompare(true)}>
                {t('store.compare')} ({compareItems.length})
              </Button>
            </div>
          )}

          <MachineryInsights userLoc={userLoc} onBook={(id) => setBookModalId(id)} />
        </div>
      )}
      </div>

      <StageFooter
        onBack={tabIdx > 0 ? () => { setParams({ tab: modeTabs[tabIdx - 1] }); window.scrollTo({ top: 0, behavior: 'smooth' }) } : undefined}
        onNext={tabIdx < modeTabs.length - 1 ? () => { setParams({ tab: modeTabs[tabIdx + 1] }); window.scrollTo({ top: 0, behavior: 'smooth' }) } : undefined}
        nextLabel={tabIdx < modeTabs.length - 1 ? t(`machine.tab_${modeTabs[tabIdx + 1]}`) : undefined}
      />

      <EquipmentBookingPanel
        modal
        machineId={bookModalId}
        onClose={() => setBookModalId(null)}
        onBooked={() => { loadMachines(); loadBookings() }}
      />

      <Modal open={showCompare} onClose={() => setShowCompare(false)} title={t('machine.compareTitle')} wide>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-stone-200">
                <th className="text-start p-2" />
                {compareItems.map((m) => <th key={m.id} className="text-start p-2">{m.name}</th>)}
              </tr>
            </thead>
            <tbody>
              {[
                [t('machine.dailyRate'), (m) => rupees(m.daily_rate)],
                [t('machine.hourlyRate'), (m) => (m.hourly_rate ? rupees(m.hourly_rate) : '—')],
                [t('machine.operatorLabel'), (m) => (m.operator_available ? rupees(m.operator_daily_rate) : t('common.no'))],
                [t('machine.specs'), (m) => m.spec_summary || '—'],
                [t('profile.district'), (m) => `${m.district}, ${m.state}`],
                [t('common.rating'), (m) => (m.rating_count > 0 ? `${m.rating_avg} ★` : '—')],
              ].map(([label, fn]) => (
                <tr key={label} className="border-t border-stone-100">
                  <td className="p-2 text-stone-500">{label}</td>
                  {compareItems.map((m) => <td key={m.id} className="p-2 font-semibold tabular-nums">{fn(m)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Modal>
    </div>
  )
}
