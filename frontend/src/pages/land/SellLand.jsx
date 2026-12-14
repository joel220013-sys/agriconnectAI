import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { api } from '../../lib/api'
import { date, rupees } from '../../lib/format'
import { Badge, Button, Card, Empty, ErrorBox, Success } from '../../components/ui'
import LandNavBar from '../../components/land/LandNavBar'
import PropertyWizard from '../../components/land/PropertyWizard'

/**
 * Sell / Rent / Lease Agricultural Land Owner Portal:
 * Includes the simple 6-step listing wizard, plus owner management for editing,
 * deleting, marking sold/rented/leased, replying to enquiries, and confirming site visits.
 */
export default function SellLand() {
  const { t } = useTranslation()
  const [dash, setDash] = useState(null)
  const [showWizard, setShowWizard] = useState(true)
  const [editing, setEditing] = useState(null)
  const [msg, setMsg] = useState(null)
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    try {
      setDash(await api('/land/dashboard'))
    } catch (err) {
      setError(err)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const markStatus = async (listing, status) => {
    setError(null)
    setMsg(null)
    try {
      await api(`/land/listings/${listing.id}`, { method: 'PATCH', body: { status } })
      setMsg(t('common.saved'))
      load()
    } catch (err) {
      setError(err)
    }
  }

  const removeListing = async (listing) => {
    if (!window.confirm(t('land.confirmDelete'))) return
    setError(null)
    try {
      await api(`/land/listings/${listing.id}`, { method: 'DELETE' })
      setMsg(t('land.deletedOk'))
      load()
    } catch (err) {
      setError(err)
    }
  }

  const updateEnq = async (id, status) => {
    await api(`/land/enquiries/${id}`, { method: 'PATCH', body: { status } })
    setMsg(t('common.saved'))
    load()
  }

  const nav = useNavigate()
  // a handover starts from an ACCEPTED enquiry, so the buyer/tenant is recorded on the deal
  const startHandover = async (e) => {
    setError(null)
    try {
      await api('/land/handovers', { method: 'POST', body: { enquiry_id: e.id } })
      nav(`/land/${e.listing_id}`)
    } catch (err) { setError(err) }
  }

  const updateVisit = async (id, status) => {
    await api(`/land/visits/${id}`, { method: 'PATCH', body: { status } })
    setMsg(t('common.saved'))
    load()
  }

  const owner = dash?.owner || {}
  const myListings = owner.my_listings || []
  const enquiries = owner.enquiries || []
  const visits = owner.site_visits || []

  return (
    <div className="space-y-6 min-w-0 max-w-full">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-stone-900">📢 {t('land.sellHeading')}</h1>
          <p className="text-sm text-stone-600 mt-0.5">{t('land.sellSub')}</p>
        </div>
        {!showWizard && (
          <Button type="button" className="min-h-[44px]" onClick={() => { setEditing(null); setShowWizard(true) }}>
            + {t('land.newListingBtn')}
          </Button>
        )}
      </div>

      <LandNavBar />
      <Success>{msg}</Success>
      <ErrorBox error={error} />

      {showWizard && (
        <PropertyWizard
          key={editing?.id || 'new'}
          editing={editing}
          onSaved={(saved) => {
            const wasNew = !editing
            setEditing(null)
            setShowWizard(false)
            setMsg(t('land.publishedOk'))
            // a new listing is hidden until verified: go straight to its page to upload the papers
            if (wasNew && saved?.id && !saved.is_verified_land) nav(`/land/${saved.id}`)
            else load()
          }}
          onCancel={myListings.length > 0 ? () => { setEditing(null); setShowWizard(false) } : null}
        />
      )}

      {/* Owner's Land Listings */}
      <section className="space-y-3">
        <h2 className="text-lg font-bold text-stone-900">{t('land.ownerListings')} ({myListings.length})</h2>
        {myListings.length === 0 ? (
          <Card className="p-6"><Empty>{t('land.noOwnerListings')}</Empty></Card>
        ) : (
          <div className="space-y-3">
            {myListings.map((l) => (
              <Card key={l.id} className="p-4 flex flex-wrap justify-between items-start gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link to={`/land/${l.id}`} className="font-bold text-green-900 hover:underline text-base">{l.title}</Link>
                    <Badge tone={l.listing_type === 'sale' ? 'green' : l.listing_type === 'rent' ? 'amber' : 'sky'}>{t(`land.type_${l.listing_type}`)}</Badge>
                    <Badge tone={l.status === 'active' ? 'green' : 'stone'}>{l.status}</Badge>
                    <Badge tone={l.is_verified_land ? 'green' : 'stone'}>{t(`land.verify_${l.verification_status}`)}</Badge>
                  </div>
                  {!l.is_verified_land && (
                    <div className="text-xs font-semibold text-amber-800">{t('land.trust.notVisible')}</div>
                  )}
                  <div className="text-xs text-stone-600">
                    {[l.village, l.district, l.state].filter(Boolean).join(', ')} · {l.total_area_acres} {t('land.acres')} ·{' '}
                    <b>{l.price_total ? rupees(l.price_total) : l.rent_amount ? rupees(l.rent_amount) : rupees(l.lease_amount)}</b>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <Link to={`/land/${l.id}`} className="px-3 py-2 rounded-xl border border-stone-300 text-xs font-semibold hover:bg-stone-50">
                    {t('land.docsAndDetails')}
                  </Link>
                  <Button size="sm" variant="secondary" onClick={() => { setEditing(l); setShowWizard(true) }}>{t('land.editBtn')}</Button>
                  {l.status === 'active' && (
                    <Link to={`/land/${l.id}`} className="px-3 py-2 rounded-xl bg-green-800 text-white text-xs font-semibold hover:bg-green-900">
                      {t('land.ho.openBtn')}
                    </Link>
                  )}
                  {l.status === 'active' && (
                    <Button size="sm" variant="ghost" onClick={() => markStatus(l, 'paused')}>{t('land.deactivateBtn')}</Button>
                  )}
                  <Button size="sm" variant="danger" onClick={() => removeListing(l)}>{t('land.deleteBtn')}</Button>
                </div>
              </Card>
            ))}
          </div>
        )}
      </section>

      {/* Owner Enquiries & Scheduled Visits */}
      <div className="grid lg:grid-cols-2 gap-4">
        <Card className="p-4 space-y-3 min-w-0">
          <h3 className="font-bold text-stone-900">{t('land.enquiriesAndBuyers')} ({enquiries.length})</h3>
          {enquiries.length === 0 ? <Empty>{t('common.none')}</Empty> : (
            <div className="divide-y divide-stone-100 space-y-2">
              {enquiries.map((e) => (
                <div key={e.id} className="pt-2 flex flex-wrap justify-between items-start gap-2 text-xs">
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-bold text-stone-900">{e.requester_name} · <span className="ref">{e.requester_phone}</span></div>
                    <div className="text-stone-600">{e.listing_title} ({e.enquiry_type}) {e.offered_amount ? `· Offer ${rupees(e.offered_amount)}` : ''}</div>
                    <div className="text-stone-700">“{e.message}”</div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <Badge tone={e.status === 'accepted' ? 'green' : e.status === 'pending' ? 'amber' : 'stone'}>{e.status}</Badge>
                    {e.status === 'pending' && (
                      <>
                        <Button size="sm" onClick={() => updateEnq(e.id, 'accepted')}>{t('listing.accept')}</Button>
                        <Button size="sm" variant="ghost" onClick={() => updateEnq(e.id, 'declined')}>{t('listing.reject')}</Button>
                      </>
                    )}
                    {e.status === 'accepted' && (
                      <Button size="sm" onClick={() => startHandover(e)}>{t('land.ho.startBtn')}</Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="p-4 space-y-3 min-w-0">
          <h3 className="font-bold text-stone-900">{t('land.scheduledVisitsOwner')} ({visits.length})</h3>
          {visits.length === 0 ? <Empty>{t('common.none')}</Empty> : (
            <div className="divide-y divide-stone-100 space-y-2">
              {visits.map((v) => (
                <div key={v.id} className="pt-2 flex flex-wrap justify-between items-center gap-2 text-xs">
                  <div>
                    <div className="font-bold text-stone-900">{v.visitor_name || t('land.visitorWord')} · <span className="ref">{v.visitor_phone}</span></div>
                    <div className="text-stone-600">{v.listing_title} · {date(v.preferred_date)} ({v.preferred_slot})</div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Badge tone={v.status === 'confirmed' ? 'green' : 'amber'}>{v.status}</Badge>
                    {v.status === 'requested' && (
                      <Button size="sm" onClick={() => updateVisit(v.id, 'confirmed')}>{t('common.confirm')}</Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  )
}
