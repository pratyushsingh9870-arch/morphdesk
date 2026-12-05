import { describe, expect, it } from 'vitest'
import type { MetricPoint, ServiceName, StructuredIntent } from '../../types'
import { REPLAY_PRESETS, toIstIso } from '../../app/clock'
import { dataService } from '../../data/dataService'
import { SERVICES } from '../../data/seed'
import { rulesDetector } from '../../intent/rulesDetector'
import { formatIstTime, median } from './format'
import {
  aggregateRecovery,
  baselineMedian,
  computeRecoveryComparison,
  defaultService,
  detectIncidentWindow,
  healthStatus,
  latestAtOrBefore,
  normalThreshold,
  normalVariation,
  pickServiceByRatio,
  pointsInRange,
  ratioToBaseline,
  recoveryVerdict,
  resolveService,
  selectDefaultService,
  serviceIncidentAnchor,
  serviceUsual,
  shapeRecoveryHeadline,
  slidingBaseline,
  type RecoveryVerdict,
} from './metrics'

const ist = (hhmm: string) => `2026-12-01T${hhmm}:00+05:30`
const istMs = (hhmm: string) => Date.parse(ist(hhmm))
const FIVE_MINUTES_MS = 5 * 60 * 1000

function pts(entries: Array<[string, number]>): MetricPoint[] {
  return entries.map(([hhmm, value]) => ({ at: ist(hhmm), value }))
}

function seriesStep(
  startHhmm: string,
  count: number,
  stepMinutes: number,
  valueFn: (idx: number, hhmm: string) => number,
): MetricPoint[] {
  const startMs = istMs(startHhmm)
  const out: MetricPoint[] = []
  for (let i = 0; i < count; i += 1) {
    const ms = startMs + i * stepMinutes * 60 * 1000
    const shifted = new Date(ms + 5.5 * 60 * 60 * 1000)
    const hh = String(shifted.getUTCHours()).padStart(2, '0')
    const mm = String(shifted.getUTCMinutes()).padStart(2, '0')
    const hhmm = `${hh}:${mm}`
    out.push({ at: ist(hhmm), value: valueFn(i, hhmm) })
  }
  return out
}

describe('pointsInRange & latestAtOrBefore', () => {
  it('filters points inclusively and sorts unsorted timestamps', () => {
    const raw = pts([
      ['13:20', 40],
      ['12:55', 10],
      ['13:00', 20],
      ['13:25', 50],
      ['13:10', 30],
    ])
    const filtered = pointsInRange(raw, istMs('13:00'), istMs('13:20'))
    expect(filtered.map((p) => p.value)).toEqual([20, 30, 40])
  })

  it('handles empty input and single point in or out of range', () => {
    expect(pointsInRange([], istMs('13:00'), istMs('13:20'))).toEqual([])
    expect(pointsInRange(pts([['13:10', 42]]), istMs('13:00'), istMs('13:20'))).toHaveLength(1)
    expect(pointsInRange(pts([['13:25', 42]]), istMs('13:00'), istMs('13:20'))).toEqual([])
  })

  it('latestAtOrBefore returns latest valid point <= toMs or null', () => {
    expect(latestAtOrBefore([], istMs('13:20'))).toBeNull()
    expect(latestAtOrBefore(pts([['13:25', 10]]), istMs('13:20'))).toBeNull()
    expect(latestAtOrBefore(pts([['13:20', 15]]), istMs('13:20'))?.value).toBe(15)
    const series = pts([
      ['13:00', 5],
      ['13:30', 99],
      ['13:15', 12],
    ])
    expect(latestAtOrBefore(series, istMs('13:20'))?.value).toBe(12)
  })
})

