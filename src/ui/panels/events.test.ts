import { describe, expect, it } from 'vitest'
import { REPLAY_PRESETS } from '../../app/clock'
import { activeUrgency } from '../../app/urgency'
import { dataService } from '../../data/dataService'
import {
  DEFAULT_SEED,
  SERVICES,
  WINDOW_END,
  WINDOW_START,
  gatewayIncidentIntensity,
  generateSeedData,
} from '../../data/seed'
import type { Alert, ServiceName } from '../../types'
import {
  buildIncidentTimeline,
  groupRelatedLogs,
  isAlertActive,
  shapeAlertFeed,
  shapeDeployTimeline,
} from './events'

const seed = generateSeedData(DEFAULT_SEED)
const presetAt = (id: (typeof REPLAY_PRESETS)[number]['id']) =>
  REPLAY_PRESETS.find((p) => p.id === id)!.at

const DAY_START_MS = Date.parse('2026-12-01T00:00:00+05:30')

// Derive expected incident milestones directly from the seeded dataset (no hardcoded timestamps)
const checkoutDeploys = seed.deploys
  .filter((d) => d.service === 'checkout')
  .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
const seenCheckoutVersions = new Set<string>()
const rollbackDeploy = checkoutDeploys.find((d) => {
  if (seenCheckoutVersions.has(d.version)) return true
  seenCheckoutVersions.add(d.version)
  return false
})!
const rollbackMs = Date.parse(rollbackDeploy.at)
const badDeploy = checkoutDeploys
  .filter((d) => Date.parse(d.at) < rollbackMs)
  .slice(-1)[0]!
const badDeployMs = Date.parse(badDeploy.at)

// Find first 5-minute metric sample after badDeploy where gatewayIncidentIntensity > 0, and where it returns to 0 after rollback
const paymentsMetricTimes = seed.metrics.payments.errorRate.map((p) => Date.parse(p.at))
const incidentStartMs = paymentsMetricTimes.find(
  (ms) => ms >= badDeployMs && gatewayIncidentIntensity(ms) > 0,
)!
const errorRecoveryMs = paymentsMetricTimes.find(
  (ms) => ms > rollbackMs && gatewayIncidentIntensity(ms) === 0,
)!

async function loadAllMetricsByService() {
  const entries = await Promise.all(
    SERVICES.map(async (service) => {
      const [errorRate, latencyP95, volume] = await Promise.all([
        dataService.getMetric(service, 'errorRate'),
        dataService.getMetric(service, 'latencyP95'),
        dataService.getMetric(service, 'volume'),
      ])
      return [service, { errorRate, latencyP95, volume }] as const
    }),
  )
  return Object.fromEntries(entries) as Record<
    ServiceName,
    {
      errorRate: Awaited<ReturnType<typeof dataService.getMetric>>
      latencyP95: Awaited<ReturnType<typeof dataService.getMetric>>
      volume: Awaited<ReturnType<typeof dataService.getMetric>>
    }
  >
}

describe('AlertFeed helpers', () => {
  it('active count matches activeUrgency 60-minute window at 13:20, 14:30, and 16:00', async () => {
    const alerts = await dataService.getAlerts()
    const checkTimes = [presetAt('failures'), presetAt('recovery'), presetAt('latency')]

    for (const replayNow of checkTimes) {
      const feed = shapeAlertFeed(alerts, replayNow)
      const activeViaUrgency = alerts.filter((a) => {
        const probe: Alert = { ...a, severity: 1 }
        return activeUrgency([probe], replayNow) === 1
      })
      expect(feed.activeCount).toBe(activeViaUrgency.length)
      expect(feed.active.every((a) => isAlertActive(a, replayNow))).toBe(true)
      expect(feed.earlier.every((a) => !isAlertActive(a, replayNow))).toBe(true)
      expect(feed.all.every((a) => a.timeMs <= replayNow)).toBe(true)
    }
  })

  it('sorts active and earlier alerts newest first and excludes future alerts', async () => {
    const alerts = await dataService.getAlerts()
    for (const preset of REPLAY_PRESETS) {
      const feed = shapeAlertFeed(alerts, preset.at)
      for (let i = 1; i < feed.active.length; i += 1) {
        expect(feed.active[i - 1].timeMs).toBeGreaterThanOrEqual(feed.active[i].timeMs)
      }
      for (let i = 1; i < feed.earlier.length; i += 1) {
        expect(feed.earlier[i - 1].timeMs).toBeGreaterThanOrEqual(feed.earlier[i].timeMs)
      }
      expect(feed.all.every((a) => a.timeMs <= preset.at)).toBe(true)
    }
  })

  it('returns an explicit empty-state headline before any alerts exist', async () => {
    const alerts = await dataService.getAlerts()
    const beforeAny = Date.parse(WINDOW_START) - 60_000
    const feed = shapeAlertFeed(alerts, beforeAny)
    expect(feed.all).toEqual([])
    expect(feed.activeCount).toBe(0)
    expect(feed.headline).toContain('No alerts fired')
  })
})

