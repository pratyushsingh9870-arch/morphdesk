import { AlertTriangle, CheckCircle, Clock, Info } from 'lucide-react'
import type { ServiceName } from '../../types'
import { dataService } from '../../data/dataService'
import { formatIstTime, formatMs, formatPercent } from './format'
import {
  defaultService,
  formatVolume,
  isServiceName,
  latestAtOrBefore,
  recoveryVerdict,
  serviceUsual,
  shapeRecoveryHeadline,
  type RecoveryState,
  type RecoveryVerdict,
} from './metrics'
import type { PanelProps } from './types'
import { useAsync } from './useAsync'
import { isNarrowPanel, useContainerWidth } from './useContainerWidth'

interface DecidingMetricRow {
  key: 'errorRate' | 'latencyP95'
  label: string
  noun: string
  verdict: RecoveryVerdict
  latestText: string
  usualText: string
}

interface VolumeContextRow {
  latestText: string
  usualText: string
  ratio: number
}

interface RecoveryStatusData {
  service: ServiceName
  hasData: boolean
  hasIncident: boolean
  overallState: RecoveryState
  normalSinceMs: number | null
  stableMinutes: number
  headline: string
  statusBadge: string | null
  decidingRows: DecidingMetricRow[]
  volumeContext: VolumeContextRow | null
}

