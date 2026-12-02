import { useRef, type KeyboardEvent } from 'react'
import type { Goal, LayoutSpec, Stage, Variant } from '../types'
import { STAGE_PATHS, nextStage, previousStage, stageLabel } from '../engine/navigation'

interface StageNavProps {
  nav: LayoutSpec['nav']
  goal: Goal
  stage: Stage
  variant: Variant
  onSelectStage: (stage: Stage) => void
  onNext: () => void
  onBack: () => void
}

export function StageNav({
  nav,
  goal,
  stage,
  variant,
  onSelectStage,
  onNext,
  onBack,
}: StageNavProps) {
  const path = STAGE_PATHS[goal]
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([])
  const touchHeight = variant === 'touch' ? 'min-h-11' : 'min-h-9'

  if (nav === 'flow') {
    const prev = previousStage(goal, stage)
    const next = nextStage(goal, stage)
    const currentIndex = Math.max(0, path.indexOf(stage))

    return (
      <nav
        aria-label="Workflow steps"
        className="sticky bottom-0 z-20 -mx-4 flex items-center justify-between gap-3 border-t border-rule bg-surface px-4 py-3"
      >
        <button
          type="button"
          onClick={onBack}
          disabled={!prev}
          className="min-h-11 rounded-[6px] border border-rule bg-surface px-3.5 py-2 text-[0.9375rem] text-ink disabled:opacity-45"
        >
          Back
        </button>

        <div className="min-w-0 text-center">
          <div className="text-[0.8125rem] tabular-nums text-muted">
            Step {currentIndex + 1} of {path.length}
          </div>
          <div className="truncate text-[0.9375rem] font-bold text-ink">
            {stageLabel(goal, stage)}
          </div>
        </div>

        {next ? (
          <button
            type="button"
            onClick={onNext}
            className="min-h-11 rounded-[6px] border border-morph bg-morph px-3.5 py-2 text-[0.9375rem] font-bold text-surface"
          >
            Next: {stageLabel(goal, next)}
          </button>
        ) : (
          <span className="min-h-11 flex items-center px-2 text-[0.8125rem] text-muted">
            Final step
          </span>
        )}
      </nav>
    )
  }

  if (nav === 'tabs') {
    const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      event.preventDefault()
      const idx = Math.max(0, path.indexOf(stage))
      const delta = event.key === 'ArrowRight' ? 1 : -1
      const nextIdx = (idx + delta + path.length) % path.length
      const next = path[nextIdx]
      onSelectStage(next)
      tabRefs.current[nextIdx]?.focus()
    }

    return (
      <nav aria-label="Workflow steps">
        <div
          role="tablist"
          aria-label="Workflow steps"
          onKeyDown={handleKeyDown}
          className="flex flex-wrap gap-2 border-b border-rule pb-2"
        >
          {path.map((s, idx) => {
            const active = s === stage
            return (
              <button
                key={s}
                ref={(el) => {
                  tabRefs.current[idx] = el
                }}
                type="button"
                role="tab"
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                onClick={() => onSelectStage(s)}
                className={`rounded-[6px] border px-3.5 py-1.5 text-[0.9375rem] tabular-nums ${touchHeight} ${
                  active
                    ? 'border-morph bg-surface font-bold text-morph'
                    : 'border-rule bg-surface text-ink hover:border-morph'
                }`}
              >
                {idx + 1}. {stageLabel(goal, s)}
              </button>
            )
          })}
        </div>
      </nav>
    )
  }

  // Default: 'stepper'
  return (
    <nav aria-label="Workflow steps" className="flex flex-wrap items-center gap-2">
      {path.map((s, idx) => {
        const active = s === stage
        return (
          <button
            key={s}
            type="button"
            aria-current={active ? 'step' : undefined}
            onClick={() => onSelectStage(s)}
            className={`flex items-center gap-2 rounded-[6px] border px-3.5 py-1.5 text-[0.9375rem] ${touchHeight} ${
              active
                ? 'border-morph bg-surface font-bold text-morph'
                : 'border-rule bg-surface text-ink hover:border-morph'
            }`}
          >
            <span
              className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-[0.8125rem] font-bold tabular-nums ${
                active ? 'bg-morph text-surface' : 'bg-mineral text-ink'
              }`}
            >
              {idx + 1}
            </span>
            <span>{stageLabel(goal, s)}</span>
          </button>
        )
      })}
    </nav>
  )
}
