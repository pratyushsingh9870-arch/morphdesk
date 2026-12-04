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
import { formatIstTime } from './format'
import {
  formatVolume,
  isServiceName,
  latestAtOrBefore,
  pointsInRange,
  resolveService,
  serviceUsual,
  type MetricSample,
} from './metrics'
import type { PanelProps } from './types'
import { useAsync } from './useAsync'
import { isNarrowPanel, useContainerWidth } from './useContainerWidth'

interface VolumeSeriesData {
  service: ServiceName
  points: MetricSample[]
  usual: number
  latest: number
  ratio: number
  headline: string
}

export function VolumeChartPanel({
  density,
  variant,
  intent,
  timeRange,
}: PanelProps) {
  const [containerRef, containerWidth] = useContainerWidth()
  const narrow = isNarrowPanel(containerWidth)

  const requestedService = isServiceName(intent.entities.service)
    ? intent.entities.service
    : undefined
  const fromMs = Date.parse(timeRange.from)
  const toMs = Date.parse(timeRange.to)

  const { data, loading, error } = useAsync<VolumeSeriesData>(async () => {
    let seriesByService: Partial<Record<ServiceName, MetricPoint[]>>
    if (requestedService) {
      const pts = await dataService.getMetric(requestedService, 'volume')
      seriesByService = { [requestedService]: pts }
    } else {
      const entries = await Promise.all(
        SERVICES.map(
          async (service) =>
            [service, await dataService.getMetric(service, 'volume')] as const,
        ),
      )
      seriesByService = Object.fromEntries(entries) as Record<ServiceName, MetricPoint[]>
    }

    const service = resolveService(requestedService, seriesByService, toMs)
    const volPoints = seriesByService[service] ?? []
    const [errPoints, latPoints] = await Promise.all([
      dataService.getMetric(service, 'errorRate'),
      dataService.getMetric(service, 'latencyP95'),
    ])

    const { usual } = serviceUsual(
      { errorRate: errPoints, latencyP95: latPoints, volume: volPoints },
      toMs,
    )
    const points = pointsInRange(volPoints, fromMs, toMs)
    const latestSample = latestAtOrBefore(volPoints, toMs)
    const latest = latestSample?.value ?? 0
    const usualVolume = usual.volume
    const ratio = usualVolume > 0 && latestSample ? latest / usualVolume : 1

    const headline =
      points.length === 0 || !latestSample
        ? `No ${service} traffic volume samples between ${formatIstTime(fromMs)} and ${formatIstTime(toMs)}`
        : `${service} traffic is ${ratio.toFixed(1)}× its usual level (${formatVolume(latest)} vs ${formatVolume(usualVolume)} req/min)`

    return {
      service,
      points,
      usual: usualVolume,
      latest,
      ratio,
      headline,
    }
  }, [requestedService ?? '', fromMs, toMs])

  const textSize =
    variant === 'comfortable'
      ? 'text-[0.9375rem]'
      : variant === 'compact'
        ? 'text-[0.8125rem]'
        : 'text-[0.9375rem]'
  const rowHeight = variant === 'touch' ? 'min-h-11' : ''

  let content: React.ReactNode
  if (loading) {
    content = <p className={`${textSize} text-muted`}>Loading…</p>
  } else if (error || !data) {
    content = (
      <p className={`${textSize} text-sev-1`}>
        Could not load traffic volume data{error ? `: ${error.message}` : '.'}
      </p>
    )
  } else if (data.points.length === 0) {
    content = <p className={`${textSize} text-muted tabular-nums`}>{data.headline}</p>
  } else if (narrow) {
    const peak = data.points.reduce((best, p) => (p.value > best.value ? p : best), data.points[0])
    const low = data.points.reduce((best, p) => (p.value < best.value ? p : best), data.points[0])
    const latestPoint = data.points[data.points.length - 1]
    content = (
      <div className="flex flex-col gap-3">
        <p className={`max-w-[78ch] font-bold text-ink tabular-nums ${textSize}`}>
          {data.headline}
        </p>

        <ul aria-label={`${data.service} traffic volume summary`} className="flex flex-col divide-y divide-rule">
          <li className={`flex items-center justify-between gap-2 py-1.5 ${rowHeight}`}>
            <span className={`${textSize} text-muted`}>
              Current ({formatIstTime(latestPoint.timeMs)})
            </span>
            <span className={`${textSize} font-bold tabular-nums text-ink`}>
              {formatVolume(data.latest)} req/min
            </span>
          </li>
          <li className={`flex items-center justify-between gap-2 py-1.5 ${rowHeight}`}>
            <span className={`${textSize} text-muted`}>Usual</span>
            <span className={`${textSize} tabular-nums text-ink`}>
              {formatVolume(data.usual)} req/min
            </span>
          </li>
          {density !== 'focus' && (
            <li className={`flex items-center justify-between gap-2 py-1.5 ${rowHeight}`}>
              <span className={`${textSize} text-muted`}>
                Peak ({formatIstTime(peak.timeMs)})
              </span>
              <span className={`${textSize} tabular-nums text-ink`}>
                {formatVolume(peak.value)} req/min
              </span>
            </li>
          )}
          {density === 'compact' && (
            <li className={`flex items-center justify-between gap-2 py-1.5 ${rowHeight}`}>
              <span className={`${textSize} text-muted`}>
                Low ({formatIstTime(low.timeMs)})
              </span>
              <span className={`${textSize} tabular-nums text-ink`}>
                {formatVolume(low.value)} req/min
              </span>
            </li>
          )}
        </ul>
      </div>
    )
  } else {
    const chartHeight = variant === 'touch' ? 230 : variant === 'comfortable' ? 210 : 185
    const tickFontSize = variant === 'compact' ? 12 : 13
    const showGrid = density !== 'focus'
    const showTooltip = density !== 'focus'

    content = (
      <div className="flex flex-col gap-3">
        <p className={`max-w-[78ch] font-bold text-ink tabular-nums ${textSize}`}>
          {data.headline}
        </p>

        <div aria-label={`${data.service} traffic volume chart`} className="w-full">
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
                width={56}
                tickFormatter={(v) => formatVolume(Number(v))}
                tickCount={density === 'focus' ? 3 : 5}
                axisLine={density !== 'focus'}
                tickLine={density !== 'focus'}
                tick={{ fill: '#56656F', fontSize: tickFontSize }}
              />
              {showTooltip && (
                <Tooltip
                  formatter={(value) => [
                    `${formatVolume(Number(value))} req/min`,
                    `${data.service} traffic`,
                  ]}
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
          Dashed line: usual level ({formatVolume(data.usual)} req/min)
        </p>
      </div>
    )
  }

  return (
    <div ref={containerRef} className="w-full">
      {content}
    </div>
  )
}
