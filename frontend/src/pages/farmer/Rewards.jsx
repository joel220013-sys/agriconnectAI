import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { supabase, rpc } from '../../lib/supabase'
import { useAuth } from '../../context/AuthContext'
import { Badge, Button, Card, ErrorBox, PhotoBanner, Stat, Success } from '../../components/ui'
import { date, num, timeAgo } from '../../lib/format'
import { tCompanyName, tLedgerReason, tOfferDesc, tOfferTitle, tProductName, tRule } from '../../lib/dbText'

/** Module 6 — reward points: balance, how to earn, unlock company offers, history. */
export default function Rewards() {
  const { t } = useTranslation()
  const { profile, refreshProfile } = useAuth()
  const [rules, setRules] = useState([])
  const [offers, setOffers] = useState([])
  const [coupons, setCoupons] = useState([])
  const [ledger, setLedger] = useState([])
  const [msg, setMsg] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(null)

  const load = async () => {
    const [r, o, c, l] = await Promise.all([
      supabase.from('reward_rules').select('*').eq('active', true).gt('points', 0).order('points', { ascending: false }),
      supabase.from('offers').select('*, companies(name), products(name)').eq('active', true).order('points_cost'),
      supabase.from('redemptions').select('*, offers(title)').order('created_at', { ascending: false }),
      supabase.from('reward_ledger').select('*').order('created_at', { ascending: false }).limit(30),
    ])
    setRules(r.data || []); setOffers(o.data || []); setCoupons(c.data || []); setLedger(l.data || [])
  }
  useEffect(() => { load() }, [])

  const pts = profile.farmer?.reward_points || 0
  const unlock = async (o) => {
    setBusy(o.id); setError(null); setMsg(null)
    try { const r = await rpc('redeem_offer', { p_offer_id: o.id }); setMsg(t('rewards.unlocked', { code: r.code })); await load(); refreshProfile() }
    catch (e) { setError(e) } finally { setBusy(null) }
  }

  return (
    <div className="space-y-6">
      <PhotoBanner image="/images/farmer-field-hero.png" label={t('farmer.points')} title={t('rewards.title')} detail={t('rewards.howToEarn')} className="rewards-banner" />
      <div className="grid sm:grid-cols-2 gap-3">
        <Stat label={t('rewards.balance')} value={num(pts)} tone="amber" />
        <Stat label={t('rewards.lifetime')} value={num(profile.farmer?.lifetime_points)} />
      </div>
      <p className="text-sm text-stone-600 rounded-xl bg-stone-100 px-4 py-3">{t('rewards.notCash')}</p>
      <Success>{msg}</Success><ErrorBox error={error} />

      <section>
        <h2 className="text-lg font-bold mb-3">{t('rewards.offers')}</h2>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {offers.map((o) => (
            <Card key={o.id} className="p-4 flex flex-col">
              <div className="text-xs text-stone-500">{tCompanyName(o.companies?.name)}</div>
              <div className="font-bold">{tOfferTitle(o.title)}</div>
              <div className="text-sm text-stone-600 flex-1">{tOfferDesc(o.description)}{o.products?.name ? ` · ${tProductName(o.products.name)}` : ''}</div>
              <div className="text-xs text-stone-400 mt-1">{o.valid_to ? `→ ${date(o.valid_to)}` : ''}</div>
              <Button className="mt-3" size="sm" variant={pts >= o.points_cost ? 'amber' : 'ghost'} disabled={pts < o.points_cost} loading={busy === o.id} onClick={() => unlock(o)}>
                {pts >= o.points_cost ? t('rewards.unlock', { points: o.points_cost }) : t('rewards.notEnough', { points: o.points_cost - pts })}
              </Button>
            </Card>
          ))}
        </div>
      </section>

      {coupons.length > 0 && (
        <section>
          <h2 className="text-lg font-bold mb-3">{t('rewards.myCoupons')}</h2>
          <Card className="divide-y divide-stone-100">
            {coupons.map((c) => (
              <div key={c.id} className="px-4 py-3 flex justify-between items-center gap-3">
                <div><div className="font-semibold">{tOfferTitle(c.offers?.title)}</div><code className="text-sm bg-stone-100 px-2 py-0.5 rounded">{c.code}</code></div>
                {c.status === 'issued' ? <Link to="/store"><Badge tone="green">{t('rewards.issued')} →</Badge></Link> : <Badge>{t('rewards.used')}</Badge>}
              </div>
            ))}
          </Card>
        </section>
      )}

      <div className="grid lg:grid-cols-2 gap-6">
        <section>
          <h2 className="text-lg font-bold mb-3">{t('rewards.howToEarn')}</h2>
          <Card className="divide-y divide-stone-100">
            {rules.map((r) => (
              <div key={r.code} className="px-4 py-3 flex justify-between"><span>{tRule(r.code, r.description)}</span><b className="text-green-700 tabular-nums">+{r.points}</b></div>
            ))}
          </Card>
        </section>
        <section>
          <h2 className="text-lg font-bold mb-3">{t('rewards.history')}</h2>
          <Card className="divide-y divide-stone-100 max-h-96 overflow-auto">
            {ledger.map((r) => (
              <div key={r.id} className="px-4 py-3 flex justify-between gap-3">
                <span>{tLedgerReason(r.reason)}<span className="block text-xs text-stone-400">{timeAgo(r.created_at)}</span></span>
                <b className={`tabular-nums ${r.points > 0 ? 'text-green-700' : 'text-red-600'}`}>{r.points > 0 ? '+' : ''}{r.points}</b>
              </div>
            ))}
          </Card>
        </section>
      </div>
    </div>
  )
}
