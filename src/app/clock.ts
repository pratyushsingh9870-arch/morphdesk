// Replay clock utilities for MorphDesk's seeded 2026-12-01 incident day.
// Never uses Date.now(): all times are explicit +05:30 (IST) replay timestamps.

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000

export const ist = (hhmm: string): number => Date.parse(`2026-12-01T${hhmm}:00+05:30`)

export const REPLAY_PRESETS = [
  { id: 'failures', label: '13:20 · payment failures', at: ist('13:20') },
  { id: 'confirming', label: '14:15 · recovery confirming', at: ist('14:15') },
  { id: 'recovery', label: '14:30 · after rollback', at: ist('14:30') },
  { id: 'latency', label: '16:00 · search latency', at: ist('16:00') },
  { id: 'end', label: '18:00 · end of day', at: ist('18:00') },
] as const

export const DEFAULT_REPLAY_NOW = ist('13:20')

/** Formats epoch ms as 'HH:MM' in IST (+05:30) regardless of host timezone. */
export function formatIst(ms: number): string {
  const shifted = new Date(ms + IST_OFFSET_MS)
  const hh = String(shifted.getUTCHours()).padStart(2, '0')
  const mm = String(shifted.getUTCMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

/** Formats epoch ms as an explicit +05:30 ISO-8601 timestamp regardless of host timezone. */
export function toIstIso(ms: number): string {
  const shifted = new Date(ms + IST_OFFSET_MS)
  const yyyy = shifted.getUTCFullYear()
  const mm = String(shifted.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(shifted.getUTCDate()).padStart(2, '0')
  const hh = String(shifted.getUTCHours()).padStart(2, '0')
  const min = String(shifted.getUTCMinutes()).padStart(2, '0')
  const ss = String(shifted.getUTCSeconds()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}T${hh}:${min}:${ss}+05:30`
}
