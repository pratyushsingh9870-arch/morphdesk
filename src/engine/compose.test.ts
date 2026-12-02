import { describe, it, expect } from 'vitest'
import type { Device, FeedbackState, Goal, Stage, StructuredIntent, UIContext, Urgency } from '../types'
import { GOALS, GRID_COLUMNS, MANIFESTS, STAGES } from '../registry/manifests'
import { STAGE_PATHS, isValidStage, nextStage, normalizeStage, previousStage, stageLabel } from './navigation'
import { feedbackKey, type ComponentScore } from './score'
import {
  ANCHOR_ID,
  BUDGETS,
  MIN_ITEMS,
  RAIL_COLUMNS,
  STABILITY_BONUS,
  THRESHOLD,
  applyStability,
  budgetFor,
  composeLayout,
  type Composition,
  type PreviousLayout,
} from './compose'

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

const phoneContext = (overrides: Partial<UIContext> = {}) =>
  context({ device: 'phone', pointer: 'coarse', viewport: { w: 390, h: 844 }, ...overrides })

const noFeedback: FeedbackState = { weights: {}, pinned: [], hidden: [] }

const compose = (it = intent(), ctx = context(), fb = noFeedback, previous: PreviousLayout | null = null) =>
  composeLayout({ manifests: MANIFESTS, intent: it, context: ctx, feedback: fb, previous })

const ids = (c: Composition) => c.layout.items.map((i) => i.id)
const flagsOf = (c: Composition, id: string) =>
  c.layout.items.find((i) => i.id === id)?.reasons.filter((r) => r.value === 0 && !['learned'].includes(r.term)).map((r) => r.term) ?? []
const costOf = (id: string) => MANIFESTS.find((m) => m.id === id)!.densityCost

// ---------- navigation ----------

describe('navigation', () => {
  it('has exactly 15 valid goal–stage pairs', () => {
    const count = GOALS.reduce((n, g) => n + STAGES.filter((s) => isValidStage(g, s)).length, 0)
    expect(count).toBe(15)
  })

  it('normalizes the 5 impossible pairs to the goal\'s first stage', () => {
    const invalid: [Goal, Stage, Stage][] = [
      ['triage_alerts', 'mitigate', 'triage'],
      ['triage_alerts', 'verify', 'triage'],
      ['verify_recovery', 'triage', 'verify'],
      ['verify_recovery', 'diagnose', 'verify'],
      ['verify_recovery', 'mitigate', 'verify'],
    ]
    for (const [goal, stage, expected] of invalid) expect(normalizeStage(goal, stage)).toEqual({ stage: expected, changed: true })
    expect(normalizeStage('investigate_failures', 'diagnose')).toEqual({ stage: 'diagnose', changed: false })
  })

  it('uses the official example wording for investigate failures', () => {
    expect(STAGE_PATHS.investigate_failures.map((s) => stageLabel('investigate_failures', s))).toEqual([
      'Failed transactions',
      'Root cause & related events',
      'Resolution',
      'Verify recovery',
    ])
  })

  it('moves forwards and backwards along the path, stopping at the ends', () => {
    expect(nextStage('investigate_failures', 'triage')).toBe('diagnose')
    expect(nextStage('triage_alerts', 'diagnose')).toBeNull()
    expect(previousStage('investigate_failures', 'triage')).toBeNull()
    expect(nextStage('verify_recovery', 'verify')).toBeNull()
  })
})

// ---------- the worked example ----------

