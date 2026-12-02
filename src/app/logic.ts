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
import { rulesDetector } from '../intent/rulesDetector'
import { MANIFESTS } from '../registry/manifests'
import { DEFAULT_REPLAY_NOW, toIstIso } from './clock'
import { activeUrgency } from './urgency'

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

export function buildContext(s: AppState, env: UIEnv): UIContext {
  const device = s.overrides.device ?? env.device
  const pointer =
    s.overrides.device === 'phone'
      ? 'coarse'
      : s.overrides.device === 'desktop'
        ? 'fine'
        : env.pointer
  const urgency =
    s.overrides.urgency ?? (s.urgentFromText ? 1 : activeUrgency(s.alerts, s.replayNow))

  return {
    device,
    viewport: env.viewport,
    pointer,
    urgency,
    stage: s.stage,
    a11y: {
      largeText: s.overrides.largeText,
      keyboardOnly: s.overrides.keyboardOnly,
      reducedMotion: s.overrides.reducedMotion ?? env.prefersReducedMotion,
    },
  }
}

export function compose(s: AppState, ctx: UIContext): Composition {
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
