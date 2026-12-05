/* eslint-disable react-refresh/only-export-components -- exports pure groupFailures helper for Node unit tests */
import {
  Bar,
  BarChart,
  Cell,
  LabelList,
  ResponsiveContainer,
  XAxis,
  YAxis,
} from 'recharts'
import type { Transaction } from '../../types'
import { toIstIso } from '../../app/clock'
import { dataService } from '../../data/dataService'
import { formatIstTime, formatPercent } from './format'
import type { PanelProps } from './types'
import { useAsync } from './useAsync'
import { isNarrowPanel, useContainerWidth } from './useContainerWidth'

const GROUP_LIMIT_BY_DENSITY: Record<PanelProps['density'], number> = {
  focus: 3,
  comfortable: 5,
  compact: 8,
}

export interface FailureGroup {
  key: string
  gateway: string
  errorCode: string
  axisLabel: string
  count: number
  sharePct: number
  countLabel: string
}

export interface FailureBreakdownData {
  totalFailures: number
  groups: FailureGroup[]
  headline: string
}

export function narrowFailureLabel(group: Pick<FailureGroup, 'gateway' | 'errorCode'>): string {
  return `${group.gateway}, ${group.errorCode}`
}

export function narrowFailureCountText(group: Pick<FailureGroup, 'count' | 'sharePct'>): string {
  const noun = group.count === 1 ? 'failure' : 'failures'
  return `${group.count} ${noun} (${formatPercent(group.sharePct)})`
}

export function groupFailures(
  transactions: readonly Transaction[],
  options: {
    from: string
    to: string
    density: PanelProps['density']
  },
): FailureBreakdownData {
  const { from, to, density } = options
  const failed = transactions.filter((t) => t.status === 'failed')
  const totalFailures = failed.length

  if (totalFailures === 0) {
    return {
      totalFailures: 0,
      groups: [],
      headline: `No failed transactions between ${formatIstTime(from)} and ${formatIstTime(to)}`,
    }
  }

  const counts = new Map<string, { gateway: string; errorCode: string; count: number }>()
  for (const txn of failed) {
    const errorCode = txn.errorCode ?? 'UNKNOWN'
    const key = `${txn.gateway}::${errorCode}`
    const prev = counts.get(key)
    if (prev) {
      prev.count += 1
    } else {
      counts.set(key, { gateway: txn.gateway, errorCode, count: 1 })
    }
  }

  const sorted = Array.from(counts.entries())
    .map(([key, item]) => {
      const sharePct = (item.count / totalFailures) * 100
      return {
        key,
        gateway: item.gateway,
        errorCode: item.errorCode,
        axisLabel: `${item.errorCode} (${item.gateway})`,
        count: item.count,
        sharePct,
        countLabel: `${item.count} (${formatPercent(sharePct)})`,
      }
    })
    .sort((a, b) => b.count - a.count || a.axisLabel.localeCompare(b.axisLabel))

  const groups = sorted.slice(0, GROUP_LIMIT_BY_DENSITY[density])
  const top = groups[0]
  const headline = `Most failures are ${top.errorCode} on ${top.gateway} (${formatPercent(top.sharePct)})`

  return {
    totalFailures,
    groups,
    headline,
  }
}

export function FailureBreakdownPanel({
  density,
  variant,
  replayNow,
  timeRange,
}: PanelProps) {
  const [containerRef, containerWidth] = useContainerWidth()
  const narrow = isNarrowPanel(containerWidth)
  const parsedTo = Date.parse(timeRange.to)
  const effectiveToIso = toIstIso(Number.isFinite(parsedTo) ? Math.min(parsedTo, replayNow) : replayNow)

  const { data, loading, error } = useAsync(async () => {
    const txns = await dataService.getTransactions(timeRange.from, effectiveToIso)
    return groupFailures(txns, { from: timeRange.from, to: effectiveToIso, density })
  }, [timeRange.from, effectiveToIso, density])

  const textSize =
    variant === 'comfortable'
      ? 'text-[0.9375rem]'
      : variant === 'compact'
        ? 'text-[0.8125rem]'
        : 'text-[0.9375rem]'

  let content: React.ReactNode
  if (loading) {
    content = <p className={`${textSize} text-muted`}>Loading…</p>
  } else if (error || !data) {
    content = (
      <p className={`${textSize} text-sev-1`}>
        Could not load failure breakdown{error ? `: ${error.message}` : '.'}
      </p>
    )
  } else if (data.groups.length === 0) {
    content = <p className={`${textSize} text-muted tabular-nums`}>{data.headline}</p>
  } else if (narrow) {
    content = (
      <div className="flex flex-col gap-3">
        <p className={`max-w-[78ch] font-bold text-ink tabular-nums ${textSize}`}>
          {data.headline}
        </p>

        <ol
          aria-label="Failure counts by gateway and error code"
          className="flex flex-col gap-2.5"
        >
          {data.groups.map((group, idx) => {
            const barWidth = Math.max(4, Math.min(100, Math.round(group.sharePct)))
            return (
              <li
                key={group.key}
                className={`flex flex-col justify-center gap-1 ${
                  variant === 'touch' ? 'min-h-11' : ''
                }`}
              >
                <div className={`${textSize} text-ink`}>{narrowFailureLabel(group)}</div>
                <div className="flex items-center gap-2">
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-mineral">
                    <div
                      className={`h-full rounded-full ${idx === 0 ? 'bg-sev-1' : 'bg-muted'}`}
                      style={{ width: `${barWidth}%` }}
                    />
                  </div>
                  <span className="shrink-0 text-[0.8125rem] tabular-nums text-muted">
                    {narrowFailureCountText(group)}
                  </span>
                </div>
              </li>
            )
          })}
        </ol>
      </div>
    )
  } else {
    const rowHeight = variant === 'touch' ? 46 : variant === 'comfortable' ? 38 : 30
    const chartHeight = Math.max(120, data.groups.length * rowHeight + 16)
    const tickFontSize = variant === 'comfortable' ? 13 : 12

    content = (
      <div className="flex flex-col gap-3">
        <p className={`max-w-[78ch] font-bold text-ink tabular-nums ${textSize}`}>
          {data.headline}
        </p>

        <div aria-label="Failure counts by gateway and error code" className="w-full">
          <ResponsiveContainer width="100%" height={chartHeight}>
            <BarChart
              data={data.groups}
              layout="vertical"
              margin={{ top: 4, right: 76, left: 4, bottom: 4 }}
            >
              <XAxis type="number" hide />
              <YAxis
                type="category"
                dataKey="axisLabel"
                width={215}
                axisLine={false}
                tickLine={false}
                tick={{ fill: '#16222B', fontSize: tickFontSize }}
              />
              <Bar dataKey="count" isAnimationActive={false} radius={[0, 4, 4, 0]}>
                {data.groups.map((entry, idx) => (
                  <Cell key={entry.key} fill={idx === 0 ? '#B42318' : '#56656F'} />
                ))}
                <LabelList
                  dataKey="countLabel"
                  position="right"
                  fill="#16222B"
                  fontSize={tickFontSize}
                />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    )
  }

  return (
    <div ref={containerRef} className="w-full">
      {content}
    </div>
  )
}
