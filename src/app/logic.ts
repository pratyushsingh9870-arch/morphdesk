// Pure application state transitions and composition wiring.
// No zustand, no React, no localStorage, no Date.now().

import type {
  Alert,
  Device,
  FeedbackState,
  Goal,
  Stage,
  StructuredIntent,
  UIContext,
  Urgency,
} from '../types'
import { composeLayout, type Composition, type PreviousLayout } from '../engine/compose'
import { nextStage, normalizeStage, previousStage, STAGE_PATHS } from '../engine/navigation'
import { feedbackKey } from '../engine/score'
import { staticLayout } from '../engine/staticLayout'
import { rulesDetector } from '../intent/rulesDetector'
import { MANIFESTS } from '../registry/manifests'
import { DEFAULT_REPLAY_NOW, toIstIso } from './clock'
import { activeUrgency } from './urgency'

export type ViewMode = 'adaptive' | 'static'

export interface SimulatedContext {
  device?: Device
  urgency?: Urgency
  largeText?: boolean
  pointer?: 'fine' | 'coarse'
  keyboardOnly?: boolean
}

export interface Overrides {
  device: Device | null
  urgency: Urgency | null
  largeText: boolean
  keyboardOnly: boolean
  reducedMotion: boolean | null
}

export interface UIEnv {
  device: Device
  viewport: { w: number; h: number }
  pointer: 'fine' | 'coarse'
  prefersReducedMotion: boolean
}

export interface AppState {
  replayNow: number
  alerts: Alert[]
  intent: StructuredIntent | null
  pendingClarification: StructuredIntent | null
  urgentFromText: boolean
  stage: Stage
  overrides: Overrides
  simulated: SimulatedContext
  view: ViewMode
  feedback: FeedbackState
  lastShown: PreviousLayout | null
  currentShown: PreviousLayout | null
  lastAction: string | null
  actionSeq: number
}

export const DEFAULT_INTENT: StructuredIntent = {
  raw: '',
  goal: 'triage_alerts',
  confidence: 1,
  alternatives: [],
  entities: {},
  timeRange: {
    from: '2026-12-01T00:00:00+05:30',
    to: toIstIso(DEFAULT_REPLAY_NOW),
  },
  urgency: 4,
  stage: 'triage',
  needsClarification: false,
}

export function initialState(): AppState {
  return {
    replayNow: DEFAULT_REPLAY_NOW,
    alerts: [],
    intent: null,
    pendingClarification: null,
    urgentFromText: false,
    stage: 'triage',
    overrides: {
      device: null,
      urgency: null,
      largeText: false,
      keyboardOnly: false,
      reducedMotion: null,
    },
    simulated: {},
    view: 'adaptive',
    feedback: { weights: {}, pinned: [], hidden: [] },
    lastShown: null,
    currentShown: null,
    lastAction: null,
    actionSeq: 0,
  }
}

export function currentGoal(s: AppState): Goal {
  return (s.intent ?? DEFAULT_INTENT).goal
}

// Snapshot the currently visible layout into lastShown and record a user action
// so hysteresis applies only to panels that were on screen BEFORE the action.
function beginUserAction(s: AppState, action: string): Partial<AppState> {
  return {
    lastShown: s.currentShown,
    lastAction: action,
    actionSeq: s.actionSeq + 1,
  }
}

export function submitText(s: AppState, text: string): AppState {
  const defaultUrgency = activeUrgency(s.alerts, s.replayNow)
  const detected = rulesDetector.detect(text, { replayNow: s.replayNow, defaultUrgency })

  if (detected.needsClarification) {
    return { ...s, pendingClarification: detected }
  }

  return {
    ...s,
    ...beginUserAction(s, 'submit'),
    intent: detected,
    stage: detected.stage,
    pendingClarification: null,
    urgentFromText: detected.urgency === 1 && defaultUrgency !== 1,
  }
}

export function chooseGoal(s: AppState, goal: Goal): AppState {
  if (!s.pendingClarification) return s

  const firstStage = STAGE_PATHS[goal][0]
  const defaultUrgency = activeUrgency(s.alerts, s.replayNow)
  const resolved: StructuredIntent = {
    ...s.pendingClarification,
    goal,
    confidence: 1,
    needsClarification: false,
    alternatives: [],
    stage: firstStage,
  }

  return {
    ...s,
    ...beginUserAction(s, 'chooseGoal'),
    intent: resolved,
    stage: firstStage,
    pendingClarification: null,
    urgentFromText: resolved.urgency === 1 && defaultUrgency !== 1,
  }
}

