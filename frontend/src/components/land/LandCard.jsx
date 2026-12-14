import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { num, rupees } from '../../lib/format'
import { Badge, Button, Card } from '../ui'

const VERIFY_TONE = {
  not_submitted: 'stone',
  documents_submitted: 'amber',
  under_review: 'sky',
  documents_reviewed: 'sky',
  survey_submitted: 'sky',
  site_inspection_completed: 'green',
  rejected: 'red',
}

const TYPE_TONE = {
  sale: 'green',
  rent: 'amber',
  lease: 'sky',
}

/**
 * Simple, farmer-friendly Agricultural Land listing card.
 * Large buttons, clear price/area/water/soil indicators, and instant Save/Compare actions.
 */
export default function LandCard({
  listing,
  onContact,
  onScheduleVisit,
  onToggleSave,
  onToggleCompare,
  inCompare = false,
}) {
  const { t } = useTranslation()
  const img = listing.images?.[0] || `/images/land/${listing.listing_type || 'sale'}.svg`

  const headlinePrice = () => {
    if (listing.listing_type === 'sale') return listing.price_total ? rupees(listing.price_total) : '—'
    if (listing.listing_type === 'rent') return listing.rent_amount ? `${rupees(listing.rent_amount)} / ${t(`land.period_${listing.rent_period || 'season'}`)}` : '—'
    return listing.lease_amount ? rupees(listing.lease_amount) : '—'
  }

  return (
    <Card className="overflow-hidden flex flex-col justify-between min-w-0">
      <div>
        <div className="relative h-44 bg-stone-100">
          <img src={img} alt={listing.title} className="w-full h-full object-cover" />
          <div className="absolute top-2.5 start-2.5 flex flex-wrap gap-1.5">
            <Badge tone={TYPE_TONE[listing.listing_type] || 'stone'}>{t(`land.type_${listing.listing_type}`)}</Badge>
            <Badge tone={VERIFY_TONE[listing.verification_status] || 'stone'}>
              {t(`land.verify_${listing.verification_status}`)}
            </Badge>
          </div>
          {onToggleSave && (
            <button
              type="button"
              onClick={() => onToggleSave(listing)}
              aria-label={t('land.saveFavourite')}
              className={`absolute top-2.5 end-2.5 w-10 h-10 rounded-full grid place-items-center text-base font-bold shadow-sm border transition ${
                listing.is_saved
                  ? 'bg-amber-400 text-stone-900 border-amber-500'
                  : 'bg-white/95 text-stone-700 border-stone-200 hover:bg-white'
              }`}
            >
              {listing.is_saved ? '★' : '☆'}
            </button>
          )}
        </div>

        <div className="p-4 space-y-2.5">
          <div>
            <h3 className="font-bold text-base text-stone-900 line-clamp-2">{listing.title}</h3>
            <p className="text-xs text-stone-600 mt-0.5">
              📍 {[listing.village, listing.district, listing.state].filter(Boolean).join(', ')}
            </p>
          </div>

          <div className="flex flex-wrap items-baseline justify-between gap-2 pt-1">
            <div>
              <div className="text-xl font-extrabold text-green-900 tabular-nums">{headlinePrice()}</div>
              {listing.listing_type === 'sale' && listing.price_per_acre && (
                <div className="text-xs text-stone-500 tabular-nums">
                  {rupees(listing.price_per_acre)} / {t('land.acre')}
                </div>
              )}
              {listing.listing_type === 'lease' && listing.lease_duration_months && (
                <div className="text-xs text-stone-500">
                  {listing.lease_duration_months} {t('land.months')}
                </div>
              )}
              {listing.listing_type === 'rent' && listing.rental_duration_text && (
                <div className="text-xs text-stone-500">{listing.rental_duration_text}</div>
              )}
            </div>
            <div className="rounded-xl bg-stone-100 px-3 py-1.5 text-center">
              <div className="text-sm font-bold text-stone-900 tabular-nums">{num(listing.total_area_acres)} {t('land.acres')}</div>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5 text-xs pt-1">
            <Badge tone="stone">🌱 {t(`land.soil_${listing.soil_type}`)}</Badge>
            <Badge tone={listing.water_availability === 'year_round' ? 'green' : 'sky'}>
              💧 {t(`land.waterAvail_${listing.water_availability}`)}
            </Badge>
            <Badge tone={listing.has_electricity ? 'green' : 'stone'}>
              ⚡ {listing.has_electricity ? t('land.elecYes') : t('land.elecNo')}
            </Badge>
            <Badge tone={listing.has_road_access ? 'green' : 'stone'}>
              🛣️ {listing.has_road_access ? t('land.roadYes') : t('land.roadNo')}
            </Badge>
          </div>
        </div>
      </div>

      <div className="px-4 pb-4 pt-2 border-t border-stone-100 space-y-2">
        <div className="grid grid-cols-2 gap-2">
          <Link
            to={`/land/${listing.id}`}
            className="inline-flex items-center justify-center min-h-[44px] rounded-xl bg-green-800 text-white text-sm font-bold hover:bg-green-900 px-3"
          >
            {t('land.viewDetails')}
          </Link>
          {!listing.is_owner && (
            <Button
              type="button"
              variant="secondary"
              className="min-h-[44px] text-sm"
              onClick={() => onContact?.(listing)}
            >
              {t('land.contactOwner')}
            </Button>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          {!listing.is_owner ? (
            <button
              type="button"
              onClick={() => onScheduleVisit?.(listing)}
              className="font-semibold text-green-800 hover:underline py-1"
            >
              📅 {t('land.scheduleVisit')}
            </button>
          ) : (
            <Badge tone="amber">{t('land.yourListingBadge')}</Badge>
          )}
          {onToggleCompare && (
            <button
              type="button"
              onClick={() => onToggleCompare(listing)}
              className={`px-2.5 py-1 rounded-lg border font-semibold ${
                inCompare ? 'bg-green-900 text-white border-green-900' : 'bg-white text-stone-700 border-stone-300'
              }`}
            >
              {inCompare ? `✓ ${t('land.addedCompare')}` : `+ ${t('land.compareBtn')}`}
            </button>
          )}
        </div>
      </div>
    </Card>
  )
}
