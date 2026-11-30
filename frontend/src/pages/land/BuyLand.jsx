import { useTranslation } from 'react-i18next'
import LandBrowseSection from '../../components/land/LandBrowseSection'

/** Buy Agricultural Land page. */
export default function BuyLand() {
  const { t } = useTranslation()
  return (
    <LandBrowseSection
      listingType="sale"
      heading={`🏡 ${t('land.buyHeading')}`}
      subheading={t('land.buySub')}
    />
  )
}
