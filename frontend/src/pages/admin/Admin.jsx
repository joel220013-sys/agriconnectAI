import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { supabase, rpc } from '../../lib/supabase'
import { Badge, Button, Card, ErrorBox, PageTitle, Stat } from '../../components/ui'
import { cropEmoji, dateTime, num, rupees, timeAgo } from '../../lib/format'

const TABS = ['overview', 'users', 'listings', 'bids', 'transactions', 'orders']
const ORDER_FLOW = ['placed', 'confirmed', 'shipped', 'delivered']

/** Deliverable 13 — manage users, listings, bids, transactions and orders. */
export default function Admin() {
  const { t } = useTranslation()
  const [tab, setTab] = useState('overview')
  const [error, setError] = useState(null)
  const [tick, setTick] = useState(0)
  const act = async (fn, args) => { setError(null); try { await rpc(fn, args); setTick((x) => x + 1) } catch (e) { setError(e) } }

  return (
    <div className="space-y-4">
      <PageTitle>🛡️ {t('admin.title')}</PageTitle>
      <div className="flex gap-2 overflow-x-auto">
        {TABS.map((k) => (
          <button key={k} onClick={() => setTab(k)} className={`px-4 py-2 rounded-xl font-semibold whitespace-nowrap ${tab === k ? 'bg-green-700 text-white' : 'bg-white border border-stone-200'}`}>{t(`admin.${k}`)}</button>
        ))}
      </div>
      <ErrorBox error={error} />
      {tab === 'overview' && <Overview tick={tick} />}
      {tab === 'users' && <Users act={act} tick={tick} />}
      {tab === 'listings' && <Listings act={act} tick={tick} />}
      {tab === 'bids' && <Bids />}
      {tab === 'transactions' && <Transactions act={act} tick={tick} />}
      {tab === 'orders' && <Orders act={act} tick={tick} />}
    </div>
  )
}

function Overview({ tick }) {
  const { t } = useTranslation()
  const [s, setS] = useState(null)
  useEffect(() => { rpc('admin_stats').then(setS) }, [tick])
  if (!s) return null
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      <Stat icon="👨‍🌾" label={t('admin.farmers')} value={num(s.farmers)} />
      <Stat icon="🏪" label={t('admin.buyers')} value={num(s.buyers)} tone="sky" />
      <Stat icon="⏳" label={t('admin.pending')} value={num(s.pending_verifications)} tone="amber" />
      <Stat icon="📦" label={t('farmer.activeListings')} value={num(s.active_listings)} sub={`${num(s.sold_listings)} ${t('listing.status_sold')}`} />
      <Stat icon="📊" label={t('admin.bids')} value={num(s.bids_total)} tone="sky" />
      <Stat icon="🤝" label={t('admin.transactions')} value={num(s.transactions)} />
      <Stat icon="💰" label={t('admin.tradeValue')} value={rupees(s.trade_value)} tone="green" />
      <Stat icon="🔒" label={t('admin.escrow')} value={rupees(s.escrow_held)} tone="stone" />
      <Stat icon="💳" label={t('wallet.balance')} value={rupees(s.wallet_balances)} tone="stone" />
      <Stat icon="⭐" label={t('admin.pointsIssued')} value={num(s.points_issued)} tone="amber" />
      <Stat icon="🛒" label={t('admin.orders')} value={num(s.orders)} />
    </div>
  )
}

function Table({ head, children }) {
  return (
    <Card className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-xs text-stone-500 uppercase"><tr>{head.map((h, i) => <th key={i} className="text-start px-4 py-2">{h}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </Card>
  )
}
const Td = ({ children, className = '' }) => <td className={`px-4 py-2 border-t border-stone-100 ${className}`}>{children}</td>

