import { useTranslation } from 'react-i18next'
import LandBrowseSection from '../../components/land/LandBrowseSection'

/** Rent Agricultural Land page (temporary/seasonal cultivation). */
export default function RentLand() {
  const { t } = useTranslation()
  return (
    <LandBrowseSection
      listingType="rent"
      heading={`🌱 ${t('land.rentHeading')}`}
      subheading={t('land.rentSub')}
      bannerNote={t('land.rentDistinctionBanner')}
    />
  )
}
