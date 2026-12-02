import { describe, expect, it } from 'vitest'
import type { Alert } from '../types'
import { feedbackKey } from '../engine/score'
import { DEFAULT_REPLAY_NOW, formatIst, ist } from './clock'
import {
  DEFAULT_INTENT,
  buildContext,
  chooseGoal,
  compose,
  currentGoal,
  dismissClarification,
  goBack,
  goNext,
  initialState,
  recordShown,
  resetFeedback,
  setAlerts,
  setOverrides,
  setReplayNow,
  setStage,
  submitText,
  toggleHide,
  togglePin,
  type UIEnv,
} from './logic'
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
  it('setReplayNow updates replayNow without re-running intent detection', () => {
    const s1 = submitText(initialState(), "investigate today's failed transactions")
    const s2 = setReplayNow(s1, ist('16:00'))
    expect(s2.replayNow).toBe(ist('16:00'))
    expect(s2.intent).toBe(s1.intent)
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

  it('recordShown returns the exact same state object when nothing changed', () => {
    const s0 = initialState()
    const c0 = compose(s0, buildContext(s0, DESKTOP_ENV))
    const s1 = recordShown(s0, c0)
    expect(s1).not.toBe(s0)
    expect(recordShown(s1, c0)).toBe(s1)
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

  it('chooseGoal, setStage and recordShown do not mutate frozen input state', () => {
    const pending = deepFreeze(submitText(initialState(), 'checkout feels weird since lunch'))
    const resolved = deepFreeze(chooseGoal(pending, 'assess_deploy'))
    const moved = deepFreeze(setStage(resolved, 'diagnose'))
    const comp = compose(moved, buildContext(moved, DESKTOP_ENV))
    const recorded = recordShown(moved, comp)
    expect(recorded.lastShown?.goal).toBe('assess_deploy')
    expect(recorded.lastShown?.stage).toBe('diagnose')
    expect(moved.lastShown).toBeNull()
  })
})
