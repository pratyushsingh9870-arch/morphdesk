import type { Alert, Deploy, MetricPoint, ServiceName, Urgency } from '../../types'
import { formatIst } from '../../app/clock'
import { activeUrgency } from '../../app/urgency'
import { SERVICES } from '../../data/seed'
import {
  aggregateRecovery,
  detectIncidentWindow,
  recoveryVerdict,
  serviceUsual,
} from './metrics'

export type DeployAction = 'Deployed' | 'Rolled back to'

export interface ShapedAlert {
  id: string
  service: ServiceName
  severity: Urgency
  title: string
  at: string
  timeMs: number
  timeLabel: string
  active: boolean
}

export interface AlertFeedData {
  activeCount: number
  active: ShapedAlert[]
  earlier: ShapedAlert[]
  all: ShapedAlert[]
  headline: string
}

export interface ShapedDeploy {
  id: string
  service: ServiceName
  version: string
  author: string
  at: string
  timeMs: number
  timeLabel: string
  action: DeployAction
}

export interface DeployTimelineData {
  items: ShapedDeploy[]
  rollbackCount: number
  headline: string
}

export type TimelineEventKind = 'deploy' | 'rollback' | 'alert' | 'incident' | 'recovery' | 'confirming'

export interface IncidentTimelineEvent {
  id: string
  kind: TimelineEventKind
  timeMs: number
  timeLabel: string
  service: ServiceName
  text: string
  severity?: Urgency
}

export interface IncidentTimelineData {
  events: IncidentTimelineEvent[]
  headline: string
}

export function capitalizeService(service: ServiceName): string {
  return service.charAt(0).toUpperCase() + service.slice(1)
}

/**
 * Reuses activeUrgency from src/app/urgency.ts to classify whether a single alert
 * falls within the trailing 60-minute active window (replayNow - 60m, replayNow].
 */
export function isAlertActive(alert: Alert, replayNow: number): boolean {
  const probe: Alert = { ...alert, severity: 1 }
  return activeUrgency([probe], replayNow) === 1
}

export function shapeAlertFeed(
  alerts: readonly Alert[],
  replayNow: number,
): AlertFeedData {
  const visible = alerts
    .map((alert) => ({
      alert,
      timeMs: Date.parse(alert.at),
    }))
    .filter(({ timeMs }) => Number.isFinite(timeMs) && timeMs <= replayNow)
    .sort(
      (a, b) =>
        b.timeMs - a.timeMs ||
        a.alert.severity - b.alert.severity ||
        a.alert.id.localeCompare(b.alert.id),
    )

  const active: ShapedAlert[] = []
  const earlier: ShapedAlert[] = []

  for (const { alert, timeMs } of visible) {
    const isActive = isAlertActive(alert, replayNow)
    const item: ShapedAlert = {
      id: alert.id,
      service: alert.service,
      severity: alert.severity,
      title: alert.title,
      at: alert.at,
      timeMs,
      timeLabel: formatIst(timeMs),
      active: isActive,
    }
    if (isActive) {
      active.push(item)
    } else {
      earlier.push(item)
    }
  }

  const all = [...active, ...earlier]
  const activeCount = active.length
  const timeStr = formatIst(replayNow)

  let headline: string
  if (all.length === 0) {
    headline = `No alerts fired up to ${timeStr}. Earlier alerts appear as replay time advances.`
  } else if (activeCount === 0) {
    headline = `No active alerts in the last hour at ${timeStr}.`
  } else {
    headline = `${activeCount} active ${activeCount === 1 ? 'alert' : 'alerts'} in the last hour at ${timeStr}.`
  }

  return {
    activeCount,
    active,
    earlier,
    all,
    headline,
  }
}

function compareSemverParts(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => Number.parseInt(n, 10) || 0)
  const pb = b.replace(/^v/i, '').split('.').map((n) => Number.parseInt(n, 10) || 0)
  const len = Math.max(pa.length, pb.length)
  for (let i = 0; i < len; i += 1) {
    const da = pa[i] ?? 0
    const db = pb[i] ?? 0
    if (da !== db) return da - db
  }
  return 0
}

