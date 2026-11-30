import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { supabase, rpc, unwrap } from '../../lib/supabase'
import { Badge, Button, Card, ErrorBox, Field, inputCls, PageTitle, Stat, Success } from '../../components/ui'
import { dateTime, num, rupees, timeAgo } from '../../lib/format'
import { cropName } from '../../lib/crops'
import { tCompanyName, tOfferTitle, tProductName, tStateName, tUnitLabel } from '../../lib/dbText'
import FakeBidDetectionPanel from '../../components/admin/FakeBidDetectionPanel'
import AdminLandPanel from '../../components/admin/AdminLandPanel'

const TABS = ['overview', 'users', 'listings', 'bids', 'fakeBids', 'land', 'transactions', 'orders', 'catalog']
const ORDER_FLOW = ['placed', 'confirmed', 'shipped', 'delivered']
const CATS = ['seeds', 'fertilizer', 'pesticide', 'tools', 'equipment', 'irrigation']

/** Deliverable 13 — manage users, listings, bids, transactions, orders, and store/offers. */
export default function Admin() {
  const { t } = useTranslation()
  const [tab, setTab] = useState('overview')
  const [error, setError] = useState(null)
  const [msg, setMsg] = useState(null)
  const [tick, setTick] = useState(0)
  const act = async (fn, args) => {
    setError(null); setMsg(null)
    try { await rpc(fn, args); setTick((x) => x + 1); setMsg(t('common.saved')) } catch (e) { setError(e) }
  }

  return (
    <div className="space-y-4">
      <PageTitle>{t('admin.title')}</PageTitle>
      <div className="flex gap-2 overflow-x-auto pb-1">
        {TABS.map((k) => (
          <button key={k} onClick={() => setTab(k)}
            className={`px-4 py-2 rounded-xl font-semibold whitespace-nowrap ${tab === k ? 'bg-green-800 text-white' : 'bg-white border border-stone-200 text-stone-700 hover:bg-stone-50'}`}>
            {t(`admin.${k}`)}
          </button>
        ))}
      </div>
      <Success>{msg}</Success>
      <ErrorBox error={error} />
      {tab === 'overview' && <Overview tick={tick} onError={setError} />}
      {tab === 'users' && <Users act={act} tick={tick} onError={setError} />}
      {tab === 'listings' && <Listings act={act} tick={tick} onError={setError} />}
      {tab === 'bids' && <Bids onError={setError} />}
      {tab === 'fakeBids' && <FakeBidDetectionPanel onError={setError} />}
      {tab === 'land' && <AdminLandPanel onError={setError} />}
      {tab === 'transactions' && <Transactions act={act} tick={tick} onError={setError} />}
      {tab === 'orders' && <Orders act={act} tick={tick} onError={setError} />}
      {tab === 'catalog' && <Catalog tick={tick} onDone={() => { setTick((x) => x + 1); setMsg(t('common.saved')) }} onError={setError} />}
    </div>
  )
}

function Overview({ tick, onError }) {
  const { t } = useTranslation()
  const [s, setS] = useState(null)
  useEffect(() => { rpc('admin_stats').then(setS).catch(onError) }, [tick, onError])
  if (!s) return null
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      <Stat label={t('admin.farmers')} value={num(s.farmers)} />
      <Stat label={t('admin.buyers')} value={num(s.buyers)} tone="sky" />
      <Stat label={t('admin.pending')} value={num(s.pending_verifications)} tone="amber" />
      <Stat label={t('farmer.activeListings')} value={num(s.active_listings)} sub={`${num(s.sold_listings)} ${t('listing.status_sold')}`} />
      <Stat label={t('admin.bids')} value={num(s.bids_total)} tone="sky" />
      <Stat label={t('admin.transactions')} value={num(s.transactions)} />
      <Stat label={t('admin.tradeValue')} value={rupees(s.trade_value)} tone="green" />
      <Stat label={t('admin.escrow')} value={rupees(s.escrow_held)} tone="stone" />
      <Stat label={t('wallet.balance')} value={rupees(s.wallet_balances)} tone="stone" />
      <Stat label={t('admin.pointsIssued')} value={num(s.points_issued)} tone="amber" />
      <Stat label={t('admin.orders')} value={num(s.orders)} />
    </div>
  )
}

function Table({ head, children }) {
  return (
    <Card className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-xs text-stone-500"><tr>{head.map((h, i) => <th key={i} className="text-start px-4 py-2">{h}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </Card>
  )
}
const Td = ({ children, className = '' }) => <td className={`px-4 py-2 border-t border-stone-100 ${className}`}>{children}</td>

