import { useMemo, useState } from 'react'
import { Bar } from 'react-chartjs-2'
import { useTranslation } from 'react-i18next'
import { C, baseScales, lineInteraction } from '../../lib/chartTheme'
import { date, num, rupees } from '../../lib/format'
import { Badge, Button, Card, Field, inputCls } from '../ui'

export const EXPENSE_KEYS = [
  'seeds',
  'fertilizers',
  'pesticides_protection',
  'labour',
  'machinery_rental',
  'irrigation',
  'electricity_fuel',
  'land_preparation',
  'harvesting',
  'packaging',
  'transportation',
  'other',
]

function emptyExpenseMap() {
  return Object.fromEntries(EXPENSE_KEYS.map((k) => [k, 0]))
}

export default function CultivationBudgetPanel({
  profileDefaults,
  cropCatalogue,
  budgets,
  onPreviewEstimate,
  onSaveBudget,
  onUseInFinder,
  busy,
}) {
  const { t } = useTranslation()
  const [editingId, setEditingId] = useState(null)
  const [previewInfo, setPreviewInfo] = useState(null)
  const [form, setForm] = useState({
    crop_id: profileDefaults?.suggested_crops?.[0] || cropCatalogue?.[0]?.id || '',
    variety: '',
    farm_area: profileDefaults?.land_acres || 2,
    land_unit: 'acre',
    state: profileDefaults?.state || '',
    district: profileDefaults?.district || '',
    village: profileDefaults?.village || '',
    duration_days: 120,
    irrigation_method: profileDefaults?.irrigation || 'rainfed',
    farming_method: profileDefaults?.farming_type || 'conventional',
    expected_production_qtl: '',
    projected_income_inr: '',
    actual_income_inr: '',
    notes: '',
    estimated_expenses: emptyExpenseMap(),
    actual_expenses: emptyExpenseMap(),
  })

  const totalEst = useMemo(
    () => EXPENSE_KEYS.reduce((s, k) => s + (Number(form.estimated_expenses[k]) || 0), 0),
    [form.estimated_expenses],
  )
  const totalAct = useMemo(
    () => EXPENSE_KEYS.reduce((s, k) => s + (Number(form.actual_expenses[k]) || 0), 0),
    [form.actual_expenses],
  )

  const workingCap = useMemo(() => {
    const up = ['seeds', 'fertilizers', 'pesticides_protection', 'land_preparation', 'irrigation', 'electricity_fuel']
      .reduce((s, k) => s + (Number(form.estimated_expenses[k]) || 0), 0)
    const mid = 0.6 * ((Number(form.estimated_expenses.labour) || 0) + (Number(form.estimated_expenses.machinery_rental) || 0))
    return Math.min(totalEst, Math.round(up + mid))
  }, [form.estimated_expenses, totalEst])

  const areaNum = Math.max(0.01, Number(form.farm_area) || 1)
  const acres = form.land_unit === 'hectare' ? areaNum * 2.47105 : areaNum
  const hectares = acres / 2.47105
  const qtlNum = Number(form.expected_production_qtl) > 0 ? Number(form.expected_production_qtl) : null

  const chartData = useMemo(() => ({
    labels: EXPENSE_KEYS.map((k) => t(`agrifinance.expCat.${k}`, { defaultValue: k })),
    datasets: [
      {
        label: t('agrifinance.estimatedLabel'),
        data: EXPENSE_KEYS.map((k) => Number(form.estimated_expenses[k]) || 0),
        backgroundColor: C.series1,
      },
      {
        label: t('agrifinance.actualLabel'),
        data: EXPENSE_KEYS.map((k) => Number(form.actual_expenses[k]) || 0),
        backgroundColor: C.series2,
      },
    ],
  }), [form.estimated_expenses, form.actual_expenses, t])

  const chartOpts = useMemo(() => ({
    responsive: true,
    interaction: lineInteraction,
    plugins: { legend: { display: true, position: 'bottom' } },
    scales: baseScales((v) => `₹${v}`),
  }), [])

  async function handleEstimateClick() {
    if (!form.crop_id || !Number(form.farm_area)) return
    const res = await onPreviewEstimate({
      crop_id: form.crop_id,
      farm_area: Number(form.farm_area),
      land_unit: form.land_unit,
      duration_days: Number(form.duration_days) || 120,
      irrigation_method: form.irrigation_method,
      farming_method: form.farming_method,
      expected_production_qtl: qtlNum,
    })
    if (res?.estimated_expenses) {
      setForm((prev) => ({ ...prev, estimated_expenses: res.estimated_expenses }))
      setPreviewInfo(res)
    }
  }

  async function handleSubmit(e) {
    e.preventDefault()
    await onSaveBudget(
      {
        crop_id: form.crop_id,
        variety: form.variety,
        farm_area: Number(form.farm_area),
        land_unit: form.land_unit,
        state: form.state,
        district: form.district,
        village: form.village,
        duration_days: Number(form.duration_days) || 120,
        irrigation_method: form.irrigation_method,
        farming_method: form.farming_method,
        expected_production_qtl: qtlNum,
        estimated_expenses: form.estimated_expenses,
        actual_expenses: form.actual_expenses,
        projected_income_inr: form.projected_income_inr === '' ? null : Number(form.projected_income_inr),
        actual_income_inr: form.actual_income_inr === '' ? null : Number(form.actual_income_inr),
        notes: form.notes,
      },
      editingId,
    )
    setEditingId(null)
  }

  function loadBudgetForEdit(b) {
    setEditingId(b.id)
    setForm({
      crop_id: b.crop_id,
      variety: b.variety || '',
      farm_area: b.farm_area,
      land_unit: b.land_unit,
      state: b.state || '',
      district: b.district || '',
      village: b.village || '',
      duration_days: b.duration_days || 120,
      irrigation_method: b.irrigation_method || 'rainfed',
      farming_method: b.farming_method || 'conventional',
      expected_production_qtl: b.expected_production_qtl ?? '',
      projected_income_inr: b.projected_income_inr ?? '',
      actual_income_inr: b.actual_income_inr ?? '',
      notes: b.notes || '',
      estimated_expenses: { ...emptyExpenseMap(), ...b.estimated_expenses },
      actual_expenses: { ...emptyExpenseMap(), ...b.actual_expenses },
    })
  }

  return (
    <div className="space-y-5 min-w-0">
      <Card className="p-4 sm:p-5 space-y-4 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold text-stone-900">{t('agrifinance.calcTitle')}</h2>
            <p className="text-xs text-stone-500 mt-0.5">{t('agrifinance.calcSub')}</p>
          </div>
          {editingId && (
            <Button type="button" size="sm" variant="ghost" onClick={() => setEditingId(null)}>
              {t('agrifinance.newBudget')}
            </Button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <Field label={t('agrifinance.cropName')}>
              <select
                required
                className={inputCls}
                value={form.crop_id}
                onChange={(e) => setForm({ ...form, crop_id: e.target.value })}
              >
                {(cropCatalogue || []).map((c) => (
                  <option key={c.id} value={c.id}>{c.name_en}</option>
                ))}
              </select>
            </Field>
            <Field label={t('agrifinance.variety')}>
              <input
                className={inputCls}
                value={form.variety}
                onChange={(e) => setForm({ ...form, variety: e.target.value })}
                placeholder="e.g. HD 2967"
              />
            </Field>
            <Field label={t('agrifinance.farmArea')}>
              <input
                required
                type="number"
                min="0.05"
                max="10000"
                step="any"
                className={inputCls}
                value={form.farm_area}
                onChange={(e) => setForm({ ...form, farm_area: e.target.value })}
              />
            </Field>
            <Field label={t('agrifinance.landUnit')}>
              <select
                className={inputCls}
                value={form.land_unit}
                onChange={(e) => setForm({ ...form, land_unit: e.target.value })}
              >
                <option value="acre">{t('agrifinance.acre')}</option>
                <option value="hectare">{t('agrifinance.hectare')}</option>
              </select>
            </Field>
            <Field label={t('profile.state')}>
              <input className={inputCls} value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} />
            </Field>
            <Field label={t('profile.district')}>
              <input className={inputCls} value={form.district} onChange={(e) => setForm({ ...form, district: e.target.value })} />
            </Field>
            <Field label={t('agrifinance.durationDays')}>
              <input
                type="number"
                min="15"
                max="1825"
                className={inputCls}
                value={form.duration_days}
                onChange={(e) => setForm({ ...form, duration_days: e.target.value })}
              />
            </Field>
            <Field label={t('agrifinance.expectedProdQtl')}>
              <input
                type="number"
                min="0.1"
                step="any"
                className={inputCls}
                value={form.expected_production_qtl}
                onChange={(e) => setForm({ ...form, expected_production_qtl: e.target.value })}
                placeholder="e.g. 40"
              />
            </Field>
            <Field label={t('profile.irrigation')}>
              <select
                className={inputCls}
                value={form.irrigation_method}
                onChange={(e) => setForm({ ...form, irrigation_method: e.target.value })}
              >
                {['rainfed', 'canal', 'drip', 'sprinkler', 'borewell', 'other'].map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </Field>
            <Field label={t('profile.farmingType')}>
              <select
                className={inputCls}
                value={form.farming_method}
                onChange={(e) => setForm({ ...form, farming_method: e.target.value })}
              >
                <option value="conventional">{t('profile.conventional')}</option>
                <option value="organic">{t('profile.organic')}</option>
                <option value="mixed">{t('profile.mixed')}</option>
              </select>
            </Field>
            <Field label={t('agrifinance.projectedIncome')}>
              <input
                type="number"
                min="0"
                className={inputCls}
                value={form.projected_income_inr}
                onChange={(e) => setForm({ ...form, projected_income_inr: e.target.value })}
              />
            </Field>
            <Field label={t('agrifinance.actualIncome')}>
              <input
                type="number"
                min="0"
                className={inputCls}
                value={form.actual_income_inr}
                onChange={(e) => setForm({ ...form, actual_income_inr: e.target.value })}
              />
            </Field>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" variant="secondary" loading={busy} onClick={handleEstimateClick}>
              {t('agrifinance.generateEstimate')}
            </Button>
            <span className="text-xs text-stone-500">{t('agrifinance.estimateDisclaimerShort')}</span>
          </div>

          {previewInfo?.disclaimer && (
            <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2.5">
              {previewInfo.disclaimer}
            </p>
          )}

          {/* 12 Expense Categories: Estimated vs Actual side-by-side */}
          <div className="overflow-x-auto max-w-full border border-stone-200 rounded-xl">
            <table className="w-full text-sm text-left border-collapse">
              <thead className="bg-stone-50 text-xs uppercase text-stone-600">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">{t('agrifinance.expenseCategory')}</th>
                  <th className="py-2.5 px-3 font-semibold text-green-900">{t('agrifinance.estimatedInr')}</th>
                  <th className="py-2.5 px-3 font-semibold text-amber-900">{t('agrifinance.actualInr')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {EXPENSE_KEYS.map((k) => (
                  <tr key={k}>
                    <td className="py-2 px-3 font-medium text-stone-800 whitespace-nowrap">
                      {t(`agrifinance.expCat.${k}`, { defaultValue: k })}
                    </td>
                    <td className="py-1.5 px-3">
                      <input
                        type="number"
                        min="0"
                        step="any"
                        aria-label={`${k} estimated`}
                        className="w-32 rounded-lg border border-stone-300 px-2.5 py-1 text-sm tabular-nums"
                        value={form.estimated_expenses[k]}
                        onChange={(e) => setForm((p) => ({
                          ...p,
                          estimated_expenses: { ...p.estimated_expenses, [k]: Number(e.target.value) || 0 },
                        }))}
                      />
                    </td>
                    <td className="py-1.5 px-3">
                      <input
                        type="number"
                        min="0"
                        step="any"
                        aria-label={`${k} actual`}
                        className="w-32 rounded-lg border border-stone-300 px-2.5 py-1 text-sm tabular-nums"
                        value={form.actual_expenses[k]}
                        onChange={(e) => setForm((p) => ({
                          ...p,
                          actual_expenses: { ...p.actual_expenses, [k]: Number(e.target.value) || 0 },
                        }))}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Summary KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 bg-stone-50 rounded-xl p-3.5 border border-stone-200">
            <div>
              <div className="text-xs text-stone-500">{t('agrifinance.totalEstimated')}</div>
              <div className="text-base font-bold text-green-900 tabular-nums">{rupees(totalEst)}</div>
            </div>
            <div>
              <div className="text-xs text-stone-500">{t('agrifinance.totalActual')}</div>
              <div className="text-base font-bold text-amber-900 tabular-nums">{rupees(totalAct)}</div>
            </div>
            <div>
              <div className="text-xs text-stone-500">{t('agrifinance.costPerAcreHa')}</div>
              <div className="text-sm font-bold text-stone-900 tabular-nums">
                {rupees(totalEst / acres)} / {rupees(totalEst / hectares)}
              </div>
            </div>
            <div>
              <div className="text-xs text-stone-500">{t('agrifinance.costPerQtl')}</div>
              <div className="text-base font-bold text-stone-900 tabular-nums">
                {qtlNum ? rupees(totalEst / qtlNum) : '—'}
              </div>
            </div>
            <div>
              <div className="text-xs text-stone-500">{t('agrifinance.workingCapital')}</div>
              <div className="text-base font-bold text-stone-900 tabular-nums">{rupees(workingCap)}</div>
            </div>
          </div>

          <div className="flex flex-wrap justify-between items-center gap-3">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => onUseInFinder?.(workingCap || totalEst, form.crop_id, acres)}
            >
              {t('agrifinance.findMatchingFinance')}
            </Button>
            <Button type="submit" loading={busy}>
              {editingId ? t('agrifinance.updateBudgetBtn') : t('agrifinance.saveBudgetBtn')}
            </Button>
          </div>
        </form>
      </Card>

      {/* Estimated vs Actual Comparison Chart */}
      {totalEst + totalAct > 0 && (
        <Card className="p-4 sm:p-5 space-y-3 min-w-0 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-bold text-stone-900">{t('agrifinance.breakdownChartTitle')}</h3>
            <div className="flex gap-2">
              <Badge tone="green">{t('agrifinance.estimatedLabel')}</Badge>
              <Badge tone="amber">{t('agrifinance.actualLabel')}</Badge>
            </div>
          </div>
          <div className="h-56 relative">
            <Bar data={chartData} options={chartOpts} />
          </div>
        </Card>
      )}

      {/* Saved Budgets List */}
      <Card className="p-4 sm:p-5 space-y-3 min-w-0">
        <h3 className="font-bold text-stone-900">{t('agrifinance.savedBudgetsTitle', { count: budgets?.length || 0 })}</h3>
        {!budgets?.length ? (
          <p className="text-sm text-stone-500">{t('agrifinance.noBudgetsYet')}</p>
        ) : (
          <div className="space-y-2.5">
            {budgets.map((b) => (
              <div key={b.id} className="rounded-xl border border-stone-200 p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-stone-900">{b.crop_name}</span>
                    {b.variety && <Badge tone="stone">{b.variety}</Badge>}
                    <Badge tone="green">{num(b.farm_area, 1)} {b.land_unit}</Badge>
                    <span className="text-xs text-stone-500">{date(b.created_at)}</span>
                  </div>
                  <div className="text-xs text-stone-600 flex flex-wrap gap-3 tabular-nums">
                    <span>{t('agrifinance.estimatedLabel')}: <b>{rupees(b.total_estimated_inr)}</b></span>
                    <span>{t('agrifinance.actualLabel')}: <b>{rupees(b.total_actual_inr)}</b></span>
                    <span>{t('agrifinance.workingCapital')}: <b>{rupees(b.working_capital_inr)}</b></span>
                    {b.projected_income_inr != null && (
                      <span>{t('agrifinance.projectedIncome')}: <b>{rupees(b.projected_income_inr)}</b></span>
                    )}
                    {b.actual_income_inr != null && (
                      <span>{t('agrifinance.actualIncome')}: <b>{rupees(b.actual_income_inr)}</b></span>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" variant="secondary" onClick={() => loadBudgetForEdit(b)}>
                    {t('agrifinance.editActuals')}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => onUseInFinder?.(b.working_capital_inr || b.total_estimated_inr, b.crop_id, b.land_unit === 'hectare' ? b.farm_area * 2.47105 : b.farm_area)}
                  >
                    {t('agrifinance.matchProducts')}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  )
}
