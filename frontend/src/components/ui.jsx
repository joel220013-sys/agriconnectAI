import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'

export function Button({ variant = 'primary', size = 'md', className = '', loading, children, ...props }) {
  const base = 'inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green-700'
  const sizes = { sm: 'px-3 py-1.5 text-sm', md: 'px-4 py-2.5', lg: 'px-6 py-3.5 text-lg' }
  const variants = {
    primary: 'bg-green-700 text-white hover:bg-green-800',
    secondary: 'bg-white text-green-800 border border-green-700 hover:bg-green-50',
    ghost: 'text-stone-700 hover:bg-stone-100',
    danger: 'bg-red-600 text-white hover:bg-red-700',
    amber: 'bg-amber-500 text-stone-900 hover:bg-amber-400',
  }
  return (
    <button className={`${base} ${sizes[size]} ${variants[variant]} ${className}`} disabled={loading || props.disabled} {...props}>
      {loading && <Spinner small />}
      {children}
    </button>
  )
}

export function Card({ className = '', children, ...props }) {
  return <div className={`rounded-2xl bg-white border border-stone-200 shadow-sm ${className}`} {...props}>{children}</div>
}

export function Stat({ label, value, sub, icon, tone = 'green' }) {
  const tones = { green: 'bg-green-50 text-green-800', amber: 'bg-amber-50 text-amber-800', sky: 'bg-sky-50 text-sky-800', stone: 'bg-stone-100 text-stone-700' }
  return (
    <Card className="p-4 flex items-center gap-3">
      {icon && <div className={`text-2xl w-12 h-12 rounded-xl grid place-items-center ${tones[tone]}`} aria-hidden>{icon}</div>}
      <div className="min-w-0">
        <div className="text-sm text-stone-500">{label}</div>
        <div className="text-xl font-bold text-stone-900 tabular-nums truncate">{value}</div>
        {sub && <div className="text-xs text-stone-500">{sub}</div>}
      </div>
    </Card>
  )
}

export function Badge({ tone = 'stone', children }) {
  const tones = {
    green: 'bg-green-100 text-green-800', amber: 'bg-amber-100 text-amber-900', red: 'bg-red-100 text-red-800',
    sky: 'bg-sky-100 text-sky-800', stone: 'bg-stone-100 text-stone-700', violet: 'bg-violet-100 text-violet-800',
  }
  return <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold ${tones[tone]}`}>{children}</span>
}

export function Spinner({ small }) {
  return <span className={`inline-block animate-spin rounded-full border-2 border-current border-r-transparent ${small ? 'w-4 h-4' : 'w-8 h-8 text-green-700'}`} role="status" aria-label="loading" />
}

export function Loading() {
  const { t } = useTranslation()
  return <div className="py-16 grid place-items-center gap-3 text-stone-500"><Spinner />{t('common.loading')}</div>
}

export function Empty({ icon = '🌱', children }) {
  return <div className="py-10 text-center text-stone-500"><div className="text-4xl mb-2" aria-hidden>{icon}</div>{children}</div>
}

export function ErrorBox({ error }) {
  if (!error) return null
  return <div role="alert" className="rounded-xl bg-red-50 border border-red-200 text-red-800 px-4 py-3 text-sm">{String(error.message || error)}</div>
}

export function Success({ children }) {
  if (!children) return null
  return <div role="status" className="rounded-xl bg-green-50 border border-green-200 text-green-800 px-4 py-3 text-sm">{children}</div>
}

export function Modal({ open, onClose, title, children, wide }) {
  const { t } = useTranslation()
  useEffect(() => {
    if (!open) return
    const onKey = (e) => e.key === 'Escape' && onClose?.()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 bg-black/40 grid place-items-end sm:place-items-center p-0 sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title}
        className={`bg-white w-full ${wide ? 'sm:max-w-3xl' : 'sm:max-w-md'} rounded-t-2xl sm:rounded-2xl max-h-[92vh] overflow-auto`}
        onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-stone-200 sticky top-0 bg-white">
          <h2 className="font-bold text-lg">{title}</h2>
          <button onClick={onClose} className="w-9 h-9 rounded-full hover:bg-stone-100 text-xl" aria-label={t('common.close')}>×</button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  )
}

export function Field({ label, hint, children }) {
  return (
    <label className="block">
      <span className="block text-sm font-medium text-stone-700 mb-1">{label}</span>
      {children}
      {hint && <span className="block text-xs text-stone-500 mt-1">{hint}</span>}
    </label>
  )
}

export const inputCls = 'w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-base focus:border-green-700 focus:ring-2 focus:ring-green-700/20 outline-none'

export function PageTitle({ children, action }) {
  return (
    <div className="flex items-center justify-between gap-3 mb-5">
      <h1 className="text-2xl font-bold text-stone-900">{children}</h1>
      {action}
    </div>
  )
}