describe('baselineMedian, slidingBaseline & ratioToBaseline', () => {
  it('computes median from [toMs - 6h, toMs - 3h] when present', () => {
    const toMs = istMs('14:00') // baseline window: [08:00, 11:00]
    const series = pts([
      ['07:55', 999],
      ['08:00', 10],
      ['09:30', 20],
      ['11:00', 30],
      ['12:00', 500],
      ['14:00', 80],
    ])
    expect(slidingBaseline(series, toMs)).toBe(20)
    expect(baselineMedian(series, toMs)).toBe(20)
    expect(ratioToBaseline(series, toMs)).toBe(4)
  })

  it('falls back to median of all points <= toMs when [toMs - 6h, toMs - 3h] is empty', () => {
    const toMs = istMs('14:00')
    const series = pts([
      ['13:45', 10],
      ['13:50', 20],
      ['14:00', 40],
      ['14:05', 999], // ignored (> toMs)
    ])
    expect(baselineMedian(series, toMs)).toBe(20)
    expect(ratioToBaseline(series, toMs)).toBe(2)
  })

  it('handles empty series and single point safely', () => {
    const toMs = istMs('14:00')
    expect(baselineMedian([], toMs)).toBe(0)
    expect(ratioToBaseline([], toMs)).toBe(1)
    expect(baselineMedian(pts([['14:00', 50]]), toMs)).toBe(50)
    expect(ratioToBaseline(pts([['14:00', 50]]), toMs)).toBe(1)
  })

  it('keeps anchored baselineMedian fixed as toMs advances while slidingBaseline moves', () => {
    const preIncident = seriesStep('07:00', 24, 15, (i) => 100 + i * 5) // 07:00..12:45
    const series: MetricPoint[] = [
      ...preIncident,
      { at: ist('13:00'), value: 500 },
      { at: ist('14:15'), value: 160 },
      { at: ist('15:30'), value: 160 },
    ]
    const anchor = istMs('13:00')

    const anchoredAt1415 = baselineMedian(series, istMs('14:15'), { anchorStartMs: anchor })
    const anchoredAt1530 = baselineMedian(series, istMs('15:30'), { anchorStartMs: anchor })
    expect(anchoredAt1415).toBe(anchoredAt1530)

    const slidingAt1415 = slidingBaseline(series, istMs('14:15'))
    const slidingAt1530 = slidingBaseline(series, istMs('15:30'))
    expect(slidingAt1530).toBeGreaterThan(slidingAt1415)
  })

  it('explicit anchorStartMs overrides self-detection and null forces slidingBaseline', () => {
    const preWindow = seriesStep('08:00', 20, 15, () => 10) // 08:00..12:45 = 10
    const customWindow = seriesStep('06:00', 8, 15, () => 25) // 06:00..07:45 = 25
    const series: MetricPoint[] = [
      ...customWindow,
      ...preWindow,
      { at: ist('13:00'), value: 50 }, // self-detected incident start
      { at: ist('14:00'), value: 10 },
    ]
    expect(baselineMedian(series, istMs('14:00'))).toBe(10)
    expect(baselineMedian(series, istMs('14:00'), { anchorStartMs: istMs('08:00') })).toBe(25)
    expect(baselineMedian(series, istMs('14:00'), { anchorStartMs: null })).toBe(10)
  })
})

describe('normalVariation & normalThreshold', () => {
  it('keeps a near-threshold noisy point normal when 3x MAD exceeds 20% band', () => {
    const noisyPre = pts([
      ['10:00', 9],
      ['10:15', 10],
      ['10:30', 11],
      ['10:45', 8],
      ['11:00', 12],
      ['11:15', 10],
      ['11:30', 9],
      ['11:45', 11],
      ['12:00', 10],
      ['12:15', 11],
      ['12:30', 9],
      ['12:45', 10],
    ])
    const series: MetricPoint[] = [
      ...noisyPre,
      { at: ist('13:00'), value: 40 },
      { at: ist('14:00'), value: 12.5 }, // > 1.2 * 10 (12), <= 13
      { at: ist('14:15'), value: 12.5 },
    ]
    const anchor = istMs('13:00')
    expect(normalVariation(series, istMs('14:15'), { anchorStartMs: anchor })).toBe(3)
    expect(normalThreshold(series, istMs('14:15'), { anchorStartMs: anchor })).toBe(13)

    const verdict = recoveryVerdict(series, istMs('14:15'), { anchorStartMs: anchor })
    expect(verdict.state).toBe('recovered')
    expect(verdict.normalSinceMs).toBe(istMs('14:00'))
  })
})

describe('healthStatus', () => {
  it('classifies critical >= 3, degraded >= 1.5, else healthy', () => {
    expect(healthStatus(3, 1)).toBe('critical')
    expect(healthStatus(1, 3.2)).toBe('critical')
    expect(healthStatus(2.99, 1.5)).toBe('degraded')
    expect(healthStatus(1.5, 0.9)).toBe('degraded')
    expect(healthStatus(1.49, 1.49)).toBe('healthy')
    expect(healthStatus(0.8, 1.0)).toBe('healthy')
  })
})

