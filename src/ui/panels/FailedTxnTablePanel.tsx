/* eslint-disable react-refresh/only-export-components -- exports pure shapeFailedTransactions helper for Node unit tests */
import type { Transaction } from '../../types'
import { toIstIso } from '../../app/clock'
import { dataService } from '../../data/dataService'
import { formatAmount, formatIstTime, formatPercent } from './format'
import type { PanelProps } from './types'
import { useAsync } from './useAsync'
import { isNarrowPanel, useContainerWidth } from './useContainerWidth'

const ROW_LIMIT_BY_DENSITY: Record<PanelProps['density'], number> = {
  focus: 5,
  comfortable: 10,
  compact: 20,
}

export interface FailedTxnTableData {
  totalAttempts: number
  totalMatchedFailures: number
  failureRatePct: number
  rows: Transaction[]
  headline: string
}

export function narrowTxnDetails(txn: Pick<Transaction, 'gateway' | 'errorCode' | 'amount'>): {
  gatewayAndError: string
  amount: string
} {
  return {
    gatewayAndError: `${txn.gateway}, ${txn.errorCode ?? 'UNKNOWN'}`,
    amount: formatAmount(txn.amount),
  }
}

export function shapeFailedTransactions(
  transactions: readonly Transaction[],
  options: {
    from: string
    to: string
    density: PanelProps['density']
    errorCode?: string
  },
): FailedTxnTableData {
  const { from, to, density, errorCode } = options
  const totalAttempts = transactions.length
  const matched = transactions
    .filter((t) => t.status === 'failed' && (!errorCode || t.errorCode === errorCode))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))

  const totalMatchedFailures = matched.length
  const failureRatePct = totalAttempts > 0 ? (totalMatchedFailures / totalAttempts) * 100 : 0
  const rows = matched.slice(0, ROW_LIMIT_BY_DENSITY[density])

  const fromLabel = formatIstTime(from)
  const toLabel = formatIstTime(to)
  const filterSuffix = errorCode ? ` matching ${errorCode}` : ''

  const headline =
    totalMatchedFailures === 0
      ? `No failed transactions${filterSuffix} between ${fromLabel} and ${toLabel}`
      : `${totalMatchedFailures} failed ${totalMatchedFailures === 1 ? 'transaction' : 'transactions'}${filterSuffix} since ${fromLabel} (${formatPercent(failureRatePct, 1)} of attempts)`

  return {
    totalAttempts,
    totalMatchedFailures,
    failureRatePct,
    rows,
    headline,
  }
}

export function FailedTxnTablePanel({
  density,
  variant,
  intent,
  replayNow,
  timeRange,
}: PanelProps) {
  const [containerRef, containerWidth] = useContainerWidth()
  const narrow = isNarrowPanel(containerWidth)
  const errorCode = intent.entities.errorCode
  const parsedTo = Date.parse(timeRange.to)
  const effectiveToIso = toIstIso(Number.isFinite(parsedTo) ? Math.min(parsedTo, replayNow) : replayNow)

  const { data, loading, error } = useAsync(async () => {
    const txns = await dataService.getTransactions(timeRange.from, effectiveToIso)
    return shapeFailedTransactions(txns, {
      from: timeRange.from,
      to: effectiveToIso,
      density,
      errorCode,
    })
  }, [timeRange.from, effectiveToIso, density, errorCode])

  const textSize =
    variant === 'comfortable'
      ? 'text-[0.9375rem]'
      : variant === 'compact'
        ? 'text-[0.8125rem]'
        : 'text-[0.9375rem]'

  const cellPad =
    variant === 'touch' ? 'py-3 px-2' : variant === 'comfortable' ? 'py-2 px-2' : 'py-1 px-2'
  const rowHeight = variant === 'touch' ? 'h-11' : ''

  let content: React.ReactNode
  if (loading) {
    content = <p className={`${textSize} text-muted`}>Loading…</p>
  } else if (error || !data) {
    content = (
      <p className={`${textSize} text-sev-1`}>
        Could not load transactions{error ? `: ${error.message}` : '.'}
      </p>
    )
  } else if (data.rows.length === 0) {
    content = <p className={`${textSize} text-muted tabular-nums`}>{data.headline}</p>
  } else {
    content = (
      <div className="flex flex-col gap-3">
        <p className={`max-w-[78ch] font-bold text-ink tabular-nums ${textSize}`}>
          {data.headline}
        </p>

        {narrow ? (
          <table className={`w-full border-collapse text-left ${textSize}`}>
            <thead>
              <tr className="border-b border-rule text-[0.8125rem] text-muted">
                <th scope="col" className={`font-bold ${cellPad}`}>
                  Time
                </th>
                <th scope="col" className={`font-bold ${cellPad}`}>
                  Details
                </th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((txn) => {
                const details = narrowTxnDetails(txn)
                return (
                  <tr
                    key={txn.id}
                    className={`border-b border-rule last:border-b-0 ${rowHeight}`}
                  >
                    <td className={`align-top whitespace-nowrap tabular-nums text-ink ${cellPad}`}>
                      {formatIstTime(txn.at)}
                    </td>
                    <td className={cellPad}>
                      <div className="text-ink">{details.gatewayAndError}</div>
                      <div className="text-[0.8125rem] tabular-nums text-muted">
                        {details.amount}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        ) : (
          <div className="overflow-x-auto">
            <table className={`w-full border-collapse text-left ${textSize}`}>
              <thead>
                <tr className="border-b border-rule text-[0.8125rem] text-muted">
                  <th scope="col" className={`font-bold ${cellPad}`}>
                    Time
                  </th>
                  <th scope="col" className={`font-bold ${cellPad}`}>
                    Gateway
                  </th>
                  <th scope="col" className={`font-bold ${cellPad}`}>
                    Error code
                  </th>
                  <th scope="col" className={`text-right font-bold ${cellPad}`}>
                    Amount
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((txn) => (
                  <tr key={txn.id} className={`border-b border-rule last:border-b-0 ${rowHeight}`}>
                    <td className={`tabular-nums text-ink ${cellPad}`}>{formatIstTime(txn.at)}</td>
                    <td className={`text-ink ${cellPad}`}>{txn.gateway}</td>
                    <td className={`text-sev-1 ${cellPad}`}>{txn.errorCode ?? 'UNKNOWN'}</td>
                    <td className={`text-right tabular-nums text-ink ${cellPad}`}>
                      {formatAmount(txn.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {data.totalMatchedFailures > data.rows.length && (
          <p className="text-[0.8125rem] tabular-nums text-muted">
            Showing newest {data.rows.length} of {data.totalMatchedFailures} failed transactions.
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
