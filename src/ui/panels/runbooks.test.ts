import { describe, expect, it } from 'vitest'
import { REPLAY_PRESETS } from '../../app/clock'
import { dataService } from '../../data/dataService'
import { DEFAULT_SEED, SERVICES, generateSeedData } from '../../data/seed'
import { GOALS } from '../../registry/manifests'
import type { ServiceName } from '../../types'
import { RUNBOOK_STEPS_BY_GOAL, resolveRunbookSteps } from './runbooks'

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

describe('runbooks', () => {
  it('defines 4 to 6 short imperative steps for every goal', () => {
    for (const goal of GOALS) {
      const steps = RUNBOOK_STEPS_BY_GOAL[goal]
      expect(steps.length).toBeGreaterThanOrEqual(4)
      expect(steps.length).toBeLessThanOrEqual(6)
    }
  })

  it('marks neither rollback nor recovered at 13:20, only rollback at 14:15, and both at 14:30', async () => {
    const [deploys, metricsByService] = await Promise.all([
      dataService.getDeploys(),
      loadMetricsByService(),
    ])

    const at1320 = resolveRunbookSteps({
      goal: 'verify_recovery',
      intentService: 'payments',
      deploys,
      metricsByService,
      replayNow: presetAt('failures'),
    })
    expect(at1320.find((s) => s.evidence === 'rollback')?.doneFromData).toBe(false)
    expect(at1320.find((s) => s.evidence === 'recovered')?.doneFromData).toBe(false)

    const at1415 = resolveRunbookSteps({
      goal: 'verify_recovery',
      intentService: 'payments',
      deploys,
      metricsByService,
      replayNow: presetAt('confirming'),
    })
    const rb1415 = at1415.find((s) => s.evidence === 'rollback')!
    const rec1415 = at1415.find((s) => s.evidence === 'recovered')!
    expect(rb1415.doneFromData).toBe(true)
    expect(rb1415.evidenceTimeMs).toBe(rollbackMs)
    expect(rb1415.evidenceText).toContain('(from data)')
    expect(rec1415.doneFromData).toBe(false)

    const at1430 = resolveRunbookSteps({
      goal: 'verify_recovery',
      intentService: 'payments',
      deploys,
      metricsByService,
      replayNow: presetAt('recovery'),
    })
    const rb1430 = at1430.find((s) => s.evidence === 'rollback')!
    const rec1430 = at1430.find((s) => s.evidence === 'recovered')!
    expect(rb1430.doneFromData).toBe(true)
    expect(rec1430.doneFromData).toBe(true)
    expect(rec1430.evidenceTimeMs).not.toBeNull()
    expect(rec1430.evidenceTimeMs!).toBeLessThanOrEqual(presetAt('recovery'))
  })

  it('never leaks evidence timestamps after replayNow at any preset', async () => {
    const [deploys, metricsByService] = await Promise.all([
      dataService.getDeploys(),
      loadMetricsByService(),
    ])

    for (const preset of REPLAY_PRESETS) {
      for (const goal of GOALS) {
        const resolved = resolveRunbookSteps({
          goal,
          deploys,
          metricsByService,
          replayNow: preset.at,
        })
        for (const step of resolved) {
          if (step.evidenceTimeMs !== null) {
            expect(step.evidenceTimeMs).toBeLessThanOrEqual(preset.at)
          }
        }
      }
    }
  })
})
