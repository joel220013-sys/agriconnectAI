import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import LanguagePicker from '../components/LanguagePicker'

export default function Landing() {
  const { t } = useTranslation()
  const features = [['🆓', 'f1'], ['📊', 'f2'], ['🤖', 'f3'], ['⭐', 'f4'], ['🗣️', 'f5'], ['🔒', 'f6']]
  return (
    <div className="min-h-screen bg-gradient-to-b from-green-900 via-green-800 to-green-700 text-white">
      <div className="max-w-5xl mx-auto px-5 py-8">
        <header className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-xl font-extrabold"><img src="/favicon.svg" alt="" className="w-9 h-9" />{t('app.name')}</div>
          <div className="flex gap-2">
            <Link to="/market" className="px-3 py-2 rounded-lg hover:bg-white/10 text-sm font-semibold">📈 {t('nav.market')}</Link>
            <LanguagePicker compact />
          </div>
        </header>

        <section className="py-14 sm:py-20 text-center">
          <h1 className="text-4xl sm:text-6xl font-extrabold tracking-tight">{t('landing.hero')}</h1>
          <p className="mt-4 text-lg sm:text-xl text-green-100 max-w-2xl mx-auto">{t('landing.sub')}</p>
          <div className="mt-8 flex flex-col sm:flex-row gap-3 justify-center">
            <Link to="/login?role=farmer" className="px-8 py-4 rounded-2xl bg-amber-400 text-stone-900 text-lg font-bold hover:bg-amber-300">👨‍🌾 {t('landing.farmerCta')}</Link>
            <Link to="/login?role=buyer" className="px-8 py-4 rounded-2xl bg-white/10 border border-white/30 text-lg font-bold hover:bg-white/20">🏪 {t('landing.buyerCta')}</Link>
          </div>
        </section>

        <section className="grid sm:grid-cols-3 gap-3">
          {features.map(([icon, k]) => (
            <div key={k} className="rounded-2xl bg-white/10 border border-white/15 p-5 flex items-center gap-3">
              <span className="text-3xl" aria-hidden>{icon}</span><span className="font-semibold">{t(`landing.${k}`)}</span>
            </div>
          ))}
        </section>

        <section className="mt-12 bg-white text-stone-900 rounded-3xl p-5 sm:p-8">
          <h2 className="text-xl font-bold mb-4">🌐 {t('landing.chooseLang')}</h2>
          <LanguagePicker />
        </section>
      </div>
    </div>
  )
}
