import { CheckCircle, Clock } from 'lucide-react'
import type { MetricPoint, ServiceName } from '../../types'
import { dataService } from '../../data/dataService'
import { SERVICES } from '../../data/seed'
import { formatIstTime, formatMs, formatPercent } from './format'
import {
  computeRecoveryComparison,
  isServiceName,
  resolveService,
  serviceUsual,
  type RecoveryComparison,
} from './metrics'
import type { PanelProps } from './types'
import { useAsync } from './useAsync'
import { isNarrowPanel, useContainerWidth } from './useContainerWidth'

interface ComparisonSection extends RecoveryComparison {
  key: 'errorRate' | 'latencyP95'
  label: string
  formatValue: (v: number) => string
}

interface RecoveryComparisonData {
  service: ServiceName
  headline: string
  errorComparison: ComparisonSection | null
  latencyComparison: ComparisonSection | null
}

function buildSection(
  key: 'errorRate' | 'latencyP95',
  label: string,
  points: readonly MetricPoint[],
  fromMs: number,
  toMs: number,
  anchorStartMs: number | null,
  formatValue: (v: number) => string,
): ComparisonSection | null {
  const comp = computeRecoveryComparison(points, fromMs, toMs, { anchorStartMs })
  if (!comp) return null
  return { ...comp, key, label, formatValue }
}

