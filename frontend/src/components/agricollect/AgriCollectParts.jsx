import { useTranslation } from 'react-i18next'
import { MapContainer, TileLayer, CircleMarker, Tooltip as MapTip } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import { Badge, Card, Empty } from '../ui'
import { date, dateTime, num, rupees } from '../../lib/format'
import { cropName } from '../../lib/crops'

const STATUS_TONE = { proposed: 'amber', farmers_approved: 'sky', payment_due: 'red', confirmed: 'green', completed: 'green', cancelled: 'stone' }
const MEMBER_TONE = { invited: 'amber', approved: 'green', declined: 'red', removed: 'stone' }

export function GroupStatus({ status }) {
  const { t } = useTranslation()
  return <Badge tone={STATUS_TONE[status]}>{t(`agricollect.status_${status}`)}</Badge>
}

export function ScorePill({ score }) {
  const { t } = useTranslation()
  if (score == null) return null
  const tone = score >= 75 ? 'bg-green-100 text-green-900' : score >= 55 ? 'bg-amber-100 text-amber-950' : 'bg-stone-100 text-stone-700'
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-bold tabular-nums ${tone}`} title={t('agricollect.scoreHelp')}>{t('agricollect.match')} {num(score)}</span>
}

/** Required vs gathered quantity. */
export function Coverage({ total, required }) {
  const { t } = useTranslation()
  const pct = required ? Math.min(100, (100 * total) / required) : 0
  return (
    <div>
      <div className="flex justify-between text-xs text-stone-600 mb-1">
        <span>{t('agricollect.gathered', { total: num(total, 1), required: num(required, 1) })}</span>
        <span className="font-semibold tabular-nums">{num(pct)}%</span>
      </div>
      <div className="h-2.5 rounded-full bg-stone-200 overflow-hidden" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
        <div className={`h-full rounded-full ${pct >= 100 ? 'bg-green-700' : 'bg-amber-500'}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

/** Order value -> shared costs -> what farmers receive. */
export function MoneySummary({ g }) {
  const { t } = useTranslation()
  const rows = [
    [t('agricollect.orderValue'), rupees(g.order_value)],
    [t('agricollect.transport'), `− ${rupees(g.transport_cost)}`],
    [t('agricollect.packaging'), `− ${rupees(g.packaging_cost)}`],
  ]
  return (
    <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="rounded-xl bg-stone-50 border border-stone-200 px-3 py-2">
          <dt className="text-xs text-stone-500">{k}</dt><dd className="font-semibold tabular-nums">{v}</dd>
        </div>
      ))}
      <div className="rounded-xl bg-green-50 border border-green-200 px-3 py-2">
        <dt className="text-xs text-green-800">{t('agricollect.farmersReceive')}</dt><dd className="font-bold text-green-900 tabular-nums">{rupees(g.farmers_receive)}</dd>
      </div>
    </dl>
  )
}

/**
 * One bulk order group. `actions` = buttons for the viewer (approve/decline, confirm, pay, delivered, cancel).
 * Buyers and admins see every member's payment breakdown; a farmer sees their own in full and others in short.
 */
