import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../../context/AuthContext'
import { api } from '../../lib/api'
import { rupees } from '../../lib/format'
import CultivationBudgetPanel from '../../components/agrifinance/CultivationBudgetPanel'
import DocumentsAndConnectPanel from '../../components/agrifinance/DocumentsAndConnectPanel'
import FinanceDiscoveryAndMatchPanel from '../../components/agrifinance/FinanceDiscoveryAndMatchPanel'
import PlanningAndAwarenessPanel from '../../components/agrifinance/PlanningAndAwarenessPanel'
import RepaymentCalculatorPanel from '../../components/agrifinance/RepaymentCalculatorPanel'
import { Button, Card, ErrorBox, Loading, PhotoBanner, Stat, Success } from '../../components/ui'
import { StageFooter, StageNav } from '../../components/Stages'

const TAB_ICONS = { calculator: 'abacus', explore: 'bank', repayment: 'spiral-calendar', documents: 'file-folder', planning: 'clipboard', awareness: 'light-bulb' }

const TABS = [
  'calculator',
  'explore',
  'repayment',
  'documents',
  'planning',
  'awareness',
]

/**
 * AgriFinance – Smart Financial Assistance (EXCLUSIVELY FOR FARMER PORTAL).
 * Strict RBAC: Buyer & Admin routes denied both in React routing (<Only roles={['farmer']}>) and FastAPI (_farmer).
 */
