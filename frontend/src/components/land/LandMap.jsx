import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Circle, CircleMarker, MapContainer, TileLayer, Tooltip as MapTip } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import { rupees } from '../../lib/format'
import { Badge, Card, Empty } from '../ui'

/**
 * OpenStreetMap view of agricultural land parcels.
 * Respects privacy: approximate locations draw a soft ~1.5 km circle without exposing exact farm pin unless owner consented.
 */
export default function LandMap({ listings = [] }) {
  const { t } = useTranslation()
  const mapped = listings.filter((l) => l.lat != null && l.lng != null)
  const center = mapped[0] ? [mapped[0].lat, mapped[0].lng] : [13.9299, 75.5681]

  return (
    <Card className="overflow-hidden min-w-0">
      <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 border-b border-stone-100">
        <div>
          <h3 className="font-bold text-stone-900">{t('land.mapTitle')}</h3>
          <p className="text-xs text-stone-500">{t('land.mapPrivacyNote')}</p>
        </div>
        <div className="flex flex-wrap gap-1.5 text-xs">
          <Badge tone="green">{t('land.type_sale')}</Badge>
          <Badge tone="amber">{t('land.type_rent')}</Badge>
          <Badge tone="sky">{t('land.type_lease')}</Badge>
        </div>
      </div>

      {mapped.length === 0 ? (
        <Empty>{t('land.noMapCoordinates')}</Empty>
      ) : (
        <div className="h-[340px] w-full">
          <MapContainer center={center} zoom={7} scrollWheelZoom={false} className="h-full w-full">
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            />
            {mapped.map((l) => {
              const color = l.listing_type === 'sale' ? '#166534' : l.listing_type === 'rent' ? '#b45309' : '#0369a1'
              const priceTxt = l.listing_type === 'sale'
                ? rupees(l.price_total)
                : l.listing_type === 'rent'
                  ? rupees(l.rent_amount)
                  : rupees(l.lease_amount)

              return l.is_approximate_location ? (
                <Circle
                  key={l.id}
                  center={[l.lat, l.lng]}
                  radius={1400}
                  pathOptions={{ color, weight: 2, fillColor: color, fillOpacity: 0.25 }}
                >
                  <MapTip>
                    <div className="text-xs space-y-0.5">
                      <div className="font-bold">{l.title}</div>
                      <div>{[l.village, l.district].filter(Boolean).join(', ')} ({t('land.approxAreaTag')})</div>
                      <div>{priceTxt} · {l.total_area_acres} {t('land.acres')}</div>
                    </div>
                  </MapTip>
                </Circle>
              ) : (
                <CircleMarker
                  key={l.id}
                  center={[l.lat, l.lng]}
                  radius={10}
                  pathOptions={{ color: '#ffffff', weight: 2, fillColor: color, fillOpacity: 0.95 }}
                >
                  <MapTip>
                    <div className="text-xs space-y-0.5">
                      <div className="font-bold">{l.title}</div>
                      <div>{[l.village, l.district].filter(Boolean).join(', ')}</div>
                      <div>{priceTxt} · {l.total_area_acres} {t('land.acres')}</div>
                    </div>
                  </MapTip>
                </CircleMarker>
              )
            })}
          </MapContainer>
        </div>
      )}

      {mapped.length > 0 && (
        <div className="px-4 py-2.5 bg-stone-50 flex flex-wrap gap-3 text-xs">
          {mapped.slice(0, 6).map((l) => (
            <Link key={l.id} to={`/land/${l.id}`} className="font-semibold text-green-800 hover:underline">
              📍 {l.title} ({l.district})
            </Link>
          ))}
        </div>
      )}
    </Card>
  )
}
