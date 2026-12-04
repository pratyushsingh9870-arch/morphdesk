import type { Variant } from '../types'
import { REPLAY_PRESETS, formatIst } from '../app/clock'
import { PRESET_DESCRIPTIONS } from './labels'

interface ReplayControlProps {
  replayNow: number
  variant: Variant
  onSelect: (ms: number) => void
}

export function ReplayControl({ replayNow, variant, onSelect }: ReplayControlProps) {
  const desktopMinHeight = variant === 'touch' ? 'sm:min-h-11' : 'sm:min-h-10'

  return (
    <div className="flex flex-col gap-1 sm:gap-1.5">
      <span id="replay-time-label" className="text-[0.8125rem] font-bold text-ink">
        Replay time
      </span>
      <div
        role="group"
        aria-labelledby="replay-time-label"
        className="flex gap-1.5 overflow-x-auto pb-0.5 sm:grid sm:grid-cols-3 sm:overflow-visible sm:pb-0 md:grid-cols-5"
      >
        {REPLAY_PRESETS.map((preset) => {
          const active = preset.at === replayNow
          const time = formatIst(preset.at)
          const description = PRESET_DESCRIPTIONS[preset.id]

          return (
            <button
              key={preset.id}
              type="button"
              aria-label={`${time} ${description}`}
              aria-pressed={active}
              onClick={() => onSelect(preset.at)}
              className={`flex min-h-11 shrink-0 items-center justify-center rounded-[6px] border px-3 py-1.5 text-left sm:shrink sm:flex-col sm:items-start sm:justify-start ${desktopMinHeight} ${
                active
                  ? 'border-morph bg-surface text-ink'
                  : 'border-rule bg-surface text-muted hover:text-ink'
              }`}
            >
              <span
                aria-hidden="true"
                className={`text-[0.9375rem] font-bold tabular-nums ${
                  active ? 'text-morph' : 'text-ink'
                }`}
              >
                {time}
              </span>
              <span
                aria-hidden="true"
                className="hidden sm:inline sm:text-[0.8125rem] sm:text-muted"
              >
                {description}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
