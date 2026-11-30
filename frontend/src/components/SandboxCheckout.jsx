import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../lib/api'
import { rupees } from '../lib/format'

/**
 * AgriPay sandbox checkout — a standard-checkout-style payment window for TEST MODE.
 * No real payment network is contacted. Card/UPI details typed here never leave the
 * browser; only the chosen method and a success/failure outcome are sent to our
 * backend, which returns an HMAC-signed result exactly like a real gateway would.
 *
 * Test values:  UPI success@agripay / failure@agripay
 *               Card 4111 1111 1111 1111 (success), 4000 0000 0000 0002 (declined)
 *               Netbanking: choose Success or Failure on the bank page
 */
const BANKS = ['SBI', 'HDFC', 'ICICI', 'Axis', 'Kotak', 'Canara', 'Bank of Baroda', 'Union Bank', 'PNB']
const WALLETS = ['PhonePe', 'Paytm', 'Amazon Pay', 'MobiKwik']
const METHODS = [
  { id: 'upi', label: 'UPI / QR', code: 'UPI', sub: 'Google Pay, PhonePe, Paytm & more' },
  { id: 'card', label: 'Card', code: 'CARD', sub: 'Visa, Mastercard, RuPay' },
  { id: 'netbanking', label: 'Netbanking', code: 'BANK', sub: 'All Indian banks' },
  { id: 'wallet', label: 'Wallet', code: 'WALLET', sub: 'PhonePe, Paytm & more' },
]

