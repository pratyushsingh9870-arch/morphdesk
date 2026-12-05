import { EyeOff, Pin } from 'lucide-react'
import type { LayoutSpec, PlacedItem, StructuredIntent, Urgency } from '../types'
import { useAppStore } from '../app/store'
import { MANIFEST_BY_ID } from '../registry/manifests'
import { PANEL_COMPONENTS } from './panels/registry'
import { PlaceholderPanel } from './PlaceholderPanel'

interface PanelFrameProps {
  item: PlacedItem
  density: LayoutSpec['density']
  intent: StructuredIntent
  replayNow: number
  urgency: Urgency
  isPinned: boolean
  onTogglePin: (id: string) => void
  onToggleHide: (id: string) => void
}

const ANCHOR_SEVERITY_BORDER: Record<Urgency, string> = {
  1: 'border-l-sev-1',
  2: 'border-l-sev-2',
  3: 'border-l-sev-3',
  4: 'border-l-sev-4',
}

export function PanelFrame({
  item,
  density,
  intent,
  replayNow,
  urgency,
  isPinned,
  onTogglePin,
  onToggleHide,
}: PanelFrameProps) {
  const view = useAppStore((s) => s.view)
  const manifest = MANIFEST_BY_ID.get(item.id)
  const title = manifest?.title ?? item.id
  const isAnchor = item.reasons.some((r) => r.term === 'anchor')
  const isMinVis = item.reasons.some((r) => r.term === 'minimumVisibility')
  const isTouch = item.variant === 'touch'

  const buttonSize = isAnchor
    ? isTouch
      ? 'min-h-11 min-w-11'
      : 'min-h-11 min-w-11 @min-[480px]:h-7 @min-[480px]:w-7 @min-[480px]:min-h-0 @min-[480px]:min-w-0'
    : isTouch
      ? 'min-h-11 min-w-11'
      : 'min-h-11 min-w-11 @min-[480px]:min-h-8 @min-[480px]:min-w-8'

  const iconSize = isAnchor ? 'h-3.5 w-3.5' : 'h-4 w-4'

  const CustomPanel = PANEL_COMPONENTS[item.id]

  const body = CustomPanel ? (
    <CustomPanel
      componentId={item.id}
      density={density}
      variant={item.variant}
      intent={intent}
      replayNow={replayNow}
      timeRange={intent.timeRange}
    />
  ) : (
    <PlaceholderPanel score={item.score} isAnchor={isAnchor} />
  )

  const topRight = (
    <div className="flex w-full shrink-0 items-center justify-between gap-2 @min-[480px]:w-auto @min-[480px]:justify-end">
      {view !== 'static' && (
        <span className="text-[0.8125rem] tabular-nums text-muted">
          Score {item.score.toFixed(2)}
        </span>
      )}
      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-label={isPinned ? `Unpin ${title}` : `Pin ${title}`}
          aria-pressed={isPinned}
          onClick={() => onTogglePin(item.id)}
          className={`inline-flex items-center justify-center rounded-[6px] border ${buttonSize} ${
            isPinned
              ? 'border-morph bg-surface text-morph'
              : 'border-rule bg-surface text-muted hover:text-ink'
          }`}
        >
          <Pin className={iconSize} aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label={`Hide ${title}`}
          aria-pressed={false}
          onClick={() => onToggleHide(item.id)}
          className={`inline-flex items-center justify-center rounded-[6px] border border-rule bg-surface text-muted hover:text-ink ${buttonSize}`}
        >
          <EyeOff className={iconSize} aria-hidden="true" />
        </button>
      </div>
    </div>
  )

  // Anchor item renders as a full-width one-line band with a 4px severity border on desktop/tablet,
  // stacking title, summary body, and controls cleanly on phone.
  if (isAnchor) {
    return (
      <section
        aria-label={title}
        className={`@container rounded-none border border-rule border-l-4 bg-surface px-4 py-2 ${ANCHOR_SEVERITY_BORDER[urgency]}`}
      >
        <div className="flex flex-col gap-2 @min-[480px]:flex-row @min-[480px]:items-center @min-[480px]:justify-between @min-[480px]:gap-4">
          <div className="flex min-w-0 flex-1 flex-col gap-1 @min-[480px]:flex-row @min-[480px]:items-center @min-[480px]:gap-3">
            <div className="flex w-full items-center gap-2 @min-[480px]:w-auto">
              <h2 className="shrink-0 text-[0.9375rem] font-bold text-ink">{title}</h2>
              {isPinned && <span className="shrink-0 text-[0.8125rem] text-morph">Pinned by you</span>}
            </div>
            <div className="min-w-0 flex-1">{body}</div>
          </div>
          {topRight}
        </div>
      </section>
    )
  }

  const containerStyle =
    item.region === 'rail'
      ? 'h-full bg-transparent px-1 py-1'
      : item.region === 'primary'
        ? 'h-full rounded-[10px] border border-rule bg-surface p-4'
        : 'h-full rounded-[6px] border border-rule bg-surface p-4'

  const titleClass =
    item.region === 'primary'
      ? 'text-[1.375rem] font-bold leading-snug text-ink'
      : item.region === 'rail'
        ? 'text-[0.9375rem] font-bold leading-snug text-ink'
        : 'text-[1.0625rem] font-bold leading-snug text-ink'

  return (
    <section aria-label={title} className={`@container flex flex-col gap-3 ${containerStyle}`}>
      <header className="flex flex-col gap-2 @min-[480px]:flex-row @min-[480px]:items-start @min-[480px]:justify-between @min-[480px]:gap-3">
        <div className="w-full min-w-0 @min-[480px]:w-auto @min-[480px]:flex-1">
          <h2 className={titleClass}>{title}</h2>
          {(isPinned || isMinVis) && (
            <div className="mt-1 flex flex-wrap gap-2 text-[0.8125rem]">
              {isPinned && <span className="text-morph">Pinned by you</span>}
              {isMinVis && <span className="text-muted">Kept to show 3 panels</span>}
            </div>
          )}
        </div>
        {topRight}
      </header>
      <div className="min-w-0 flex-1">{body}</div>
    </section>
  )
}