export function GroupCard({ g, actions, busy }) {
  const { t } = useTranslation()
  const me = g.members.find((m) => m.is_me)
  return (
    <Card className="p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-bold text-stone-900">{cropName(g.crop_id) || g.crop_name}</h3>
            <GroupStatus status={g.status} />
            <ScorePill score={g.match_score} />
          </div>
          <p className="text-xs text-stone-500 mt-1 font-mono">{g.order_no}</p>
          <p className="text-sm text-stone-600 mt-1">
            {t('agricollect.deliverTo', { place: g.delivery_place, date: date(g.deadline) })} · {rupees(g.price_per_qtl)}/{t('agricollect.qtl')}
            {g.role === 'farmer' && <> · {t('agricollect.buyer')}: {g.buyer_name}</>}
          </p>
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>

      <Coverage total={g.total_qtl} required={g.required_qtl} />

      {me && (
        <div className="rounded-xl border-2 border-green-700 bg-green-50 p-3 text-sm">
          <div className="font-semibold text-green-900">{t('agricollect.yourShare')}: {num(me.committed_qtl, 1)} {t('agricollect.qtl')} · {t('agricollect.grade')} {me.quality_grade}</div>
          <div className="mt-1 text-stone-700 tabular-nums">
            {rupees(me.gross_amount)} − {rupees(me.transport_share)} {t('agricollect.transportShort')} − {rupees(me.packaging_share)} {t('agricollect.packagingShort')} = <b className="text-green-900">{rupees(me.net_amount)}</b>
          </div>
          <div className="mt-1 text-xs text-stone-600">
            <Badge tone={MEMBER_TONE[me.status]}>{t(`agricollect.member_${me.status}`)}</Badge>{' '}
            {me.paid_at ? t('agricollect.paidOn', { date: dateTime(me.paid_at) }) : g.status === 'confirmed' ? t('agricollect.heldForYou') : ''}
          </div>
        </div>
      )}

      {g.role !== 'farmer' && <MoneySummary g={g} />}

      <div className="overflow-x-auto -mx-1">
        <table className="w-full text-sm min-w-[560px]">
          <thead>
            <tr className="text-left text-xs text-stone-500 border-b border-stone-200">
              <th className="py-2 px-1 font-medium">{t('agricollect.farmer')}</th>
              <th className="py-2 px-1 font-medium text-right">{t('agricollect.quantity')}</th>
              {g.role !== 'farmer' && <th className="py-2 px-1 font-medium">{t('agricollect.grade')}</th>}
              <th className="py-2 px-1 font-medium text-right">{t('agricollect.distance')}</th>
              {g.role !== 'farmer' && <th className="py-2 px-1 font-medium text-right">{t('agricollect.net')}</th>}
              <th className="py-2 px-1 font-medium">{t('agricollect.response')}</th>
            </tr>
          </thead>
          <tbody>
            {g.members.map((m, i) => (
              <tr key={i} className={`border-b border-stone-100 ${m.is_me ? 'bg-green-50/60' : ''}`}>
                <td className="py-2 px-1">
                  <div className="font-medium text-stone-900">{m.farmer}{m.is_me ? ` (${t('agricollect.you')})` : ''}</div>
                  <div className="text-xs text-stone-500">{m.village}{m.phone ? ` · ${m.phone}` : ''}</div>
                </td>
                <td className="py-2 px-1 text-right tabular-nums">{num(m.committed_qtl, 1)}</td>
                {g.role !== 'farmer' && <td className="py-2 px-1">{m.quality_grade}</td>}
                <td className="py-2 px-1 text-right tabular-nums">{m.distance_km != null ? `${num(m.distance_km)} km` : '—'}</td>
                {g.role !== 'farmer' && <td className="py-2 px-1 text-right tabular-nums">{rupees(m.net_amount)}</td>}
                <td className="py-2 px-1"><Badge tone={MEMBER_TONE[m.status]}>{t(`agricollect.member_${m.status}`)}</Badge>{m.paid_at && <Badge tone="green" className="ms-1">{t('agricollect.paid')}</Badge>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <details className="text-sm">
        <summary className="cursor-pointer text-stone-600 font-medium">{t('agricollect.history')}</summary>
        <ol className="mt-2 space-y-1 border-s-2 border-stone-200 ps-3">
          {g.events.map((e, i) => (
            <li key={i} className="text-stone-700"><span className="text-xs text-stone-500 tabular-nums">{dateTime(e.at)}</span> — {t(`agricollect.ev_${e.action}`, { defaultValue: e.action.replace(/_/g, ' ') })}</li>
          ))}
        </ol>
      </details>
      {busy && <p className="text-xs text-stone-500">{t('common.loading')}</p>}
    </Card>
  )
}

/** Approximate locations only (rounded to about 1 km), never exact farms. */
export function NearbyMap({ farmers, me }) {
  const { t } = useTranslation()
  const pts = farmers.filter((f) => f.lat != null && f.lng != null)
  if (!pts.length && !me) return <Empty>{t('agricollect.noNearby')}</Empty>
  const center = me ? [me.lat, me.lng] : [pts[0].lat, pts[0].lng]
  return (
    <div className="h-[340px] w-full rounded-2xl overflow-hidden border border-stone-200">
      <MapContainer center={center} zoom={9} scrollWheelZoom={false} className="h-full w-full">
        <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
        {me && (
          <CircleMarker center={[me.lat, me.lng]} radius={9} pathOptions={{ color: '#ffffff', weight: 2, fillColor: '#b45309', fillOpacity: 1 }}>
            <MapTip>{t('agricollect.you')}</MapTip>
          </CircleMarker>
        )}
        {pts.map((f, i) => (
          <CircleMarker key={i} center={[f.lat, f.lng]} radius={10} pathOptions={{ color: '#ffffff', weight: 2, fillColor: '#214a39', fillOpacity: 0.95 }}>
            <MapTip>
              <div className="text-xs">
                <b>{f.farmer}</b> · {f.village || f.district}<br />
                {num(f.available_qtl, 1)} {t('agricollect.qtl')} · {t('agricollect.grade')} {f.quality_grade}
              </div>
            </MapTip>
          </CircleMarker>
        ))}
      </MapContainer>
    </div>
  )
}

export function HowItWorks({ role }) {
  const { t } = useTranslation()
  const steps = role === 'buyer' ? ['b1', 'b2', 'b3', 'b4'] : ['f1', 'f2', 'f3', 'f4']
  return (
    <Card className="p-4 sm:p-5">
      <h2 className="font-bold text-stone-900">{t('agricollect.howTitle')}</h2>
      <ol className="mt-3 grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {steps.map((s, i) => (
          <li key={s} className="flex gap-3 rounded-xl bg-stone-50 border border-stone-200 p-3 text-sm text-stone-700">
            <span className="w-7 h-7 shrink-0 rounded-full bg-green-800 text-white grid place-items-center font-bold text-xs">{i + 1}</span>
            <span>{t(`agricollect.how_${s}`)}</span>
          </li>
        ))}
      </ol>
      <p className="mt-3 text-xs text-stone-500">{t('agricollect.aiNote')}</p>
    </Card>
  )
}

export function TabBar({ tabs, tab, onChange, counts = {} }) {
  const { t } = useTranslation()
  return (
    <nav className="flex flex-wrap gap-2" aria-label="AgriCollect">
      {tabs.map((k) => (
        <button key={k} type="button" onClick={() => onChange(k)} aria-current={tab === k ? 'page' : undefined}
          className={`px-3.5 py-2 rounded-xl text-sm font-semibold whitespace-nowrap border transition ${tab === k ? 'bg-green-800 text-white border-green-800 shadow-sm' : 'bg-white text-stone-700 border-stone-200 hover:border-green-700'}`}>
          {t(`agricollect.tab_${k}`)}{counts[k] ? <span className={`ms-1.5 inline-grid place-items-center min-w-5 h-5 px-1 rounded-full text-[11px] ${tab === k ? 'bg-white text-green-900' : 'bg-amber-400 text-stone-900'}`}>{counts[k]}</span> : null}
        </button>
      ))}
    </nav>
  )
}

