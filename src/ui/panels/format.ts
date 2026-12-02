const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000
const IN_NUMBER_FORMAT = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 })

/** Formats an ISO timestamp or epoch ms as 'HH:MM' in IST (+05:30), independent of host TZ. */
export function formatIstTime(input: string | number): string {
  const ms = typeof input === 'number' ? input : Date.parse(input)
  if (!Number.isFinite(ms)) return '--:--'
  const shifted = new Date(ms + IST_OFFSET_MS)
  const hh = String(shifted.getUTCHours()).padStart(2, '0')
  const mm = String(shifted.getUTCMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

/** Formats a 0..100 percentage value (matching seed.ts errorRate units). */
export function formatPercent(value: number, decimals = 0): string {
  if (!Number.isFinite(value)) return '0%'
  const factor = 10 ** decimals
  const rounded = Math.round(value * factor) / factor
  return `${decimals > 0 ? rounded.toFixed(decimals) : String(rounded)}%`
}

export function formatMs(ms: number): string {
  if (!Number.isFinite(ms)) return '0 ms'
  return `${Math.round(ms)} ms`
}

export function formatAmount(amount: number): string {
  if (!Number.isFinite(amount)) return '₹0'
  return `₹${IN_NUMBER_FORMAT.format(Math.round(amount))}`
}

export function median(numbers: readonly number[]): number {
  if (numbers.length === 0) return 0
  const sorted = [...numbers].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  if (sorted.length % 2 === 1) return sorted[mid]
  return (sorted[mid - 1] + sorted[mid]) / 2
}
