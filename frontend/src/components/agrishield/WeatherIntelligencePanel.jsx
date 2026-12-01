import { useMemo, useState } from 'react'
import { Bar, Line } from 'react-chartjs-2'
import { useTranslation } from 'react-i18next'
import { C, baseScales, lineInteraction } from '../../lib/chartTheme'
import { date, dateTime, num } from '../../lib/format'
import { Badge, Button, Card } from '../ui'

const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']

function windCardinal(deg) {
  if (deg === null || deg === undefined || Number.isNaN(Number(deg))) return '—'
  const idx = Math.round((((Number(deg) % 360) + 360) % 360) / 45) % 8
  return `${DIRS[idx]} (${Math.round(Number(deg))}°)`
}

export default function WeatherIntelligencePanel({ weather, historical, locationLabel }) {
  const { t } = useTranslation()
  const [windowMode, setWindowMode] = useState('short') // 'short' (3-day) | 'extended' (14-day)

  const dailyAll = weather?.daily_forecast || []
  const sliceCount = windowMode === 'short' ? 3 : 14
  const visibleDays = useMemo(() => dailyAll.slice(0, sliceCount), [dailyAll, sliceCount])
  const today = dailyAll[0] || {}
  const cur = weather?.current || {}

  const rainChartData = useMemo(() => ({
    labels: visibleDays.map((d) => date(d.date)),
    datasets: [
      {
        label: t('agrishield.rainfallMm'),
        data: visibleDays.map((d) => d.precipitation_mm ?? 0),
        backgroundColor: C.series1,
        borderColor: C.series1,
        borderWidth: 1,
      },
    ],
  }), [visibleDays, t])

  const tempChartData = useMemo(() => ({
    labels: visibleDays.map((d) => date(d.date)),
    datasets: [
      {
        label: t('agrishield.maxTemp'),
        data: visibleDays.map((d) => d.temp_max_c),
        borderColor: C.series2,
        backgroundColor: 'rgba(180,83,9,0.08)',
        fill: false,
        pointRadius: 3,
      },
      {
        label: t('agrishield.minTemp'),
        data: visibleDays.map((d) => d.temp_min_c),
        borderColor: C.series1,
        backgroundColor: C.series1Soft,
        fill: false,
        pointRadius: 3,
      },
    ],
  }), [visibleDays, t])

  const rainChartOpts = useMemo(() => ({
    responsive: true,
    interaction: lineInteraction,
    plugins: { legend: { display: false } },
    scales: baseScales((v) => `${v} mm`),
  }), [])

  const tempChartOpts = useMemo(() => ({
    responsive: true,
    interaction: lineInteraction,
    plugins: { legend: { display: true, position: 'bottom' } },
    scales: baseScales((v) => `${v}°C`),
  }), [])

  return (
    <section aria-labelledby="agrishield-weather-heading" className="space-y-4 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="agrishield-weather-heading" className="text-lg sm:text-xl font-bold text-stone-900">
            {t('agrishield.weatherTitle')}
          </h2>
          {locationLabel && (
            <p className="text-sm text-stone-600">{locationLabel}</p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {weather?.source && (
            <Badge tone={weather.from_cache ? 'amber' : 'green'}>
              {weather.source}
            </Badge>
          )}
          {weather?.issued_at && (
            <span className="text-xs text-stone-500">
              {t('agrishield.issuedAt')}: {dateTime(weather.issued_at)}
            </span>
          )}
        </div>
      </div>

      {!weather?.available ? (
        <Card className="p-5 bg-amber-50/70 border-amber-200">
          <p className="font-semibold text-stone-900">{t('agrishield.weatherUnavailableTitle')}</p>
          <p className="mt-1 text-sm text-stone-700">
            {weather?.message || t('agrishield.weatherUnavailableDesc')}
          </p>
        </Card>
      ) : (
        <>
          {/* Current Weather Conditions */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <Card className="p-3.5 min-w-0">
              <div className="text-xs text-stone-500">{t('agrishield.currentTemp')}</div>
              <div className="mt-1 text-xl font-bold text-stone-900 tabular-nums">
                {cur.temperature_c != null ? `${num(cur.temperature_c, 1)}°C` : '—'}
              </div>
              <div className="text-xs text-stone-500 mt-0.5">
                {today.temp_min_c != null && today.temp_max_c != null
                  ? `${num(today.temp_min_c, 0)}° / ${num(today.temp_max_c, 0)}°C`
                  : '—'}
              </div>
            </Card>
            <Card className="p-3.5 min-w-0">
              <div className="text-xs text-stone-500">{t('agrishield.rainfallNow')}</div>
              <div className="mt-1 text-xl font-bold text-stone-900 tabular-nums">
                {cur.rain_mm != null ? `${num(cur.rain_mm, 1)} mm` : '0 mm'}
              </div>
              <div className="text-xs text-stone-500 mt-0.5">
                {t('agrishield.todayTotal')}: {num(today.precipitation_mm ?? 0, 1)} mm
              </div>
            </Card>
            <Card className="p-3.5 min-w-0">
              <div className="text-xs text-stone-500">{t('agrishield.rainProbability')}</div>
              <div className="mt-1 text-xl font-bold text-stone-900 tabular-nums">
                {today.rain_prob_pct != null ? `${num(today.rain_prob_pct, 0)}%` : '—'}
              </div>
              <div className="text-xs text-stone-500 mt-0.5">{t('agrishield.next24hPeak')}</div>
            </Card>
            <Card className="p-3.5 min-w-0">
              <div className="text-xs text-stone-500">{t('agrishield.humidity')}</div>
              <div className="mt-1 text-xl font-bold text-stone-900 tabular-nums">
                {cur.humidity_pct != null ? `${num(cur.humidity_pct, 0)}%` : '—'}
              </div>
              <div className="text-xs text-stone-500 mt-0.5">{t('agrishield.relativeHumidity')}</div>
            </Card>
            <Card className="p-3.5 min-w-0">
              <div className="text-xs text-stone-500">{t('agrishield.wind')}</div>
              <div className="mt-1 text-xl font-bold text-stone-900 tabular-nums">
                {cur.wind_speed_kmh != null ? `${num(cur.wind_speed_kmh, 1)} km/h` : '—'}
              </div>
              <div className="text-xs text-stone-500 mt-0.5 truncate">
                {windCardinal(cur.wind_direction_deg)}
              </div>
            </Card>
            <Card className="p-3.5 min-w-0">
              <div className="text-xs text-stone-500">{t('agrishield.cloudCover')}</div>
              <div className="mt-1 text-xl font-bold text-stone-900 tabular-nums">
                {cur.cloud_cover_pct != null ? `${num(cur.cloud_cover_pct, 0)}%` : '—'}
              </div>
              <div className="text-xs text-stone-500 mt-0.5">{t('agrishield.skyCover')}</div>
            </Card>
          </div>

          {/* Forecast Charts + Window Toggle */}
          <Card className="p-4 sm:p-5 space-y-4 min-w-0 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-bold text-stone-900">
                  {windowMode === 'short' ? t('agrishield.shortTermTitle') : t('agrishield.extendedTitle')}
                </h3>
                {weather.forecast_period && (
                  <p className="text-xs text-stone-500">
                    {t('agrishield.forecastPeriod')}: {weather.forecast_period}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant={windowMode === 'short' ? 'primary' : 'secondary'}
                  onClick={() => setWindowMode('short')}
                >
                  {t('agrishield.short3Day')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={windowMode === 'extended' ? 'primary' : 'secondary'}
                  onClick={() => setWindowMode('extended')}
                >
                  {t('agrishield.extended14Day')}
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-stone-600 mb-2">{t('agrishield.rainfallForecast')}</div>
                <div className="h-44 relative">
                  <Bar data={rainChartData} options={rainChartOpts} />
                </div>
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-stone-600 mb-2">{t('agrishield.tempForecast')}</div>
                <div className="h-44 relative">
                  <Line data={tempChartData} options={tempChartOpts} />
                </div>
              </div>
            </div>

            <div className="overflow-x-auto max-w-full border border-stone-200 rounded-xl">
              <table className="w-full text-sm text-left border-collapse">
                <thead className="bg-stone-50 text-xs uppercase text-stone-500">
                  <tr>
                    <th className="py-2.5 px-3 font-semibold">{t('agrishield.date')}</th>
                    <th className="py-2.5 px-3 font-semibold">{t('agrishield.minMaxTemp')}</th>
                    <th className="py-2.5 px-3 font-semibold">{t('agrishield.rain')}</th>
                    <th className="py-2.5 px-3 font-semibold">{t('agrishield.rainChance')}</th>
                    <th className="py-2.5 px-3 font-semibold">{t('agrishield.windMax')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {visibleDays.map((d) => (
                    <tr key={d.date} className="hover:bg-stone-50/70">
                      <td className="py-2 px-3 font-medium text-stone-900 whitespace-nowrap">{date(d.date)}</td>
                      <td className="py-2 px-3 tabular-nums whitespace-nowrap">
                        {d.temp_min_c != null ? `${num(d.temp_min_c, 0)}°` : '—'} / {d.temp_max_c != null ? `${num(d.temp_max_c, 0)}°C` : '—'}
                      </td>
                      <td className="py-2 px-3 tabular-nums whitespace-nowrap">
                        <span className={d.precipitation_mm >= 25 ? 'font-bold text-amber-800' : 'text-stone-700'}>
                          {num(d.precipitation_mm ?? 0, 1)} mm
                        </span>
                      </td>
                      <td className="py-2 px-3 tabular-nums whitespace-nowrap">
                        {d.rain_prob_pct != null ? `${num(d.rain_prob_pct, 0)}%` : '—'}
                      </td>
                      <td className="py-2 px-3 tabular-nums whitespace-nowrap text-stone-600">
                        {d.wind_max_kmh != null ? `${num(d.wind_max_kmh, 0)} km/h` : '—'} · {windCardinal(d.wind_dir_deg)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}

      {/* Historical Weather Baseline (explicitly separated from Forecast) */}
      <Card className="p-4 sm:p-5 bg-stone-50/70 border-stone-200 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-bold text-stone-900">{t('agrishield.historicalTitle')}</h3>
              <Badge tone="stone">{t('agrishield.historicalBadge')}</Badge>
            </div>
            <p className="text-xs text-stone-600 mt-1">
              {historical?.source || 'Open-Meteo Historical Archive'} {historical?.period ? `· ${historical.period}` : ''}
            </p>
          </div>
          {historical?.days_analyzed > 0 && (
            <span className="text-xs font-mono text-stone-500">
              {t('agrishield.daysAnalyzed', { count: historical.days_analyzed })}
            </span>
          )}
        </div>

        {!historical?.available ? (
          <p className="text-sm text-stone-600">{t('agrishield.historicalUnavailable')}</p>
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              <div className="bg-white rounded-xl p-3 border border-stone-200">
                <div className="text-xs text-stone-500">{t('agrishield.totalRainPast')}</div>
                <div className="text-lg font-bold text-stone-900 tabular-nums mt-0.5">
                  {num(historical.total_rainfall_mm, 1)} mm
                </div>
              </div>
              <div className="bg-white rounded-xl p-3 border border-stone-200">
                <div className="text-xs text-stone-500">{t('agrishield.avgDailyRain')}</div>
                <div className="text-lg font-bold text-stone-900 tabular-nums mt-0.5">
                  {num(historical.avg_daily_rainfall_mm, 2)} mm
                </div>
              </div>
              <div className="bg-white rounded-xl p-3 border border-stone-200">
                <div className="text-xs text-stone-500">{t('agrishield.avgTempRange')}</div>
                <div className="text-lg font-bold text-stone-900 tabular-nums mt-0.5">
                  {historical.avg_min_temp_c != null ? `${num(historical.avg_min_temp_c, 0)}°` : '—'} / {historical.avg_max_temp_c != null ? `${num(historical.avg_max_temp_c, 0)}°C` : '—'}
                </div>
              </div>
              <div className="bg-white rounded-xl p-3 border border-stone-200">
                <div className="text-xs text-stone-500">{t('agrishield.wetDays')}</div>
                <div className="text-lg font-bold text-stone-900 tabular-nums mt-0.5">
                  {num(historical.wet_days ?? 0, 0)} d
                </div>
              </div>
              <div className="bg-white rounded-xl p-3 border border-stone-200">
                <div className="text-xs text-stone-500">{t('agrishield.heatDays35')}</div>
                <div className="text-lg font-bold text-stone-900 tabular-nums mt-0.5">
                  {num(historical.heat_days_35c ?? 0, 0)} d
                </div>
              </div>
              <div className="bg-white rounded-xl p-3 border border-stone-200">
                <div className="text-xs text-stone-500">{t('agrishield.longestDrySpell')}</div>
                <div className="text-lg font-bold text-stone-900 tabular-nums mt-0.5">
                  {num(historical.longest_dry_spell_days ?? 0, 0)} d
                </div>
              </div>
            </div>
            <p className="text-xs text-stone-500">{t('agrishield.historicalSeparationNote')}</p>
          </div>
        )}
      </Card>
    </section>
  )
}