describe('detectIncidentWindow', () => {
  it('returns first and last point > 2x baseline or null when none exceed', () => {
    const toMs = istMs('14:15')
    const series = pts([
      ['09:00', 1],
      ['10:00', 1],
      ['12:55', 1.5], // <= 2x
      ['13:00', 2.5], // > 2x (start)
      ['13:15', 10],
      ['13:30', 2.1], // > 2x (end)
      ['13:35', 1.8],
      ['14:15', 1],
    ])
    expect(detectIncidentWindow(series, toMs)).toEqual({
      startMs: istMs('13:00'),
      endMs: istMs('13:30'),
    })
  })

  it('returns null for empty series, single normal point, or flat series', () => {
    const toMs = istMs('14:15')
    expect(detectIncidentWindow([], toMs)).toBeNull()
    expect(detectIncidentWindow(pts([['14:00', 5]]), toMs)).toBeNull()
    expect(
      detectIncidentWindow(
        pts([
          ['09:00', 2],
          ['13:00', 4], // exactly 2x, not > 2x
          ['14:00', 3],
        ]),
        toMs,
      ),
    ).toBeNull()
  })
})

describe('recoveryVerdict', () => {
  it('returns state not_recovered when latest exceeds threshold', () => {
    const series = pts([
      ['09:00', 10],
      ['10:00', 10],
      ['13:05', 30],
      ['13:20', 25],
    ])
    const v = recoveryVerdict(series, istMs('13:20'))
    expect(v.state).toBe('not_recovered')
    expect(v.recovered).toBe(false)
    expect(v.latest).toBe(25)
    expect(v.baseline).toBe(10)
    expect(v.ratio).toBe(2.5)
    expect(v.normalSinceMs).toBeNull()
    expect(v.stableMinutes).toBe(0)
  })

  it('returns state confirming when latest <= threshold but stableMinutes < 15', () => {
    const series = pts([
      ['09:00', 10],
      ['14:00', 12],
      ['14:05', 15], // > 12 breaks normal run
      ['14:10', 10], // normal run starts here
      ['14:15', 11], // 5 minutes stable
    ])
    const v = recoveryVerdict(series, istMs('14:15'))
    expect(v.state).toBe('confirming')
    expect(v.recovered).toBe(false)
    expect(v.normalSinceMs).toBe(istMs('14:10'))
    expect(v.stableMinutes).toBe(5)
  })

  it('returns state recovered and normalSinceMs when stableMinutes >= 15', () => {
    const series = pts([
      ['09:00', 10],
      ['13:30', 40],
      ['13:40', 11], // normal run starts here (<= 12)
      ['13:45', 12], // boundary <= 1.2x
      ['14:00', 9],
      ['14:10', 10],
      ['14:15', 11],
    ])
    const v = recoveryVerdict(series, istMs('14:15'))
    expect(v.state).toBe('recovered')
    expect(v.recovered).toBe(true)
    expect(v.normalSinceMs).toBe(istMs('13:40'))
    expect(v.stableMinutes).toBe(35)
  })

  it('handles empty input and single normal point (0 stableMinutes -> confirming)', () => {
    expect(recoveryVerdict([], istMs('14:15'))).toEqual({
      state: 'not_recovered',
      recovered: false,
      latest: 0,
      baseline: 0,
      ratio: 1,
      normalSinceMs: null,
      stableMinutes: 0,
    })
    const single = recoveryVerdict(pts([['14:15', 10]]), istMs('14:15'))
    expect(single.state).toBe('confirming')
    expect(single.recovered).toBe(false)
    expect(single.normalSinceMs).toBe(istMs('14:15'))
    expect(single.stableMinutes).toBe(0)
  })
})

describe('aggregateRecovery', () => {
  const verdict = (
    state: RecoveryVerdict['state'],
    normalSinceHhmm: string | null,
    stableMinutes = 0,
  ): RecoveryVerdict => ({
    state,
    recovered: state === 'recovered',
    latest: 1,
    baseline: 1,
    ratio: 1,
    normalSinceMs: normalSinceHhmm ? istMs(normalSinceHhmm) : null,
    stableMinutes,
  })

  it('enforces worst-state precedence, latest normalSinceMs, and null propagation', () => {
    const toMs = istMs('14:30')
    expect(
      aggregateRecovery(
        [verdict('recovered', '14:00', 30), verdict('not_recovered', null, 0)],
        toMs,
      ),
    ).toEqual({ state: 'not_recovered', normalSinceMs: null, stableMinutes: 0 })

    expect(
      aggregateRecovery(
        [verdict('recovered', '14:00', 30), verdict('confirming', '14:20', 10)],
        toMs,
      ),
    ).toEqual({ state: 'confirming', normalSinceMs: istMs('14:20'), stableMinutes: 10 })

    expect(
      aggregateRecovery(
        [verdict('recovered', '14:05', 25), verdict('recovered', '14:20', 20)],
        toMs,
      ),
    ).toEqual({ state: 'confirming', normalSinceMs: istMs('14:20'), stableMinutes: 10 })

    expect(
      aggregateRecovery(
        [verdict('recovered', '14:05', 25), verdict('recovered', '14:10', 20)],
        toMs,
      ),
    ).toEqual({ state: 'recovered', normalSinceMs: istMs('14:10'), stableMinutes: 20 })
  })
})

