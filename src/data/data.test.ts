import { describe, expect, it } from 'vitest'
import { dataService } from './dataService'
import { createMockDataService } from './mockDataService'
import { createRng } from './random'
import {
  DEFAULT_SEED,
  gatewayIncidentIntensity,
  generateSeedData,
  SERVICES,
  WINDOW_END,
  WINDOW_START,
} from './seed'

function average(values: number[]): number {
  return values.reduce((sum, v) => sum + v, 0) / values.length
}

/**
 * Computes a deterministic SHA-256 hex digest of a JSON-serializable value
 * using Web Crypto so tests type-check without Node-only module declarations.
 */
async function sha256Hex(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(value))
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

describe('seeded random and deterministic generation', () => {
  it('produces identical PRNG sequences for the same seed', () => {
    const a = createRng(12345)
    const b = createRng(12345)

    const seqA = Array.from({ length: 20 }, () => a.next())
    const seqB = Array.from({ length: 20 }, () => b.next())

    expect(seqA).toEqual(seqB)
  })

  it('generates identical 24h datasets for the same seed and differs for another seed', () => {
    const first = generateSeedData(DEFAULT_SEED)
    const second = generateSeedData(DEFAULT_SEED)
    const different = generateSeedData(99999)

    expect(first).toEqual(second)
    expect(first.transactions).not.toEqual(different.transactions)
    expect(first.windowStart).toBe(WINDOW_START)
    expect(first.windowEnd).toBe(WINDOW_END)
  })

  it('produces 5-minute metrics for all services, ~2000 transactions, and required alert severities', async () => {
    const alerts = await dataService.getAlerts()
    const deploys = await dataService.getDeploys()
    const txns = await dataService.getTransactions(WINDOW_START, WINDOW_END)

    // 24 hours at 5-minute cadence inclusive of both endpoints = 289 points
    for (const service of SERVICES) {
      const err = await dataService.getMetric(service, 'errorRate')
      const lat = await dataService.getMetric(service, 'latencyP95')
      const vol = await dataService.getMetric(service, 'volume')
      expect(err).toHaveLength(289)
      expect(lat).toHaveLength(289)
      expect(vol).toHaveLength(289)
      expect(err[0].at).toBe(WINDOW_START)
      expect(err[err.length - 1].at).toBe(WINDOW_END)
    }

    expect(txns.length).toBeGreaterThanOrEqual(1900)
    expect(txns.length).toBeLessThanOrEqual(2100)
    const gateways = new Set(txns.map((t) => t.gateway))
    expect(gateways).toEqual(new Set(['gateway-a', 'gateway-b']))

    // Severity breakdown: >=1 P1, >=2 P2, and several P3/P4
    expect(alerts.filter((a) => a.severity === 1).length).toBeGreaterThanOrEqual(1)
    expect(alerts.filter((a) => a.severity === 2).length).toBeGreaterThanOrEqual(2)
    expect(
      alerts.filter((a) => a.severity === 3 || a.severity === 4).length,
    ).toBeGreaterThanOrEqual(3)

    // Incident deploys at 12:55 and 13:45 IST
    expect(deploys).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          service: 'checkout',
          version: 'v2.14.0',
          at: '2026-12-01T12:55:00+05:30',
        }),
        expect.objectContaining({
          service: 'checkout',
          version: 'v2.13.2',
          at: '2026-12-01T13:45:00+05:30',
        }),
      ]),
    )
  })
})

describe('gateway-b failure spike and payments recovery (13:00-14:10 IST)', () => {
  it('spikes failed gateway-b transactions with GATEWAY_TIMEOUT between 13:00 and 13:40 IST', async () => {
    const incidentTxns = await dataService.getTransactions(
      '2026-12-01T13:00:00+05:30',
      '2026-12-01T13:40:00+05:30',
    )
    const baselineTxns = await dataService.getTransactions(
      '2026-12-01T10:00:00+05:30',
      '2026-12-01T12:00:00+05:30',
    )

    const gwBIncident = incidentTxns.filter((t) => t.gateway === 'gateway-b')
    const gwAIncident = incidentTxns.filter((t) => t.gateway === 'gateway-a')
    const gwBBaseline = baselineTxns.filter((t) => t.gateway === 'gateway-b')

    const gwBIncidentTimeouts = gwBIncident.filter(
      (t) => t.status === 'failed' && t.errorCode === 'GATEWAY_TIMEOUT',
    )
    const gwAFailed = gwAIncident.filter((t) => t.status === 'failed')
    const gwBBaselineFailed = gwBBaseline.filter((t) => t.status === 'failed')

    expect(gwBIncident.length).toBeGreaterThan(15)
    expect(gwBIncidentTimeouts.length / gwBIncident.length).toBeGreaterThan(0.5)
    expect(gwAFailed.length / gwAIncident.length).toBeLessThan(0.1)
    expect(gwBBaselineFailed.length / gwBBaseline.length).toBeLessThan(0.1)
  })

  it('elevates payments errorRate during 13:00-13:40 and returns it to normal by 14:10 IST', async () => {
    const points = await dataService.getMetric('payments', 'errorRate')

    const inRange = (from: string, to: string) => {
      const f = Date.parse(from)
      const t = Date.parse(to)
      return points
        .filter((p) => {
          const ms = Date.parse(p.at)
          return ms >= f && ms <= t
        })
        .map((p) => p.value)
    }

    const baselineAvg = average(
      inRange('2026-12-01T09:00:00+05:30', '2026-12-01T12:30:00+05:30'),
    )
    const incidentAvg = average(
      inRange('2026-12-01T13:00:00+05:30', '2026-12-01T13:40:00+05:30'),
    )
    const recoveredAvg = average(
      inRange('2026-12-01T14:10:00+05:30', '2026-12-01T15:30:00+05:30'),
    )

    expect(incidentAvg).toBeGreaterThan(baselineAvg * 10)
    expect(recoveredAvg).toBeLessThan(baselineAvg * 1.5)
  })
})

