import {
  AlertTriangle,
  CheckCircle,
  GitCommitHorizontal,
  Info,
} from 'lucide-react'
import type { MetricPoint, ServiceName } from '../../types'
import { formatIst, toIstIso } from '../../app/clock'
import { dataService } from '../../data/dataService'
import { SERVICES, WINDOW_START } from '../../data/seed'
import { buildCorrelationHints, type CorrelationHint } from './correlations'
import type { ServiceMetricSeries } from './metrics'
import type { PanelProps } from './types'
import { useAsync } from './useAsync'
import { isNarrowPanel, useContainerWidth } from './useContainerWidth'

const LIMIT_BY_DENSITY: Record<PanelProps['density'], number> = {
  focus: 3,
  comfortable: 6,
  compact: Number.POSITIVE_INFINITY,
}

function HintIcon({ kind }: { kind: CorrelationHint['kind'] }) {
  switch (kind) {
    case 'deployBeforeIncident':
      return <GitCommitHorizontal className="h-4 w-4 shrink-0 text-sev-3" aria-hidden="true" />
    case 'concentratedFailures':
      return <AlertTriangle className="h-4 w-4 shrink-0 text-sev-1" aria-hidden="true" />
    case 'rollbackThenRecovery':
      return <CheckCircle className="h-4 w-4 shrink-0 text-morph" aria-hidden="true" />
    case 'noRecentDeploy':
      return <Info className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
  }
}

export function CorrelationHintsPanel({
  density,
  variant,
  intent,
  replayNow,
}: PanelProps) {
  const [containerRef, containerWidth] = useContainerWidth()
  const narrow = isNarrowPanel(containerWidth)
  const intentService = intent.entities.service ?? ''

  const { data, loading, error } = useAsync<CorrelationHint[]>(async () => {
    const [deploys, transactions, metricEntries] = await Promise.all([
      dataService.getDeploys(),
      dataService.getTransactions(WINDOW_START, toIstIso(replayNow)),
      Promise.all(
        SERVICES.map(async (service) => {
          const [errorRate, latencyP95, volume] = await Promise.all([
            dataService.getMetric(service, 'errorRate'),
            dataService.getMetric(service, 'latencyP95'),
            dataService.getMetric(service, 'volume'),
          ])
          return [service, { errorRate, latencyP95, volume }] as const
        }),
      ),
    ])

    const metricsByService = Object.fromEntries(metricEntries) as Record<
      ServiceName,
      ServiceMetricSeries & { errorRate: MetricPoint[]; latencyP95: MetricPoint[]; volume: MetricPoint[] }
    >

    return buildCorrelationHints({
      deploys,
      transactions,
      metricsByService,
      replayNow,
      intentService: intentService || undefined,
    })
  }, [replayNow, intentService])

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
        Could not load correlation hints{error ? `: ${error.message}` : '.'}
      </p>
    )
  } else if (data.length === 0) {
    content = (
      <p className={`${textSize} text-muted tabular-nums`}>
        No time-based correlations found up to {formatIst(replayNow)}. Patterns appear when deploys, failures, or recoveries align.
      </p>
    )
  } else {
    const limit = LIMIT_BY_DENSITY[density]
    const visible = data.slice(0, limit)
    const hiddenCount = Math.max(0, data.length - visible.length)

    content = (
      <div className="flex flex-col gap-3">
        <p className={`max-w-[78ch] font-bold text-ink tabular-nums ${textSize}`}>
          {data.length} time-based {data.length === 1 ? 'correlation' : 'correlations'} up to{' '}
          {formatIst(replayNow)}.
        </p>

        <ul aria-label="Possible correlations" className="flex flex-col divide-y divide-rule">
          {visible.map((hint, idx) => (
            <li
              key={`${hint.kind}-${hint.service}-${idx}`}
              className={`flex flex-col gap-1.5 py-2 ${rowHeight}`}
            >
              <div className="flex items-start gap-2">
                <span className="mt-0.5 shrink-0">
                  <HintIcon kind={hint.kind} />
                </span>
                <span className={`text-ink tabular-nums ${textSize}`}>{hint.text}</span>
              </div>

              <div
                className={`flex ${
                  narrow ? 'flex-col gap-1 pl-6' : 'flex-wrap items-center gap-2 pl-6'
                }`}
              >
                {hint.evidence.map((ev) => (
                  <span
                    key={`${ev.label}-${ev.timeMs}`}
                    className="rounded-[4px] border border-rule bg-mineral px-2 py-0.5 text-[0.75rem] tabular-nums text-muted"
                  >
                    {ev.label} at {formatIst(ev.timeMs)}
                  </span>
                ))}
              </div>
            </li>
          ))}
        </ul>

        {hiddenCount > 0 && (
          <p className="text-[0.8125rem] tabular-nums text-muted">
            {hiddenCount} more {hiddenCount === 1 ? 'correlation' : 'correlations'}
          </p>
        )}

        <p className="text-[0.8125rem] text-muted">
          These are time-based correlations, not proof of cause.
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
