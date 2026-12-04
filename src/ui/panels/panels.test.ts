import { describe, expect, it } from 'vitest'
import type { Alert, MetricPoint, Transaction } from '../../types'
import { dataService } from '../../data/dataService'
import {
  formatAmount,
  formatIstTime,
  formatMs,
  formatPercent,
  median,
} from './format'
import { summarizeIncident } from './IncidentSummaryPanel'
import { narrowTxnDetails, shapeFailedTransactions } from './FailedTxnTablePanel'
import { groupFailures, narrowFailureCountText, narrowFailureLabel } from './FailureBreakdownPanel'
import {
  filterPointsInRange,
  isServiceName,
  pickLatencyService,
  summarizeLatencySeries,
} from './LatencyChartPanel'
import { MANIFESTS } from '../../registry/manifests'
import { PANEL_COMPONENTS } from './registry'
import { NARROW_PANEL_PX, isNarrowPanel } from './useContainerWidth'

const ist = (hhmm: string) => `2026-12-01T${hhmm}:00+05:30`

function makeTxns(count: number, status: Transaction['status'], gateway = 'gateway-b', errorCode = 'GATEWAY_TIMEOUT'): Transaction[] {
  return Array.from({ length: count }, (_, i) => {
    const minute = String(i % 60).padStart(2, '0')
    return {
      id: `txn-${status}-${i}`,
      at: `2026-12-01T13:${minute}:00+05:30`,
      amount: 100 + i,
      status,
      ...(status === 'failed' ? { errorCode } : {}),
      gateway,
    }
  })
}

describe('format helpers', () => {
  it('formats IST times from UTC Z and +05:30 strings and epoch ms regardless of host TZ', () => {
    expect(formatIstTime('2026-12-01T07:50:00Z')).toBe('13:20')
    expect(formatIstTime('2026-12-01T13:20:00+05:30')).toBe('13:20')
    expect(formatIstTime(Date.parse('2026-12-01T00:05:00+05:30'))).toBe('00:05')
    expect(formatIstTime('not-a-date')).toBe('--:--')
  })

  it('formats percentages, milliseconds, and INR amounts', () => {
    expect(formatPercent(84)).toBe('84%')
    expect(formatPercent(12.34, 1)).toBe('12.3%')
    expect(formatMs(412.4)).toBe('412 ms')
    expect(formatAmount(1240)).toBe('₹1,240')
  })

  it('computes median for empty, odd, and even arrays without mutating input', () => {
    expect(median([])).toBe(0)
    const unsorted = [300, 100, 200]
    expect(median(unsorted)).toBe(200)
    expect(unsorted).toEqual([300, 100, 200])
    expect(median([100, 200, 300, 400])).toBe(250)
  })
})

describe('summarizeIncident', () => {
  const replayNow = Date.parse(ist('13:20'))

  it('picks the most severe active alert within the trailing 60 minutes and computes 15m failure rate', () => {
    const alerts: Alert[] = [
      { id: 'old', service: 'auth', severity: 1, title: 'Old P1', at: ist('12:00') },
      { id: 'a2', service: 'checkout', severity: 2, title: 'Checkout errors', at: ist('13:06') },
      { id: 'a1', service: 'payments', severity: 1, title: 'Gateway timeout spike', at: ist('13:04') },
      { id: 'future', service: 'search', severity: 1, title: 'Future P1', at: ist('13:25') },
    ]
    const txns = [...makeTxns(3, 'failed'), ...makeTxns(7, 'success')]
    const res = summarizeIncident(alerts, replayNow, txns)

    expect(res.urgency).toBe(1)
    expect(res.activeCount).toBe(2)
    expect(res.topAlert?.id).toBe('a1')
    expect(res.headline).toBe('Gateway timeout spike since 13:04')
    expect(res.recentFailureRatePct).toBe(30)
  })

  it('returns an explicit empty-state headline when no active alerts exist', () => {
    const alerts: Alert[] = [
      { id: 'old', service: 'auth', severity: 1, title: 'Old alert', at: ist('12:20') },
    ]
    const res = summarizeIncident(alerts, replayNow)
    expect(res.urgency).toBe(4)
    expect(res.activeCount).toBe(0)
    expect(res.topAlert).toBeNull()
    expect(res.headline).toBe('No active alerts at 13:20')
  })
})

