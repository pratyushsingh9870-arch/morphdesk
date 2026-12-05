import { AlertTriangle, CheckCircle, XCircle } from 'lucide-react'
import type { ServiceName } from '../../types'
import { dataService } from '../../data/dataService'
import { SERVICES } from '../../data/seed'
import { formatIstTime, formatMs, formatPercent } from './format'
import {
  healthStatus,
  latestAtOrBefore,
  serviceUsual,
  type HealthStatus,
} from './metrics'
import type { PanelProps } from './types'
import { useAsync } from './useAsync'
import { isNarrowPanel, useContainerWidth } from './useContainerWidth'

const STATUS_RANK: Record<HealthStatus, number> = {
  critical: 0,
  degraded: 1,
  healthy: 2,
}

const STATUS_LABEL: Record<HealthStatus, string> = {
  critical: 'Critical',
  degraded: 'Degraded',
  healthy: 'Healthy',
}

interface ServiceHealthRow {
  service: ServiceName
  status: HealthStatus
  latencyLatest: number
  latencyUsual: number
  latencyRatio: number
  errorLatest: number
  errorUsual: number
  errorRatio: number
  worstRatio: number
}

interface ServiceHealthData {
  hasData: boolean
  headline: string
  rows: ServiceHealthRow[]
}

function StatusIcon({ status }: { status: HealthStatus }) {
  if (status === 'critical') {
    return <XCircle className="h-4 w-4 shrink-0 text-sev-1" aria-hidden="true" />
  }
  if (status === 'degraded') {
    return <AlertTriangle className="h-4 w-4 shrink-0 text-sev-2" aria-hidden="true" />
  }
  return <CheckCircle className="h-4 w-4 shrink-0 text-morph" aria-hidden="true" />
}

