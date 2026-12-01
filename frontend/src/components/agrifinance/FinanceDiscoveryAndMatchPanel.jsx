import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { date, rupees } from '../../lib/format'
import { Badge, Button, Card, Field, inputCls } from '../ui'

const CATEGORIES = [
  'kcc',
  'crop_loan',
  'equipment_loan',
  'irrigation',
  'infrastructure',
  'warehouse',
  'working_capital',
  'other',
]

export default function FinanceDiscoveryAndMatchPanel({
  institutions,
  products,
  compareProducts,
  recommendations,
  initialMatchInputs,
  onFilterProducts,
  onRecommend,
  onToggleSave,
  onOpenRepayment,
  onOpenConnect,
  busy,
}) {
  const { t } = useTranslation()
  const [filters, setFilters] = useState({
    category: '',
    institution_id: '',
    loan_amount: '',
    repayment_months: '',
    collateral_free_only: false,
    eligibility_q: '',
  })

  const [matchForm, setMatchForm] = useState({
    purpose: initialMatchInputs?.purpose || 'kcc',
    required_loan_inr: initialMatchInputs?.required_loan_inr || '',
    estimated_cost_inr: initialMatchInputs?.estimated_cost_inr || '',
    farm_area_acres: initialMatchInputs?.farm_area_acres || '',
    preferred_repayment_months: '12',
    collateral_free_preferred: true,
  })

  async function applyFilters(e) {
    e?.preventDefault()
    await onFilterProducts(filters)
  }

  async function runRecommendations(e) {
    e.preventDefault()
    await onRecommend({
      purpose: matchForm.purpose,
      required_loan_inr: matchForm.required_loan_inr === '' ? null : Number(matchForm.required_loan_inr),
      estimated_cost_inr: matchForm.estimated_cost_inr === '' ? null : Number(matchForm.estimated_cost_inr),
      farm_area_acres: matchForm.farm_area_acres === '' ? null : Number(matchForm.farm_area_acres),
      preferred_repayment_months: matchForm.preferred_repayment_months === '' ? null : Number(matchForm.preferred_repayment_months),
      collateral_free_preferred: Boolean(matchForm.collateral_free_preferred),
    })
  }

  return (
    <div className="space-y-6 min-w-0">
      {/* Smart Informational Recommendations */}
      <Card className="p-4 sm:p-5 space-y-4 min-w-0">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-bold text-stone-900">{t('agrifinance.recommendTitle')}</h2>
            <Badge tone="sky">{t('agrifinance.informationalMatchBadge')}</Badge>
          </div>
          <p className="text-xs text-stone-600 mt-0.5">{t('agrifinance.recommendSub')}</p>
        </div>

        <form onSubmit={runRecommendations} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
          <Field label={t('agrifinance.financingPurpose')}>
            <select
              className={inputCls}
              value={matchForm.purpose}
              onChange={(e) => setMatchForm({ ...matchForm, purpose: e.target.value })}
            >
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>{t(`agrifinance.categories.${c}`, { defaultValue: c.replace('_', ' ') })}</option>
              ))}
            </select>
          </Field>
          <Field label={t('agrifinance.requiredLoanInr')}>
            <input
              type="number"
              min="1000"
              className={inputCls}
              placeholder="e.g. 120000"
              value={matchForm.required_loan_inr}
              onChange={(e) => setMatchForm({ ...matchForm, required_loan_inr: e.target.value })}
            />
          </Field>
          <Field label={t('agrifinance.farmAcresInput')}>
            <input
              type="number"
              min="0.1"
              step="any"
              className={inputCls}
              value={matchForm.farm_area_acres}
              onChange={(e) => setMatchForm({ ...matchForm, farm_area_acres: e.target.value })}
            />
          </Field>
          <Field label={t('agrifinance.preferredMonths')}>
            <input
              type="number"
              min="1"
              max="360"
              className={inputCls}
              value={matchForm.preferred_repayment_months}
              onChange={(e) => setMatchForm({ ...matchForm, preferred_repayment_months: e.target.value })}
            />
          </Field>
          <div className="space-y-2">
            <label className="flex items-center gap-2 text-xs font-medium text-stone-700 cursor-pointer">
              <input
                type="checkbox"
                checked={matchForm.collateral_free_preferred}
                onChange={(e) => setMatchForm({ ...matchForm, collateral_free_preferred: e.target.checked })}
              />
              {t('agrifinance.preferCollateralFree')}
            </label>
            <Button type="submit" className="w-full" loading={busy}>
              {t('agrifinance.findMatchesBtn')}
            </Button>
          </div>
        </form>

        {recommendations && (
          <div className="space-y-3 pt-2 border-t border-stone-200">
            <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2">
              {recommendations.disclaimer}
            </p>
            {recommendations.matches?.length === 0 ? (
              <p className="text-sm text-stone-500">{t('agrifinance.noMatchesFound')}</p>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
                {recommendations.matches.map((m) => (
                  <Card key={m.product.id} className="p-4 bg-stone-50/70 border-stone-200 space-y-2.5 min-w-0">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold text-green-900">{m.product.institution_short_name}</div>
                        <h3 className="font-bold text-stone-900">{m.product.product_name}</h3>
                      </div>
                      <Badge tone="green">{t(`agrifinance.categories.${m.product.category}`)}</Badge>
                    </div>
                    {m.why_relevant?.length > 0 && (
                      <div className="text-xs text-stone-700 space-y-1">
                        <div className="font-semibold text-stone-900">{t('agrifinance.whyRelevant')}:</div>
                        <ul className="list-disc list-inside">{m.why_relevant.map((w, i) => <li key={i}>{w}</li>)}</ul>
                      </div>
                    )}
                    {m.matched_requirements?.length > 0 && (
                      <div className="text-xs text-green-900 space-y-1">
                        <div className="font-semibold">{t('agrifinance.appearsToMatch')}:</div>
                        <ul className="list-disc list-inside">{m.matched_requirements.map((r, i) => <li key={i}>{r}</li>)}</ul>
                      </div>
                    )}
                    {m.needs_verification?.length > 0 && (
                      <div className="text-xs text-amber-900 space-y-1">
                        <div className="font-semibold">{t('agrifinance.stillNeedsVerify')}:</div>
                        <ul className="list-disc list-inside">{m.needs_verification.map((v, i) => <li key={i}>{v}</li>)}</ul>
                      </div>
                    )}
                    <div className="text-xs text-stone-600 pt-1">
                      <b>{t('agrifinance.whereToContact')}:</b> {m.institution_contact?.official_channel} ({m.institution_contact?.official_website})
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </div>
        )}
      </Card>

      {/* Product Comparison Matrix (when products pinned for comparison) */}
      {compareProducts?.length > 0 && (
        <Card className="p-4 sm:p-5 space-y-3 min-w-0 overflow-hidden">
          <h3 className="font-bold text-stone-900">{t('agrifinance.compareTitle', { count: compareProducts.length })}</h3>
          <div className="overflow-x-auto max-w-full border border-stone-200 rounded-xl">
            <table className="w-full text-xs text-left border-collapse">
              <thead className="bg-stone-50 text-stone-600">
                <tr>
                  <th className="py-2 px-3">{t('agrifinance.productCol')}</th>
                  <th className="py-2 px-3">{t('agrifinance.institutionCol')}</th>
                  <th className="py-2 px-3">{t('agrifinance.amountCol')}</th>
                  <th className="py-2 px-3">{t('agrifinance.interestCol')}</th>
                  <th className="py-2 px-3">{t('agrifinance.tenureCol')}</th>
                  <th className="py-2 px-3">{t('agrifinance.feesCol')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {compareProducts.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2 px-3 font-semibold text-stone-900">{p.product_name}</td>
                    <td className="py-2 px-3">{p.institution_short_name}</td>
                    <td className="py-2 px-3">{p.amount_display}</td>
                    <td className="py-2 px-3">{p.interest_rate_display}</td>
                    <td className="py-2 px-3">{p.repayment_period_display}</td>
                    <td className="py-2 px-3">{p.processing_charges}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Explore Verified Financial Assistance Directory */}
      <section aria-labelledby="agrifinance-explore-heading" className="space-y-4 min-w-0">
        <div>
          <h2 id="agrifinance-explore-heading" className="text-lg font-bold text-stone-900">
            {t('agrifinance.exploreTitle')}
          </h2>
          <p className="text-xs text-stone-500 mt-0.5">{t('agrifinance.exploreSub')}</p>
        </div>

        <Card className="p-4 min-w-0">
          <form onSubmit={applyFilters} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
            <Field label={t('agrifinance.loanPurposeLabel')}>
              <select
                className={inputCls}
                value={filters.category}
                onChange={(e) => setFilters({ ...filters, category: e.target.value })}
              >
                <option value="">{t('common.all')}</option>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>{t(`agrifinance.categories.${c}`, { defaultValue: c })}</option>
                ))}
              </select>
            </Field>
            <Field label={t('agrifinance.institutionLabel')}>
              <select
                className={inputCls}
                value={filters.institution_id}
                onChange={(e) => setFilters({ ...filters, institution_id: e.target.value })}
              >
                <option value="">{t('common.all')}</option>
                {(institutions || []).map((inst) => (
                  <option key={inst.id} value={inst.id}>{inst.short_name}</option>
                ))}
              </select>
            </Field>
            <Field label={t('agrifinance.targetLoanAmount')}>
              <input
                type="number"
                min="1000"
                className={inputCls}
                placeholder="₹"
                value={filters.loan_amount}
                onChange={(e) => setFilters({ ...filters, loan_amount: e.target.value })}
              />
            </Field>
            <Field label={t('agrifinance.maxRepaymentMonths')}>
              <input
                type="number"
                min="1"
                className={inputCls}
                placeholder="e.g. 60"
                value={filters.repayment_months}
                onChange={(e) => setFilters({ ...filters, repayment_months: e.target.value })}
              />
            </Field>
            <Field label={t('agrifinance.eligibilityKeyword')}>
              <input
                type="text"
                className={inputCls}
                placeholder="e.g. tenant, 2 acres, FPO"
                value={filters.eligibility_q}
                onChange={(e) => setFilters({ ...filters, eligibility_q: e.target.value })}
              />
            </Field>
            <div className="space-y-2">
              <label className="flex items-center gap-2 text-xs text-stone-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={filters.collateral_free_only}
                  onChange={(e) => setFilters({ ...filters, collateral_free_only: e.target.checked })}
                />
                {t('agrifinance.collateralFreeFilter')}
              </label>
              <Button type="submit" size="sm" className="w-full" loading={busy}>
                {t('common.search')}
              </Button>
            </div>
          </form>
        </Card>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {(products || []).map((p) => (
            <Card key={p.id} className="p-4 sm:p-5 flex flex-col justify-between gap-4 min-w-0">
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-green-900">
                      {p.institution_name} · <span className="text-stone-500">{p.regulator}</span>
                    </div>
                    <h3 className="font-bold text-base text-stone-900 mt-0.5">{p.product_name}</h3>
                  </div>
                  <Badge tone="green">{t(`agrifinance.categories.${p.category}`, { defaultValue: p.category })}</Badge>
                </div>

                <p className="text-sm text-stone-700">{p.loan_purpose}</p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs bg-stone-50 p-3 rounded-xl border border-stone-200">
                  <div>
                    <span className="text-stone-500 block">{t('agrifinance.loanLimitRange')}</span>
                    <span className="font-semibold text-stone-900">{p.amount_display || 'Not available'}</span>
                  </div>
                  <div>
                    <span className="text-stone-500 block">{t('agrifinance.interestRatePublished')}</span>
                    <span className="font-semibold text-stone-900">{p.interest_rate_display || 'Not available'}</span>
                  </div>
                  <div>
                    <span className="text-stone-500 block">{t('agrifinance.repaymentPeriod')}</span>
                    <span className="font-semibold text-stone-900">{p.repayment_period_display || 'Not available'}</span>
                  </div>
                  <div>
                    <span className="text-stone-500 block">{t('agrifinance.processingCharges')}</span>
                    <span className="font-semibold text-stone-900">{p.processing_charges || 'Not available'}</span>
                  </div>
                </div>

                {p.collateral_free_upto_inr && (
                  <Badge tone="sky">
                    {t('agrifinance.collateralFreeUpto', { amount: rupees(p.collateral_free_upto_inr) })}
                  </Badge>
                )}

                <div className="text-xs text-stone-700 space-y-1">
                  <div className="font-semibold text-stone-900">{t('agrifinance.eligibilityReq')}:</div>
                  <ul className="list-disc list-inside space-y-0.5">
                    {p.eligibility_requirements.map((req, idx) => <li key={idx}>{req}</li>)}
                  </ul>
                </div>

                <div className="text-xs text-stone-700 space-y-1">
                  <div className="font-semibold text-stone-900">{t('agrifinance.requiredDocs')}:</div>
                  <ul className="list-disc list-inside space-y-0.5">
                    {p.required_documents.map((doc, idx) => <li key={idx}>{doc}</li>)}
                  </ul>
                </div>

                <div className="text-[11px] text-stone-500 border-t border-stone-100 pt-2 space-y-0.5">
                  <div><b>{t('agrifinance.officialChannel')}:</b> {p.official_application_channel}</div>
                  <div>
                    <b>{t('agrifinance.sourceLabel')}:</b> {p.source_reference} ·{' '}
                    <a href={p.source_url} target="_blank" rel="noreferrer" className="underline text-green-800">
                      {p.source_url}
                    </a>
                  </div>
                  <div><b>{t('agrifinance.lastVerified')}:</b> {date(p.last_verified_date)}</div>
                </div>
              </div>

              <div className="flex flex-wrap gap-2 pt-2 border-t border-stone-100">
                <Button
                  type="button"
                  size="sm"
                  variant={p.is_saved ? 'primary' : 'secondary'}
                  disabled={busy}
                  onClick={() => onToggleSave(p.id, !p.is_saved, p.compare_selected)}
                >
                  {p.is_saved ? t('agrifinance.savedBadge') : t('agrifinance.saveBtn')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={p.compare_selected ? 'amber' : 'secondary'}
                  disabled={busy}
                  onClick={() => onToggleSave(p.id, true, !p.compare_selected)}
                >
                  {p.compare_selected ? t('agrifinance.comparingBadge') : t('agrifinance.compareBtn')}
                </Button>
                <Button type="button" size="sm" variant="secondary" onClick={() => onOpenRepayment?.(p)}>
                  {t('agrifinance.simulateLoanBtn')}
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => onOpenConnect?.(p)}>
                  {t('agrifinance.docsAndConnectBtn')}
                </Button>
              </div>
            </Card>
          ))}
        </div>
      </section>
    </div>
  )
}
