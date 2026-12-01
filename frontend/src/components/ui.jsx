import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'

export function Button({ variant = 'primary', size = 'md', className = '', loading, children, ...props }) {
  const sizes = { sm: 'px-3 py-2 text-sm', md: 'px-4 py-2.5', lg: 'px-6 py-3 text-base' }
  const variants = {
    primary: 'bg-green-800 text-white hover:bg-green-900',
    secondary: 'bg-white text-green-900 border border-stone-300 hover:bg-green-50',
    ghost: 'text-stone-700 hover:bg-stone-100',
    danger: 'bg-red-700 text-white hover:bg-red-800',
    amber: 'bg-amber-400 text-stone-900 hover:bg-amber-300',
  }
  return (
    <button className={`button-base inline-flex items-center justify-center gap-2 rounded-xl font-semibold disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green-700 ${sizes[size]} ${variants[variant]} ${className}`} disabled={loading || props.disabled} {...props}>
      {loading && <Spinner small />}
      {children}
    </button>
  )
}

export function Card({ className = '', children, ...props }) {
  return <div className={`surface-card rounded-2xl bg-white border border-stone-200 ${className}`} {...props}>{children}</div>
}

export function Stat({ label, value, sub, tone = 'green' }) {
  return (
    <Card className={`stat-card stat-${tone} p-4 sm:p-5`}>
      <div className="text-sm font-medium text-stone-500">{label}</div>
      <div className="mt-2 text-2xl sm:text-3xl font-bold text-stone-900 tabular-nums truncate">{value}</div>
      {sub && <div className="mt-1 text-xs text-stone-500">{sub}</div>}
    </Card>
  )
}

export function Badge({ tone = 'stone', className = '', children }) {
  const tones = {
    green: 'bg-green-100 text-green-900', amber: 'bg-amber-100 text-amber-950', red: 'bg-red-100 text-red-900',
    sky: 'bg-sky-100 text-sky-900', stone: 'bg-stone-100 text-stone-700', violet: 'bg-emerald-50 text-emerald-900 border border-emerald-200',
  }
  return <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md font-mono text-[11px] font-medium ${tones[tone] || tones.stone} ${className}`}>{children}</span>
}

export function Spinner({ small }) {
  return <span className={`inline-block animate-spin rounded-full border-2 border-current border-r-transparent ${small ? 'w-4 h-4' : 'w-8 h-8 text-green-700'}`} role="status" aria-label="loading" />
}

export function Loading() {
  const { t } = useTranslation()
  return <div className="py-16 grid place-items-center gap-3 text-stone-500"><Spinner />{t('common.loading')}</div>
}

export function Empty({ children }) {
  return <div className="empty-state py-12 px-5 text-center text-stone-500">{children}</div>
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
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', onKey)
    }
  }, [open, onClose])
  if (!open) return null
  return createPortal(
    <div className="fixed inset-0 z-50 bg-black/45 grid place-items-end sm:place-items-center p-0 sm:p-6" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title}
        className={`bg-white w-full ${wide ? 'sm:max-w-3xl' : 'sm:max-w-md'} rounded-t-2xl sm:rounded-2xl max-h-[88vh] sm:max-h-[84vh] flex flex-col overflow-hidden`}
        onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-stone-200 bg-white shrink-0">
          <h2 className="font-bold text-base sm:text-lg text-stone-900">{title}</h2>
          <button onClick={onClose} className="w-8 h-8 rounded-full hover:bg-stone-100 text-stone-600 grid place-items-center text-xl leading-none" aria-label={t('common.close')}>×</button>
        </div>
        <div className="p-4 sm:p-5 overflow-y-auto flex-1 min-h-0">{children}</div>
      </div>
    </div>,
    document.body,
  )
}

/** `group`: use for a set of buttons. A <label> can pass taps on to its first button. */
export function Field({ label, hint, group, children }) {
  const Tag = group ? 'div' : 'label'
  return (
    <Tag className="block min-w-0" {...(group ? { role: 'group', 'aria-label': label } : {})}>
      <span className="block text-sm font-medium text-stone-700 mb-1">{label}</span>
      {children}
      {hint && <span className="block text-xs text-stone-500 mt-1">{hint}</span>}
    </Tag>
  )
}

export const inputCls = 'w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-base focus:border-green-700 focus:ring-2 focus:ring-green-700/20 outline-none'

export function PhotoBanner({ image, label, title, detail, action, className = '' }) {
  return (
    <section className={`photo-banner ${className}`}>
      <img src={image} alt="" aria-hidden="true" loading="lazy" decoding="async" />
      <div className="photo-banner-overlay" aria-hidden="true" />
      <div className="photo-banner-content">
        <div className="photo-banner-copy">
          {label && <p className="photo-banner-label">{label}</p>}
          <h1>{title}</h1>
          {detail && <p className="photo-banner-detail">{detail}</p>}
        </div>
        {action && <div className="photo-banner-action-wrap">{action}</div>}
      </div>
    </section>
  )
}

export function PageTitle({ children, action }) {
  return (
    <div className="page-title flex items-end justify-between gap-4 mb-7">
      <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-stone-900">{children}</h1>
      {action}
    </div>
  )
}