export function dismissClarification(s: AppState): AppState {
  if (!s.pendingClarification) return s
  return { ...s, pendingClarification: null }
}

export function setStage(s: AppState, stage: Stage): AppState {
  const normalized = normalizeStage(currentGoal(s), stage).stage
  if (normalized === s.stage) return s
  return {
    ...s,
    ...beginUserAction(s, 'stage'),
    stage: normalized,
  }
}

export function goNext(s: AppState): AppState {
  const next = nextStage(currentGoal(s), s.stage)
  if (!next) return s
  return {
    ...s,
    ...beginUserAction(s, 'stage'),
    stage: next,
  }
}

export function goBack(s: AppState): AppState {
  const prev = previousStage(currentGoal(s), s.stage)
  if (!prev) return s
  return {
    ...s,
    ...beginUserAction(s, 'stage'),
    stage: prev,
  }
}

function toggleFeedbackList(
  feedback: FeedbackState,
  target: 'pinned' | 'hidden',
  key: string,
): FeedbackState {
  const other = target === 'pinned' ? 'hidden' : 'pinned'
  const exists = feedback[target].includes(key)

  const nextTarget = exists
    ? feedback[target].filter((item) => item !== key)
    : [...feedback[target], key]

  // Pin and hide are mutually exclusive for the same goal:component key.
  const nextOther = exists
    ? feedback[other]
    : feedback[other].filter((item) => item !== key)

  return {
    ...feedback,
    [target]: nextTarget,
    [other]: nextOther,
  }
}

export function togglePin(s: AppState, componentId: string): AppState {
  const key = feedbackKey(currentGoal(s), componentId)
  return {
    ...s,
    ...beginUserAction(s, 'pin'),
    feedback: toggleFeedbackList(s.feedback, 'pinned', key),
  }
}

export function toggleHide(s: AppState, componentId: string): AppState {
  const key = feedbackKey(currentGoal(s), componentId)
  return {
    ...s,
    ...beginUserAction(s, 'hide'),
    feedback: toggleFeedbackList(s.feedback, 'hidden', key),
  }
}

export function resetFeedback(s: AppState): AppState {
  return {
    ...s,
    ...beginUserAction(s, 'reset'),
    feedback: { weights: {}, pinned: [], hidden: [] },
  }
}

function refreshIntentTimeRange(
  intent: StructuredIntent | null,
  alerts: readonly Alert[],
  ms: number,
): StructuredIntent | null {
  if (!intent) return null
  const redetected = rulesDetector.detect(intent.raw, {
    replayNow: ms,
    defaultUrgency: activeUrgency(alerts, ms),
  })
  return { ...intent, timeRange: redetected.timeRange }
}

export function setReplayNow(s: AppState, ms: number): AppState {
  if (s.replayNow === ms) return s
  return {
    ...s,
    ...beginUserAction(s, 'replay'),
    replayNow: ms,
    intent: refreshIntentTimeRange(s.intent, s.alerts, ms),
    pendingClarification: refreshIntentTimeRange(s.pendingClarification, s.alerts, ms),
  }
}

function cleanSimulated(next: SimulatedContext): SimulatedContext {
  const out: SimulatedContext = {}
  if (next.device !== undefined) out.device = next.device
  if (next.urgency !== undefined) out.urgency = next.urgency
  if (next.largeText !== undefined) out.largeText = next.largeText
  if (next.pointer !== undefined) out.pointer = next.pointer
  if (next.keyboardOnly !== undefined) out.keyboardOnly = next.keyboardOnly
  return out
}

function sameSimulated(a: SimulatedContext, b: SimulatedContext): boolean {
  return (
    a.device === b.device &&
    a.urgency === b.urgency &&
    a.largeText === b.largeText &&
    a.pointer === b.pointer &&
    a.keyboardOnly === b.keyboardOnly
  )
}

export function setSimulated(s: AppState, partial: Partial<SimulatedContext>): AppState {
  const next = cleanSimulated({ ...s.simulated, ...partial })
  if (sameSimulated(s.simulated, next)) return s

  let action = 'simulated'
  if ('device' in partial && partial.device !== s.simulated.device) {
    action = `simulated:device:${partial.device ?? 'auto'}`
  } else if ('urgency' in partial && partial.urgency !== s.simulated.urgency) {
    action = 'simulated:urgency'
  }

  return {
    ...s,
    ...beginUserAction(s, action),
    simulated: next,
  }
}

