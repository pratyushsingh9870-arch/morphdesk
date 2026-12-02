import type { Goal, StructuredIntent, Variant } from '../types'
import { GOAL_LABELS } from './labels'

interface ClarificationChipsProps {
  pending: StructuredIntent | null
  variant: Variant
  onChoose: (goal: Goal) => void
  onCancel: () => void
}

export function ClarificationChips({
  pending,
  variant,
  onChoose,
  onCancel,
}: ClarificationChipsProps) {
  const minHeight = variant === 'touch' ? 'min-h-11' : 'min-h-9'

  const candidates: Goal[] = pending
    ? [pending.goal, ...pending.alternatives.map((alt) => alt.goal)]
    : []

  return (
    <div aria-live="polite">
      {pending && (
        <section
          aria-label="Clarify intent"
          className="flex flex-wrap items-center gap-2 rounded-[6px] border border-rule border-l-4 border-l-morph bg-surface px-4 py-3"
        >
          <span className="text-[0.9375rem] font-bold text-ink">Which did you mean?</span>
          {candidates.map((goal) => (
            <button
              key={goal}
              type="button"
              onClick={() => onChoose(goal)}
              className={`rounded-[6px] border border-morph bg-surface px-3 py-1.5 text-[0.9375rem] font-bold text-morph hover:bg-mineral ${minHeight}`}
            >
              {GOAL_LABELS[goal]}
            </button>
          ))}
          <button
            type="button"
            onClick={onCancel}
            className={`rounded-[6px] border border-rule bg-surface px-3 py-1.5 text-[0.9375rem] text-muted hover:text-ink ${minHeight}`}
          >
            Cancel
          </button>
        </section>
      )}
    </div>
  )
}
