// Composition: turns ranked scores into an actual layout.
//
//   intent + context + feedback ──score()──▶ ranked components ──compose──▶ LayoutSpec
//
// Steps, in order (Research & Architecture Review, Section 8):
//   1. normalize the stage (an impossible goal–stage pair → the goal's first stage)
//   2. score every component; components shown last time get a small stability
//      bonus, but only if goal and stage are unchanged (hysteresis)
//   3. hidden components are excluded (hide always wins over pin)
//   4. in Triage, incident-summary is placed first as the anchor
//   5. pinned components are placed next (they count against budget and item cap)
//   6. the rest are added by score while they fit the attention budget and the
//      item cap; anything scoring below the threshold is left out
//   7. minimum visibility: if fewer than 3 fit, the best remaining eligible
//      components are added anyway and flagged "minimumVisibility"
//   8. regions, sizes, density, controls variant and navigation pattern
//
// Every decision is recorded: placed items carry their score terms plus flags
// (anchor, pinned, stability, minimumVisibility); everything left out carries a
// reason. The Why panel reads both. Pure function: no React, no Date.now().

import type {
  ComponentManifest,
  Device,
  FeedbackState,
  Goal,
  LayoutSpec,
  PlacedItem,
  Region,
  Stage,
  StructuredIntent,
  UIContext,
  Urgency,
  Variant,
} from '../types'
import { GRID_COLUMNS } from '../registry/manifests'
import { normalizeStage } from './navigation'
import { attentionPressure, compareScores, round2, scoreAll, type ComponentScore } from './score'

// ---------- tunable constants (all documented in the review, Section 8) ----------

export const THRESHOLD = 0.35 // below this, a component is not shown
export const MIN_ITEMS = 3 // minimum visibility
export const STABILITY_BONUS = 0.05 // hysteresis margin
export const ANCHOR_ID = 'incident-summary'
export const RAIL_COLUMNS = 3 // desktop side rail width
const LARGE_TEXT_BUDGET_CUT = 2
const MIN_BUDGET_UNITS = 4

// Attention budget (cost units) and item cap, by device and urgency (P1..P4).
export const BUDGETS: Record<Device, Record<Urgency, { units: number; maxItems: number }>> = {
  desktop: { 1: { units: 10, maxItems: 6 }, 2: { units: 12, maxItems: 7 }, 3: { units: 13, maxItems: 8 }, 4: { units: 14, maxItems: 8 } },
  tablet: { 1: { units: 7, maxItems: 4 }, 2: { units: 8, maxItems: 5 }, 3: { units: 8, maxItems: 5 }, 4: { units: 9, maxItems: 6 } },
  phone: { 1: { units: 4, maxItems: 3 }, 2: { units: 5, maxItems: 3 }, 3: { units: 6, maxItems: 4 }, 4: { units: 6, maxItems: 4 } },
}

// ---------- types ----------

export type ExclusionReason = 'hidden' | 'belowThreshold' | 'overBudget' | 'overItemCap' | 'pinnedNoRoom'

export interface Excluded {
  id: string
  score: number
  reason: ExclusionReason
}

// What was on screen last time, used for hysteresis.
export interface PreviousLayout {
  goal: Goal
  stage: Stage
  shownIds: readonly string[]
}

export interface ComposeInput {
  manifests: readonly ComponentManifest[]
  intent: StructuredIntent
  context: UIContext
  feedback: FeedbackState
  previous?: PreviousLayout | null
}

export interface Composition {
  layout: LayoutSpec
  goal: Goal
  stage: Stage // after normalization
  stageChanged: boolean // true if an impossible goal–stage pair was corrected
  pressure: number // attention pressure k
  budget: { units: number; used: number; maxItems: number }
  overBudget: boolean // true only when minimum visibility or pins forced it
  lowConfidence: boolean // fewer than 3 components were eligible
  excluded: Excluded[] // every component not shown, with its reason
}

// ---------- small rules, exported so they can be tested and explained ----------

export function budgetFor(context: UIContext): { units: number; maxItems: number } {
  const base = BUDGETS[context.device][context.urgency]
  const units = context.a11y.largeText ? Math.max(MIN_BUDGET_UNITS, base.units - LARGE_TEXT_BUDGET_CUT) : base.units
  return { units, maxItems: base.maxItems }
}

