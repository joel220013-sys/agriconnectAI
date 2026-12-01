import { useTranslation } from 'react-i18next'
import { useAuth } from '../../context/AuthContext'
import { Card, Empty } from '../../components/ui'
import FarmerAgriCollect from './FarmerAgriCollect'
import BuyerAgriCollect from './BuyerAgriCollect'

/** AgriCollect – AI Smart Farmer Grouping: farmer and buyer portals on one route. */
export default function AgriCollect() {
  const { t } = useTranslation()
  const { role } = useAuth()
  if (role === 'farmer') return <FarmerAgriCollect />
  if (role === 'buyer') return <BuyerAgriCollect />
  return <Card><Empty>{t('agricollect.onlyFarmersBuyers')}</Empty></Card>
}
