import { GitCommitHorizontal } from 'lucide-react'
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
import { formatIstTime, formatPercent } from './format'
import {
  isServiceName,
  pointsInRange,
  recoveryVerdict,
  resolveService,
  serviceUsual,
  type MetricSample,
} from './metrics'
import type { PanelProps } from './types'
import { useAsync } from './useAsync'
import { isNarrowPanel, useContainerWidth } from './useContainerWidth'

interface DeployMarker {
  id: string
  version: string
  timeMs: number
  timeLabel: string
}

interface ErrorRateData {
  service: ServiceName
  points: MetricSample[]
  deploys: DeployMarker[]
  usual: number
  latest: number
  ratio: number
  recovered: boolean
  headline: string
}

function buildErrorRateHeadline(
  service: ServiceName,
  points: readonly MetricSample[],
  fromMs: number,
  toMs: number,
  verdict: ReturnType<typeof recoveryVerdict>,
): string {
  if (points.length === 0) {
    return `No ${service} error rate samples between ${formatIstTime(fromMs)} and ${formatIstTime(toMs)}`
  }
  if (verdict.recovered) {
    return `${service} error rate is back to its usual level (${formatPercent(verdict.latest, 1)})`
  }
  return `${service} error rate is ${verdict.ratio.toFixed(1)}× its usual level (${formatPercent(verdict.latest, 1)} vs ${formatPercent(verdict.baseline, 1)})`
}

