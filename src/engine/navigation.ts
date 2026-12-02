// Task-specific navigation: which workflow stages each goal walks through,
// what each stage is called for that goal, and how to move between them.
// Pure functions only.

import type { Goal, Stage } from '../types'

// The stages each goal actually uses, in order. 15 valid goal–stage pairs.
export const STAGE_PATHS: Record<Goal, readonly Stage[]> = {
  investigate_failures: ['triage', 'diagnose', 'mitigate', 'verify'],
  diagnose_latency: ['triage', 'diagnose', 'mitigate', 'verify'],
  assess_deploy: ['triage', 'diagnose', 'mitigate', 'verify'],
  triage_alerts: ['triage', 'diagnose'],
  verify_recovery: ['verify'],
}

// Stage names shown in the stepper. Investigate-failures uses the wording of
// the official WD-02 example: Failed Transactions → Root Cause → Related
// Events → Resolution.
const DEFAULT_LABELS: Record<Stage, string> = {
  triage: 'Triage',
  diagnose: 'Diagnose',
  mitigate: 'Mitigate',
  verify: 'Verify recovery',
}

const GOAL_LABELS: Partial<Record<Goal, Partial<Record<Stage, string>>>> = {
  investigate_failures: {
    triage: 'Failed transactions',
    diagnose: 'Root cause & related events',
    mitigate: 'Resolution',
    verify: 'Verify recovery',
  },
  diagnose_latency: { triage: 'Find the slow service', diagnose: 'Root cause', mitigate: 'Resolution' },
  assess_deploy: { triage: 'What changed', diagnose: 'Impact of the deploy', mitigate: 'Roll back or keep' },
  triage_alerts: { triage: 'Active alerts', diagnose: 'Investigate' },
}

export function stageLabel(goal: Goal, stage: Stage): string {
  return GOAL_LABELS[goal]?.[stage] ?? DEFAULT_LABELS[stage]
}

export function isValidStage(goal: Goal, stage: Stage): boolean {
  return STAGE_PATHS[goal].includes(stage)
}

// An impossible pair (e.g. verify_recovery in triage) becomes the goal's first
// valid stage. The caller can log `changed` to make the correction visible.
export function normalizeStage(goal: Goal, stage: Stage): { stage: Stage; changed: boolean } {
  return isValidStage(goal, stage) ? { stage, changed: false } : { stage: STAGE_PATHS[goal][0], changed: true }
}

// The next stage in the goal's path, or null at the end.
export function nextStage(goal: Goal, stage: Stage): Stage | null {
  const path = STAGE_PATHS[goal]
  const i = path.indexOf(stage)
  return i >= 0 && i < path.length - 1 ? path[i + 1] : null
}

export function previousStage(goal: Goal, stage: Stage): Stage | null {
  const path = STAGE_PATHS[goal]
  const i = path.indexOf(stage)
  return i > 0 ? path[i - 1] : null
}
