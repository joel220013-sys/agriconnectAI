import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { supabase, unwrap } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { timeAgo } from '../lib/format'
import { Button, ErrorBox } from './ui'

/** Direct farmer <-> verified buyer real-time chat backed by `public.direct_messages` (Module 2). */
export default function DirectChat({ listingId = null, peerId, peerName, compact = false }) {
  const { t } = useTranslation()
  const { profile } = useAuth()
  const me = profile?.id
  const [msgs, setMsgs] = useState([])
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const endRef = useRef(null)

  const load = useCallback(async () => {
    if (!me || !peerId) return
    let q = supabase.from('direct_messages').select('*')
      .or(`and(sender_id.eq.${me},receiver_id.eq.${peerId}),and(sender_id.eq.${peerId},receiver_id.eq.${me})`)
      .order('created_at', { ascending: true }).limit(100)
    if (listingId) q = q.eq('listing_id', listingId)
    const { data, error: err } = await q
    if (err) { setError(err); return }
    setMsgs(data || [])
    const unreadIds = (data || []).filter((m) => m.receiver_id === me && !m.read_at).map((m) => m.id)
    if (unreadIds.length) {
      supabase.from('direct_messages').update({ read_at: new Date().toISOString() }).in('id', unreadIds).then(() => {})
    }
  }, [me, peerId, listingId])

  useEffect(() => {
    load()
    if (!me || !peerId) return
    const ch = supabase.channel(`dm-${me}-${peerId}-${listingId || 'all'}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'direct_messages' }, (p) => {
        const m = p.new
        const pair = (m.sender_id === me && m.receiver_id === peerId) || (m.sender_id === peerId && m.receiver_id === me)
        if (pair && (!listingId || m.listing_id === listingId)) load()
      })
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [me, peerId, listingId, load])

  // keep the newest message in view by scrolling only the message list (scrollIntoView would also
  // scroll the whole page down to the chat every time a listing opens)
  useEffect(() => {
    const box = endRef.current?.parentElement
    if (box) box.scrollTop = box.scrollHeight
  }, [msgs.length])

  const send = async (e) => {
    e.preventDefault()
    const text = body.trim()
    if (!text || busy || !me || !peerId) return
    setBusy(true); setError(null)
    try {
      unwrap(await supabase.from('direct_messages').insert({
        listing_id: listingId || null,
        sender_id: me,
        receiver_id: peerId,
        body: text,
      }))
      setBody('')
      await load()
    } catch (err) { setError(err) } finally { setBusy(false) }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="text-sm font-semibold text-stone-900">{peerName || t('chat.title')}</div>
        <span className="text-xs text-stone-500">{t('chat.directNote')}</span>
      </div>
      <div className={`${compact ? 'max-h-56' : 'max-h-72'} overflow-y-auto space-y-2 rounded-xl border border-stone-200 bg-stone-50 p-3`}>
        {msgs.length === 0 ? (
          <p className="text-sm text-stone-500 text-center py-4">{t('chat.empty')}</p>
        ) : msgs.map((m) => {
          const mine = m.sender_id === me
          return (
            <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
              <div className={`max-w-[82%] rounded-xl px-3 py-2 text-sm ${mine ? 'bg-green-800 text-white' : 'bg-white border border-stone-200 text-stone-900'}`}>
                <p className="whitespace-pre-wrap break-words">{m.body}</p>
                <span className={`block text-[10px] mt-1 ref ${mine ? 'text-green-100' : 'text-stone-400'}`}>{timeAgo(m.created_at)}</span>
              </div>
            </div>
          )
        })}
        <div ref={endRef} />
      </div>
      <ErrorBox error={error} />
      <form onSubmit={send} className="flex gap-2">
        <input className="flex-1 rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm focus:border-green-700 outline-none"
          maxLength={2000} value={body} onChange={(e) => setBody(e.target.value)} placeholder={t('chat.placeholder')} />
        <Button type="submit" size="sm" loading={busy} disabled={!body.trim()}>{t('chat.send')}</Button>
      </form>
    </div>
  )
}
