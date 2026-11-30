import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { supabase, rpc } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { Badge, Button, Card, Empty, ErrorBox, Field, Loading, Modal, PageTitle } from '../components/ui'
import DirectChat from '../components/DirectChat'
import CropImage from '../components/CropImage'
import { ChatIcon, StarIcon } from '../components/Icons'
import { dateTime, num, rupees } from '../lib/format'
import { cropName } from '../lib/crops'

const TONE = { pending_payment: 'amber', paid: 'sky', completed: 'green', cancelled: 'stone' }

/** Transactions for farmer & buyer: pay, confirm delivery (releases escrow), cancel (refund). */
export default function Deals() {
  const { t } = useTranslation()
  const { profile, refreshProfile } = useAuth()
  const [rows, setRows] = useState(null)
  const [names, setNames] = useState({})
  const [deliver, setDeliver] = useState(null)
  const [chatDeal, setChatDeal] = useState(null)
  const [contact, setContact] = useState({})
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(null)

  const load = async () => {
    const { data } = await supabase.from('transactions').select('*').order('created_at', { ascending: false })
    setRows(data || [])
    const ids = [...new Set((data || []).flatMap((d) => [d.farmer_id, d.buyer_id]))]
    if (ids.length) {
      const { data: ps } = await supabase.from('profiles').select('id, full_name, district').in('id', ids)
      setNames(Object.fromEntries((ps || []).map((p) => [p.id, p])))
    }
  }
  useEffect(() => {
    load()
    const ch = supabase.channel('deals').on('postgres_changes', { event: '*', schema: 'public', table: 'transactions' }, load).subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [])

  const run = async (key, fn, args) => {
    setBusy(key); setError(null)
    try { await rpc(fn, args); await load(); refreshProfile(); setDeliver(null) } catch (e) { setError(e) } finally { setBusy(null) }
  }
  const showContact = async (id) => {
    try { const [c] = await rpc('get_counterparty_contact', { p_transaction_id: id }); setContact((x) => ({ ...x, [id]: c })) } catch (e) { setError(e) }
  }

  if (!rows) return <Loading />
  const isBuyer = profile.role === 'buyer'
  return (
    <div>
      <PageTitle>{t('deal.title')}</PageTitle>
      <ErrorBox error={error} />
      {rows.length === 0 ? <Card><Empty>{t('deal.noDeals')}</Empty></Card> : (
        <div className="space-y-3 mt-3">
          {rows.map((d) => {
            const other = names[isBuyer ? d.farmer_id : d.buyer_id]
            return (
              <Card key={d.id} className="p-4">
                <div className="flex flex-wrap justify-between gap-3">
                  <div className="deal-primary-info">
                    <span className="deal-crop-image" aria-hidden="true"><CropImage id={d.crop_id} rounded="rounded-xl" /></span>
                    <div className="min-w-0">
                      <div className="font-bold text-lg">{cropName(d.crop_id)} · {num(d.quantity)} {t(`common.${d.unit}`)}</div>
                      <div className="ref text-sm text-stone-500">{d.receipt_no} · {dateTime(d.created_at)}</div>
                      <div className="text-sm">{isBuyer ? t('deal.farmer') : t('deal.buyer')}: <b>{other?.full_name || '—'}</b> {other?.district ? `(${other.district})` : ''}</div>
                      {contact[d.id] && <div className="text-sm"><a className="ref text-green-700 font-semibold" href={`tel:${contact[d.id].phone}`}>+{contact[d.id].phone}</a></div>}
                    </div>
                  </div>
                  <div className="text-end">
                    <div className="text-2xl font-extrabold tabular-nums">{rupees(d.total_amount)}</div>
                    <div className="text-sm text-stone-500 tabular-nums">{rupees(d.price_per_unit)} / {t(`common.${d.unit}`)}</div>
                    <div className="flex gap-1 justify-end mt-1 flex-wrap">
                      <Badge tone={TONE[d.status]}>{t(`deal.status_${d.status}`)}</Badge>
                      <Badge tone="stone">{t(`deal.payout_${d.payout_status}`)}</Badge>
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 mt-3">
                  <Link to={`/listing/${d.listing_id}`}><Button size="sm" variant="ghost">{t('common.view')}</Button></Link>
                  {d.status !== 'cancelled' && (
                    <Button size="sm" variant="ghost" onClick={() => setChatDeal(chatDeal?.id === d.id ? null : d)}>
                      <ChatIcon size={15} /> {t('deal.messageParty')}
                    </Button>
                  )}
                  {d.status !== 'cancelled' && !contact[d.id] && <Button size="sm" variant="ghost" onClick={() => showContact(d.id)}>{t('deal.contact')}</Button>}
                  {isBuyer && d.status === 'pending_payment' && <Button size="sm" loading={busy === d.id + 'pay'} onClick={() => run(d.id + 'pay', 'pay_transaction', { p_transaction_id: d.id })}>{t('deal.payNow')}</Button>}
                  {isBuyer && d.status === 'paid' && <Button size="sm" onClick={() => setDeliver(d)}>{t('deal.confirmDelivery')}</Button>}
                  {['pending_payment', 'paid'].includes(d.status) && (
                    <Button size="sm" variant="ghost" loading={busy === d.id + 'c'} onClick={() => {
                      const reason = window.prompt(t('deal.cancelReason'))
                      if (reason !== null) run(d.id + 'c', 'cancel_transaction', { p_transaction_id: d.id, p_reason: reason || null })
                    }}>{t('deal.cancel')}</Button>
                  )}
                </div>
                {chatDeal?.id === d.id && (
                  <div className="mt-4 pt-4 border-t border-stone-200">
                    <DirectChat listingId={d.listing_id} peerId={isBuyer ? d.farmer_id : d.buyer_id} peerName={other?.full_name} compact />
                  </div>
                )}
              </Card>
            )
          })}
        </div>
      )}
      <DeliveryModal deal={deliver} onClose={() => setDeliver(null)} busy={busy === 'deliver'}
        onConfirm={(ok, rating) => run('deliver', 'confirm_delivery', { p_transaction_id: deliver.id, p_quality_ok: ok, p_rating: rating })} />
    </div>
  )
}

function DeliveryModal({ deal, onClose, onConfirm, busy }) {
  const { t } = useTranslation()
  const [ok, setOk] = useState(true)
  const [rating, setRating] = useState(5)
  return (
    <Modal open={!!deal} onClose={onClose} title={t('deal.confirmDelivery')}>
      <div className="space-y-4">
        <label className="flex items-center gap-2"><input type="checkbox" className="w-5 h-5" checked={ok} onChange={(e) => setOk(e.target.checked)} />{t('deal.qualityOk')}</label>
        <Field label={t('deal.rating')}>
          <div className="flex gap-1.5" role="radiogroup" aria-label={t('deal.rating')}>
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} type="button" role="radio" aria-checked={rating === n} aria-label={`${n}`}
                onClick={() => setRating(n)}
                className={`p-1.5 rounded-lg transition-colors ${n <= rating ? 'text-amber-500' : 'text-stone-300 hover:text-stone-400'}`}>
                <StarIcon filled={n <= rating} size={26} />
              </button>
            ))}
          </div>
        </Field>
        {deal && <p className="text-sm text-stone-600 font-mono tabular-nums">{rupees(deal.total_amount)} → {t('deal.payout_released')}</p>}
        <Button className="w-full" size="lg" loading={busy} onClick={() => onConfirm(ok, rating)}>{t('common.confirm')}</Button>
      </div>
    </Modal>
  )
}
