import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { supabase } from '../../lib/supabase'
import { api } from '../../lib/api'
import { useAuth } from '../../context/AuthContext'
import { Badge, Button, Card, Empty, ErrorBox, Field, inputCls, Modal, PageTitle, Stat, Success } from '../../components/ui'
import { dateTime, rupees } from '../../lib/format'

const TONE = { topup: 'green', hold: 'sky', release_to_farmer: 'violet', refund: 'amber', adjustment: 'stone' }
const SIGN = { topup: '+', refund: '+', hold: '−', release_to_farmer: '', adjustment: '' }

/** Module 9 — buyer prepaid wallet with sandbox payment gateway. */
export default function Wallet() {
  const { t } = useTranslation()
  const { profile, refreshProfile } = useAuth()
  const [entries, setEntries] = useState([])
  const [open, setOpen] = useState(false)
  const [receipt, setReceipt] = useState(null)
  const [msg, setMsg] = useState(null)

  const load = () => supabase.from('wallet_entries').select('*').order('created_at', { ascending: false }).limit(50).then(({ data }) => setEntries(data || []))
  useEffect(() => { load() }, [])

  const w = profile.wallet || {}
  const low = Number(w.balance) < Number(w.low_balance_threshold)

  return (
    <div className="space-y-5">
      <PageTitle action={<Button onClick={() => setOpen(true)}>➕ {t('wallet.add')}</Button>}>💳 {t('wallet.title')}</PageTitle>
      <Success>{msg}</Success>
      <div className="grid sm:grid-cols-2 gap-3">
        <Stat icon="💳" label={t('wallet.balance')} value={rupees(w.balance, 2)} sub={low ? `🪫 ${t('wallet.lowBalance')}` : null} />
        <Stat icon="🔒" label={t('wallet.held')} value={rupees(w.held, 2)} tone="sky" />
      </div>
      <p className="text-sm text-stone-500">{t('wallet.optionalNote')}</p>

      <Card>
        <h2 className="font-bold px-5 pt-4 pb-2">{t('wallet.history')}</h2>
        {entries.length === 0 ? <Empty icon="🧾">{t('common.none')}</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-stone-500 uppercase"><tr>
                <th className="text-start px-5 py-2">{t('common.date')}</th><th className="text-start px-2">{t('common.status')}</th>
                <th className="text-end px-2">{t('common.amount')}</th><th className="text-end px-2">{t('wallet.balanceAfter')}</th><th className="px-5" /></tr></thead>
              <tbody>
                {entries.map((e) => (
                  <tr key={e.id} className="border-t border-stone-100">
                    <td className="px-5 py-3 whitespace-nowrap">{dateTime(e.created_at)}</td>
                    <td className="px-2"><Badge tone={TONE[e.entry_type]}>{t(`wallet.type_${e.entry_type}`)}</Badge><div className="text-xs text-stone-400">{e.description}</div></td>
                    <td className="px-2 text-end font-semibold tabular-nums">{SIGN[e.entry_type]}{rupees(e.amount, 2)}</td>
                    <td className="px-2 text-end tabular-nums">{rupees(e.balance_after, 2)}</td>
                    <td className="px-5 text-end"><button className="text-green-700 font-semibold" onClick={() => setReceipt(e)}>{t('wallet.receipt')}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <TopupModal open={open} onClose={() => setOpen(false)} onDone={(r) => { setOpen(false); setMsg(t('wallet.success', { amount: rupees(r.amount) })); load(); refreshProfile() }} />
      <Modal open={!!receipt} onClose={() => setReceipt(null)} title={t('wallet.receipt')}>
        {receipt && (
          <div className="space-y-2 text-sm" id="receipt">
            <div className="text-center"><img src="/favicon.svg" alt="" className="w-10 h-10 mx-auto" /><b>{t('app.name')}</b></div>
            <Row k="Receipt No." v={receipt.receipt_no} />
            <Row k={t('common.date')} v={dateTime(receipt.created_at)} />
            <Row k={t('common.status')} v={t(`wallet.type_${receipt.entry_type}`)} />
            <Row k={t('common.amount')} v={rupees(receipt.amount, 2)} />
            <Row k={t('wallet.balanceAfter')} v={rupees(receipt.balance_after, 2)} />
            <Row k={t('wallet.held')} v={rupees(receipt.held_after, 2)} />
            <p className="text-stone-500">{receipt.description}</p>
            <Button variant="secondary" className="w-full" onClick={() => window.print()}>🖨️ Print</Button>
          </div>
        )}
      </Modal>
    </div>
  )
}

const Row = ({ k, v }) => <div className="flex justify-between border-b border-stone-100 py-1"><span className="text-stone-500">{k}</span><b className="tabular-nums">{v}</b></div>

/** Load Razorpay Checkout and resolve with the signed payment result. */
function razorpayCheckout(order, profile) {
  const load = () => new Promise((resolve, reject) => {
    if (window.Razorpay) return resolve()
    const s = document.createElement('script')
    s.src = 'https://checkout.razorpay.com/v1/checkout.js'
    s.onload = resolve
    s.onerror = () => reject(new Error('Could not load Razorpay'))
    document.body.appendChild(s)
  })
  return load().then(() => new Promise((resolve, reject) => {
    const rzp = new window.Razorpay({
      key: order.razorpay_key_id,
      order_id: order.provider_order_id,
      amount: Math.round(order.amount * 100),
      currency: order.currency,
      name: 'AgriConnect AI',
      description: 'Buyer wallet top-up',
      prefill: { name: profile?.buyer?.business_name || profile?.full_name || '' },
      theme: { color: '#15803d' },
      handler: (r) => resolve({ provider_order_id: r.razorpay_order_id, provider_payment_id: r.razorpay_payment_id, signature: r.razorpay_signature }),
      modal: { ondismiss: () => reject(new Error('Payment cancelled')) },
    })
    rzp.on('payment.failed', (r) => reject(new Error(r.error?.description || 'Payment failed')))
    rzp.open()
  }))
}

function TopupModal({ open, onClose, onDone }) {
  const { t } = useTranslation()
  const { profile } = useAuth()
  const [amount, setAmount] = useState(10000)
  const [method, setMethod] = useState('upi')
  const [fail, setFail] = useState(false)
  const [provider, setProvider] = useState('sandbox')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => { if (open) api('/health').then((h) => setProvider(h.payments)).catch(() => {}) }, [open])

  const pay = async () => {
    setBusy(true); setError(null)
    try {
      // 1) backend creates the payment order
      const order = await api('/payments/topup/order', { method: 'POST', body: { amount: Number(amount) } })
      // 2) gateway collects the payment and returns a signed result
      let paid
      if (order.provider === 'razorpay') {
        paid = await razorpayCheckout(order, profile)
      } else {   // built-in sandbox simulates the bank/UPI app
        paid = await api('/payments/sandbox/pay', { method: 'POST', body: { provider_order_id: order.provider_order_id, method, outcome: fail ? 'failure' : 'success' } })
        if (paid.status !== 'success') throw new Error(`${t('wallet.failed')}: ${paid.reason}`)
      }
      // 3) backend verifies the signature, then credits the wallet
      const res = await api('/payments/topup/verify', { method: 'POST', body: { provider_order_id: paid.provider_order_id, provider_payment_id: paid.provider_payment_id, signature: paid.signature } })
      onDone(res)
    } catch (e) { setError(e) } finally { setBusy(false) }
  }

  return (
    <Modal open={open} onClose={onClose} title={t('wallet.add')}>
      <div className="space-y-4">
        <Field label={t('wallet.amount')}>
          <input className={`${inputCls} text-2xl font-bold`} type="number" min="100" max="1000000" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <div className="flex gap-2">{[5000, 10000, 50000, 100000].map((a) => <button key={a} className="flex-1 rounded-lg border border-stone-300 py-1.5 text-sm" onClick={() => setAmount(a)}>{rupees(a)}</button>)}</div>
        {provider === 'razorpay' ? (
          <div className="rounded-xl bg-sky-50 border border-sky-200 p-3 text-sm text-sky-900">🧪 Razorpay test mode — UPI / card / net banking open in the Razorpay window. No real money is charged.</div>
        ) : (
          <>
            <Field label={t('wallet.method')}>
              <div className="grid grid-cols-3 gap-2">
                {[['upi', '📲'], ['card', '💳'], ['netbanking', '🏦']].map(([m, i]) => (
                  <button key={m} type="button" aria-pressed={method === m} onClick={() => setMethod(m)}
                    className={`rounded-xl border-2 py-2 font-semibold ${method === m ? 'border-green-700 bg-green-50' : 'border-stone-200'}`}>{i} {t(`wallet.${m}`)}</button>
                ))}
              </div>
            </Field>
            <div className="rounded-xl bg-sky-50 border border-sky-200 p-3 text-sm text-sky-900">🧪 {t('wallet.sandbox')}</div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={fail} onChange={(e) => setFail(e.target.checked)} />{t('wallet.simulateFail')}</label>
          </>
        )}
        <ErrorBox error={error} />
        <Button size="lg" className="w-full" loading={busy} onClick={pay}>{busy ? t('wallet.processing') : t('wallet.pay', { amount: rupees(amount) })}</Button>
      </div>
    </Modal>
  )
}
