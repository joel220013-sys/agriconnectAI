import { isDemo } from '../lib/demo'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useLocation, useParams, Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Line } from 'react-chartjs-2'
import { supabase, rpc } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { Badge, Button, Card, ErrorBox, Field, inputCls, Loading, Modal, Success, Empty } from '../components/ui'
import { date, num, rupees, timeAgo, dateTime } from '../lib/format'
import { C, baseScales, lineInteraction } from '../lib/chartTheme'
import { cropName } from '../lib/crops'
import CropImage from '../components/CropImage'
import SpeakButton from '../components/SpeakButton'
import DirectChat from '../components/DirectChat'
import { ChatIcon, VerifiedIcon } from '../components/Icons'
import { tStateName } from '../lib/dbText'
import FakeBidAlertPanel from '../components/bidding/FakeBidAlertPanel'

const DELIVERY_KEY = { farm_pickup: 'farmPickup', deliver_to_buyer: 'deliverToBuyer', mandi_handover: 'mandiHandover' }

/** Stock-market-style live order book for one listing (Module 3). */
export default function ListingDetail() {
  const { id } = useParams()
  const { state } = useLocation()
  const { t } = useTranslation()
  const { profile, refreshProfile } = useAuth()
  const [listing, setListing] = useState(null)
  const [bids, setBids] = useState([])
  const [events, setEvents] = useState([])
  const [names, setNames] = useState({})
  const [dmPeers, setDmPeers] = useState([])
  const [chatPeer, setChatPeer] = useState(null)
  const [flash, setFlash] = useState(null)
  const [confirm, setConfirm] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [msg, setMsg] = useState(state?.justPublished ? t('listing.published') : null)

  const load = useCallback(async () => {
    const [{ data: l }, { data: b }, { data: ev }, { data: dms }] = await Promise.all([
      supabase.from('listings').select('*').eq('id', id).maybeSingle(),
      supabase.from('bids').select('*').eq('listing_id', id).in('status', ['active', 'accepted']).order('price_per_unit', { ascending: false }),
      supabase.from('bid_events').select('*').eq('listing_id', id).order('created_at'),
      supabase.from('direct_messages').select('sender_id, receiver_id').eq('listing_id', id).limit(100),
    ])
    setListing(l); setBids(b || []); setEvents(ev || [])
    const dmIds = [...new Set((dms || []).flatMap((m) => [m.sender_id, m.receiver_id]).filter((u) => u && u !== l?.farmer_id))]
    setDmPeers(dmIds)
    const ids = [...new Set([l?.farmer_id, ...(b || []).map((x) => x.buyer_id), ...dmIds].filter(Boolean))]
    if (ids.length) {
      const [{ data: ps }, { data: bps }] = await Promise.all([
        supabase.from('profiles').select('id, full_name, district').in('id', ids),
        supabase.from('buyer_profiles').select('id, business_name, verification').in('id', ids),
      ])
      const m = {}
      ps?.forEach((p) => { m[p.id] = { ...p } })
      bps?.forEach((bp) => { m[bp.id] = { ...m[bp.id], ...bp } })
      setNames(m)
    }
  }, [id])

  useEffect(() => {
    load()
    // live order book over WebSockets
    const ch = supabase.channel(`listing-${id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'bids', filter: `listing_id=eq.${id}` }, (p) => {
        setFlash(p.new?.id); setTimeout(() => setFlash(null), 2000); load()
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'listings', filter: `id=eq.${id}` }, (p) => setListing(p.new))
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [id, load])

  // re-check the deadline every 30 s so the page flips to "bidding ended" without a reload
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const iv = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(iv) }, [])

  const isOwner = profile?.id === listing?.farmer_id
  const isBuyer = profile?.role === 'buyer'
  const ended = listing?.status === 'active' && !!listing.bid_end_at && new Date(listing.bid_end_at).getTime() <= now
  const open = listing?.status === 'active' && !ended
  const closed = !!listing && listing.status !== 'active'          // sold (bid accepted) or withdrawn
  const accepted = bids.find((b) => b.status === 'accepted')

  const extend = async (days) => {
    setBusy(true); setError(null); setMsg(null)
    try {
      const bid_end_at = days ? new Date(Date.now() + days * 86400000).toISOString() : null
      const { error: e } = await supabase.from('listings').update({ bid_end_at }).eq('id', id)
      if (e) throw e
      setMsg(t('listing.reopened')); await load()
    } catch (e) { setError(e) } finally { setBusy(false) }
  }
  const myBid = bids.find((b) => b.buyer_id === profile?.id && b.status === 'active')
  const top = bids.find((b) => b.status === 'active')

  const act = async (fn, args, okMsg) => {
    setBusy(true); setError(null); setMsg(null)
    try { await rpc(fn, args); setMsg(okMsg); setConfirm(null); await load(); refreshProfile() } catch (e) { setError(e) } finally { setBusy(false) }
  }

  if (!listing) return <Loading />
  const unit = t(`common.${listing.unit}`)
  const farmer = names[listing.farmer_id]
  const demo = isDemo(listing)

  return (
    <div className="space-y-5">
      <Link to={isOwner ? '/' : '/browse'} className="text-sm text-stone-600">← {t('common.back')}</Link>
      <Success>{msg}</Success>
      <ErrorBox error={error} />
      {demo && (
        <div role="note" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          <b>{t('listing.demoBadge')}:</b> {t('listing.demoNote')}
        </div>
      )}

      <div className="grid lg:grid-cols-5 gap-5">
        {/* listing info */}
        <Card className="lg:col-span-2 overflow-hidden">
          <div className="h-52 bg-stone-100">
            {listing.images?.[0]
              ? <img src={listing.images[0]} alt="" className="w-full h-full object-cover" />
              : <div className="relative h-full"><CropImage id={listing.crop_id} rounded="" /><span className="absolute bottom-2 end-2 rounded-md bg-black/55 text-white text-xs font-semibold px-2 py-0.5">{t('listing.samplePhoto')}</span></div>}
          </div>
          {listing.images?.length > 1 && (
            <div className="flex gap-2 p-2 overflow-x-auto">{listing.images.slice(1).map((src) => <img key={src} src={src} alt="" className="w-16 h-16 object-cover rounded-lg" />)}</div>
          )}
          <div className="p-5 space-y-3">
            <div className="flex justify-between items-start gap-2">
              <h1 className="text-2xl font-bold tracking-tight">{cropName(listing.crop_id)}{listing.variety ? ` · ${listing.variety}` : ''}</h1>
              {ended
                ? <Badge tone="amber">{t('listing.biddingEnded')}</Badge>
                : closed
                  ? <Badge tone={listing.status === 'sold' ? 'green' : 'stone'}>{t('listing.closedShort')} · {t(`listing.status_${listing.status}`)}</Badge>
                  : <Badge tone="green"><span className="live-dot">●</span>{t('listing.status_active')}</Badge>}
            </div>
            <SpeakButton label={t('voice.hearListing')} text={() => [
              `${cropName(listing.crop_id)}${listing.variety ? `, ${listing.variety}` : ''}.`,
              `${t('common.quantity')}: ${num(listing.quantity)} ${unit}.`,
              `${t('listing.grade')}: ${t(`listing.grade${listing.quality_grade}`)}.`,
              `${t('listing.expectedPrice', { unit })}: ${rupees(listing.expected_price)}.`,
              `${t('listing.minPrice', { unit })}: ${rupees(listing.min_price)}.`,
              listing.status === 'sold' ? `${t('listing.soldTitle')}. ${t('listing.soldPrice')}: ${rupees(accepted?.price_per_unit ?? listing.highest_bid)}.`
                : closed ? t('listing.withdrawnNote')
                  : ended ? `${t('listing.biddingEnded')}.`
                    : `${t('farmer.highestBid')}: ${listing.highest_bid ? rupees(listing.highest_bid) : t('voice.noBidsYet')}. ${t('listing.activeBids')}: ${bids.filter((b) => b.status === 'active').length}.`,
            ].join(' ')} />
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <Info k={t('common.quantity')} v={`${num(listing.quantity)} ${unit}`} />
              <Info k={t('listing.grade')} v={t(`listing.grade${listing.quality_grade}`)} />
              <Info k={t('listing.expectedPrice', { unit })} v={rupees(listing.expected_price)} />
              <Info k={t('listing.minPrice', { unit })} v={rupees(listing.min_price)} />
              <Info k={t('listing.harvested')} v={date(listing.harvest_date)} />
              <Info k={t('listing.location')} v={[listing.village, listing.district, tStateName(listing.state)].filter(Boolean).join(', ')} />
              <Info k={t('listing.seller')} v={farmer?.full_name || '—'} />
              {closed
                ? <Info k={t('listing.closedOn')} v={dateTime(listing.closed_at || listing.updated_at)} />
                : <Info k={t('listing.deadline')} v={listing.bid_end_at ? dateTime(listing.bid_end_at) : t('listing.noDeadline')} />}
            </dl>
            <div className="flex flex-wrap gap-1">{listing.delivery_options?.map((d) => <Badge key={d}>{t(`listing.${DELIVERY_KEY[d]}`)}</Badge>)}</div>
            {listing.description && <p className="text-stone-700">{listing.description}</p>}
            {isOwner && listing.status === 'active' && !demo && (
              <Button variant="ghost" size="sm" onClick={() => window.confirm(t('listing.confirmCancel')) && act('cancel_listing', { p_listing_id: id }, t('common.saved'))}>
                 {t('listing.cancelListing')}
              </Button>
            )}
          </div>
        </Card>

        {/* order book */}
        <div className="lg:col-span-3 space-y-5">
          {closed && (
            <ClosedBanner listing={listing} accepted={accepted} unit={unit} isOwner={isOwner} me={profile?.id}
              buyerName={accepted ? (names[accepted.buyer_id]?.business_name || names[accepted.buyer_id]?.full_name) : null} />
          )}

          <Card className="p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-lg font-bold">{closed ? t('listing.finalBids') : t('listing.orderBook')}</h2>
              {open && <Badge tone="red"><span className="live-dot">●</span> {t('listing.live')}</Badge>}
              {closed && <Badge tone="stone">{t('listing.closedShort')}</Badge>}
            </div>
            <div className="grid grid-cols-3 gap-3 mb-4 text-center">
              {listing.status === 'sold'
                ? <MiniStat label={t('listing.soldPrice')} value={rupees(accepted?.price_per_unit ?? listing.highest_bid)} big />
                : <MiniStat label={t('farmer.highestBid')} value={rupees(listing.highest_bid)} big />}
              {closed
                ? <MiniStat label={t('listing.totalBids')} value={num(listing.bid_count)} />
                : <MiniStat label={t('listing.activeBids')} value={num(bids.filter((b) => b.status === 'active').length)} />}
              <MiniStat label={t('farmer.minPrice')} value={rupees(listing.min_price)} />
            </div>

            {bids.length === 0 ? <Empty>{t('listing.noBids')}</Empty> : (
              <div className="overflow-x-auto -mx-5">
                <table className="w-full text-sm">
                  <thead className="text-stone-500 text-xs uppercase">
                    <tr><th className="text-start px-5 py-2">{t('deal.buyer')}</th><th className="text-end px-2">{t('common.price')}/{unit}</th>
                      <th className="text-end px-2">{t('common.quantity')}</th><th className="text-end px-2">{t('common.total')}</th>
                      <th className="text-start px-2">{t('listing.delivery')}</th>{isOwner && listing.status === 'active' && !demo && <th className="px-5" />}</tr>
                  </thead>
                  <tbody>
                    {bids.map((b, i) => {
                      const n = names[b.buyer_id] || {}
                      return (
                        <tr key={b.id} className={`border-t border-stone-100 ${flash === b.id ? 'flash' : ''} ${b.status === 'accepted' ? 'bg-green-50' : ''}`}>
                          <td className="px-5 py-3">
                            <div className="font-semibold flex items-center gap-1 flex-wrap">
                              {i === 0 && b.status === 'active' && <Badge tone="amber">{t('listing.best')}</Badge>}
                              {b.status === 'accepted' && <Badge tone="green">{t('listing.acceptedBadge')}</Badge>}
                              {b.buyer_id === profile?.id ? t('listing.you') : (n.business_name || n.full_name || '—')}
                              {n.verification === 'approved' && <Badge tone="green"><VerifiedIcon size={12} /> {t('common.verified')}</Badge>}
                            </div>
                            <div className="text-xs text-stone-400">{timeAgo(b.updated_at)}{b.note ? ` · “${b.note}”` : ''}</div>
                          </td>
                          <td className="text-end px-2 font-bold tabular-nums">{rupees(b.price_per_unit)}</td>
                          <td className="text-end px-2 tabular-nums">{num(b.quantity)}</td>
                          <td className="text-end px-2 tabular-nums">{rupees(b.total_amount)}</td>
                          <td className="px-2 text-xs">{t(`listing.${DELIVERY_KEY[b.delivery_mode]}`)}{b.delivery_by ? ` · ${date(b.delivery_by)}` : ''}</td>
                          {isOwner && listing.status === 'active' && !demo && (
                            <td className="px-5 whitespace-nowrap">
                              <Button size="sm" onClick={() => setConfirm(b)}>{t('listing.accept')}</Button>{' '}
                              <Button size="sm" variant="ghost" onClick={() => act('reject_bid', { p_bid_id: b.id }, t('common.saved'))}>{t('listing.reject')}</Button>
                            </td>
                          )}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {ended && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
              <h2 className="font-semibold text-amber-950">{t('listing.biddingEnded')}</h2>
              <p className="text-sm text-amber-900 mt-1">
                {isOwner ? t('listing.endedOwner', { time: dateTime(listing.bid_end_at) }) : t('listing.endedBuyer', { time: dateTime(listing.bid_end_at) })}
              </p>
              {isOwner && (
                <div className="flex flex-wrap gap-2 mt-3">
                  {[[1, 'in1Day'], [3, 'in3Days'], [7, 'in7Days'], [0, 'noDeadline']].map(([d, k]) => (
                    <Button key={k} type="button" size="sm" variant="secondary" loading={busy} onClick={() => extend(d)}>{t('listing.reopenFor', { when: t(`listing.${k}`) })}</Button>
                  ))}
                </div>
              )}
            </div>
          )}

          {isBuyer && open && !demo && (
            <BidForm listing={listing} myBid={myBid} top={top} wallet={profile.wallet} unit={unit}
              onPlaced={async () => { setMsg(t('bid.placed')); await load() }} />
          )}

          {isBuyer && listing.status !== 'cancelled' && (
            <Card className="p-5">
              <div className="flex items-center gap-2 font-bold text-stone-900 mb-3">
                <ChatIcon size={17} /> {t('listing.messageFarmer')}
              </div>
              {profile.buyer?.verification === 'approved' ? (
                <DirectChat listingId={id} peerId={listing.farmer_id} peerName={farmer?.full_name} compact />
              ) : (
                <div className="text-sm text-stone-600 flex flex-wrap items-center justify-between gap-2">
                  <span>{t('listing.verifyToMessage')}</span>
                  <Link to="/profile" className="font-semibold text-green-800 hover:underline">{t('profile.requestVerify')}</Link>
                </div>
              )}
            </Card>
          )}

          {isOwner && listing.status !== 'cancelled' && (() => {
            const verifiedBidders = bids.map((b) => b.buyer_id).filter((uid) => names[uid]?.verification === 'approved')
            const peerIds = [...new Set([...verifiedBidders, ...dmPeers])]
            const activePeer = chatPeer && peerIds.includes(chatPeer) ? chatPeer : peerIds[0]
            return (
              <Card className="p-5 space-y-3">
                <div className="flex items-center gap-2 font-bold text-stone-900">
                  <ChatIcon size={17} /> {t('listing.messageBuyers')}
                </div>
                {peerIds.length === 0 ? (
                  <p className="text-sm text-stone-500">{t('listing.noVerifiedBidders')}</p>
                ) : (
                  <>
                    <div className="flex flex-wrap gap-2">
                      {peerIds.map((pid) => {
                        const n = names[pid] || {}
                        const label = n.business_name || n.full_name || pid.slice(0, 6)
                        return (
                          <button type="button" key={pid} onClick={() => setChatPeer(pid)}
                            className={`px-3 py-1.5 rounded-lg border text-sm font-medium ${activePeer === pid ? 'bg-green-800 text-white border-green-800' : 'bg-white border-stone-300 text-stone-700'}`}>
                            {label}
                          </button>
                        )
                      })}
                    </div>
                    {activePeer && (
                      <DirectChat listingId={id} peerId={activePeer}
                        peerName={names[activePeer]?.business_name || names[activePeer]?.full_name} compact />
                    )}
                  </>
                )}
              </Card>
            )
          })()}

          {events.length > 1 && <BidChart events={events} minPrice={listing.min_price} unit={unit} />}

          <FakeBidAlertPanel
            listingId={id}
            isAuthenticated={!!profile}
            refreshKey={`${bids.length}-${events.length}-${top?.price_per_unit || ''}`}
            unit={unit}
          />
        </div>
      </div>

      <Modal open={!!confirm} onClose={() => setConfirm(null)} title={t('listing.accept')}>
        {confirm && (
          <div className="space-y-4">
            <p>{t('listing.confirmAccept', { price: rupees(confirm.price_per_unit), unit, qty: num(confirm.quantity), total: rupees(confirm.total_amount) })}</p>
            <div className="flex gap-2 justify-end">
              <Button variant="ghost" onClick={() => setConfirm(null)}>{t('common.cancel')}</Button>
              <Button loading={busy} onClick={() => act('accept_bid', { p_bid_id: confirm.id }, `${t('listing.accepted')}`)}> {t('common.confirm')}</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}

/** Shown once bidding is over: who won, at what price, and where to go next. */
function ClosedBanner({ listing, accepted, unit, isOwner, me, buyerName }) {
  const { t } = useTranslation()
  const linkCls = 'inline-flex items-center rounded-xl px-4 py-2 text-sm font-semibold'
  if (listing.status !== 'sold') {
    return (
      <div role="status" className="rounded-2xl border border-stone-300 bg-stone-100 p-5">
        <h2 className="text-lg font-bold text-stone-900">{t('listing.closedTitle')}</h2>
        <p className="text-sm text-stone-600 mt-1">{t('listing.withdrawnNote')}</p>
      </div>
    )
  }
  const won = accepted && accepted.buyer_id === me
  const price = accepted?.price_per_unit ?? listing.highest_bid
  const qty = accepted?.quantity ?? listing.quantity
  return (
    <div role="status" className="rounded-2xl border border-green-300 bg-green-50 p-5">
      <div className="flex items-start gap-3">
        <span className="shrink-0 w-10 h-10 rounded-full bg-green-800 text-white grid place-items-center" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12l5 5L20 7" /></svg>
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-bold text-green-950">{won ? t('listing.youWonTitle') : t('listing.soldTitle')}</h2>
          <p className="text-sm text-green-900 mt-1">
            {t(won ? 'listing.wonSummary' : 'listing.soldSummary', { buyer: buyerName || '—', price: rupees(price), unit, qty: num(qty), total: rupees(accepted?.total_amount ?? price * qty) })}
          </p>
          <p className="text-sm text-green-900 mt-1">{isOwner ? t('listing.youAccepted') : won ? t('listing.youWon') : t('listing.soldOther')}</p>
          <div className="mt-3">
            {isOwner || won
              ? <Link to="/deals" className={`${linkCls} bg-green-800 text-white hover:bg-green-900`}>{t('listing.goToDeal')}</Link>
              : <Link to="/browse" className={`${linkCls} bg-white border border-stone-300 text-green-900 hover:bg-green-50`}>{t('listing.browseOther')}</Link>}
          </div>
        </div>
      </div>
    </div>
  )
}

function Info({ k, v }) {
  return <div><dt className="text-stone-500 text-xs">{k}</dt><dd className="font-semibold tabular-nums">{v}</dd></div>
}

function MiniStat({ label, value, big }) {
  return (
    <div className="rounded-xl bg-stone-50 py-3 px-2">
      <div className={`${big ? 'text-2xl text-green-800' : 'text-lg'} font-extrabold tabular-nums`}>{value}</div>
      <div className="text-xs text-stone-500">{label}</div>
    </div>
  )
}

function BidForm({ listing, myBid, top, wallet, unit, onPlaced }) {
  const { t } = useTranslation()
  const step = listing.unit === 'kg' ? 0.5 : 10
  const suggested = Math.max(Number(listing.min_price), top ? Number(top.price_per_unit) + step : 0, myBid ? Number(myBid.price_per_unit) + step : 0)
  const [price, setPrice] = useState(suggested)
  const [qty, setQty] = useState(myBid?.quantity || listing.quantity)
  const [mode, setMode] = useState(myBid?.delivery_mode || listing.delivery_options?.[0] || 'farm_pickup')
  const [by, setBy] = useState(myBid?.delivery_by || '')
  const [note, setNote] = useState(myBid?.note || '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  useEffect(() => { setPrice((p) => Math.max(p, suggested)) }, [suggested])

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true); setError(null)
    try {
      await rpc('place_bid', { p_listing_id: listing.id, p_price: Number(price), p_quantity: Number(qty), p_delivery_mode: mode, p_delivery_by: by || null, p_note: note || null })
      onPlaced()
    } catch (err) { setError(err) } finally { setBusy(false) }
  }
  const leading = myBid && top && top.id === myBid.id

  return (
    <Card className="p-5">
      <div className="flex justify-between items-center mb-3">
        <h2 className="text-lg font-bold">{myBid ? `${t('bid.raise')}` : `${t('bid.place')}`}</h2>
        {myBid && <Badge tone={leading ? 'green' : 'amber'}>{leading ? `${t('bid.leading')}` : `${t('bid.outbid')}`}</Badge>}
      </div>
      <form onSubmit={submit} className="space-y-3">
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label={t('bid.pricePer', { unit })} hint={t('bid.atLeast', { price: rupees(Math.max(listing.min_price, myBid?.price_per_unit || 0)) })}>
            <div className="flex gap-1">
              <button type="button" className="px-3 rounded-xl border border-stone-300" onClick={() => setPrice((p) => Math.max(suggested, Number(p) - step))} aria-label="-">−</button>
              <input className={`${inputCls} text-center font-bold text-lg`} type="number" step="0.01" min={listing.min_price} value={price} onChange={(e) => setPrice(e.target.value)} required />
              <button type="button" className="px-3 rounded-xl border border-stone-300" onClick={() => setPrice((p) => Number(p) + step)} aria-label="+">+</button>
            </div>
          </Field>
          <Field label={t('bid.qty')}><input className={inputCls} type="number" step="0.01" min="0.01" max={listing.quantity} value={qty} onChange={(e) => setQty(e.target.value)} required /></Field>
          <Field label={t('listing.delivery')}>
            <select className={inputCls} value={mode} onChange={(e) => setMode(e.target.value)}>
              {Object.entries(DELIVERY_KEY).map(([v, k]) => <option key={v} value={v}>{t(`listing.${k}`)}</option>)}
            </select>
          </Field>
          <Field label={t('bid.deliveryBy')}><input className={inputCls} type="date" value={by} onChange={(e) => setBy(e.target.value)} /></Field>
        </div>
        <Field label={t('bid.note')}><input className={inputCls} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></Field>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-sm text-stone-600">{t('common.total')}: <b className="tabular-nums">{rupees(price * qty)}</b></span>
          <span className="text-xs text-stone-500">{t('bid.walletHint', { balance: rupees(wallet?.balance) })}</span>
        </div>
        <ErrorBox error={error} />
        <div className="flex gap-2">
          <Button type="submit" size="lg" className="flex-1" loading={busy}>{myBid ? t('bid.raise') : t('bid.place')}</Button>
          {myBid && <Button type="button" variant="ghost" onClick={() => rpc('withdraw_bid', { p_bid_id: myBid.id }).then(onPlaced).catch(setError)}>{t('bid.withdraw')}</Button>}
        </div>
      </form>
    </Card>
  )
}

/** Running highest bid over time, with the farmer's minimum price as a reference line. */
function BidChart({ events, minPrice, unit }) {
  const { t } = useTranslation()
  const pts = useMemo(() => {
    let best = 0
    return events.filter((e) => ['placed', 'raised'].includes(e.event)).map((e) => {
      best = Math.max(best, Number(e.price_per_unit))
      return { x: timeAgo(e.created_at), y: best, raw: Number(e.price_per_unit) }
    })
  }, [events])
  if (pts.length < 2) return null
  const data = {
    labels: pts.map((p) => p.x),
    datasets: [
      { label: t('farmer.highestBid'), data: pts.map((p) => p.y), borderColor: C.series1, backgroundColor: C.series1, stepped: true, pointRadius: 4, pointBorderColor: C.surface, pointBorderWidth: 2 },
      { label: t('farmer.minPrice'), data: pts.map(() => Number(minPrice)), borderColor: C.reference, borderDash: [5, 4], borderWidth: 1.5, pointRadius: 0, pointHitRadius: 0 },
    ],
  }
  return (
    <Card className="p-5">
      <h2 className="font-bold">{t('listing.bidHistory')}</h2>
      <p className="text-xs text-stone-500 mb-3">
        <span className="inline-block w-3 h-0.5 align-middle me-1" style={{ background: C.series1 }} />{t('farmer.highestBid')} ·{' '}
        <span className="inline-block w-3 border-t border-dashed align-middle me-1" style={{ borderColor: C.reference }} />{t('farmer.minPrice')} ({rupees(minPrice)}/{unit})
      </p>
      <div className="h-56">
        <Line data={data} options={{ interaction: lineInteraction, scales: baseScales((v) => rupees(v)),
          plugins: { tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${rupees(c.parsed.y)}` } } } }} />
      </div>
    </Card>
  )
}
