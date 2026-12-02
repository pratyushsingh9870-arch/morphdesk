import type { Alert, Urgency } from '../types'

const ONE_HOUR_MS = 60 * 60 * 1000

// Documented heuristic: Alert has no `resolved` field in src/types.ts, so an
// alert is treated as active when it fired within the trailing 60 minutes of
// the current replay timestamp: (replayNow - 60m, replayNow].
export function activeUrgency(alerts: readonly Alert[], replayNow: number): Urgency {
  const windowStart = replayNow - ONE_HOUR_MS
  let mostSevere: Urgency = 4

  for (const alert of alerts) {
    const atMs = Date.parse(alert.at)
    if (atMs > windowStart && atMs <= replayNow && alert.severity < mostSevere) {
      mostSevere = alert.severity
    }
  }

  return mostSevere
}
