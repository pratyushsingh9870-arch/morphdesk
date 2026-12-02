import type { Variant } from '../types'
import { REPLAY_PRESETS, formatIst } from '../app/clock'
import { PRESET_DESCRIPTIONS } from './labels'

interface ReplayControlProps {
  replayNow: number
  variant: Variant
  onSelect: (ms: number) => void
}

export function ReplayControl({ replayNow, variant, onSelect }: ReplayControlProps) {
  const minHeight = variant === 'touch' ? 'min-h-11' : 'min-h-10'

  return (
    <div className="flex flex-col gap-1.5">
      <span id="replay-time-label" className="text-[0.8125rem] font-bold text-ink">
        Replay time
      </span>
      <div
        role="group"
        aria-labelledby="replay-time-label"
        className="grid grid-cols-2 gap-1.5 sm:grid-cols-4"
      >
        {REPLAY_PRESETS.map((preset) => {
          const active = preset.at === replayNow
          return (
            <button
              key={preset.id}
              type="button"
              aria-pressed={active}
              onClick={() => onSelect(preset.at)}
              className={`flex flex-col items-start rounded-[6px] border px-3 py-1.5 text-left ${minHeight} ${
                active
                  ? 'border-morph bg-surface text-ink'
                  : 'border-rule bg-surface text-muted hover:text-ink'
              }`}
            >
              <span
                className={`text-[0.9375rem] font-bold tabular-nums ${
                  active ? 'text-morph' : 'text-ink'
                }`}
              >
                {formatIst(preset.at)}
              </span>
              <span className="text-[0.8125rem] text-muted">
                {PRESET_DESCRIPTIONS[preset.id]}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
