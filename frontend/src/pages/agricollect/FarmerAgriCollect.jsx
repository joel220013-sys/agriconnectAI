import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { api } from '../../lib/api'
import { date, num, rupees } from '../../lib/format'
import { cropName } from '../../lib/crops'
import CropPicker from '../../components/CropPicker'
import CropImage from '../../components/CropImage'
import { Badge, Button, Card, Empty, ErrorBox, Field, inputCls, Loading, Modal, PhotoBanner, Stat, Success } from '../../components/ui'
import { GroupCard, HowItWorks, NearbyMap, ScorePill, TabBar } from '../../components/agricollect/AgriCollectParts'

const TABS = ['produce', 'groups', 'demand', 'nearby', 'earnings']
const today = () => new Date().toISOString().slice(0, 10)

/** AgriCollect for farmers: list produce, join bulk-order groups, see nearby farmers and earnings. */
export default function FarmerAgriCollect() {
  const { t } = useTranslation()
  const [params, setParams] = useSearchParams()
  const tab = TABS.includes(params.get('tab')) ? params.get('tab') : 'produce'
  const [dash, setDash] = useState(null)
  const [produce, setProduce] = useState([])
  const [groups, setGroups] = useState([])
  const [demand, setDemand] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(null)
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState(null)

  const load = useCallback(async () => {
    setError(null)
    try {
      const [d, p, g, dm] = await Promise.all([api('/agricollect/farmer/dashboard'), api('/agricollect/produce'),
        api('/agricollect/groups'), api('/agricollect/demand')])
      setDash(d); setProduce(p); setGroups(g); setDemand(dm)
    } catch (e) { setError(e) } finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])

  const act = async (key, path, body, done) => {
    setBusy(key); setError(null); setMsg(null)
    try { await api(path, { method: 'POST', body }); setMsg(done); await load() } catch (e) { setError(e) } finally { setBusy(null) }
  }

  const invites = groups.filter((g) => g.status === 'proposed' && g.members.some((m) => m.is_me && m.status === 'invited'))
  if (loading) return <Loading />

  return (
    <div className="space-y-5 min-w-0">
      <PhotoBanner image="/images/farmer-field-hero.png" label={t('agricollect.badge')} title={t('agricollect.title')}
        detail={t('agricollect.farmerSub')}
        action={<Button variant="amber" onClick={() => setAdding(true)}>{t('agricollect.addProduce')}</Button>} />

      {dash && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Stat label={t('agricollect.availableNow')} value={`${num(dash.available_qtl, 1)} ${t('agricollect.qtl')}`} sub={t('agricollect.committedSub', { n: num(dash.committed_qtl, 1) })} />
          <Stat label={t('agricollect.invitations')} value={num(dash.invitations)} tone="amber" />
          <Stat label={t('agricollect.expected')} value={rupees(dash.expected_earnings)} sub={t('agricollect.activeGroups', { n: dash.active_groups })} tone="sky" />
          <Stat label={t('agricollect.paidTotal')} value={rupees(dash.paid_total)} sub={t('agricollect.completedN', { n: dash.completed })} />
        </div>
      )}

      <TabBar tabs={TABS} tab={tab} onChange={(k) => setParams({ tab: k })} counts={{ groups: invites.length, demand: demand.length }} />
      <ErrorBox error={error} />
      <Success>{msg}</Success>

      {tab === 'produce' && (
        <>
          {produce.length === 0 ? (
            <Card><Empty>
              <p>{t('agricollect.noProduce')}</p>
              <Button className="mt-3" onClick={() => setAdding(true)}>{t('agricollect.addProduce')}</Button>
            </Empty></Card>
          ) : (
            <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-3">
              {produce.map((p) => <ProduceCard key={p.id} p={p} busy={busy === p.id}
                onEdit={() => setEditing(p)}
                onWithdraw={() => window.confirm(t('agricollect.withdrawConfirm')) && act(p.id, `/agricollect/produce/${p.id}/withdraw`, null, t('agricollect.withdrawn'))} />)}
            </div>
          )}
          <HowItWorks role="farmer" />
        </>
      )}

      {tab === 'groups' && (
        groups.length === 0 ? <Card><Empty>{t('agricollect.noGroups')}</Empty></Card> : (
          <div className="space-y-3">
            {groups.map((g) => {
              const invited = g.status === 'proposed' && g.members.some((m) => m.is_me && m.status === 'invited')
              return <GroupCard key={g.id} g={g} busy={busy === g.id} actions={invited && (
                <>
                  <Button size="sm" loading={busy === g.id} onClick={() => act(g.id, `/agricollect/groups/${g.id}/respond`, { approve: true }, t('agricollect.approved'))}>{t('agricollect.approve')}</Button>
                  <Button size="sm" variant="secondary" disabled={busy === g.id} onClick={() => act(g.id, `/agricollect/groups/${g.id}/respond`, { approve: false }, t('agricollect.declined'))}>{t('agricollect.decline')}</Button>
                </>
              )} />
            })}
          </div>
        )
      )}

      {tab === 'demand' && (
        demand.length === 0 ? <Card><Empty>{produce.some((p) => p.status === 'open') ? t('agricollect.noDemand') : t('agricollect.noDemandAdd')}</Empty></Card> : (
          <div className="grid md:grid-cols-2 gap-3">
            {demand.map((d) => (
              <Card key={d.requirement_id} className="p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-bold text-stone-900">{cropName(d.crop_id) || d.crop_name}</h3>
                  <ScorePill score={d.match_score} />
                </div>
                <p className="text-sm text-stone-600">{t('agricollect.needs', { qty: num(d.required_qtl, 1), price: rupees(d.target_price) })}</p>
                <p className="text-sm text-stone-600">{t('agricollect.deliverTo', { place: d.delivery_place, date: date(d.deadline) })}{d.distance_km != null ? ` · ${num(d.distance_km)} km` : ''}</p>
                <div className="rounded-xl bg-green-50 border border-green-200 px-3 py-2 text-sm">
                  {t('agricollect.youCould', { qty: num(Math.min(d.my_available_qtl, d.required_qtl), 1) })} <b className="text-green-900">{rupees(d.estimated_earnings)}</b>
                  <div className="text-xs text-stone-500">{t('agricollect.estimateNote')}</div>
                </div>
              </Card>
            ))}
          </div>
        )
      )}

      {tab === 'nearby' && <Nearby produce={produce} location={dash?.location} />}

      {tab === 'earnings' && (
        <Card className="p-4 sm:p-5">
          <h2 className="font-bold text-stone-900 mb-3">{t('agricollect.earningsTitle')}</h2>
          {groups.filter((g) => g.members.some((m) => m.is_me && m.status === 'approved')).length === 0 ? <Empty>{t('agricollect.noEarnings')}</Empty> : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[520px]">
                <thead><tr className="text-left text-xs text-stone-500 border-b border-stone-200">
                  <th className="py-2 font-medium">{t('agricollect.order')}</th><th className="py-2 font-medium text-right">{t('agricollect.quantity')}</th>
                  <th className="py-2 font-medium text-right">{t('agricollect.gross')}</th><th className="py-2 font-medium text-right">{t('agricollect.costs')}</th>
                  <th className="py-2 font-medium text-right">{t('agricollect.net')}</th><th className="py-2 font-medium">{t('agricollect.payment')}</th>
                </tr></thead>
                <tbody>
                  {groups.flatMap((g) => g.members.filter((m) => m.is_me && m.status === 'approved').map((m, i) => (
                    <tr key={g.id + i} className="border-b border-stone-100">
                      <td className="py-2"><div className="font-medium">{cropName(g.crop_id) || g.crop_name}</div><div className="text-xs font-mono text-stone-500">{g.order_no}</div></td>
                      <td className="py-2 text-right tabular-nums">{num(m.committed_qtl, 1)}</td>
                      <td className="py-2 text-right tabular-nums">{rupees(m.gross_amount)}</td>
                      <td className="py-2 text-right tabular-nums">− {rupees((m.transport_share || 0) + (m.packaging_share || 0))}</td>
                      <td className="py-2 text-right tabular-nums font-semibold">{rupees(m.net_amount)}</td>
                      <td className="py-2">{m.paid_at ? <Badge tone="green">{t('agricollect.paid')}</Badge> : g.status === 'confirmed' ? <Badge tone="sky">{t('agricollect.held')}</Badge> : g.status === 'cancelled' ? <Badge>{t('agricollect.status_cancelled')}</Badge> : <Badge tone="amber">{t('agricollect.pending')}</Badge>}</td>
                    </tr>
                  )))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      <ProduceForm open={adding} location={dash?.location} onClose={() => setAdding(false)}
        onSaved={() => { setAdding(false); setMsg(t('agricollect.added')); setParams({ tab: 'produce' }); load() }} />
      <EditProduce p={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); setMsg(t('agricollect.saved')); load() }} />
    </div>
  )
}

function ProduceCard({ p, busy, onEdit, onWithdraw }) {
  const { t } = useTranslation()
  const available = p.quantity_qtl - p.committed_qtl - p.sold_qtl
  const tone = { open: 'green', withdrawn: 'stone', sold: 'sky' }[p.status]
  return (
    <Card className="p-4 flex gap-3">
      <CropImage id={p.crop_id} className="w-16 h-16 shrink-0" />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-bold text-stone-900 truncate">{cropName(p.crop_id) || p.crop_name}{p.variety ? ` · ${p.variety}` : ''}</h3>
          <Badge tone={tone}>{t(`agricollect.produce_${p.status}`)}</Badge>
        </div>
        <p className="text-sm text-stone-700 tabular-nums">
          <b>{num(available, 1)}</b> {t('agricollect.qtlFree')} · {t('agricollect.grade')} {p.quality_grade}
        </p>
        <p className="text-xs text-stone-500">
          {t('agricollect.ofTotal', { total: num(p.quantity_qtl, 1), committed: num(p.committed_qtl, 1), sold: num(p.sold_qtl, 1) })}
        </p>
        <p className="text-xs text-stone-500">{t('agricollect.harvest')}: {date(p.harvest_date)} · {p.village ? `${p.village}, ` : ''}{p.district}</p>
        {p.status === 'open' && (
          <div className="flex gap-2 pt-1">
            <Button size="sm" variant="secondary" onClick={onEdit}>{t('agricollect.edit')}</Button>
            <Button size="sm" variant="ghost" loading={busy} onClick={onWithdraw}>{t('agricollect.withdraw')}</Button>
          </div>
        )}
      </div>
    </Card>
  )
}

function ProduceForm({ open, location, onClose, onSaved }) {
  const { t } = useTranslation()
  const blank = () => ({ crop_id: '', variety: '', quantity_qtl: '', quality_grade: 'B', harvest_date: today(), expected_price: '', notes: '',
    village: location?.village || '', district: location?.district || '', state: location?.state || 'Karnataka', lat: location?.lat ?? null, lng: location?.lng ?? null })
  const [f, setF] = useState(blank)
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  useEffect(() => { if (open) { setF(blank()); setError(null) } }, [open])
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))

  const useGps = () => navigator.geolocation?.getCurrentPosition(
    (pos) => setF((x) => ({ ...x, lat: +pos.coords.latitude.toFixed(4), lng: +pos.coords.longitude.toFixed(4) })),
    () => setError(t('agricollect.gpsFailed')))

  const save = async (e) => {
    e.preventDefault()
    if (!f.crop_id) return setError(t('agricollect.pickCrop'))
    setSaving(true); setError(null)
    try {
      await api('/agricollect/produce', { method: 'POST', body: { ...f, quantity_qtl: +f.quantity_qtl, expected_price: f.expected_price ? +f.expected_price : null } })
      onSaved()
    } catch (err) { setError(err) } finally { setSaving(false) }
  }

  return (
    <Modal open={open} onClose={onClose} title={t('agricollect.addProduce')} wide>
      <form onSubmit={save} className="space-y-4">
        <Field group label={t('agricollect.crop')}><CropPicker value={f.crop_id} onChange={(c) => setF((x) => ({ ...x, crop_id: c?.id || '' }))} /></Field>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label={t('agricollect.variety')} hint={t('agricollect.varietyHint')}><input className={inputCls} value={f.variety} onChange={set('variety')} maxLength={80} /></Field>
          <Field label={t('agricollect.quantityQtl')}><input className={inputCls} type="number" min="0.1" step="0.1" required value={f.quantity_qtl} onChange={set('quantity_qtl')} /></Field>
          <Field label={t('agricollect.grade')} hint={t('agricollect.gradeHint')}>
            <select className={inputCls} value={f.quality_grade} onChange={set('quality_grade')}>
              {['A', 'B', 'C'].map((g) => <option key={g} value={g}>{t(`agricollect.grade${g}`)}</option>)}
            </select>
          </Field>
          <Field label={t('agricollect.harvestDate')}><input className={inputCls} type="date" required value={f.harvest_date} onChange={set('harvest_date')} /></Field>
          <Field label={t('agricollect.expectedPrice')} hint={t('agricollect.optional')}><input className={inputCls} type="number" min="1" value={f.expected_price} onChange={set('expected_price')} /></Field>
          <Field label={t('agricollect.village')}><input className={inputCls} value={f.village} onChange={set('village')} /></Field>
          <Field label={t('agricollect.district')}><input className={inputCls} required minLength={2} value={f.district} onChange={set('district')} /></Field>
          <Field label={t('agricollect.state')}><input className={inputCls} required minLength={2} value={f.state} onChange={set('state')} /></Field>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Button type="button" size="sm" variant="secondary" onClick={useGps}>{t('agricollect.useGps')}</Button>
          <span className="text-stone-500">{f.lat != null ? t('agricollect.gpsSet') : t('agricollect.gpsHint')}</span>
        </div>
        <Field label={t('agricollect.notes')} hint={t('agricollect.optional')}><textarea className={inputCls} rows={2} maxLength={500} value={f.notes} onChange={set('notes')} /></Field>
        <ErrorBox error={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" loading={saving}>{t('agricollect.save')}</Button>
        </div>
      </form>
    </Modal>
  )
}

