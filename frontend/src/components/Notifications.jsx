import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { tNotifBody, tNotifTitle } from '../lib/dbText'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { timeAgo } from '../lib/format'
import { autoReadEnabled, speak } from '../lib/voice'
import { useAuth } from '../context/AuthContext'

const TYPE_CODE = { bid: 'B', outbid: 'B', accepted: 'OK', payment: '₹', payment_due: 'P', low_balance: 'W', reward: 'R',
  order: 'O', listing_closed: 'L', bid_rejected: 'B', payout: '₹', cancelled: 'C', system: 'I', message: 'M' }

/** Bell with a live (WebSocket) feed of the user's notifications + toast for new ones. */
export default function Notifications() {
  const { t, i18n } = useTranslation()
  const { user } = useAuth()
  const nav = useNavigate()
  const [items, setItems] = useState([])
  const [open, setOpen] = useState(false)
  const [toast, setToast] = useState(null)
  const timer = useRef()

  useEffect(() => {
    if (!user) return
    supabase.from('notifications').select('*').order('created_at', { ascending: false }).limit(30)
      .then(({ data }) => setItems(data || []))
    const ch = supabase.channel('notifications')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${user.id}` },
        (p) => {
          setItems((xs) => [p.new, ...xs].slice(0, 30))
          setToast(p.new)
          // alerts are written by the server in English; speak() translates when it can
          if (autoReadEnabled()) speak(`${p.new.title}. ${p.new.body || ''}`, i18n.language, { textLang: 'en' })
          clearTimeout(timer.current)
          timer.current = setTimeout(() => setToast(null), 5000)
        })
      .subscribe()
    return () => { supabase.removeChannel(ch); clearTimeout(timer.current) }
  }, [user, i18n])

  const unread = items.filter((n) => !n.is_read).length

  const go = async (n) => {
    setOpen(false)
    if (!n.is_read) {
      await supabase.from('notifications').update({ is_read: true }).eq('id', n.id)
      setItems((xs) => xs.map((x) => (x.id === n.id ? { ...x, is_read: true } : x)))
    }
    const d = n.data || {}
    if (d.listing_id && ['bid', 'outbid', 'listing_closed', 'bid_rejected', 'message'].includes(n.type)) nav(`/listing/${d.listing_id}`)
    else if (d.agricollect_group_id) nav('/agricollect?tab=groups')
    else if (d.transaction_id) nav('/deals')
    else if (d.order_id) nav('/store?tab=orders')
    else if (n.type === 'reward') nav('/rewards')
    else if (n.type === 'low_balance' || d.wallet_entry_id) nav('/wallet')
    else if (n.type === 'message') nav('/deals')
  }

  const markAll = async () => {
    await supabase.from('notifications').update({ is_read: true }).eq('is_read', false)
    setItems((xs) => xs.map((x) => ({ ...x, is_read: true })))
  }

  return (
    <>
      <div className="relative">
        <button onClick={() => setOpen((o) => !o)} aria-label={`${t('nav.notifications')} (${unread})`}
          className="notification-trigger relative w-10 h-10 rounded-full hover:bg-stone-100 grid place-items-center text-stone-600">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/>
          </svg>
          {unread > 0 && <span className="absolute top-1 right-1 min-w-5 h-5 px-1 rounded-full bg-amber-400 text-stone-900 text-xs font-bold grid place-items-center">{unread}</span>}
        </button>
        {open && (
          <div className="absolute end-0 mt-2 w-80 max-h-[70vh] overflow-auto bg-white text-stone-800 rounded-2xl shadow-xl border border-stone-200 z-40">
            <div className="flex justify-between items-center px-4 py-3 border-b border-stone-200">
              <b>{t('notif.title')}</b>
              {unread > 0 && <button className="text-sm text-green-700" onClick={markAll}>{t('notif.markAll')}</button>}
            </div>
            {items.length === 0 && <p className="p-4 text-sm text-stone-500">{t('notif.empty')}</p>}
            {items.map((n) => (
              <button key={n.id} onClick={() => go(n)}
                className={`w-full text-start px-4 py-3 border-b border-stone-100 hover:bg-stone-50 flex gap-3 ${n.is_read ? '' : 'bg-green-50/60'}`}>
                <span className="notification-type-mark" aria-hidden="true">{TYPE_CODE[n.type] || 'I'}</span>
                <span className="min-w-0">
                  <span className="block font-semibold text-sm">{tNotifTitle(n.title)}</span>
                  {n.body && <span className="block text-sm text-stone-600">{tNotifBody(n.body)}</span>}
                  <span className="block text-xs text-stone-400 mt-0.5">{timeAgo(n.created_at)}</span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
      {toast && createPortal(
        <button onClick={() => { go(toast); setToast(null) }} role="status"
          className="fixed bottom-24 sm:bottom-6 start-1/2 -translate-x-1/2 rtl:translate-x-1/2 z-50 bg-stone-900 text-white rounded-2xl shadow-xl px-4 py-3 flex gap-3 max-w-sm text-start">
          <span className="notification-type-mark" aria-hidden="true">{TYPE_CODE[toast.type] || 'I'}</span>
          <span><b className="block text-sm">{tNotifTitle(toast.title)}</b><span className="text-sm text-stone-300">{tNotifBody(toast.body)}</span></span>
        </button>,
        document.body,
      )}
    </>
  )
}
