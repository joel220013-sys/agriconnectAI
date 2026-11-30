import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Badge } from './ui'
import { rupees, num, date } from '../lib/format'

const STATUS_TONE = { active: 'green', sold: 'sky', cancelled: 'stone' }

export default function ListingCard({ l, flash }) {
  const { t } = useTranslation()
  return (
    <Link to={`/listing/${l.id}`} className={`block rounded-2xl bg-white border border-stone-200 shadow-sm hover:shadow-md hover:border-green-600 transition overflow-hidden ${flash ? 'flash' : ''}`}>
      <div className="h-32 bg-stone-100 relative">
        {l.images?.[0]
          ? <img src={l.images[0]} alt={`${t(`crops.${l.crop_id}`)} produce`} className="w-full h-full object-cover" loading="lazy" />
          : <div className="crop-placeholder w-full h-full grid place-items-center" aria-hidden="true"><span>{t(`crops.${l.crop_id}`)}</span></div>}
        <div className="absolute top-2 start-2 flex gap-1">
          <Badge tone={STATUS_TONE[l.status]}>{l.status === 'active' && <span className="live-dot">●</span>}{t(`listing.status_${l.status}`)}</Badge>
          <Badge tone="violet">{t('listing.grade')} {l.quality_grade}</Badge>
        </div>
      </div>
      <div className="p-4">
        <div className="flex justify-between gap-2">
          <h3 className="font-bold text-lg">{t(`crops.${l.crop_id}`)}</h3>
          <span className="text-stone-600 tabular-nums">{num(l.quantity)} {t(`common.${l.unit}`)}</span>
        </div>
        <div className="text-sm text-stone-500">{[l.village, l.district].filter(Boolean).join(', ')}{l.harvest_date ? ` · ${date(l.harvest_date)}` : ''}</div>
        <div className="mt-3 flex justify-between items-end">
          <div>
            <div className="text-xs text-stone-500">{t('farmer.highestBid')}</div>
            <div className="text-xl font-extrabold text-green-800 tabular-nums">{l.highest_bid ? rupees(l.highest_bid) : '—'}<span className="text-xs font-normal text-stone-500"> /{t(`common.${l.unit}`)}</span></div>
          </div>
          <div className="text-end">
            <div className="text-xs text-stone-500">{t('farmer.minPrice')} {rupees(l.min_price)}</div>
            <div className="text-sm font-semibold">{t('farmer.bids', { count: l.bid_count })}</div>
          </div>
        </div>
      </div>
    </Link>
  )
}
