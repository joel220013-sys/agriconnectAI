import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { supabase, rpc } from '../../lib/supabase'
import { api } from '../../lib/api'
import { useAuth } from '../../context/AuthContext'
import { Badge, Button, Card, Empty, ErrorBox, Field, inputCls, Modal, PhotoBanner, Success } from '../../components/ui'
import SandboxCheckout from '../../components/SandboxCheckout'
import { StarIcon } from '../../components/Icons'
import { dateTime, rupees } from '../../lib/format'
import { tCompanyName, tOfferTitle, tProductName, tUnitLabel } from '../../lib/dbText'

const CATS = ['seeds', 'fertilizer', 'pesticide', 'tools', 'equipment', 'irrigation']
const CAT_CODE = { seeds: 'SE', fertilizer: 'FE', pesticide: 'CP', tools: 'TL', equipment: 'EQ', irrigation: 'IR' }
const ORDER_TONE = { placed: 'amber', confirmed: 'sky', shipped: 'stone', delivered: 'green', cancelled: 'stone' }

/** Module 7 — equipment & inputs marketplace with farmer prices, coupons and points. */
export default function Store() {
  const { t } = useTranslation()
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') || 'shop'
  const { profile, refreshProfile } = useAuth()
  const [products, setProducts] = useState([])
  const [cat, setCat] = useState('')
  const [cart, setCart] = useState({})
  const [compare, setCompare] = useState([])
  const [showCart, setShowCart] = useState(false)
  const [showCompare, setShowCompare] = useState(false)
  const [msg, setMsg] = useState(null)

  useEffect(() => { supabase.from('products').select('*, companies(name)').eq('active', true).order('category').then(({ data }) => setProducts(data || [])) }, [msg])

  const myCrops = profile.farmer?.crops || []
  const shown = products.filter((p) => !cat || p.category === cat)
  const recommended = products.filter((p) => p.suitable_crops?.some((c) => myCrops.includes(c))).slice(0, 4)
  const count = Object.values(cart).reduce((a, b) => a + b, 0)
  const add = (id) => setCart((c) => ({ ...c, [id]: (c[id] || 0) + 1 }))
  const toggleCompare = (id) => setCompare((xs) => (xs.includes(id) ? xs.filter((x) => x !== id) : [...xs, id].slice(-3)))

  return (
    <div className="space-y-5">
      <PhotoBanner image="/images/produce-market.png" label={t('store.recommended')} title={t('store.title')} detail={t('store.sub')} className="store-banner" action={<Button onClick={() => setShowCart(true)}>{t('store.cart')} ({count})</Button>} />
      <div className="flex gap-2">
        {['shop', 'orders'].map((k) => (
          <button key={k} onClick={() => setParams({ tab: k })} className={`px-4 py-2 rounded-xl font-semibold ${tab === k ? 'bg-green-700 text-white' : 'bg-white border border-stone-200'}`}>
            {k === 'shop' ? t('store.title') : t('store.orders')}
          </button>
        ))}
      </div>
      <Success>{msg}</Success>

      {tab === 'orders' ? <Orders /> : (
        <>
          {recommended.length > 0 && !cat && (
            <section>
              <h2 className="font-bold mb-2">{t('store.recommended')}</h2>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">{recommended.map((p) => <ProductCard key={p.id} p={p} onAdd={add} onCompare={toggleCompare} comparing={compare.includes(p.id)} />)}</div>
            </section>
          )}
          <div className="flex gap-2 overflow-x-auto pb-1">
            <button onClick={() => setCat('')} className={`px-3 py-1.5 rounded-full border whitespace-nowrap ${!cat ? 'bg-green-700 text-white border-green-700' : 'bg-white'}`}>{t('common.all')}</button>
            {CATS.map((c) => <button key={c} onClick={() => setCat(c)} className={`px-3 py-1.5 rounded-full border whitespace-nowrap ${cat === c ? 'bg-green-700 text-white border-green-700' : 'bg-white'}`}>{t(`store.cat_${c}`)}</button>)}
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">{shown.map((p) => <ProductCard key={p.id} p={p} onAdd={add} onCompare={toggleCompare} comparing={compare.includes(p.id)} />)}</div>
          {compare.length >= 2 && (
            <div className="fixed bottom-24 lg:bottom-6 end-6 z-30"><Button variant="amber" onClick={() => setShowCompare(true)}> {t('store.compare')} ({compare.length})</Button></div>
          )}
        </>
      )}

      <Checkout open={showCart} onClose={() => setShowCart(false)} cart={cart} setCart={setCart} products={products}
        points={profile.farmer?.reward_points || 0}
        onOrdered={(o) => { setCart({}); setShowCart(false); setMsg(t('store.ordered', { no: o.order_no })); refreshProfile(); setParams({ tab: 'orders' }) }} />
      <Modal open={showCompare} onClose={() => setShowCompare(false)} title={t('store.compareTitle')} wide>
        <CompareTable items={products.filter((p) => compare.includes(p.id))} />
      </Modal>
    </div>
  )
}