describe('worked example: investigate failures, triage, P1', () => {
  it('on a phone, keeps 3 panels and flags the one that exceeds the budget', () => {
    const c = compose(intent(), phoneContext())
    expect(ids(c)).toEqual(['incident-summary', 'failure-breakdown', 'failed-txn-table'])
    expect(flagsOf(c, 'failed-txn-table')).toContain('minimumVisibility')
    expect(c.budget).toEqual({ units: 4, used: 6, maxItems: 3 })
    expect(c.overBudget).toBe(true)
    expect(c.lowConfidence).toBe(false)
  })

  it('on desktop, leads with the anchor banner and the failed-transactions hero, within budget', () => {
    const c = compose()
    expect(ids(c)[0]).toBe(ANCHOR_ID)
    expect(ids(c)[1]).toBe('failed-txn-table')
    expect(c.layout.items[0]).toMatchObject({ region: 'primary', cols: 12, rows: 1 })
    expect(c.layout.items[1]).toMatchObject({ region: 'primary', cols: 12 })
    expect(c.overBudget).toBe(false)
    expect(c.budget.used).toBeLessThanOrEqual(10)
  })

  it('uses a different navigation pattern and controls on phone vs desktop', () => {
    const desk = compose()
    const phone = compose(intent(), phoneContext())
    expect(desk.layout.nav).toBe('stepper')
    expect(phone.layout.nav).toBe('flow')
    expect(desk.layout.items[0].variant).toBe('compact')
    expect(phone.layout.items[0].variant).toBe('touch')
    expect(phone.layout.density).toBe('focus')
  })
})

// ---------- same viewport, different objective ----------

describe('the layout changes with the objective, not the screen', () => {
  it('gives the three demo scenarios different hero components at the same desktop viewport', () => {
    const failures = compose(intent(), context({ urgency: 1 }))
    const recovery = compose(
      intent({ goal: 'verify_recovery', stage: 'verify', entities: { service: 'payments' }, urgency: 3 }),
      context({ stage: 'verify', urgency: 3 }),
    )
    const latency = compose(
      intent({ goal: 'diagnose_latency', stage: 'diagnose', entities: { service: 'search' }, urgency: 3 }),
      context({ stage: 'diagnose', urgency: 3 }),
    )
    const hero = (c: Composition) => c.layout.items.find((i) => i.region === 'primary' && i.id !== ANCHOR_ID)!.id
    expect(hero(failures)).toBe('failed-txn-table')
    expect(hero(recovery)).toBe('recovery-status')
    expect(hero(latency)).toBe('latency-chart')
    expect(new Set([ids(failures).join(), ids(recovery).join(), ids(latency).join()]).size).toBe(3)
  })

  it('changes the panels when the stage advances (failed transactions → root cause)', () => {
    const triage = compose()
    const diagnose = compose(intent(), context({ stage: 'diagnose' }))
    const hero = (c: Composition) =>
      c.layout.items.find((i) => i.region === 'primary' && !i.reasons.some((r) => r.term === 'anchor'))!.id
    expect(hero(triage)).toBe('failed-txn-table')
    expect(hero(diagnose)).toBe('failure-breakdown')
    expect(ids(triage)[0]).toBe(ANCHOR_ID)
    expect(ids(diagnose)).toContain('correlation-hints') // root cause
    // related events: at P1 the budget may leave out the dense logs, but some event panel must be there
    expect(ids(diagnose).some((id) => ['related-logs', 'deploy-timeline', 'incident-timeline'].includes(id))).toBe(true)
  })
})

// ---------- pin and hide ----------