export function navFor(context: UIContext): LayoutSpec['nav'] {
  if (context.a11y.keyboardOnly) return 'tabs'
  if (context.device === 'phone') return 'flow'
  return 'stepper'
}

export function densityFor(context: UIContext, pressure: number, itemCount: number): LayoutSpec['density'] {
  if (pressure >= 0.67) return 'focus'
  if (context.device === 'desktop' && context.urgency >= 3 && itemCount >= 6) return 'compact'
  return 'comfortable'
}

export function variantFor(context: UIContext): Variant {
  if (context.pointer === 'coarse' || context.device === 'phone') return 'touch'
  if (context.a11y.largeText) return 'comfortable'
  return 'compact'
}

// Hysteresis: components shown last time get +0.05, but ONLY while goal and
// stage are unchanged. A goal or stage change composes from scratch, so the
// previous task's panels cannot linger.
export function applyStability(
  ranked: readonly ComponentScore[],
  previous: PreviousLayout | null | undefined,
  goal: Goal,
  stage: Stage,
): ComponentScore[] {
  if (!previous || previous.goal !== goal || previous.stage !== stage) return [...ranked]
  const shown = new Set(previous.shownIds)
  return ranked
    .map((s) => {
      if (!shown.has(s.id)) return s
      const score = s.score + STABILITY_BONUS
      return { ...s, score, rounded: round2(score), terms: [...s.terms, { term: 'stability', value: STABILITY_BONUS }] }
    })
    .sort(compareScores)
}

// Feedback is stored per goal ("goal:componentId"). Returns this goal's ids.
function idsForGoal(keys: readonly string[], goal: Goal): string[] {
  const prefix = `${goal}:`
  const out: string[] = []
  for (const key of keys) {
    if (key.startsWith(prefix)) {
      const id = key.slice(prefix.length)
      if (!out.includes(id)) out.push(id)
    }
  }
  return out
}

// ---------- the composer ----------

interface Placement {
  cs: ComponentScore
  manifest: ComponentManifest
  flags: string[]
}

