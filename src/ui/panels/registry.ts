import type { ComponentType } from 'react'
import type { PanelProps } from './types'
import { IncidentSummaryPanel } from './IncidentSummaryPanel'
import { FailedTxnTablePanel } from './FailedTxnTablePanel'
import { FailureBreakdownPanel } from './FailureBreakdownPanel'
import { LatencyChartPanel } from './LatencyChartPanel'

// Real panels. Any component not listed here renders as a placeholder.
export const PANEL_COMPONENTS: Partial<Record<string, ComponentType<PanelProps>>> = {
  'incident-summary': IncidentSummaryPanel,
  'failed-txn-table': FailedTxnTablePanel,
  'failure-breakdown': FailureBreakdownPanel,
  'latency-chart': LatencyChartPanel,
}