export function RecoveryStatusPanel({
  density,
  variant,
  intent,
  replayNow,
  timeRange,
}: PanelProps) {
  const [containerRef, containerWidth] = useContainerWidth()
  const narrow = isNarrowPanel(containerWidth)

  const requestedService = isServiceName(intent.entities.service)
    ? intent.entities.service
    : undefined
  const parsedTo = Date.parse(timeRange.to)
  const effectiveToMs = Number.isFinite(parsedTo) ? Math.min(parsedTo, replayNow) : replayNow

  const { data, loading, error } = useAsync<RecoveryStatusData>(async () => {
    const service = await defaultService(intent, effectiveToMs)
    const [errPoints, latPoints, volPoints] = await Promise.all([
      dataService.getMetric(service, 'errorRate'),
      dataService.getMetric(service, 'latencyP95'),
      dataService.getMetric(service, 'volume'),
    ])

    const hasData =
      latestAtOrBefore(errPoints, effectiveToMs) !== null ||
      latestAtOrBefore(latPoints, effectiveToMs) !== null ||
      latestAtOrBefore(volPoints, effectiveToMs) !== null

    if (!hasData) {
      return {
        service,
        hasData: false,
        hasIncident: false,
        overallState: 'not_recovered',
        normalSinceMs: null,
        stableMinutes: 0,
        headline: `No metrics for ${service} up to ${formatIstTime(effectiveToMs)}`,
        statusBadge: null,
        decidingRows: [],
        volumeContext: null,
      }
    }

    const { anchorStartMs, usual } = serviceUsual(
      { errorRate: errPoints, latencyP95: latPoints, volume: volPoints },
      effectiveToMs,
    )
    const errVerdict = recoveryVerdict(errPoints, effectiveToMs, { anchorStartMs })
    const latVerdict = recoveryVerdict(latPoints, effectiveToMs, { anchorStartMs })

    const decidingRows: DecidingMetricRow[] = [
      {
        key: 'errorRate',
        label: 'Error rate',
        noun: 'error rate',
        verdict: errVerdict,
        latestText: formatPercent(errVerdict.latest, 1),
        usualText: formatPercent(usual.errorRate, 1),
      },
      {
        key: 'latencyP95',
        label: 'p95 latency',
        noun: 'p95 latency',
        verdict: latVerdict,
        latestText: formatMs(latVerdict.latest),
        usualText: formatMs(usual.latencyP95),
      },
    ]

    const volLatestSample = latestAtOrBefore(volPoints, effectiveToMs)
    const volBaseline = usual.volume
    const volLatest = volLatestSample?.value ?? 0
    const volRatio = volBaseline > 0 ? volLatest / volBaseline : 1
    const volumeContext: VolumeContextRow | null = volLatestSample
      ? {
          latestText: `${formatVolume(volLatest)} req/min`,
          usualText: `${formatVolume(volBaseline)} req/min`,
          ratio: volRatio,
        }
      : null

    const summary = shapeRecoveryHeadline(service, anchorStartMs, decidingRows, effectiveToMs)
    return {
      service,
      hasData: true,
      ...summary,
      decidingRows,
      volumeContext,
    }
  }, [requestedService ?? '', effectiveToMs])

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
        Could not load recovery status{error ? `: ${error.message}` : '.'}
      </p>
    )
  } else if (!data.hasData) {
    content = <p className={`${textSize} text-muted tabular-nums`}>{data.headline}</p>
  } else {
    const visibleDecidingRows =
      density === 'focus'
        ? data.decidingRows.filter((r) => r.verdict.state !== 'recovered')
        : data.decidingRows
    const showVolumeContext = density !== 'focus' && data.volumeContext !== null

    content = (
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            {!data.hasIncident ? (
              <Info className="h-5 w-5 shrink-0 text-muted" aria-hidden="true" />
            ) : data.overallState === 'recovered' ? (
              <CheckCircle className="h-5 w-5 shrink-0 text-morph" aria-hidden="true" />
            ) : data.overallState === 'confirming' ? (
              <Clock className="h-5 w-5 shrink-0 text-sev-3" aria-hidden="true" />
            ) : (
              <AlertTriangle className="h-5 w-5 shrink-0 text-sev-2" aria-hidden="true" />
            )}
            <p className={`max-w-[78ch] font-bold text-ink tabular-nums ${textSize}`}>
              {data.headline}
            </p>
          </div>
          {data.statusBadge && (
            <p className="pl-7 text-[0.8125rem] tabular-nums text-muted">
              {data.statusBadge}
            </p>
          )}
        </div>

        {(visibleDecidingRows.length > 0 || showVolumeContext) && (
          <ul
            aria-label={`${data.service} recovery checks`}
            className="flex flex-col divide-y divide-rule"
          >
            {visibleDecidingRows.map((row) => {
              const rowState = row.verdict.state
              const statusWord =
                rowState === 'recovered'
                  ? 'Normal'
                  : rowState === 'confirming'
                    ? `Confirming (${Math.round(row.verdict.stableMinutes)}m)`
                    : 'Elevated'
              return (
                <li
                  key={row.key}
                  className={`flex ${
                    narrow
                      ? 'flex-col items-start gap-1 py-2'
                      : 'items-center justify-between gap-3 py-1.5'
                  } ${rowHeight}`}
                >
                  <div className="flex items-center gap-2">
                    {rowState === 'recovered' ? (
                      <CheckCircle className="h-4 w-4 shrink-0 text-morph" aria-hidden="true" />
                    ) : rowState === 'confirming' ? (
                      <Clock className="h-4 w-4 shrink-0 text-sev-3" aria-hidden="true" />
                    ) : (
                      <AlertTriangle
                        className={`h-4 w-4 shrink-0 ${
                          row.verdict.ratio >= 3 ? 'text-sev-1' : 'text-sev-2'
                        }`}
                        aria-hidden="true"
                      />
                    )}
                    <span className={`font-bold text-ink ${textSize}`}>{row.label}</span>
                    <span
                      className={`rounded-[4px] px-1.5 py-0.5 text-[0.75rem] ${
                        rowState === 'recovered'
                          ? 'bg-mineral text-morph'
                          : rowState === 'confirming'
                            ? 'bg-mineral text-sev-3'
                            : row.verdict.ratio >= 3
                              ? 'bg-sev-1 text-surface'
                              : 'bg-mineral text-sev-2'
                      }`}
                    >
                      {statusWord}
                    </span>
                  </div>

                  <div className={`flex items-center gap-2 tabular-nums text-muted ${textSize}`}>
                    <span>
                      {row.latestText} vs usual {row.usualText}
                    </span>
                    {density === 'compact' && (
                      <span className="font-bold text-ink">({row.verdict.ratio.toFixed(1)}×)</span>
                    )}
                  </div>
                </li>
              )
            })}

            {showVolumeContext && data.volumeContext && (
              <li
                key="volume"
                className={`flex ${
                  narrow
                    ? 'flex-col items-start gap-1 py-2'
                    : 'items-center justify-between gap-3 py-1.5'
                } ${rowHeight}`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Info className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
                  <span className={`font-bold text-ink ${textSize}`}>Traffic volume</span>
                  <span className="rounded-[4px] bg-mineral px-1.5 py-0.5 text-[0.75rem] text-muted">
                    for context, not part of the verdict
                  </span>
                </div>

                <div className={`flex items-center gap-2 tabular-nums text-muted ${textSize}`}>
                  <span>
                    {data.volumeContext.latestText} vs usual {data.volumeContext.usualText}
                  </span>
                  {density === 'compact' && (
                    <span className="font-bold text-ink">
                      ({data.volumeContext.ratio.toFixed(1)}×)
                    </span>
                  )}
                </div>
              </li>
            )}
          </ul>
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