export function composeLayout(input: ComposeInput): Composition {
  const { manifests, intent, feedback, previous } = input
  const goal = intent.goal

  // 1. Normalize the stage.
  const { stage, changed: stageChanged } = normalizeStage(goal, input.context.stage)
  const context: UIContext = { ...input.context, stage }

  // 2. Score, then apply hysteresis.
  const ranked = applyStability(scoreAll(manifests, { intent, context, feedback }), previous, goal, stage)
  const manifestById = new Map(manifests.map((m) => [m.id, m]))
  const scoreById = new Map(ranked.map((s) => [s.id, s]))

  const hidden = new Set(idsForGoal(feedback.hidden, goal))
  const pinned = idsForGoal(feedback.pinned, goal).filter((id) => !hidden.has(id) && manifestById.has(id)) // hide wins

  const budget = budgetFor(context)
  const placements: Placement[] = []
  const placedIds = new Set<string>()
  const excluded: Excluded[] = []
  let used = 0

  const place = (id: string, flag?: string) => {
    const cs = scoreById.get(id)!
    const manifest = manifestById.get(id)!
    placements.push({ cs, manifest, flags: flag ? [flag] : [] })
    placedIds.add(id)
    used += manifest.densityCost
  }

  // 3. Hidden components are excluded first.
  for (const s of ranked) if (hidden.has(s.id)) excluded.push({ id: s.id, score: s.score, reason: 'hidden' })

  // 4. Triage anchor.
  if (stage === 'triage' && manifestById.has(ANCHOR_ID) && !hidden.has(ANCHOR_ID)) place(ANCHOR_ID, 'anchor')

  // 5. Pins, earliest pin first.
  for (const id of pinned) {
    if (placedIds.has(id)) {
      placements.find((p) => p.cs.id === id)!.flags.push('pinned')
    } else if (placements.length < budget.maxItems) {
      place(id, 'pinned')
    } else {
      excluded.push({ id, score: scoreById.get(id)!.score, reason: 'pinnedNoRoom' })
    }
  }
  const handled = new Set([...placedIds, ...hidden, ...excluded.map((e) => e.id)])

  // 6. Greedy fill by score.
  const overBudgetQueue: ComponentScore[] = []
  const belowThresholdQueue: ComponentScore[] = []
  for (const s of ranked) {
    if (handled.has(s.id)) continue
    const cost = manifestById.get(s.id)!.densityCost
    if (s.rounded < THRESHOLD) belowThresholdQueue.push(s)
    else if (placements.length >= budget.maxItems) excluded.push({ id: s.id, score: s.score, reason: 'overItemCap' })
    else if (used + cost <= budget.units) place(s.id)
    else overBudgetQueue.push(s)
  }

  // 7. Minimum visibility: overrides the budget, never the item cap (cap >= 3).
  let lowConfidence = false
  while (placements.length < MIN_ITEMS && overBudgetQueue.length > 0) place(overBudgetQueue.shift()!.id, 'minimumVisibility')
  if (placements.length < MIN_ITEMS) {
    lowConfidence = true
    while (placements.length < MIN_ITEMS && belowThresholdQueue.length > 0)
      place(belowThresholdQueue.shift()!.id, 'minimumVisibility')
  }
  for (const s of overBudgetQueue) excluded.push({ id: s.id, score: s.score, reason: 'overBudget' })
  for (const s of belowThresholdQueue) excluded.push({ id: s.id, score: s.score, reason: 'belowThreshold' })

  // Display order: anchor, then pins (in pin order), then everything else by score.
  const rank = (p: Placement) => (p.flags.includes('anchor') ? 0 : p.flags.includes('pinned') ? 1 : 2)
  const ordered = placements
    .map((p, i) => ({ p, i }))
    .sort((a, b) => rank(a.p) - rank(b.p) || (rank(a.p) === 1 ? a.i - b.i : compareScores(a.p.cs, b.p.cs)))
    .map(({ p }) => p)

  // 8. Regions, sizes, density, controls, navigation.
  const pressure = attentionPressure(context)
  const variant = variantFor(context)
  const items = assignRegions(ordered, context.device, variant)

  const layout: LayoutSpec = {
    nav: navFor(context),
    density: densityFor(context, pressure, items.length),
    items,
    hidden: excluded.map((e) => ({ id: e.id, score: e.score })),
  }

  return {
    layout,
    goal,
    stage,
    stageChanged,
    pressure,
    budget: { units: budget.units, used, maxItems: budget.maxItems },
    overBudget: used > budget.units,
    lowConfidence,
    excluded,
  }
}

// Information hierarchy:
//   - the anchor (if any) is a full-width primary banner, one row tall
//   - the first non-anchor component is the primary "hero", full main width
//   - on desktop, other cost-1 components go to a side rail
//   - everything else is secondary, at its manifest size (capped to the main width)
//   - on phone everything is one full-width column
function assignRegions(ordered: readonly Placement[], device: Device, variant: Variant): PlacedItem[] {
  const grid = GRID_COLUMNS[device]
  const heroIndex = ordered.findIndex((p) => !p.flags.includes('anchor'))
  const isRail = (p: Placement, i: number) =>
    device === 'desktop' && i !== heroIndex && !p.flags.includes('anchor') && p.manifest.densityCost === 1
  const hasRail = ordered.some(isRail)
  const mainWidth = hasRail ? grid - RAIL_COLUMNS : grid

  return ordered.map((p, i) => {
    const size = p.manifest.sizes[device]
    let region: Region
    let cols: number
    let rows = size.rows
    if (p.flags.includes('anchor')) {
      region = 'primary'
      cols = mainWidth
      rows = 1
    } else if (i === heroIndex) {
      region = 'primary'
      cols = mainWidth
    } else if (isRail(p, i)) {
      region = 'rail'
      cols = RAIL_COLUMNS
    } else {
      region = 'secondary'
      cols = Math.min(size.cols, mainWidth)
    }
    return {
      id: p.cs.id,
      region,
      cols,
      rows,
      variant: p.manifest.variants.includes(variant) ? variant : p.manifest.variants[0],
      score: p.cs.score,
      reasons: [...p.cs.terms, ...p.flags.map((flag) => ({ term: flag, value: 0 }))],
    }
  })
}
