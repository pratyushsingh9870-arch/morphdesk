/* eslint-disable react-refresh/only-export-components -- exports pure summarizeIncident helper for Node unit tests */
import type { Alert, Transaction, Urgency } from '../../types'
import { toIstIso } from '../../app/clock'
import { activeUrgency } from '../../app/urgency'
import { dataService } from '../../data/dataService'
import { formatIstTime, formatPercent } from './format'
import type { PanelProps } from './types'
import { useAsync } from './useAsync'

const ONE_HOUR_MS = 60 * 60 * 1000
const FIFTEEN_MINUTES_MS = 15 * 60 * 1000

const SEVERITY_BADGE_CLASS: Record<Urgency, string> = {
  1: 'bg-sev-1 text-surface',
  2: 'bg-sev-2 text-surface',
  3: 'bg-sev-3 text-surface',
  4: 'bg-sev-4 text-surface',
}

export interface IncidentSummaryData {
  urgency: Urgency
  activeCount: number
  topAlert: Alert | null
  sinceTime: string
  recentFailureRatePct: number | null
  headline: string
}

export function summarizeIncident(
  alerts: readonly Alert[],
  replayNow: number,
  recentTransactions?: readonly Transaction[],
): IncidentSummaryData {
  const windowStart = replayNow - ONE_HOUR_MS
  const active = alerts
    .filter((a) => {
      const atMs = Date.parse(a.at)
      return atMs > windowStart && atMs <= replayNow
    })
    .sort((a, b) => a.severity - b.severity || Date.parse(b.at) - Date.parse(a.at))

  const urgency = activeUrgency(alerts, replayNow)
  const topAlert = active[0] ?? null
  const sinceTime = topAlert ? formatIstTime(topAlert.at) : formatIstTime(replayNow)

  let recentFailureRatePct: number | null = null
  if (recentTransactions) {
    if (recentTransactions.length === 0) {
      recentFailureRatePct = 0
    } else {
      const failedCount = recentTransactions.filter((t) => t.status === 'failed').length
      recentFailureRatePct = (failedCount / recentTransactions.length) * 100
    }
  }

  const headline = topAlert
    ? `${topAlert.title} since ${sinceTime}`
    : `No active alerts at ${formatIstTime(replayNow)}`

  return {
    urgency,
    activeCount: active.length,
    topAlert,
    sinceTime,
    recentFailureRatePct,
    headline,
  }
}

export function IncidentSummaryPanel({ density, variant, replayNow }: PanelProps) {
  const includeRecentRate = density === 'compact'
  const recentFrom = toIstIso(replayNow - FIFTEEN_MINUTES_MS)
  const recentTo = toIstIso(replayNow)

  const { data, loading, error } = useAsync(async () => {
    const alerts = await dataService.getAlerts()
    const recentTxns = includeRecentRate
      ? await dataService.getTransactions(recentFrom, recentTo)
      : undefined
    return summarizeIncident(alerts, replayNow, recentTxns)
  }, [replayNow, includeRecentRate, recentFrom, recentTo])

  const textSize =
    variant === 'comfortable'
      ? 'text-[1rem]'
      : variant === 'compact'
        ? 'text-[0.875rem]'
        : 'text-[0.9375rem]'

  const touchRow = variant === 'touch' ? 'min-h-11' : ''

  if (loading) {
    return <p className={`${textSize} text-muted`}>Loading…</p>
  }

  if (error || !data) {
    return (
      <p className={`${textSize} text-sev-1`}>
        Could not load active alerts{error ? `: ${error.message}` : '.'}
      </p>
    )
  }

  if (!data.topAlert) {
    return (
      <div className={`flex flex-wrap items-center gap-2 ${textSize} ${touchRow}`}>
        <span className="text-muted tabular-nums">{data.headline}</span>
      </div>
    )
  }

  return (
    <div className={`flex flex-wrap items-center gap-2.5 ${textSize} ${touchRow}`}>
      <span
        className={`inline-flex shrink-0 items-center rounded-[4px] px-2 py-0.5 text-[0.8125rem] font-bold tabular-nums ${SEVERITY_BADGE_CLASS[data.urgency]}`}
      >
        P{data.urgency}
      </span>
      <span className="font-normal text-ink tabular-nums">{data.headline}</span>
      {(density === 'comfortable' || density === 'compact') && (
        <span className="rounded-[4px] border border-rule bg-mineral px-2 py-0.5 text-[0.8125rem] tabular-nums text-ink">
          {data.activeCount} active {data.activeCount === 1 ? 'alert' : 'alerts'}
        </span>
      )}
      {density === 'compact' && data.recentFailureRatePct !== null && (
        <span className="rounded-[4px] border border-rule bg-mineral px-2 py-0.5 text-[0.8125rem] tabular-nums text-muted">
          {formatPercent(data.recentFailureRatePct, 1)} failed in last 15m
        </span>
      )}
    </div>
  )
}