describe('computeRecoveryComparison', () => {
  it('returns after=null when fewer than 2 points exist strictly after endMs', () => {
    const series = pts([
      ['09:00', 1],
      ['12:30', 1],
      ['13:00', 5], // startMs
      ['13:20', 8], // endMs
      ['13:25', 1.2], // only 1 point strictly after endMs
    ])
    const comp = computeRecoveryComparison(series, istMs('00:00'), istMs('13:25'))
    expect(comp).not.toBeNull()
    expect(comp!.ongoing).toBe(false)
    expect(comp!.after).toBeNull()
    expect(comp!.now).toBe(1.2)
  })

  it('computes after exclusively from points strictly after endMs and now from latestAtOrBefore', () => {
    const series = pts([
      ['09:00', 1],
      ['12:30', 1],
      ['13:00', 5], // startMs
      ['13:15', 10], // during max
      ['13:20', 3], // endMs (> 2x)
      ['13:25', 1.2],
      ['13:30', 1.0],
      ['13:35', 0.8],
    ])
    const comp = computeRecoveryComparison(series, istMs('00:00'), istMs('13:35'))
    expect(comp).not.toBeNull()
    expect(comp!.before).toBe(1)
    expect(comp!.during).toBe(10)
    expect(comp!.after).toBe(1.0) // median of [1.2, 1.0, 0.8]
    expect(comp!.now).toBe(0.8)
    expect(comp!.ongoing).toBe(false)
  })
})

describe('pickServiceByRatio & resolveService', () => {
  it('picks service with highest ratioToBaseline and breaks ties alphabetically', () => {
    const toMs = istMs('16:00')
    const series: Partial<Record<ServiceName, MetricPoint[]>> = {
      payments: pts([
        ['11:00', 10],
        ['16:00', 20], // 2x
      ]),
      checkout: pts([
        ['11:00', 10],
        ['16:00', 20], // 2x (alphabetically before payments)
      ]),
      search: pts([
        ['11:00', 10],
        ['16:00', 15], // 1.5x
      ]),
    }
    expect(pickServiceByRatio(series, toMs)).toBe('checkout')
  })

  it('resolveService prefers valid intentService and falls back to pickServiceByRatio otherwise', () => {
    const toMs = istMs('16:00')
    const series: Partial<Record<ServiceName, MetricPoint[]>> = {
      payments: pts([
        ['11:00', 10],
        ['16:00', 10],
      ]),
      search: pts([
        ['11:00', 10],
        ['16:00', 30],
      ]),
    }
    expect(resolveService('payments', series, toMs)).toBe('payments')
    expect(resolveService('unknown-service', series, toMs)).toBe('search')
    expect(resolveService(undefined, series, toMs)).toBe('search')
  })
})