export default function SandboxCheckout({ order, merchant = 'AgriConnect AI', subtitle = 'Wallet top-up', simulateLocal = false, onSuccess, onClose }) {
  const [method, setMethod] = useState('upi')
  const [step, setStep] = useState('select')   // select | upi_wait | processing | bank | success | failed
  const [error, setError] = useState(null)
  const [result, setResult] = useState(null)
  const [countdown, setCountdown] = useState(5)
  const [upiId, setUpiId] = useState('success@agripay')
  const [card, setCard] = useState({ number: '4111 1111 1111 1111', expiry: '12/30', cvv: '123', name: '' })
  const [bank, setBank] = useState(null)
  const [wallet, setWallet] = useState(null)

  // gateway call: our backend signs the outcome (stands in for the bank/UPI network)
  const settle = async (outcome, reason) => {
    setStep('processing')
    try {
      let r
      if (simulateLocal) {
        await new Promise((res) => setTimeout(res, 700))
        r = outcome === 'success'
          ? { status: 'success', provider_order_id: order.provider_order_id, provider_payment_id: 'pay_store_' + Date.now(), method }
          : { status: 'failed', reason: reason || 'Payment declined (simulated)' }
      } else {
        r = await api('/payments/sandbox/pay', { method: 'POST', body: { provider_order_id: order.provider_order_id, method: method === 'wallet' ? 'upi' : method, outcome } })
        await new Promise((res) => setTimeout(res, 900))
      }
      if (r.status !== 'success') { setError(reason || r.reason); setStep('failed'); return }
      setResult(r); setStep('success')
      setTimeout(() => onSuccess(r), 1400)
    } catch (e) { setError(e.message); setStep('failed') }
  }

  // UPI collect request: "approve in your UPI app" countdown
  useEffect(() => {
    if (step !== 'upi_wait') return
    if (countdown === 0) { settle(upiId.trim().toLowerCase().startsWith('failure') ? 'failure' : 'success', 'UPI request declined by payer'); return }
    const h = setTimeout(() => setCountdown((c) => c - 1), 1000)
    return () => clearTimeout(h)
  }, [step, countdown])

  const cardDigits = card.number.replace(/\D/g, '')
  const network = /^4/.test(cardDigits) ? 'VISA' : /^5[1-5]|^2[2-7]/.test(cardDigits) ? 'Mastercard' : /^(60|65|81|82|508)/.test(cardDigits) ? 'RuPay' : ''
  const cardValid = cardDigits.length === 16 && luhn(cardDigits) && /^(0[1-9]|1[0-2])\/\d{2}$/.test(card.expiry) && /^\d{3}$/.test(card.cvv)
  const upiValid = /^[\w.-]{2,}@[a-z]{2,}$/i.test(upiId.trim())

  const pay = () => {
    setError(null)
    if (method === 'upi') { setCountdown(5); setStep('upi_wait') }
    else if (method === 'card') settle(cardDigits.endsWith('0002') ? 'failure' : 'success', 'Card declined by issuing bank (test card 0002)')
    else if (method === 'netbanking') setStep('bank')
    else settle('success')
  }
  const canPay = (method === 'upi' && upiValid) || (method === 'card' && cardValid) || (method === 'netbanking' && bank) || (method === 'wallet' && wallet)

  return createPortal(
    <div className="fixed inset-0 z-[60] bg-black/60 grid place-items-center p-0 sm:p-4" role="dialog" aria-modal="true" aria-label="Payment">
      <div className="w-full sm:max-w-[760px] h-full sm:h-auto sm:max-h-[94vh] bg-white sm:rounded-2xl overflow-hidden shadow-2xl flex flex-col sm:flex-row">
        {/* left: merchant + amount + methods */}
        <aside className="sm:w-[300px] shrink-0 bg-gradient-to-br from-[#0b3d2e] to-[#14532d] text-white flex flex-col">
          <div className="p-5 flex items-start gap-3">
            <img src="/favicon.svg" alt="" className="w-11 h-11 rounded-xl bg-white/10 p-1" />
            <div className="min-w-0 flex-1">
              <div className="font-bold truncate">{merchant}</div>
              <div className="text-xs text-green-100">{subtitle}</div>
            </div>
            <button onClick={onClose} className="w-8 h-8 rounded-full hover:bg-white/10 text-xl leading-none" aria-label="Close" disabled={step === 'processing'}>×</button>
          </div>
          <div className="px-5 pb-4">
            <div className="text-xs text-green-100">Amount payable</div>
            <div className="text-3xl font-extrabold tabular-nums">{rupees(order.amount, 2)}</div>
            <span className="inline-block mt-2 text-[10px] font-bold tracking-wider bg-amber-400 text-stone-900 rounded px-2 py-0.5">TEST MODE</span>
          </div>
          {step === 'select' && (
            <nav className="bg-white text-stone-800 sm:flex-1 flex sm:flex-col overflow-x-auto" aria-label="Payment methods">
              {METHODS.map((m) => (
                <button key={m.id} onClick={() => { setMethod(m.id); setError(null) }} aria-pressed={method === m.id}
                  className={`flex-1 sm:flex-none text-start px-4 py-3 sm:py-4 border-b border-stone-100 sm:border-s-4 flex items-center gap-3 whitespace-nowrap
                    ${method === m.id ? 'sm:border-s-green-700 bg-green-50 font-semibold' : 'sm:border-s-transparent hover:bg-stone-50'}`}>
                  <span className="payment-method-code" aria-hidden="true">{m.code}</span>
                  <span><span className="block text-sm">{m.label}</span><span className="hidden sm:block text-[11px] text-stone-500 font-normal">{m.sub}</span></span>
                </button>
              ))}
            </nav>
          )}
          <div className="hidden sm:block mt-auto px-5 py-3 text-[11px] text-green-100 bg-black/10"> Secured by AgriPay · Sandbox</div>
        </aside>

        {/* right: method panel / status screens */}
        <section className="flex-1 flex flex-col min-h-[420px]">
          <div className="flex-1 overflow-auto p-5 sm:p-6">
            {step === 'select' && method === 'upi' && (
              <div className="space-y-5">
                <h3 className="font-bold text-stone-800">Pay using UPI</h3>
                <div className="flex gap-4 items-center rounded-xl border border-stone-200 p-4">
                  <FakeQr seed={order.provider_order_id} />
                  <div className="text-sm text-stone-600">
                    <b className="block text-stone-800 mb-1">Scan QR to pay</b>
                    Open any UPI app and scan this code.<br />
                    <span className="text-xs text-stone-400">Test QR — scanning does nothing.</span>
                  </div>
                </div>
                <div className="flex items-center gap-3 text-xs text-stone-400"><hr className="flex-1" />OR<hr className="flex-1" /></div>
                <label className="block">
                  <span className="text-sm font-medium text-stone-700">UPI ID</span>
                  <input value={upiId} onChange={(e) => setUpiId(e.target.value)} placeholder="yourname@bank"
                    className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2.5 focus:border-green-700 outline-none" />
                  <span className="text-xs text-stone-500">Test: <code>success@agripay</code> or <code>failure@agripay</code></span>
                </label>
              </div>
            )}

            {step === 'select' && method === 'card' && (
              <div className="space-y-4">
                <h3 className="font-bold text-stone-800">Add card details</h3>
                <label className="block">
                  <span className="text-sm font-medium text-stone-700">Card number</span>
                  <div className="relative">
                    <input inputMode="numeric" autoComplete="off" value={card.number}
                      onChange={(e) => setCard({ ...card, number: e.target.value.replace(/\D/g, '').slice(0, 16).replace(/(\d{4})(?=\d)/g, '$1 ') })}
                      className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2.5 ref pe-28 tracking-wider focus:border-green-700 outline-none" />
                    {network && <span className="absolute end-3 top-1/2 -translate-y-1/2 mt-0.5 text-xs font-extrabold text-stone-600">{network}</span>}
                  </div>
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <label className="block"><span className="text-sm font-medium text-stone-700">Expiry (MM/YY)</span>
                    <input inputMode="numeric" autoComplete="off" value={card.expiry} placeholder="MM/YY"
                      onChange={(e) => { const d = e.target.value.replace(/\D/g, '').slice(0, 4); setCard({ ...card, expiry: d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d }) }}
                      className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2.5 tabular-nums focus:border-green-700 outline-none" /></label>
                  <label className="block"><span className="text-sm font-medium text-stone-700">CVV</span>
                    <input inputMode="numeric" autoComplete="off" type="password" value={card.cvv}
                      onChange={(e) => setCard({ ...card, cvv: e.target.value.replace(/\D/g, '').slice(0, 3) })}
                      className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2.5 focus:border-green-700 outline-none" /></label>
                </div>
                <label className="block"><span className="text-sm font-medium text-stone-700">Card holder name <span className="text-stone-400">(optional)</span></span>
                  <input value={card.name} onChange={(e) => setCard({ ...card, name: e.target.value })} autoComplete="off"
                    className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2.5 focus:border-green-700 outline-none" /></label>
                <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  Test mode: do not enter a real card. Use <code>4111 1111 1111 1111</code> (success) or <code>4000 0000 0000 0002</code> (declined), any future expiry, any CVV.
                </p>
              </div>
            )}

            {step === 'select' && method === 'netbanking' && (
              <div className="space-y-4">
                <h3 className="font-bold text-stone-800">Select your bank</h3>
                <div className="grid grid-cols-3 gap-2">
                  {BANKS.map((b) => (
                    <button key={b} onClick={() => setBank(b)} aria-pressed={bank === b}
                      className={`rounded-xl border-2 py-3 px-2 text-sm font-semibold ${bank === b ? 'border-green-700 bg-green-50' : 'border-stone-200 hover:border-stone-300'}`}>
                      <span className="block text-sm font-bold text-green-800">{b.slice(0, 2).toUpperCase()}</span>{b}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {step === 'select' && method === 'wallet' && (
              <div className="space-y-4">
                <h3 className="font-bold text-stone-800">Select a wallet</h3>
                <div className="grid grid-cols-2 gap-2">
                  {WALLETS.map((w) => (
                    <button key={w} onClick={() => setWallet(w)} aria-pressed={wallet === w}
                      className={`rounded-xl border-2 py-4 text-sm font-semibold ${wallet === w ? 'border-green-700 bg-green-50' : 'border-stone-200 hover:border-stone-300'}`}> {w}</button>
                  ))}
                </div>
              </div>
            )}

            {step === 'upi_wait' && (
              <Center>
                <span className="w-12 h-12 rounded-full border-4 border-green-700 border-t-transparent animate-spin" role="status" aria-label="Waiting for payment approval" />
                <b className="text-lg">Approve the payment request</b>
                <p className="text-stone-600 text-sm">A collect request was sent to <b>{upiId}</b>.<br />Open your UPI app and approve it.</p>
                <div className="w-16 h-16 rounded-full border-4 border-green-700 grid place-items-center text-2xl font-bold tabular-nums">{countdown}</div>
                <button className="text-sm text-stone-500 underline" onClick={() => setStep('select')}>Cancel request</button>
              </Center>
            )}

            {step === 'bank' && (
              <div className="rounded-xl border-2 border-dashed border-stone-300 p-5 space-y-4">
                <div className="flex justify-between items-center">
                  <b> {bank} — Netbanking</b><span className="text-[10px] font-bold bg-amber-400 rounded px-2 py-0.5">TEST BANK PAGE</span>
                </div>
                <p className="text-sm text-stone-600">You are paying <b>{rupees(order.amount, 2)}</b> to <b>{merchant}</b>. This simulated bank page lets you choose the result.</p>
                <div className="grid grid-cols-2 gap-3">
                  <button className="rounded-xl bg-green-700 text-white py-3 font-bold hover:bg-green-800" onClick={() => settle('success')}> Success</button>
                  <button className="rounded-xl bg-red-600 text-white py-3 font-bold hover:bg-red-700" onClick={() => settle('failure', `Payment declined by ${bank}`)}> Failure</button>
                </div>
              </div>
            )}

            {step === 'processing' && (
              <Center>
                <span className="w-14 h-14 rounded-full border-4 border-green-700 border-r-transparent animate-spin" role="status" aria-label="processing" />
                <b className="text-lg">Processing payment…</b>
                <p className="text-sm text-stone-500">Please do not close this window.</p>
              </Center>
            )}

            {step === 'success' && (
              <Center>
                <div className="payment-result-mark payment-result-success" aria-hidden="true">OK</div>
                <b className="text-xl">Payment successful</b>
                <div className="text-3xl font-extrabold tabular-nums">{rupees(order.amount, 2)}</div>
                <p className="text-xs text-stone-500">Payment ID: <code>{result?.provider_payment_id}</code></p>
                <p className="text-sm text-stone-500">Returning to {merchant}…</p>
              </Center>
            )}

            {step === 'failed' && (
              <Center>
                <div className="payment-result-mark payment-result-failure" aria-hidden="true">!</div>
                <b className="text-xl">Payment failed</b>
                <p className="text-sm text-stone-600 max-w-xs">{error || 'The payment could not be completed.'}</p>
                <p className="text-xs text-stone-400">No money was deducted. Close and try again.</p>
                <button className="rounded-xl bg-stone-900 text-white px-6 py-2.5 font-semibold" onClick={onClose}>Close</button>
              </Center>
            )}
          </div>

          {step === 'select' && (
            <div className="border-t border-stone-200 p-4 flex items-center gap-3">
              <div className="flex-1 text-sm"><span className="text-stone-500">Total</span> <b className="tabular-nums">{rupees(order.amount, 2)}</b></div>
              <button onClick={pay} disabled={!canPay}
                className="rounded-xl bg-green-700 hover:bg-green-800 disabled:opacity-40 text-white px-8 py-3 font-bold">Pay {rupees(order.amount, 0)}</button>
            </div>
          )}
        </section>
      </div>
    </div>,
    document.body,
  )
}

function Center({ children }) {
  return <div className="h-full min-h-[320px] flex flex-col items-center justify-center text-center gap-3">{children}</div>
}

function luhn(d) {
  let sum = 0
  for (let i = 0; i < d.length; i++) {
    let n = Number(d[d.length - 1 - i])
    if (i % 2) { n *= 2; if (n > 9) n -= 9 }
    sum += n
  }
  return sum % 10 === 0
}

/** Decorative QR-like pattern derived from the order id (not a scannable code). */
function FakeQr({ seed }) {
  const cells = useMemo(() => {
    let h = 2166136261
    for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
    const out = []
    for (let i = 0; i < 21 * 21; i++) { h = Math.imul(h ^ (h >>> 13), 0x5bd1e995); out.push((h >>> 7) & 1) }
    return out
  }, [seed])
  const finder = (x, y) => [[0, 0], [14, 0], [0, 14]].some(([fx, fy]) => x >= fx && x < fx + 7 && y >= fy && y < fy + 7)
  const finderOn = (x, y) => {
    const [fx, fy] = [[0, 0], [14, 0], [0, 14]].find(([a, b]) => x >= a && x < a + 7 && y >= b && y < b + 7)
    const dx = x - fx, dy = y - fy
    return dx === 0 || dx === 6 || dy === 0 || dy === 6 || (dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4)
  }
  return (
    <svg viewBox="0 0 21 21" className="w-28 h-28 shrink-0 rounded-lg border border-stone-200 p-1 bg-white" aria-label="Test QR code" role="img">
      {cells.map((on, i) => {
        const x = i % 21, y = Math.floor(i / 21)
        const fill = finder(x, y) ? finderOn(x, y) : on
        return fill ? <rect key={i} x={x} y={y} width="1" height="1" fill="#111" /> : null
      })}
    </svg>
  )
}
