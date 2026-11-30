import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../lib/api'
import { Button, Card, Empty, ErrorBox, Field, inputCls, Loading, Success } from '../ui'
import LandNavBar from './LandNavBar'
import LandCard from './LandCard'
import LandCompareModal from './LandCompareModal'
import LandMap from './LandMap'
import { LandEnquiryModal, SiteVisitModal } from './LandActionModals'

const SOILS = ['red', 'black', 'alluvial', 'laterite', 'loamy', 'clay', 'sandy']
const WATER_AVAIL = ['year_round', 'seasonal', 'limited', 'none']

/**
 * Shared responsive search, filter, map, comparison, favourite, and enquiry
 * workspace reused cleanly by Buy Land, Rent Land, and Lease Land pages.
 */
export default function LandBrowseSection({ listingType, heading, subheading, bannerNote }) {
  const { t } = useTranslation()
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [msg, setMsg] = useState(null)
  const [showMap, setShowMap] = useState(false)

  const [q, setQ] = useState('')
  const [state, setState] = useState('')
  const [district, setDistrict] = useState('')
  const [village, setVillage] = useState('')
  const [minBudget, setMinBudget] = useState('')
  const [maxBudget, setMaxBudget] = useState('')
  const [minAcres, setMinAcres] = useState('')
  const [maxAcres, setMaxAcres] = useState('')
  const [soilType, setSoilType] = useState('')
  const [waterAvail, setWaterAvail] = useState('')
  const [roadOnly, setRoadOnly] = useState(false)
  const [minDur, setMinDur] = useState('')

  const [compareIds, setCompareIds] = useState([])
  const [showCompare, setShowCompare] = useState(false)
  const [contactTarget, setContactTarget] = useState(null)
  const [visitTarget, setVisitTarget] = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams()
      if (listingType) qs.set('listing_type', listingType)
      if (q.trim()) qs.set('q', q.trim())
      if (state.trim()) qs.set('state', state.trim())
      if (district.trim()) qs.set('district', district.trim())
      if (village.trim()) qs.set('village', village.trim())
      if (minBudget) qs.set('min_budget', minBudget)
      if (maxBudget) qs.set('max_budget', maxBudget)
      if (minAcres) qs.set('min_acres', minAcres)
      if (maxAcres) qs.set('max_acres', maxAcres)
      if (soilType) qs.set('soil_type', soilType)
      if (waterAvail) qs.set('water_availability', waterAvail)
      if (roadOnly) qs.set('has_road_access', 'true')
      if (minDur) qs.set('min_duration_months', minDur)
      setItems((await api(`/land/listings?${qs.toString()}`)) || [])
    } catch (err) {
      setError(err)
    } finally {
      setLoading(false)
    }
  }, [listingType, q, state, district, village, minBudget, maxBudget, minAcres, maxAcres, soilType, waterAvail, roadOnly, minDur])

  useEffect(() => { load() }, [load])

  const toggleSave = async (l) => {
    try {
      const res = await api(`/land/saved/${l.id}`, { method: 'POST' })
      setItems((xs) => xs.map((x) => (x.id === l.id ? { ...x, is_saved: res.is_saved } : x)))
    } catch (err) {
      setError(err)
    }
  }

  const toggleCompare = (l) => {
    setCompareIds((prev) => {
      if (prev.includes(l.id)) return prev.filter((id) => id !== l.id)
      if (prev.length >= 3) {
        setMsg(t('land.compareMaxMsg'))
        return prev
      }
      return [...prev, l.id]
    })
  }

  const compareItems = items.filter((x) => compareIds.includes(x.id))
  const savedCount = items.filter((x) => x.is_saved).length

  return (
    <div className="space-y-5 min-w-0 max-w-full">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-stone-900">{heading}</h1>
          <p className="text-sm text-stone-600 mt-0.5">{subheading}</p>
        </div>
        <Button type="button" variant="secondary" className="min-h-[44px]" onClick={() => setShowMap((v) => !v)}>
          🗺️ {showMap ? t('land.hideMap') : t('land.showMap')}
        </Button>
      </div>

      <LandNavBar savedCount={savedCount} compareCount={compareItems.length} onOpenCompare={() => setShowCompare(true)} />

      {bannerNote && (
        <div className="rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-950">
          {bannerNote}
        </div>
      )}

      <Success>{msg}</Success>
      <ErrorBox error={error} />

      {/* Simple Mobile-Friendly Filters */}
      <Card className="p-4 space-y-3 min-w-0">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <Field label={t('common.search')}>
            <input type="search" className={inputCls} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('land.searchPlaceholder')} />
          </Field>
          <Field label={t('profile.state')}>
            <input className={inputCls} value={state} onChange={(e) => setState(e.target.value)} placeholder="Karnataka" />
          </Field>
          <Field label={t('profile.district')}>
            <input className={inputCls} value={district} onChange={(e) => setDistrict(e.target.value)} placeholder="Mandya" />
          </Field>
          <Field label={t('profile.village')}>
            <input className={inputCls} value={village} onChange={(e) => setVillage(e.target.value)} />
          </Field>
          <Field label={t('land.minBudget')}>
            <input type="number" min="0" className={inputCls} value={minBudget} onChange={(e) => setMinBudget(e.target.value)} placeholder="₹" />
          </Field>
          <Field label={t('land.maxBudget')}>
            <input type="number" min="0" className={inputCls} value={maxBudget} onChange={(e) => setMaxBudget(e.target.value)} placeholder="₹" />
          </Field>
          <Field label={`${t('land.minArea')} (${t('land.acres')})`}>
            <input type="number" step="0.1" min="0" className={inputCls} value={minAcres} onChange={(e) => setMinAcres(e.target.value)} />
          </Field>
          <Field label={t('land.waterAvailability')}>
            <select className={inputCls} value={waterAvail} onChange={(e) => setWaterAvail(e.target.value)}>
              <option value="">{t('common.all')}</option>
              {WATER_AVAIL.map((w) => <option key={w} value={w}>{t(`land.waterAvail_${w}`)}</option>)}
            </select>
          </Field>
          <Field label={t('land.soilType')}>
            <select className={inputCls} value={soilType} onChange={(e) => setSoilType(e.target.value)}>
              <option value="">{t('common.all')}</option>
              {SOILS.map((s) => <option key={s} value={s}>{t(`land.soil_${s}`)}</option>)}
            </select>
          </Field>
          {listingType === 'lease' && (
            <Field label={t('land.minLeaseMonths')}>
              <input type="number" min="6" className={inputCls} value={minDur} onChange={(e) => setMinDur(e.target.value)} placeholder="12+" />
            </Field>
          )}
          <Field label={`${t('land.maxArea')} (${t('land.acres')})`}>
            <input type="number" step="0.1" min="0" className={inputCls} value={maxAcres} onChange={(e) => setMaxAcres(e.target.value)} />
          </Field>
          <label className="flex items-center gap-2 text-sm font-medium text-stone-700 pt-5 cursor-pointer">
            <input type="checkbox" className="w-5 h-5 accent-green-800" checked={roadOnly} onChange={(e) => setRoadOnly(e.target.checked)} />
            <span>🛣️ {t('land.roadAccessOnly')}</span>
          </label>
        </div>
      </Card>

      {showMap && <LandMap listings={items} />}

      {loading ? (
        <Loading />
      ) : items.length === 0 ? (
        <Card className="p-8 text-center">
          <Empty>{t('land.noListingsFound')}</Empty>
        </Card>
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {items.map((l) => (
            <LandCard
              key={l.id}
              listing={l}
              onContact={setContactTarget}
              onScheduleVisit={setVisitTarget}
              onToggleSave={toggleSave}
              onToggleCompare={toggleCompare}
              inCompare={compareIds.includes(l.id)}
            />
          ))}
        </div>
      )}

      <LandEnquiryModal
        listing={contactTarget}
        onClose={() => setContactTarget(null)}
        onSent={() => setMsg(t('land.enquirySentOk'))}
      />
      <SiteVisitModal
        listing={visitTarget}
        onClose={() => setVisitTarget(null)}
        onScheduled={() => setMsg(t('land.visitScheduledOk'))}
      />
      {showCompare && (
        <LandCompareModal
          items={compareItems}
          onClose={() => setShowCompare(false)}
          onRemove={(rid) => setCompareIds((prev) => prev.filter((id) => id !== rid))}
        />
      )}
    </div>
  )
}