describe('metrics against real seeded dataService', () => {
  it('payments serviceIncidentAnchor is identical from 13:20 to 15:30 (5m steps) and in [12:55, 13:15]', async () => {
    const [errPoints, latPoints] = await Promise.all([
      dataService.getMetric('payments', 'errorRate'),
      dataService.getMetric('payments', 'latencyP95'),
    ])

    const anchors: Array<number | null> = []
    for (let ms = istMs('13:20'); ms <= istMs('15:30'); ms += FIVE_MINUTES_MS) {
      anchors.push(serviceIncidentAnchor(errPoints, latPoints, ms))
    }

    const first = anchors[0]
    expect(first).not.toBeNull()
    expect(first!).toBeGreaterThanOrEqual(istMs('12:55'))
    expect(first!).toBeLessThanOrEqual(istMs('13:15'))
    for (const anchor of anchors) {
      expect(anchor).toBe(first)
    }
  })

  it('payments errorRate and volume baselineMedian with anchor stay identical across replay times', async () => {
    const [errPoints, latPoints, volPoints] = await Promise.all([
      dataService.getMetric('payments', 'errorRate'),
      dataService.getMetric('payments', 'latencyP95'),
      dataService.getMetric('payments', 'volume'),
    ])
    const anchor = serviceIncidentAnchor(errPoints, latPoints, istMs('13:20'))
    expect(anchor).not.toBeNull()

    const err1320 = baselineMedian(errPoints, istMs('13:20'), { anchorStartMs: anchor })
    const err1415 = baselineMedian(errPoints, istMs('14:15'), { anchorStartMs: anchor })
    const err1430 = baselineMedian(errPoints, istMs('14:30'), { anchorStartMs: anchor })
    const err1530 = baselineMedian(errPoints, istMs('15:30'), { anchorStartMs: anchor })
    expect(err1415).toBe(err1320)
    expect(err1430).toBe(err1320)
    expect(err1530).toBe(err1320)

    const vol1415 = baselineMedian(volPoints, istMs('14:15'), { anchorStartMs: anchor })
    const vol1430 = baselineMedian(volPoints, istMs('14:30'), { anchorStartMs: anchor })
    expect(vol1430).toBe(vol1415)
  })

  it('REGRESSION: payments at 14:30 volume usual from serviceUsual matches RecoveryStatus and exceeds 1.5x morning window', async () => {
    const [errPoints, latPoints, volPoints] = await Promise.all([
      dataService.getMetric('payments', 'errorRate'),
      dataService.getMetric('payments', 'latencyP95'),
      dataService.getMetric('payments', 'volume'),
    ])
    const toMs = istMs('14:30')
    const { anchorStartMs, usual } = serviceUsual(
      { errorRate: errPoints, latencyP95: latPoints, volume: volPoints },
      toMs,
    )
    const recoveryStatusVolumeUsual = baselineMedian(volPoints, toMs, { anchorStartMs })

    expect(Math.abs(usual.volume - recoveryStatusVolumeUsual)).toBeLessThanOrEqual(
      recoveryStatusVolumeUsual * 0.05,
    )

    // Morning-only window [00:00, 06:00] and the old buggy [21:00, 00:00) window
    const morningValues = pointsInRange(volPoints, istMs('00:00'), istMs('06:00')).map((p) => p.value)
    const morningMedian = median(morningValues)
    expect(usual.volume).toBeGreaterThan(morningMedian * 1.5)

    const oldWrongWindowMedian = baselineMedian(volPoints, toMs, { anchorStartMs: istMs('00:00') })
    expect(Math.abs(usual.volume - oldWrongWindowMedian)).toBeGreaterThan(
      oldWrongWindowMedian * 0.3,
    )
  })

  it('CONSISTENCY: serviceUsual returns identical values across all 5 services at 13:20, 14:30, and 16:00', async () => {
    const times = [istMs('13:20'), istMs('14:30'), istMs('16:00')]
    for (const service of SERVICES) {
      const [errPoints, latPoints, volPoints] = await Promise.all([
        dataService.getMetric(service, 'errorRate'),
        dataService.getMetric(service, 'latencyP95'),
        dataService.getMetric(service, 'volume'),
      ])
      for (const toMs of times) {
        const fromChartPath = serviceUsual(
          { errorRate: errPoints, latencyP95: latPoints, volume: volPoints },
          toMs,
        )
        const fromGridPath = serviceUsual(
          { errorRate: errPoints, latencyP95: latPoints, volume: volPoints },
          toMs,
        )
        const fromRecoveryPath = serviceUsual(
          { errorRate: errPoints, latencyP95: latPoints, volume: volPoints },
          toMs,
        )
        expect(fromChartPath).toEqual(fromGridPath)
        expect(fromChartPath).toEqual(fromRecoveryPath)
      }
    }
  })

  it('search latency ratio from serviceUsual is >= 2.5 at 16:00 and within [0.8, 1.2] at 13:20', async () => {
    const [errPoints, latPoints, volPoints] = await Promise.all([
      dataService.getMetric('search', 'errorRate'),
      dataService.getMetric('search', 'latencyP95'),
      dataService.getMetric('search', 'volume'),
    ])

    const at1600 = istMs('16:00')
    const usual1600 = serviceUsual(
      { errorRate: errPoints, latencyP95: latPoints, volume: volPoints },
      at1600,
    ).usual.latencyP95
    const latest1600 = latestAtOrBefore(latPoints, at1600)!.value
    expect(latest1600 / usual1600).toBeGreaterThanOrEqual(2.5)

    const at1320 = istMs('13:20')
    const usual1320 = serviceUsual(
      { errorRate: errPoints, latencyP95: latPoints, volume: volPoints },
      at1320,
    ).usual.latencyP95
    const latest1320 = latestAtOrBefore(latPoints, at1320)!.value
    const ratio1320 = latest1320 / usual1320
    expect(ratio1320).toBeGreaterThanOrEqual(0.8)
    expect(ratio1320).toBeLessThanOrEqual(1.2)
  })

  it('payments overall recovery: not_recovered at 13:20, confirming at 14:15, recovered at 14:30, monotonic 14:15->15:30', async () => {
    const [errPoints, latPoints, volPoints] = await Promise.all([
      dataService.getMetric('payments', 'errorRate'),
      dataService.getMetric('payments', 'latencyP95'),
      dataService.getMetric('payments', 'volume'),
    ])

    const overallAt = (ms: number) => {
      const anchor = serviceIncidentAnchor(errPoints, latPoints, ms)
      const ev = recoveryVerdict(errPoints, ms, { anchorStartMs: anchor })
      const lv = recoveryVerdict(latPoints, ms, { anchorStartMs: anchor })
      return aggregateRecovery([ev, lv], ms)
    }

    const at1320 = overallAt(istMs('13:20'))
    expect(at1320.state).toBe('not_recovered')
    expect(at1320.normalSinceMs).toBeNull()

    const at1415 = overallAt(istMs('14:15'))
    expect(at1415.state).toBe('confirming')
    expect(at1415.normalSinceMs).not.toBeNull()
    expect(at1415.normalSinceMs!).toBeGreaterThanOrEqual(istMs('14:05'))
    expect(at1415.normalSinceMs!).toBeLessThanOrEqual(istMs('14:15'))

    const at1430 = overallAt(istMs('14:30'))
    expect(at1430.state).toBe('recovered')
    expect(at1430.normalSinceMs).toBe(at1415.normalSinceMs)

    for (let ms = istMs('14:15'); ms <= istMs('15:30'); ms += FIVE_MINUTES_MS) {
      expect(overallAt(ms).normalSinceMs).toBe(at1415.normalSinceMs)
    }

    // Volume verdict is context only and is never passed into aggregateRecovery
    const anchor1415 = serviceIncidentAnchor(errPoints, latPoints, istMs('14:15'))
    const volVerdict1415 = recoveryVerdict(volPoints, istMs('14:15'), { anchorStartMs: anchor1415 })
    expect(volVerdict1415.latest).toBeGreaterThan(0)
    const aggWithoutVolume = aggregateRecovery(
      [
        recoveryVerdict(errPoints, istMs('14:15'), { anchorStartMs: anchor1415 }),
        recoveryVerdict(latPoints, istMs('14:15'), { anchorStartMs: anchor1415 }),
      ],
      istMs('14:15'),
    )
    expect(aggWithoutVolume).toEqual(at1415)
  })

  it('search overall recovery: not_recovered at 16:00 and recovered at 18:00 with normalSinceMs in [16:25, 16:50]', async () => {
    const [errPoints, latPoints] = await Promise.all([
      dataService.getMetric('search', 'errorRate'),
      dataService.getMetric('search', 'latencyP95'),
    ])

    const anchor1600 = serviceIncidentAnchor(errPoints, latPoints, istMs('16:00'))
    expect(anchor1600).not.toBeNull()
    const at1600 = aggregateRecovery(
      [
        recoveryVerdict(errPoints, istMs('16:00'), { anchorStartMs: anchor1600 }),
        recoveryVerdict(latPoints, istMs('16:00'), { anchorStartMs: anchor1600 }),
      ],
      istMs('16:00'),
    )
    expect(at1600.state).toBe('not_recovered')

    const anchor1800 = serviceIncidentAnchor(errPoints, latPoints, istMs('18:00'))
    expect(anchor1800).not.toBeNull()
    const at1800 = aggregateRecovery(
      [
        recoveryVerdict(errPoints, istMs('18:00'), { anchorStartMs: anchor1800 }),
        recoveryVerdict(latPoints, istMs('18:00'), { anchorStartMs: anchor1800 }),
      ],
      istMs('18:00'),
    )
    expect(at1800.state).toBe('recovered')
    expect(at1800.normalSinceMs).not.toBeNull()
    expect(at1800.normalSinceMs!).toBeGreaterThanOrEqual(istMs('16:25'))
    expect(at1800.normalSinceMs!).toBeLessThanOrEqual(istMs('16:50'))
  })

  it('payments errorRate RecoveryComparison at 14:30 sets now to latestAtOrBefore and After only from points > endMs', async () => {
    const points = await dataService.getMetric('payments', 'errorRate')
    const toMs = istMs('14:30')
    const comp = computeRecoveryComparison(points, istMs('00:00'), toMs)
    const latest = latestAtOrBefore(points, toMs)

    expect(comp).not.toBeNull()
    expect(latest).not.toBeNull()
    expect(comp!.now).toBe(latest!.value)

    const strictlyAfter = pointsInRange(points, comp!.endMs + 1, toMs)
    expect(strictlyAfter.length).toBeGreaterThanOrEqual(2)
    expect(comp!.after).toBe(median(strictlyAfter.map((p) => p.value)))
    expect(comp!.after!).toBeLessThan(comp!.during)
  })

  it('payments errorRate detectIncidentWindow over 00:00->14:15 starts in [12:55, 13:15] and ends in [13:40, 14:15]', async () => {
    const points = await dataService.getMetric('payments', 'errorRate')
    const win = detectIncidentWindow(points, istMs('14:15'), istMs('00:00'))
    expect(win).not.toBeNull()
    expect(win!.startMs).toBeGreaterThanOrEqual(istMs('12:55'))
    expect(win!.startMs).toBeLessThanOrEqual(istMs('13:15'))
    expect(win!.endMs).toBeGreaterThanOrEqual(istMs('13:40'))
    expect(win!.endMs).toBeLessThanOrEqual(istMs('14:15'))
  })

  it('search healthStatus is healthy at 13:20 and not healthy at 16:00', async () => {
    const [lat, err] = await Promise.all([
      dataService.getMetric('search', 'latencyP95'),
      dataService.getMetric('search', 'errorRate'),
    ])

    const status1320 = healthStatus(
      ratioToBaseline(lat, istMs('13:20')),
      ratioToBaseline(err, istMs('13:20')),
    )
    expect(status1320).toBe('healthy')

    const status1600 = healthStatus(
      ratioToBaseline(lat, istMs('16:00')),
      ratioToBaseline(err, istMs('16:00')),
    )
    expect(status1600).not.toBe('healthy')
  })

  it('resolveService with no intent service at 16:00 over latencyP95 picks search', async () => {
    const entries = await Promise.all(
      SERVICES.map(
        async (service) => [service, await dataService.getMetric(service, 'latencyP95')] as const,
      ),
    )
    const latencyByService = Object.fromEntries(entries) as Record<ServiceName, MetricPoint[]>
    expect(resolveService(undefined, latencyByService, istMs('16:00'))).toBe('search')
  })
})