describe('search latency spike (15:30-16:30 IST)', () => {
  it('increases search latencyP95 to ~3x baseline between 15:30 and 16:30 IST', async () => {
    const points = await dataService.getMetric('search', 'latencyP95')

    const spikeStart = Date.parse('2026-12-01T15:30:00+05:30')
    const spikeEnd = Date.parse('2026-12-01T16:30:00+05:30')

    const spikeValues: number[] = []
    const normalValues: number[] = []

    for (const point of points) {
      const ms = Date.parse(point.at)
      if (ms >= spikeStart && ms <= spikeEnd) {
        spikeValues.push(point.value)
      } else {
        normalValues.push(point.value)
      }
    }

    const ratio = average(spikeValues) / average(normalValues)
    expect(spikeValues.length).toBe(13)
    expect(ratio).toBeGreaterThan(2.5)
    expect(ratio).toBeLessThan(3.5)
  })
})

describe('time-range and service filtering', () => {
  it('filters transactions by time range and supports equivalent timezone offsets', async () => {
    const fromIst = '2026-12-01T13:00:00+05:30'
    const toIst = '2026-12-01T13:40:00+05:30'
    const istWindow = await dataService.getTransactions(fromIst, toIst)

    // Equivalent UTC timestamps for 13:00 and 13:40 IST
    const utcWindow = await dataService.getTransactions(
      '2026-12-01T07:30:00Z',
      '2026-12-01T08:10:00Z',
    )

    expect(istWindow.length).toBeGreaterThan(0)
    expect(istWindow).toEqual(utcWindow)

    const fromMs = Date.parse(fromIst)
    const toMs = Date.parse(toIst)
    for (const txn of istWindow) {
      const ms = Date.parse(txn.at)
      expect(ms).toBeGreaterThanOrEqual(fromMs)
      expect(ms).toBeLessThanOrEqual(toMs)
    }

    // Reversed or invalid ranges return empty arrays
    expect(await dataService.getTransactions(toIst, fromIst)).toEqual([])
    expect(await dataService.getTransactions('not-a-date', toIst)).toEqual([])
  })

  it('filters logs and deploys by service and time range without mutating internal state', async () => {
    const svc = createMockDataService(DEFAULT_SEED)

    const checkoutDeploys = await svc.getDeploys('checkout')
    expect(checkoutDeploys.length).toBeGreaterThan(0)
    expect(checkoutDeploys.every((d) => d.service === 'checkout')).toBe(true)

    const paymentLogs = await svc.getLogs(
      'payments',
      '2026-12-01T13:00:00+05:30',
      '2026-12-01T14:10:00+05:30',
    )
    expect(paymentLogs.length).toBeGreaterThan(0)
    expect(paymentLogs.every((l) => l.service === 'payments')).toBe(true)
    expect(
      paymentLogs.some((l) => l.message.includes('GATEWAY_TIMEOUT')),
    ).toBe(true)

    // Mutating returned array does not affect subsequent calls
    paymentLogs.pop()
    const refetched = await svc.getLogs(
      'payments',
      '2026-12-01T13:00:00+05:30',
      '2026-12-01T14:10:00+05:30',
    )
    expect(refetched.length).toBe(paymentLogs.length + 1)
  })
})

