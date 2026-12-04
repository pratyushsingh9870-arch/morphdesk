import { describe, expect, it } from 'vitest'
import type { Alert } from '../types'
import { feedbackKey } from '../engine/score'
import { DEFAULT_REPLAY_NOW, formatIst, ist } from './clock'
import {
  DEFAULT_INTENT,
  buildContext,
  chooseGoal,
  clearSimulated,
  compose,
  currentGoal,
  dismissClarification,
  goBack,
  goNext,
  initialState,
  noteShown,
  resetFeedback,
  setAlerts,
  setOverrides,
  setReplayNow,
  setSimulated,
  setStage,
  setView,
  submitText,
  toggleHide,
  togglePin,
  type UIEnv,
} from './logic'
import { useAppStore } from './store'
import { activeUrgency } from './urgency'

const DESKTOP_ENV: UIEnv = {
  device: 'desktop',
  viewport: { w: 1440, h: 900 },
  pointer: 'fine',
  prefersReducedMotion: false,
}

const alert = (severity: Alert['severity'], hhmm: string, id = `a-${hhmm}`): Alert => ({
  id,
  service: 'payments',
  severity,
  title: `Synthetic P${severity} alert`,
  at: `2026-12-01T${hhmm}:00+05:30`,
})

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const prop of Object.values(value as Record<string, unknown>)) {
      deepFreeze(prop)
    }
  }
  return value
}

describe('clock', () => {
  it('formats IST times regardless of host timezone', () => {
    expect(formatIst(ist('13:20'))).toBe('13:20')
    expect(formatIst(ist('00:05'))).toBe('00:05')
  })
})

describe('activeUrgency', () => {
  const now = ist('13:20')

  it('returns 4 when there are no alerts', () => {
    expect(activeUrgency([], now)).toBe(4)
  })

  it('returns 1 when a P1 alert fired within the last 60 minutes', () => {
    expect(activeUrgency([alert(3, '12:45'), alert(1, '13:05')], now)).toBe(1)
  })

  it('treats an alert at exact replayNow as active', () => {
    expect(activeUrgency([alert(2, '13:20')], now)).toBe(2)
  })

  it('ignores alerts older than or equal to 60 minutes before replayNow', () => {
    expect(activeUrgency([alert(1, '12:20'), alert(1, '11:00')], now)).toBe(4)
  })

  it('ignores future alerts after replayNow', () => {
    expect(activeUrgency([alert(1, '13:21'), alert(2, '14:00')], now)).toBe(4)
  })
})

describe('intent detection and clarification flow', () => {
  it('submitText sets intent and stage triage for "investigate today\'s failed transactions"', () => {
    const s1 = submitText(initialState(), "investigate today's failed transactions")
    expect(s1.intent?.goal).toBe('investigate_failures')
    expect(s1.stage).toBe('triage')
    expect(s1.pendingClarification).toBeNull()
  })

  it('submitText keeps the previous intent and sets pendingClarification when ambiguous', () => {
    const s1 = submitText(initialState(), "investigate today's failed transactions")
    const s2 = submitText(s1, 'checkout feels weird since lunch')
    expect(s2.intent).toBe(s1.intent)
    expect(s2.stage).toBe(s1.stage)
    expect(s2.pendingClarification?.raw).toBe('checkout feels weird since lunch')
    expect(s2.pendingClarification?.needsClarification).toBe(true)
  })

  it('chooseGoal resolves pendingClarification with confidence 1 and the goal first stage', () => {
    const s1 = submitText(initialState(), 'checkout feels weird since lunch')
    const s2 = chooseGoal(s1, 'verify_recovery')
    expect(s2.pendingClarification).toBeNull()
    expect(s2.intent?.goal).toBe('verify_recovery')
    expect(s2.intent?.confidence).toBe(1)
    expect(s2.intent?.needsClarification).toBe(false)
    expect(s2.intent?.alternatives).toEqual([])
    expect(s2.stage).toBe('verify')
  })

  it('chooseGoal is a no-op when there is no pendingClarification', () => {
    const s0 = initialState()
    expect(chooseGoal(s0, 'diagnose_latency')).toBe(s0)
  })

  it('dismissClarification clears pendingClarification without changing intent', () => {
    const s1 = submitText(initialState(), 'checkout feels weird since lunch')
    const s2 = dismissClarification(s1)
    expect(s2.pendingClarification).toBeNull()
    expect(s2.intent).toBeNull()
  })

  it('"did the rollback fix payments?" sets stage verify', () => {
    const s1 = submitText(initialState(), 'did the rollback fix payments?')
    expect(s1.intent?.goal).toBe('verify_recovery')
    expect(s1.stage).toBe('verify')
  })

  it('"urgent: payments failing" sets urgentFromText and buildContext urgency 1', () => {
    const s1 = submitText(initialState(), 'urgent: payments failing')
    expect(s1.urgentFromText).toBe(true)
    const ctx = buildContext(s1, DESKTOP_ENV)
    expect(ctx.urgency).toBe(1)
  })

  it('clears urgentFromText on a subsequent non-urgent query', () => {
    const s1 = submitText(initialState(), 'urgent: payments failing')
    const s2 = submitText(s1, 'why is search slow')
    expect(s2.urgentFromText).toBe(false)
    expect(buildContext(s2, DESKTOP_ENV).urgency).toBe(4)
  })
})