function Users({ act, tick }) {
  const { t } = useTranslation()
  const [rows, setRows] = useState([])
  useEffect(() => {
    Promise.all([supabase.from('profiles').select('*').order('created_at', { ascending: false }).limit(200), supabase.from('buyer_profiles').select('*')])
      .then(([p, b]) => {
        const bm = Object.fromEntries((b.data || []).map((x) => [x.id, x]))
        setRows((p.data || []).map((x) => ({ ...x, buyer: bm[x.id] })))
      })
  }, [tick])
  return (
    <Table head={[t('auth.name'), t('admin.role'), t('profile.district'), t('profile.verification'), t('common.date'), '']}>
      {rows.map((u) => (
        <tr key={u.id}>
          <Td><b>{u.full_name || '—'}</b>{u.buyer?.business_name && <div className="text-xs text-stone-500">{u.buyer.business_name} {u.buyer.gstin}</div>}</Td>
          <Td><Badge tone={u.role === 'admin' ? 'violet' : u.role === 'buyer' ? 'sky' : 'green'}>{u.role}</Badge> {u.is_suspended && <Badge tone="red">suspended</Badge>}</Td>
          <Td>{[u.district, u.state].filter(Boolean).join(', ')}</Td>
          <Td>{u.buyer && <Badge tone={u.buyer.verification === 'approved' ? 'green' : u.buyer.verification === 'pending' ? 'amber' : 'stone'}>{u.buyer.verification}</Badge>}</Td>
          <Td>{timeAgo(u.created_at)}</Td>
          <Td className="whitespace-nowrap">
            {u.buyer && u.buyer.verification !== 'approved' && <Button size="sm" onClick={() => act('admin_set_buyer_verification', { p_buyer_id: u.id, p_status: 'approved' })}>{t('admin.approve')}</Button>}{' '}
            {u.buyer?.verification === 'pending' && <Button size="sm" variant="ghost" onClick={() => act('admin_set_buyer_verification', { p_buyer_id: u.id, p_status: 'rejected' })}>{t('admin.rejectV')}</Button>}{' '}
            {u.role !== 'admin' && <Button size="sm" variant={u.is_suspended ? 'secondary' : 'ghost'} onClick={() => act('admin_set_suspended', { p_user_id: u.id, p_suspended: !u.is_suspended })}>{u.is_suspended ? t('admin.unsuspend') : t('admin.suspend')}</Button>}
          </Td>
        </tr>
      ))}
    </Table>
  )
}

function Listings({ act, tick }) {
  const { t } = useTranslation()
  const [rows, setRows] = useState([])
  useEffect(() => { supabase.from('listings').select('*').order('created_at', { ascending: false }).limit(200).then(({ data }) => setRows(data || [])) }, [tick])
  return (
    <Table head={[t('listing.crop'), t('common.quantity'), t('farmer.minPrice'), t('farmer.highestBid'), t('common.status'), '']}>
      {rows.map((l) => (
        <tr key={l.id}>
          <Td><Link className="font-semibold text-green-800" to={`/listing/${l.id}`}>{cropEmoji(l.crop_id)} {t(`crops.${l.crop_id}`)}</Link><div className="text-xs text-stone-500">{l.district} · {timeAgo(l.created_at)}</div></Td>
          <Td>{num(l.quantity)} {l.unit}</Td><Td>{rupees(l.min_price)}</Td><Td>{rupees(l.highest_bid)} ({l.bid_count})</Td>
          <Td><Badge tone={l.status === 'active' ? 'green' : 'stone'}>{l.status}</Badge></Td>
          <Td>{l.status === 'active' && <Button size="sm" variant="ghost" onClick={() => window.confirm(t('listing.confirmCancel')) && act('cancel_listing', { p_listing_id: l.id })}>{t('listing.cancelListing')}</Button>}</Td>
        </tr>
      ))}
    </Table>
  )
}

