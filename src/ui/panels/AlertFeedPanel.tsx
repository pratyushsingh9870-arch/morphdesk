import { AlertTriangle, Info, XCircle } from 'lucide-react'
import type { Urgency } from '../../types'
import { dataService } from '../../data/dataService'
import { capitalizeService, shapeAlertFeed, type AlertFeedData, type ShapedAlert } from './events'
import type { PanelProps } from './types'
import { useAsync } from './useAsync'
import { isNarrowPanel, useContainerWidth } from './useContainerWidth'

const LIMIT_BY_DENSITY: Record<PanelProps['density'], number> = {
  focus: 4,
  comfortable: 10,
  compact: Number.POSITIVE_INFINITY,
}

const SEVERITY_BADGE_CLASS: Record<Urgency, string> = {
  1: 'bg-sev-1 text-surface',
  2: 'bg-sev-2 text-surface',
  3: 'bg-sev-3 text-surface',
  4: 'bg-sev-4 text-surface',
}

function SeverityIcon({ severity }: { severity: Urgency }) {
  if (severity === 1) {
    return <XCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
  }
  if (severity === 2 || severity === 3) {
    return <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
  }
  return <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
}

function AlertRow({
  item,
  muted,
  narrow,
  textSize,
  rowHeight,
}: {
  item: ShapedAlert
  muted: boolean
  narrow: boolean
  textSize: string
  rowHeight: string
}) {
  return (
    <li
      className={`flex ${
        narrow ? 'flex-col items-start gap-1 py-2' : 'items-center justify-between gap-3 py-1.5'
      } ${rowHeight}`}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span
          className={`inline-flex shrink-0 items-center gap-1 rounded-[4px] px-1.5 py-0.5 text-[0.75rem] font-bold tabular-nums ${
            muted ? 'bg-mineral text-muted' : SEVERITY_BADGE_CLASS[item.severity]
          }`}
        >
          <SeverityIcon severity={item.severity} />
          P{item.severity}
        </span>
        <span className={`${textSize} ${muted ? 'text-muted' : 'font-bold text-ink'}`}>
          {item.title}
        </span>
      </div>

      <div
        className={`flex shrink-0 items-center gap-2 tabular-nums ${textSize} ${
          muted ? 'text-muted' : 'text-muted'
        }`}
      >
        <span>{capitalizeService(item.service)}</span>
        <span className={muted ? 'text-muted' : 'text-ink'}>{item.timeLabel}</span>
      </div>
    </li>
  )
}

export function AlertFeedPanel({ density, variant, replayNow }: PanelProps) {
  const [containerRef, containerWidth] = useContainerWidth()
  const narrow = isNarrowPanel(containerWidth)

  const { data, loading, error } = useAsync<AlertFeedData>(async () => {
    const alerts = await dataService.getAlerts()
    return shapeAlertFeed(alerts, replayNow)
  }, [replayNow])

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
        Could not load alerts{error ? `: ${error.message}` : '.'}
      </p>
    )
  } else if (data.all.length === 0) {
    content = <p className={`${textSize} text-muted tabular-nums`}>{data.headline}</p>
  } else {
    const limit = LIMIT_BY_DENSITY[density]
    const visible = data.all.slice(0, limit)
    const hiddenCount = Math.max(0, data.all.length - visible.length)
    const visibleActive = visible.filter((a) => a.active)
    const visibleEarlier = visible.filter((a) => !a.active)

    content = (
      <div className="flex flex-col gap-3">
        <p className={`max-w-[78ch] font-bold text-ink tabular-nums ${textSize}`}>
          {data.headline}
        </p>

        {visibleActive.length > 0 && (
          <ul aria-label="Active alerts" className="flex flex-col divide-y divide-rule">
            {visibleActive.map((item) => (
              <AlertRow
                key={item.id}
                item={item}
                muted={false}
                narrow={narrow}
                textSize={textSize}
                rowHeight={rowHeight}
              />
            ))}
          </ul>
        )}

        {visibleEarlier.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <h3 className="text-[0.8125rem] font-bold text-muted">Earlier</h3>
            <ul aria-label="Earlier alerts" className="flex flex-col divide-y divide-rule">
              {visibleEarlier.map((item) => (
                <AlertRow
                  key={item.id}
                  item={item}
                  muted
                  narrow={narrow}
                  textSize={textSize}
                  rowHeight={rowHeight}
                />
              ))}
            </ul>
          </div>
        )}

        {hiddenCount > 0 && (
          <p className="text-[0.8125rem] tabular-nums text-muted">
            {hiddenCount} more {hiddenCount === 1 ? 'alert' : 'alerts'}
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
