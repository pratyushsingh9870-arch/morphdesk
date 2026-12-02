// Component registry: the 15 MorphDesk components and their scoring data.
//
// This file is the SOURCE OF TRUTH for the component matrix (Research &
// Architecture Review, Section 6). manifests.test.ts asserts every value, so
// a change here is deliberate and must be mirrored in the review doc and the
// workbook.
//
// The engine never places a component by name. It only reads these numbers.

import type { ComponentManifest, DataNeed, Device, Goal, Stage } from '../types'

// Grid width per device class. compose() packs components into these columns.
export const GRID_COLUMNS: Record<Device, number> = {
  desktop: 12,
  tablet: 8,
  phone: 4,
}

// Size presets (columns x rows) per device. Phone is always full width (4).
type SizeName = 'small' | 'medium' | 'large'

const SIZES: Record<SizeName, ComponentManifest['sizes']> = {
  // A glanceable card (cost-1 components).
  small: {
    desktop: { cols: 3, rows: 1 },
    tablet: { cols: 4, rows: 1 },
    phone: { cols: 4, rows: 1 },
  },
  // A chart or a short list.
  medium: {
    desktop: { cols: 6, rows: 2 },
    tablet: { cols: 8, rows: 2 },
    phone: { cols: 4, rows: 2 },
  },
  // A dense table (cost-3 components).
  large: {
    desktop: { cols: 8, rows: 3 },
    tablet: { cols: 8, rows: 3 },
    phone: { cols: 4, rows: 3 },
  },
}

// Fixed orders used for readable rows below and for tests.
export const GOALS: readonly Goal[] = [
  'investigate_failures',
  'diagnose_latency',
  'assess_deploy',
  'triage_alerts',
  'verify_recovery',
]

export const STAGES: readonly Stage[] = ['triage', 'diagnose', 'mitigate', 'verify']

type FiveScores = [number, number, number, number, number] // IF, DL, AD, TA, VR
type FourScores = [number, number, number, number] // triage, diagnose, mitigate, verify

// Builds one manifest from a row that reads like the Section 6 table.
function component(
  id: string,
  title: string,
  goalScores: FiveScores,
  stageScores: FourScores,
  densityCost: 1 | 2 | 3,
  size: SizeName,
  needs: DataNeed[],
): ComponentManifest {
  const relevance: Partial<Record<Goal, number>> = {}
  GOALS.forEach((goal, i) => {
    relevance[goal] = goalScores[i]
  })

  const stages: Partial<Record<Stage, number>> = {}
  STAGES.forEach((stage, i) => {
    stages[stage] = stageScores[i]
  })

  return {
    id,
    title,
    relevance,
    stages,
    needs,
    densityCost,
    sizes: SIZES[size],
    variants: ['compact', 'comfortable', 'touch'],
  }
}

// REGISTRY ORDER MATTERS: it is the final tie-breaker when two components
// have the same rounded score and the same goal relevance.
//
//                                                     IF   DL   AD   TA   VR     tri  dia  mit  ver   cost
export const MANIFESTS: readonly ComponentManifest[] = [
  component('incident-summary', 'Incident summary',
    [0.8, 0.7, 0.6, 0.8, 0.6], [1.0, 0.6, 0.5, 0.5], 1, 'small', []),
  component('alert-feed', 'Alerts',
    [0.6, 0.5, 0.4, 1.0, 0.4], [1.0, 0.4, 0.2, 0.3], 2, 'medium', []),
  component('service-health-grid', 'Service health (p95 latency, error status)',
    [0.4, 0.8, 0.4, 0.8, 0.7], [0.9, 0.5, 0.2, 0.7], 2, 'medium', []),
  component('failed-txn-table', 'Failed transactions',
    [1.0, 0.1, 0.4, 0.3, 0.5], [0.8, 0.9, 0.3, 0.5], 3, 'large', ['txnType', 'timeRange']),
  component('failure-breakdown', 'Failures by gateway and error code',
    [1.0, 0.0, 0.5, 0.3, 0.3], [0.6, 1.0, 0.4, 0.3], 2, 'medium', ['txnType', 'timeRange']),
  component('error-rate-chart', 'Error rate',
    [0.8, 0.3, 0.8, 0.5, 1.0], [0.7, 0.7, 0.5, 1.0], 2, 'medium', ['service', 'timeRange']),
  component('latency-chart', 'p95 latency',
    [0.2, 1.0, 0.6, 0.4, 0.6], [0.6, 1.0, 0.4, 0.8], 2, 'medium', ['service', 'timeRange']),
  component('volume-chart', 'Traffic volume',
    [0.5, 0.5, 0.4, 0.2, 0.7], [0.4, 0.5, 0.2, 0.8], 2, 'medium', ['service', 'timeRange']),
  component('deploy-timeline', 'Deploys and version changes',
    [0.7, 0.6, 1.0, 0.3, 0.6], [0.4, 0.9, 0.7, 0.4], 2, 'medium', ['service']),
  component('correlation-hints', 'Possible correlations',
    [0.9, 0.8, 0.9, 0.4, 0.2], [0.3, 1.0, 0.5, 0.1], 2, 'medium', ['service']),
  component('related-logs', 'Related logs',
    [0.7, 0.7, 0.6, 0.3, 0.3], [0.2, 1.0, 0.3, 0.3], 3, 'large', ['service', 'timeRange']),
  component('incident-timeline', 'Incident timeline',
    [0.6, 0.5, 0.7, 0.6, 0.7], [0.5, 0.8, 0.5, 0.7], 2, 'medium', ['timeRange']),
  component('runbook-checklist', 'Runbook checklist (manual steps)',
    [0.6, 0.6, 0.7, 0.5, 0.4], [0.2, 0.4, 1.0, 0.5], 2, 'medium', []),
  component('recovery-comparison', 'Before, during and after the rollback',
    [0.4, 0.4, 0.7, 0.1, 1.0], [0.0, 0.3, 0.5, 1.0], 2, 'medium', ['service']),
  component('recovery-status', 'Back to baseline?',
    [0.3, 0.3, 0.3, 0.2, 1.0], [0.1, 0.1, 0.4, 1.0], 1, 'small', ['service']),
]

// Lookup by id, for the renderer and the Why panel.
export const MANIFEST_BY_ID: ReadonlyMap<string, ComponentManifest> = new Map(
  MANIFESTS.map((m) => [m.id, m]),
)

// Position in the registry, used as the last tie-breaker in sorting.
export const REGISTRY_INDEX: ReadonlyMap<string, number> = new Map(
  MANIFESTS.map((m, i) => [m.id, i]),
)
