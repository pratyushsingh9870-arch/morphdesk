import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { Device, StructuredIntent, Urgency, Variant } from '../types'
import { formatIst } from '../app/clock'
import { GOAL_LABELS } from './labels'

interface IntentBarProps {
  intent: StructuredIntent
  hasTypedIntent: boolean
  device: Device
  urgency: Urgency
  variant: Variant
  onSubmit: (text: string) => void
}

const URGENCY_BORDER: Record<Urgency, string> = {
  1: 'border-l-4 border-l-sev-1 text-sev-1',
  2: 'border-l-4 border-l-sev-2 text-sev-2',
  3: 'border-l-4 border-l-sev-3 text-sev-3',
  4: 'border-l-4 border-l-sev-4 text-sev-4',
}

export function IntentBar({
  intent,
  hasTypedIntent,
  device,
  urgency,
  variant,
  onSubmit,
}: IntentBarProps) {
  const [draft, setDraft] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const isTouch = variant === 'touch'
  const controlHeight = isTouch ? 'min-h-11' : 'min-h-10'

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return
      }
      event.preventDefault()
      inputRef.current?.focus()
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    onSubmit(draft)
  }

  const fromTime = formatIst(Date.parse(intent.timeRange.from))
  const confidencePct = Math.round(intent.confidence * 100)
  const placeholder =
    device === 'phone'
      ? 'e.g. failed payments today'
      : "e.g. investigate today's failed transactions"

  return (
    <div className="flex flex-col gap-2">
      <form onSubmit={handleSubmit} className="flex flex-col gap-1.5">
        <label htmlFor="intent-input" className="text-[0.8125rem] font-bold text-ink">
          What are you working on?
        </label>
        <div className="flex items-stretch gap-2">
          <input
            ref={inputRef}
            id="intent-input"
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={placeholder}
            className={`w-full rounded-[6px] border border-rule bg-surface px-3.5 py-2 text-[0.9375rem] text-ink placeholder:text-muted ${controlHeight}`}
          />
          <button
            type="submit"
            className={`shrink-0 rounded-[6px] border border-morph bg-morph px-4 py-2 text-[0.9375rem] font-bold text-surface ${controlHeight}`}
          >
            Update
          </button>
        </div>
      </form>

      {hasTypedIntent ? (
        <div className="flex flex-wrap items-center gap-2 text-[0.8125rem]">
          <span className="text-muted">Understood as</span>
          <span className="rounded-[6px] border border-morph bg-surface px-2.5 py-0.5 font-bold text-morph">
            {GOAL_LABELS[intent.goal]}
          </span>
          {intent.entities.service && (
            <span className="rounded-[6px] border border-rule bg-surface px-2.5 py-0.5 text-ink">
              Service: {intent.entities.service}
            </span>
          )}
          <span className="rounded-[6px] border border-rule bg-surface px-2.5 py-0.5 tabular-nums text-ink">
            since {fromTime}
          </span>
          <span
            className={`rounded-[6px] border border-rule bg-surface px-2.5 py-0.5 font-bold tabular-nums ${URGENCY_BORDER[urgency]}`}
          >
            P{urgency}
          </span>
          <span className="rounded-[6px] border border-rule bg-surface px-2.5 py-0.5 tabular-nums text-muted">
            {confidencePct}% confidence
          </span>
        </div>
      ) : (
        <p className="text-[0.8125rem] text-muted">
          Showing the default view:{' '}
          <span className="font-bold text-ink">{GOAL_LABELS[intent.goal]}</span>
        </p>
      )}
    </div>
  )
}
