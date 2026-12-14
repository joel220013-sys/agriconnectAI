import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import LanguagePicker from '../components/LanguagePicker'
import { Icon3D } from '../components/Stages'

// Line icons (24px grid) — no emoji, so they render the same on every phone
const ICONS = {
  bid: 'M4 19V5M4 19h16M8 15l3-4 3 2 5-7',
  mic: 'M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM5 11a7 7 0 0 0 14 0M12 18v3',
  chart: 'M4 4v16h16M8 14l3-3 3 3 5-6',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4',
  group: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM16 11a2.5 2.5 0 1 0 0-5M3 20c.8-3.5 3.2-5 6-5s5.2 1.5 6 5M15.5 15c2.8 0 4.7 1.6 5.5 5',
  sprout: 'M12 20v-8M12 12C12 8 9 5 4 5c0 4 3 7 8 7zM12 10c0-3 2.5-6 8-6 0 4-3 6-8 6z',
  tractor: 'M5 17a2 2 0 1 0 4 0 2 2 0 0 0-4 0zM14 17a3 3 0 1 0 6 0 3 3 0 0 0-6 0zM4 13V8h6l2 5h5v-3h2',
  coin: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM15 8.5c-.6-.9-1.7-1.5-3-1.5-1.9 0-3 1-3 2.3 0 3 6 1.6 6 4.6 0 1.3-1.3 2.4-3 2.4-1.4 0-2.6-.6-3.2-1.6M12 5.5v13',
  arrow: 'M5 12h14M13 6l6 6-6 6',
}
function Icon({ name, size = 22 }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  )
}

const FEATURES = [
  { key: 'bidding', icon: 'market', span: 'lp-span-4', tone: 'lp-feature-dark' },
  { key: 'voice', icon: 'chat', span: 'lp-span-2', tone: 'lp-feature-lime' },
  { key: 'prices', icon: 'rupee', span: 'lp-span-2', tone: '' },
  { key: 'escrow', icon: 'shield', span: 'lp-span-2', tone: 'lp-feature-amber' },
  { key: 'collect', icon: 'group', span: 'lp-span-2', tone: '' },
  { key: 'grow', icon: 'finance', span: 'lp-span-3', tone: '' },
  { key: 'ecosystem', icon: 'tractor', span: 'lp-span-3', tone: '' },
]

// "What we do": one tab per pillar, each with three things the platform actually does
const PILLARS = [
  { key: 'sell', icon: 'sell', caps: [['market', 'c1'], ['coin', 'c2'], ['group', 'c3']], to: '/login?role=farmer' },
  { key: 'buy', icon: 'search', caps: [['search', 'c1'], ['market', 'c2'], ['wallet', 'c3']], to: '/login?role=buyer' },
  { key: 'protect', icon: 'shield', caps: [['sun-behind-rain-cloud', 'c1'], ['warning', 'c2'], ['seedling', 'c3']], to: '/login?role=farmer' },
  { key: 'grow', icon: 'finance', caps: [['abacus', 'c1'], ['tractor', 'c2'], ['land', 'c3']], to: '/login?role=farmer' },
]
const STEP_ICONS = { farmer: ['sell', 'market', 'shield', 'chat'], buyer: ['search', 'market', 'wallet', 'rupee'] }
const FAQ = ['q1', 'q2', 'q3', 'q4', 'q5']

/** Light that follows the pointer across cards (pure decoration). */
const spotlight = (e) => {
  const card = e.target.closest?.('[data-spot]')
  if (!card) return
  const r = card.getBoundingClientRect()
  card.style.setProperty('--mx', `${e.clientX - r.left}px`)
  card.style.setProperty('--my', `${e.clientY - r.top}px`)
}