describe('shapeFailedTransactions', () => {
  const txns = [
    ...makeTxns(22, 'failed', 'gateway-b', 'GATEWAY_TIMEOUT'),
    ...makeTxns(3, 'failed', 'gateway-a', 'CARD_DECLINED'),
    ...makeTxns(25, 'success', 'gateway-a'),
  ]

  it('respects the 5 / 10 / 20 row limits for focus / comfortable / compact', () => {
    const base = { from: ist('13:00'), to: ist('13:20') }
    expect(shapeFailedTransactions(txns, { ...base, density: 'focus' }).rows).toHaveLength(5)
    expect(shapeFailedTransactions(txns, { ...base, density: 'comfortable' }).rows).toHaveLength(10)
    expect(shapeFailedTransactions(txns, { ...base, density: 'compact' }).rows).toHaveLength(20)
  })

  it('sorts failed transactions newest first and filters by errorCode when provided', () => {
    const res = shapeFailedTransactions(txns, {
      from: ist('13:00'),
      to: ist('13:20'),
      density: 'comfortable',
      errorCode: 'CARD_DECLINED',
    })
    expect(res.totalMatchedFailures).toBe(3)
    expect(res.rows.every((r) => r.errorCode === 'CARD_DECLINED')).toBe(true)
    expect(Date.parse(res.rows[0].at)).toBeGreaterThanOrEqual(Date.parse(res.rows[1].at))
    expect(res.headline).toContain('3 failed transactions matching CARD_DECLINED since 13:00')
    expect(res.headline).toContain('6.0% of attempts')
  })

  it('produces a clear empty-state headline when no failures match', () => {
    const res = shapeFailedTransactions(makeTxns(5, 'success'), {
      from: ist('13:00'),
      to: ist('13:20'),
      density: 'focus',
    })
    expect(res.rows).toEqual([])
    expect(res.headline).toBe('No failed transactions between 13:00 and 13:20')
  })
})

describe('groupFailures', () => {
  const mixedTxns: Transaction[] = [
    ...makeTxns(10, 'failed', 'gateway-b', 'GATEWAY_TIMEOUT'),
    ...makeTxns(4, 'failed', 'gateway-a', 'CARD_DECLINED'),
    ...makeTxns(3, 'failed', 'gateway-b', 'BANK_REJECTED'),
    ...makeTxns(2, 'failed', 'gateway-a', 'VALIDATION_ERROR'),
    ...makeTxns(1, 'failed', 'gateway-a', 'INSUFFICIENT_FUNDS'),
    ...makeTxns(1, 'failed', 'gateway-b', 'CARD_DECLINED'),
    ...makeTxns(10, 'success'),
  ]

  it('groups failures by gateway + errorCode, sorts descending, and names top group in headline', () => {
    const res = groupFailures(mixedTxns, {
      from: ist('13:00'),
      to: ist('13:20'),
      density: 'comfortable',
    })
    expect(res.totalFailures).toBe(21)
    expect(res.groups[0].gateway).toBe('gateway-b')
    expect(res.groups[0].errorCode).toBe('GATEWAY_TIMEOUT')
    expect(res.groups[0].count).toBe(10)
    expect(res.headline).toBe('Most failures are GATEWAY_TIMEOUT on gateway-b (48%)')
  })

  it('limits groups to 3 / 5 / 8 for focus / comfortable / compact', () => {
    const base = { from: ist('13:00'), to: ist('13:20') }
    expect(groupFailures(mixedTxns, { ...base, density: 'focus' }).groups).toHaveLength(3)
    expect(groupFailures(mixedTxns, { ...base, density: 'comfortable' }).groups).toHaveLength(5)
    expect(groupFailures(mixedTxns, { ...base, density: 'compact' }).groups).toHaveLength(6)
  })

  it('returns an explicit empty-state headline when no failures exist', () => {
    const res = groupFailures(makeTxns(4, 'success'), {
      from: ist('13:00'),
      to: ist('13:20'),
      density: 'focus',
    })
    expect(res.groups).toEqual([])
    expect(res.headline).toBe('No failed transactions between 13:00 and 13:20')
  })
})

