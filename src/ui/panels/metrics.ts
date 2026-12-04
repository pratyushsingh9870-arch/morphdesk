import type { MetricPoint, ServiceName } from '../../types'
import { SERVICES } from '../../data/seed'
import { median } from './format'

const HOUR_MS = 60 * 60 * 1000
const MINUTE_MS = 60 * 1000
const BASELINE_START_OFFSET_MS = 6 * HOUR_MS
const BASELINE_END_OFFSET_MS = 3 * HOUR_MS
const ANCHOR_WINDOW_MS = 3 * HOUR_MS
const MIN_ANCHOR_POINTS = 6

const SERVICE_SET: ReadonlySet<string> = new Set(SERVICES)
const ALPHABETICAL_SERVICES: readonly ServiceName[] = [...SERVICES].sort((a, b) =>
  a.localeCompare(b),
)
const IN_NUMBER_FORMAT = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 })

export type HealthStatus = 'critical' | 'degraded' | 'healthy'
export type RecoveryState = 'recovered' | 'confirming' | 'not_recovered'

export interface BaselineOptions {
  anchorStartMs?: number | null
}

export interface ServiceMetricSeries {
  errorRate: readonly MetricPoint[]
  latencyP95: readonly MetricPoint[]
  volume: readonly MetricPoint[]
}

export interface ServiceUsualResult {
  anchorStartMs: number | null
  usual: {
    errorRate: number
    latencyP95: number
    volume: number
  }
}

export interface MetricSample {
  at: string
  timeMs: number
  value: number
}

export interface IncidentWindow {
  startMs: number
  endMs: number
}

export interface RecoveryVerdict {
  state: RecoveryState
  recovered: boolean
  latest: number
  baseline: number
  ratio: number
  normalSinceMs: number | null
  stableMinutes: number
}

export interface AggregatedRecovery {
  state: RecoveryState
  normalSinceMs: number | null
  stableMinutes: number
}

export interface RecoveryComparison {
  startMs: number
  endMs: number
  before: number
  during: number
  after: number | null
  now: number
  ongoing: boolean
}

export function isServiceName(value: string | undefined): value is ServiceName {
  return value !== undefined && SERVICE_SET.has(value)
}

export function formatVolume(value: number): string {
  if (!Number.isFinite(value)) return '0'
  return IN_NUMBER_FORMAT.format(Math.round(value))
}

/** Filters MetricPoints to [fromMs, toMs] inclusive and sorts chronologically. */
export function pointsInRange(
  points: readonly MetricPoint[],
  fromMs: number,
  toMs: number,
): MetricSample[] {
  const result: MetricSample[] = []
  for (const point of points) {
    const timeMs = Date.parse(point.at)
    if (
      Number.isFinite(timeMs) &&
      Number.isFinite(point.value) &&
      timeMs >= fromMs &&
      timeMs <= toMs
    ) {
      result.push({ at: point.at, timeMs, value: point.value })
    }
  }
  result.sort((a, b) => a.timeMs - b.timeMs)
  return result
}

/** Returns the latest valid MetricSample at or before toMs, or null if none exist. */
export function latestAtOrBefore(
  points: readonly MetricPoint[],
  toMs: number,
): MetricSample | null {
  const valid = pointsInRange(points, Number.NEGATIVE_INFINITY, toMs)
  return valid.length > 0 ? valid[valid.length - 1] : null
}

/**
 * Sliding baseline over [toMs - 6h, toMs - 3h], falling back to all points <= toMs
 * when that window is empty.
 */
export function slidingBaseline(points: readonly MetricPoint[], toMs: number): number {
  const baselineWindow = pointsInRange(
    points,
    toMs - BASELINE_START_OFFSET_MS,
    toMs - BASELINE_END_OFFSET_MS,
  )
  if (baselineWindow.length > 0) {
    return median(baselineWindow.map((p) => p.value))
  }

  const fallback = pointsInRange(points, Number.NEGATIVE_INFINITY, toMs)
  if (fallback.length === 0) return 0
  return median(fallback.map((p) => p.value))
}

/**
 * Finds the first and last points within range whose value exceeds 2x slidingBaseline.
 */
export function detectIncidentWindow(
  points: readonly MetricPoint[],
  toMs: number,
  fromMs = Number.NEGATIVE_INFINITY,
): IncidentWindow | null {
  const inRange = pointsInRange(points, fromMs, toMs)
  if (inRange.length === 0) return null

  const baseline = slidingBaseline(points, toMs)
  const threshold = 2 * baseline
  const spiking = inRange.filter((p) => p.value > threshold)
  if (spiking.length === 0) return null

  return {
    startMs: spiking[0].timeMs,
    endMs: spiking[spiking.length - 1].timeMs,
  }
}

/**
 * Picks a single incident anchor timestamp for a service from its errorRate or latency series.
 */
