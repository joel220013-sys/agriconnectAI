import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { date, rupees } from '../../lib/format'
import { Badge, Button, Card, Field, inputCls } from '../ui'

const AWARENESS_TOPICS = [
  'agriLoans',
  'interestRates',
  'emi',
  'principal',
  'repaymentPeriod',
  'collateral',
  'processingFees',
  'creditHistory',
  'kcc',
  'govtSchemes',
  'repaymentResponsibility',
]

export default function PlanningAndAwarenessPanel({
  summary,
  savedProducts,
  simulations,
  consents,
  reminders,
  onCreateReminder,
  onToggleReminder,
  busy,
  mode = 'planning', // 'planning' | 'awareness'
}) {
  const { t } = useTranslation()
  const [remForm, setRemForm] = useState({
    reminder_type: 'document_prep',
    title: '',
    due_date: '',
    notes: '',
    notify_in_app: false,
  })

  async function submitReminder(e) {
    e.preventDefault()
    await onCreateReminder({
      reminder_type: remForm.reminder_type,
      title: remForm.title,
      due_date: remForm.due_date || null,
      notes: remForm.notes,
      notify_in_app: Boolean(remForm.notify_in_app),
    })
    setRemForm({ reminder_type: 'document_prep', title: '', due_date: '', notes: '', notify_in_app: false })
  }

  if (mode === 'awareness') {
    return (
      <div className="space-y-4 min-w-0">
        <Card className="p-4 sm:p-5 bg-amber-50/70 border-amber-200 space-y-1.5">
          <h2 className="text-lg font-bold text-stone-900">{t('agrifinance.awarenessTitle')}</h2>
          <p className="text-xs text-stone-700">{t('agrifinance.awarenessDisclaimer')}</p>
        </Card>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {AWARENESS_TOPICS.map((key) => (
            <Card key={key} className="p-4 space-y-1.5 min-w-0">
              <h3 className="font-bold text-green-900 text-sm">
                {t(`agrifinance.awareness.${key}.title`)}
              </h3>
              <p className="text-xs sm:text-sm text-stone-700 leading-relaxed">
                {t(`agrifinance.awareness.${key}.body`)}
              </p>
            </Card>
          ))}
        </div>
      </div>
    )
  }

  const projNet = (summary?.total_projected_income_inr || 0) - (summary?.total_estimated_inr || 0)
  const actNet = (summary?.total_actual_income_inr || 0) - (summary?.total_actual_inr || 0)

  return (
    <div className="space-y-5 min-w-0">
      <Card className="p-4 sm:p-5 space-y-4 min-w-0">
        <div>
          <h2 className="text-lg font-bold text-stone-900">{t('agrifinance.planningTitle')}</h2>
          <p className="text-xs text-stone-500 mt-0.5">{t('agrifinance.planningDisclaimer')}</p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="rounded-xl bg-stone-50 p-3 border border-stone-200">
            <div className="text-xs text-stone-500">{t('agrifinance.totalEstimated')}</div>
            <div className="text-base font-bold text-green-900 tabular-nums">{rupees(summary?.total_estimated_inr)}</div>
          </div>
          <div className="rounded-xl bg-stone-50 p-3 border border-stone-200">
            <div className="text-xs text-stone-500">{t('agrifinance.totalActual')}</div>
            <div className="text-base font-bold text-amber-900 tabular-nums">{rupees(summary?.total_actual_inr)}</div>
          </div>
          <div className="rounded-xl bg-stone-50 p-3 border border-stone-200">
            <div className="text-xs text-stone-500">{t('agrifinance.workingCapital')}</div>
            <div className="text-base font-bold text-stone-900 tabular-nums">{rupees(summary?.total_working_capital_inr)}</div>
          </div>
          <div className="rounded-xl bg-stone-50 p-3 border border-stone-200">
            <div className="text-xs text-stone-500">{t('agrifinance.projectedIncome')}</div>
            <div className="text-base font-bold text-stone-900 tabular-nums">{rupees(summary?.total_projected_income_inr)}</div>
            <div className="text-[11px] text-stone-500">{t('agrifinance.projectedNote', { net: rupees(projNet) })}</div>
          </div>
          <div className="rounded-xl bg-stone-50 p-3 border border-stone-200">
            <div className="text-xs text-stone-500">{t('agrifinance.actualIncome')}</div>
            <div className="text-base font-bold text-stone-900 tabular-nums">{rupees(summary?.total_actual_income_inr)}</div>
            <div className="text-[11px] text-stone-500">{t('agrifinance.actualNote', { net: rupees(actNet) })}</div>
          </div>
          <div className="rounded-xl bg-stone-50 p-3 border border-stone-200">
            <div className="text-xs text-stone-500">{t('agrifinance.savedShortlistCount')}</div>
            <div className="text-base font-bold text-stone-900 tabular-nums">{savedProducts?.length || 0} / {simulations?.length || 0}</div>
            <div className="text-[11px] text-stone-500">{consents?.length || 0} inquiry logs</div>
          </div>
        </div>
      </Card>

      {/* Voluntary Financial & Repayment Reminders */}
      <Card className="p-4 sm:p-5 space-y-4 min-w-0">
        <div>
          <h3 className="font-bold text-stone-900">{t('agrifinance.remindersTitle')}</h3>
          <p className="text-xs text-stone-500 mt-0.5">{t('agrifinance.remindersSub')}</p>
        </div>

        <form onSubmit={submitReminder} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
          <Field label={t('agrifinance.reminderType')}>
            <select
              className={inputCls}
              value={remForm.reminder_type}
              onChange={(e) => setRemForm({ ...remForm, reminder_type: e.target.value })}
            >
              <option value="document_prep">{t('agrifinance.remDocPrep')}</option>
              <option value="repayment_due">{t('agrifinance.remRepaymentDue')}</option>
              <option value="product_update">{t('agrifinance.remProductUpdate')}</option>
              <option value="institution_followup">{t('agrifinance.remFollowup')}</option>
            </select>
          </Field>
          <Field label={t('agrifinance.reminderTitleInput')}>
            <input
              required
              minLength={2}
              maxLength={160}
              className={inputCls}
              placeholder={t('agrifinance.reminderPlaceholder')}
              value={remForm.title}
              onChange={(e) => setRemForm({ ...remForm, title: e.target.value })}
            />
          </Field>
          <Field label={t('agrifinance.reminderDueDate')}>
            <input
              type="date"
              className={inputCls}
              value={remForm.due_date}
              onChange={(e) => setRemForm({ ...remForm, due_date: e.target.value })}
            />
          </Field>
          <div className="space-y-2">
            <label className="flex items-center gap-2 text-xs text-stone-700 cursor-pointer">
              <input
                type="checkbox"
                checked={remForm.notify_in_app}
                onChange={(e) => setRemForm({ ...remForm, notify_in_app: e.target.checked })}
              />
              {t('agrifinance.sendInAppNotify')}
            </label>
            <Button type="submit" size="sm" className="w-full" loading={busy}>
              {t('agrifinance.addReminderBtn')}
            </Button>
          </div>
        </form>

        {!reminders?.length ? (
          <p className="text-sm text-stone-500">{t('agrifinance.noRemindersYet')}</p>
        ) : (
          <ul className="divide-y divide-stone-100 border border-stone-200 rounded-xl">
            {reminders.map((rm) => (
              <li key={rm.id} className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <input
                    type="checkbox"
                    checked={rm.is_completed}
                    onChange={(e) => onToggleReminder(rm.id, e.target.checked)}
                  />
                  <span className={`font-semibold ${rm.is_completed ? 'line-through text-stone-400' : 'text-stone-900'}`}>
                    {rm.title}
                  </span>
                  <Badge tone="stone">{rm.reminder_type.replace('_', ' ')}</Badge>
                </div>
                <span className="text-stone-500">{rm.due_date ? date(rm.due_date) : '—'}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  )
}
