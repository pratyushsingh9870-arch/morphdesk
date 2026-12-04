import { describe, expect, it } from 'vitest'
import { REPLAY_PRESETS } from '../../app/clock'
import { dataService } from '../../data/dataService'
import { DEFAULT_SEED, SERVICES, WINDOW_START, generateSeedData } from '../../data/seed'
import type { ServiceName } from '../../types'
import { buildCorrelationHints } from './correlations'
import { serviceIncidentAnchor } from './metrics'

const seed = generateSeedData(DEFAULT_SEED)
const presetAt = (id: (typeof REPLAY_PRESETS)[number]['id']) =>
  REPLAY_PRESETS.find((p) => p.id === id)!.at

const checkoutDeploys = seed.deploys
  .filter((d) => d.service === 'checkout')
  .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
const seenVersions = new Set<string>()
const rollbackDeploy = checkoutDeploys.find((d) => {
  if (seenVersions.has(d.version)) return true
  seenVersions.add(d.version)
  return false
})!
const rollbackMs = Date.parse(rollbackDeploy.at)
const badDeploy = checkoutDeploys.filter((d) => Date.parse(d.at) < rollbackMs).slice(-1)[0]!
const badDeployMs = Date.parse(badDeploy.at)

async function loadMetricsByService() {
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

describe('buildCorrelationHints', () => {
  it('at 13:20 detects deployBeforeIncident (bad deploy -> payments) and concentratedFailures, with no rollbackThenRecovery', async () => {
    const [deploys, transactions, metricsByService] = await Promise.all([
      dataService.getDeploys(),
      dataService.getTransactions(WINDOW_START, seed.windowEnd),
      loadMetricsByService(),
    ])
    const replayNow = presetAt('failures')
    const hints = buildCorrelationHints({
      deploys,
      transactions,
      metricsByService,
      replayNow,
      intentService: 'payments',
    })

    const deployHint = hints.find(
      (h) =>
        h.kind === 'deployBeforeIncident' &&
        h.service === 'payments' &&
        h.evidence.some((e) => e.timeMs === badDeployMs),
    )
    expect(deployHint).toBeDefined()
    expect(deployHint!.text).toContain(badDeploy.version)

    const concHint = hints.find((h) => h.kind === 'concentratedFailures')
    expect(concHint).toBeDefined()
    expect(concHint!.text).toContain('GATEWAY_TIMEOUT')
    expect(concHint!.text).toContain('gateway-b')

    expect(hints.some((h) => h.kind === 'rollbackThenRecovery')).toBe(false)
  })

  it('at 14:15 suppresses rollbackThenRecovery while confirming, and includes it at 14:30 once recovered', async () => {
    const [deploys, transactions, metricsByService] = await Promise.all([
      dataService.getDeploys(),
      dataService.getTransactions(WINDOW_START, seed.windowEnd),
      loadMetricsByService(),
    ])

    const at1415 = buildCorrelationHints({
      deploys,
      transactions,
      metricsByService,
      replayNow: presetAt('confirming'),
      intentService: 'payments',
    })
    expect(at1415.some((h) => h.kind === 'rollbackThenRecovery')).toBe(false)

    const at1430 = buildCorrelationHints({
      deploys,
      transactions,
      metricsByService,
      replayNow: presetAt('recovery'),
      intentService: 'payments',
    })
    const recHint = at1430.find(
      (h) => h.kind === 'rollbackThenRecovery' && h.service === 'payments',
    )
    expect(recHint).toBeDefined()
    expect(recHint!.evidence.some((e) => e.timeMs === rollbackMs)).toBe(true)
  })

  it('at 16:00 matches search deploy reality (noRecentDeploy when no deploy within 30m before anchor)', async () => {
    const [deploys, transactions, metricsByService] = await Promise.all([
      dataService.getDeploys(),
      dataService.getTransactions(WINDOW_START, seed.windowEnd),
      loadMetricsByService(),
    ])
    const replayNow = presetAt('latency')
    const hints = buildCorrelationHints({
      deploys,
      transactions,
      metricsByService,
      replayNow,
      intentService: 'search',
    })

    const searchHints = hints.filter((h) => h.service === 'search')
    expect(searchHints.length).toBeGreaterThan(0)
    // Intent service hints come first
    expect(hints[0].service).toBe('search')

    const searchLatencyTimes = metricsByService.search.latencyP95
      .map((p) => Date.parse(p.at))
      .filter((ms) => ms <= replayNow)
    const earliestHighSearch = searchLatencyTimes.find((_, idx) => {
      const val = metricsByService.search.latencyP95[idx].value
      return val > 2 * metricsByService.search.latencyP95[0].value
    })!
    const hasDeployNearSearch = deploys.some((d) => {
      const ms = Date.parse(d.at)
      return ms >= earliestHighSearch - 30 * 60_000 && ms <= earliestHighSearch
    })
    if (hasDeployNearSearch) {
      expect(searchHints.some((h) => h.kind === 'deployBeforeIncident')).toBe(true)
    } else {
      expect(searchHints.some((h) => h.kind === 'noRecentDeploy')).toBe(true)
    }
  })

  it('never leaks evidence after replayNow across all 5 presets', async () => {
    const [deploys, transactions, metricsByService] = await Promise.all([
      dataService.getDeploys(),
      dataService.getTransactions(WINDOW_START, seed.windowEnd),
      loadMetricsByService(),
    ])

    for (const preset of REPLAY_PRESETS) {
      const hints = buildCorrelationHints({
        deploys,
        transactions,
        metricsByService,
        replayNow: preset.at,
      })
      for (const hint of hints) {
        for (const ev of hint.evidence) {
          expect(ev.timeMs).toBeLessThanOrEqual(preset.at)
        }
      }
    }
  })

  it('REGRESSION: emits exactly one deployBeforeIncident hint for checkout v2.14.0 at 13:20 covering all affected services and evidence', async () => {
    const [deploys, transactions, metricsByService] = await Promise.all([
      dataService.getDeploys(),
      dataService.getTransactions(WINDOW_START, seed.windowEnd),
      loadMetricsByService(),
    ])
    const replayNow = presetAt('failures')
    const hints = buildCorrelationHints({
      deploys,
      transactions,
      metricsByService,
      replayNow,
      intentService: 'payments',
    })

    const badDeployHints = hints.filter(
      (h) =>
        h.kind === 'deployBeforeIncident' &&
        (h.text.includes(badDeploy.version) ||
          h.evidence.some((e) => e.timeMs === badDeployMs)),
    )
    expect(badDeployHints).toHaveLength(1)

    const hint = badDeployHints[0]
    const affectedServices = SERVICES.filter((svc) => {
      const anchor = serviceIncidentAnchor(
        metricsByService[svc].errorRate,
        metricsByService[svc].latencyP95,
        replayNow,
      )
      return (
        anchor !== null &&
        badDeployMs >= anchor - 30 * 60_000 &&
        badDeployMs <= anchor
      )
    })

    expect(affectedServices).toContain('payments')
    expect(affectedServices).toContain('checkout')
    for (const svc of affectedServices) {
      expect(hint.text).toContain(svc)
      const anchor = serviceIncidentAnchor(
        metricsByService[svc].errorRate,
        metricsByService[svc].latencyP95,
        replayNow,
      )!
      expect(hint.evidence.some((e) => e.timeMs === anchor)).toBe(true)
    }
    expect(hint.evidence.some((e) => e.timeMs === badDeployMs)).toBe(true)
    // User's intended service ("payments") comes before other affected services ("checkout")
    const affectedListPart = hint.text.slice(hint.text.lastIndexOf(' on ') + 4)
    expect(affectedListPart.indexOf('payments')).toBeLessThan(
      affectedListPart.indexOf('checkout'),
    )
  })

  it('keeps distinct deployments with close timestamps as separate hints', async () => {
    const [transactions, metricsByService] = await Promise.all([
      dataService.getTransactions(WINDOW_START, seed.windowEnd),
      loadMetricsByService(),
    ])
    const replayNow = presetAt('failures')
    const twoCloseDeploys = [
      badDeploy,
      {
        id: 'dep_extra',
        service: 'payments' as const,
        version: 'v3.5.5',
        at: '2026-12-01T12:57:00+05:30',
        author: 'meera.iyer',
      },
    ]
    const hints = buildCorrelationHints({
      deploys: twoCloseDeploys,
      transactions,
      metricsByService,
      replayNow,
      intentService: 'payments',
    })
    const deployHints = hints.filter((h) => h.kind === 'deployBeforeIncident')
    expect(deployHints).toHaveLength(2)
  })
})
