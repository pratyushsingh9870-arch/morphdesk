import type { Device, Goal } from '../types'
import type { ExclusionReason } from '../engine/compose'

export const DEVICE_LABELS: Record<Device, string> = {
  desktop: 'Desktop',
  tablet: 'Tablet',
  phone: 'Phone',
}

export const STATIC_WHY_MESSAGE =
  'Static dashboard: every panel in a fixed order. Nothing adapts to your question, the device or the urgency.'

export const GOAL_LABELS: Record<Goal, string> = {
  investigate_failures: 'Investigate failures',
  diagnose_latency: 'Diagnose latency',
  assess_deploy: 'Assess a deploy',
  triage_alerts: 'Triage alerts',
  verify_recovery: 'Verify recovery',
}

export const TERM_LABELS: Record<string, string> = {
  goal: 'Fits your task',
  stage: 'Fits this step',
  entity: 'Matches what you named',
  learned: 'Your feedback',
  attentionCost: 'Attention cost',
  stability: 'Kept in place',
  anchor: 'Incident anchor',
  pinned: 'Pinned by you',
  minimumVisibility: 'Kept to show 3 panels',
}

export const REASON_LABELS: Record<ExclusionReason, string> = {
  hidden: 'hidden by you',
  belowThreshold: 'left out as not relevant enough for this step',
  overBudget: 'left out to keep the view focused',
  overItemCap: 'left out: no room at this urgency',
  pinnedNoRoom: 'pinned, but no room on this screen',
}

export const PRESET_DESCRIPTIONS: Record<
  'failures' | 'confirming' | 'recovery' | 'latency' | 'end',
  string
> = {
  failures: 'Payment failures',
  confirming: 'Recovery confirming',
  recovery: 'After the rollback',
  latency: 'Search latency',
  end: 'End of day',
}
