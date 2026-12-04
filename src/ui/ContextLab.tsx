import { useEffect, useId, useRef, type KeyboardEvent } from 'react'
import { X } from 'lucide-react'
import type { Device, Urgency } from '../types'
import type { SimulatedContext, ViewMode } from '../app/logic'

interface ContextLabProps {
  isOpen: boolean
  simulated: SimulatedContext
  view: ViewMode
  onSetSimulated: (partial: Partial<SimulatedContext>) => void
  onClearSimulated: () => void
  onSetView: (view: ViewMode) => void
  onClose: () => void
}

interface SegmentedOption<T> {
  value: T
  label: string
}

interface SegmentedGroupProps<T> {
  label: string
  options: readonly SegmentedOption<T>[]
  value: T
  onChange: (value: T) => void
}

type DeviceChoice = Device | 'auto'
type UrgencyChoice = Urgency | 'auto'
type InputChoice = 'auto' | 'touch' | 'keyboard'

const DEVICE_OPTIONS: readonly SegmentedOption<DeviceChoice>[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'desktop', label: 'Desktop' },
  { value: 'tablet', label: 'Tablet' },
  { value: 'phone', label: 'Phone' },
]

const URGENCY_OPTIONS: readonly SegmentedOption<UrgencyChoice>[] = [
  { value: 'auto', label: 'From alerts' },
  { value: 1, label: 'P1' },
  { value: 2, label: 'P2' },
  { value: 3, label: 'P3' },
  { value: 4, label: 'P4' },
]

const INPUT_OPTIONS: readonly SegmentedOption<InputChoice>[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'touch', label: 'Touch' },
  { value: 'keyboard', label: 'Keyboard' },
]

const VIEW_OPTIONS: readonly SegmentedOption<ViewMode>[] = [
  { value: 'adaptive', label: 'Adaptive' },
  { value: 'static', label: 'Static dashboard' },
]

function SegmentedGroup<T extends string | number>({
  label,
  options,
  value,
  onChange,
}: SegmentedGroupProps<T>) {
  const headingId = useId()
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([])

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const currentIndex = Math.max(
      0,
      options.findIndex((option) => option.value === value),
    )

    let nextIndex: number | null = null
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (currentIndex + 1) % options.length
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (currentIndex - 1 + options.length) % options.length
    } else if (event.key === 'Home') {
      nextIndex = 0
    } else if (event.key === 'End') {
      nextIndex = options.length - 1
    }

    if (nextIndex === null) return
    event.preventDefault()
    onChange(options[nextIndex].value)
    buttonRefs.current[nextIndex]?.focus()
  }

  return (
    <div className="space-y-1.5">
      <div id={headingId} className="text-[0.875rem] font-bold text-ink">
        {label}
      </div>
      <div
        role="radiogroup"
        aria-labelledby={headingId}
        onKeyDown={handleKeyDown}
        className="flex flex-wrap gap-1.5"
      >
        {options.map((option, index) => {
          const selected = option.value === value
          return (
            <button
              key={String(option.value)}
              ref={(el) => {
                buttonRefs.current[index] = el
              }}
              type="button"
              role="radio"
              aria-checked={selected}
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(option.value)}
              className={`min-h-11 rounded-[6px] border px-3 py-2 text-[0.875rem] transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-morph ${
                selected
                  ? 'border-morph bg-morph font-bold text-surface'
                  : 'border-rule bg-surface text-ink hover:border-morph'
              }`}
            >
              {option.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}

export function ContextLab({
  isOpen,
  simulated,
  view,
  onSetSimulated,
  onClearSimulated,
  onSetView,
  onClose,
}: ContextLabProps) {
  useEffect(() => {
    if (!isOpen) return
    const onKeyDown = (event: KeyboardEvent | globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, onClose])

  if (!isOpen) return null

  const deviceValue: DeviceChoice = simulated.device ?? 'auto'
  const urgencyValue: UrgencyChoice = simulated.urgency ?? 'auto'
  const largeTextOn = simulated.largeText === true
  const inputValue: InputChoice = simulated.keyboardOnly
    ? 'keyboard'
    : simulated.pointer === 'coarse'
      ? 'touch'
      : 'auto'

  const hasAnySimulated =
    simulated.device !== undefined ||
    simulated.urgency !== undefined ||
    simulated.largeText === true ||
    simulated.pointer !== undefined ||
    simulated.keyboardOnly === true

  return (
    <aside
      id="context-lab-panel"
      aria-label="Context Lab"
      className="sticky top-0 flex h-screen w-[360px] flex-col border-l border-rule bg-surface"
    >
      <div className="flex items-center justify-between border-b border-rule px-4 py-3">
        <h2 className="text-[1.0625rem] font-bold text-ink">Context Lab</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Context Lab"
          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-[6px] border border-rule bg-surface px-2 text-ink hover:border-morph focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-morph"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto px-4 py-4">
        <p className="text-[0.875rem] text-muted">
          Override detected context to inspect how MorphDesk adapts or compare against the static
          dashboard.
        </p>

        <SegmentedGroup
          label="Device"
          options={DEVICE_OPTIONS}
          value={deviceValue}
          onChange={(choice) =>
            onSetSimulated({ device: choice === 'auto' ? undefined : choice })
          }
        />

        <SegmentedGroup
          label="Urgency"
          options={URGENCY_OPTIONS}
          value={urgencyValue}
          onChange={(choice) =>
            onSetSimulated({ urgency: choice === 'auto' ? undefined : choice })
          }
        />

        <div className="space-y-1.5">
          <span className="block text-[0.875rem] font-bold text-ink">Large text</span>
          <button
            type="button"
            role="switch"
            aria-checked={largeTextOn}
            onClick={() => onSetSimulated({ largeText: largeTextOn ? undefined : true })}
            className={`flex min-h-11 w-full items-center justify-between rounded-[6px] border px-3 py-2 text-[0.875rem] transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-morph ${
              largeTextOn
                ? 'border-morph bg-morph/10 font-bold text-ink'
                : 'border-rule bg-surface text-ink hover:border-morph'
            }`}
          >
            <span>{largeTextOn ? 'On' : 'Off'}</span>
            <span
              aria-hidden="true"
              className={`inline-flex h-6 w-11 items-center rounded-full p-0.5 transition-colors motion-reduce:transition-none ${
                largeTextOn ? 'justify-end bg-morph' : 'justify-start bg-rule'
              }`}
            >
              <span className="h-5 w-5 rounded-full bg-surface" />
            </span>
          </button>
        </div>

        <SegmentedGroup
          label="Input"
          options={INPUT_OPTIONS}
          value={inputValue}
          onChange={(choice) => {
            if (choice === 'auto') {
              onSetSimulated({ pointer: undefined, keyboardOnly: undefined })
            } else if (choice === 'touch') {
              onSetSimulated({ pointer: 'coarse', keyboardOnly: undefined })
            } else {
              onSetSimulated({ pointer: undefined, keyboardOnly: true })
            }
          }}
        />

        <SegmentedGroup
          label="View"
          options={VIEW_OPTIONS}
          value={view}
          onChange={onSetView}
        />

        <div className="border-t border-rule pt-4">
          <button
            type="button"
            disabled={!hasAnySimulated}
            onClick={onClearSimulated}
            className="min-h-11 w-full rounded-[6px] border border-rule bg-surface px-3 py-2 text-[0.875rem] font-bold text-ink hover:border-morph disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-morph"
          >
            Clear simulated overrides
          </button>
        </div>
      </div>
    </aside>
  )
}