export function ServiceHealthGridPanel({
  density,
  variant,
  replayNow,
  timeRange,
}: PanelProps) {
  const [containerRef, containerWidth] = useContainerWidth()
  const narrow = isNarrowPanel(containerWidth)
  const parsedTo = Date.parse(timeRange.to)
  const toMs = Number.isFinite(parsedTo) ? Math.min(parsedTo, replayNow) : replayNow

  const { data, loading, error } = useAsync<ServiceHealthData>(async () => {
    const entries = await Promise.all(
      SERVICES.map(async (service) => {
        const [latPoints, errPoints, volPoints] = await Promise.all([
          dataService.getMetric(service, 'latencyP95'),
          dataService.getMetric(service, 'errorRate'),
          dataService.getMetric(service, 'volume'),
        ])
        const latLatestSample = latestAtOrBefore(latPoints, toMs)
        const errLatestSample = latestAtOrBefore(errPoints, toMs)
        const { usual } = serviceUsual(
          { errorRate: errPoints, latencyP95: latPoints, volume: volPoints },
          toMs,
        )

        const latencyLatest = latLatestSample?.value ?? 0
        const errorLatest = errLatestSample?.value ?? 0
        const latencyRatio =
          usual.latencyP95 > 0 && latLatestSample ? latencyLatest / usual.latencyP95 : 1
        const errorRatio =
          usual.errorRate > 0 && errLatestSample ? errorLatest / usual.errorRate : 1
        const status = healthStatus(latencyRatio, errorRatio)

        return {
          hasSamples: latLatestSample !== null || errLatestSample !== null,
          row: {
            service,
            status,
            latencyLatest,
            latencyUsual: usual.latencyP95,
            latencyRatio,
            errorLatest,
            errorUsual: usual.errorRate,
            errorRatio,
            worstRatio: Math.max(latencyRatio, errorRatio),
          } satisfies ServiceHealthRow,
        }
      }),
    )

    const hasData = entries.some((e) => e.hasSamples)
    if (!hasData) {
      return {
        hasData: false,
        headline: `No service health samples up to ${formatIstTime(toMs)}`,
        rows: [],
      }
    }

    const rows = entries
      .map((e) => e.row)
      .sort(
        (a, b) =>
          STATUS_RANK[a.status] - STATUS_RANK[b.status] ||
          b.worstRatio - a.worstRatio ||
          a.service.localeCompare(b.service),
      )

    const top = rows[0]
    let headline: string
    if (top.status !== 'healthy') {
      const driver =
        top.errorRatio >= top.latencyRatio
          ? `error rate ${top.errorRatio.toFixed(1)}× usual`
          : `p95 ${top.latencyRatio.toFixed(1)}× usual`
      headline = `${top.service} is ${top.status}: ${driver}`
    } else {
      headline = `All ${rows.length} services are within their usual range`
    }

    return {
      hasData: true,
      headline,
      rows,
    }
  }, [toMs])

  const textSize =
    variant === 'comfortable'
      ? 'text-[0.9375rem]'
      : variant === 'compact'
        ? 'text-[0.8125rem]'
        : 'text-[0.9375rem]'
  const rowHeight = variant === 'touch' ? 'min-h-11' : ''
  const tableRowHeight = variant === 'touch' ? 'h-11' : ''
  const cellPad =
    variant === 'touch' ? 'py-2.5 px-2' : variant === 'comfortable' ? 'py-2 px-2' : 'py-1.5 px-2'

  let content: React.ReactNode
  if (loading) {
    content = <p className={`${textSize} text-muted`}>Loading…</p>
  } else if (error || !data) {
    content = (
      <p className={`${textSize} text-sev-1`}>
        Could not load service health{error ? `: ${error.message}` : '.'}
      </p>
    )
  } else if (!data.hasData) {
    content = <p className={`${textSize} text-muted tabular-nums`}>{data.headline}</p>
  } else {
    const nonHealthy = data.rows.filter((r) => r.status !== 'healthy')
    const healthyCount = data.rows.length - nonHealthy.length
    const visibleRows = density === 'focus' ? nonHealthy : data.rows
    const showRatios = density === 'compact'

    content = (
      <div className="flex flex-col gap-3">
        <p className={`max-w-[78ch] font-bold text-ink tabular-nums ${textSize}`}>
          {data.headline}
        </p>

        {visibleRows.length > 0 &&
          (narrow ? (
            <ul aria-label="Service health status" className="flex flex-col divide-y divide-rule">
              {visibleRows.map((row) => (
                <li key={row.service} className={`flex flex-col gap-1 py-2 ${rowHeight}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className={`font-bold text-ink ${textSize}`}>{row.service}</span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-[4px] bg-mineral px-1.5 py-0.5 text-[0.75rem] ${
                        row.status === 'critical'
                          ? 'font-bold text-sev-1'
                          : row.status === 'degraded'
                            ? 'font-bold text-sev-2'
                            : 'text-morph'
                      }`}
                    >
                      <StatusIcon status={row.status} />
                      {STATUS_LABEL[row.status]}
                    </span>
                  </div>

                  <div className={`flex items-center justify-between gap-2 tabular-nums text-muted ${textSize}`}>
                    <span>
                      p95 {formatMs(row.latencyLatest)}
                      {showRatios ? ` (${row.latencyRatio.toFixed(1)}×)` : ''}
                    </span>
                    <span>
                      err {formatPercent(row.errorLatest, 1)}
                      {showRatios ? ` (${row.errorRatio.toFixed(1)}×)` : ''}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <table className={`w-full border-collapse text-left ${textSize}`}>
              <thead>
                <tr className="border-b border-rule text-[0.8125rem] text-muted">
                  <th scope="col" className={`font-bold ${cellPad}`}>
                    Service
                  </th>
                  <th scope="col" className={`font-bold ${cellPad}`}>
                    Status
                  </th>
                  <th scope="col" className={`text-right font-bold ${cellPad}`}>
                    p95 latency
                  </th>
                  <th scope="col" className={`text-right font-bold ${cellPad}`}>
                    Error rate
                  </th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((row) => (
                  <tr
                    key={row.service}
                    className={`border-b border-rule last:border-b-0 ${tableRowHeight}`}
                  >
                    <td className={`font-bold text-ink ${cellPad}`}>{row.service}</td>
                    <td className={cellPad}>
                      <span
                        className={`inline-flex items-center gap-1.5 ${
                          row.status === 'critical'
                            ? 'font-bold text-sev-1'
                            : row.status === 'degraded'
                              ? 'font-bold text-sev-2'
                              : 'text-morph'
                        }`}
                      >
                        <StatusIcon status={row.status} />
                        {STATUS_LABEL[row.status]}
                      </span>
                    </td>
                    <td className={`text-right tabular-nums text-ink ${cellPad}`}>
                      {formatMs(row.latencyLatest)}
                      {showRatios && (
                        <span className="ml-1 text-muted">({row.latencyRatio.toFixed(1)}×)</span>
                      )}
                    </td>
                    <td className={`text-right tabular-nums text-ink ${cellPad}`}>
                      {formatPercent(row.errorLatest, 1)}
                      {showRatios && (
                        <span className="ml-1 text-muted">({row.errorRatio.toFixed(1)}×)</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ))}

        {density === 'focus' && healthyCount > 0 && (
          <p className="inline-flex items-center gap-1.5 text-[0.8125rem] tabular-nums text-muted">
            <CheckCircle className="h-3.5 w-3.5 text-morph" aria-hidden="true" />
            {nonHealthy.length === 0
              ? `All ${healthyCount} services healthy`
              : `${healthyCount} ${healthyCount === 1 ? 'other' : 'others'} healthy`}
          </p>
        )}
      </div>
    )
  }

  return (
    <div ref={containerRef} className="w-full">
      {content}
    </div>
  )
}