describe('pin and hide', () => {
  const fb = (pinned: string[], hidden: string[], goal: Goal = 'investigate_failures'): FeedbackState => ({
    weights: {},
    pinned: pinned.map((id) => feedbackKey(goal, id)),
    hidden: hidden.map((id) => feedbackKey(goal, id)),
  })

  it('hide wins when a component is both pinned and hidden', () => {
    const c = compose(intent(), context(), fb(['failed-txn-table'], ['failed-txn-table']))
    expect(ids(c)).not.toContain('failed-txn-table')
    expect(c.excluded).toContainEqual(expect.objectContaining({ id: 'failed-txn-table', reason: 'hidden' }))
  })

  it('shows a pinned component even below the threshold, flagged as pinned', () => {
    const c = compose(intent(), context(), fb(['latency-chart'], []))
    expect(ids(c)).toContain('latency-chart')
    expect(flagsOf(c, 'latency-chart')).toContain('pinned')
  })

  it('keeps preferences per goal', () => {
    const pinnedForLatency = fb(['volume-chart'], ['failed-txn-table'], 'diagnose_latency')
    const c = compose(intent(), context(), pinnedForLatency) // goal: investigate_failures
    expect(ids(c)).toContain('failed-txn-table')
    expect(flagsOf(c, 'volume-chart')).not.toContain('pinned')
  })

  it('can hide the anchor', () => {
    const c = compose(intent(), context(), fb([], [ANCHOR_ID]))
    expect(ids(c)).not.toContain(ANCHOR_ID)
  })

  it('lists pins that do not fit the item cap as "pinnedNoRoom"', () => {
    const pins = ['volume-chart', 'deploy-timeline', 'runbook-checklist', 'recovery-status']
    const c = compose(intent(), phoneContext(), fb(pins, [])) // cap 3, anchor takes one slot
    expect(c.layout.items).toHaveLength(3)
    expect(ids(c)).toEqual([ANCHOR_ID, 'volume-chart', 'deploy-timeline'])
    expect(c.excluded.filter((e) => e.reason === 'pinnedNoRoom').map((e) => e.id)).toEqual(['runbook-checklist', 'recovery-status'])
  })
})

// ---------- hysteresis ----------

describe('hysteresis (stability)', () => {
  const s = (id: string, score: number): ComponentScore => ({
    id,
    score,
    rounded: Math.round(score * 100) / 100,
    goalRelevance: 0.5,
    terms: [],
  })
  const ranked = [s('alert-feed', 0.5), s('volume-chart', 0.47)]
  const prev = (goal: Goal, stage: Stage): PreviousLayout => ({ goal, stage, shownIds: ['volume-chart'] })

  it('keeps a previously shown component ahead of a newcomer that leads by less than 0.05', () => {
    const out = applyStability(ranked, prev('investigate_failures', 'triage'), 'investigate_failures', 'triage')
    expect(out.map((x) => x.id)).toEqual(['volume-chart', 'alert-feed'])
    expect(out[0].terms).toContainEqual({ term: 'stability', value: STABILITY_BONUS })
  })

  it('does not apply when the goal or the stage changed', () => {
    expect(applyStability(ranked, prev('diagnose_latency', 'triage'), 'investigate_failures', 'triage').map((x) => x.id)).toEqual(['alert-feed', 'volume-chart'])
    expect(applyStability(ranked, prev('investigate_failures', 'diagnose'), 'investigate_failures', 'triage').map((x) => x.id)).toEqual(['alert-feed', 'volume-chart'])
  })

  it('is a no-op without a previous layout', () => {
    expect(applyStability(ranked, null, 'investigate_failures', 'triage')).toEqual(ranked)
  })
})

// ---------- budgets ----------

describe('budgets', () => {
  it('cuts 2 units for large text, never below 4', () => {
    const lt = { largeText: true, reducedMotion: false, keyboardOnly: false }
    expect(budgetFor(context({ urgency: 4, a11y: lt }))).toEqual({ units: 12, maxItems: 8 })
    expect(budgetFor(phoneContext({ urgency: 1, a11y: lt }))).toEqual({ units: 4, maxItems: 3 })
  })

  it('never has an item cap below the minimum visibility', () => {
    for (const d of Object.values(BUDGETS)) for (const b of Object.values(d)) expect(b.maxItems).toBeGreaterThanOrEqual(MIN_ITEMS)
  })
})

// ---------- invariants over every valid context ----------