function ProductCard({ p, onAdd, onCompare, comparing }) {
  const { t } = useTranslation()
  const save = p.mrp - p.farmer_price
  return (
    <Card className="p-4 flex flex-col">
      <div className="product-category-mark" aria-hidden="true">{CAT_CODE[p.category] || 'AG'}</div>
      <div className="text-xs text-stone-500">{tCompanyName(p.companies?.name)}</div>
      <div className="font-bold leading-tight mt-2">{tProductName(p.name)}</div>
      <div className="text-xs text-stone-500 flex-1 flex items-center gap-1 mt-0.5">
        <span>{tUnitLabel(p.unit_label)}</span>
        {p.rating != null && <><span>·</span><StarIcon size={12} className="text-amber-500 inline" /><span className="tabular-nums">{p.rating}</span></>}
      </div>
      <div className="mt-2">
        {save > 0 && <div className="text-xs text-stone-400 line-through tabular-nums">{t('store.mrp')} {rupees(p.mrp)}</div>}
        <div className="text-lg font-extrabold text-green-800 tabular-nums">{rupees(p.farmer_price)}</div>
        {save > 0 && <Badge tone="green">{t('store.save', { amount: rupees(save) })}</Badge>}
      </div>
      <div className="flex gap-1 mt-3">
        <Button size="sm" className="flex-1" onClick={() => onAdd(p.id)} disabled={p.stock < 1}>{t('store.add')}</Button>
        <Button size="sm" variant={comparing ? 'amber' : 'ghost'} onClick={() => onCompare(p.id)} aria-pressed={comparing} title={t('store.compare')}>{t('store.compare')}</Button>
      </div>
    </Card>
  )
}

