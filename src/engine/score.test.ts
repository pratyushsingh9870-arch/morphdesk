import { describe, it, expect } from 'vitest'
import type { ComponentManifest, FeedbackState, StructuredIntent, UIContext } from '../types'
import { GOALS, MANIFESTS, MANIFEST_BY_ID, STAGES } from '../registry/manifests'
import {
  attentionPressure,
  compareScores,
  entityFocus,
  feedbackKey,
  isCloseRanking,
  learnedPreference,
  round2,
  scoreAll,
  scoreComponent,
} from './score'

// ---------- fixtures ----------

const intent = (overrides: Partial<StructuredIntent> = {}): StructuredIntent => ({
  raw: "investigate today's failed transactions",
  goal: 'investigate_failures',
  confidence: 0.9,
  alternatives: [],
  entities: { txnType: 'failed' },
  timeRange: { from: '2026-12-01T00:00:00+05:30', to: '2026-12-01T13:20:00+05:30' },
  urgency: 1,
  stage: 'triage',
  needsClarification: false,
  ...overrides,
})

const context = (overrides: Partial<UIContext> = {}): UIContext => ({
  device: 'desktop',
  viewport: { w: 1440, h: 900 },
  pointer: 'fine',
  urgency: 1,
  stage: 'triage',
  a11y: { largeText: false, reducedMotion: false, keyboardOnly: false },
  ...overrides,
})

const noFeedback: FeedbackState = { weights: {}, pinned: [], hidden: [] }

const manifest = (id: string) => MANIFEST_BY_ID.get(id)!

const scoreOf = (id: string, ctx: UIContext, fb: FeedbackState = noFeedback, it = intent()) =>
  scoreComponent(manifest(id), { intent: it, context: ctx, feedback: fb })

// ---------- attention pressure ----------

describe('attentionPressure (k)', () => {
  it('is 0 on a calm desktop and 1 for P1 on a phone', () => {
    expect(attentionPressure(context({ urgency: 4 }))).toBe(0)
    expect(attentionPressure(context({ device: 'phone', urgency: 1 }))).toBe(1)
  })

  it('averages urgency and screen pressure', () => {
    expect(attentionPressure(context({ urgency: 1 }))).toBe(0.5) // desktop P1
    expect(attentionPressure(context({ device: 'tablet', urgency: 2 }))).toBeCloseTo(0.5833, 4)
  })

  it('adds 0.25 screen pressure for large text, capped at 1', () => {
    const lt = { largeText: true, reducedMotion: false, keyboardOnly: false }
    expect(attentionPressure(context({ urgency: 4, a11y: lt }))).toBe(0.125)
    expect(attentionPressure(context({ device: 'phone', urgency: 1, a11y: lt }))).toBe(1)
  })
})

// ---------- entity focus ----------

describe('entityFocus (e)', () => {
  it('is 1 when the intent names a transaction type the component can focus on', () => {
    expect(entityFocus(manifest('failed-txn-table'), intent())).toBe(1)
  })

  it('counts an error code as transaction focus', () => {
    expect(entityFocus(manifest('failure-breakdown'), intent({ entities: { errorCode: 'GATEWAY_TIMEOUT' } }))).toBe(1)
  })

  it('is 1 when the intent names a service and the component can filter by service', () => {
    expect(entityFocus(manifest('latency-chart'), intent({ entities: { service: 'search' } }))).toBe(1)
  })

  it('is 0.5 otherwise, and a time range alone never counts', () => {
    expect(entityFocus(manifest('latency-chart'), intent())).toBe(0.5)
    expect(entityFocus(manifest('incident-summary'), intent())).toBe(0.5)
    expect(entityFocus(manifest('incident-timeline'), intent())).toBe(0.5) // needs only timeRange
  })
})

// ---------- learned preference ----------