function Users({ act, tick, onError }) {
  const { t } = useTranslation()
  const [rows, setRows] = useState([])
  useEffect(() => {
    Promise.all([
      supabase.from('profiles').select('*').order('created_at', { ascending: false }).limit(200),
      supabase.from('buyer_profiles').select('*'),
    ]).then(([p, b]) => {
      if (p.error) throw p.error
      if (b.error) throw b.error
      const bm = Object.fromEntries((b.data || []).map((x) => [x.id, x]))
      setRows((p.data || []).map((x) => ({ ...x, buyer: bm[x.id] })))
    }).catch(onError)
  }, [tick, onError])
  return (
    <Table head={[t('auth.name'), t('admin.role'), t('profile.district'), t('profile.verification'), t('common.date'), '']}>
      {rows.map((u) => (
        <tr key={u.id}>
          <Td><b>{u.full_name || '—'}</b>{u.buyer?.business_name && <div className="text-xs text-stone-500">{u.buyer.business_name} <span className="ref">{u.buyer.gstin}</span></div>}</Td>
          <Td><Badge tone={u.role === 'admin' ? 'stone' : u.role === 'buyer' ? 'sky' : 'green'}>{t(u.role === 'admin' ? 'nav.admin' : `auth.${u.role}`)}</Badge> {u.is_suspended && <Badge tone="red">{t('admin.suspended')}</Badge>}</Td>
          <Td>{[u.district, tStateName(u.state)].filter(Boolean).join(', ')}</Td>
          <Td>{u.buyer && <Badge tone={u.buyer.verification === 'approved' ? 'green' : u.buyer.verification === 'pending' ? 'amber' : 'stone'}>{t(`admin.verify_${u.buyer.verification}`, { defaultValue: u.buyer.verification })}</Badge>}</Td>
          <Td className="ref text-xs">{timeAgo(u.created_at)}</Td>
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

function Listings({ act, tick, onError }) {
  const { t } = useTranslation()
  const [rows, setRows] = useState([])
  useEffect(() => {
    supabase.from('listings').select('*').order('created_at', { ascending: false }).limit(200)
      .then(({ data, error }) => { if (error) throw error; setRows(data || []) }).catch(onError)
  }, [tick, onError])
  return (
    <Table head={[t('listing.crop'), t('common.quantity'), t('farmer.minPrice'), t('farmer.highestBid'), t('common.status'), '']}>
      {rows.map((l) => (
        <tr key={l.id}>
          <Td><Link className="font-semibold text-green-800" to={`/listing/${l.id}`}>{cropName(l.crop_id)}</Link><div className="text-xs text-stone-500">{l.district} · {timeAgo(l.created_at)}</div></Td>
          <Td className="tabular-nums">{num(l.quantity)} {l.unit}</Td><Td className="tabular-nums">{rupees(l.min_price)}</Td><Td className="tabular-nums">{rupees(l.highest_bid)} ({l.bid_count})</Td>
          <Td><Badge tone={l.status === 'active' ? 'green' : 'stone'}>{l.status}</Badge></Td>
          <Td>{l.status === 'active' && <Button size="sm" variant="ghost" onClick={() => window.confirm(t('listing.confirmCancel')) && act('cancel_listing', { p_listing_id: l.id })}>{t('listing.cancelListing')}</Button>}</Td>
        </tr>
      ))}
    </Table>
  )
}

function Bids({ onError }) {
  const { t } = useTranslation()
  const [active, setActive] = useState([])
  const [events, setEvents] = useState([])
  const [names, setNames] = useState({})

  const load = useCallback(() => {
    Promise.all([
      supabase.from('bids').select('*, listings(crop_id, unit)').eq('status', 'active').order('updated_at', { ascending: false }).limit(50),
      supabase.from('bid_events').select('*').order('created_at', { ascending: false }).limit(100),
    ]).then(async ([b, e]) => {
      if (b.error) throw b.error
      if (e.error) throw e.error
      const bRows = b.data || []
      setActive(bRows)
      setEvents(e.data || [])
      const ids = [...new Set(bRows.map((x) => x.buyer_id).filter(Boolean))]
      if (ids.length) {
        const { data: ps } = await supabase.from('profiles').select('id, full_name').in('id', ids)
        setNames(Object.fromEntries((ps || []).map((p) => [p.id, p.full_name])))
      }
    }).catch(onError)
  }, [onError])

  useEffect(() => {
    load()
    const ch = supabase.channel('admin-bids')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'bid_events' }, load)
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [load])

  return (
    <div className="space-y-5">
      <section className="space-y-2">
        <h2 className="font-bold text-stone-900">{t('admin.activeBids')}</h2>
        <Table head={[t('listing.crop'), t('deal.buyer'), t('common.price'), t('common.quantity'), t('common.total'), t('common.date')]}>
          {active.map((b) => (
            <tr key={b.id}>
              <Td><Link className="font-semibold text-green-800" to={`/listing/${b.listing_id}`}>{cropName(b.listings?.crop_id)}</Link></Td>
              <Td>{names[b.buyer_id] || '—'}</Td>
              <Td className="tabular-nums font-semibold">{rupees(b.price_per_unit)}/{b.listings?.unit}</Td>
              <Td className="tabular-nums">{num(b.quantity)}</Td>
              <Td className="tabular-nums">{rupees(b.total_amount)}</Td>
              <Td className="ref text-xs">{dateTime(b.updated_at)}</Td>
            </tr>
          ))}
        </Table>
      </section>

      <section className="space-y-2">
        <h2 className="font-bold text-stone-900">{t('admin.bidHistory')}</h2>
        <Table head={[t('common.date'), t('listing.crop'), 'Event', t('common.price'), t('common.quantity')]}>
          {events.map((e) => (
            <tr key={e.id}>
              <Td className="ref text-xs">{dateTime(e.created_at)}</Td>
              <Td><Link className="text-green-800" to={`/listing/${e.listing_id}`}>{cropName(e.crop_id)}</Link></Td>
              <Td><Badge tone={e.event === 'accepted' ? 'green' : e.event === 'raised' ? 'sky' : 'stone'}>{e.event}</Badge></Td>
              <Td className="tabular-nums">{rupees(e.price_per_unit)}</Td><Td className="tabular-nums">{num(e.quantity)}</Td>
            </tr>
          ))}
        </Table>
      </section>
    </div>
  )
}

function Transactions({ act, tick, onError }) {
  const { t } = useTranslation()
  const [rows, setRows] = useState([])
  useEffect(() => {
    supabase.from('transactions').select('*').order('created_at', { ascending: false }).limit(200)
      .then(({ data, error }) => { if (error) throw error; setRows(data || []) }).catch(onError)
  }, [tick, onError])
  return (
    <Table head={[t('deal.receipt'), t('listing.crop'), t('common.amount'), t('common.status'), 'Payout', '']}>
      {rows.map((d) => (
        <tr key={d.id}>
          <Td><b className="ref">{d.receipt_no}</b><div className="ref text-xs text-stone-500">{dateTime(d.created_at)}</div></Td>
          <Td>{cropName(d.crop_id)} · {num(d.quantity)} {d.unit}</Td>
          <Td className="tabular-nums font-semibold">{rupees(d.total_amount)}</Td>
          <Td><Badge>{t(`deal.status_${d.status}`)}</Badge></Td><Td><Badge tone="stone">{d.payout_status}</Badge></Td>
          <Td>{['pending_payment', 'paid'].includes(d.status) && <Button size="sm" variant="ghost" onClick={() => act('cancel_transaction', { p_transaction_id: d.id, p_reason: 'Cancelled by admin' })}>{t('deal.cancel')}</Button>}</Td>
        </tr>
      ))}
    </Table>
  )
}

function Orders({ act, tick, onError }) {
  const { t } = useTranslation()
  const [rows, setRows] = useState([])
  useEffect(() => {
    supabase.from('orders').select('*, order_items(quantity, products(name))').order('created_at', { ascending: false }).limit(200)
      .then(({ data, error }) => { if (error) throw error; setRows(data || []) }).catch(onError)
  }, [tick, onError])
  return (
    <Table head={[t('admin.orderCol'), t('store.cart'), t('store.payable'), t('common.status'), t('admin.setStatus')]}>
      {rows.map((o) => {
        const next = ORDER_FLOW[ORDER_FLOW.indexOf(o.status) + 1]
        return (
          <tr key={o.id}>
            <Td><b className="ref">{o.order_no}</b><div className="ref text-xs text-stone-500">{dateTime(o.created_at)}</div></Td>
            <Td className="text-xs">{o.order_items.map((i) => `${tProductName(i.products?.name)} × ${i.quantity}`).join(', ')}</Td>
            <Td className="tabular-nums">{rupees(o.total, 2)}</Td>
            <Td><Badge>{t(`order.status_${o.status}`)}</Badge></Td>
            <Td className="whitespace-nowrap">
              {next && <Button size="sm" onClick={() => act('admin_update_order_status', { p_order_id: o.id, p_status: next, p_note: null })}>→ {t(`order.status_${next}`)}</Button>}{' '}
              {['placed', 'confirmed'].includes(o.status) && (
                <Button size="sm" variant="ghost"
                  onClick={() => window.confirm(t('admin.confirmCancelOrder')) && act('admin_update_order_status', { p_order_id: o.id, p_status: 'cancelled', p_note: 'Cancelled by admin' })}>
                  {t('store.cancelOrder')}
                </Button>
              )}
            </Td>
          </tr>
        )
      })}
    </Table>
  )
}

function Catalog({ tick, onDone, onError }) {
  const { t } = useTranslation()
  const [companies, setCompanies] = useState([])
  const [products, setProducts] = useState([])
  const [offers, setOffers] = useState([])
  const [pForm, setPForm] = useState({ company_id: '', category: 'seeds', name: '', unit_label: '1 kg', mrp: '', farmer_price: '', stock: '50' })
  const [oForm, setOForm] = useState({ company_id: '', category: '', title: '', discount_percent: '10', max_discount: '500', points_cost: '100' })
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    Promise.all([
      supabase.from('companies').select('id, name').order('name'),
      supabase.from('products').select('*, companies(name)').order('created_at', { ascending: false }),
      supabase.from('offers').select('*, companies(name)').order('created_at', { ascending: false }),
    ]).then(([c, p, o]) => {
      if (c.error) throw c.error; if (p.error) throw p.error; if (o.error) throw o.error
      setCompanies(c.data || []); setProducts(p.data || []); setOffers(o.data || [])
      if (c.data?.length) {
        setPForm((f) => (f.company_id ? f : { ...f, company_id: c.data[0].id }))
        setOForm((f) => (f.company_id ? f : { ...f, company_id: c.data[0].id }))
      }
    }).catch(onError)
  }, [tick, onError])

  const addProduct = async (e) => {
    e.preventDefault(); setBusy(true)
    try {
      unwrap(await supabase.from('products').insert({
        company_id: pForm.company_id || null, category: pForm.category, name: pForm.name.trim(),
        unit_label: pForm.unit_label.trim(), mrp: Number(pForm.mrp), farmer_price: Number(pForm.farmer_price),
        stock: Number(pForm.stock), active: true,
      }))
      setPForm((f) => ({ ...f, name: '', mrp: '', farmer_price: '' }))
      onDone()
    } catch (err) { onError(err) } finally { setBusy(false) }
  }

  const addOffer = async (e) => {
    e.preventDefault(); setBusy(true)
    try {
      unwrap(await supabase.from('offers').insert({
        company_id: oForm.company_id || null, category: oForm.category || null, title: oForm.title.trim(),
        discount_percent: Number(oForm.discount_percent), max_discount: oForm.max_discount ? Number(oForm.max_discount) : null,
        points_cost: Number(oForm.points_cost), active: true,
      }))
      setOForm((f) => ({ ...f, title: '' }))
      onDone()
    } catch (err) { onError(err) } finally { setBusy(false) }
  }

  const toggleActive = async (table, row) => {
    try {
      unwrap(await supabase.from(table).update({ active: !row.active }).eq('id', row.id))
      onDone()
    } catch (err) { onError(err) }
  }

  return (
    <div className="space-y-6">
      <div className="grid lg:grid-cols-2 gap-4">
        <Card className="p-5">
          <h2 className="font-bold text-stone-900 mb-3">{t('admin.addProduct')}</h2>
          <form onSubmit={addProduct} className="grid sm:grid-cols-2 gap-3">
            <Field label={t('admin.company')}>
              <select className={inputCls} value={pForm.company_id} onChange={(e) => setPForm({ ...pForm, company_id: e.target.value })}>
                {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
            <Field label={t('admin.category')}>
              <select className={inputCls} value={pForm.category} onChange={(e) => setPForm({ ...pForm, category: e.target.value })}>
                {CATS.map((c) => <option key={c} value={c}>{t(`store.cat_${c}`)}</option>)}
              </select>
            </Field>
            <Field label={t('admin.productName')}><input className={inputCls} value={pForm.name} onChange={(e) => setPForm({ ...pForm, name: e.target.value })} required /></Field>
            <Field label={t('admin.unitLabel')}><input className={inputCls} value={pForm.unit_label} onChange={(e) => setPForm({ ...pForm, unit_label: e.target.value })} required /></Field>
            <Field label={t('admin.mrp')}><input className={inputCls} type="number" min="1" step="0.01" value={pForm.mrp} onChange={(e) => setPForm({ ...pForm, mrp: e.target.value })} required /></Field>
            <Field label={t('admin.farmerPrice')}><input className={inputCls} type="number" min="1" step="0.01" max={pForm.mrp || undefined} value={pForm.farmer_price} onChange={(e) => setPForm({ ...pForm, farmer_price: e.target.value })} required /></Field>
            <Field label={t('admin.stock')}><input className={inputCls} type="number" min="0" value={pForm.stock} onChange={(e) => setPForm({ ...pForm, stock: e.target.value })} required /></Field>
            <div className="flex items-end"><Button type="submit" className="w-full" loading={busy}>{t('admin.addProduct')}</Button></div>
          </form>
        </Card>

        <Card className="p-5">
          <h2 className="font-bold text-stone-900 mb-3">{t('admin.addOffer')}</h2>
          <form onSubmit={addOffer} className="grid sm:grid-cols-2 gap-3">
            <Field label={t('admin.company')}>
              <select className={inputCls} value={oForm.company_id} onChange={(e) => setOForm({ ...oForm, company_id: e.target.value })}>
                {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
            <Field label={t('admin.category')}>
              <select className={inputCls} value={oForm.category} onChange={(e) => setOForm({ ...oForm, category: e.target.value })}>
                <option value="">{t('common.all')}</option>
                {CATS.map((c) => <option key={c} value={c}>{t(`store.cat_${c}`)}</option>)}
              </select>
            </Field>
            <Field label={t('admin.offerTitle')}><input className={inputCls} value={oForm.title} onChange={(e) => setOForm({ ...oForm, title: e.target.value })} required /></Field>
            <Field label={t('admin.discountPct')}><input className={inputCls} type="number" min="1" max="90" value={oForm.discount_percent} onChange={(e) => setOForm({ ...oForm, discount_percent: e.target.value })} required /></Field>
            <Field label={t('admin.maxDiscount')}><input className={inputCls} type="number" min="0" value={oForm.max_discount} onChange={(e) => setOForm({ ...oForm, max_discount: e.target.value })} /></Field>
            <Field label={t('admin.pointsCost')}><input className={inputCls} type="number" min="0" value={oForm.points_cost} onChange={(e) => setOForm({ ...oForm, points_cost: e.target.value })} required /></Field>
            <div className="sm:col-span-2"><Button type="submit" className="w-full" loading={busy}>{t('admin.addOffer')}</Button></div>
          </form>
        </Card>
      </div>

      <Table head={[t('admin.productName'), t('admin.company'), t('admin.mrp'), t('admin.farmerPrice'), t('admin.stock'), t('common.status'), '']}>
        {products.map((p) => (
          <tr key={p.id}>
            <Td><b>{tProductName(p.name)}</b><div className="text-xs text-stone-500">{t(`store.cat_${p.category}`)} · {tUnitLabel(p.unit_label)}</div></Td>
            <Td>{tCompanyName(p.companies?.name) || '—'}</Td>
            <Td className="tabular-nums">{rupees(p.mrp)}</Td>
            <Td className="tabular-nums font-semibold">{rupees(p.farmer_price)}</Td>
            <Td className="tabular-nums">{num(p.stock)}</Td>
            <Td><Badge tone={p.active ? 'green' : 'stone'}>{p.active ? t('admin.active') : t('admin.inactive')}</Badge></Td>
            <Td><Button size="sm" variant="ghost" onClick={() => toggleActive('products', p)}>{p.active ? t('admin.disable') : t('admin.enable')}</Button></Td>
          </tr>
        ))}
      </Table>

      <Table head={[t('admin.offerTitle'), t('admin.company'), t('admin.discountPct'), t('admin.pointsCost'), t('common.status'), '']}>
        {offers.map((o) => (
          <tr key={o.id}>
            <Td><b>{tOfferTitle(o.title)}</b>{o.category && <div className="text-xs text-stone-500">{t(`store.cat_${o.category}`)}</div>}</Td>
            <Td>{tCompanyName(o.companies?.name) || '—'}</Td>
            <Td className="tabular-nums">{o.discount_percent}%{o.max_discount ? ` (${t('admin.maxDiscountInline', { amount: rupees(o.max_discount) })})` : ''}</Td>
            <Td className="tabular-nums">{num(o.points_cost)}</Td>
            <Td><Badge tone={o.active ? 'green' : 'stone'}>{o.active ? t('admin.active') : t('admin.inactive')}</Badge></Td>
            <Td><Button size="sm" variant="ghost" onClick={() => toggleActive('offers', o)}>{o.active ? t('admin.disable') : t('admin.enable')}</Button></Td>
          </tr>
        ))}
      </Table>
    </div>
  )
}