describe('latency helpers', () => {
  const fromMs = Date.parse(ist('15:00'))
  const toMs = Date.parse(ist('16:00'))

  const makePoints = (values: number[]): MetricPoint[] =>
    values.map((value, i) => ({
      at: `2026-12-01T15:${String(i * 10).padStart(2, '0')}:00+05:30`,
      value,
    }))

  it('validates known ServiceName values', () => {
    expect(isServiceName('search')).toBe(true)
    expect(isServiceName('payments')).toBe(true)
    expect(isServiceName('billing')).toBe(false)
    expect(isServiceName(undefined)).toBe(false)
  })

  it('filters metric points inclusively to the requested timeRange', () => {
    const pts: MetricPoint[] = [
      { at: ist('14:55'), value: 100 },
      { at: ist('15:00'), value: 120 },
      { at: ist('16:00'), value: 360 },
      { at: ist('16:05'), value: 999 },
    ]
    const filtered = filterPointsInRange(pts, fromMs, toMs)
    expect(filtered.map((p) => p.value)).toEqual([120, 360])
  })

  it('picks the service with highest latest p95 relative to its own median', () => {
    const chosen = pickLatencyService(
      {
        checkout: makePoints([200, 200, 200, 250]), // 1.25x
        payments: makePoints([210, 210, 210, 210]), // 1.0x
        search: makePoints([120, 130, 130, 412]), // ~3.17x
      },
      fromMs,
      toMs,
    )
    expect(chosen).toBe('search')
  })

  it('computes the latency headline against median usual level and handles empty series', () => {
    const summary = summarizeLatencySeries(
      'search',
      makePoints([130, 130, 130, 403]),
      fromMs,
      toMs,
    )
    expect(summary.usual).toBe(130)
    expect(summary.latest).toBe(403)
    expect(summary.headline).toBe('search p95 is 3.1× its usual level (403 ms vs 130 ms)')

    const empty = summarizeLatencySeries('search', [], fromMs, toMs)
    expect(empty.points).toEqual([])
    expect(empty.headline).toBe('No search p95 latency samples between 15:00 and 16:00')
  })

  it('reflects the 16:00 search spike and 13:20 baseline using real seeded dataService', async () => {
    const points = await dataService.getMetric('search', 'latencyP95')
    const startMs = Date.parse(ist('00:00'))

    const at1600Ms = Date.parse(ist('16:00'))
    const at1600 = summarizeLatencySeries('search', points, startMs, at1600Ms)
    expect(at1600.ratio).toBeGreaterThanOrEqual(2.5)
    expect(at1600.points[at1600.points.length - 1].timeMs).toBeLessThanOrEqual(at1600Ms)
    expect(at1600.latest).toBe(at1600.points[at1600.points.length - 1].value)

    const at1320Ms = Date.parse(ist('13:20'))
    const at1320 = summarizeLatencySeries('search', points, startMs, at1320Ms)
    expect(at1320.ratio).toBeGreaterThanOrEqual(0.8)
    expect(at1320.ratio).toBeLessThanOrEqual(1.2)
    expect(at1320.points[at1320.points.length - 1].timeMs).toBeLessThanOrEqual(at1320Ms)
    expect(at1320.latest).toBe(at1320.points[at1320.points.length - 1].value)
  })
})

describe('narrow-width panel helpers', () => {
  it('detects narrow panels strictly below 480px', () => {
    expect(NARROW_PANEL_PX).toBe(480)
    expect(isNarrowPanel(479)).toBe(true)
    expect(isNarrowPanel(480)).toBe(false)
    expect(isNarrowPanel(Number.POSITIVE_INFINITY)).toBe(false)
  })

  it('formats narrow failure breakdown labels and counts', () => {
    expect(narrowFailureLabel({ gateway: 'gateway-b', errorCode: 'GATEWAY_TIMEOUT' })).toBe(
      'gateway-b, GATEWAY_TIMEOUT',
    )
    expect(narrowFailureCountText({ count: 33, sharePct: 65 })).toBe('33 failures (65%)')
    expect(narrowFailureCountText({ count: 1, sharePct: 5 })).toBe('1 failure (5%)')
  })

  it('formats narrow failed-transaction details with fallback error code', () => {
    expect(
      narrowTxnDetails({ gateway: 'gateway-b', errorCode: 'GATEWAY_TIMEOUT', amount: 467 }),
    ).toEqual({
      gatewayAndError: 'gateway-b, GATEWAY_TIMEOUT',
      amount: '₹467',
    })
    expect(narrowTxnDetails({ gateway: 'gateway-a', amount: 1240 })).toEqual({
      gatewayAndError: 'gateway-a, UNKNOWN',
      amount: '₹1,240',
    })
  })
})

describe('REGISTRY COMPLETENESS', () => {
  it('every component id in MANIFESTS has a registered panel implementation in PANEL_COMPONENTS', () => {
    for (const manifest of MANIFESTS) {
      expect(PANEL_COMPONENTS[manifest.id]).toBeDefined()
    }
    expect(Object.keys(PANEL_COMPONENTS)).toHaveLength(MANIFESTS.length)
  })
})