describe('learnedPreference (f)', () => {
  it('reads the per-goal weight and clamps it to [-1, 1]', () => {
    const fb: FeedbackState = {
      weights: { [feedbackKey('investigate_failures', 'latency-chart')]: 5 },
      pinned: [],
      hidden: [],
    }
    expect(learnedPreference(fb, 'investigate_failures', 'latency-chart')).toBe(1)
    fb.weights[feedbackKey('investigate_failures', 'latency-chart')] = -5
    expect(learnedPreference(fb, 'investigate_failures', 'latency-chart')).toBe(-1)
  })

  it('does not leak from one goal to another', () => {
    const fb: FeedbackState = {
      weights: { [feedbackKey('diagnose_latency', 'latency-chart')]: 1 },
      pinned: [],
      hidden: [],
    }
    expect(learnedPreference(fb, 'investigate_failures', 'latency-chart')).toBe(0)
  })
})

// ---------- the worked example from the review (Section 7) ----------

describe('worked example: investigate failures, triage, P1', () => {
  const desktop = context({ device: 'desktop', urgency: 1 })
  const phone = context({ device: 'phone', urgency: 1, pointer: 'coarse', viewport: { w: 390, h: 844 } })

  it('reproduces the desktop scores', () => {
    expect(scoreOf('incident-summary', desktop).score).toBeCloseTo(0.652, 3)
    expect(scoreOf('failed-txn-table', desktop).score).toBeCloseTo(0.615, 3)
    expect(scoreOf('failure-breakdown', desktop).score).toBeCloseTo(0.613, 3)
    expect(scoreOf('latency-chart', desktop).score).toBeCloseTo(0.203, 3)
  })

  it('reproduces the phone scores', () => {
    expect(scoreOf('incident-summary', phone).score).toBeCloseTo(0.593, 3)
    expect(scoreOf('failed-txn-table', phone).score).toBeCloseTo(0.44, 3)
    expect(scoreOf('failure-breakdown', phone).score).toBeCloseTo(0.497, 3)
    expect(scoreOf('latency-chart', phone).score).toBeCloseTo(0.087, 3)
  })

  it('ranks the dense table above the breakdown on desktop, and below it on a phone', () => {
    const ids = (ctx: UIContext) =>
      scoreAll(MANIFESTS, { intent: intent(), context: ctx, feedback: noFeedback }).map((s) => s.id)
    const onDesktop = ids(desktop)
    const onPhone = ids(phone)
    expect(onDesktop.indexOf('failed-txn-table')).toBeLessThan(onDesktop.indexOf('failure-breakdown'))
    expect(onPhone.indexOf('failure-breakdown')).toBeLessThan(onPhone.indexOf('failed-txn-table'))
  })

  it('labels the 0.002 desktop gap as a close ranking, but not the phone gap', () => {
    expect(isCloseRanking(scoreOf('failed-txn-table', desktop), scoreOf('failure-breakdown', desktop))).toBe(true)
    expect(isCloseRanking(scoreOf('failed-txn-table', phone), scoreOf('failure-breakdown', phone))).toBe(false)
  })

  it('returns each term separately, and the terms add up to the score', () => {
    const s = scoreOf('failed-txn-table', desktop)
    expect(s.terms.map((t) => t.term)).toEqual(['goal', 'stage', 'entity', 'learned', 'attentionCost'])
    expect(s.terms.find((t) => t.term === 'attentionCost')!.value).toBeCloseTo(-0.175, 3)
    expect(s.terms.reduce((sum, t) => sum + t.value, 0)).toBeCloseTo(s.score, 10)
  })
})

// ---------- feedback limits ----------

describe('feedback cannot overpower the task', () => {
  it('adds at most 0.15, so an irrelevant component stays far below the leaders', () => {
    const fb: FeedbackState = {
      weights: { [feedbackKey('investigate_failures', 'latency-chart')]: 1 },
      pinned: [],
      hidden: [],
    }
    const desktop = context()
    const boosted = scoreOf('latency-chart', desktop, fb)
    expect(boosted.score).toBeCloseTo(0.353, 3)
    expect(boosted.score).toBeLessThan(scoreOf('failure-breakdown', desktop).score)
  })
})

