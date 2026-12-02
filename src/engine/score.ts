// Scoring: how relevant is each component RIGHT NOW?
//
// score(c) = 0.45·g + 0.30·s + 0.10·e + 0.15·f − 0.35·ĉ·k
//
//   g  goal relevance       (manifest, for the detected goal)        0..1
//   s  stage relevance      (manifest, for the current stage)        0..1
//   e  entity focus         1 if the intent names something the
//                           component can focus on, else 0.5         0.5 | 1
//   f  learned preference   feedback weight for goal:component       −1..1
//   ĉ  normalized cost      densityCost / 3                          0.33..1
//   k  attention pressure   from urgency, device and large text      0..1
//
// It is a weighted UTILITY score, not a percentage. With neutral feedback the
// positive terms reach at most 0.85. Every term is returned separately so the
// Why panel can show exactly why a component ranks where it does.
//
// Pure functions only: no React, no data fetching, no Date.now().

import type { ComponentManifest, FeedbackState, Goal, ScoreTerm, StructuredIntent, UIContext, Urgency } from '../types'
import { REGISTRY_INDEX } from '../registry/manifests'

export const WEIGHTS = {
  goal: 0.45,
  stage: 0.3,
  entity: 0.1,
  learned: 0.15,
  attentionCost: 0.35,
} as const

// How much each urgency level pushes towards fewer, lighter panels.
const URGENCY_PRESSURE: Record<Urgency, number> = { 1: 1, 2: 2 / 3, 3: 1 / 3, 4: 0 }

// How much each device class pushes towards fewer, lighter panels.
const SCREEN_PRESSURE = { desktop: 0, tablet: 0.5, phone: 1 } as const

const LARGE_TEXT_EXTRA = 0.25

export interface ScoreInput {
  intent: StructuredIntent
  context: UIContext
  feedback: FeedbackState
}

export interface ComponentScore {
  id: string
  score: number // exact sum of the terms
  rounded: number // score rounded to 0.01, used for sorting
  goalRelevance: number // g, used as the first tie-breaker
  terms: ScoreTerm[] // goal, stage, entity, learned, attentionCost (signed contributions)
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))

// Rounds to 2 decimals. The EPSILON nudge stops 0.615 becoming 0.61 because of
// floating-point representation (0.615 is stored as 0.61499999…).
export const round2 = (x: number) => Math.round((x + Number.EPSILON) * 100) / 100

// k: 0 = calm desktop, 1 = P1 on a phone. Average of urgency and screen pressure.
export function attentionPressure(context: UIContext): number {
  const urgency = URGENCY_PRESSURE[context.urgency]
  const screen = clamp(
    SCREEN_PRESSURE[context.device] + (context.a11y.largeText ? LARGE_TEXT_EXTRA : 0),
    0,
    1,
  )
  return 0.5 * urgency + 0.5 * screen
}

// e: does the intent name something this component can focus on?
// Time range is NOT counted: every intent has one (default "today"), so it
// would not distinguish components. A named error code counts as transaction
// focus, because it narrows which failed transactions matter.
export function entityFocus(manifest: ComponentManifest, intent: StructuredIntent): number {
  const { service, txnType, errorCode } = intent.entities
  const focused =
    (manifest.needs.includes('service') && Boolean(service)) ||
    (manifest.needs.includes('txnType') && Boolean(txnType || errorCode))
  return focused ? 1 : 0.5
}

// Feedback key, shared with the feedback module. Preferences are per goal so
// they never leak from one task into another.
export const feedbackKey = (goal: Goal, componentId: string) => `${goal}:${componentId}`

// f: the learned preference for this component under this goal, clamped.
export function learnedPreference(feedback: FeedbackState, goal: Goal, componentId: string): number {
  return clamp(feedback.weights[feedbackKey(goal, componentId)] ?? 0, -1, 1)
}

export function scoreComponent(manifest: ComponentManifest, input: ScoreInput): ComponentScore {
  const { intent, context, feedback } = input
  const g = manifest.relevance[intent.goal] ?? 0
  const s = manifest.stages[context.stage] ?? 0
  const e = entityFocus(manifest, intent)
  const f = learnedPreference(feedback, intent.goal, manifest.id)
  const c = manifest.densityCost / 3
  const k = attentionPressure(context)

  const terms: ScoreTerm[] = [
    { term: 'goal', value: WEIGHTS.goal * g },
    { term: 'stage', value: WEIGHTS.stage * s },
    { term: 'entity', value: WEIGHTS.entity * e },
    { term: 'learned', value: WEIGHTS.learned * f },
    { term: 'attentionCost', value: -WEIGHTS.attentionCost * c * k },
  ]
  const score = terms.reduce((sum, t) => sum + t.value, 0)

  return { id: manifest.id, score, rounded: round2(score), goalRelevance: g, terms }
}

// Deterministic order: rounded score (high first), then goal relevance (high
// first), then registry order. Rounding BEFORE comparing keeps the order
// transitive; comparing raw scores "within a tolerance" would not.
export function compareScores(a: ComponentScore, b: ComponentScore): number {
  if (a.rounded !== b.rounded) return b.rounded - a.rounded
  if (a.goalRelevance !== b.goalRelevance) return b.goalRelevance - a.goalRelevance
  const ia = REGISTRY_INDEX.get(a.id) ?? Number.MAX_SAFE_INTEGER
  const ib = REGISTRY_INDEX.get(b.id) ?? Number.MAX_SAFE_INTEGER
  if (ia !== ib) return ia - ib
  // Only reachable for components outside the registry (e.g. in tests).
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

// Scores every component and returns them in ranked order.
export function scoreAll(manifests: readonly ComponentManifest[], input: ScoreInput): ComponentScore[] {
  return manifests.map((m) => scoreComponent(m, input)).sort(compareScores)
}

// Two components whose scores are within this distance are labelled
// "close ranking" in the Why panel: the order is deterministic but not a
// meaningful preference.
export const CLOSE_RANKING = 0.02
export const isCloseRanking = (a: ComponentScore, b: ComponentScore) =>
  Math.abs(a.score - b.score) < CLOSE_RANKING