export default function AgriFinance() {
  const { role } = useAuth()
  const { t } = useTranslation()

  const [tab, setTab] = useState('calculator')
  const [data, setData] = useState(null)
  const [filteredProducts, setFilteredProducts] = useState(null)
  const [recommendations, setRecommendations] = useState(null)
  const [matchPrefill, setMatchPrefill] = useState(null)
  const [repayPrefill, setRepayPrefill] = useState(null)
  const [focusProduct, setFocusProduct] = useState(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const [msg, setMsg] = useState('')

  const load = useCallback(async () => {
    setErr(null)
    try {
      const res = await api('/agrifinance/dashboard')
      setData(res)
      setFilteredProducts(res.products)
    } catch (e) {
      setErr(e)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (role === 'farmer') load()
  }, [role, load])

  if (role && role !== 'farmer') return null
  if (loading && !data) return <Loading />

  async function runAction(fn, successText = '') {
    setBusy(true)
    setErr(null)
    if (successText) setMsg('')
    try {
      const res = await fn()
      if (successText) setMsg(successText)
      return res
    } catch (e) {
      setErr(e)
      return null
    } finally {
      setBusy(false)
    }
  }

  const summary = data?.summary || {}

  return (
    <div className="space-y-6 pb-8 min-w-0">
      <PhotoBanner
        image="/images/farmer-field-hero.png"
        label={t('agrifinance.badge')}
        title={t('agrifinance.title')}
        detail={t('agrifinance.subtitle')}
      />

      <ErrorBox error={err} />
      <Success>{msg}</Success>

      {/* Top Financial KPI Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <Stat label={t('agrifinance.totalEstimated')} value={rupees(summary.total_estimated_inr)} tone="green" />
        <Stat label={t('agrifinance.totalActual')} value={rupees(summary.total_actual_inr)} tone="amber" />
        <Stat label={t('agrifinance.workingCapital')} value={rupees(summary.total_working_capital_inr)} tone="green" />
        <Stat
          label={t('agrifinance.savedShortlist')}
          value={String(summary.saved_products_count || 0)}
          sub={t('agrifinance.pendingRemindersSub', { count: summary.pending_reminders_count || 0 })}
          tone="green"
        />
      </div>

      <StageNav
        ariaLabel={t('agrifinance.sectionsAria')}
        steps={TABS.map((k) => ({ key: k, icon: TAB_ICONS[k], label: t(`agrifinance.tabs.${k}`) }))}
        current={tab}
        onSelect={(k) => { setTab(k); window.scrollTo({ top: 0, behavior: 'smooth' }) }}
      />

      <div key={tab} className="stage-panel min-w-0">
      {tab === 'calculator' && (
        <CultivationBudgetPanel
          profileDefaults={data?.profile_defaults}
          cropCatalogue={data?.crop_catalogue}
          budgets={data?.budgets}
          busy={busy}
          onPreviewEstimate={(payload) => runAction(() => api('/agrifinance/budgets/preview', { method: 'POST', body: payload }))}
          onSaveBudget={(payload, budgetId) => runAction(async () => {
            if (budgetId) {
              await api(`/agrifinance/budgets/${budgetId}`, { method: 'PUT', body: payload })
            } else {
              await api('/agrifinance/budgets', { method: 'POST', body: payload })
            }
            await load()
          }, t('agrifinance.budgetSaved'))}
          onUseInFinder={(amt, cropId, acres) => {
            setMatchPrefill({ purpose: 'kcc', required_loan_inr: Math.round(amt), estimated_cost_inr: Math.round(amt), farm_area_acres: Number(acres).toFixed(1), crop_id: cropId })
            setTab('explore')
          }}
        />
      )}

      {tab === 'explore' && (
        <FinanceDiscoveryAndMatchPanel
          institutions={data?.institutions}
          products={filteredProducts || data?.products}
          compareProducts={data?.compare_products}
          recommendations={recommendations}
          initialMatchInputs={matchPrefill}
          busy={busy}
          onFilterProducts={(filters) => runAction(async () => {
            const qs = new URLSearchParams()
            if (filters.category) qs.set('category', filters.category)
            if (filters.institution_id) qs.set('institution_id', filters.institution_id)
            if (filters.loan_amount) qs.set('loan_amount', filters.loan_amount)
            if (filters.repayment_months) qs.set('repayment_months', filters.repayment_months)
            if (filters.collateral_free_only) qs.set('collateral_free_only', 'true')
            if (filters.eligibility_q) qs.set('eligibility_q', filters.eligibility_q)
            const list = await api(`/agrifinance/products?${qs.toString()}`)
            setFilteredProducts(list)
          })}
          onRecommend={(payload) => runAction(async () => {
            const res = await api('/agrifinance/recommendations', { method: 'POST', body: payload })
            setRecommendations(res)
          })}
          onToggleSave={(pid, save, cmp) => runAction(async () => {
            await api(`/agrifinance/products/${pid}/save`, { method: 'POST', body: { save, compare_selected: cmp } })
            await load()
          })}
          onOpenRepayment={(p) => { setRepayPrefill(p); setTab('repayment') }}
          onOpenConnect={(p) => { setFocusProduct(p); setTab('documents') }}
        />
      )}

      {tab === 'repayment' && (
        <RepaymentCalculatorPanel
          products={data?.products}
          simulations={data?.simulations}
          prefillProduct={repayPrefill}
          busy={busy}
          onPreviewRepayment={(payload) => runAction(() => api('/agrifinance/repayment/preview', { method: 'POST', body: payload }))}
          onSaveSimulation={(payload) => runAction(async () => {
            await api('/agrifinance/repayment/simulations', { method: 'POST', body: payload })
            await load()
          }, t('agrifinance.simulationSaved'))}
        />
      )}

      {tab === 'documents' && (
        <DocumentsAndConnectPanel
          institutions={data?.institutions}
          products={data?.products}
          checklists={data?.checklists}
          consents={data?.consents}
          focusProduct={focusProduct}
          busy={busy}
          onSaveChecklist={(pid, checked_items, notes) => runAction(async () => {
            await api(`/agrifinance/checklists/${pid}`, { method: 'PUT', body: { checked_items, notes } })
            await load()
          }, t('agrifinance.checklistSaved'))}
          onConnectConsent={(payload) => runAction(async () => {
            await api('/agrifinance/connect', { method: 'POST', body: payload })
            await load()
          }, t('agrifinance.consentRecordedMsg'))}
          onWithdrawConsent={(rid) => runAction(async () => {
            await api(`/agrifinance/connect/${rid}/withdraw`, { method: 'POST' })
            await load()
          }, t('agrifinance.consentWithdrawnMsg'))}
        />
      )}

      {(tab === 'planning' || tab === 'awareness') && (
        <PlanningAndAwarenessPanel
          mode={tab}
          summary={summary}
          savedProducts={data?.saved_products}
          simulations={data?.simulations}
          consents={data?.consents}
          reminders={data?.reminders}
          busy={busy}
          onCreateReminder={(payload) => runAction(async () => {
            await api('/agrifinance/reminders', { method: 'POST', body: payload })
            await load()
          }, t('agrifinance.reminderSaved'))}
          onToggleReminder={(rid, is_completed) => runAction(async () => {
            await api(`/agrifinance/reminders/${rid}`, { method: 'PATCH', body: { is_completed } })
            await load()
          })}
        />
      )}
      </div>

      <StageFooter
        onBack={TABS.indexOf(tab) > 0 ? () => { setTab(TABS[TABS.indexOf(tab) - 1]); window.scrollTo({ top: 0, behavior: 'smooth' }) } : undefined}
        onNext={TABS.indexOf(tab) < TABS.length - 1 ? () => { setTab(TABS[TABS.indexOf(tab) + 1]); window.scrollTo({ top: 0, behavior: 'smooth' }) } : undefined}
        nextLabel={TABS.indexOf(tab) < TABS.length - 1 ? t(`agrifinance.tabs.${TABS[TABS.indexOf(tab) + 1]}`) : undefined}
      />

      <Card className="p-4 bg-stone-50 border-stone-200 text-xs text-stone-600 space-y-1">
        <div className="font-semibold text-stone-800">{t('agrifinance.complianceTitle')}</div>
        <p>{t('agrifinance.complianceBody')}</p>
      </Card>
    </div>
  )
}