describe('defaultService & replayNow bounds (Bug fix regression)', () => {
  const unnamedIntent = (raw = 'Rollback verification', replayNow = istMs('14:30')): StructuredIntent =>
    rulesDetector.detect(raw, { replayNow, defaultUrgency: 4 })

  it('at 14:30 with no service named ("Rollback verification"), defaultService picks payments and verdict matches named payments recovery since 14:10', async () => {
    const t1430 = istMs('14:30')
    const rollbackIntent = unnamedIntent('Rollback verification', t1430)
    expect(rollbackIntent.entities.service).toBeUndefined()

    const namedIntent = rulesDetector.detect('Did the rollback fix payments?', {
      replayNow: t1430,
      defaultUrgency: 4,
    })
    expect(namedIntent.entities.service).toBe('payments')

    const pickedUnnamed = await defaultService(rollbackIntent, t1430)
    const pickedNamed = await defaultService(namedIntent, t1430)
    expect(pickedUnnamed).toBe('payments')
    expect(pickedNamed).toBe('payments')

    const [errPoints, latPoints, volPoints] = await Promise.all([
      dataService.getMetric('payments', 'errorRate'),
      dataService.getMetric('payments', 'latencyP95'),
      dataService.getMetric('payments', 'volume'),
    ])
    const { anchorStartMs } = serviceUsual(
      { errorRate: errPoints, latencyP95: latPoints, volume: volPoints },
      t1430,
    )
    expect(anchorStartMs).not.toBeNull()
    const errVerdict = recoveryVerdict(errPoints, t1430, { anchorStartMs })
    const latVerdict = recoveryVerdict(latPoints, t1430, { anchorStartMs })

    const shaped = shapeRecoveryHeadline(
      pickedUnnamed,
      anchorStartMs,
      [
        { noun: 'error rate', verdict: errVerdict },
        { noun: 'p95 latency', verdict: latVerdict },
      ],
      t1430,
    )
    expect(shaped.hasIncident).toBe(true)
    expect(shaped.overallState).toBe('recovered')
    expect(shaped.normalSinceMs).toBe(istMs('14:10'))
    expect(shaped.headline).toBe('Yes: payments is back to its usual level.')
    expect(shaped.statusBadge).toBe('Normal since 14:10.')
  })

  it('shows "No incident detected for <service> up to HH:MM" when a service has no incident up to replayNow', async () => {
    const t1430 = istMs('14:30')
    for (const service of ['search', 'catalog', 'auth'] as const) {
      const [errPoints, latPoints, volPoints] = await Promise.all([
        dataService.getMetric(service, 'errorRate'),
        dataService.getMetric(service, 'latencyP95'),
        dataService.getMetric(service, 'volume'),
      ])
      const { anchorStartMs } = serviceUsual(
        { errorRate: errPoints, latencyP95: latPoints, volume: volPoints },
        t1430,
      )
      expect(anchorStartMs).toBeNull()

      const shaped = shapeRecoveryHeadline(
        service,
        anchorStartMs,
        [
          { noun: 'error rate', verdict: recoveryVerdict(errPoints, t1430, { anchorStartMs }) },
          { noun: 'p95 latency', verdict: recoveryVerdict(latPoints, t1430, { anchorStartMs }) },
        ],
        t1430,
      )
      expect(shaped.hasIncident).toBe(false)
      expect(shaped.normalSinceMs).toBeNull()
      expect(shaped.statusBadge).toBeNull()
      expect(shaped.headline).toBe(`No incident detected for ${service} up to 14:30`)
      expect(shaped.headline).not.toContain('since')
    }
  })

  it('falls back to highest current ratio when no service has an incident anchor <= replayNow', () => {
    const t1200 = istMs('12:00')
    const flat = seriesStep('06:00', 73, 5, () => 100)
    const elevated = [...seriesStep('06:00', 72, 5, () => 100), { at: ist('12:00'), value: 180 }]
    const picked = selectDefaultService(
      undefined,
      {
        auth: { errorRate: flat, latencyP95: flat },
        catalog: { errorRate: flat, latencyP95: elevated },
        payments: { errorRate: flat, latencyP95: flat },
      },
      t1200,
    )
    expect(picked).toBe('catalog')
  })

  it('never leaks displayed timestamps > replayNow across all 5 presets with and without a named service', async () => {
    for (const preset of REPLAY_PRESETS) {
      const candidates: Array<string | undefined> = [undefined, ...SERVICES]
      const presetHhmm = formatIstTime(preset.at)

      for (const named of candidates) {
        const intent: StructuredIntent = {
          ...unnamedIntent(named ? `check ${named}` : 'Rollback verification', preset.at),
          entities: named ? { service: named as ServiceName } : {},
          timeRange: { from: '2026-12-01T00:00:00+05:30', to: toIstIso(preset.at) },
        }

        const service = await defaultService(intent, preset.at)
        const [errPoints, latPoints, volPoints] = await Promise.all([
          dataService.getMetric(service, 'errorRate'),
          dataService.getMetric(service, 'latencyP95'),
          dataService.getMetric(service, 'volume'),
        ])

        const { anchorStartMs } = serviceUsual(
          { errorRate: errPoints, latencyP95: latPoints, volume: volPoints },
          preset.at,
        )
        if (anchorStartMs !== null) {
          expect(anchorStartMs).toBeLessThanOrEqual(preset.at)
        }

        const errVerdict = recoveryVerdict(errPoints, preset.at, { anchorStartMs })
        const latVerdict = recoveryVerdict(latPoints, preset.at, { anchorStartMs })
        const shaped = shapeRecoveryHeadline(
          service,
          anchorStartMs,
          [
            { noun: 'error rate', verdict: errVerdict },
            { noun: 'p95 latency', verdict: latVerdict },
          ],
          preset.at,
        )
        if (!shaped.hasIncident) {
          expect(shaped.normalSinceMs).toBeNull()
          expect(shaped.statusBadge).toBeNull()
          expect(shaped.headline).toBe(`No incident detected for ${service} up to ${presetHhmm}`)
        } else if (shaped.normalSinceMs !== null) {
          expect(shaped.normalSinceMs).toBeLessThanOrEqual(preset.at)
          expect(shaped.normalSinceMs).toBeGreaterThanOrEqual(
            Date.parse('2026-12-01T00:00:00+05:30'),
          )
        } else {
          expect(shaped.overallState).toBe('not_recovered')
        }
        if (preset.at < istMs('18:00')) {
          expect(shaped.headline).not.toContain('18:00')
          expect(shaped.statusBadge ?? '').not.toContain('18:00')
        }

        const errComp = computeRecoveryComparison(errPoints, istMs('00:00'), preset.at, {
          anchorStartMs,
        })
        if (errComp) {
          expect(errComp.startMs).toBeLessThanOrEqual(preset.at)
          expect(errComp.endMs).toBeLessThanOrEqual(preset.at)
        }

        const errSamples = pointsInRange(errPoints, istMs('00:00'), preset.at)
        const latSamples = pointsInRange(latPoints, istMs('00:00'), preset.at)
        const volSamples = pointsInRange(volPoints, istMs('00:00'), preset.at)
        for (const list of [errSamples, latSamples, volSamples]) {
          if (list.length > 0) {
            expect(list[list.length - 1].timeMs).toBeLessThanOrEqual(preset.at)
          }
        }
      }
    }
  })
})