describe('baseline fingerprint before incident recovery changes', () => {
  it('matches the deterministic baseline snapshot for non-incident slices', async () => {
    const [searchLatencyP95, catalogErrorRate, authVolume, alerts, deploys, allTxns] =
      await Promise.all([
        dataService.getMetric('search', 'latencyP95'),
        dataService.getMetric('catalog', 'errorRate'),
        dataService.getMetric('auth', 'volume'),
        dataService.getAlerts(),
        dataService.getDeploys(),
        dataService.getTransactions(WINDOW_START, WINDOW_END),
      ])

    const incidentStartMs = Date.parse('2026-12-01T13:00:00+05:30')
    const incidentEndMs = Date.parse('2026-12-01T14:10:00+05:30')

    const gatewayATransactions = allTxns.filter((t) => t.gateway === 'gateway-a')
    const outsideIncidentTransactions = allTxns.filter((t) => {
      const ms = Date.parse(t.at)
      return ms < incidentStartMs || ms > incidentEndMs
    })

    const fingerprint = {
      searchLatencyP95: await sha256Hex(searchLatencyP95),
      catalogErrorRate: await sha256Hex(catalogErrorRate),
      authVolume: await sha256Hex(authVolume),
      alerts: await sha256Hex(alerts),
      deploys: await sha256Hex(deploys),
      gatewayATransactions: await sha256Hex(gatewayATransactions),
      outsideIncidentTransactions: await sha256Hex(outsideIncidentTransactions),
    }

    expect(fingerprint).toMatchSnapshot()
  })
})

describe('incident plateau through 13:45 rollback and recovery tail (Stage B)', () => {
  const parseIstTime = (hhmm: string): number =>
    Date.parse(`2026-12-01T${hhmm}:00+05:30`)

  it('keeps gatewayIncidentIntensity at 1 through 13:45, decays smoothly from 13:46 to 14:09, and hits 0 outside the window', () => {
    for (const hhmm of ['13:05', '13:30', '13:40', '13:45']) {
      expect(gatewayIncidentIntensity(parseIstTime(hhmm))).toBe(1)
    }

    expect(gatewayIncidentIntensity(parseIstTime('13:50'))).toBeCloseTo(0.56, 5)

    const tailMinutes: string[] = []
    for (let m = 46; m <= 59; m += 1) {
      tailMinutes.push(`13:${String(m).padStart(2, '0')}`)
    }
    for (let m = 0; m <= 9; m += 1) {
      tailMinutes.push(`14:${String(m).padStart(2, '0')}`)
    }

    const tailValues = tailMinutes.map((hhmm) =>
      gatewayIncidentIntensity(parseIstTime(hhmm)),
    )
    expect(tailValues[0]).toBeLessThan(1)
    for (let i = 1; i < tailValues.length; i += 1) {
      expect(tailValues[i]).toBeLessThan(tailValues[i - 1])
    }

    for (const hhmm of ['12:59', '14:10', '14:30', '15:00']) {
      expect(gatewayIncidentIntensity(parseIstTime(hhmm))).toBe(0)
    }
  })

  it('keeps payments errorRate elevated through 13:45 and recovered by 14:10', async () => {
    const points = await dataService.getMetric('payments', 'errorRate')

    const sliceValues = (fromHhmm: string, toHhmm: string): number[] => {
      const fromMs = parseIstTime(fromHhmm)
      const toMs = parseIstTime(toHhmm)
      return points
        .filter((p) => {
          const ms = Date.parse(p.at)
          return ms >= fromMs && ms < toMs
        })
        .map((p) => p.value)
    }

    const preIncident = sliceValues('10:00', '12:50')
    const plateau = sliceValues('13:10', '13:46')
    const recovered = sliceValues('14:10', '15:00')

    expect(preIncident.length).toBeGreaterThan(0)
    expect(plateau.length).toBeGreaterThan(0)
    expect(recovered.length).toBeGreaterThan(0)

    const preMax = Math.max(...preIncident)
    for (const value of plateau) {
      expect(value).toBeGreaterThan(preMax)
    }
    for (const value of recovered) {
      expect(value).toBeLessThanOrEqual(1.1 * preMax)
    }
  })

  it('keeps gateway-b failure rate elevated in [13:30, 13:45) and recovered in [14:10, 15:00)', async () => {
    const txns = await dataService.getTransactions(
      '2026-12-01T10:00:00+05:30',
      '2026-12-01T15:00:00+05:30',
    )
    const gwBTxns = txns.filter((t) => t.gateway === 'gateway-b')

    const failureRate = (fromHhmm: string, toHhmm: string): number => {
      const fromMs = parseIstTime(fromHhmm)
      const toMs = parseIstTime(toHhmm)
      const slice = gwBTxns.filter((t) => {
        const ms = Date.parse(t.at)
        return ms >= fromMs && ms < toMs
      })
      expect(slice.length).toBeGreaterThan(0)
      const failed = slice.filter((t) => t.status === 'failed').length
      return failed / slice.length
    }

    const baseRate = failureRate('10:00', '12:50')
    const base = Math.max(baseRate, 0.01)
    const plateauRate = failureRate('13:30', '13:45')
    const recoveredRate = failureRate('14:10', '15:00')

    expect(plateauRate).toBeGreaterThan(5 * base)
    expect(recoveredRate).toBeLessThanOrEqual(Math.max(2 * base, 0.1))
  })
})