describe('stage navigation', () => {
  it('setStage normalizes an impossible stage to the goal first stage', () => {
    const s1 = submitText(initialState(), 'did the rollback fix payments?')
    const s2 = setStage(s1, 'triage')
    expect(s2.stage).toBe('verify')

    const s3 = submitText(initialState(), 'which alerts are firing')
    const s4 = setStage(s3, 'mitigate')
    expect(s4.stage).toBe('triage')
  })

  it('goNext and goBack walk the path and stop at both ends', () => {
    const s1 = submitText(initialState(), "investigate today's failed transactions")
    expect(goBack(s1)).toBe(s1)

    const s2 = goNext(s1)
    expect(s2.stage).toBe('diagnose')
    const s3 = goNext(s2)
    expect(s3.stage).toBe('mitigate')
    const s4 = goNext(s3)
    expect(s4.stage).toBe('verify')
    expect(goNext(s4)).toBe(s4)

    expect(goBack(s4).stage).toBe('mitigate')
  })
})

describe('feedback (pin, hide, reset)', () => {
  it('togglePin then toggleHide on the same id leaves it hidden and not pinned', () => {
    const s1 = submitText(initialState(), "investigate today's failed transactions")
    const s2 = togglePin(s1, 'latency-chart')
    const key = feedbackKey('investigate_failures', 'latency-chart')
    expect(s2.feedback.pinned).toContain(key)

    const s3 = toggleHide(s2, 'latency-chart')
    expect(s3.feedback.hidden).toContain(key)
    expect(s3.feedback.pinned).not.toContain(key)
  })

  it('toggleHide then togglePin restores pin and removes hide', () => {
    const s1 = toggleHide(initialState(), 'alert-feed')
    const s2 = togglePin(s1, 'alert-feed')
    const key = feedbackKey('triage_alerts', 'alert-feed')
    expect(s2.feedback.pinned).toContain(key)
    expect(s2.feedback.hidden).not.toContain(key)
  })

  it('stores pins per goal so pins under one goal do not affect another goal', () => {
    const s1 = submitText(initialState(), "investigate today's failed transactions")
    const s2 = togglePin(s1, 'volume-chart')
    const s3 = submitText(s2, 'why is search slow')
    expect(currentGoal(s3)).toBe('diagnose_latency')

    const comp = compose(s3, buildContext(s3, DESKTOP_ENV))
    const volume = comp.layout.items.find((i) => i.id === 'volume-chart')
    const hasPinnedFlag = volume?.reasons.some((r) => r.term === 'pinned') ?? false
    expect(hasPinnedFlag).toBe(false)
  })

  it('resetFeedback clears all weights, pins and hides', () => {
    const s1 = togglePin(initialState(), 'alert-feed')
    const s2 = resetFeedback(s1)
    expect(s2.feedback).toEqual({ weights: {}, pinned: [], hidden: [] })
  })
})

