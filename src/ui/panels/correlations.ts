import type { Deploy, ServiceName, Transaction } from '../../types'
import { formatIst } from '../../app/clock'
import { SERVICES } from '../../data/seed'
import { capitalizeService, classifyDeploysUpTo } from './events'
import {
  aggregateRecovery,
  detectIncidentWindow,
  isServiceName,
  recoveryVerdict,
  serviceIncidentAnchor,
  serviceUsual,
  type ServiceMetricSeries,
} from './metrics'

const THIRTY_MINUTES_MS = 30 * 60 * 1000
const SIXTY_MINUTES_MS = 60 * 60 * 1000
const MINUTE_MS = 60 * 1000
const CONCENTRATION_THRESHOLD = 0.6

export type CorrelationKind =
  | 'deployBeforeIncident'
  | 'concentratedFailures'
  | 'rollbackThenRecovery'
  | 'noRecentDeploy'

export interface CorrelationEvidence {
  label: string
  timeMs: number
}

export interface CorrelationHint {
  kind: CorrelationKind
  service: ServiceName
  text: string
  evidence: CorrelationEvidence[]
}

export interface CorrelationInput {
  deploys: readonly Deploy[]
  transactions: readonly Transaction[]
  metricsByService: Record<ServiceName, ServiceMetricSeries>
  replayNow: number
  intentService?: string
}

interface ServiceIncidentInfo {
  service: ServiceName
  anchorStartMs: number
  primaryMetric: 'error rate' | 'latency'
}

function maxMetricRatioInWindow(
  points: readonly { at: string; value: number }[],
  startMs: number,
  endMs: number,
  usualValue: number,
): number {
  if (usualValue <= 0) return 1
  let peak = 0
  for (const p of points) {
    const ms = Date.parse(p.at)
    if (Number.isFinite(ms) && ms >= startMs && ms <= endMs && p.value > peak) {
      peak = p.value
    }
  }
  return peak / usualValue
}

function joinServiceList(services: readonly ServiceName[]): string {
  if (services.length === 0) return ''
  if (services.length === 1) return services[0]
  if (services.length === 2) return `${services[0]} and ${services[1]}`
  return `${services.slice(0, -1).join(', ')} and ${services[services.length - 1]}`
}

/**
 * Computes pure, deterministic time-based correlation hints using only data at or before replayNow.
 */
