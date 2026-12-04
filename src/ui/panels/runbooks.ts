import type { Deploy, Goal, ServiceName } from '../../types'
import { formatIst } from '../../app/clock'
import { SERVICES } from '../../data/seed'
import { classifyDeploysUpTo } from './events'
import {
  aggregateRecovery,
  isServiceName,
  recoveryVerdict,
  serviceUsual,
  type ServiceMetricSeries,
} from './metrics'

export type RunbookEvidenceKey = 'rollback' | 'recovered'

export interface RunbookStepSpec {
  id: string
  label: string
  evidence?: RunbookEvidenceKey
}

export interface ResolvedRunbookStep extends RunbookStepSpec {
  doneFromData: boolean
  evidenceTimeMs: number | null
  evidenceText: string | null
}

export const RUNBOOK_STEPS_BY_GOAL: Record<Goal, readonly RunbookStepSpec[]> = {
  investigate_failures: [
    {
      id: 'if-1',
      label: 'Find which gateway and error code dominate the failures',
    },
    {
      id: 'if-2',
      label: 'Check deploys in the 30 minutes before failures began',
    },
    {
      id: 'if-3',
      label: 'If a recent deploy matches, roll back to the last good version',
      evidence: 'rollback',
    },
    {
      id: 'if-4',
      label: 'Post a status update to the incident channel',
    },
    {
      id: 'if-5',
      label: 'Watch the error rate for 15 minutes after the fix',
      evidence: 'recovered',
    },
  ],
  diagnose_latency: [
    {
      id: 'dl-1',
      label: 'Identify which service has the highest p95 latency ratio',
    },
    {
      id: 'dl-2',
      label: 'Check whether error rate or traffic volume climbed alongside latency',
    },
    {
      id: 'dl-3',
      label: 'Inspect deploys in the 30 minutes before latency rose',
    },
    {
      id: 'dl-4',
      label: 'Check downstream dependencies, caches, and shard saturation logs',
    },
    {
      id: 'dl-5',
      label: 'Confirm p95 latency stays within usual bounds for 15 minutes',
      evidence: 'recovered',
    },
  ],
  assess_deploy: [
    {
      id: 'ad-1',
      label: 'Review recent deploys and version changes before the incident',
    },
    {
      id: 'ad-2',
      label: 'Compare error rate and p95 latency before and after the deploy',
    },
    {
      id: 'ad-3',
      label: 'Roll back the suspect deploy if errors persist',
      evidence: 'rollback',
    },
    {
      id: 'ad-4',
      label: 'Share the deploy assessment with the on-call channel',
    },
    {
      id: 'ad-5',
      label: 'Confirm affected metrics return to usual levels for 15 minutes',
      evidence: 'recovered',
    },
  ],
  triage_alerts: [
    {
      id: 'ta-1',
      label: 'Review the highest-severity active alert first',
    },
    {
      id: 'ta-2',
      label: 'Check service health to see which services are critical or degraded',
    },
    {
      id: 'ta-3',
      label: 'Assign an incident lead and post an initial status update',
    },
    {
      id: 'ta-4',
      label: 'Verify affected services recover to usual levels for 15 minutes',
      evidence: 'recovered',
    },
  ],
  verify_recovery: [
    {
      id: 'vr-1',
      label: 'Confirm the rollback or mitigation has been applied',
      evidence: 'rollback',
    },
    {
      id: 'vr-2',
      label: 'Compare before, during, and after metric levels',
    },
    {
      id: 'vr-3',
      label: 'Confirm error rate and p95 latency hold within usual range for 15 minutes',
      evidence: 'recovered',
    },
    {
      id: 'vr-4',
      label: 'Post recovery confirmation and schedule follow-up review',
    },
  ],
}

export function resolveRunbookSteps(input: {
  goal: Goal
  intentService?: string
  deploys: readonly Deploy[]
  metricsByService: Record<ServiceName, ServiceMetricSeries>
  replayNow: number
}): ResolvedRunbookStep[] {
  const { goal, intentService, deploys, metricsByService, replayNow } = input
  const steps = RUNBOOK_STEPS_BY_GOAL[goal]

  const targetService: ServiceName | undefined = isServiceName(intentService)
    ? intentService
    : undefined

  // Rollback evidence: rollback for the intent's service, or any service if none, <= replayNow
  const rollbacks = classifyDeploysUpTo(deploys, replayNow).filter(
    (d) => d.action === 'Rolled back to',
  )
  const serviceRollback = targetService
    ? [...rollbacks].reverse().find((d) => d.service === targetService)
    : undefined
  const anyRollback = [...rollbacks].reverse()[0]
  const resolvedRollback = serviceRollback ?? anyRollback

  // Recovery evidence: aggregateRecovery state === 'recovered' for target service (or primary incident service)
  let recoveryService: ServiceName | undefined = targetService
  if (!recoveryService) {
    // Pick service with an active or most recent incident anchor
    for (const svc of SERVICES) {
      const { anchorStartMs } = serviceUsual(metricsByService[svc], replayNow)
      if (anchorStartMs !== null) {
        recoveryService = svc
        break
      }
    }
  }

  let recoveredAtMs: number | null = null
  if (recoveryService) {
    const svcSeries = metricsByService[recoveryService]
    const { anchorStartMs } = serviceUsual(svcSeries, replayNow)
    if (anchorStartMs !== null) {
      const ev = recoveryVerdict(svcSeries.errorRate, replayNow, { anchorStartMs })
      const lv = recoveryVerdict(svcSeries.latencyP95, replayNow, { anchorStartMs })
      const agg = aggregateRecovery([ev, lv], replayNow)
      if (agg.state === 'recovered' && agg.normalSinceMs !== null) {
        recoveredAtMs = agg.normalSinceMs
      }
    }
  }

  return steps.map((step) => {
    if (step.evidence === 'rollback' && resolvedRollback) {
      return {
        ...step,
        doneFromData: true,
        evidenceTimeMs: resolvedRollback.timeMs,
        evidenceText: `Done at ${formatIst(resolvedRollback.timeMs)} (from data)`,
      }
    }
    if (step.evidence === 'recovered' && recoveredAtMs !== null) {
      return {
        ...step,
        doneFromData: true,
        evidenceTimeMs: recoveredAtMs,
        evidenceText: `Done at ${formatIst(recoveredAtMs)} (from data)`,
      }
    }
    return {
      ...step,
      doneFromData: false,
      evidenceTimeMs: null,
      evidenceText: null,
    }
  })
}
