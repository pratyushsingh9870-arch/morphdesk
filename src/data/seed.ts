import type {
  Alert,
  Deploy,
  LogEvent,
  MetricPoint,
  ServiceName,
  Transaction,
} from '../types'
import { createRng, type SeededRng } from './random'

export const DEFAULT_SEED = 20261201
export const WINDOW_START = '2026-11-30T18:00:00+05:30'
export const WINDOW_END = '2026-12-01T18:00:00+05:30'

export const SERVICES: readonly ServiceName[] = [
  'checkout',
  'payments',
  'catalog',
  'auth',
  'search',
]

export type MetricName = 'errorRate' | 'latencyP95' | 'volume'

export interface SeedDataset {
  seed: number
  windowStart: string
  windowEnd: string
  alerts: Alert[]
  deploys: Deploy[]
  logs: LogEvent[]
  metrics: Record<ServiceName, Record<MetricName, MetricPoint[]>>
  transactions: Transaction[]
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000
const FIVE_MINUTES_MS = 5 * 60 * 1000
const TARGET_TRANSACTIONS = 2000

// Fixed IST incident timestamps (never derived from Date.now())
const START_MS = Date.parse(WINDOW_START)
const END_MS = Date.parse(WINDOW_END)

const CHECKOUT_BAD_DEPLOY_MS = Date.parse('2026-12-01T12:55:00+05:30')
const GATEWAY_INCIDENT_START_MS = Date.parse('2026-12-01T13:00:00+05:30')
const CHECKOUT_ROLLBACK_MS = Date.parse('2026-12-01T13:45:00+05:30')
const GATEWAY_INCIDENT_END_MS = CHECKOUT_ROLLBACK_MS // outage plateau lasts until the rollback
const ERROR_RECOVERY_MS = Date.parse('2026-12-01T14:10:00+05:30')
const SEARCH_SPIKE_START_MS = Date.parse('2026-12-01T15:30:00+05:30')
const SEARCH_SPIKE_END_MS = Date.parse('2026-12-01T16:30:00+05:30')

interface ServiceBaseline {
  errorRate: number // percentage 0..100 (e.g. 0.6 means 0.6%)
  latencyP95: number // milliseconds
  volume: number // requests per minute
}

const BASELINES: Record<ServiceName, ServiceBaseline> = {
  checkout: { errorRate: 0.6, latencyP95: 185, volume: 420 },
  payments: { errorRate: 0.5, latencyP95: 210, volume: 380 },
  catalog: { errorRate: 0.3, latencyP95: 95, volume: 950 },
  auth: { errorRate: 0.4, latencyP95: 75, volume: 640 },
  search: { errorRate: 0.45, latencyP95: 120, volume: 1100 },
}

const NON_INCIDENT_ERRORS = [
  'CARD_DECLINED',
  'INSUFFICIENT_FUNDS',
  'VALIDATION_ERROR',
  'BANK_REJECTED',
] as const

/**
 * Formats an epoch timestamp (ms) into an explicit IST ISO-8601 string (+05:30),
 * independent of the host machine's local timezone.
 */
function toIstIso(ms: number): string {
  const shifted = new Date(ms + IST_OFFSET_MS)
  const yyyy = shifted.getUTCFullYear()
  const mm = String(shifted.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(shifted.getUTCDate()).padStart(2, '0')
  const hh = String(shifted.getUTCHours()).padStart(2, '0')
  const min = String(shifted.getUTCMinutes()).padStart(2, '0')
  const ss = String(shifted.getUTCSeconds()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}T${hh}:${min}:${ss}+05:30`
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals
  return Math.round(value * factor) / factor
}

/**
 * Smooth diurnal multiplier in [0.55, 1.25] peaking during midday IST business hours.
 */
function diurnalMultiplier(ms: number): number {
  const istHour = ((ms + IST_OFFSET_MS) / (60 * 60 * 1000)) % 24
  // Peak around 14:00 IST, trough around 02:00 IST
  const phase = ((istHour - 14) / 24) * 2 * Math.PI
  return 0.9 + 0.35 * Math.cos(phase)
}

/**
 * Computes the incident multiplier for gateway/payments errors around 13:00-14:10 IST:
 * - 13:00..13:45: full outage plateau
 * - 13:45..14:10: linear recovery back to 0 by 14:10 after the 13:45 rollback
 */
export function gatewayIncidentIntensity(ms: number): number {
  if (ms < GATEWAY_INCIDENT_START_MS || ms >= ERROR_RECOVERY_MS) {
    return 0
  }
  if (ms <= GATEWAY_INCIDENT_END_MS) {
    // Quick ramp over the first 5 minutes, sustained plateau through 13:45
    const ramp = Math.min(1, (ms - GATEWAY_INCIDENT_START_MS) / FIVE_MINUTES_MS)
    return 0.5 + 0.5 * ramp
  }
  // Recovery tail between 13:45 and 14:10 (returns to 0 at 14:10)
  const remaining = (ERROR_RECOVERY_MS - ms) / (ERROR_RECOVERY_MS - GATEWAY_INCIDENT_END_MS)
  return Math.max(0, remaining * 0.7)
}

function generateMetrics(
  rng: SeededRng,
): Record<ServiceName, Record<MetricName, MetricPoint[]>> {
  const metrics = {} as Record<ServiceName, Record<MetricName, MetricPoint[]>>

  for (const service of SERVICES) {
    const base = BASELINES[service]
    const errorRate: MetricPoint[] = []
    const latencyP95: MetricPoint[] = []
    const volume: MetricPoint[] = []

    // Step every 5 minutes across the full 24h window inclusive of start and end
    for (let ms = START_MS; ms <= END_MS; ms += FIVE_MINUTES_MS) {
      const at = toIstIso(ms)
      const trafficFactor = diurnalMultiplier(ms)
      const incident = gatewayIncidentIntensity(ms)

      let err = base.errorRate * rng.float(0.75, 1.25)
      let p95 = base.latencyP95 * (0.92 + 0.08 * trafficFactor) * rng.float(0.92, 1.08)
      const vol = base.volume * trafficFactor * rng.float(0.9, 1.1)

      if (service === 'payments' && incident > 0) {
        // Payments errorRate rises sharply during 13:00-13:45 and normalizes by 14:10
        err += incident * rng.float(14, 19)
        p95 += incident * rng.float(180, 260)
      } else if (service === 'checkout' && incident > 0) {
        // Checkout also sees elevated errors and latency from gateway-b timeouts
        err += incident * rng.float(8, 12)
        p95 += incident * rng.float(140, 200)
      }

      if (
        service === 'search' &&
        ms >= SEARCH_SPIKE_START_MS &&
        ms <= SEARCH_SPIKE_END_MS
      ) {
        // Search latencyP95 triples (~3x baseline) between 15:30 and 16:30 IST
        p95 = base.latencyP95 * rng.float(2.85, 3.15)
        err += rng.float(0.2, 0.6)
      }

      errorRate.push({ at, value: roundTo(err, 2) })
      latencyP95.push({ at, value: roundTo(p95, 1) })
      volume.push({ at, value: Math.round(vol) })
    }

    metrics[service] = { errorRate, latencyP95, volume }
  }

  return metrics
}

function generateTransactions(rng: SeededRng): Transaction[] {
  const transactions: Transaction[] = []

  // Partition transactions deterministically across 5-minute buckets weighted by
  // diurnal traffic so afternoon windows (13:00-13:45) have realistic density.
  const bucketMs: number[] = []
  const weights: number[] = []
  let totalWeight = 0

  for (let ms = START_MS; ms < END_MS; ms += FIVE_MINUTES_MS) {
    const w = diurnalMultiplier(ms)
    bucketMs.push(ms)
    weights.push(w)
    totalWeight += w
  }

  // Allocate integer counts per bucket summing to TARGET_TRANSACTIONS
  const counts = weights.map((w) => Math.floor((w / totalWeight) * TARGET_TRANSACTIONS))
  let allocated = counts.reduce((sum, c) => sum + c, 0)
  let bucketIdx = 0
  while (allocated < TARGET_TRANSACTIONS) {
    counts[bucketIdx % counts.length] += 1
    allocated += 1
    bucketIdx += 1
  }

  let seq = 1
  for (let i = 0; i < bucketMs.length; i += 1) {
    const start = bucketMs[i]
    const count = counts[i]
    // Sort offsets inside each bucket so the overall transaction log is chronological
    const offsets: number[] = []
    for (let j = 0; j < count; j += 1) {
      offsets.push(rng.int(0, FIVE_MINUTES_MS - 1000))
    }
    offsets.sort((a, b) => a - b)

    for (const offset of offsets) {
      const ms = start + offset
      const gateway = rng.chance(0.5) ? 'gateway-a' : 'gateway-b'
      const incident = gatewayIncidentIntensity(ms)

      let failed = rng.chance(0.015)
      let errorCode: string | undefined

      if (gateway === 'gateway-b' && incident > 0) {
        // Between 13:00 and 13:45 IST, gateway-b fails heavily with GATEWAY_TIMEOUT
        const spikeFailureProb =
          ms <= GATEWAY_INCIDENT_END_MS ? 0.72 : 0.35 * incident
        if (rng.chance(spikeFailureProb)) {
          failed = true
          errorCode = 'GATEWAY_TIMEOUT'
        }
      }

      if (failed && !errorCode) {
        errorCode = rng.pick(NON_INCIDENT_ERRORS)
      }

      transactions.push({
        id: `txn_${String(seq).padStart(4, '0')}`,
        at: toIstIso(ms),
        amount: roundTo(rng.float(12, 480), 2),
        status: failed ? 'failed' : 'success',
        ...(errorCode ? { errorCode } : {}),
        gateway,
      })
      seq += 1
    }
  }

  return transactions
}

function generateDeploys(): Deploy[] {
  return [
    {
      id: 'dep_001',
      service: 'catalog',
      version: 'v4.8.1',
      at: '2026-11-30T20:15:00+05:30',
      author: 'ananya.rao',
    },
    {
      id: 'dep_002',
      service: 'auth',
      version: 'v1.19.0',
      at: '2026-11-30T22:40:00+05:30',
      author: 'dev.kulkarni',
    },
    {
      id: 'dep_003',
      service: 'payments',
      version: 'v3.5.4',
      at: '2026-12-01T09:10:00+05:30',
      author: 'meera.iyer',
    },
    {
      id: 'dep_004',
      service: 'checkout',
      version: 'v2.13.2',
      at: '2026-12-01T10:30:00+05:30',
      author: 'rohan.sharma',
    },
    {
      id: 'dep_005',
      service: 'search',
      version: 'v5.2.0',
      at: '2026-12-01T11:20:00+05:30',
      author: 'kabir.menon',
    },
    {
      id: 'dep_006',
      service: 'checkout',
      version: 'v2.14.0',
      at: toIstIso(CHECKOUT_BAD_DEPLOY_MS),
      author: 'rohan.sharma',
    },
    {
      id: 'dep_007',
      service: 'checkout',
      version: 'v2.13.2',
      at: toIstIso(CHECKOUT_ROLLBACK_MS),
      author: 'rohan.sharma',
    },
  ]
}

function generateAlerts(): Alert[] {
  return [
    {
      id: 'alt_001',
      service: 'catalog',
      severity: 4,
      title: 'Catalog cache hit ratio dipped below 92%',
      at: '2026-11-30T21:05:00+05:30',
    },
    {
      id: 'alt_002',
      service: 'auth',
      severity: 3,
      title: 'Elevated token refresh retries from mobile clients',
      at: '2026-12-01T08:45:00+05:30',
    },
    {
      id: 'alt_003',
      service: 'payments',
      severity: 1,
      title: 'P1: High GATEWAY_TIMEOUT failure rate on gateway-b',
      at: '2026-12-01T13:04:00+05:30',
    },
    {
      id: 'alt_004',
      service: 'checkout',
      severity: 2,
      title: 'P2: Checkout error rate surged following v2.14.0 deploy',
      at: '2026-12-01T13:06:00+05:30',
    },
    {
      id: 'alt_005',
      service: 'payments',
      severity: 3,
      title: 'Payment settlement queue lag above 30s threshold',
      at: '2026-12-01T13:18:00+05:30',
    },
    {
      id: 'alt_006',
      service: 'search',
      severity: 2,
      title: 'P2: Search latencyP95 exceeded 3x baseline (360ms+)',
      at: '2026-12-01T15:36:00+05:30',
    },
    {
      id: 'alt_007',
      service: 'search',
      severity: 3,
      title: 'Search shard replica read saturation warning',
      at: '2026-12-01T15:45:00+05:30',
    },
    {
      id: 'alt_008',
      service: 'catalog',
      severity: 4,
      title: 'Catalog background reindex completed with minor warnings',
      at: '2026-12-01T17:10:00+05:30',
    },
  ]
}

function generateLogs(rng: SeededRng): LogEvent[] {
  const logs: LogEvent[] = []

  // Periodic baseline info logs across all services every 30 minutes
  const thirtyMinutes = 30 * 60 * 1000
  for (let ms = START_MS; ms <= END_MS; ms += thirtyMinutes) {
    for (const service of SERVICES) {
      const jitterMs = Math.min(END_MS, ms + rng.int(0, 120_000))
      logs.push({
        at: toIstIso(jitterMs),
        service,
        level: 'info',
        message: `${service} healthcheck ok (active workers=${rng.int(8, 24)})`,
      })
    }
  }

  // Incident & deploy narrative logs at exact IST milestones
  const incidentLogs: LogEvent[] = [
    {
      at: toIstIso(CHECKOUT_BAD_DEPLOY_MS),
      service: 'checkout',
      level: 'info',
      message: 'Deployed checkout v2.14.0 (rohan.sharma) — enabled strict gateway-b routing',
    },
    {
      at: '2026-12-01T13:02:00+05:30',
      service: 'payments',
      level: 'error',
      message: 'Upstream call to gateway-b timed out after 5000ms (GATEWAY_TIMEOUT)',
    },
    {
      at: '2026-12-01T13:08:00+05:30',
      service: 'checkout',
      level: 'error',
      message: 'Order confirmation failed: payments returned GATEWAY_TIMEOUT on gateway-b',
    },
    {
      at: '2026-12-01T13:15:00+05:30',
      service: 'payments',
      level: 'error',
      message: 'Error budget burn rate critical: gateway-b failure rate >70% (GATEWAY_TIMEOUT)',
    },
    {
      at: '2026-12-01T13:26:00+05:30',
      service: 'payments',
      level: 'warn',
      message: 'Circuit breaker half-open on gateway-b; gateway-a remains healthy',
    },
    {
      at: '2026-12-01T13:35:00+05:30',
      service: 'checkout',
      level: 'error',
      message: 'Elevated 504 responses correlated with v2.14.0 and gateway-b timeouts',
    },
    {
      at: toIstIso(CHECKOUT_ROLLBACK_MS),
      service: 'checkout',
      level: 'warn',
      message: 'Initiated rollback of checkout from v2.14.0 to v2.13.2',
    },
    {
      at: '2026-12-01T13:55:00+05:30',
      service: 'payments',
      level: 'warn',
      message: 'gateway-b timeout rate declining following checkout rollback to v2.13.2',
    },
    {
      at: toIstIso(ERROR_RECOVERY_MS),
      service: 'payments',
      level: 'info',
      message: 'payments errorRate returned to baseline (<1%)',
    },
    {
      at: '2026-12-01T15:33:00+05:30',
      service: 'search',
      level: 'warn',
      message: 'Query latency p95 climbing past 320ms on product index shard-2',
    },
    {
      at: '2026-12-01T15:52:00+05:30',
      service: 'search',
      level: 'error',
      message: 'Search latencyP95 at 365ms (~3x baseline) during synonym cache rebuild',
    },
    {
      at: '2026-12-01T16:32:00+05:30',
      service: 'search',
      level: 'info',
      message: 'Search synonym cache warmed; latencyP95 recovered to ~120ms baseline',
    },
  ]

  logs.push(...incidentLogs)
  logs.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  return logs
}

/**
 * Generates a deterministic 24-hour synthetic dataset ending at 2026-12-01T18:00:00+05:30.
 */
export function generateSeedData(seed: number = DEFAULT_SEED): SeedDataset {
  const rng = createRng(seed)

  return {
    seed,
    windowStart: WINDOW_START,
    windowEnd: WINDOW_END,
    alerts: generateAlerts(),
    deploys: generateDeploys(),
    logs: generateLogs(rng),
    metrics: generateMetrics(rng),
    transactions: generateTransactions(rng),
  }
}