describe('invariants across all 720 valid contexts', () => {
  const devices: Device[] = ['desktop', 'tablet', 'phone']
  const urgencies: Urgency[] = [1, 2, 3, 4]
  const contexts: { goal: Goal; stage: Stage; ctx: UIContext }[] = []
  for (const goal of GOALS)
    for (const stage of STAGE_PATHS[goal])
      for (const device of devices)
        for (const urgency of urgencies)
          for (const largeText of [false, true])
            for (const keyboardOnly of [false, true])
              contexts.push({
                goal,
                stage,
                ctx: context({
                  device,
                  urgency,
                  stage,
                  pointer: device === 'desktop' ? 'fine' : 'coarse',
                  a11y: { largeText, reducedMotion: false, keyboardOnly },
                }),
              })

  it('covers exactly 720 contexts', () => {
    expect(contexts).toHaveLength(720)
  })

  it('always produces a valid, fully accounted-for layout', () => {
    for (const { goal, stage, ctx } of contexts) {
      const label = `${goal}/${stage}/${ctx.device}/P${ctx.urgency}/lt=${ctx.a11y.largeText}/kb=${ctx.a11y.keyboardOnly}`
      const c = compose(intent({ goal, stage, urgency: ctx.urgency, entities: {} }), ctx)
      const shown = ids(c)

      // at least 3 panels, never more than the cap, no duplicates
      expect(shown.length, label).toBeGreaterThanOrEqual(MIN_ITEMS)
      expect(shown.length, label).toBeLessThanOrEqual(c.budget.maxItems)
      expect(new Set(shown).size, label).toBe(shown.length)

      // every component is either shown or excluded with a reason, exactly once
      const all = [...shown, ...c.excluded.map((e) => e.id)].sort()
      expect(all, label).toEqual(MANIFESTS.map((m) => m.id).sort())

      // the budget is only exceeded by flagged minimum-visibility panels
      const used = shown.reduce((n, id) => n + costOf(id), 0)
      expect(c.budget.used, label).toBe(used)
      if (used > c.budget.units) expect(c.layout.items.some((i) => i.reasons.some((r) => r.term === 'minimumVisibility')), label).toBe(true)

      // non-forced panels meet the threshold
      for (const item of c.layout.items)
        if (!item.reasons.some((r) => ['minimumVisibility', 'pinned', 'anchor'].includes(r.term)))
          expect(Math.round((item.score + Number.EPSILON) * 100) / 100, label).toBeGreaterThanOrEqual(THRESHOLD)

      // geometry
      for (const item of c.layout.items) {
        expect(item.cols, label).toBeGreaterThan(0)
        expect(item.cols, label).toBeLessThanOrEqual(GRID_COLUMNS[ctx.device])
        if (ctx.device === 'phone') expect(item.cols, label).toBe(4)
        if (ctx.device !== 'desktop') expect(item.region, label).not.toBe('rail')
        if (item.region === 'rail') expect(item.cols, label).toBe(RAIL_COLUMNS)
      }
      const isAnchor = (i: (typeof c.layout.items)[number]) => i.reasons.some((r) => r.term === 'anchor')
      expect(c.layout.items.filter((i) => i.region === 'primary' && !isAnchor(i)).length, label).toBe(1)

      // triage always starts with the anchor
      if (stage === 'triage') expect(shown[0], label).toBe(ANCHOR_ID)

      // navigation and density follow their rules
      const expectedNav = ctx.a11y.keyboardOnly ? 'tabs' : ctx.device === 'phone' ? 'flow' : 'stepper'
      expect(c.layout.nav, label).toBe(expectedNav)
      if (c.pressure >= 0.67) expect(c.layout.density, label).toBe('focus')
      expect(c.stageChanged, label).toBe(false)
    }
  })

  it('is deterministic: the same input gives the same layout', () => {
    for (const { goal, stage, ctx } of contexts.slice(0, 50)) {
      const it = intent({ goal, stage, urgency: ctx.urgency })
      expect(compose(it, ctx)).toEqual(compose(it, ctx))
    }
  })
})

describe('impossible goal–stage pairs are corrected, not crashed', () => {
  it('composes verify_recovery requested in triage as verify, and reports the correction', () => {
    const c = compose(intent({ goal: 'verify_recovery' }), context({ stage: 'triage' }))
    expect(c.stage).toBe('verify')
    expect(c.stageChanged).toBe(true)
    // the anchor role exists only in triage (incident-summary may still appear on merit)
    expect(c.layout.items.some((i) => i.reasons.some((r) => r.term === 'anchor'))).toBe(false)
    expect(c.layout.items.length).toBeGreaterThanOrEqual(MIN_ITEMS)
  })
})