describe('replay clock, context overrides, compose and recordShown', () => {
  it('setReplayNow updates replayNow and intent.timeRange while preserving goal, entities, stage, confidence and urgency', () => {
    const s1 = submitText(initialState(), "investigate today's failed transactions")
    const s2 = setReplayNow(s1, ist('16:00'))
    expect(s2.replayNow).toBe(ist('16:00'))
    expect(s2.intent?.goal).toBe(s1.intent?.goal)
    expect(s2.intent?.entities).toEqual(s1.intent?.entities)
    expect(s2.intent?.stage).toBe(s1.intent?.stage)
    expect(s2.intent?.confidence).toBe(s1.intent?.confidence)
    expect(s2.intent?.alternatives).toEqual(s1.intent?.alternatives)
    expect(s2.intent?.urgency).toBe(s1.intent?.urgency)
    expect(s2.intent?.timeRange).toEqual({
      from: '2026-12-01T00:00:00+05:30',
      to: '2026-12-01T16:00:00+05:30',
    })
  })

  it('updates search intent timeRange when setReplayNow switches 13:20 -> 16:00 -> 13:20 without changing goal or entities', () => {
    const s1 = submitText(initialState(), 'why is search slow')
    expect(s1.intent?.timeRange.to).toBe('2026-12-01T13:20:00+05:30')

    const s2 = setReplayNow(s1, ist('16:00'))
    expect(s2.intent?.timeRange.to).toBe('2026-12-01T16:00:00+05:30')
    expect(s2.intent?.goal).toBe('diagnose_latency')
    expect(s2.intent?.entities.service).toBe('search')

    const s3 = setReplayNow(s2, ist('13:20'))
    expect(s3.intent?.timeRange.to).toBe('2026-12-01T13:20:00+05:30')
  })

  it('preserves advanced stage when setReplayNow changes after goNext()', () => {
    const s1 = submitText(initialState(), 'why is search slow')
    const s2 = goNext(s1)
    expect(s2.stage).toBe('diagnose')

    const s3 = setReplayNow(s2, ist('16:00'))
    expect(s3.stage).toBe('diagnose')
    expect(s3.intent?.timeRange.to).toBe('2026-12-01T16:00:00+05:30')
  })

  it('recomputes relative "last hour" timeRange when setReplayNow changes', () => {
    const s1 = submitText(initialState(), 'errors in the last hour')
    expect(s1.intent?.timeRange).toEqual({
      from: '2026-12-01T12:20:00+05:30',
      to: '2026-12-01T13:20:00+05:30',
    })

    const s2 = setReplayNow(s1, ist('16:00'))
    expect(s2.intent?.timeRange).toEqual({
      from: '2026-12-01T15:00:00+05:30',
      to: '2026-12-01T16:00:00+05:30',
    })
  })

  it('does not create an intent when s.intent is null during setReplayNow, and updates pendingClarification timeRange if present', () => {
    const s0 = initialState()
    const s1 = setReplayNow(s0, ist('16:00'))
    expect(s1.intent).toBeNull()
    expect(s1.replayNow).toBe(ist('16:00'))

    const pending = submitText(s0, 'checkout feels weird since lunch')
    const movedPending = setReplayNow(pending, ist('16:00'))
    expect(movedPending.intent).toBeNull()
    expect(movedPending.pendingClarification?.timeRange.to).toBe('2026-12-01T16:00:00+05:30')
  })

  it('buildContext prefers overrides over env and derives pointer for phone/desktop overrides', () => {
    const s1 = setAlerts(initialState(), [alert(2, '13:10')])
    const s2 = setOverrides(s1, {
      device: 'phone',
      urgency: 1,
      largeText: true,
      keyboardOnly: true,
      reducedMotion: true,
    })
    const ctx = buildContext(s2, DESKTOP_ENV)
    expect(ctx).toEqual({
      device: 'phone',
      viewport: DESKTOP_ENV.viewport,
      pointer: 'coarse',
      urgency: 1,
      stage: 'triage',
      a11y: { largeText: true, keyboardOnly: true, reducedMotion: true },
    })
  })

  it('compose returns a Composition with >= 3 items for DEFAULT_INTENT', () => {
    const s0 = initialState()
    expect(DEFAULT_INTENT.goal).toBe('triage_alerts')
    expect(DEFAULT_REPLAY_NOW).toBe(ist('13:20'))
    const c = compose(s0, buildContext(s0, DESKTOP_ENV))
    expect(c.goal).toBe('triage_alerts')
    expect(c.layout.items.length).toBeGreaterThanOrEqual(3)
  })

  it('noteShown updates currentShown without changing lastShown and returns the same state when unchanged', () => {
    const s0 = initialState()
    const c0 = compose(s0, buildContext(s0, DESKTOP_ENV))
    const s1 = noteShown(s0, c0)
    expect(s1).not.toBe(s0)
    expect(s1.currentShown).toEqual({
      goal: c0.goal,
      stage: c0.stage,
      shownIds: c0.layout.items.map((i) => i.id),
    })
    expect(s1.lastShown).toBeNull()
    expect(noteShown(s1, c0)).toBe(s1)
  })

  it('applies stability only after a user action within the same goal and stage, never right after submitText or goal change', () => {
    const s0 = noteShown(initialState(), compose(initialState(), buildContext(initialState(), DESKTOP_ENV)))
    // 1. submitText changes goal to investigate_failures -> fresh compose has NO stability term
    const s1 = submitText(s0, "investigate today's failed transactions")
    expect(s1.lastAction).toBe('submit')
    expect(s1.actionSeq).toBe(1)
    const c1 = compose(s1, buildContext(s1, DESKTOP_ENV))
    for (const item of c1.layout.items) {
      expect(item.reasons.some((r) => r.term === 'stability')).toBe(false)
    }

    // 2. noteShown sets currentShown only -> recomposing still has NO stability term
    const s2 = noteShown(s1, c1)
    const c2 = compose(s2, buildContext(s2, DESKTOP_ENV))
    for (const item of c2.layout.items) {
      expect(item.reasons.some((r) => r.term === 'stability')).toBe(false)
    }

    // 3. setReplayNow within the same goal and stage promotes currentShown -> lastShown, so items DO get stability
    const s3 = setReplayNow(s2, ist('14:15'))
    expect(s3.lastAction).toBe('replay')
    expect(s3.actionSeq).toBe(2)
    const c3 = compose(s3, buildContext(s3, DESKTOP_ENV))
    expect(c3.layout.items.some((item) => item.reasons.some((r) => r.term === 'stability'))).toBe(true)

    // 4. goal change drops stability even though lastShown is populated
    const s4 = submitText(noteShown(s3, c3), 'why is search slow')
    const c4 = compose(s4, buildContext(s4, DESKTOP_ENV))
    for (const item of c4.layout.items) {
      expect(item.reasons.some((r) => r.term === 'stability')).toBe(false)
    }
  })

  it('tracks lastAction and actionSeq on user actions, not on setAlerts or noteShown', () => {
    const s0 = initialState()
    expect(s0.lastAction).toBeNull()
    expect(s0.actionSeq).toBe(0)

    const s1 = setAlerts(s0, [alert(1, '13:10')])
    expect(s1.lastAction).toBeNull()
    expect(s1.actionSeq).toBe(0)

    const s2 = noteShown(s1, compose(s1, buildContext(s1, DESKTOP_ENV)))
    expect(s2.lastAction).toBeNull()
    expect(s2.actionSeq).toBe(0)

    const s3 = togglePin(s2, 'alert-feed')
    expect(s3.lastAction).toBe('pin')
    expect(s3.actionSeq).toBe(1)
  })
})

