import { describe, it, expect } from 'vitest'
import { GOALS, GRID_COLUMNS, MANIFESTS, MANIFEST_BY_ID, REGISTRY_INDEX, STAGES } from './manifests'

// The approved matrix (Research & Architecture Review, Section 6), copied
// verbatim. If a number changes, change it here AND in the doc and workbook.
const APPROVED_MATRIX = `
id,IF,DL,AD,TA,VR,triage,diagnose,mitigate,verify,cost
incident-summary,0.8,0.7,0.6,0.8,0.6,1.0,0.6,0.5,0.5,1
alert-feed,0.6,0.5,0.4,1.0,0.4,1.0,0.4,0.2,0.3,2
service-health-grid,0.4,0.8,0.4,0.8,0.7,0.9,0.5,0.2,0.7,2
failed-txn-table,1.0,0.1,0.4,0.3,0.5,0.8,0.9,0.3,0.5,3
failure-breakdown,1.0,0.0,0.5,0.3,0.3,0.6,1.0,0.4,0.3,2
error-rate-chart,0.8,0.3,0.8,0.5,1.0,0.7,0.7,0.5,1.0,2
latency-chart,0.2,1.0,0.6,0.4,0.6,0.6,1.0,0.4,0.8,2
volume-chart,0.5,0.5,0.4,0.2,0.7,0.4,0.5,0.2,0.8,2
deploy-timeline,0.7,0.6,1.0,0.3,0.6,0.4,0.9,0.7,0.4,2
correlation-hints,0.9,0.8,0.9,0.4,0.2,0.3,1.0,0.5,0.1,2
related-logs,0.7,0.7,0.6,0.3,0.3,0.2,1.0,0.3,0.3,3
incident-timeline,0.6,0.5,0.7,0.6,0.7,0.5,0.8,0.5,0.7,2
runbook-checklist,0.6,0.6,0.7,0.5,0.4,0.2,0.4,1.0,0.5,2
recovery-comparison,0.4,0.4,0.7,0.1,1.0,0.0,0.3,0.5,1.0,2
recovery-status,0.3,0.3,0.3,0.2,1.0,0.1,0.1,0.4,1.0,1
`

const rows = APPROVED_MATRIX.trim()
  .split('\n')
  .slice(1)
  .map((line) => {
    const [id, ...nums] = line.split(',')
    return { id, values: nums.map(Number) }
  })

describe('component registry', () => {
  it('has exactly the 15 approved components, in the approved order', () => {
    expect(MANIFESTS.map((m) => m.id)).toEqual(rows.map((r) => r.id))
  })

  it('matches every goal score, stage score and cost in the approved matrix', () => {
    for (const { id, values } of rows) {
      const m = MANIFEST_BY_ID.get(id)
      expect(m, id).toBeDefined()
      const goalScores = GOALS.map((g) => m!.relevance[g])
      const stageScores = STAGES.map((s) => m!.stages[s])
      expect([...goalScores, ...stageScores, m!.densityCost], id).toEqual(values)
    }
  })

  it('defines every goal and stage explicitly (no silent missing keys)', () => {
    for (const m of MANIFESTS) {
      for (const g of GOALS) expect(typeof m.relevance[g], `${m.id}.${g}`).toBe('number')
      for (const s of STAGES) expect(typeof m.stages[s], `${m.id}.${s}`).toBe('number')
    }
  })

  it('keeps all scores within 0..1 and costs within 1..3', () => {
    for (const m of MANIFESTS) {
      const all = [...Object.values(m.relevance), ...Object.values(m.stages)]
      for (const v of all) {
        expect(v).toBeGreaterThanOrEqual(0)
        expect(v).toBeLessThanOrEqual(1)
      }
      expect([1, 2, 3]).toContain(m.densityCost)
    }
  })

  it('has unique, kebab-case ids and a lookup index for each', () => {
    const ids = MANIFESTS.map((m) => m.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of ids) {
      expect(id).toMatch(/^[a-z]+(-[a-z]+)*$/)
      expect(REGISTRY_INDEX.has(id)).toBe(true)
    }
  })

  it('fits every component inside the grid of each device', () => {
    for (const m of MANIFESTS) {
      for (const device of ['desktop', 'tablet', 'phone'] as const) {
        expect(m.sizes[device].cols, `${m.id} on ${device}`).toBeLessThanOrEqual(GRID_COLUMNS[device])
        expect(m.sizes[device].cols).toBeGreaterThan(0)
      }
      expect(m.sizes.phone.cols, `${m.id} is full width on phone`).toBe(GRID_COLUMNS.phone)
    }
  })

  it('gives every goal at least two strong components (relevance >= 0.8)', () => {
    for (const g of GOALS) {
      const strong = MANIFESTS.filter((m) => (m.relevance[g] ?? 0) >= 0.8)
      expect(strong.length, g).toBeGreaterThanOrEqual(2)
    }
  })
})