export function serviceIncidentAnchor(
  errorRatePoints: readonly MetricPoint[],
  latencyPoints: readonly MetricPoint[],
  toMs: number,
): number | null {
  return (
    detectIncidentWindow(errorRatePoints, toMs)?.startMs ??
    detectIncidentWindow(latencyPoints, toMs)?.startMs ??
    null
  )
}

function baselineWindowValues(
  points: readonly MetricPoint[],
  toMs: number,
  options?: BaselineOptions,
): number[] {
  // Usual level = the 3 hours before the incident began, so it does not move as the replay clock advances.
  const anchor =
    options?.anchorStartMs !== undefined
      ? options.anchorStartMs
      : (detectIncidentWindow(points, toMs)?.startMs ?? null)

  if (anchor !== null) {
    const anchored = pointsInRange(
      points,
      anchor - ANCHOR_WINDOW_MS,
      Math.min(anchor - 1, toMs),
    )
    if (anchored.length >= MIN_ANCHOR_POINTS) {
      return anchored.map((p) => p.value)
    }
  }

  const sliding = pointsInRange(
    points,
    toMs - BASELINE_START_OFFSET_MS,
    toMs - BASELINE_END_OFFSET_MS,
  )
  if (sliding.length > 0) {
    return sliding.map((p) => p.value)
  }

  return pointsInRange(points, Number.NEGATIVE_INFINITY, toMs).map((p) => p.value)
}

/**
 * Usual level = the 3 hours before the incident began, so it does not move as the replay clock advances.
 * Falls back to slidingBaseline when no anchor has >= 6 pre-incident samples.
 */
export function baselineMedian(
  points: readonly MetricPoint[],
  toMs: number,
  options?: BaselineOptions,
): number {
  const values = baselineWindowValues(points, toMs, options)
  if (values.length === 0) return 0
  return median(values)
}

/**
 * Single shared definition of "usual" per service across all panels.
 */
export function serviceUsual(
  series: ServiceMetricSeries,
  toMs: number,
): ServiceUsualResult {
  const anchorStartMs = serviceIncidentAnchor(series.errorRate, series.latencyP95, toMs)
  return {
    anchorStartMs,
    usual: {
      errorRate: baselineMedian(series.errorRate, toMs, { anchorStartMs }),
      latencyP95: baselineMedian(series.latencyP95, toMs, { anchorStartMs }),
      volume: baselineMedian(series.volume, toMs, { anchorStartMs }),
    },
  }
}

/**
 * Computes 3 * median absolute deviation over the same window baselineMedian used.
 */
export function normalVariation(
  points: readonly MetricPoint[],
  toMs: number,
  options?: BaselineOptions,
): number {
  const values = baselineWindowValues(points, toMs, options)
  if (values.length === 0) return 0
  const med = median(values)
  const mad = median(values.map((v) => Math.abs(v - med)))
  return 3 * mad
}

/**
 * Upper bound of normal behavior: max(1.2 * baseline, baseline + normalVariation).
 */
export function normalThreshold(
  points: readonly MetricPoint[],
  toMs: number,
  options?: BaselineOptions,
): number {
  const baseline = baselineMedian(points, toMs, options)
  const variation = normalVariation(points, toMs, options)
  return Math.max(1.2 * baseline, baseline + variation)
}

/** Computes latest / baseline at or before toMs, returning 1 when baseline <= 0 or empty. */
export function ratioToBaseline(
  points: readonly MetricPoint[],
  toMs: number,
  options?: BaselineOptions,
): number {
  const latest = latestAtOrBefore(points, toMs)
  if (!latest) return 1
  const baseline = baselineMedian(points, toMs, options)
  if (baseline <= 0) return 1
  return latest.value / baseline
}

/** Maps latency and error ratios to critical (>= 3), degraded (>= 1.5), or healthy. */
export function healthStatus(latencyRatio: number, errorRatio: number): HealthStatus {
  if (latencyRatio >= 3 || errorRatio >= 3) return 'critical'
  if (latencyRatio >= 1.5 || errorRatio >= 1.5) return 'degraded'
  return 'healthy'
}

/**
 * Evaluates recovery status at toMs against normalThreshold:
 * - normalSinceMs: start of the final continuous run <= threshold reaching latest (null if latest > threshold)
 * - stableMinutes: minutes from normalSinceMs to latest point (0 if null)
 * - state: 'recovered' if stableMinutes >= 15, 'confirming' if latest <= threshold but < 15m, else 'not_recovered'
 */