/** Fade sections in as they scroll into view (respects reduced motion via CSS). */
function useReveal() {
  const ref = useRef(null)
  useEffect(() => {
    const root = ref.current
    if (!root) return
    const els = root.querySelectorAll('[data-reveal]')
    if (!('IntersectionObserver' in window)) { els.forEach((el) => el.classList.add('is-visible')); return }
    const io = new IntersectionObserver((entries) => entries.forEach((e) => {
      if (e.isIntersecting) { e.target.classList.add('is-visible'); io.unobserve(e.target) }
    }), { threshold: 0.12, rootMargin: '0px 0px -40px 0px' })
    els.forEach((el) => io.observe(el))
    return () => io.disconnect()
  }, [])
  return ref
}

export default function Landing() {
  const { t } = useTranslation()
  const [role, setRole] = useState('farmer')
  const [pillar, setPillar] = useState('sell')
  const [scrolled, setScrolled] = useState(false)
  const rootRef = useReveal()

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  return (
    <div className="lp" ref={rootRef}>
      <header className={`lp-header ${scrolled ? 'is-scrolled' : ''}`}>
        <div className="lp-container h-[72px] flex items-center justify-between gap-3">
          <Link to="/" className="lp-brand shrink-0">
            <img src="/logo-192.png" alt="" />
            <span className="hidden min-[380px]:inline">{t('app.name')}</span>
          </Link>
          <nav className="flex items-center gap-1 sm:gap-2" aria-label={t('landing.publicNav')}>
            <a href="#about" className="lp-navlink hidden lg:inline-flex">{t('landing.aboutNav')}</a>
            <a href="#how" className="lp-navlink hidden lg:inline-flex">{t('landing.howNav')}</a>
            <a href="#features" className="lp-navlink hidden lg:inline-flex">{t('landing.featuresNav')}</a>
            <Link to="/market" className="lp-navlink hidden md:inline-flex">{t('nav.market')}</Link>
            <Link to="/india-prices" className="lp-navlink hidden xl:inline-flex">{t('nav.indiaPrices')}</Link>
            <LanguagePicker compact />
            <Link to="/login" className="lp-btn lp-btn-lime lp-btn-sm hidden sm:inline-flex">{t('landing.signIn')}</Link>
          </nav>
        </div>
      </header>

      <main>
        {/* Hero */}
        <section className="lp-hero">
          <div className="lp-container lp-hero-grid">
            <div>
              <span className="lp-pill"><b>{t('landing.pillNew')}</b>{t('landing.eyebrow')}</span>
              <h1>{t('landing.heroA')} <em>{t('landing.heroB')}</em></h1>
              <p className="lp-hero-sub">{t('landing.sub')}</p>
              <div className="lp-hero-ctas">
                <Link to="/login?role=farmer" className="lp-btn lp-btn-lime">{t('landing.farmerCta')} <Icon name="arrow" size={18} /></Link>
                <Link to="/login?role=buyer" className="lp-btn lp-btn-glass">{t('landing.buyerCta')}</Link>
              </div>
              <div className="lp-hero-note">
                <span>{t('landing.f1')}</span>
                <span>{t('landing.f6')}</span>
                <span>{t('landing.f5')}</span>
              </div>
            </div>

            <div className="lp-visual">
              <div className="lp-photo">
                <img src="/images/farmer-field-hero.png" alt={t('landing.heroImgAlt')} fetchPriority="high" />
                <div className="lp-photo-caption">
                  <small>{t('landing.photoKicker')}</small>
                  <strong>{t('landing.photoTitle')}</strong>
                </div>
              </div>
              <div className="lp-float lp-float-1"><Icon3D name="rupee" size={44} hot /><div><b>0%</b><span>{t('landing.chipCommission')}</span></div></div>
              <div className="lp-float lp-float-2"><Icon3D name="market" size={44} hot /><div><b>{t('landing.chipLiveTitle')}</b><span>{t('landing.chipLive')}</span></div></div>
              <div className="lp-float lp-float-3"><Icon3D name="shield" size={44} hot /><div><b>{t('landing.chipEscrowTitle')}</b><span>{t('landing.chipEscrow')}</span></div></div>
            </div>
          </div>
        </section>

        {/* Product facts (no invented numbers) */}
        <section className="lp-facts">
          <div className="lp-container">
            <div className="lp-facts-grid" data-reveal>
              <div className="lp-fact"><b><em>0%</em></b><span>{t('landing.factCommission')}</span></div>
              <div className="lp-fact"><b>₹0</b><span>{t('landing.factSignup')}</span></div>
              <div className="lp-fact"><b>23</b><span>{t('landing.factLanguages')}</span></div>
              <div className="lp-fact"><b>{t('landing.factEscrowTitle')}</b><span>{t('landing.factEscrow')}</span></div>
            </div>
          </div>
        </section>

        {/* What is AgriConnect AI / what we do */}
        <section id="about" className="lp-section !pb-0">
          <div className="lp-container">
            <div className="lp-about">
              <div className="lp-about-copy" data-reveal>
                <p className="eyebrow">{t('landing.aboutEyebrow')}</p>
                <h2>{t('landing.aboutTitle')}</h2>
                <p>{t('landing.aboutText1')}</p>
                <p>{t('landing.aboutText2')}</p>
                <div className="lp-pillar-tabs" role="tablist" aria-label={t('landing.aboutEyebrow')}>
                  {PILLARS.map((p) => (
                    <button key={p.key} type="button" role="tab" id={`pillar-${p.key}`} aria-selected={pillar === p.key} aria-controls="pillar-panel"
                      onClick={() => setPillar(p.key)} className={`lp-pillar-tab ${pillar === p.key ? 'is-active' : ''}`}>
                      <Icon3D name={p.icon} size={44} hot={pillar === p.key} />
                      <span><b>{t(`landing.pillars.${p.key}.title`)}</b><small>{t(`landing.pillars.${p.key}.short`)}</small></span>
                    </button>
                  ))}
                </div>
              </div>
              {PILLARS.filter((p) => p.key === pillar).map((p) => (
                <div key={p.key} id="pillar-panel" role="tabpanel" aria-labelledby={`pillar-${p.key}`} className="lp-pillar-panel" data-spot onMouseMove={spotlight}>
                  <Icon3D name={p.icon} size={76} hot />
                  <h3>{t(`landing.pillars.${p.key}.title`)}</h3>
                  <p>{t(`landing.pillars.${p.key}.text`)}</p>
                  <ul>
                    {p.caps.map(([icon, c]) => (
                      <li key={c}><Icon3D name={icon} size={40} /><span>{t(`landing.pillars.${p.key}.${c}`)}</span></li>
                    ))}
                  </ul>
                  <Link to={p.to} className="lp-btn lp-btn-lime">{t(`landing.pillars.${p.key}.cta`)} <Icon name="arrow" size={18} /></Link>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* How it works */}
        <section id="how" className="lp-section">
          <div className="lp-container">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6" data-reveal>
              <div className="lp-head !mb-0">
                <p className="eyebrow">{t('landing.howEyebrow')}</p>
                <h2>{t('landing.howTitle')}</h2>
                <p>{t('landing.howSub')}</p>
              </div>
              <div className="lp-tabs" role="tablist" aria-label={t('landing.howEyebrow')}>
                {['farmer', 'buyer'].map((r) => (
                  <button key={r} type="button" role="tab" aria-selected={role === r} onClick={() => setRole(r)} className={`lp-tab ${role === r ? 'is-active' : ''}`}>
                    <Icon3D name={r === 'farmer' ? 'sell' : 'search'} size={30} hot={role === r} />{t(`landing.${r}CardTitle`)}
                  </button>
                ))}
              </div>
            </div>
            <div className="lp-steps" key={role} role="tabpanel">
              {[1, 2, 3, 4].map((n, i) => (
                <article key={n} className="lp-step" style={{ animationDelay: `${i * 70}ms` }}>
                  <div className="flex items-center justify-between">
                    <span className="lp-step-num">0{n}</span>
                    <Icon3D name={STEP_ICONS[role][i]} size={48} />
                  </div>
                  <h3>{t(`landing.steps.${role}.${n}.title`)}</h3>
                  <p>{t(`landing.steps.${role}.${n}.text`)}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* Features bento */}
        <section id="features" className="lp-section lp-section-alt">
          <div className="lp-container">
            <div className="lp-head" data-reveal>
              <p className="eyebrow">{t('landing.featuresEyebrow')}</p>
              <h2>{t('landing.featuresTitle')}</h2>
            </div>
            <div className="lp-bento" onMouseMove={spotlight}>
              {FEATURES.map((f) => (
                <article key={f.key} className={`lp-feature ${f.span} ${f.tone}`} data-reveal data-spot>
                  <Icon3D name={f.icon} size={60} hot={f.tone === 'lp-feature-dark'} />
                  <span className="lp-feature-tag">{t(`landing.feat.${f.key}.tag`)}</span>
                  <h3>{t(`landing.feat.${f.key}.title`)}</h3>
                  <p>{t(`landing.feat.${f.key}.text`)}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* Choose your side */}
        <section className="lp-section">
          <div className="lp-container">
            <div className="lp-head center" data-reveal>
              <p className="eyebrow">{t('landing.rolesEyebrow')}</p>
              <h2>{t('landing.rolesTitle')}</h2>
            </div>
            <div className="lp-roles">
              <article className="lp-role lp-role-farmer" data-reveal>
                <img src="/images/farmer-field-hero.png" alt="" loading="lazy" />
                <p className="eyebrow !text-lime-300 !mb-2">{t('landing.farmerCardTitle')}</p>
                <h3>{t('landing.farmerRoleTitle')}</h3>
                <ul>{['f1', 'f2', 'f4'].map((k) => <li key={k}>{t(`landing.${k}`)}</li>)}</ul>
                <Link to="/login?role=farmer" className="lp-btn lp-btn-lime">{t('landing.farmerCta')} <Icon name="arrow" size={18} /></Link>
              </article>
              <article className="lp-role" data-reveal>
                <img src="/images/produce-market.png" alt="" loading="lazy" />
                <p className="eyebrow !text-amber-300 !mb-2">{t('landing.buyerCardTitle')}</p>
                <h3>{t('landing.buyerRoleTitle')}</h3>
                <ul>{['buyerP1', 'buyerP2', 'f6'].map((k) => <li key={k}>{t(`landing.${k}`)}</li>)}</ul>
                <Link to="/login?role=buyer" className="lp-btn lp-btn-glass">{t('landing.buyerCta')} <Icon name="arrow" size={18} /></Link>
              </article>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="pb-24 sm:pb-28">
          <div className="lp-container">
            <div className="lp-faq-wrap">
              <div className="lp-head !mb-0" data-reveal>
                <p className="eyebrow">{t('landing.faqEyebrow')}</p>
                <h2>{t('landing.faqTitle')}</h2>
                <p>{t('landing.faqSub')}</p>
              </div>
              <div className="lp-faq" data-reveal>
                {FAQ.map((q, i) => (
                  <details key={q} open={i === 0}>
                    <summary>{t(`landing.faq.${q}.q`)}<span aria-hidden="true">+</span></summary>
                    <p>{t(`landing.faq.${q}.a`)}</p>
                  </details>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Closing CTA */}
        <section className="pb-20 sm:pb-24">
          <div className="lp-container">
            <div className="lp-cta" data-reveal>
              <h2>{t('landing.ctaTitle')}</h2>
              <p>{t('landing.ctaSub')}</p>
              <div className="mt-8 flex flex-wrap justify-center gap-3">
                <Link to="/login?role=farmer" className="lp-btn lp-btn-lime">{t('landing.farmerCta')}</Link>
                <Link to="/login?role=buyer" className="lp-btn lp-btn-glass">{t('landing.buyerCta')}</Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="lp-footer">
        <div className="lp-container flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="lp-brand"><img src="/logo-192.png" alt="" />{t('app.name')}</div>
          <div className="flex flex-wrap gap-x-5 gap-y-2 font-semibold">
            <Link to="/market">{t('nav.market')}</Link>
            <Link to="/india-prices">{t('nav.indiaPrices')}</Link>
            <Link to="/login">{t('landing.signIn')}</Link>
          </div>
          <span>{t('landing.footer')}</span>
        </div>
      </footer>
    </div>
  )
}
