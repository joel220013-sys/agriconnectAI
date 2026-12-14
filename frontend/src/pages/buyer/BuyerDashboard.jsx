import { isDemo } from '../../lib/demo'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../context/AuthContext'
import { Badge, Card, Empty, Loading, Stat } from '../../components/ui'
import { num, rupees, timeAgo } from '../../lib/format'
import { cropName } from '../../lib/crops'
import LandDashboardModule from '../../components/land/LandDashboardModule'

export default function BuyerDashboard() {
  const { t } = useTranslation()
  const { profile } = useAuth()
  const [bids, setBids] = useState(null)
  const [deals, setDeals] = useState([])

  const load = async () => {
    const [{ data: b }, { data: d }] = await Promise.all([
      supabase.from('bids').select('*, listings(id, crop_id, unit, highest_bid, status, district, description)').eq('buyer_id', profile.id).eq('status', 'active').order('updated_at', { ascending: false }),
      supabase.from('transactions').select('*').eq('buyer_id', profile.id).order('created_at', { ascending: false }).limit(5),
    ])
    setBids(b || []); setDeals(d || [])
  }
  useEffect(() => {
    load()
    const ch = supabase.channel('buyer-dash')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'bids' }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'transactions' }, load)
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [profile.id])

  if (!bids) return <Loading />
  const w = profile.wallet || {}
  const pending = deals.filter((d) => d.status === 'pending_payment')

  return (
    <div className="space-y-6">
      <section className="buyer-dashboard-hero">
        <p className="dashboard-kicker">{t('app.name')}</p>
        <h1 className="dashboard-heading">{t('buyer.hello', { name: profile.buyer?.business_name || profile.full_name || '' })}</h1>
        <p className="buyer-dashboard-note">{t('buyer.myBids')}</p>
      </section>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label={t('wallet.balance')} value={rupees(w.balance)} />
        <Stat label={t('wallet.held')} value={rupees(w.held)} tone="sky" />
        <Stat label={t('buyer.myBids')} value={num(bids.length)} tone="amber" />
        <Stat label={t('buyer.wonDeals')} value={num(deals.length)} tone="stone" />
      </div>

      {pending.length > 0 && (
        <Link to="/deals" className="block rounded-2xl bg-amber-50 border border-amber-300 p-4 font-semibold text-amber-900">
           {t('deal.status_pending_payment')}: {pending.map((d) => `${d.receipt_no} (${rupees(d.total_amount)})`).join(', ')} →
        </Link>
      )}

      <div className="flex gap-3">
        <Link to="/browse" className="flex-1 flex items-center justify-between gap-3 rounded-3xl text-white p-6 font-heading font-extrabold text-xl shadow-lg shadow-green-900/20 transition hover:-translate-y-0.5" style={{ background: 'var(--grad-primary)' }}>{t('buyer.find')}<span aria-hidden="true">→</span></Link>
        <Link to="/wallet" className="flex-1 flex items-center justify-between gap-3 rounded-3xl bg-white border border-stone-200 p-6 font-heading font-extrabold text-xl text-stone-900 shadow-sm transition hover:-translate-y-0.5 hover:border-green-400">{t('wallet.add')}<span aria-hidden="true" className="text-green-600">+</span></Link>
      </div>

      <section>
        <h2 className="text-xl font-extrabold text-stone-950 mb-4">{t('buyer.myBids')}</h2>
        {bids.length === 0 ? <Card><Empty>{t('common.none')}</Empty></Card> : (
          <Card className="divide-y divide-stone-100">
            {bids.map((b) => {
              const l = b.listings
              const leading = Number(l.highest_bid) <= Number(b.price_per_unit)
              return (
                <Link key={b.id} to={`/listing/${l.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-stone-50">
                  <div>
                    <div className="font-semibold">{cropName(l.crop_id)} · {num(b.quantity)} {t(`common.${l.unit}`)}{isDemo(l) && ` · ${t('listing.demoBadge')}`}</div>
                    <div className="text-xs text-stone-500">{l.district} · {timeAgo(b.updated_at)}</div>
                  </div>
                  <div className="text-end">
                    <div className="font-bold tabular-nums">{rupees(b.price_per_unit)}</div>
                    <Badge tone={leading ? 'green' : 'amber'}>{leading ? t('bid.leading') : t('bid.outbid')}</Badge>
                  </div>
                </Link>
              )
            })}
          </Card>
        )}
      </section>

      <LandDashboardModule defaultView="searcher" />
    </div>
  )
}
