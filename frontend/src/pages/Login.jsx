import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { supabase } from '../lib/supabase'
import { Button, Card, ErrorBox, Field, inputCls, Success } from '../components/ui'
import LanguagePicker from '../components/LanguagePicker'

const BUYER_TYPES = ['retailer', 'wholesaler', 'company', 'consumer', 'exporter', 'processor']

/** Mobile number + OTP login. New users pick role/name/language here (sent as signup metadata). */
export default function Login() {
  const { t, i18n } = useTranslation()
  const nav = useNavigate()
  const [params] = useSearchParams()
  const [step, setStep] = useState('phone')
  const [phone, setPhone] = useState('')
  const [otp, setOtp] = useState('')
  const [role, setRole] = useState(params.get('role') === 'buyer' ? 'buyer' : 'farmer')
  const [name, setName] = useState('')
  const [business, setBusiness] = useState('')
  const [buyerType, setBuyerType] = useState('wholesaler')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const e164 = '+91' + phone.replace(/\D/g, '').slice(-10)

  const send = async (e) => {
    e?.preventDefault()
    setError(null)
    if (!/^[6-9]\d{9}$/.test(phone.replace(/\D/g, '').slice(-10))) return setError(t('auth.invalidPhone'))
    setBusy(true)
    const { error } = await supabase.auth.signInWithOtp({
      phone: e164,
      // used only when this number signs up for the first time
      options: { data: { role, full_name: name, preferred_language: i18n.language,
        ...(role === 'buyer' ? { business_name: business, buyer_type: buyerType } : {}) } },
    })
    setBusy(false)
    if (error) return setError(error)
    setStep('otp')
  }

  const verify = async (e) => {
    e.preventDefault()
    setBusy(true); setError(null)
    const { error } = await supabase.auth.verifyOtp({ phone: e164, token: otp.trim(), type: 'sms' })
    setBusy(false)
    if (error) return setError(error)
    nav('/', { replace: true })
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-green-800 to-green-700 grid place-items-center p-4">
      <div className="w-full max-w-md">
        <div className="flex justify-between items-center text-white mb-4">
          <Link to="/" className="flex items-center gap-2 font-extrabold text-lg"><img src="/favicon.svg" alt="" className="w-8 h-8" />{t('app.name')}</Link>
          <LanguagePicker compact />
        </div>
        <Card className="p-6">
          <h1 className="text-xl font-bold mb-4">📱 {t('auth.title')}</h1>
          {step === 'phone' ? (
            <form onSubmit={send} className="space-y-4">
              <Field label={t('auth.phone')}>
                <div className="flex">
                  <span className="px-3 grid place-items-center rounded-s-xl border border-e-0 border-stone-300 bg-stone-100">+91</span>
                  <input className={`${inputCls} rounded-s-none`} inputMode="numeric" autoComplete="tel-national" maxLength={10}
                    value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))} placeholder="98XXXXXXXX" required />
                </div>
              </Field>
              <fieldset className="rounded-xl bg-stone-50 border border-stone-200 p-4 space-y-3">
                <legend className="text-sm font-semibold px-1">{t('auth.newHere')}</legend>
                <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={t('auth.iam')}>
                  {['farmer', 'buyer'].map((r) => (
                    <button type="button" key={r} onClick={() => setRole(r)} role="radio" aria-checked={role === r}
                      className={`rounded-xl border-2 py-3 font-semibold ${role === r ? 'border-green-700 bg-green-50 text-green-800' : 'border-stone-200 bg-white'}`}>
                      {r === 'farmer' ? '👨‍🌾' : '🏪'} {t(`auth.${r}`)}
                    </button>
                  ))}
                </div>
                <Field label={t('auth.name')}><input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></Field>
                {role === 'buyer' && (
                  <>
                    <Field label={t('auth.business')}><input className={inputCls} value={business} onChange={(e) => setBusiness(e.target.value)} /></Field>
                    <Field label={t('auth.buyerType')}>
                      <select className={inputCls} value={buyerType} onChange={(e) => setBuyerType(e.target.value)}>
                        {BUYER_TYPES.map((b) => <option key={b} value={b}>{t(`buyerTypes.${b}`)}</option>)}
                      </select>
                    </Field>
                  </>
                )}
                {role === 'farmer' && <p className="text-sm text-green-800 font-medium">✅ {t('auth.freeNote')}</p>}
              </fieldset>
              <ErrorBox error={error} />
              <Button type="submit" size="lg" className="w-full" loading={busy}>{t('auth.sendOtp')}</Button>
            </form>
          ) : (
            <form onSubmit={verify} className="space-y-4">
              <Success>{t('auth.otpSent', { phone: e164 })}</Success>
              <Field label={t('auth.otp')}>
                <input className={`${inputCls} text-center text-2xl tracking-[0.5em]`} inputMode="numeric" autoComplete="one-time-code"
                  maxLength={6} value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))} autoFocus required />
              </Field>
              <ErrorBox error={error} />
              <Button type="submit" size="lg" className="w-full" loading={busy} disabled={otp.length < 6}>{t('auth.verify')}</Button>
              <div className="flex justify-between text-sm">
                <button type="button" className="text-stone-600" onClick={() => setStep('phone')}>← {t('common.back')}</button>
                <button type="button" className="text-green-700 font-semibold" onClick={send}>{t('auth.resend')}</button>
              </div>
            </form>
          )}
        </Card>
      </div>
    </div>
  )
}