describe('DeployTimeline helpers', () => {
  it('excludes the rollback at 13:20 and includes it as "Rolled back to" at 14:30', async () => {
    const deploys = await dataService.getDeploys()

    const at1320 = shapeDeployTimeline(deploys, DAY_START_MS, presetAt('failures'), presetAt('failures'))
    expect(at1320.items.some((d) => d.id === rollbackDeploy.id)).toBe(false)
    expect(at1320.rollbackCount).toBe(0)

    const at1430 = shapeDeployTimeline(deploys, DAY_START_MS, presetAt('recovery'), presetAt('recovery'))
    const rollbackItem = at1430.items.find((d) => d.id === rollbackDeploy.id)
    expect(rollbackItem).toBeDefined()
    expect(rollbackItem!.action).toBe('Rolled back to')
    expect(rollbackItem!.timeMs).toBe(rollbackMs)
    expect(at1430.rollbackCount).toBe(1)

    const badDeployItem = at1430.items.find((d) => d.id === badDeploy.id)
    expect(badDeployItem).toBeDefined()
    expect(badDeployItem!.action).toBe('Deployed')
  })

  it('returns an explicit empty-state headline and instructions when range has no deploys', async () => {
    const deploys = await dataService.getDeploys()
    const narrowStart = Date.parse(WINDOW_END) - 5 * 60_000
    const empty = shapeDeployTimeline(deploys, narrowStart, Date.parse(WINDOW_END), Date.parse(WINDOW_END))
    expect(empty.items).toEqual([])
    expect(empty.headline).toBe('No deploys in this time range. Widen the range to see earlier changes.')
  })

  it('keeps deploys sorted newest first with no future leakage across all 5 presets', async () => {
    const deploys = await dataService.getDeploys()
    for (const preset of REPLAY_PRESETS) {
      const tl = shapeDeployTimeline(deploys, DAY_START_MS, preset.at, preset.at)
      for (let i = 1; i < tl.items.length; i += 1) {
        expect(tl.items[i - 1].timeMs).toBeGreaterThanOrEqual(tl.items[i].timeMs)
      }
      expect(tl.items.every((d) => d.timeMs <= preset.at)).toBe(true)
    }
  })
})

describe('IncidentTimeline helpers', () => {
  it('excludes the rollback at 13:20 and orders deploy, incident, rollback, recovery at 14:30', async () => {
    const [deploys, alerts, metricsByService] = await Promise.all([
      dataService.getDeploys(),
      dataService.getAlerts(),
      loadAllMetricsByService(),
    ])

    const at1320 = buildIncidentTimeline({
      deploys,
      alerts,
      metricsByService,
      fromMs: DAY_START_MS,
      toMs: presetAt('failures'),
      replayNow: presetAt('failures'),
    })
    expect(at1320.events.some((e) => e.kind === 'rollback')).toBe(false)
    expect(at1320.events.every((e) => e.timeMs <= presetAt('failures'))).toBe(true)

    const at1430 = buildIncidentTimeline({
      deploys,
      alerts,
      metricsByService,
      fromMs: DAY_START_MS,
      toMs: presetAt('recovery'),
      replayNow: presetAt('recovery'),
    })

    const badDeployIdx = at1430.events.findIndex(
      (e) => e.kind === 'deploy' && e.service === 'checkout' && e.timeMs === badDeployMs,
    )
    const paymentsErrIdx = at1430.events.findIndex(
      (e) => e.kind === 'incident' && e.service === 'payments' && e.text.includes('Error rate') && e.timeMs === incidentStartMs,
    )
    const rollbackIdx = at1430.events.findIndex(
      (e) => e.kind === 'rollback' && e.service === 'checkout' && e.timeMs === rollbackMs,
    )
    const paymentsRecoveryIdx = at1430.events.findIndex(
      (e) =>
        e.kind === 'recovery' &&
        e.service === 'payments' &&
        e.text.includes('back to its usual level') &&
        e.timeMs === errorRecoveryMs,
    )

    expect(badDeployIdx).toBeGreaterThanOrEqual(0)
    expect(paymentsErrIdx).toBeGreaterThan(badDeployIdx)
    expect(rollbackIdx).toBeGreaterThan(paymentsErrIdx)
    expect(paymentsRecoveryIdx).toBeGreaterThan(rollbackIdx)
  })

  it('at 14:15 shows "Recovery being confirmed" and not "back to its usual level"', async () => {
    const [deploys, alerts, metricsByService] = await Promise.all([
      dataService.getDeploys(),
      dataService.getAlerts(),
      loadAllMetricsByService(),
    ])

    const at1415 = buildIncidentTimeline({
      deploys,
      alerts,
      metricsByService,
      fromMs: DAY_START_MS,
      toMs: presetAt('confirming'),
      replayNow: presetAt('confirming'),
    })

    expect(at1415.events.some((e) => e.text.includes('Recovery being confirmed'))).toBe(true)
    expect(at1415.events.some((e) => e.text.includes('back to its usual level'))).toBe(false)
  })

  it('includes only P1/P2 alerts, keeps events chronologically sorted, and has no future leakage at all 5 presets', async () => {
    const [deploys, alerts, metricsByService] = await Promise.all([
      dataService.getDeploys(),
      dataService.getAlerts(),
      loadAllMetricsByService(),
    ])

    for (const preset of REPLAY_PRESETS) {
      const tl = buildIncidentTimeline({
        deploys,
        alerts,
        metricsByService,
        fromMs: DAY_START_MS,
        toMs: preset.at,
        replayNow: preset.at,
      })
      for (let i = 1; i < tl.events.length; i += 1) {
        expect(tl.events[i - 1].timeMs).toBeLessThanOrEqual(tl.events[i].timeMs)
      }
      expect(tl.events.every((e) => e.timeMs <= preset.at)).toBe(true)
      const alertEvents = tl.events.filter((e) => e.kind === 'alert')
      expect(alertEvents.every((e) => e.severity === 1 || e.severity === 2)).toBe(true)
    }
  })
})

