import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { api } from '../../lib/api'
import { date, num, rupees } from '../../lib/format'
import { cropName } from '../../lib/crops'
import { useAuth } from '../../context/AuthContext'
import CropPicker from '../../components/CropPicker'
import CropImage from '../../components/CropImage'
import { Badge, Button, Card, Empty, ErrorBox, Field, inputCls, Loading, Modal, PhotoBanner, Stat, Success } from '../../components/ui'
import { GroupCard, HowItWorks, TabBar } from '../../components/agricollect/AgriCollectParts'

const TABS = ['requirements', 'groups']
const STRATEGIES = ['best_match', 'nearest', 'fewest_farmers']
const inDays = (d) => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10)

/** AgriCollect for bulk buyers: post a requirement, compare farmer groups, confirm, pay into escrow, confirm delivery. */
export default function BuyerAgriCollect() {
  const { t } = useTranslation()
  const { profile } = useAuth()
  const [params, setParams] = useSearchParams()
  const tab = TABS.includes(params.get('tab')) ? params.get('tab') : 'requirements'
  const [reqs, setReqs] = useState([])
  const [groups, setGroups] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(null)
  const [adding, setAdding] = useState(false)
  const [compare, setCompare] = useState(null)

  const load = useCallback(async () => {
    setError(null)
    try {
      const [r, g] = await Promise.all([api('/agricollect/requirements'), api('/agricollect/groups')])
      setReqs(r); setGroups(g)
    } catch (e) { setError(e) } finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])

  const act = async (key, path, done, body) => {
    setBusy(key); setError(null); setMsg(null)
    try {
      const r = await api(path, { method: 'POST', body })
      setMsg(typeof done === 'function' ? done(r) : done)
      await load()
      return r
    } catch (e) { setError(e) } finally { setBusy(null) }
  }

  if (loading) return <Loading />
  const active = groups.filter((g) => ['proposed', 'farmers_approved', 'payment_due', 'confirmed'].includes(g.status))
  const held = groups.filter((g) => g.status === 'confirmed').reduce((s, g) => s + (g.held_amount || 0), 0)
  const needAction = groups.filter((g) => ['farmers_approved', 'payment_due', 'confirmed'].includes(g.status)).length

  const groupActions = (g) => {
    const b = busy === g.id
    if (g.status === 'farmers_approved') return (
      <>
        <Button size="sm" loading={b} onClick={() => act(g.id, `/agricollect/groups/${g.id}/confirm`, (r) => r.status === 'confirmed' ? t('agricollect.confirmedHeld') : t('agricollect.paymentDueMsg'))}>{t('agricollect.confirmPay', { amount: rupees(g.order_value) })}</Button>
        <Button size="sm" variant="ghost" disabled={b} onClick={() => window.confirm(t('agricollect.cancelConfirm')) && act(g.id, `/agricollect/groups/${g.id}/cancel`, t('agricollect.cancelled'))}>{t('agricollect.cancelOrder')}</Button>
      </>
    )
    if (g.status === 'payment_due') return (
      <>
        <Button size="sm" loading={b} onClick={() => act(g.id, `/agricollect/groups/${g.id}/pay`, t('agricollect.confirmedHeld'))}>{t('agricollect.payNow', { amount: rupees(g.order_value) })}</Button>
        <Link to="/wallet" className="text-sm font-semibold text-green-800 self-center">{t('agricollect.addMoney')}</Link>
        <Button size="sm" variant="ghost" disabled={b} onClick={() => act(g.id, `/agricollect/groups/${g.id}/cancel`, t('agricollect.cancelled'))}>{t('agricollect.cancelOrder')}</Button>
      </>
    )
    if (g.status === 'confirmed') return (
      <>
        <Button size="sm" loading={b} onClick={() => window.confirm(t('agricollect.deliveredConfirm')) && act(g.id, `/agricollect/groups/${g.id}/delivered`, t('agricollect.deliveredMsg'))}>{t('agricollect.markDelivered')}</Button>
        <Button size="sm" variant="ghost" disabled={b} onClick={() => window.confirm(t('agricollect.cancelRefundConfirm')) && act(g.id, `/agricollect/groups/${g.id}/cancel`, t('agricollect.refunded'))}>{t('agricollect.cancelOrder')}</Button>
      </>
    )
    if (g.status === 'proposed') return (
      <Button size="sm" variant="ghost" disabled={b} onClick={() => act(g.id, `/agricollect/groups/${g.id}/cancel`, t('agricollect.cancelled'))}>{t('agricollect.cancelOrder')}</Button>
    )
    return null
  }

  return (
    <div className="space-y-5 min-w-0">
      <PhotoBanner image="/images/produce-market.png" label={t('agricollect.badge')} title={t('agricollect.title')}
        detail={t('agricollect.buyerSub')}
        action={<Button variant="amber" onClick={() => setAdding(true)}>{t('agricollect.postRequirement')}</Button>} />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label={t('agricollect.openReqs')} value={num(reqs.filter((r) => r.status === 'open').length)} />
        <Stat label={t('agricollect.activeOrders')} value={num(active.length)} tone="amber" />
        <Stat label={t('agricollect.inEscrow')} value={rupees(held)} tone="sky" />
        <Stat label={t('wallet.balance')} value={rupees(profile?.wallet?.balance)} />
      </div>

      <TabBar tabs={TABS} tab={tab} onChange={(k) => setParams({ tab: k })} counts={{ groups: needAction }} />
      <ErrorBox error={error} />
      <Success>{msg}</Success>

      {tab === 'requirements' && (
        <>
          {reqs.length === 0 ? (
            <Card><Empty>
              <p>{t('agricollect.noReqs')}</p>
              <Button className="mt-3" onClick={() => setAdding(true)}>{t('agricollect.postRequirement')}</Button>
            </Empty></Card>
          ) : (
            <div className="grid md:grid-cols-2 gap-3">
              {reqs.map((r) => (
                <Card key={r.id} className="p-4 flex gap-3">
                  <CropImage id={r.crop_id} className="w-16 h-16 shrink-0" />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-bold text-stone-900">{cropName(r.crop_id) || r.crop_name}{r.variety ? ` · ${r.variety}` : ''}</h3>
                      <Badge tone={{ open: 'amber', grouped: 'sky', fulfilled: 'green', cancelled: 'stone' }[r.status]}>{t(`agricollect.req_${r.status}`)}</Badge>
                    </div>
                    <p className="text-sm text-stone-700">{t('agricollect.needs', { qty: num(r.quantity_qtl, 1), price: rupees(r.target_price) })} · {t('agricollect.minGradeShort', { g: r.min_grade })}</p>
                    <p className="text-xs text-stone-500">{t('agricollect.deliverTo', { place: r.delivery_place, date: date(r.deadline) })} · {t('agricollect.withinKm', { km: num(r.max_distance_km) })}</p>
                    <div className="flex flex-wrap gap-2 pt-1">
                      {r.status === 'open' && <Button size="sm" onClick={() => setCompare(r)}>{t('agricollect.findGroups')}</Button>}
                      {r.latest_group_id && r.status !== 'open' && <Button size="sm" variant="secondary" onClick={() => setParams({ tab: 'groups' })}>{t('agricollect.viewOrder')}</Button>}
                      {['open', 'grouped'].includes(r.status) && (
                        <Button size="sm" variant="ghost" disabled={busy === r.id} onClick={() => window.confirm(t('agricollect.cancelReqConfirm')) && act(r.id, `/agricollect/requirements/${r.id}/cancel`, t('agricollect.cancelled'))}>{t('agricollect.cancelReq')}</Button>
                      )}
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          )}
          <HowItWorks role="buyer" />
        </>
      )}

      {tab === 'groups' && (
        groups.length === 0 ? <Card><Empty>{t('agricollect.noOrders')}</Empty></Card> : (
          <div className="space-y-3">{groups.map((g) => <GroupCard key={g.id} g={g} busy={busy === g.id} actions={groupActions(g)} />)}</div>
        )
      )}

      <RequirementForm open={adding} onClose={() => setAdding(false)} onSaved={(r) => { setAdding(false); setMsg(t('agricollect.reqPosted')); load(); setCompare(r) }} />
      <Compare req={compare} onClose={() => setCompare(null)}
        onPropose={async (strategy) => {
          const r = await act(compare.id, `/agricollect/requirements/${compare.id}/propose`, t('agricollect.proposed'), { strategy })
          if (r) { setCompare(null); setParams({ tab: 'groups' }) }
        }} busy={busy === compare?.id} />
    </div>
  )
}

function RequirementForm({ open, onClose, onSaved }) {
  const { t } = useTranslation()
  const blank = () => ({ crop_id: '', variety: '', min_grade: 'B', quantity_qtl: '', target_price: '', delivery_place: '', delivery_district: '',
    delivery_state: 'Karnataka', delivery_lat: null, delivery_lng: null, max_distance_km: 150, deadline: inDays(10), notes: '' })
  const [f, setF] = useState(blank)
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  useEffect(() => { if (open) { setF(blank()); setError(null) } }, [open])
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const useGps = () => navigator.geolocation?.getCurrentPosition(
    (pos) => setF((x) => ({ ...x, delivery_lat: +pos.coords.latitude.toFixed(4), delivery_lng: +pos.coords.longitude.toFixed(4) })),
    () => setError(t('agricollect.gpsFailed')))

  const save = async (e) => {
    e.preventDefault()
    if (!f.crop_id) return setError(t('agricollect.pickCrop'))
    setSaving(true); setError(null)
    try {
      const r = await api('/agricollect/requirements', { method: 'POST', body: { ...f, quantity_qtl: +f.quantity_qtl, target_price: +f.target_price, max_distance_km: +f.max_distance_km } })
      onSaved(r)
    } catch (err) { setError(err) } finally { setSaving(false) }
  }

  return (
    <Modal open={open} onClose={onClose} title={t('agricollect.postRequirement')} wide>
      <form onSubmit={save} className="space-y-4">
        <Field group label={t('agricollect.crop')}><CropPicker value={f.crop_id} onChange={(c) => setF((x) => ({ ...x, crop_id: c?.id || '' }))} /></Field>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label={t('agricollect.variety')} hint={t('agricollect.varietyAny')}><input className={inputCls} value={f.variety} onChange={set('variety')} maxLength={80} /></Field>
          <Field label={t('agricollect.minGrade')}>
            <select className={inputCls} value={f.min_grade} onChange={set('min_grade')}>
              {['A', 'B', 'C'].map((g) => <option key={g} value={g}>{t(`agricollect.grade${g}`)}</option>)}
            </select>
          </Field>
          <Field label={t('agricollect.quantityQtl')}><input className={inputCls} type="number" min="1" step="0.1" required value={f.quantity_qtl} onChange={set('quantity_qtl')} /></Field>
          <Field label={t('agricollect.targetPrice')}><input className={inputCls} type="number" min="1" required value={f.target_price} onChange={set('target_price')} /></Field>
          <Field label={t('agricollect.deliveryPlace')}><input className={inputCls} required minLength={2} value={f.delivery_place} onChange={set('delivery_place')} /></Field>
          <Field label={t('agricollect.district')}><input className={inputCls} value={f.delivery_district} onChange={set('delivery_district')} /></Field>
          <Field label={t('agricollect.state')}><input className={inputCls} value={f.delivery_state} onChange={set('delivery_state')} /></Field>
          <Field label={t('agricollect.deadline')}><input className={inputCls} type="date" required min={inDays(0)} value={f.deadline} onChange={set('deadline')} /></Field>
          <Field label={t('agricollect.maxDistance')}>
            <select className={inputCls} value={f.max_distance_km} onChange={set('max_distance_km')}>
              {[50, 100, 150, 250, 500].map((k) => <option key={k} value={k}>{k} km</option>)}
            </select>
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Button type="button" size="sm" variant="secondary" onClick={useGps}>{t('agricollect.useGpsDelivery')}</Button>
          <span className="text-stone-500">{f.delivery_lat != null ? t('agricollect.gpsSet') : t('agricollect.gpsHintDelivery')}</span>
        </div>
        <Field label={t('agricollect.notes')} hint={t('agricollect.optional')}><textarea className={inputCls} rows={2} maxLength={500} value={f.notes} onChange={set('notes')} /></Field>
        <ErrorBox error={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" loading={saving}>{t('agricollect.post')}</Button>
        </div>
      </form>
    </Modal>
  )
}

/** Side-by-side comparison of the three grouping strategies; the buyer picks one to invite those farmers. */
function Compare({ req, onClose, onPropose, busy }) {
  const { t } = useTranslation()
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  useEffect(() => {
    if (!req) return
    setData(null); setError(null)
    api(`/agricollect/requirements/${req.id}/preview`).then(setData).catch(setError)
  }, [req])
  if (!req) return null
  return (
    <Modal open onClose={onClose} title={t('agricollect.compareTitle', { crop: cropName(req.crop_id), qty: num(req.quantity_qtl, 1) })} wide>
      <ErrorBox error={error} />
      {!data && !error && <Loading />}
      {data && (
        data.candidates === 0 ? <Empty>{t('agricollect.noCandidates')}</Empty> : (
          <div className="space-y-3">
            <p className="text-sm text-stone-600">{t('agricollect.candidates', { n: data.candidates })}</p>
            <div className="grid md:grid-cols-3 gap-3">
              {STRATEGIES.map((s) => {
                const o = data.options[s]
                return (
                  <div key={s} className={`rounded-2xl border p-4 flex flex-col gap-2 ${s === 'best_match' ? 'border-green-700 bg-green-50/50' : 'border-stone-200'}`}>
                    <div className="font-bold text-stone-900">{t(`agricollect.strategy_${s}`)}</div>
                    <p className="text-xs text-stone-500">{t(`agricollect.strategyHelp_${s}`)}</p>
                    <dl className="text-sm space-y-1 tabular-nums">
                      {[
                        [t('agricollect.farmersN'), num(o.farmers)],
                        [t('agricollect.quantity'), `${num(o.total_qtl, 1)} / ${num(o.required_qtl, 1)} ${t('agricollect.qtl')}`],
                        [t('agricollect.coverage'), `${num(o.coverage_pct)}%`],
                        [t('agricollect.avgDistance'), o.avg_distance_km != null ? `${num(o.avg_distance_km)} km` : '—'],
                        [t('agricollect.matchScore'), num(o.match_score)],
                        [t('agricollect.orderValue'), rupees(o.order_value)],
                        [t('agricollect.transport'), rupees(o.transport_cost)],
                        [t('agricollect.packaging'), rupees(o.packaging_cost)],
                        [t('agricollect.farmersReceive'), rupees(o.farmers_receive)],
                      ].map(([k, v]) => <div key={k} className="flex justify-between gap-2"><dt className="text-stone-500">{k}</dt><dd className="font-medium text-right">{v}</dd></div>)}
                    </dl>
                    <details className="text-xs text-stone-600">
                      <summary className="cursor-pointer">{t('agricollect.whoIsIn')}</summary>
                      <ul className="mt-1 space-y-0.5">
                        {o.members.map((m) => <li key={m.produce_id}>{m.farmer} · {m.village || m.district} · {num(m.committed_qtl, 1)} {t('agricollect.qtl')} · {t('agricollect.grade')} {m.quality_grade}{m.distance_km != null ? ` · ${num(m.distance_km)} km` : ''}</li>)}
                      </ul>
                    </details>
                    <Button size="sm" className="mt-auto" loading={busy} disabled={!o.members.length} onClick={() => onPropose(s)}>{t('agricollect.inviteThese')}</Button>
                  </div>
                )
              })}
            </div>
            <p className="text-xs text-stone-500">{t('agricollect.costNote')}</p>
          </div>
        )
      )}
    </Modal>
  )
}
