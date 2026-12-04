import type { ComponentType } from 'react'
import type { PanelProps } from './types'
import { IncidentSummaryPanel } from './IncidentSummaryPanel'
import { FailedTxnTablePanel } from './FailedTxnTablePanel'
import { FailureBreakdownPanel } from './FailureBreakdownPanel'
import { LatencyChartPanel } from './LatencyChartPanel'
import { ErrorRateChartPanel } from './ErrorRateChartPanel'
import { RecoveryStatusPanel } from './RecoveryStatusPanel'
import { RecoveryComparisonPanel } from './RecoveryComparisonPanel'
import { ServiceHealthGridPanel } from './ServiceHealthGridPanel'
import { VolumeChartPanel } from './VolumeChartPanel'
import { AlertFeedPanel } from './AlertFeedPanel'
import { DeployTimelinePanel } from './DeployTimelinePanel'
import { IncidentTimelinePanel } from './IncidentTimelinePanel'
import { CorrelationHintsPanel } from './CorrelationHintsPanel'
import { RunbookChecklistPanel } from './RunbookChecklistPanel'
import { RelatedLogsPanel } from './RelatedLogsPanel'

// Real panels. Any component not listed here renders as a placeholder.
export const PANEL_COMPONENTS: Partial<Record<string, ComponentType<PanelProps>>> = {
  'incident-summary': IncidentSummaryPanel,
  'failed-txn-table': FailedTxnTablePanel,
  'failure-breakdown': FailureBreakdownPanel,
  'latency-chart': LatencyChartPanel,
  'error-rate-chart': ErrorRateChartPanel,
  'recovery-status': RecoveryStatusPanel,
  'recovery-comparison': RecoveryComparisonPanel,
  'service-health-grid': ServiceHealthGridPanel,
  'volume-chart': VolumeChartPanel,
  'alert-feed': AlertFeedPanel,
  'deploy-timeline': DeployTimelinePanel,
  'incident-timeline': IncidentTimelinePanel,
  'correlation-hints': CorrelationHintsPanel,
  'runbook-checklist': RunbookChecklistPanel,
  'related-logs': RelatedLogsPanel,
}