export function recoveryVerdict(
  points: readonly MetricPoint[],
  toMs: number,
  options?: BaselineOptions,
): RecoveryVerdict {
  const inRange = pointsInRange(points, Number.NEGATIVE_INFINITY, toMs)
  if (inRange.length === 0) {
    return {
      state: 'not_recovered',
      recovered: false,
      latest: 0,
      baseline: 0,
      ratio: 1,
      normalSinceMs: null,
      stableMinutes: 0,
    }
  }

  const baseline = baselineMedian(points, toMs, options)
  const threshold = normalThreshold(points, toMs, options)
  const latestSample = inRange[inRange.length - 1]
  const latest = latestSample.value
  const ratio = baseline > 0 ? latest / baseline : 1

  if (latest > threshold) {
    return {
      state: 'not_recovered',
      recovered: false,
      latest,
      baseline,
      ratio,
      normalSinceMs: null,
      stableMinutes: 0,
    }
  }

  // Walk backward from the latest point to find where the uninterrupted normal run started.
  let runStartIdx = inRange.length - 1
  while (runStartIdx > 0 && inRange[runStartIdx - 1].value <= threshold) {
    runStartIdx -= 1
  }

  const normalSinceMs = inRange[runStartIdx].timeMs
  const stableMinutes = Math.max(0, (latestSample.timeMs - normalSinceMs) / MINUTE_MS)
  const state: RecoveryState = stableMinutes >= 15 ? 'recovered' : 'confirming'

  return {
    state,
    recovered: state === 'recovered',
    latest,
    baseline,
    ratio,
    normalSinceMs,
    stableMinutes,
  }
}

/**
 * Aggregates deciding RecoveryVerdicts into an overall recovery state,
 * re-deriving stableMinutes and 'recovered' (>= 15m) from the latest normalSinceMs to toMs.
 */
export function aggregateRecovery(
  deciding: readonly RecoveryVerdict[],
  toMs: number,
): AggregatedRecovery {
  if (deciding.length === 0) {
    return { state: 'not_recovered', normalSinceMs: null, stableMinutes: 0 }
  }

  const hasNotRecovered = deciding.some((v) => v.state === 'not_recovered')
  const hasConfirming = deciding.some((v) => v.state === 'confirming')
  const anyNull = deciding.some((v) => v.normalSinceMs === null)
  const normalSinceMs = anyNull
    ? null
    : Math.max(...deciding.map((v) => v.normalSinceMs as number))
  const stableMinutes =
    normalSinceMs === null ? 0 : Math.max(0, (toMs - normalSinceMs) / MINUTE_MS)

  if (hasNotRecovered || normalSinceMs === null) {
    return {
      state: 'not_recovered',
      normalSinceMs,
      stableMinutes,
    }
  }

  return {
    state: !hasConfirming && stableMinutes >= 15 ? 'recovered' : 'confirming',
    normalSinceMs,
    stableMinutes,
  }
}

/**
 * Computes Before / During / After / Now comparison around a detected incident window.
 * "After" uses median of points strictly after endMs up to toMs when >= 2 exist, else null.
 */
export function computeRecoveryComparison(
  points: readonly MetricPoint[],
  fromMs: number,
  toMs: number,
  options?: BaselineOptions,
): RecoveryComparison | null {
  const win = detectIncidentWindow(points, toMs, fromMs)
  if (!win) return null

  const beforePoints = pointsInRange(points, win.startMs - HOUR_MS, win.startMs - 1)
  const before =
    beforePoints.length > 0
      ? median(beforePoints.map((p) => p.value))
      : baselineMedian(points, toMs, options ?? { anchorStartMs: win.startMs })

  const duringPoints = pointsInRange(points, win.startMs, win.endMs)
  const during =
    duringPoints.length > 0 ? Math.max(...duringPoints.map((p) => p.value)) : before

  const latest = latestAtOrBefore(points, toMs)
  const now = latest?.value ?? before
  const ongoing = latest !== null && win.endMs >= latest.timeMs

  const afterPoints = pointsInRange(points, win.endMs + 1, toMs)
  const after =
    !ongoing && afterPoints.length >= 2
      ? median(afterPoints.map((p) => p.value))
      : null

  return {
    startMs: win.startMs,
    endMs: win.endMs,
    before,
    during,
    after,
    now,
    ongoing,
  }
}

/**
 * Picks the service with the highest ratioToBaseline at toMs.
 * Ties are broken alphabetically (auth < catalog < checkout < payments < search).
 */
export function pickServiceByRatio(
  seriesByService: Partial<Record<ServiceName, readonly MetricPoint[]>>,
  toMs: number,
): ServiceName {
  let bestService: ServiceName = ALPHABETICAL_SERVICES[0]
  let bestRatio = Number.NEGATIVE_INFINITY

  for (const service of ALPHABETICAL_SERVICES) {
    const raw = seriesByService[service]
    if (!raw || latestAtOrBefore(raw, toMs) === null) continue
    const ratio = ratioToBaseline(raw, toMs)
    if (ratio > bestRatio) {
      bestRatio = ratio
      bestService = service
    }
  }

  return bestService
}

/**
 * Returns intentService if it is one of the 5 known services; otherwise picks by highest ratio.
 */
export function resolveService(
  intentService: string | undefined,
  seriesByService: Partial<Record<ServiceName, readonly MetricPoint[]>>,
  toMs: number,
): ServiceName {
  if (isServiceName(intentService)) return intentService
  return pickServiceByRatio(seriesByService, toMs)
}
