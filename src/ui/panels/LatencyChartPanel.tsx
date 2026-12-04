/* eslint-disable react-refresh/only-export-components -- exports pure latency shaping helpers for Node unit tests */
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import type { MetricPoint, ServiceName } from '../../types'
import { dataService } from '../../data/dataService'
import { SERVICES } from '../../data/seed'
import { formatIstTime, formatMs } from './format'
import { isServiceName, serviceUsual, slidingBaseline } from './metrics'
import type { PanelProps } from './types'
import { useAsync } from './useAsync'

export { isServiceName }

export interface LatencyPointItem {
  timeMs: number
  timeLabel: string
  value: number
}

export interface LatencySeriesSummary {
  service: ServiceName
  points: LatencyPointItem[]
  usual: number
  latest: number
  ratio: number
  headline: string
}

export function filterPointsInRange(
  points: readonly MetricPoint[],
  fromMs: number,
  toMs: number,
): LatencyPointItem[] {
  return points
    .map((p) => ({
      timeMs: Date.parse(p.at),
      timeLabel: formatIstTime(p.at),
      value: p.value,
    }))
    .filter((p) => Number.isFinite(p.timeMs) && p.timeMs >= fromMs && p.timeMs <= toMs)
    .sort((a, b) => a.timeMs - b.timeMs)
}

export function summarizeLatencySeries(
  service: ServiceName,
  rawPoints: readonly MetricPoint[],
  fromMs: number,
  toMs: number,
  usualOverride?: number,
): LatencySeriesSummary {
  const points = filterPointsInRange(rawPoints, fromMs, toMs)

  if (points.length === 0) {
    return {
      service,
      points: [],
      usual: 0,
      latest: 0,
      ratio: 1,
      headline: `No ${service} p95 latency samples between ${formatIstTime(fromMs)} and ${formatIstTime(toMs)}`,
    }
  }

  const values = points.map((p) => p.value)
  const usual = usualOverride ?? slidingBaseline(rawPoints, toMs)
  const latest = values[values.length - 1]
  const ratio = usual > 0 ? latest / usual : 1
  const headline = `${service} p95 is ${ratio.toFixed(1)}× its usual level (${formatMs(latest)} vs ${formatMs(usual)})`

  return {
    service,
    points,
    usual,
    latest,
    ratio,
    headline,
  }
}

export function pickLatencyService(
  seriesByService: Partial<Record<ServiceName, readonly MetricPoint[]>>,
  fromMs: number,
  toMs: number,
): ServiceName {
  let bestService: ServiceName = 'search'
  let bestRatio = -1

  for (const service of SERVICES) {
    const raw = seriesByService[service]
    if (!raw) continue
    const summary = summarizeLatencySeries(service, raw, fromMs, toMs)
    if (summary.points.length === 0) continue
    if (summary.ratio > bestRatio) {
      bestRatio = summary.ratio
      bestService = service
    }
  }

  return bestService
}

export function LatencyChartPanel({
  density,
  variant,
  intent,
  timeRange,
}: PanelProps) {
  const requestedService = isServiceName(intent.entities.service)
    ? intent.entities.service
    : undefined
  const fromMs = Date.parse(timeRange.from)
  const toMs = Date.parse(timeRange.to)

  const { data, loading, error } = useAsync(async () => {
    let chosen: ServiceName
    let latPoints: MetricPoint[]

    if (requestedService) {
      chosen = requestedService
      latPoints = await dataService.getMetric(requestedService, 'latencyP95')
    } else {
      const entries = await Promise.all(
        SERVICES.map(
          async (service) =>
            [service, await dataService.getMetric(service, 'latencyP95')] as const,
        ),
      )
      const seriesByService = Object.fromEntries(entries) as Record<ServiceName, MetricPoint[]>
      chosen = pickLatencyService(seriesByService, fromMs, toMs)
      latPoints = seriesByService[chosen]
    }

    const [errPoints, volPoints] = await Promise.all([
      dataService.getMetric(chosen, 'errorRate'),
      dataService.getMetric(chosen, 'volume'),
    ])
    const { usual } = serviceUsual(
      { errorRate: errPoints, latencyP95: latPoints, volume: volPoints },
      toMs,
    )
    return summarizeLatencySeries(chosen, latPoints, fromMs, toMs, usual.latencyP95)
  }, [requestedService ?? '', fromMs, toMs])

  const textSize =
    variant === 'comfortable'
      ? 'text-[0.9375rem]'
      : variant === 'compact'
        ? 'text-[0.8125rem]'
        : 'text-[0.9375rem]'

  if (loading) {
    return <p className={`${textSize} text-muted`}>Loading…</p>
  }

  if (error || !data) {
    return (
      <p className={`${textSize} text-sev-1`}>
        Could not load latency data{error ? `: ${error.message}` : '.'}
      </p>
    )
  }

  if (data.points.length === 0) {
    return <p className={`${textSize} text-muted tabular-nums`}>{data.headline}</p>
  }

  const chartHeight = variant === 'touch' ? 230 : variant === 'comfortable' ? 210 : 185
  const tickFontSize = variant === 'compact' ? 12 : 13
  const showGrid = density !== 'focus'
  const showTooltip = density !== 'focus'

  return (
    <div className="flex flex-col gap-3">
      <p className={`max-w-[78ch] font-bold text-ink tabular-nums ${textSize}`}>
        {data.headline}
      </p>

      <div aria-label={`${data.service} p95 latency chart`} className="w-full">
        <ResponsiveContainer width="100%" height={chartHeight}>
          <LineChart data={data.points} margin={{ top: 14, right: 16, left: 0, bottom: 4 }}>
            {showGrid && (
              <CartesianGrid
                stroke="#CDD6D3"
                vertical={density === 'compact'}
                strokeDasharray="3 3"
              />
            )}
            <XAxis
              dataKey="timeMs"
              type="number"
              domain={[fromMs, toMs]}
              tickFormatter={(ms) => formatIstTime(Number(ms))}
              tickCount={density === 'focus' ? 3 : 5}
              axisLine={density !== 'focus'}
              tickLine={density !== 'focus'}
              tick={{ fill: '#56656F', fontSize: tickFontSize }}
            />
            <YAxis
              width={52}
              tickFormatter={(v) => `${Math.round(Number(v))}`}
              tickCount={density === 'focus' ? 3 : 5}
              axisLine={density !== 'focus'}
              tickLine={density !== 'focus'}
              tick={{ fill: '#56656F', fontSize: tickFontSize }}
            />
            {showTooltip && (
              <Tooltip
                formatter={(value) => [formatMs(Number(value)), `${data.service} p95`]}
                labelFormatter={(ms) => formatIstTime(Number(ms))}
              />
            )}
            <ReferenceLine
              y={data.usual}
              stroke="#56656F"
              strokeDasharray="4 4"
            />
            <ReferenceLine
              x={toMs}
              stroke="#0B6E78"
              strokeDasharray="2 2"
              label={{
                value: formatIstTime(toMs),
                position: 'top',
                fill: '#0B6E78',
                fontSize: 12,
              }}
            />
            <Line
              type="monotone"
              dataKey="value"
              stroke="#16222B"
              strokeWidth={2}
              dot={false}
              activeDot={{ r: variant === 'touch' ? 6 : 4, fill: '#0B6E78' }}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>

      <p className="text-[0.8125rem] tabular-nums text-muted">
        Dashed line: usual level ({formatMs(data.usual)})
      </p>
    </div>
  )
}
