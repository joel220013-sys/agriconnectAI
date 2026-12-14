// Chart.js setup shared by all charts (palette & mark specs from the dataviz method:
// thin 2px lines, >=8px markers, recessive grid/axes, hover tooltips on every chart).
import {
  Chart, LineElement, PointElement, BarElement, LinearScale, CategoryScale,
  Tooltip, Filler, Legend,
} from 'chart.js'

Chart.register(LineElement, PointElement, BarElement, LinearScale, CategoryScale, Tooltip, Filler, Legend)

export const C = {
  series1: '#068e67',          // primary series (jade) — matches app surface system
  series1Soft: 'rgba(16,176,126,0.14)',
  series2: '#dc6a03',          // secondary series (marigold) when comparing two curves
  reference: '#98a2b7',        // neutral reference lines (min price, average)
  grid: '#e2e6ef',
  axis: '#6b768c',
  text: '#151a27',
  surface: '#ffffff',
}

Chart.defaults.font.family = getComputedStyle(document.documentElement).fontFamily || 'Plus Jakarta Sans, system-ui'
Chart.defaults.color = C.axis
Chart.defaults.borderColor = C.grid
Chart.defaults.plugins.legend.display = false     // single series: the title names it
Chart.defaults.plugins.tooltip.backgroundColor = '#0b1220'
Chart.defaults.plugins.tooltip.padding = 10
Chart.defaults.plugins.tooltip.cornerRadius = 8
Chart.defaults.plugins.tooltip.displayColors = false
Chart.defaults.elements.line.borderWidth = 2
Chart.defaults.elements.line.tension = 0.25
Chart.defaults.elements.point.radius = 0
Chart.defaults.elements.point.hoverRadius = 5
Chart.defaults.elements.point.hitRadius = 12      // hit target bigger than the mark
Chart.defaults.elements.bar.borderRadius = 4
Chart.defaults.maintainAspectRatio = false

export const baseScales = (yFormat) => ({
  x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkipPadding: 16 }, border: { display: false } },
  y: { grid: { color: C.grid }, border: { display: false }, ticks: { callback: yFormat, maxTicksLimit: 6 } },
})

// crosshair-like hover on line charts: nearest x, not requiring a direct hit
export const lineInteraction = { mode: 'index', intersect: false }

export { Chart }
