import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Bar, Line } from 'react-chartjs-2'
import { Card, Empty } from '../ui'
import { C, baseScales, lineInteraction } from '../../lib/chartTheme'
import { date, rupees } from '../../lib/format'
import { tMarketName, tStateName } from '../../lib/dbText'

/**
 * Interactive historical price movement chart supporting Daily, Weekly, and Monthly views.
 * Plots strictly recorded Min, Modal, and Max mandi prices (never fabricated or interpolated).
 */
export function PriceTrendChart({ series, period }) {
  const { t } = useTranslation()

  const chartData = useMemo(() => {
    const labels = series.map((pt) => {
      if (period === 'monthly') return pt.label
      if (period === 'weekly') return `${t('indiaPrices.weekOf')} ${date(pt.label)}`
      return date(pt.label)
    })
    return {
      labels,
      datasets: [
        {
          label: t('indiaPrices.modalPrice'),
          data: series.map((pt) => pt.modal_price),
          borderColor: C.series1,
          backgroundColor: C.series1Soft,
          fill: true,
          tension: 0.25,
          pointRadius: series.length <= 30 ? 3.5 : 1.5,
          pointHoverRadius: 6,
        },
        {
          label: t('indiaPrices.maxPrice'),
          data: series.map((pt) => pt.max_price),
          borderColor: C.series2,
          backgroundColor: C.series2,
          borderDash: [5, 4],
          fill: false,
          tension: 0.25,
          pointRadius: series.length <= 30 ? 2.5 : 0,
          pointHoverRadius: 5,
        },
        {
          label: t('indiaPrices.minPrice'),
          data: series.map((pt) => pt.min_price),
          borderColor: '#6889a2',
          backgroundColor: '#6889a2',
          borderDash: [3, 3],
          fill: false,
          tension: 0.25,
          pointRadius: series.length <= 30 ? 2.5 : 0,
          pointHoverRadius: 5,
        },
      ],
    }
  }, [series, period, t])

  const options = useMemo(() => ({
    responsive: true,
    maintainAspectRatio: false,
    interaction: lineInteraction,
    scales: baseScales((v) => rupees(v)),
    plugins: {
      legend: {
        display: true,
        position: 'top',
        align: 'end',
        labels: { boxWidth: 14, boxHeight: 2, usePointStyle: false, color: C.axis },
      },
      tooltip: {
        displayColors: true,
        callbacks: {
          title: (items) => {
            const idx = items?.[0]?.dataIndex ?? 0
            const pt = series[idx]
            if (!pt) return ''
            const extra = pt.observations ? ` · ${t('indiaPrices.obsCount', { count: pt.observations })}` : ''
            return `${items[0].label}${extra}`
          },
          label: (ctx) => `${ctx.dataset.label}: ${rupees(ctx.parsed.y)}`,
        },
      },
    },
  }), [series, t])

  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
        <div>
          <h2 className="font-bold text-stone-900">{t(`indiaPrices.trend_${period}`)}</h2>
          <p className="text-xs text-stone-500">{t('indiaPrices.trendSub')}</p>
        </div>
      </div>
      {series.length === 0 ? (
        <Empty>{t('indiaPrices.unavailable')}</Empty>
      ) : (
        <div className="h-72 sm:h-80">
          <Line data={chartData} options={options} />
        </div>
      )}
    </Card>
  )
}

/**
 * Interactive market-to-market price comparison across recorded mandis.
 */
export function MandiComparisonChart({ comparison }) {
  const { t } = useTranslation()

  const chartData = useMemo(() => ({
    labels: comparison.map((m) => tMarketName(m.market)),
    datasets: [
      {
        label: t('indiaPrices.modalPrice'),
        data: comparison.map((m) => m.modal_price),
        backgroundColor: C.series1,
        borderRadius: 6,
        maxBarThickness: 36,
      },
      {
        label: t('indiaPrices.maxPrice'),
        data: comparison.map((m) => m.max_price),
        backgroundColor: 'rgba(180, 83, 9, 0.35)',
        borderRadius: 6,
        maxBarThickness: 36,
      },
    ],
  }), [comparison, t])

  const options = useMemo(() => ({
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: 'index', intersect: false },
    scales: {
      x: { grid: { display: false }, ticks: { maxRotation: 35, minRotation: 0, autoSkip: false }, border: { display: false } },
      y: { grid: { color: C.grid }, border: { display: false }, ticks: { callback: (v) => rupees(v), maxTicksLimit: 6 } },
    },
    plugins: {
      legend: {
        display: true,
        position: 'top',
        align: 'end',
        labels: { boxWidth: 12, boxHeight: 12, color: C.axis },
      },
      tooltip: {
        displayColors: true,
        callbacks: {
          title: (items) => {
            const m = comparison[items?.[0]?.dataIndex ?? 0]
            return m ? `${tMarketName(m.market)} (${m.district}, ${tStateName(m.state)}) · ${date(m.price_date)}` : ''
          },
          label: (ctx) => `${ctx.dataset.label}: ${rupees(ctx.parsed.y)}`,
          afterBody: (items) => {
            const m = comparison[items?.[0]?.dataIndex ?? 0]
            return m ? [`${t('indiaPrices.minPrice')}: ${rupees(m.min_price)}`] : []
          },
        },
      },
    },
  }), [comparison, t])

  return (
    <Card className="p-5">
      <div className="mb-3">
        <h2 className="font-bold text-stone-900">{t('indiaPrices.comparisonTitle')}</h2>
        <p className="text-xs text-stone-500">{t('indiaPrices.comparisonSub')}</p>
      </div>
      {comparison.length === 0 ? (
        <Empty>{t('indiaPrices.unavailable')}</Empty>
      ) : (
        <div className="h-72 sm:h-80">
          <Bar data={chartData} options={options} />
        </div>
      )}
    </Card>
  )
}