export function clearSimulated(s: AppState): AppState {
  if (Object.keys(s.simulated).length === 0) return s
  const action = s.simulated.device !== undefined ? 'simulated:device:auto' : 'clearSimulated'
  return {
    ...s,
    ...beginUserAction(s, action),
    simulated: {},
  }
}

export function setView(s: AppState, view: ViewMode): AppState {
  if (s.view === view) return s
  return {
    ...s,
    ...beginUserAction(s, `view:${view}`),
    view,
  }
}

export function setOverrides(s: AppState, partial: Partial<Overrides>): AppState {
  return {
    ...s,
    ...beginUserAction(s, 'override'),
    overrides: { ...s.overrides, ...partial },
  }
}

export function setAlerts(s: AppState, alerts: Alert[]): AppState {
  return { ...s, alerts }
}

function resolveInput(
  s: AppState,
  env: UIEnv,
): { pointer: UIContext['pointer']; keyboardOnly: boolean } {
  // Explicit simulated input overrides device defaults.
  if (s.simulated.pointer === 'coarse') {
    return { pointer: 'coarse', keyboardOnly: s.simulated.keyboardOnly ?? false }
  }
  if (s.simulated.keyboardOnly === true) {
    return { pointer: s.simulated.pointer ?? 'fine', keyboardOnly: true }
  }
  if (s.simulated.pointer !== undefined || s.simulated.keyboardOnly !== undefined) {
    return {
      pointer: s.simulated.pointer ?? env.pointer,
      keyboardOnly: s.simulated.keyboardOnly ?? s.overrides.keyboardOnly,
    }
  }

  // Input Auto: simulated phone/tablet implies touch; simulated desktop or auto uses detected env.
  if (s.simulated.device === 'phone' || s.simulated.device === 'tablet') {
    return { pointer: 'coarse', keyboardOnly: false }
  }
  if (s.simulated.device === 'desktop') {
    return { pointer: env.pointer, keyboardOnly: false }
  }

  // Legacy overrides fallback when no simulated input or device is active.
  const pointer =
    s.overrides.device === 'phone'
      ? 'coarse'
      : s.overrides.device === 'desktop'
        ? 'fine'
        : env.pointer
  return { pointer, keyboardOnly: s.overrides.keyboardOnly }
}

export function buildContext(s: AppState, env: UIEnv): UIContext {
  const device = s.simulated.device ?? s.overrides.device ?? env.device
  const { pointer, keyboardOnly } = resolveInput(s, env)
  const urgency =
    s.simulated.urgency ??
    s.overrides.urgency ??
    (s.urgentFromText ? 1 : activeUrgency(s.alerts, s.replayNow))

  return {
    device,
    viewport: env.viewport,
    pointer,
    urgency,
    stage: s.stage,
    a11y: {
      largeText: s.simulated.largeText ?? s.overrides.largeText,
      keyboardOnly,
      reducedMotion: s.overrides.reducedMotion ?? env.prefersReducedMotion,
    },
  }
}

export function compose(s: AppState, ctx: UIContext): Composition {
  if (s.view === 'static') {
    const goal = currentGoal(s)
    const { stage, changed: stageChanged } = normalizeStage(goal, ctx.stage)
    const layout = staticLayout(MANIFESTS, ctx)
    const used = MANIFESTS.reduce((sum, manifest) => sum + manifest.densityCost, 0)
    return {
      layout,
      goal,
      stage,
      stageChanged,
      pressure: 0,
      budget: { units: used, used, maxItems: MANIFESTS.length },
      overBudget: false,
      lowConfidence: false,
      excluded: [],
    }
  }

  const effectiveIntent: StructuredIntent = s.intent ?? {
    ...DEFAULT_INTENT,
    timeRange: { from: DEFAULT_INTENT.timeRange.from, to: toIstIso(s.replayNow) },
  }

  return composeLayout({
    manifests: MANIFESTS,
    intent: effectiveIntent,
    context: ctx,
    feedback: s.feedback,
    previous: s.lastShown,
  })
}

export function noteShown(s: AppState, c: Composition): AppState {
  const shownIds = c.layout.items.map((item) => item.id)
  const prev = s.currentShown
  if (
    prev &&
    prev.goal === c.goal &&
    prev.stage === c.stage &&
    prev.shownIds.length === shownIds.length &&
    prev.shownIds.every((id, i) => id === shownIds[i])
  ) {
    return s
  }

  return {
    ...s,
    currentShown: { goal: c.goal, stage: c.stage, shownIds },
  }
}
