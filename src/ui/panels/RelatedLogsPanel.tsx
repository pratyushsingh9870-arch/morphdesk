import { AlertTriangle, Info, XCircle } from 'lucide-react'
import type { LogEvent } from '../../types'
import { toIstIso } from '../../app/clock'
import { dataService } from '../../data/dataService'
import { SERVICES } from '../../data/seed'
import { capitalizeService, groupRelatedLogs, type RelatedLogsData } from './events'
import { isServiceName } from './metrics'
import type { PanelProps } from './types'
import { useAsync } from './useAsync'
import { isNarrowPanel, useContainerWidth } from './useContainerWidth'

const LIMIT_BY_DENSITY: Record<PanelProps['density'], number> = {
  focus: 4,
  comfortable: 10,
  compact: Number.POSITIVE_INFINITY,
}

const LEVEL_LABEL: Record<LogEvent['level'], string> = {
  error: 'Error',
  warn: 'Warn',
  info: 'Info',
}

function LevelBadge({ level }: { level: LogEvent['level'] }) {
  if (level === 'error') {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-[4px] bg-sev-1 px-1.5 py-0.5 text-[0.75rem] font-bold text-surface">
        <XCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        {LEVEL_LABEL[level]}
      </span>
    )
  }
  if (level === 'warn') {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-[4px] bg-mineral px-1.5 py-0.5 text-[0.75rem] font-bold text-sev-2">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        {LEVEL_LABEL[level]}
      </span>
    )
  }
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-[4px] bg-mineral px-1.5 py-0.5 text-[0.75rem] text-muted">
      <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      {LEVEL_LABEL[level]}
    </span>
  )
}

export function RelatedLogsPanel({
  density,
  variant,
  intent,
  replayNow,
  timeRange,
}: PanelProps) {
  const [containerRef, containerWidth] = useContainerWidth()
  const narrow = isNarrowPanel(containerWidth)

  const fromMs = Date.parse(timeRange.from)
  const toMs = Date.parse(timeRange.to)
  const effectiveToMs = Math.min(toMs, replayNow)
  const effectiveToIso = toIstIso(effectiveToMs)

  const serviceFilter = intent.entities.service ?? ''
  const errorCodeFilter = intent.entities.errorCode ?? ''
  const txnTypeFilter = intent.entities.txnType ?? ''

  const { data, loading, error } = useAsync<RelatedLogsData>(async () => {
    const rawLogs = isServiceName(serviceFilter)
      ? await dataService.getLogs(serviceFilter, timeRange.from, effectiveToIso)
      : (
          await Promise.all(
            SERVICES.map((svc) => dataService.getLogs(svc, timeRange.from, effectiveToIso)),
          )
        ).flat()

    return groupRelatedLogs({
      logs: rawLogs,
      fromMs,
      toMs,
      replayNow,
      service: serviceFilter || undefined,
      errorCode: errorCodeFilter || undefined,
      txnType: txnTypeFilter || undefined,
    })
  }, [fromMs, toMs, replayNow, effectiveToIso, timeRange.from, serviceFilter, errorCodeFilter, txnTypeFilter])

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
        Could not load related logs{error ? `: ${error.message}` : '.'}
      </p>
    )
  } else if (data.groups.length === 0) {
    content = <p className={`${textSize} text-muted tabular-nums`}>{data.headline}</p>
  } else {
    const limit = LIMIT_BY_DENSITY[density]
    const visible = data.groups.slice(0, limit)
    const hiddenCount = Math.max(0, data.groups.length - visible.length)

    content = (
      <div className="flex flex-col gap-3">
        <p className={`max-w-[78ch] font-bold text-ink tabular-nums ${textSize}`}>
          {data.headline}
        </p>

        <ul aria-label="Grouped related logs" className="flex flex-col divide-y divide-rule">
          {visible.map((group) => (
            <li
              key={group.key}
              className={`flex ${
                narrow
                  ? 'flex-col items-start gap-1 py-2'
                  : 'items-center justify-between gap-3 py-1.5'
              } ${rowHeight}`}
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <LevelBadge level={group.level} />
                <span className={`font-bold text-ink ${textSize}`}>
                  {capitalizeService(group.service)}
                </span>
                <span className={`text-ink ${textSize}`}>{group.message}</span>
              </div>

              <span className="shrink-0 text-[0.8125rem] tabular-nums text-muted">
                {group.count} {group.count === 1 ? 'time' : 'times'}, last at {group.lastTimeLabel}
              </span>
            </li>
          ))}
        </ul>

        {hiddenCount > 0 && (
          <p className="text-[0.8125rem] tabular-nums text-muted">
            {hiddenCount} more {hiddenCount === 1 ? 'group' : 'groups'}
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
