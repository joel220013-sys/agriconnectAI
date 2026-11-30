import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { timeAgo } from '../lib/format'
import { useAuth } from '../context/AuthContext'

const ICON = { bid: '🔔', outbid: '⚠️', accepted: '🎉', payment: '💳', payment_due: '⏳', low_balance: '🪫', reward: '⭐',
  order: '📦', listing_closed: '🔒', bid_rejected: '✖️', payout: '💰', cancelled: '↩️', system: 'ℹ️', message: '💬' }

/** Bell with a live (WebSocket) feed of the user's notifications + toast for new ones. */
export default function Notifications() {
  const { t } = useTranslation()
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
          clearTimeout(timer.current)
          timer.current = setTimeout(() => setToast(null), 5000)
        })
      .subscribe()
    return () => { supabase.removeChannel(ch); clearTimeout(timer.current) }
  }, [user])

  const unread = items.filter((n) => !n.is_read).length

  const go = async (n) => {
    setOpen(false)
    if (!n.is_read) {
      await supabase.from('notifications').update({ is_read: true }).eq('id', n.id)
      setItems((xs) => xs.map((x) => (x.id === n.id ? { ...x, is_read: true } : x)))
    }
    const d = n.data || {}
    if (d.listing_id && ['bid', 'outbid', 'listing_closed', 'bid_rejected'].includes(n.type)) nav(`/listing/${d.listing_id}`)
    else if (d.transaction_id) nav('/deals')
    else if (d.order_id) nav('/store?tab=orders')
    else if (n.type === 'reward') nav('/rewards')
    else if (n.type === 'low_balance' || d.wallet_entry_id) nav('/wallet')
  }

  const markAll = async () => {
    await supabase.from('notifications').update({ is_read: true }).eq('is_read', false)
    setItems((xs) => xs.map((x) => ({ ...x, is_read: true })))
  }

  return (
    <>
      <div className="relative">
        <button onClick={() => setOpen((o) => !o)} aria-label={`${t('nav.notifications')} (${unread})`}
          className="relative w-11 h-11 rounded-full hover:bg-white/10 grid place-items-center text-xl">
          🔔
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
                <span aria-hidden>{ICON[n.type] || '🔔'}</span>
                <span className="min-w-0">
                  <span className="block font-semibold text-sm">{n.title}</span>
                  {n.body && <span className="block text-sm text-stone-600">{n.body}</span>}
                  <span className="block text-xs text-stone-400 mt-0.5">{timeAgo(n.created_at)}</span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
      {toast && (
        <button onClick={() => { go(toast); setToast(null) }} role="status"
          className="fixed bottom-24 sm:bottom-6 start-1/2 -translate-x-1/2 rtl:translate-x-1/2 z-50 bg-stone-900 text-white rounded-2xl shadow-xl px-4 py-3 flex gap-3 max-w-sm text-start">
          <span aria-hidden>{ICON[toast.type] || '🔔'}</span>
          <span><b className="block text-sm">{toast.title}</b><span className="text-sm text-stone-300">{toast.body}</span></span>
        </button>
      )}
    </>
  )
}
