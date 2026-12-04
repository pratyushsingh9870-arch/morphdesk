import {
  AlertTriangle,
  Bell,
  CheckCircle,
  Clock,
  GitCommitHorizontal,
  RotateCcw,
} from 'lucide-react'
import type { MetricPoint, ServiceName } from '../../types'
import { dataService } from '../../data/dataService'
import { SERVICES } from '../../data/seed'
import {
  buildIncidentTimeline,
  type IncidentTimelineData,
  type IncidentTimelineEvent,
} from './events'
import type { PanelProps } from './types'
import { useAsync } from './useAsync'
import { isNarrowPanel, useContainerWidth } from './useContainerWidth'

const LIMIT_BY_DENSITY: Record<PanelProps['density'], number> = {
  focus: 4,
  comfortable: 12,
  compact: Number.POSITIVE_INFINITY,
}

function EventIcon({ event }: { event: IncidentTimelineEvent }) {
  switch (event.kind) {
    case 'deploy':
      return <GitCommitHorizontal className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
    case 'rollback':
      return <RotateCcw className="h-4 w-4 shrink-0 text-sev-3" aria-hidden="true" />
    case 'incident':
      return <AlertTriangle className="h-4 w-4 shrink-0 text-sev-2" aria-hidden="true" />
    case 'alert':
      return (
        <Bell
          className={`h-4 w-4 shrink-0 ${event.severity === 1 ? 'text-sev-1' : 'text-sev-2'}`}
          aria-hidden="true"
        />
      )
    case 'confirming':
      return <Clock className="h-4 w-4 shrink-0 text-sev-3" aria-hidden="true" />
    case 'recovery':
      return <CheckCircle className="h-4 w-4 shrink-0 text-morph" aria-hidden="true" />
  }
}

export function IncidentTimelinePanel({
  density,
  variant,
  replayNow,
  timeRange,
}: PanelProps) {
  const [containerRef, containerWidth] = useContainerWidth()
  const narrow = isNarrowPanel(containerWidth)

  const fromMs = Date.parse(timeRange.from)
  const toMs = Date.parse(timeRange.to)

  const { data, loading, error } = useAsync<IncidentTimelineData>(async () => {
    const [deploys, alerts, metricEntries] = await Promise.all([
      dataService.getDeploys(),
      dataService.getAlerts(),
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
      { errorRate: MetricPoint[]; latencyP95: MetricPoint[]; volume: MetricPoint[] }
    >

    return buildIncidentTimeline({
      deploys,
      alerts,
      metricsByService,
      fromMs,
      toMs,
      replayNow,
    })
  }, [fromMs, toMs, replayNow])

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
        Could not load incident timeline{error ? `: ${error.message}` : '.'}
      </p>
    )
  } else if (data.events.length === 0) {
    content = <p className={`${textSize} text-muted tabular-nums`}>{data.headline}</p>
  } else {
    const limit = LIMIT_BY_DENSITY[density]
    const hiddenCount =
      Number.isFinite(limit) && data.events.length > limit
        ? data.events.length - limit
        : 0
    // Keep the most recent events in chronological order when truncating for focus/comfortable.
    const visible = hiddenCount > 0 ? data.events.slice(-limit) : data.events

    content = (
      <div className="flex flex-col gap-3">
        <p className={`max-w-[78ch] font-bold text-ink tabular-nums ${textSize}`}>
          {data.headline}
        </p>

        {hiddenCount > 0 && (
          <p className="text-[0.8125rem] tabular-nums text-muted">
            {hiddenCount} more earlier {hiddenCount === 1 ? 'event' : 'events'}
          </p>
        )}

        <ol aria-label="Incident timeline" className="flex flex-col divide-y divide-rule">
          {visible.map((event) => (
            <li
              key={event.id}
              className={`flex ${
                narrow ? 'flex-col items-start gap-1 py-2' : 'items-center gap-3 py-1.5'
              } ${rowHeight}`}
            >
              <div className="flex items-center gap-2">
                <span className={`w-12 shrink-0 font-bold tabular-nums text-ink ${textSize}`}>
                  {event.timeLabel}
                </span>
                <EventIcon event={event} />
                {event.severity !== undefined && (
                  <span
                    className={`rounded-[4px] px-1.5 py-0.5 text-[0.75rem] font-bold tabular-nums ${
                      event.severity === 1 ? 'bg-sev-1 text-surface' : 'bg-sev-2 text-surface'
                    }`}
                  >
                    P{event.severity}
                  </span>
                )}
              </div>

              <span className={`min-w-0 flex-1 text-ink ${textSize}`}>{event.text}</span>
            </li>
          ))}
        </ol>
      </div>
    )
  }

  return (
    <div ref={containerRef} className="w-full">
      {content}
    </div>
  )
}