function Bids() {
  const { t } = useTranslation()
  const [rows, setRows] = useState([])
  useEffect(() => {
    const load = () => supabase.from('bid_events').select('*').order('created_at', { ascending: false }).limit(100).then(({ data }) => setRows(data || []))
    load()
    const ch = supabase.channel('admin-bids').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'bid_events' }, load).subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [])
  return (
    <Table head={[t('common.date'), t('listing.crop'), 'Event', t('common.price'), t('common.quantity')]}>
      {rows.map((e) => (
        <tr key={e.id}>
          <Td>{dateTime(e.created_at)}</Td><Td><Link className="text-green-800" to={`/listing/${e.listing_id}`}>{cropEmoji(e.crop_id)} {t(`crops.${e.crop_id}`)}</Link></Td>
          <Td><Badge tone={e.event === 'accepted' ? 'green' : e.event === 'raised' ? 'sky' : 'stone'}>{e.event}</Badge></Td>
          <Td className="tabular-nums">{rupees(e.price_per_unit)}</Td><Td className="tabular-nums">{num(e.quantity)}</Td>
        </tr>
      ))}
    </Table>
  )
}

function Transactions({ act, tick }) {
  const { t } = useTranslation()
  const [rows, setRows] = useState([])
  useEffect(() => { supabase.from('transactions').select('*').order('created_at', { ascending: false }).limit(200).then(({ data }) => setRows(data || [])) }, [tick])
  return (
    <Table head={[t('deal.receipt'), t('listing.crop'), t('common.amount'), t('common.status'), 'Payout', '']}>
      {rows.map((d) => (
        <tr key={d.id}>
          <Td><b>{d.receipt_no}</b><div className="text-xs text-stone-500">{dateTime(d.created_at)}</div></Td>
          <Td>{cropEmoji(d.crop_id)} {t(`crops.${d.crop_id}`)} · {num(d.quantity)} {d.unit}</Td>
          <Td className="tabular-nums font-semibold">{rupees(d.total_amount)}</Td>
          <Td><Badge>{t(`deal.status_${d.status}`)}</Badge></Td><Td><Badge tone="violet">{d.payout_status}</Badge></Td>
          <Td>{['pending_payment', 'paid'].includes(d.status) && <Button size="sm" variant="ghost" onClick={() => act('cancel_transaction', { p_transaction_id: d.id, p_reason: 'Cancelled by admin' })}>{t('deal.cancel')}</Button>}</Td>
        </tr>
      ))}
    </Table>
  )
}

function Orders({ act, tick }) {
  const { t } = useTranslation()
  const [rows, setRows] = useState([])
  useEffect(() => { supabase.from('orders').select('*, order_items(quantity, products(name))').order('created_at', { ascending: false }).limit(200).then(({ data }) => setRows(data || [])) }, [tick])
  return (
    <Table head={['Order', t('store.cart'), t('store.payable'), t('common.status'), t('admin.setStatus')]}>
      {rows.map((o) => {
        const next = ORDER_FLOW[ORDER_FLOW.indexOf(o.status) + 1]
        return (
          <tr key={o.id}>
            <Td><b>{o.order_no}</b><div className="text-xs text-stone-500">{dateTime(o.created_at)}</div></Td>
            <Td className="text-xs">{o.order_items.map((i) => `${i.products?.name} × ${i.quantity}`).join(', ')}</Td>
            <Td className="tabular-nums">{rupees(o.total, 2)}</Td>
            <Td><Badge>{t(`order.status_${o.status}`)}</Badge></Td>
            <Td className="whitespace-nowrap">
              {next && <Button size="sm" onClick={() => act('admin_update_order_status', { p_order_id: o.id, p_status: next, p_note: null })}>→ {t(`order.status_${next}`)}</Button>}{' '}
              {['placed', 'confirmed'].includes(o.status) && <Button size="sm" variant="ghost" onClick={() => act('admin_update_order_status', { p_order_id: o.id, p_status: 'cancelled', p_note: 'Cancelled by admin' })}>✖</Button>}
            </Td>
          </tr>
        )
      })}
    </Table>
  )
}
