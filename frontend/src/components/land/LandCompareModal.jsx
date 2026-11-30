import { useTranslation } from 'react-i18next'
import { num, rupees } from '../../lib/format'
import { Badge, Button, Modal } from '../ui'

/**
 * Compare up to 3 agricultural land properties side by side.
 */
export default function LandCompareModal({ items, onClose, onRemove }) {
  const { t } = useTranslation()

  const formatRate = (l) => {
    if (l.listing_type === 'sale') return l.price_total ? rupees(l.price_total) : '—'
    if (l.listing_type === 'rent') return l.rent_amount ? `${rupees(l.rent_amount)} / ${l.rent_period || 'season'}` : '—'
    return l.lease_amount ? `${rupees(l.lease_amount)}` : '—'
  }

  const rows = [
    [t('land.typeLabel'), (l) => <Badge tone={l.listing_type === 'sale' ? 'green' : l.listing_type === 'rent' ? 'amber' : 'sky'}>{t(`land.type_${l.listing_type}`)}</Badge>],
    [t('land.priceOrRent'), (l) => <b className="tabular-nums text-green-900">{formatRate(l)}</b>],
    [t('land.pricePerAcre'), (l) => (l.price_per_acre ? rupees(l.price_per_acre) : '—')],
    [t('land.totalArea'), (l) => `${num(l.total_area_acres)} ${t('land.acres')}`],
    [t('listing.location'), (l) => [l.village, l.district, l.state].filter(Boolean).join(', ')],
    [t('land.waterAvailability'), (l) => t(`land.waterAvail_${l.water_availability}`)],
    [t('land.soilType'), (l) => t(`land.soil_${l.soil_type}`)],
    [t('land.electricity'), (l) => (l.has_electricity ? t('land.yes') : t('land.no'))],
    [t('land.roadAccess'), (l) => (l.has_road_access ? t('land.yes') : t('land.no'))],
    [t('land.verificationLabel'), (l) => <Badge tone={l.verification_status === 'site_inspection_completed' || l.verification_status === 'documents_reviewed' ? 'green' : 'stone'}>{t(`land.verify_${l.verification_status}`)}</Badge>],
  ]

  return (
    <Modal open={items.length > 0} onClose={onClose} title={t('land.compareTitle')} wide>
      <div className="space-y-4">
        <div className="overflow-x-auto -mx-2 px-2">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="border-b border-stone-200">
                <th className="text-start py-2 pe-3 text-xs text-stone-500 min-w-[120px]">{t('land.featureCol')}</th>
                {items.map((l) => (
                  <th key={l.id} className="text-start py-2 px-3 min-w-[170px]">
                    <div className="font-bold text-stone-900">{l.title}</div>
                    <button type="button" onClick={() => onRemove?.(l.id)} className="text-xs text-red-700 hover:underline mt-0.5">
                      {t('land.removeFromCompare')}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(([label, render], idx) => (
                <tr key={idx} className="border-b border-stone-100">
                  <td className="py-2.5 pe-3 text-xs font-semibold text-stone-600">{label}</td>
                  {items.map((l) => <td key={l.id} className="py-2.5 px-3 text-xs text-stone-800">{render(l)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex justify-end">
          <Button variant="secondary" onClick={onClose}>{t('common.close')}</Button>
        </div>
      </div>
    </Modal>
  )
}
