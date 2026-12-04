import { GitCommitHorizontal, RotateCcw } from 'lucide-react'
import { dataService } from '../../data/dataService'
import { shapeDeployTimeline, type DeployTimelineData } from './events'
import type { PanelProps } from './types'
import { useAsync } from './useAsync'
import { isNarrowPanel, useContainerWidth } from './useContainerWidth'

const LIMIT_BY_DENSITY: Record<PanelProps['density'], number> = {
  focus: 4,
  comfortable: 10,
  compact: Number.POSITIVE_INFINITY,
}

export function DeployTimelinePanel({
  density,
  variant,
  replayNow,
  timeRange,
}: PanelProps) {
  const [containerRef, containerWidth] = useContainerWidth()
  const narrow = isNarrowPanel(containerWidth)

  const fromMs = Date.parse(timeRange.from)
  const toMs = Date.parse(timeRange.to)

  const { data, loading, error } = useAsync<DeployTimelineData>(async () => {
    const deploys = await dataService.getDeploys()
    return shapeDeployTimeline(deploys, fromMs, toMs, replayNow)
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
        Could not load deploys{error ? `: ${error.message}` : '.'}
      </p>
    )
  } else if (data.items.length === 0) {
    content = <p className={`${textSize} text-muted tabular-nums`}>{data.headline}</p>
  } else {
    const limit = LIMIT_BY_DENSITY[density]
    const visible = data.items.slice(0, limit)
    const hiddenCount = Math.max(0, data.items.length - visible.length)

    content = (
      <div className="flex flex-col gap-3">
        <p className={`max-w-[78ch] font-bold text-ink tabular-nums ${textSize}`}>
          {data.headline}
        </p>

        <ul aria-label="Deploys and rollbacks" className="flex flex-col divide-y divide-rule">
          {visible.map((item) => {
            const isRollback = item.action === 'Rolled back to'
            return (
              <li
                key={item.id}
                className={`flex ${
                  narrow
                    ? 'flex-col items-start gap-1 py-2'
                    : 'items-center justify-between gap-3 py-1.5'
                } ${rowHeight}`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`w-12 shrink-0 tabular-nums font-bold text-ink ${textSize}`}
                  >
                    {item.timeLabel}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 rounded-[4px] px-1.5 py-0.5 text-[0.75rem] ${
                      isRollback
                        ? 'bg-mineral font-bold text-sev-3'
                        : 'bg-mineral text-ink'
                    }`}
                  >
                    {isRollback ? (
                      <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    ) : (
                      <GitCommitHorizontal className="h-3.5 w-3.5 shrink-0 text-morph" aria-hidden="true" />
                    )}
                    {item.action}
                  </span>
                  <span className={`font-bold text-ink ${textSize}`}>{item.service}</span>
                  <span className={`tabular-nums text-ink ${textSize}`}>{item.version}</span>
                </div>

                {density !== 'focus' && (
                  <span className="shrink-0 text-[0.8125rem] text-muted">
                    by {item.author}
                  </span>
                )}
              </li>
            )
          })}
        </ul>

        {hiddenCount > 0 && (
          <p className="text-[0.8125rem] tabular-nums text-muted">
            {hiddenCount} more {hiddenCount === 1 ? 'deploy' : 'deploys'}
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