describe('immutability (deep-frozen inputs)', () => {
  it('submitText does not mutate frozen input state', () => {
    const frozen = deepFreeze(initialState())
    const next = submitText(frozen, "investigate today's failed transactions")
    expect(next.intent?.goal).toBe('investigate_failures')
    expect(frozen.intent).toBeNull()
  })

  it('togglePin and toggleHide do not mutate frozen input state or arrays', () => {
    const base = deepFreeze(togglePin(initialState(), 'alert-feed'))
    const hidden = toggleHide(base, 'alert-feed')
    expect(hidden.feedback.pinned).toEqual([])
    expect(hidden.feedback.hidden).toEqual([feedbackKey('triage_alerts', 'alert-feed')])
    expect(base.feedback.pinned).toEqual([feedbackKey('triage_alerts', 'alert-feed')])
  })

  it('chooseGoal, setStage and noteShown do not mutate frozen input state', () => {
    const pending = deepFreeze(submitText(initialState(), 'checkout feels weird since lunch'))
    const resolved = deepFreeze(chooseGoal(pending, 'assess_deploy'))
    const moved = deepFreeze(setStage(resolved, 'diagnose'))
    const comp = compose(moved, buildContext(moved, DESKTOP_ENV))
    const recorded = noteShown(moved, comp)
    expect(recorded.currentShown?.goal).toBe('assess_deploy')
    expect(recorded.currentShown?.stage).toBe('diagnose')
    expect(moved.currentShown).toBeNull()
  })
})