export function buildCorrelationHints(input: CorrelationInput): CorrelationHint[] {
  const { deploys, transactions, metricsByService, replayNow, intentService } = input
  const hints: CorrelationHint[] = []
  const targetService = isServiceName(intentService) ? intentService : undefined

  const classifiedDeploys = classifyDeploysUpTo(deploys, replayNow)
  const forwardDeploys = classifiedDeploys.filter((d) => d.action === 'Deployed')
  const rollbacks = classifiedDeploys.filter((d) => d.action === 'Rolled back to')

  const incidents: ServiceIncidentInfo[] = []

  for (const service of SERVICES) {
    const svcSeries = metricsByService[service]
    const anchorStartMs = serviceIncidentAnchor(
      svcSeries.errorRate,
      svcSeries.latencyP95,
      replayNow,
    )
    if (anchorStartMs === null) continue

    const errWin = detectIncidentWindow(svcSeries.errorRate, replayNow)
    const latWin = detectIncidentWindow(svcSeries.latencyP95, replayNow)
    const { usual } = serviceUsual(svcSeries, replayNow)

    const errPeakRatio = errWin
      ? maxMetricRatioInWindow(svcSeries.errorRate, errWin.startMs, errWin.endMs, usual.errorRate)
      : 0
    const latPeakRatio = latWin
      ? maxMetricRatioInWindow(svcSeries.latencyP95, latWin.startMs, latWin.endMs, usual.latencyP95)
      : 0

    // Pick the primary spiked metric for readable wording ("error rate" vs "latency").
    const primaryMetric: ServiceIncidentInfo['primaryMetric'] =
      latWin && (!errWin || latPeakRatio > errPeakRatio) ? 'latency' : 'error rate'

    incidents.push({ service, anchorStartMs, primaryMetric })

    // Rule d: noRecentDeploy when no forward deploy fell within 30 minutes before this service's anchor
    const hasRecentDeploy = forwardDeploys.some(
      (d) => d.timeMs >= anchorStartMs - THIRTY_MINUTES_MS && d.timeMs <= anchorStartMs,
    )
    if (!hasRecentDeploy) {
      hints.push({
        kind: 'noRecentDeploy',
        service,
        text: `No deploy in the 30 minutes before ${service} ${primaryMetric} rose. Check dependencies and traffic instead.`,
        evidence: [
          { label: `${capitalizeService(service)} ${primaryMetric} rose`, timeMs: anchorStartMs },
        ],
      })
    }

    // Rule c: rollback followed by aggregateRecovery 'recovered' within 60 minutes
    const ev = recoveryVerdict(svcSeries.errorRate, replayNow, { anchorStartMs })
    const lv = recoveryVerdict(svcSeries.latencyP95, replayNow, { anchorStartMs })
    const agg = aggregateRecovery([ev, lv], replayNow)

    if (agg.state === 'recovered' && agg.normalSinceMs !== null) {
      const recoveredAt = agg.normalSinceMs
      const matchingRollback = [...rollbacks]
        .reverse()
        .find(
          (rb) =>
            recoveredAt >= rb.timeMs && recoveredAt - rb.timeMs <= SIXTY_MINUTES_MS,
        )

      if (matchingRollback) {
        const mins = Math.round((recoveredAt - matchingRollback.timeMs) / MINUTE_MS)
        const unit = mins === 1 ? 'minute' : 'minutes'
        hints.push({
          kind: 'rollbackThenRecovery',
          service,
          text: `${capitalizeService(service)} returned to its usual level ${mins} ${unit} after the rollback at ${matchingRollback.timeLabel}.`,
          evidence: [
            {
              label: `Rollback ${matchingRollback.service} ${matchingRollback.version}`,
              timeMs: matchingRollback.timeMs,
            },
            { label: `${capitalizeService(service)} recovered`, timeMs: recoveredAt },
          ],
        })
      }
    }
  }

  // Rule a: one deployBeforeIncident hint per distinct deployment across all affected services
  for (const dep of forwardDeploys) {
    const affected = incidents.filter(
      (inc) => dep.timeMs >= inc.anchorStartMs - THIRTY_MINUTES_MS && dep.timeMs <= inc.anchorStartMs,
    )
    if (affected.length === 0) continue

    const ordered = [...affected].sort((a, b) => {
      const aTarget = targetService && a.service === targetService ? 0 : 1
      const bTarget = targetService && b.service === targetService ? 0 : 1
      if (aTarget !== bTarget) return aTarget - bTarget
      if (a.anchorStartMs !== b.anchorStartMs) return a.anchorStartMs - b.anchorStartMs
      return a.service.localeCompare(b.service)
    })

    const earliestAnchorMs = Math.min(...ordered.map((a) => a.anchorStartMs))
    const mins = Math.round((earliestAnchorMs - dep.timeMs) / MINUTE_MS)
    const unit = mins === 1 ? 'minute' : 'minutes'

    let text: string
    if (ordered.length === 1) {
      const only = ordered[0]
      text = `Deploy of ${dep.service} ${dep.version} at ${dep.timeLabel} came ${mins} ${unit} before the ${only.service} ${only.primaryMetric} rose above usual.`
    } else {
      const allSameMetric = ordered.every((a) => a.primaryMetric === ordered[0].primaryMetric)
      const metricPhrase = allSameMetric
        ? ordered[0].primaryMetric === 'error rate'
          ? 'error rates'
          : 'latencies'
        : 'metrics'
      const serviceList = joinServiceList(ordered.map((a) => a.service))
      text = `Deploy of ${dep.service} ${dep.version} at ${dep.timeLabel} came ${mins} ${unit} before ${metricPhrase} rose above usual on ${serviceList}.`
    }

    hints.push({
      kind: 'deployBeforeIncident',
      service: ordered[0].service,
      text,
      evidence: [
        { label: `Deploy ${dep.service} ${dep.version}`, timeMs: dep.timeMs },
        ...ordered.map((a) => ({
          label: `${capitalizeService(a.service)} ${a.primaryMetric} rose`,
          timeMs: a.anchorStartMs,
        })),
      ],
    })
  }

  // Rule b: concentratedFailures across payment transactions in the payments incident window so far
  const paymentsSeries = metricsByService.payments
  const paymentsErrWin = detectIncidentWindow(paymentsSeries.errorRate, replayNow)
  if (paymentsErrWin) {
    const windowEnd = Math.min(paymentsErrWin.endMs, replayNow)
    const failedInWindow = transactions
      .map((t) => ({ txn: t, timeMs: Date.parse(t.at) }))
      .filter(
        ({ txn, timeMs }) =>
          txn.status === 'failed' &&
          Number.isFinite(timeMs) &&
          timeMs >= paymentsErrWin.startMs &&
          timeMs <= windowEnd,
      )

    if (failedInWindow.length > 0) {
      const counts = new Map<
        string,
        { errorCode: string; gateway: string; count: number; latestMs: number }
      >()
      for (const { txn, timeMs } of failedInWindow) {
        const errorCode = txn.errorCode ?? 'UNKNOWN'
        const key = `${errorCode}::${txn.gateway}`
        const prev = counts.get(key)
        if (prev) {
          prev.count += 1
          if (timeMs > prev.latestMs) prev.latestMs = timeMs
        } else {
          counts.set(key, { errorCode, gateway: txn.gateway, count: 1, latestMs: timeMs })
        }
      }

      const sorted = Array.from(counts.values()).sort(
        (a, b) =>
          b.count - a.count ||
          a.errorCode.localeCompare(b.errorCode) ||
          a.gateway.localeCompare(b.gateway),
      )
      const top = sorted[0]
      const share = top.count / failedInWindow.length
      if (share >= CONCENTRATION_THRESHOLD) {
        const pct = Math.round(share * 100)
        hints.push({
          kind: 'concentratedFailures',
          service: 'payments',
          text: `${pct}% of failed payments since ${formatIst(paymentsErrWin.startMs)} are ${top.errorCode} on ${top.gateway}.`,
          evidence: [
            { label: 'Incident start', timeMs: paymentsErrWin.startMs },
            { label: 'Latest failure in window', timeMs: top.latestMs },
          ],
        })
      }
    }
  }

  const maxEvidenceMs = (hint: CorrelationHint) =>
    hint.evidence.length > 0 ? Math.max(...hint.evidence.map((e) => e.timeMs)) : 0

  hints.sort((a, b) => {
    const aMatches = targetService && a.service === targetService ? 0 : 1
    const bMatches = targetService && b.service === targetService ? 0 : 1
    if (aMatches !== bMatches) return aMatches - bMatches
    const timeDiff = maxEvidenceMs(b) - maxEvidenceMs(a)
    if (timeDiff !== 0) return timeDiff
    return a.kind.localeCompare(b.kind) || a.service.localeCompare(b.service)
  })

  return hints
}