export function RecoveryComparisonPanel({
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

  const { data, loading, error } = useAsync<RecoveryComparisonData>(async () => {
    let errorSeriesByService: Partial<Record<ServiceName, MetricPoint[]>>
    if (requestedService) {
      const pts = await dataService.getMetric(requestedService, 'errorRate')
      errorSeriesByService = { [requestedService]: pts }
    } else {
      const entries = await Promise.all(
        SERVICES.map(
          async (service) =>
            [service, await dataService.getMetric(service, 'errorRate')] as const,
        ),
      )
      errorSeriesByService = Object.fromEntries(entries) as Record<ServiceName, MetricPoint[]>
    }

    const service = resolveService(requestedService, errorSeriesByService, toMs)
    const errPoints = errorSeriesByService[service] ?? []
    const [latPoints, volPoints] = await Promise.all([
      dataService.getMetric(service, 'latencyP95'),
      dataService.getMetric(service, 'volume'),
    ])
    const { anchorStartMs } = serviceUsual(
      { errorRate: errPoints, latencyP95: latPoints, volume: volPoints },
      toMs,
    )

    const errorComparison = buildSection(
      'errorRate',
      'Error rate',
      errPoints,
      fromMs,
      toMs,
      anchorStartMs,
      (v) => formatPercent(v, 1),
    )

    const latencyComparison =
      density === 'focus'
        ? null
        : buildSection(
            'latencyP95',
            'p95 latency',
            latPoints,
            fromMs,
            toMs,
            anchorStartMs,
            (v) => formatMs(v),
          )

    let headline: string
    if (!errorComparison) {
      headline = `No incident detected for ${service} between ${formatIstTime(fromMs)} and ${formatIstTime(toMs)}.`
    } else if (errorComparison.ongoing) {
      headline = `Error rate rose from ${formatPercent(errorComparison.before, 1)} to ${formatPercent(errorComparison.during, 1)} and is still elevated (${formatPercent(errorComparison.now, 1)} now, latest reading).`
    } else {
      headline = `Error rate rose from ${formatPercent(errorComparison.before, 1)} to ${formatPercent(errorComparison.during, 1)} during the incident and is ${formatPercent(errorComparison.now, 1)} now (latest reading).`
    }

    return {
      service,
      headline,
      errorComparison,
      latencyComparison,
    }
  }, [requestedService ?? '', fromMs, toMs, density])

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
        Could not load recovery comparison{error ? `: ${error.message}` : '.'}
      </p>
    )
  } else if (!data.errorComparison) {
    content = <p className={`${textSize} text-muted tabular-nums`}>{data.headline}</p>
  } else {
    const sections = [
      data.errorComparison,
      ...(density !== 'focus' && data.latencyComparison ? [data.latencyComparison] : []),
    ]

    content = (
      <div className="flex flex-col gap-3">
        <p className={`max-w-[78ch] font-bold text-ink tabular-nums ${textSize}`}>
          {data.headline}
        </p>

        <div className="flex flex-col gap-4">
          {sections.map((section) => {
            const maxVal = Math.max(
              section.before,
              section.during,
              section.after ?? 0,
              0.0001,
            )
            const phases: Array<{
              key: string
              label: string
              valueText: string
              ratioPct: number
              barClass: string
              waiting?: boolean
            }> = [
              {
                key: 'before',
                label: 'Before: median of the hour before',
                valueText: section.formatValue(section.before),
                ratioPct: Math.max(4, Math.round((section.before / maxVal) * 100)),
                barClass: 'bg-muted',
              },
              {
                key: 'during',
                label: 'During: peak',
                valueText: section.formatValue(section.during),
                ratioPct: Math.max(4, Math.round((section.during / maxVal) * 100)),
                barClass: 'bg-sev-1',
              },
              section.after === null
                ? {
                    key: 'after',
                    label: `After: median since ${formatIstTime(section.endMs)}`,
                    valueText: 'Too early to tell',
                    ratioPct: 0,
                    barClass: 'bg-muted',
                    waiting: true,
                  }
                : {
                    key: 'after',
                    label: `After: median since ${formatIstTime(section.endMs)}`,
                    valueText: section.formatValue(section.after),
                    ratioPct: Math.max(4, Math.round((section.after / maxVal) * 100)),
                    barClass: 'bg-morph',
                  },
            ]

            return (
              <div key={section.key} className="flex flex-col gap-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className={`font-bold text-ink ${textSize}`}>{section.label}</span>
                  {density === 'compact' && (
                    <span className="text-[0.8125rem] tabular-nums text-muted">
                      Incident window {formatIstTime(section.startMs)} to{' '}
                      {formatIstTime(section.endMs)}
                    </span>
                  )}
                </div>

                <ul
                  aria-label={`${section.label} before during after`}
                  className="flex flex-col gap-2"
                >
                  {phases.map((phase) => (
                    <li
                      key={phase.key}
                      className={`flex ${
                        narrow ? 'flex-col items-stretch gap-1' : 'items-center gap-3'
                      } ${rowHeight}`}
                    >
                      <div className="flex items-center justify-between gap-2 @min-[480px]:w-56 @min-[480px]:shrink-0">
                        <span className={`${textSize} text-muted`}>{phase.label}</span>
                        {narrow && (
                          <span
                            className={`inline-flex items-center gap-1 font-bold tabular-nums ${textSize} ${
                              phase.waiting ? 'text-muted' : 'text-ink'
                            }`}
                          >
                            {phase.waiting ? (
                              <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            ) : phase.key === 'after' ? (
                              <CheckCircle
                                className="h-3.5 w-3.5 shrink-0 text-morph"
                                aria-hidden="true"
                              />
                            ) : null}
                            {phase.valueText}
                          </span>
                        )}
                      </div>

                      <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-mineral">
                        {!phase.waiting && (
                          <div
                            className={`h-full rounded-full ${phase.barClass}`}
                            style={{ width: `${phase.ratioPct}%` }}
                          />
                        )}
                      </div>

                      {!narrow && (
                        <span
                          className={`inline-flex w-32 shrink-0 items-center justify-end gap-1 font-bold tabular-nums ${textSize} ${
                            phase.waiting ? 'text-muted' : 'text-ink'
                          }`}
                        >
                          {phase.waiting ? (
                            <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          ) : phase.key === 'after' ? (
                            <CheckCircle
                              className="h-3.5 w-3.5 shrink-0 text-morph"
                              aria-hidden="true"
                            />
                          ) : null}
                          {phase.valueText}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )
          })}
        </div>

        {density !== 'focus' && !data.latencyComparison && (
          <p className="text-[0.8125rem] text-muted">
            p95 latency did not exceed 2× baseline during this window.
          </p>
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
