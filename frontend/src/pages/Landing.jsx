import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import LanguagePicker from '../components/LanguagePicker'

const featureKeys = ['f1', 'f2', 'f3', 'f4', 'f5', 'f6']

// Mon..Sat in the user's language (2024-01-01 was a Monday)
const weekdays = (lang) => {
  const fmt = (() => { try { return new Intl.DateTimeFormat(`${lang}-IN`, { weekday: 'short' }) } catch { return new Intl.DateTimeFormat('en-IN', { weekday: 'short' }) } })()
  return [1, 2, 3, 4, 5, 6].map((d) => fmt.format(new Date(2024, 0, d)))
}

export default function Landing() {
  const { t, i18n } = useTranslation()
  return (
    <div className="landing-page min-h-screen">
      <header className="landing-header max-w-7xl mx-auto px-5 sm:px-8 h-[76px] flex items-center justify-between">
        <Link to="/" className="brand-lockup flex items-center gap-2.5 font-bold">
          <img src="/favicon.svg" alt="" className="w-9 h-9" />
          <span>{t('app.name')}</span>
        </Link>
        <nav className="flex items-center gap-2 sm:gap-4" aria-label="Public navigation">
          <Link to="/market" className="landing-market-link hidden sm:inline-flex">{t('nav.market')}</Link>
          <Link to="/india-prices" className="landing-market-link hidden md:inline-flex">{t('nav.indiaPrices')}</Link>
          <LanguagePicker compact />
        </nav>
      </header>

      <main>
        <section className="landing-hero max-w-7xl mx-auto px-5 sm:px-8 py-12 sm:py-16 lg:py-20">
          <div className="landing-hero-copy">
            <p className="eyebrow">{t('landing.eyebrow')}</p>
            <h1>{t('landing.hero')}</h1>
            <p className="landing-subtitle">{t('landing.sub')}</p>
            <div className="mt-8 flex flex-col sm:flex-row gap-3">
              <Link to="/login?role=farmer" className="landing-cta landing-cta-primary">{t('landing.farmerCta')}<span aria-hidden="true">→</span></Link>
              <Link to="/login?role=buyer" className="landing-cta landing-cta-secondary">{t('landing.buyerCta')}<span aria-hidden="true">→</span></Link>
            </div>
            <p className="landing-note">{t('landing.note')}</p>
          </div>
          <div className="landing-hero-photo">
            <img src="/images/farmer-field-hero.png" alt="" fetchPriority="high" />
            <div className="landing-photo-shade" />
            <div className="landing-photo-caption">
              <span>{t('landing.previewTop')}</span>
              <strong>{t('landing.discovery')}</strong>
              <small>{t('landing.openBidding')}</small>
            </div>
            <div className="landing-photo-stamp"><span>{t('landing.commission')}</span><strong>0%</strong></div>
          </div>
        </section>

        <section className="landing-market-section max-w-7xl mx-auto px-5 sm:px-8">
          <div className="landing-market-heading">
            <div><p className="eyebrow">{t('landing.featuresEyebrow')}</p><h2>{t('landing.previewTitle')}</h2></div>
            <Link to="/market" className="landing-market-link">{t('nav.market')} <span aria-hidden="true">→</span></Link>
          </div>
          <div className="market-preview" aria-label="Illustrative marketplace summary">
            <div className="market-preview-top"><span>{t('landing.previewTop')}</span><span className="market-live"><i />{t('landing.liveBidding')}</span></div>
            <div className="market-preview-plot" aria-hidden="true">
              <div className="plot-grid"><span>₹2,400</span><span>₹2,200</span><span>₹2,000</span></div>
              <svg viewBox="0 0 520 180" role="img" aria-label="Illustrative rising market price trend">
                <defs><linearGradient id="market-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#9ab28a" stopOpacity=".28"/><stop offset="1" stopColor="#9ab28a" stopOpacity="0"/></linearGradient></defs>
                <path d="M0 145 C42 136 46 114 88 122 S140 137 178 105 228 119 265 92 318 101 347 69 405 89 435 48 485 55 520 22 V180 H0Z" fill="url(#market-fill)" />
                <path d="M0 145 C42 136 46 114 88 122 S140 137 178 105 228 119 265 92 318 101 347 69 405 89 435 48 485 55 520 22" fill="none" stroke="#41664d" strokeWidth="4" strokeLinecap="round" />
                <circle cx="520" cy="22" r="6" fill="#41664d" stroke="white" strokeWidth="3" />
              </svg>
              <div className="plot-dates">{weekdays(i18n.language).map((d) => <span key={d}>{d}</span>)}</div>
            </div>
            <div className="market-preview-bottom"><div><span>{t('landing.commission')}</span><strong>0%</strong></div><div><span>{t('landing.discovery')}</span><strong>{t('landing.openBidding')}</strong></div></div>
          </div>
        </section>

        <section className="landing-features max-w-7xl mx-auto px-5 sm:px-8 pb-16">
          <div className="landing-section-heading"><p className="eyebrow">{t('landing.featuresEyebrow')}</p><h2>{t('landing.featuresTitle')}</h2></div>
          <div className="feature-grid">
            {featureKeys.map((key, index) => <article key={key} className="feature-card"><span className="feature-number">0{index + 1}</span><h3>{t(`landing.${key}`)}</h3></article>)}
          </div>
        </section>

        <section className="language-section max-w-7xl mx-auto px-5 sm:px-8 pb-16">
          <div className="language-panel"><div><p className="eyebrow">{t('landing.regionEyebrow')}</p><h2>{t('landing.chooseLang')}</h2><p>{t('landing.regionSub')}</p></div><LanguagePicker /></div>
        </section>
      </main>
      <footer className="landing-footer"><div className="max-w-7xl mx-auto px-5 sm:px-8">{t('app.name')} <span>·</span> {t('landing.footer')}</div></footer>
    </div>
  )
}
