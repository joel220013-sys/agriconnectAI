import { useTranslation } from 'react-i18next'
import LandBrowseSection from '../../components/land/LandBrowseSection'

/** Lease Agricultural Land page (long-term agricultural arrangements). */
export default function LeaseLand() {
  const { t } = useTranslation()
  return (
    <LandBrowseSection
      listingType="lease"
      heading={`📜 ${t('land.leaseHeading')}`}
      subheading={t('land.leaseSub')}
      bannerNote={t('land.leaseDistinctionBanner')}
    />
  )
}
