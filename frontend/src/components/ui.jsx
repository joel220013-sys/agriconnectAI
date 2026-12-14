import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'

export function Button({ variant = 'primary', size = 'md', className = '', loading, children, ...props }) {
  const sizes = { sm: 'px-3.5 py-2 text-sm !min-h-9', md: 'px-5 py-2.5 text-[0.94rem]', lg: 'px-7 py-3.5 text-base !min-h-[52px]' }
  const variants = {
    primary: 'btn-primary',
    secondary: 'bg-white text-stone-800 border border-stone-200 shadow-sm hover:border-green-400 hover:text-green-800',
    ghost: 'text-stone-700 hover:bg-stone-100',
    danger: 'bg-gradient-to-br from-red-500 to-red-700 text-white shadow-md shadow-red-700/20',
    amber: 'btn-amber',
  }
  return (
    <button className={`button-base inline-flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed ${sizes[size]} ${variants[variant]} ${className}`} disabled={loading || props.disabled} {...props}>
      {loading && <Spinner small />}
      {children}
    </button>
  )
}

export function Card({ className = '', children, ...props }) {
  return <div className={`surface-card bg-white border ${className}`} {...props}>{children}</div>
}

export function Stat({ label, value, sub, tone = 'green' }) {
  return (
    <Card className={`stat-card stat-${tone} p-5`}>
      <div className="stat-label pe-6">{label}</div>
      <div className="stat-value text-2xl sm:text-[2rem] tabular-nums truncate">{value}</div>
      {sub && <div className="mt-1 text-xs font-medium text-stone-500">{sub}</div>}
    </Card>
  )
}

export function Badge({ tone = 'stone', className = '', children }) {
  const tones = {
    green: 'bg-green-50 text-green-800 ring-1 ring-inset ring-green-200', amber: 'bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200',
    red: 'bg-red-50 text-red-700 ring-1 ring-inset ring-red-200', sky: 'bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-200',
    stone: 'bg-stone-100 text-stone-600 ring-1 ring-inset ring-stone-200', violet: 'bg-violet-50 text-violet-700 ring-1 ring-inset ring-violet-200',
  }
  return <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold whitespace-nowrap ${tones[tone] || tones.stone} ${className}`}>{children}</span>
}

export function Spinner({ small }) {
  return <span className={`inline-block animate-spin rounded-full border-2 border-current border-r-transparent ${small ? 'w-4 h-4' : 'w-9 h-9 text-green-500 border-[3px]'}`} role="status" aria-label="loading" />
}

export function Loading() {
  const { t } = useTranslation()
  return <div className="py-20 grid place-items-center gap-3 text-sm font-semibold text-stone-500"><Spinner />{t('common.loading')}</div>
}

export function Empty({ children }) {
  return <div className="empty-state py-12 px-5 text-center text-stone-500">{children}</div>
}

export function ErrorBox({ error }) {
  if (!error) return null
  return <div role="alert" className="rounded-2xl bg-red-50 border border-red-200 text-red-800 px-4 py-3 text-sm font-medium">{String(error.message || error)}</div>
}

export function Success({ children }) {
  if (!children) return null
  return <div role="status" className="rounded-2xl bg-green-50 border border-green-200 text-green-800 px-4 py-3 text-sm font-medium">{children}</div>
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
    <div className="fixed inset-0 z-50 bg-stone-950/55 backdrop-blur-sm grid place-items-end sm:place-items-center p-0 sm:p-6" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title}
        className={`bg-white w-full ${wide ? 'sm:max-w-3xl' : 'sm:max-w-md'} rounded-t-[28px] sm:rounded-3xl max-h-[88vh] sm:max-h-[84vh] flex flex-col overflow-hidden`}
        onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-6 py-4 border-b border-stone-100 bg-white shrink-0">
          <h2 className="font-bold text-lg sm:text-xl text-stone-950">{title}</h2>
          <button onClick={onClose} className="w-9 h-9 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-600 grid place-items-center text-xl leading-none" aria-label={t('common.close')}>×</button>
        </div>
        <div className="p-5 sm:p-6 overflow-y-auto flex-1 min-h-0">{children}</div>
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
      <span className="block text-sm font-semibold text-stone-700 mb-1.5">{label}</span>
      {children}
      {hint && <span className="block text-xs text-stone-500 mt-1">{hint}</span>}
    </Tag>
  )
}

export const inputCls = 'w-full rounded-xl border border-stone-200 bg-stone-50/70 px-3.5 py-2.5 text-base text-stone-900 placeholder:text-stone-400 transition focus:bg-white focus:border-green-500 focus:ring-4 focus:ring-green-500/15 outline-none'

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
      <h1>{children}</h1>
      {action}
    </div>
  )
}