function EditProduce({ p, onClose, onSaved }) {
  const { t } = useTranslation()
  const [f, setF] = useState({})
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  useEffect(() => { if (p) { setF({ quantity_qtl: p.quantity_qtl, expected_price: p.expected_price ?? '', notes: p.notes || '' }); setError(null) } }, [p])
  if (!p) return null
  const save = async (e) => {
    e.preventDefault(); setSaving(true); setError(null)
    try {
      await api(`/agricollect/produce/${p.id}`, { method: 'PATCH', body: { quantity_qtl: +f.quantity_qtl, expected_price: f.expected_price ? +f.expected_price : null, notes: f.notes } })
      onSaved()
    } catch (err) { setError(err) } finally { setSaving(false) }
  }
  return (
    <Modal open onClose={onClose} title={`${t('agricollect.edit')}: ${cropName(p.crop_id)}`}>
      <form onSubmit={save} className="space-y-3">
        <Field label={t('agricollect.quantityQtl')} hint={+p.committed_qtl + +p.sold_qtl > 0 ? t('agricollect.minQty', { n: num(+p.committed_qtl + +p.sold_qtl, 1) }) : null}>
          <input className={inputCls} type="number" min="0.1" step="0.1" required value={f.quantity_qtl} onChange={(e) => setF({ ...f, quantity_qtl: e.target.value })} />
        </Field>
        <Field label={t('agricollect.expectedPrice')}><input className={inputCls} type="number" min="1" value={f.expected_price} onChange={(e) => setF({ ...f, expected_price: e.target.value })} /></Field>
        <Field label={t('agricollect.notes')}><textarea className={inputCls} rows={2} maxLength={500} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        <ErrorBox error={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" loading={saving}>{t('agricollect.save')}</Button>
        </div>
      </form>
    </Modal>
  )
}

function Nearby({ produce, location }) {
  const { t } = useTranslation()
  const crops = useMemo(() => [...new Set(produce.filter((p) => p.status === 'open').map((p) => p.crop_id))], [produce])
  const [crop, setCrop] = useState(crops[0] || '')
  const [radius, setRadius] = useState(50)
  const [list, setList] = useState(null)
  const [error, setError] = useState(null)
  useEffect(() => {
    if (!crop) return
    setList(null); setError(null)
    api(`/agricollect/nearby?crop_id=${encodeURIComponent(crop)}&radius_km=${radius}`).then(setList).catch(setError)
  }, [crop, radius])

  if (!crops.length) return <Card><Empty>{t('agricollect.nearbyNeedsProduce')}</Empty></Card>
  const me = location?.lat != null && location?.lng != null ? { lat: location.lat, lng: location.lng } : null
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-3 items-end">
        <Field label={t('agricollect.crop')}>
          <select className={inputCls} value={crop} onChange={(e) => setCrop(e.target.value)}>
            {crops.map((c) => <option key={c} value={c}>{cropName(c)}</option>)}
          </select>
        </Field>
        <Field label={t('agricollect.radius')}>
          <select className={inputCls} value={radius} onChange={(e) => setRadius(+e.target.value)}>
            {[25, 50, 100, 200].map((r) => <option key={r} value={r}>{r} km</option>)}
          </select>
        </Field>
      </div>
      <ErrorBox error={error} />
      {list == null ? <Loading /> : (
        <div className="grid lg:grid-cols-2 gap-3">
          <NearbyMap farmers={list} me={me} />
          {list.length === 0 ? <Card><Empty>{t('agricollect.noNearby')}</Empty></Card> : (
            <Card className="p-2 divide-y divide-stone-100 max-h-[340px] overflow-auto">
              {list.map((f, i) => (
                <div key={i} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
                  <div className="min-w-0">
                    <div className="font-medium text-stone-900">{f.farmer} · {f.village || f.district}</div>
                    <div className="text-xs text-stone-500">{t('agricollect.grade')} {f.quality_grade}{f.variety ? ` · ${f.variety}` : ''} · {t('agricollect.harvest')} {date(f.harvest_date)}</div>
                  </div>
                  <div className="text-right shrink-0 tabular-nums">
                    <div className="font-semibold">{num(f.available_qtl, 1)} {t('agricollect.qtl')}</div>
                    <div className="text-xs text-stone-500">{f.distance_km != null ? `~${num(f.distance_km)} km` : '—'}</div>
                  </div>
                </div>
              ))}
            </Card>
          )}
        </div>
      )}
      <p className="text-xs text-stone-500">{t('agricollect.privacyNote')}</p>
    </div>
  )
}