/**
 * Classifies all deploys <= replayNow chronologically per service into 'Deployed' vs 'Rolled back to'.
 */
export function classifyDeploysUpTo(
  deploys: readonly Deploy[],
  replayNow: number,
): ShapedDeploy[] {
  const chronological = deploys
    .map((deploy) => ({ deploy, timeMs: Date.parse(deploy.at) }))
    .filter(({ timeMs }) => Number.isFinite(timeMs) && timeMs <= replayNow)
    .sort((a, b) => a.timeMs - b.timeMs || a.deploy.id.localeCompare(b.deploy.id))

  const seenByService = new Map<ServiceName, Set<string>>()
  const lastVersionByService = new Map<ServiceName, string>()
  const classified: ShapedDeploy[] = []

  for (const { deploy, timeMs } of chronological) {
    let seen = seenByService.get(deploy.service)
    if (!seen) {
      seen = new Set<string>()
      seenByService.set(deploy.service, seen)
    }
    const prevVersion = lastVersionByService.get(deploy.service)
    const isRollback =
      seen.has(deploy.version) ||
      (prevVersion !== undefined && compareSemverParts(deploy.version, prevVersion) < 0)

    seen.add(deploy.version)
    lastVersionByService.set(deploy.service, deploy.version)

    classified.push({
      id: deploy.id,
      service: deploy.service,
      version: deploy.version,
      author: deploy.author,
      at: deploy.at,
      timeMs,
      timeLabel: formatIst(timeMs),
      action: isRollback ? 'Rolled back to' : 'Deployed',
    })
  }

  return classified
}

export function shapeDeployTimeline(
  deploys: readonly Deploy[],
  fromMs: number,
  toMs: number,
  replayNow: number,
): DeployTimelineData {
  const effectiveToMs = Math.min(toMs, replayNow)
  const items = classifyDeploysUpTo(deploys, replayNow)
    .filter((d) => d.timeMs >= fromMs && d.timeMs <= effectiveToMs)
    .sort((a, b) => b.timeMs - a.timeMs || a.id.localeCompare(b.id))

  const rollbackCount = items.filter((d) => d.action === 'Rolled back to').length

  let headline: string
  if (items.length === 0) {
    headline = 'No deploys in this time range. Widen the range to see earlier changes.'
  } else if (rollbackCount > 0) {
    headline = `${items.length} deploy ${items.length === 1 ? 'event' : 'events'} (${rollbackCount} ${rollbackCount === 1 ? 'rollback' : 'rollbacks'}) between ${formatIst(fromMs)} and ${formatIst(effectiveToMs)}.`
  } else {
    headline = `${items.length} ${items.length === 1 ? 'deploy' : 'deploys'} between ${formatIst(fromMs)} and ${formatIst(effectiveToMs)}.`
  }

  return {
    items,
    rollbackCount,
    headline,
  }
}

const EVENT_KIND_RANK: Record<TimelineEventKind, number> = {
  deploy: 0,
  rollback: 1,
  incident: 2,
  alert: 3,
  confirming: 4,
  recovery: 5,
}

