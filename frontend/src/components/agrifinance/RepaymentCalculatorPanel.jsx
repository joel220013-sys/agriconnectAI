import { useEffect, useMemo, useState } from 'react'
import { Bar } from 'react-chartjs-2'
import { useTranslation } from 'react-i18next'
import { C, baseScales } from '../../lib/chartTheme'
import { date, rupees } from '../../lib/format'
import { Badge, Button, Card, Field, inputCls } from '../ui'

export default function RepaymentCalculatorPanel({
  products,
  simulations,
  prefillProduct,
  onPreviewRepayment,
  onSaveSimulation,
  busy,
}) {
  const { t } = useTranslation()
  const [form, setForm] = useState({
    product_id: prefillProduct?.id || '',
    title: prefillProduct?.product_name || 'Crop loan repayment plan',
    principal_inr: '150000',
    annual_rate_pct: prefillProduct?.interest_rate_min_pct != null ? String(prefillProduct.interest_rate_min_pct) : '7.0',
    repayment_months: prefillProduct?.repayment_months_max ? String(Math.min(60, prefillProduct.repayment_months_max)) : '12',
    repayment_frequency: 'monthly',
    repayment_method: 'reducing_emi',
    start_date: '',
  })
  const [result, setResult] = useState(null)

  useEffect(() => {
    if (prefillProduct) {
      setForm((prev) => ({
        ...prev,
        product_id: prefillProduct.id,
        title: prefillProduct.product_name,
        annual_rate_pct: prefillProduct.interest_rate_min_pct != null ? String(prefillProduct.interest_rate_min_pct) : prev.annual_rate_pct,
        repayment_months: prefillProduct.repayment_months_max ? String(Math.min(60, prefillProduct.repayment_months_max)) : prev.repayment_months,
      }))
    }
  }, [prefillProduct])

  async function runPreview(e) {
    e?.preventDefault()
    const payload = {
      product_id: form.product_id || null,
      title: form.title,
      principal_inr: Number(form.principal_inr),
      annual_rate_pct: Number(form.annual_rate_pct),
      repayment_months: Number(form.repayment_months),
      repayment_frequency: form.repayment_frequency,
      repayment_method: form.repayment_method,
      start_date: form.start_date || null,
    }
    const res = await onPreviewRepayment(payload)
    setResult(res)
  }

  async function handleSave() {
    await onSaveSimulation({
      product_id: form.product_id || null,
      title: form.title,
      principal_inr: Number(form.principal_inr),
      annual_rate_pct: Number(form.annual_rate_pct),
      repayment_months: Number(form.repayment_months),
      repayment_frequency: form.repayment_frequency,
      repayment_method: form.repayment_method,
      start_date: form.start_date || null,
    })
  }

  const splitChart = useMemo(() => {
    if (!result) return null
    return {
      labels: [t('agrifinance.principalAmount'), t('agrifinance.estimatedInterest')],
      datasets: [
        {
          label: t('agrifinance.totalRepayment'),
          data: [result.principal_inr, result.estimated_interest_inr],
          backgroundColor: [C.series1, C.series2],
        },
      ],
    }
  }, [result, t])

  return (
    <div className="space-y-5 min-w-0">
      <Card className="p-4 sm:p-5 space-y-4 min-w-0">
        <div>
          <h2 className="text-lg font-bold text-stone-900">{t('agrifinance.repayTitle')}</h2>
          <p className="text-xs text-stone-500 mt-0.5">{t('agrifinance.repaySub')}</p>
        </div>

        <form onSubmit={runPreview} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
          <Field label={t('agrifinance.simulationTitle')}>
            <input
              required
              className={inputCls}
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
            />
          </Field>
          <Field label={t('agrifinance.linkedProductOpt')}>
            <select
              className={inputCls}
              value={form.product_id}
              onChange={(e) => setForm({ ...form, product_id: e.target.value })}
            >
              <option value="">{t('agrifinance.customScenario')}</option>
              {(products || []).map((p) => (
                <option key={p.id} value={p.id}>{p.product_name}</option>
              ))}
            </select>
          </Field>
          <Field label={t('agrifinance.principalAmount')}>
            <input
              required
              type="number"
              min="1000"
              step="any"
              className={inputCls}
              value={form.principal_inr}
              onChange={(e) => setForm({ ...form, principal_inr: e.target.value })}
            />
          </Field>
          <Field label={t('agrifinance.annualInterestPct')}>
            <input
              required
              type="number"
              min="0"
              max="50"
              step="any"
              className={inputCls}
              value={form.annual_rate_pct}
              onChange={(e) => setForm({ ...form, annual_rate_pct: e.target.value })}
            />
          </Field>
          <Field label={t('agrifinance.repaymentMonths')}>
            <input
              required
              type="number"
              min="1"
              max="360"
              className={inputCls}
              value={form.repayment_months}
              onChange={(e) => setForm({ ...form, repayment_months: e.target.value })}
            />
          </Field>
          <Field label={t('agrifinance.repaymentFrequency')}>
            <select
              className={inputCls}
              value={form.repayment_frequency}
              onChange={(e) => setForm({ ...form, repayment_frequency: e.target.value })}
            >
              <option value="monthly">{t('agrifinance.freqMonthly')}</option>
              <option value="quarterly">{t('agrifinance.freqQuarterly')}</option>
              <option value="half_yearly">{t('agrifinance.freqHalfYearly')}</option>
              <option value="annual">{t('agrifinance.freqAnnual')}</option>
            </select>
          </Field>
          <Field label={t('agrifinance.repaymentMethod')}>
            <select
              className={inputCls}
              value={form.repayment_method}
              onChange={(e) => setForm({ ...form, repayment_method: e.target.value })}
            >
              <option value="reducing_emi">{t('agrifinance.methodReducingEmi')}</option>
              <option value="simple_interest">{t('agrifinance.methodSimpleInterest')}</option>
            </select>
          </Field>
          <Field label={t('agrifinance.startDateOpt')}>
            <input
              type="date"
              className={inputCls}
              value={form.start_date}
              onChange={(e) => setForm({ ...form, start_date: e.target.value })}
            />
          </Field>
          <div className="sm:col-span-2 lg:col-span-4 flex flex-wrap gap-2 justify-end pt-1">
            <Button type="submit" variant="secondary" loading={busy}>
              {t('agrifinance.calculateBtn')}
            </Button>
            <Button type="button" loading={busy} onClick={handleSave}>
              {t('agrifinance.saveSimulationBtn')}
            </Button>
          </div>
        </form>

        {result && (
          <div className="space-y-4 pt-3 border-t border-stone-200">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-xl bg-stone-50 p-3.5 border border-stone-200">
                <div className="text-xs text-stone-500">{t('agrifinance.instalmentAmount')}</div>
                <div className="text-xl font-bold text-green-900 tabular-nums">{rupees(result.instalment_inr)}</div>
                <div className="text-xs text-stone-500">{result.number_of_instalments} instalments</div>
              </div>
              <div className="rounded-xl bg-stone-50 p-3.5 border border-stone-200">
                <div className="text-xs text-stone-500">{t('agrifinance.principalAmount')}</div>
                <div className="text-xl font-bold text-stone-900 tabular-nums">{rupees(result.principal_inr)}</div>
              </div>
              <div className="rounded-xl bg-stone-50 p-3.5 border border-stone-200">
                <div className="text-xs text-stone-500">{t('agrifinance.estimatedInterest')}</div>
                <div className="text-xl font-bold text-amber-900 tabular-nums">{rupees(result.estimated_interest_inr)}</div>
              </div>
              <div className="rounded-xl bg-stone-50 p-3.5 border border-stone-200">
                <div className="text-xs text-stone-500">{t('agrifinance.totalRepayment')}</div>
                <div className="text-xl font-bold text-stone-900 tabular-nums">{rupees(result.total_repayment_inr)}</div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-center">
              <div className="h-44 relative min-w-0">
                {splitChart && (
                  <Bar
                    data={splitChart}
                    options={{ responsive: true, plugins: { legend: { display: false } }, scales: baseScales((v) => `₹${v}`) }}
                  />
                )}
              </div>
              <div className="lg:col-span-2 rounded-xl bg-amber-50 border border-amber-200 p-3.5 text-xs text-amber-950 space-y-1">
                <div className="font-bold">{t('agrifinance.assumptionsUsed')}</div>
                <p>{result.assumptions_text}</p>
                <p className="font-medium pt-1">{result.disclaimer}</p>
              </div>
            </div>

            <div className="overflow-x-auto max-w-full border border-stone-200 rounded-xl max-h-72 overflow-y-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead className="bg-stone-50 text-stone-600 sticky top-0">
                  <tr>
                    <th className="py-2 px-3">#</th>
                    <th className="py-2 px-3">{t('common.date')}</th>
                    <th className="py-2 px-3">{t('agrifinance.instalmentAmount')}</th>
                    <th className="py-2 px-3">{t('agrifinance.principalCol')}</th>
                    <th className="py-2 px-3">{t('agrifinance.interestCol')}</th>
                    <th className="py-2 px-3">{t('agrifinance.closingBal')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {result.schedule.map((row) => (
                    <tr key={row.period}>
                      <td className="py-1.5 px-3 font-mono">{row.period}</td>
                      <td className="py-1.5 px-3 whitespace-nowrap">{date(row.due_date)}</td>
                      <td className="py-1.5 px-3 tabular-nums font-semibold">{rupees(row.instalment_inr)}</td>
                      <td className="py-1.5 px-3 tabular-nums">{rupees(row.principal_inr)}</td>
                      <td className="py-1.5 px-3 tabular-nums">{rupees(row.interest_inr)}</td>
                      <td className="py-1.5 px-3 tabular-nums">{rupees(row.closing_balance_inr)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Card>

      {/* Saved Simulations Comparison */}
      <Card className="p-4 sm:p-5 space-y-3 min-w-0 overflow-hidden">
        <h3 className="font-bold text-stone-900">
          {t('agrifinance.savedSimulationsTitle', { count: simulations?.length || 0 })}
        </h3>
        {!simulations?.length ? (
          <p className="text-sm text-stone-500">{t('agrifinance.noSimulationsYet')}</p>
        ) : (
          <div className="overflow-x-auto max-w-full border border-stone-200 rounded-xl">
            <table className="w-full text-xs text-left border-collapse">
              <thead className="bg-stone-50 text-stone-600">
                <tr>
                  <th className="py-2 px-3">{t('agrifinance.simulationTitle')}</th>
                  <th className="py-2 px-3">{t('agrifinance.principalAmount')}</th>
                  <th className="py-2 px-3">{t('agrifinance.interestCol')}</th>
                  <th className="py-2 px-3">{t('agrifinance.tenureCol')}</th>
                  <th className="py-2 px-3">{t('agrifinance.instalmentAmount')}</th>
                  <th className="py-2 px-3">{t('agrifinance.totalRepayment')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {simulations.map((s) => (
                  <tr key={s.id}>
                    <td className="py-2 px-3 font-semibold text-stone-900">
                      {s.title} <Badge tone="stone">{s.repayment_frequency}</Badge>
                    </td>
                    <td className="py-2 px-3 tabular-nums">{rupees(s.principal_inr)}</td>
                    <td className="py-2 px-3 tabular-nums">{s.annual_rate_pct}% · {rupees(s.estimated_interest_inr)}</td>
                    <td className="py-2 px-3">{s.repayment_months}m</td>
                    <td className="py-2 px-3 tabular-nums font-semibold">{rupees(s.instalment_inr)}</td>
                    <td className="py-2 px-3 tabular-nums font-bold">{rupees(s.total_repayment_inr)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}