// ---------- ordering rules ----------

describe('deterministic ordering', () => {
  it('rounds before comparing (0.615 rounds to 0.62, not 0.61)', () => {
    expect(round2(0.615)).toBe(0.62)
    expect(round2(0.613)).toBe(0.61)
  })

  it('breaks ties by goal relevance, then by registry order', () => {
    const base = { score: 0.5, rounded: 0.5, terms: [] }
    const highGoal = { ...base, id: 'recovery-status', goalRelevance: 0.9 }
    const lowGoal = { ...base, id: 'incident-summary', goalRelevance: 0.4 }
    expect([lowGoal, highGoal].sort(compareScores).map((s) => s.id)).toEqual(['recovery-status', 'incident-summary'])

    const first = { ...base, id: 'incident-summary', goalRelevance: 0.5 } // registry index 0
    const later = { ...base, id: 'recovery-status', goalRelevance: 0.5 } // registry index 14
    expect([later, first].sort(compareScores).map((s) => s.id)).toEqual(['incident-summary', 'recovery-status'])
  })

  it('handles components outside the registry without producing NaN', () => {
    const base = { score: 0.5, rounded: 0.5, goalRelevance: 0.5, terms: [] }
    const a = { ...base, id: 'zzz-test' }
    const b = { ...base, id: 'aaa-test' }
    expect(compareScores(a, b)).toBeGreaterThan(0)
    expect(compareScores(b, a)).toBeLessThan(0)
  })

  it('gives the same ranking every time for the same input', () => {
    const input = { intent: intent(), context: context(), feedback: noFeedback }
    expect(scoreAll(MANIFESTS, input)).toEqual(scoreAll(MANIFESTS, input))
  })
})

// ---------- sanity across every goal, stage and device ----------

describe('every context produces sane scores', () => {
  it('stays finite and within the theoretical range [-0.5, 1.0]', () => {
    for (const goal of GOALS)
      for (const stage of STAGES)
        for (const device of ['desktop', 'tablet', 'phone'] as const)
          for (const urgency of [1, 2, 3, 4] as const) {
            const ranked = scoreAll(MANIFESTS, {
              intent: intent({ goal, stage, urgency }),
              context: context({ device, urgency, stage }),
              feedback: noFeedback,
            })
            expect(ranked).toHaveLength(MANIFESTS.length)
            for (const s of ranked) {
              expect(Number.isFinite(s.score)).toBe(true)
              expect(s.score).toBeGreaterThanOrEqual(-0.5)
              expect(s.score).toBeLessThanOrEqual(1)
            }
          }
  })

  it('puts a different top component first for each goal in its first stage (desktop, P3)', () => {
    const top = (goal: StructuredIntent['goal'], stage: UIContext['stage']) =>
      scoreAll(MANIFESTS, {
        intent: intent({ goal, stage, urgency: 3, entities: {} }),
        context: context({ stage, urgency: 3 }),
        feedback: noFeedback,
      })
        .slice(0, 3)
        .map((s) => s.id)
    const tops = [
      top('investigate_failures', 'triage'),
      top('diagnose_latency', 'diagnose'),
      top('assess_deploy', 'diagnose'),
      top('triage_alerts', 'triage'),
      top('verify_recovery', 'verify'),
    ].map((ids) => ids.join(','))
    expect(new Set(tops).size).toBe(5)
  })
})

// A manifest with no score for the current goal or stage is treated as 0, not NaN.
describe('missing keys', () => {
  it('treats a missing goal or stage score as 0', () => {
    const sparse: ComponentManifest = { ...manifest('incident-summary'), relevance: {}, stages: {} }
    const s = scoreComponent(sparse, { intent: intent(), context: context(), feedback: noFeedback })
    expect(Number.isFinite(s.score)).toBe(true)
    expect(s.goalRelevance).toBe(0)
  })
})
