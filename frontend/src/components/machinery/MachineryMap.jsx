import { useTranslation } from 'react-i18next'
import { MapContainer, TileLayer, CircleMarker, Tooltip as MapTip } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import { Badge, Button, Card, Empty } from '../ui'
import { rupees } from '../../lib/format'

/**
 * Interactive OpenStreetMap view showing Farmer-shared machinery near the farmer's farm.
 */
export default function MachineryMap({ machines, userLoc, onSelect }) {
  const { t } = useTranslation()
  const mapped = machines.filter((m) => m.lat != null && m.lng != null)
  const center = userLoc ? [userLoc.lat, userLoc.lng] : (mapped[0] ? [mapped[0].lat, mapped[0].lng] : [13.9299, 75.5681])

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-4 pb-2">
        <div>
          <h2 className="font-bold text-stone-900">{t('machine.mapTitle')}</h2>
          <p className="text-xs text-stone-500">{t('machine.mapSub')}</p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <Badge tone="green">{t('machine.statusAvailable')}</Badge>
          <Badge tone="stone">{t('machine.statusUnavailable')}</Badge>
        </div>
      </div>

      {mapped.length === 0 && !userLoc ? (
        <Empty>{t('machine.noNearby')}</Empty>
      ) : (
        <div className="h-[380px] w-full">
          <MapContainer center={center} zoom={7} scrollWheelZoom={false} className="h-full w-full">
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            />
            {userLoc && (
              <CircleMarker
                center={[userLoc.lat, userLoc.lng]}
                radius={9}
                pathOptions={{ color: '#ffffff', weight: 2, fillColor: '#b45309', fillOpacity: 1 }}
              >
                <MapTip>{t('machine.yourFarm')}</MapTip>
              </CircleMarker>
            )}
            {mapped.map((m) => (
              <CircleMarker
                key={m.id}
                center={[m.lat, m.lng]}
                radius={10}
                eventHandlers={{ click: () => onSelect?.(m) }}
                pathOptions={{
                  color: '#ffffff',
                  weight: 2,
                  fillColor: m.is_available ? '#214a39' : '#788279',
                  fillOpacity: 0.95,
                }}
              >
                <MapTip>
                  <div className="text-xs space-y-0.5">
                    <div className="font-bold">{m.name}</div>
                    <div>{m.district}, {m.state} {m.distance_km != null ? `· ${m.distance_km} km` : ''}</div>
                    <div className="font-semibold">{rupees(m.daily_rate)} / {t('machine.day')}</div>
                  </div>
                </MapTip>
              </CircleMarker>
            ))}
          </MapContainer>
        </div>
      )}

      {machines.length > 0 && (
        <div className="divide-y divide-stone-100 max-h-72 overflow-y-auto">
          {machines.slice(0, 12).map((m) => (
            <div key={m.id} className="px-5 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="font-semibold text-stone-900 truncate">{m.name}</div>
                <div className="text-xs text-stone-500">
                  {[m.village, m.district, m.pin_code].filter(Boolean).join(', ')}
                  {m.distance_km != null ? ` · ${m.distance_km} km` : ''}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="font-bold text-green-900 tabular-nums text-sm">{rupees(m.daily_rate)}/{t('machine.day')}</span>
                <Button size="sm" variant="secondary" onClick={() => onSelect?.(m)}>{t('machine.bookNow')}</Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}