describe('groupRelatedLogs', () => {
  it('sum of group counts equals matching raw events and all groups <= replayNow at all 5 presets', async () => {
    const allLogs = seed.logs

    for (const preset of REPLAY_PRESETS) {
      const defaultGrouped = groupRelatedLogs({
        logs: allLogs,
        fromMs: DAY_START_MS,
        toMs: preset.at,
        replayNow: preset.at,
      })
      const rawWarnError = allLogs.filter((l) => {
        const ms = Date.parse(l.at)
        return (
          ms >= DAY_START_MS &&
          ms <= preset.at &&
          (l.level === 'warn' || l.level === 'error')
        )
      })
      const sumCounts = defaultGrouped.groups.reduce((acc, g) => acc + g.count, 0)
      expect(sumCounts).toBe(rawWarnError.length)
      expect(defaultGrouped.totalMatches).toBe(rawWarnError.length)
      expect(defaultGrouped.groups.every((g) => g.lastTimeMs <= preset.at)).toBe(true)
      for (let i = 1; i < defaultGrouped.groups.length; i += 1) {
        expect(defaultGrouped.groups[i - 1].lastTimeMs).toBeGreaterThanOrEqual(
          defaultGrouped.groups[i].lastTimeMs,
        )
      }
    }
  })

  it('groups identical messages per service and filters by service/errorCode', () => {
    const synthetic = [
      { at: '2026-12-01T13:02:00+05:30', service: 'payments' as const, level: 'error' as const, message: 'GATEWAY_TIMEOUT from gateway-b' },
      { at: '2026-12-01T13:05:00+05:30', service: 'payments' as const, level: 'error' as const, message: 'GATEWAY_TIMEOUT from gateway-b' },
      { at: '2026-12-01T13:10:00+05:30', service: 'checkout' as const, level: 'error' as const, message: 'GATEWAY_TIMEOUT from gateway-b' },
      { at: '2026-12-01T13:25:00+05:30', service: 'payments' as const, level: 'error' as const, message: 'GATEWAY_TIMEOUT from gateway-b' }, // future relative to 13:20
    ]
    const replayNow = presetAt('failures')
    const grouped = groupRelatedLogs({
      logs: synthetic,
      fromMs: DAY_START_MS,
      toMs: replayNow,
      replayNow,
      service: 'payments',
      errorCode: 'GATEWAY_TIMEOUT',
    })
    expect(grouped.totalMatches).toBe(2)
    expect(grouped.groups).toHaveLength(1)
    expect(grouped.groups[0].count).toBe(2)
    expect(grouped.groups[0].lastTimeMs).toBe(Date.parse('2026-12-01T13:05:00+05:30'))
  })
})
