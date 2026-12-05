import type { MetricPoint, ServiceName, StructuredIntent } from '../../types'
import { dataService } from '../../data/dataService'
import { SERVICES } from '../../data/seed'
import { formatIstTime, median } from './format'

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

function peakRatioSince(
  points: readonly MetricPoint[],
  fromMs: number,
  toMs: number,
  baseline: number,
): number {
  if (baseline <= 0) return 1
  const samples = pointsInRange(points, fromMs, toMs)
  let peak = 1
  for (const s of samples) {
    const ratio = s.value / baseline
    if (ratio > peak) peak = ratio
  }
  return peak
}

/**
 * Pure service resolver used by single-service panels when no service is named:
 * 1) intentService if valid;
 * 2) service with the most recent incident anchor (error rate or p95 above usual) <= replayNow
 *    (ties broken by highest peak ratio during the incident, then alphabetical);
 * 3) service with the highest current ratio to usual <= replayNow.
 */
export function selectDefaultService(
  intentService: string | undefined,
  metricsByService: Partial<
    Record<ServiceName, Pick<ServiceMetricSeries, 'errorRate' | 'latencyP95'>>
  >,
  replayNow: number,
): ServiceName {
  if (isServiceName(intentService)) return intentService

  let bestAnchorService: ServiceName | null = null
  let bestAnchorMs = Number.NEGATIVE_INFINITY
  let bestAnchorPeakRatio = Number.NEGATIVE_INFINITY

  for (const service of ALPHABETICAL_SERVICES) {
    const series = metricsByService[service]
    if (!series) continue
    const anchor = serviceIncidentAnchor(series.errorRate, series.latencyP95, replayNow)
    if (anchor === null) continue

    const errBase = baselineMedian(series.errorRate, replayNow, { anchorStartMs: anchor })
    const latBase = baselineMedian(series.latencyP95, replayNow, { anchorStartMs: anchor })
    const peakRatio = Math.max(
      peakRatioSince(series.errorRate, anchor, replayNow, errBase),
      peakRatioSince(series.latencyP95, anchor, replayNow, latBase),
    )

    if (
      anchor > bestAnchorMs ||
      (anchor === bestAnchorMs && peakRatio > bestAnchorPeakRatio)
    ) {
      bestAnchorMs = anchor
      bestAnchorPeakRatio = peakRatio
      bestAnchorService = service
    }
  }

  if (bestAnchorService !== null) return bestAnchorService

  let bestRatioService: ServiceName = ALPHABETICAL_SERVICES[0]
  let bestCurrentRatio = Number.NEGATIVE_INFINITY

  for (const service of ALPHABETICAL_SERVICES) {
    const series = metricsByService[service]
    if (!series) continue
    const hasErr = latestAtOrBefore(series.errorRate, replayNow) !== null
    const hasLat = latestAtOrBefore(series.latencyP95, replayNow) !== null
    if (!hasErr && !hasLat) continue

    const errRatio = hasErr ? ratioToBaseline(series.errorRate, replayNow) : 1
    const latRatio = hasLat ? ratioToBaseline(series.latencyP95, replayNow) : 1
    const ratio = Math.max(errRatio, latRatio)

    if (ratio > bestCurrentRatio) {
      bestCurrentRatio = ratio
      bestRatioService = service
    }
  }

  return bestRatioService
}

/**
 * Shared service picker for single-service panels via dataService.
 */
export async function defaultService(
  intent: Pick<StructuredIntent, 'entities'>,
  replayNow: number,
): Promise<ServiceName> {
  if (isServiceName(intent.entities.service)) return intent.entities.service

  const entries = await Promise.all(
    SERVICES.map(async (service) => {
      const [errorRate, latencyP95] = await Promise.all([
        dataService.getMetric(service, 'errorRate'),
        dataService.getMetric(service, 'latencyP95'),
      ])
      return [service, { errorRate, latencyP95 }] as const
    }),
  )
  const byService: Partial<
    Record<ServiceName, Pick<ServiceMetricSeries, 'errorRate' | 'latencyP95'>>
  > = {}
  for (const [service, series] of entries) {
    byService[service] = series
  }
  return selectDefaultService(intent.entities.service, byService, replayNow)
}

export interface ShapedRecoveryStatus {
  hasIncident: boolean
  overallState: RecoveryState
  normalSinceMs: number | null
  stableMinutes: number
  headline: string
  statusBadge: string | null
}

/**
 * Produces recovery headline & badge up to toMs.
 * When no incident was detected up to toMs (anchorStartMs === null), never emits "since <time>".
 */
export function shapeRecoveryHeadline(
  service: ServiceName,
  anchorStartMs: number | null,
  deciding: readonly { noun: string; verdict: RecoveryVerdict }[],
  toMs: number,
): ShapedRecoveryStatus {
  if (anchorStartMs === null) {
    return {
      hasIncident: false,
      overallState: 'recovered',
      normalSinceMs: null,
      stableMinutes: 0,
      headline: `No incident detected for ${service} up to ${formatIstTime(toMs)}`,
      statusBadge: null,
    }
  }

  const agg = aggregateRecovery(
    deciding.map((d) => d.verdict),
    toMs,
  )

  if (agg.state === 'recovered') {
    const validSince =
      agg.normalSinceMs !== null && agg.normalSinceMs <= toMs ? agg.normalSinceMs : null
    return {
      hasIncident: true,
      overallState: agg.state,
      normalSinceMs: validSince,
      stableMinutes: Math.round(agg.stableMinutes),
      headline: `Yes: ${service} is back to its usual level.`,
      statusBadge: validSince !== null ? `Normal since ${formatIstTime(validSince)}.` : null,
    }
  }

  if (agg.state === 'confirming') {
    const stableMinutes = Math.round(agg.stableMinutes)
    const validSince =
      agg.normalSinceMs !== null && agg.normalSinceMs <= toMs ? agg.normalSinceMs : null
    const sinceLabel = validSince !== null ? formatIstTime(validSince) : '--:--'
    return {
      hasIncident: true,
      overallState: agg.state,
      normalSinceMs: validSince,
      stableMinutes,
      headline: `Looking good: ${service} has been back to its usual level since ${sinceLabel}.`,
      statusBadge: `Confirming: ${stableMinutes} of 15 minutes stable.`,
    }
  }

  const failing = deciding.filter((r) => r.verdict.state === 'not_recovered')
  const worst = (failing.length > 0 ? [...failing] : [...deciding]).sort(
    (a, b) => b.verdict.ratio - a.verdict.ratio,
  )[0]
  return {
    hasIncident: true,
    overallState: agg.state,
    normalSinceMs: null,
    stableMinutes: Math.round(agg.stableMinutes),
    headline: `Not yet: ${service} ${worst.noun} is still ${worst.verdict.ratio.toFixed(1)}× usual.`,
    statusBadge: null,
  }
}
