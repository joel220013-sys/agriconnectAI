import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { tLedgerReason } from '../../lib/dbText'
import { supabase, rpc } from '../../lib/supabase'
import { useAuth } from '../../context/AuthContext'
import { Badge, Button, Card, Empty, Loading, Stat } from '../../components/ui'
import ListingCard from '../../components/ListingCard'
import SpeakButton from '../../components/SpeakButton'
import { cropName } from '../../lib/crops'
import { dateTime, num, rupees, timeAgo } from '../../lib/format'
import LandDashboardModule from '../../components/land/LandDashboardModule'

const TX_TONE = { pending_payment: 'amber', paid: 'sky', completed: 'green', cancelled: 'stone' }

export default function FarmerDashboard() {
  const { t } = useTranslation()
  const { profile, refreshProfile } = useAuth()
  const [listings, setListings] = useState(null)
  const [txns, setTxns] = useState([])
  const [earned, setEarned] = useState(0)
  const [ledger, setLedger] = useState([])
  const [flashId, setFlashId] = useState(null)
  const [checkin, setCheckin] = useState(null)

  const load = async () => {
    const [{ data: ls }, { data: tx }, { data: lg }] = await Promise.all([
      supabase.from('listings').select('*').eq('farmer_id', profile.id).order('created_at', { ascending: false }),
      supabase.from('transactions').select('id,receipt_no,crop_id,quantity,unit,total_amount,status,created_at,listing_id')
        .eq('farmer_id', profile.id).order('created_at', { ascending: false }),
      supabase.from('reward_ledger').select('*').order('created_at', { ascending: false }).limit(5),
    ])
    setListings(ls || [])
    const allTx = tx || []
    setTxns(allTx.slice(0, 5))
    setEarned(allTx.filter((x) => ['paid', 'completed'].includes(x.status)).reduce((s, x) => s + Number(x.total_amount), 0))
    setLedger(lg || [])
  }

  useEffect(() => {
    load()
    // live: bid counts / highest bid update on my listings
    const ch = supabase.channel('my-listings')
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'listings', filter: `farmer_id=eq.${profile.id}` }, (p) => {
        setListings((xs) => xs?.map((l) => (l.id === p.new.id ? p.new : l)))
        setFlashId(p.new.id); setTimeout(() => setFlashId(null), 2000)
      })
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [profile.id])

  const doCheckin = async () => {
    const pts = await rpc('claim_daily_checkin')
    setCheckin(pts > 0 ? `+${pts}` : 'done')
    refreshProfile(); load()
  }

  if (!listings) return <Loading />
  const active = listings.filter((l) => l.status === 'active')
  const liveBids = active.reduce((s, l) => s + l.bid_count, 0)

  return (
    <div className="space-y-6">
      <section className="farmer-dashboard-hero">
        <div className="farmer-dashboard-copy">
          <p className="dashboard-kicker">{t('app.name')}</p>
          <h1 className="dashboard-heading">{t('farmer.hello', { name: profile.full_name || '' })}</h1>
        </div>
        <div className="farmer-dashboard-actions">
          <SpeakButton label={t('voice.hearSummary')} text={() => t('voice.farmerSummary', {
            name: profile.full_name || '', active: active.length, bids: liveBids, earned: rupees(earned), points: num(profile.farmer?.reward_points) })} />
          <Button variant="amber" size="sm" onClick={doCheckin} disabled={!!checkin}>{checkin ? `${t('farmer.checkedIn')}` : `${t('farmer.checkin')}`}</Button>
        </div>
      </section>

      {!profile.profile_completed && (
        <Link to="/profile" className="block rounded-2xl bg-amber-50 border border-amber-200 px-5 py-4 text-amber-900 font-semibold hover:border-amber-300">{t('profile.complete', { points: 100 })} →</Link>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label={t('farmer.activeListings')} value={num(active.length)} />
        <Stat label={t('farmer.liveBids')} value={num(liveBids)} tone="sky" />
        <Stat label={t('farmer.earned')} value={rupees(earned)} tone="green" />
        <Stat label={t('farmer.points')} value={num(profile.farmer?.reward_points)} tone="amber" />
      </div>

      <Link to="/sell" className="group relative overflow-hidden flex items-center justify-between gap-4 rounded-3xl p-6 sm:p-7 text-white shadow-lg shadow-green-900/20 transition hover:-translate-y-0.5" style={{ background: 'var(--grad-primary)' }}>
        <div>
          <div className="font-heading text-2xl sm:text-3xl font-extrabold tracking-tight">{t('farmer.sellNow')}</div>
          <div className="mt-1 text-green-50/90 font-medium">{t('farmer.sellNowSub')}</div>
        </div>
        <span className="grid place-items-center w-14 h-14 shrink-0 rounded-2xl bg-white/15 text-2xl font-bold transition group-hover:translate-x-1 rtl:group-hover:-translate-x-1" aria-hidden="true">→</span>
      </Link>

      <section>
        <h2 className="text-xl font-extrabold text-stone-950 mb-4">{t('nav.myListings')}</h2>
        {listings.length === 0
          ? <Card><Empty>{t('farmer.noListings')}</Empty></Card>
          : <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">{listings.map((l) => <ListingCard key={l.id} l={l} flash={flashId === l.id} />)}</div>}
      </section>
      <section>
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-xl font-extrabold text-stone-950">{t('farmer.recentTransactions')}</h2>
          {txns.length > 0 && <Link to="/deals" className="text-sm font-semibold text-green-800 hover:underline">{t('common.seeAll')}</Link>}
        </div>
        {txns.length === 0 ? (
          <Card><Empty>{t('farmer.noTransactions')}</Empty></Card>
        ) : (
          <Card className="divide-y divide-stone-100">
            {txns.map((d) => (
              <Link key={d.id} to="/deals" className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-stone-50">
                <div className="min-w-0">
                  <div className="font-semibold text-stone-900">{cropName(d.crop_id)} · {num(d.quantity)} {t(`common.${d.unit}`)}</div>
                  <div className="ref text-xs text-stone-500">{d.receipt_no} · {dateTime(d.created_at)}</div>
                </div>
                <div className="text-end shrink-0">
                  <div className="font-bold tabular-nums text-stone-900">{rupees(d.total_amount)}</div>
                  <Badge tone={TX_TONE[d.status]}>{t(`deal.status_${d.status}`)}</Badge>
                </div>
              </Link>
            ))}
          </Card>
        )}
      </section>

      {ledger.length > 0 && (
        <section>
          <h2 className="text-xl font-extrabold text-stone-950 mb-4">{t('farmer.recentActivity')}</h2>
          <Card className="divide-y divide-stone-100">
            {ledger.map((r) => (
              <div key={r.id} className="px-4 py-3 flex justify-between gap-3">
                <span>{tLedgerReason(r.reason)} <span className="text-xs text-stone-400">{timeAgo(r.created_at)}</span></span>
                <b className={`tabular-nums ${r.points > 0 ? 'text-green-700' : 'text-red-600'}`}>{r.points > 0 ? '+' : ''}{r.points}</b>
              </div>
            ))}
          </Card>
        </section>
      )}

      <LandDashboardModule defaultView="owner" />
    </div>
  )
}