function CompareTable({ items }) {
  const { t } = useTranslation()
  const specKeys = [...new Set(items.flatMap((p) => Object.keys(p.specs || {})))]
  const rows = [
    [t('store.mrp'), (p) => rupees(p.mrp)], [t('store.yourPrice'), (p) => rupees(p.farmer_price)], [t('store.rating'), (p) => p.rating ?? '—'],
    [t('listing.unit'), (p) => tUnitLabel(p.unit_label)], ...specKeys.map((k) => [k, (p) => p.specs?.[k] ?? '—']),
    [t('store.inStock', { count: '' }), (p) => p.stock],
  ]
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead><tr><th />{items.map((p) => <th key={p.id} className="text-start p-2">{tProductName(p.name)}</th>)}</tr></thead>
        <tbody>{rows.map(([label, fn]) => <tr key={label} className="border-t border-stone-100"><td className="p-2 text-stone-500">{label}</td>{items.map((p) => <td key={p.id} className="p-2 font-semibold tabular-nums">{fn(p)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  )
}

function Checkout({ open, onClose, cart, setCart, products, points, onOrdered }) {
  const { t } = useTranslation()
  const [coupons, setCoupons] = useState([])
  const [coupon, setCoupon] = useState('')
  const [usePts, setUsePts] = useState(0)
  const [pay, setPay] = useState('cod')
  const [address, setAddress] = useState('')
  const [sandboxOrder, setSandboxOrder] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    if (open) supabase.from('redemptions').select('*, offers(*)').eq('status', 'issued').then(({ data }) => setCoupons(data || []))
  }, [open])

  const lines = Object.entries(cart).map(([id, q]) => ({ p: products.find((x) => x.id === id), q })).filter((l) => l.p)
  // preview only — the database recomputes every amount at checkout
  const calc = useMemo(() => {
    const sub = lines.reduce((s, l) => s + l.p.farmer_price * l.q, 0)
    const c = coupons.find((x) => x.id === coupon)?.offers
    let disc = 0
    if (c) {
      const elig = lines.filter((l) => c.product_id === l.p.id || c.category === l.p.category || (!c.product_id && !c.category)).reduce((s, l) => s + l.p.farmer_price * l.q, 0)
      disc = Math.min(elig * c.discount_percent / 100, c.max_discount ?? Infinity)
    }
    const maxPts = Math.min(points, Math.floor((sub - disc) * 0.2))
    const p = Math.min(usePts, maxPts)
    return { sub, disc, maxPts, p, total: sub - disc - p }
  }, [lines, coupon, coupons, usePts, points])

  const [pendingOrder, setPendingOrder] = useState(null)

  // 1) the database places the order (amounts recomputed server-side). Online payment: the order is
  //    saved as "payment pending", 2) the backend creates a gateway payment, 3) after the sandbox
  //    gateway pays, the backend verifies its signature and only then marks the order paid.
  const place = async () => {
    setBusy(true); setError(null)
    try {
      const o = await rpc('place_order', { p_items: lines.map((l) => ({ product_id: l.p.id, quantity: l.q })), p_redemption_id: coupon || null,
        p_points: calc.p, p_payment_method: pay, p_address: address || null })
      if (o.payment_status === 'pending') {
        setPendingOrder(o)
        setSandboxOrder(await api('/payments/store/order', { method: 'POST', body: { order_id: o.id } }))
      } else onOrdered(o)
    } catch (e) { setError(e) } finally { setBusy(false) }
  }

  const verified = async (paid) => {
    try {
      await api('/payments/store/verify', { method: 'POST', body: { provider_order_id: paid.provider_order_id, provider_payment_id: paid.provider_payment_id, signature: paid.signature } })
      onOrdered(pendingOrder)
    } catch (e) { setError(e); onOrdered(pendingOrder) } finally { setSandboxOrder(null); setPendingOrder(null) }
  }
  // closing the payment window keeps the order; it can be paid later from "My orders"
  const closePayment = () => { setSandboxOrder(null); if (pendingOrder) onOrdered(pendingOrder); setPendingOrder(null) }

  return (
    <>
    <Modal open={open && !sandboxOrder} onClose={onClose} title={t('store.cart')}>
      {lines.length === 0 ? <Empty>{t('store.emptyCart')}</Empty> : (
        <div className="space-y-4">
          {lines.map(({ p, q }) => (
            <div key={p.id} className="flex items-center justify-between gap-2">
              <div className="min-w-0"><div className="font-semibold truncate">{tProductName(p.name)}</div><div className="text-sm text-stone-500 tabular-nums">{rupees(p.farmer_price)}</div></div>
              <div className="flex items-center gap-1">
                <button className="w-8 h-8 rounded-lg border" onClick={() => setCart((c) => { const n = { ...c, [p.id]: c[p.id] - 1 }; if (n[p.id] <= 0) delete n[p.id]; return n })} aria-label="-">−</button>
                <span className="w-6 text-center tabular-nums">{q}</span>
                <button className="w-8 h-8 rounded-lg border" onClick={() => setCart((c) => ({ ...c, [p.id]: c[p.id] + 1 }))} aria-label="+">+</button>
              </div>
            </div>
          ))}
          <Field label={t('store.coupon')}>
            <select className={inputCls} value={coupon} onChange={(e) => setCoupon(e.target.value)}>
              <option value="">{t('store.noCoupon')}</option>
              {coupons.map((c) => <option key={c.id} value={c.id}>{tOfferTitle(c.offers?.title)} ({c.code})</option>)}
            </select>
          </Field>
          <Field label={`${t('store.usePoints')}`} hint={t('store.pointsAvail', { points })}>
            <input type="range" className="w-full accent-green-700" min="0" max={calc.maxPts} value={Math.min(usePts, calc.maxPts)} onChange={(e) => setUsePts(Number(e.target.value))} />
          </Field>
          <dl className="text-sm space-y-1">
            <Line2 k={t('store.subtotal')} v={rupees(calc.sub, 2)} />
            {calc.disc > 0 && <Line2 k={t('store.couponDiscount')} v={`−${rupees(calc.disc, 2)}`} />}
            {calc.p > 0 && <Line2 k={t('store.pointsDiscount')} v={`−${rupees(calc.p, 2)}`} />}
            <Line2 k={<b>{t('store.payable')}</b>} v={<b className="text-lg">{rupees(calc.total, 2)}</b>} />
          </dl>
          <Field label={t('store.payment')}>
            <select className={inputCls} value={pay} onChange={(e) => setPay(e.target.value)}>
              <option value="cod">{t('store.cod')}</option><option value="sandbox">{t('wallet.sandbox')}</option>
            </select>
          </Field>
          {pay === 'sandbox' && calc.total > 0 && <p className="text-xs text-stone-500">{t('store.sandboxReady')}</p>}
          <Field label={t('store.address')}><textarea className={inputCls} rows={2} value={address} onChange={(e) => setAddress(e.target.value)} /></Field>
          <ErrorBox error={error} />
          <Button size="lg" className="w-full" loading={busy} onClick={place}>{t('store.checkout')}</Button>
        </div>
      )}
    </Modal>
    {sandboxOrder && (
      <SandboxCheckout order={sandboxOrder} subtitle={`${t('store.title')} · ${sandboxOrder.order_no}`}
        onClose={closePayment} onSuccess={verified} />
    )}
    </>
  )
}

const Line2 = ({ k, v }) => <div className="flex justify-between"><dt>{k}</dt><dd className="tabular-nums">{v}</dd></div>

const PAY_TONE = { cod: 'stone', pending: 'amber', paid: 'green', refunded: 'sky' }

function Orders() {
  const { t } = useTranslation()
  const [orders, setOrders] = useState(null)
  const [error, setError] = useState(null)
  const [msg, setMsg] = useState(null)
  const [paying, setPaying] = useState(null)        // gateway payment for an order awaiting payment
  const [busy, setBusy] = useState(null)
  const payNow = async (o) => {
    setBusy(o.id); setError(null); setMsg(null)
    try { setPaying(await api('/payments/store/order', { method: 'POST', body: { order_id: o.id } })) } catch (e) { setError(e) } finally { setBusy(null) }
  }
  const verified = async (paid) => {
    try {
      const r = await api('/payments/store/verify', { method: 'POST', body: { provider_order_id: paid.provider_order_id, provider_payment_id: paid.provider_payment_id, signature: paid.signature } })
      setMsg(t('store.paidOk', { no: r.order_no })); load()
    } catch (e) { setError(e) } finally { setPaying(null) }
  }
  const load = () => supabase.from('orders').select('*, order_items(quantity, unit_price, products(name)), order_events(status, note, created_at)')
    .order('created_at', { ascending: false }).then(({ data }) => setOrders(data || []))
  useEffect(() => {
    load()
    const ch = supabase.channel('orders').on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, load).subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [])
  if (!orders) return null
  if (!orders.length) return <Card><Empty>{t('common.none')}</Empty></Card>
  const steps = ['placed', 'confirmed', 'shipped', 'delivered']
  return (
    <div className="space-y-3">
      <ErrorBox error={error} />
      <Success>{msg}</Success>
      {paying && <SandboxCheckout order={paying} subtitle={`${t('store.title')} · ${paying.order_no}`} onClose={() => setPaying(null)} onSuccess={verified} />}
      {orders.map((o) => (
        <Card key={o.id} className="p-4">
          <div className="flex justify-between flex-wrap gap-2">
            <div><b className="ref">{o.order_no}</b><div className="ref text-sm text-stone-500">{dateTime(o.created_at)}</div></div>
            <div className="text-end"><b className="text-lg tabular-nums">{rupees(o.total, 2)}</b>
              <div className="flex flex-wrap justify-end gap-1 mt-0.5">
                <Badge tone={ORDER_TONE[o.status]}>{t(`order.status_${o.status}`)}</Badge>
                <Badge tone={PAY_TONE[o.payment_status] || 'stone'}>{t(`store.pay_${o.payment_status || 'cod'}`)}</Badge>
              </div>
            </div>
          </div>
          <div className="text-sm text-stone-600 mt-1">{o.order_items.map((i) => `${tProductName(i.products?.name)} × ${i.quantity}`).join(', ')}</div>
          {(o.offer_discount > 0 || o.points_used > 0) && <div className="text-xs text-green-700">−{rupees(Number(o.offer_discount) + Number(o.points_discount), 2)} ({t('store.pts', { count: o.points_used })})</div>}
          {o.status !== 'cancelled' && (
            <ol className="flex mt-3 text-xs" aria-label={t('store.track')}>
              {steps.map((s, i) => {
                const done = steps.indexOf(o.status) >= i
                return <li key={s} className={`flex-1 border-t-4 pt-1 ${done ? 'border-green-600 text-green-800 font-semibold' : 'border-stone-200 text-stone-400'}`}>{t(`order.status_${s}`)}</li>
              })}
            </ol>
          )}
          <div className="flex flex-wrap gap-2 mt-2">
            {o.payment_status === 'pending' && o.status !== 'cancelled' && (
              <Button size="sm" loading={busy === o.id} onClick={() => payNow(o)}>{t('store.payNow', { amount: rupees(o.total, 2) })}</Button>
            )}
            {['placed', 'confirmed'].includes(o.status) && (
              <Button size="sm" variant="ghost" onClick={() => rpc('cancel_order', { p_order_id: o.id }).then(load).catch(setError)}>{t('store.cancelOrder')}</Button>
            )}
          </div>
        </Card>
      ))}
    </div>
  )
}
