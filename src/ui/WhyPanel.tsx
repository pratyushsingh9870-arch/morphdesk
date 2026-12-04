import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'
import type { Device, Variant } from '../types'
import type { ViewMode } from '../app/logic'
import type { Composition, Excluded, ExclusionReason } from '../engine/compose'
import { CLOSE_RANKING } from '../engine/score'
import { MANIFEST_BY_ID } from '../registry/manifests'
import { REASON_LABELS, STATIC_WHY_MESSAGE, TERM_LABELS } from './labels'

interface WhyPanelProps {
  isOpen: boolean
  view?: ViewMode
  composition: Composition
  device: Device
  variant: Variant
  hasAnyPinsOrHides: boolean
  onResetFeedback: () => void
  onClose: () => void
}

const EXCLUSION_ORDER: readonly ExclusionReason[] = [
  'hidden',
  'pinnedNoRoom',
  'overBudget',
  'overItemCap',
  'belowThreshold',
]

const FLAG_TERMS = new Set(['anchor', 'pinned', 'minimumVisibility'])

function capitalizeFirst(text: string): string {
  if (!text) return text
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export function WhyPanel({
  isOpen,
  view = 'adaptive',
  composition,
  device,
  variant,
  hasAnyPinsOrHides,
  onResetFeedback,
  onClose,
}: WhyPanelProps) {
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const isPhone = device === 'phone'

  useEffect(() => {
    if (!isOpen) return
    if (isPhone) {
      closeButtonRef.current?.focus()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, isPhone, onClose])

  if (!isOpen) return null

  const { items } = composition.layout
  const closeButtonSize = variant === 'touch' ? 'min-h-11 min-w-11' : 'min-h-9 min-w-9'

  const groupedExcluded = new Map<ExclusionReason, Excluded[]>()
  for (const reason of EXCLUSION_ORDER) {
    const group = composition.excluded.filter((e) => e.reason === reason)
    if (group.length > 0) groupedExcluded.set(reason, group)
  }

  // On desktop/tablet, WhyPanel occupies its own 360px grid column so nothing
  // on the page is overlapped. On phone, it opens as a bottom sheet overlay.
  const asideClass = isPhone
    ? 'fixed inset-x-0 bottom-0 z-30 flex max-h-[80vh] flex-col border-t border-rule bg-surface'
    : 'sticky top-0 flex h-screen w-[360px] flex-col border-l border-rule bg-surface'

  return (
    <aside id="why-panel" aria-label="Why this layout" className={asideClass}>
      <div className="flex items-center justify-between border-b border-rule px-4 py-3">
        <h2 className="text-[1.0625rem] font-bold text-ink">Why this layout</h2>
        <button
          ref={closeButtonRef}
          type="button"
          onClick={onClose}
          aria-label="Close Why this layout"
          className={`inline-flex items-center justify-center rounded-[6px] border border-rule bg-surface px-2 text-ink ${closeButtonSize}`}
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="flex-1 space-y-6 overflow-y-auto px-4 py-4 text-[0.9375rem]">
        {view === 'static' ? (
          <p className="max-w-[78ch] border-l-4 border-l-morph bg-mineral px-3 py-2 text-[0.875rem] text-ink">
            {STATIC_WHY_MESSAGE}
          </p>
        ) : (
          <>
            <div className="space-y-2">
              <p className="max-w-[78ch] border-l-4 border-l-morph bg-mineral px-3 py-2 text-[0.8125rem] tabular-nums text-ink">
                Attention pressure {composition.pressure.toFixed(2)}, budget{' '}
                {composition.budget.used}/{composition.budget.units} units, {items.length}/
                {composition.budget.maxItems} panels.
                {composition.overBudget ? ' Over budget to keep 3 panels.' : ''}
              </p>

              {composition.lowConfidence && (
                <p className="max-w-[78ch] rounded-[6px] border border-rule bg-mineral px-3 py-2 text-[0.8125rem] text-ink">
                  Few panels fit this task closely, so lower-scoring ones are shown to keep 3 panels.
                </p>
              )}

              <button
                type="button"
                disabled={!hasAnyPinsOrHides}
                onClick={onResetFeedback}
                className={`w-full rounded-[6px] border border-rule bg-surface px-3 py-1.5 text-[0.8125rem] font-bold text-ink hover:border-morph disabled:opacity-45 ${
                  variant === 'touch' ? 'min-h-11' : 'min-h-9'
                }`}
              >
                Reset my pins and hides
              </button>
            </div>

            <section aria-label="Shown panels" className="space-y-3">
              <h3 className="text-[0.9375rem] font-bold text-ink">Shown</h3>
              <div className="space-y-3">
                {items.map((item, idx) => {
                  const title = MANIFEST_BY_ID.get(item.id)?.title ?? item.id
                  const isCloseWithPrev =
                    idx > 0 && Math.abs(items[idx - 1].score - item.score) < CLOSE_RANKING
                  const numericTerms = item.reasons.filter((r) => !FLAG_TERMS.has(r.term))
                  const flagTerms = item.reasons.filter((r) => FLAG_TERMS.has(r.term))

                  return (
                    <div key={item.id} className="space-y-2 rounded-[6px] border border-rule p-3">
                      {isCloseWithPrev && (
                        <p className="text-[0.8125rem] font-bold text-morph">
                          Close ranking with{' '}
                          {MANIFEST_BY_ID.get(items[idx - 1].id)?.title ?? items[idx - 1].id}
                        </p>
                      )}
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="font-bold text-ink">{title}</span>
                        <span className="text-[0.8125rem] font-bold tabular-nums text-ink">
                          {item.score.toFixed(2)}
                        </span>
                      </div>

                      {flagTerms.length > 0 && (
                        <div className="flex flex-wrap gap-2 text-[0.8125rem] text-morph">
                          {flagTerms.map((flag) => (
                            <span key={flag.term}>{TERM_LABELS[flag.term] ?? flag.term}</span>
                          ))}
                        </div>
                      )}

                      <div className="space-y-1.5">
                        {numericTerms.map((term) => {
                          const pct = Math.min(100, Math.round((Math.abs(term.value) / 0.45) * 100))
                          const negative = term.value < 0
                          const formatted = negative
                            ? `-${Math.abs(term.value).toFixed(2)}`
                            : `+${term.value.toFixed(2)}`

                          return (
                            <div key={term.term} className="space-y-0.5 text-[0.8125rem]">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-muted">
                                  {TERM_LABELS[term.term] ?? term.term}
                                </span>
                                <span
                                  className={`tabular-nums ${
                                    negative ? 'text-muted' : 'font-bold text-morph'
                                  }`}
                                >
                                  {formatted}
                                </span>
                              </div>
                              <div className="h-1.5 w-full overflow-hidden rounded-full bg-mineral">
                                <div
                                  className={`h-full ${negative ? 'bg-muted' : 'bg-morph'}`}
                                  style={{ width: `${term.value === 0 ? 0 : Math.max(4, pct)}%` }}
                                />
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  )
                })}
              </div>
            </section>

            <section aria-label="Not shown panels" className="space-y-3">
              <h3 className="text-[0.9375rem] font-bold text-ink">Not shown</h3>
              {groupedExcluded.size === 0 ? (
                <p className="text-[0.8125rem] text-muted">All 15 panels are shown.</p>
              ) : (
                <div className="space-y-3">
                  {Array.from(groupedExcluded.entries()).map(([reason, list]) => (
                    <div key={reason} className="space-y-1.5 rounded-[6px] border border-rule p-3">
                      <div className="text-[0.8125rem] font-bold text-ink">
                        {capitalizeFirst(REASON_LABELS[reason])}
                      </div>
                      <ul className="space-y-1 text-[0.8125rem]">
                        {list.map((entry) => (
                          <li key={entry.id} className="flex items-baseline justify-between gap-2">
                            <span className="text-muted">
                              {MANIFEST_BY_ID.get(entry.id)?.title ?? entry.id}
                            </span>
                            <span className="tabular-nums text-muted">{entry.score.toFixed(2)}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </aside>
  )
}