export function ErrorRateChartPanel({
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

  const { data, loading, error } = useAsync<ErrorRateData>(async () => {
    let seriesByService: Partial<Record<ServiceName, MetricPoint[]>>
    if (requestedService) {
      const pts = await dataService.getMetric(requestedService, 'errorRate')
      seriesByService = { [requestedService]: pts }
    } else {
      const entries = await Promise.all(
        SERVICES.map(
          async (service) =>
            [service, await dataService.getMetric(service, 'errorRate')] as const,
        ),
      )
      seriesByService = Object.fromEntries(entries) as Record<ServiceName, MetricPoint[]>
    }

    const service = resolveService(requestedService, seriesByService, toMs)
    const errPoints = seriesByService[service] ?? []
    const [latPoints, volPoints, allDeploys] = await Promise.all([
      dataService.getMetric(service, 'latencyP95'),
      dataService.getMetric(service, 'volume'),
      dataService.getDeploys(service),
    ])

    const { anchorStartMs, usual } = serviceUsual(
      { errorRate: errPoints, latencyP95: latPoints, volume: volPoints },
      toMs,
    )
    const points = pointsInRange(errPoints, fromMs, toMs)
    const verdict = recoveryVerdict(errPoints, toMs, { anchorStartMs })

    const deploys: DeployMarker[] = allDeploys
      .map((d) => ({
        id: d.id,
        version: d.version,
        timeMs: Date.parse(d.at),
        timeLabel: formatIstTime(d.at),
      }))
      .filter((d) => Number.isFinite(d.timeMs) && d.timeMs >= fromMs && d.timeMs <= toMs)
      .sort((a, b) => a.timeMs - b.timeMs)

    return {
      service,
      points,
      deploys,
      usual: usual.errorRate,
      latest: verdict.latest,
      ratio: verdict.ratio,
      recovered: verdict.recovered,
      headline: buildErrorRateHeadline(service, points, fromMs, toMs, verdict),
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
        Could not load error rate data{error ? `: ${error.message}` : '.'}
      </p>
    )
  } else if (data.points.length === 0) {
    content = <p className={`${textSize} text-muted tabular-nums`}>{data.headline}</p>
  } else if (narrow) {
    const peak = data.points.reduce((best, p) => (p.value > best.value ? p : best), data.points[0])
    const latestPoint = data.points[data.points.length - 1]
    content = (
      <div className="flex flex-col gap-3">
        <p className={`max-w-[78ch] font-bold text-ink tabular-nums ${textSize}`}>
          {data.headline}
        </p>

        <ul aria-label={`${data.service} error rate summary`} className="flex flex-col divide-y divide-rule">
          <li className={`flex items-center justify-between gap-2 py-1.5 ${rowHeight}`}>
            <span className={`${textSize} text-muted`}>
              Current ({formatIstTime(latestPoint.timeMs)})
            </span>
            <span className={`${textSize} font-bold tabular-nums text-ink`}>
              {formatPercent(data.latest, 1)}
            </span>
          </li>
          <li className={`flex items-center justify-between gap-2 py-1.5 ${rowHeight}`}>
            <span className={`${textSize} text-muted`}>Usual</span>
            <span className={`${textSize} tabular-nums text-ink`}>
              {formatPercent(data.usual, 1)}
            </span>
          </li>
          {density !== 'focus' && (
            <li className={`flex items-center justify-between gap-2 py-1.5 ${rowHeight}`}>
              <span className={`${textSize} text-muted`}>
                Peak ({formatIstTime(peak.timeMs)})
              </span>
              <span className={`${textSize} tabular-nums text-ink`}>
                {formatPercent(peak.value, 1)}
              </span>
            </li>
          )}
          {density !== 'focus' &&
            data.deploys.map((deploy) => (
              <li
                key={deploy.id}
                className={`flex items-center justify-between gap-2 py-1.5 ${rowHeight}`}
              >
                <span className={`inline-flex items-center gap-1.5 text-muted ${textSize}`}>
                  <GitCommitHorizontal className="h-4 w-4 shrink-0 text-morph" aria-hidden="true" />
                  Deploy {deploy.version}
                </span>
                <span className={`${textSize} tabular-nums text-ink`}>{deploy.timeLabel}</span>
              </li>
            ))}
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

        <div aria-label={`${data.service} error rate chart`} className="w-full">
          <ResponsiveContainer width="100%" height={chartHeight}>
            <LineChart data={data.points} margin={{ top: 18, right: 16, left: 0, bottom: 4 }}>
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
                width={54}
                tickFormatter={(v) => formatPercent(Number(v), 1)}
                tickCount={density === 'focus' ? 3 : 5}
                axisLine={density !== 'focus'}
                tickLine={density !== 'focus'}
                tick={{ fill: '#56656F', fontSize: tickFontSize }}
              />
              {showTooltip && (
                <Tooltip
                  formatter={(value) => [formatPercent(Number(value), 2), `${data.service} error rate`]}
                  labelFormatter={(ms) => formatIstTime(Number(ms))}
                />
              )}
              <ReferenceLine
                y={data.usual}
                stroke="#56656F"
                strokeDasharray="4 4"
              />
              {data.deploys.map((deploy) => (
                <ReferenceLine
                  key={deploy.id}
                  x={deploy.timeMs}
                  stroke="#A16207"
                  strokeDasharray="3 3"
                  label={{
                    value: deploy.version,
                    position: 'top',
                    fill: '#A16207',
                    fontSize: 11,
                  }}
                />
              ))}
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
                stroke="#B42318"
                strokeWidth={2}
                dot={false}
                activeDot={{ r: variant === 'touch' ? 6 : 4, fill: '#0B6E78' }}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>

        <p className="text-[0.8125rem] tabular-nums text-muted">
          Dashed line: usual level ({formatPercent(data.usual, 1)})
        </p>

        {density !== 'focus' && data.deploys.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {data.deploys.map((deploy) => (
              <span
                key={deploy.id}
                className={`inline-flex items-center gap-1.5 rounded-[4px] border border-rule bg-mineral px-2 py-0.5 text-[0.8125rem] tabular-nums text-ink ${
                  variant === 'touch' ? 'min-h-11 px-3' : ''
                }`}
              >
                <GitCommitHorizontal className="h-3.5 w-3.5 text-sev-3" aria-hidden="true" />
                Deploy {deploy.version} at {deploy.timeLabel}
              </span>
            ))}
          </div>
        )}
      </div>
    )
  }

  return (
    <div ref={containerRef} className="w-full">
      {content}
    </div>
  )
}