export function buildIncidentTimeline(input: {
  deploys: readonly Deploy[]
  alerts: readonly Alert[]
  metricsByService: Record<
    ServiceName,
    {
      errorRate: readonly MetricPoint[]
      latencyP95: readonly MetricPoint[]
      volume: readonly MetricPoint[]
    }
  >
  fromMs: number
  toMs: number
  replayNow: number
}): IncidentTimelineData {
  const { deploys, alerts, metricsByService, fromMs, toMs, replayNow } = input
  const effectiveToMs = Math.min(toMs, replayNow)
  const events: IncidentTimelineEvent[] = []

  // 1. Deploys and rollbacks within [fromMs, effectiveToMs]
  for (const dep of classifyDeploysUpTo(deploys, replayNow)) {
    if (dep.timeMs < fromMs || dep.timeMs > effectiveToMs) continue
    const verb = dep.action === 'Rolled back to' ? 'rolled back to' : 'deployed'
    events.push({
      id: `dep-${dep.id}`,
      kind: dep.action === 'Rolled back to' ? 'rollback' : 'deploy',
      timeMs: dep.timeMs,
      timeLabel: dep.timeLabel,
      service: dep.service,
      text: `${capitalizeService(dep.service)} ${verb} ${dep.version}`,
    })
  }

  // 2. P1 / P2 alerts within [fromMs, effectiveToMs]
  for (const alert of alerts) {
    if (alert.severity !== 1 && alert.severity !== 2) continue
    const timeMs = Date.parse(alert.at)
    if (!Number.isFinite(timeMs) || timeMs < fromMs || timeMs > effectiveToMs) continue
    events.push({
      id: `alt-${alert.id}`,
      kind: 'alert',
      timeMs,
      timeLabel: formatIst(timeMs),
      service: alert.service,
      severity: alert.severity,
      text: alert.title,
    })
  }

  // 3. Incident starts and recovery/confirming milestones per service
  for (const service of SERVICES) {
    const svcSeries = metricsByService[service]
    const errWin = detectIncidentWindow(svcSeries.errorRate, effectiveToMs, fromMs)
    const latWin = detectIncidentWindow(svcSeries.latencyP95, effectiveToMs, fromMs)

    if (errWin) {
      events.push({
        id: `inc-err-${service}-${errWin.startMs}`,
        kind: 'incident',
        timeMs: errWin.startMs,
        timeLabel: formatIst(errWin.startMs),
        service,
        text: `Error rate on ${service} rose above usual`,
      })
    }

    if (latWin) {
      events.push({
        id: `inc-lat-${service}-${latWin.startMs}`,
        kind: 'incident',
        timeMs: latWin.startMs,
        timeLabel: formatIst(latWin.startMs),
        service,
        text: `Latency p95 on ${service} rose above usual`,
      })
    }

    if (errWin || latWin) {
      const { anchorStartMs } = serviceUsual(svcSeries, effectiveToMs)
      const errVerdict = recoveryVerdict(svcSeries.errorRate, effectiveToMs, { anchorStartMs })
      const latVerdict = recoveryVerdict(svcSeries.latencyP95, effectiveToMs, { anchorStartMs })
      const agg = aggregateRecovery([errVerdict, latVerdict], effectiveToMs)

      if (
        agg.state === 'recovered' &&
        agg.normalSinceMs !== null &&
        agg.normalSinceMs >= fromMs &&
        agg.normalSinceMs <= effectiveToMs
      ) {
        events.push({
          id: `rec-${service}-${agg.normalSinceMs}`,
          kind: 'recovery',
          timeMs: agg.normalSinceMs,
          timeLabel: formatIst(agg.normalSinceMs),
          service,
          text: `${capitalizeService(service)} back to its usual level`,
        })
      } else if (
        agg.state === 'confirming' &&
        agg.normalSinceMs !== null &&
        agg.normalSinceMs >= fromMs &&
        agg.normalSinceMs <= effectiveToMs
      ) {
        events.push({
          id: `conf-${service}-${agg.normalSinceMs}`,
          kind: 'confirming',
          timeMs: agg.normalSinceMs,
          timeLabel: formatIst(agg.normalSinceMs),
          service,
          text: `Recovery being confirmed for ${service}`,
        })
      }
    }
  }

  events.sort(
    (a, b) =>
      a.timeMs - b.timeMs ||
      EVENT_KIND_RANK[a.kind] - EVENT_KIND_RANK[b.kind] ||
      a.service.localeCompare(b.service) ||
      a.id.localeCompare(b.id),
  )

  const headline =
    events.length === 0
      ? 'No incident events in this time range. Widen the range to see earlier activity.'
      : `${events.length} timeline ${events.length === 1 ? 'event' : 'events'} between ${formatIst(fromMs)} and ${formatIst(effectiveToMs)}.`

  return {
    events,
    headline,
  }
}