describe('Context Lab simulation and static view', () => {
  const PHONE_ENV: UIEnv = {
    device: 'phone',
    viewport: { w: 393, h: 844 },
    pointer: 'coarse',
    prefersReducedMotion: false,
  }

  it('buildContext applies every simulated field over detected and alert/text urgency, and clearSimulated restores detected values', () => {
    const base = setAlerts(submitText(initialState(), 'urgent: payments failing'), [alert(3, '13:10')])
    expect(base.urgentFromText).toBe(true)

    const simulatedState = setSimulated(base, {
      device: 'phone',
      urgency: 4,
      largeText: true,
      pointer: 'fine',
      keyboardOnly: true,
    })

    expect(buildContext(simulatedState, DESKTOP_ENV)).toEqual({
      device: 'phone',
      viewport: DESKTOP_ENV.viewport,
      pointer: 'fine',
      urgency: 4,
      stage: 'triage',
      a11y: { largeText: true, keyboardOnly: true, reducedMotion: false },
    })

    const cleared = clearSimulated(simulatedState)
    expect(cleared.simulated).toEqual({})
    expect(buildContext(cleared, DESKTOP_ENV)).toEqual({
      device: 'desktop',
      viewport: DESKTOP_ENV.viewport,
      pointer: 'fine',
      urgency: 1,
      stage: 'triage',
      a11y: { largeText: false, keyboardOnly: false, reducedMotion: false },
    })
  })

  it('Input Auto sets coarse/non-keyboard on simulated phone or tablet and detected values on simulated desktop or no simulated device', () => {
    const simulatedPhone = setSimulated(initialState(), { device: 'phone' })
    expect(buildContext(simulatedPhone, DESKTOP_ENV)).toMatchObject({
      device: 'phone',
      pointer: 'coarse',
      a11y: { keyboardOnly: false },
    })

    const simulatedTablet = setSimulated(initialState(), { device: 'tablet' })
    expect(buildContext(simulatedTablet, DESKTOP_ENV)).toMatchObject({
      device: 'tablet',
      pointer: 'coarse',
      a11y: { keyboardOnly: false },
    })

    const coarseEnv: UIEnv = {
      device: 'tablet',
      viewport: { w: 820, h: 1180 },
      pointer: 'coarse',
      prefersReducedMotion: false,
    }
    const simulatedDesktop = setSimulated(initialState(), { device: 'desktop' })
    expect(buildContext(simulatedDesktop, coarseEnv)).toMatchObject({
      device: 'desktop',
      pointer: 'coarse',
      a11y: { keyboardOnly: false },
    })
    expect(buildContext(initialState(), DESKTOP_ENV)).toMatchObject({
      device: 'desktop',
      pointer: 'fine',
      a11y: { keyboardOnly: false },
    })
  })

  it('simulating phone + P1 at 13:20 with "why are payments failing?" produces the same LayoutSpec (including variant "touch") as real phone P1', () => {
    const base = setReplayNow(initialState(), ist('13:20'))
    const queried = submitText(base, 'why are payments failing?')

    const simulatedState = setSimulated(queried, { device: 'phone', urgency: 1 })
    const simulatedContext = buildContext(simulatedState, DESKTOP_ENV)
    const simulatedLayout = compose(simulatedState, simulatedContext).layout

    const realAlertsState = setAlerts(queried, [alert(1, '13:10')])
    const realContext = buildContext(realAlertsState, PHONE_ENV)
    expect(realContext.pointer).toBe('coarse')
    expect(realContext.a11y.keyboardOnly).toBe(false)
    const realLayout = compose(realAlertsState, realContext).layout

    expect(simulatedLayout).toEqual(realLayout)
    for (const item of simulatedLayout.items) {
      expect(item.variant).toBe('touch')
    }
  })

  it('compose returns all 15 panels in static view regardless of intent or pins', () => {
    const pinned = togglePin(submitText(initialState(), 'why are payments failing?'), 'volume-chart')
    const staticState = setView(pinned, 'static')
    const comp = compose(staticState, buildContext(staticState, DESKTOP_ENV))
    expect(comp.layout.items).toHaveLength(15)
    expect(comp.excluded).toEqual([])
  })

  it('does not write simulated state or view to localStorage', () => {
    const storage = new Map<string, string>()
    const originalWindow = (globalThis as { window?: unknown }).window
    ;(globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => {
          storage.set(k, v)
        },
      },
    }

    try {
      useAppStore.getState().setSimulated({ device: 'phone', urgency: 1, largeText: true })
      useAppStore.getState().setView('static')
      expect(storage.size).toBe(0)

      useAppStore.getState().togglePin('alert-feed')
      expect(Array.from(storage.keys())).toEqual(['morphdesk.feedback.v1'])

      // Clean store back to defaults.
      useAppStore.getState().clearSimulated()
      useAppStore.getState().setView('adaptive')
      useAppStore.getState().resetFeedback()
    } finally {
      if (originalWindow === undefined) {
        delete (globalThis as { window?: unknown }).window
      } else {
        ;(globalThis as { window?: unknown }).window = originalWindow
      }
    }
  })
})
