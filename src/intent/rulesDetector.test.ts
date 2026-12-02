import { describe, expect, it } from 'vitest'
import type { Goal, ServiceName, Stage, Urgency } from '../types'
import type { DetectContext } from './detector'
import { rulesDetector } from './rulesDetector'

const REPLAY_NOW = Date.parse('2026-12-01T16:45:00+05:30')
const DEFAULT_CTX: DetectContext = {
  replayNow: REPLAY_NOW,
  defaultUrgency: 3,
}

interface IntentCase {
  name: string
  text: string
  ctx?: DetectContext
  goal: Goal
  needsClarification: boolean
  service?: ServiceName
  txnType?: string
  errorCode?: string
  from?: string
  urgency?: Urgency
  stage?: Stage
  minAlternatives?: number
}

const CASES: readonly IntentCase[] = [
  // Core required cases
  {
    name: "investigate today's failed transactions",
    text: "investigate today's failed transactions",
    goal: 'investigate_failures',
    needsClarification: false,
    txnType: 'failed',
    from: '2026-12-01T00:00:00+05:30',
    urgency: 3,
    stage: 'triage',
  },
  {
    name: 'why is search slow',
    text: 'why is search slow',
    goal: 'diagnose_latency',
    needsClarification: false,
    service: 'search',
    stage: 'triage',
  },
  {
    name: 'did the rollback fix payments?',
    text: 'did the rollback fix payments?',
    goal: 'verify_recovery',
    needsClarification: false,
    service: 'payments',
    stage: 'verify',
  },
  {
    name: 'what changed in the last deploy',
    text: 'what changed in the last deploy',
    goal: 'assess_deploy',
    needsClarification: false,
    stage: 'triage',
  },
  {
    name: 'which alerts are firing',
    text: 'which alerts are firing',
    goal: 'triage_alerts',
    needsClarification: false,
    stage: 'triage',
  },
  {
    name: 'urgent: payments failing',
    text: 'urgent: payments failing',
    goal: 'investigate_failures',
    needsClarification: false,
    service: 'payments',
    txnType: 'failed',
    urgency: 1,
  },
  {
    name: 'checkout feels weird since lunch',
    text: 'checkout feels weird since lunch',
    goal: 'triage_alerts',
    needsClarification: true,
    service: 'checkout',
    from: '2026-12-01T13:00:00+05:30',
  },
  {
    name: 'empty string',
    text: '',
    goal: 'triage_alerts',
    needsClarification: true,
    from: '2026-12-01T00:00:00+05:30',
  },
  {
    name: 'greeting hello',
    text: 'hello',
    goal: 'triage_alerts',
    needsClarification: true,
  },

  // Failure investigation variants
  {
    name: 'declined payments in the last hour',
    text: 'declined payments in the last hour',
    goal: 'investigate_failures',
    needsClarification: false,
    service: 'payments',
    txnType: 'failed',
    from: '2026-12-01T15:45:00+05:30',
  },
  {
    name: 'gateway timeouts since the deploy',
    text: 'gateway timeouts since the deploy',
    goal: 'investigate_failures',
    needsClarification: true,
    service: 'payments',
    errorCode: 'GATEWAY_TIMEOUT',
    from: '2026-12-01T12:55:00+05:30',
    minAlternatives: 1,
  },
  {
    name: 'checkout timed out',
    text: 'checkout timed out',
    goal: 'investigate_failures',
    needsClarification: false,
    service: 'checkout',
    errorCode: 'GATEWAY_TIMEOUT',
  },
  {
    name: 'transactions not going through (weak only -> clarify)',
    text: 'transactions not going through',
    goal: 'investigate_failures',
    needsClarification: true,
    txnType: 'failed',
  },
  {
    name: 'payments not going through (weak only -> clarify)',
    text: 'payments not going through',
    goal: 'investigate_failures',
    needsClarification: true,
    service: 'payments',
    txnType: 'failed',
  },
  {
    name: 'auth login errors',
    text: 'auth login errors',
    goal: 'investigate_failures',
    needsClarification: false,
    service: 'auth',
  },
  {
    name: 'catalog failures without txn entity',
    text: 'catalog failures today',
    goal: 'investigate_failures',
    needsClarification: false,
    service: 'catalog',
    from: '2026-12-01T00:00:00+05:30',
  },

  // Latency diagnosis variants
  {
    name: 'p95 latency on catalog',
    text: 'p95 latency on catalog',
    goal: 'diagnose_latency',
    needsClarification: false,
    service: 'catalog',
  },
  {
    name: 'search queries lagging',
    text: 'search queries lagging',
    goal: 'diagnose_latency',
    needsClarification: false,
    service: 'search',
  },
  {
    name: 'cart taking too long',
    text: 'cart taking too long',
    goal: 'diagnose_latency',
    needsClarification: false,
    service: 'checkout',
  },
  {
    name: 'product page taking long',
    text: 'product page taking long',
    goal: 'diagnose_latency',
    needsClarification: false,
    service: 'catalog',
  },
  {
    name: 'performance weak signal triggers clarification',
    text: 'inventory performance',
    goal: 'diagnose_latency',
    needsClarification: true,
    service: 'catalog',
  },

  // Deploy assessment variants
  {
    name: 'recent release for checkout',
    text: 'check the recent release for checkout',
    goal: 'assess_deploy',
    needsClarification: false,
    service: 'checkout',
  },
  {
    name: 'rollout status',
    text: 'how was the rollout for sign in',
    goal: 'assess_deploy',
    needsClarification: false,
    service: 'auth',
  },
  {
    name: 'version check',
    text: 'which version is running on pay',
    goal: 'assess_deploy',
    needsClarification: false,
    service: 'payments',
  },
  {
    name: 'new build weak signal triggers clarification',
    text: 'new build for products',
    goal: 'assess_deploy',
    needsClarification: true,
    service: 'catalog',
  },

  // Alert triage variants
  {
    name: 'got paged for sso',
    text: 'I got paged for sso',
    goal: 'triage_alerts',
    needsClarification: false,
    service: 'auth',
  },
  {
    name: 'payments on fire',
    text: 'payments is on fire',
    goal: 'triage_alerts',
    needsClarification: false,
    service: 'payments',
  },
  {
    name: "what's wrong with signin",
    text: "what's wrong with signin",
    goal: 'triage_alerts',
    needsClarification: false,
    service: 'auth',
  },
  {
    name: 'overview weak signal triggers clarification',
    text: 'give me an overview',
    goal: 'triage_alerts',
    needsClarification: true,
  },

  // Recovery verification variants
  {
    name: 'is search recovered',
    text: 'is search recovered?',
    goal: 'verify_recovery',
    needsClarification: false,
    service: 'search',
    stage: 'verify',
  },
  {
    name: 'back to normal',
    text: 'are queries back to normal',
    goal: 'verify_recovery',
    needsClarification: false,
    service: 'search',
    stage: 'verify',
  },
  {
    name: 'rollback worked',
    text: 'looks like the rollback worked on cart',
    goal: 'verify_recovery',
    needsClarification: false,
    service: 'checkout',
    stage: 'verify',
  },
  {
    name: 'did it work',
    text: 'did it work?',
    goal: 'verify_recovery',
    needsClarification: false,
    stage: 'verify',
  },
  {
    name: 'still broken weak signal triggers clarification',
    text: 'is checkout still broken?',
    goal: 'verify_recovery',
    needsClarification: true,
    service: 'checkout',
    stage: 'verify',
  },

  // Mixed case, curly apostrophes, and urgency keywords
  {
    name: 'uppercase latency query',
    text: 'WHY IS SEARCH SLOW',
    goal: 'diagnose_latency',
    needsClarification: false,
    service: 'search',
  },
  {
    name: 'curly apostrophe in today’s and what’s',
    text: 'What’s wrong with today’s alerts',
    goal: 'triage_alerts',
    needsClarification: false,
    from: '2026-12-01T00:00:00+05:30',
  },
  {
    name: 'asap triggers urgency 1',
    text: 'need alerts asap',
    goal: 'triage_alerts',
    needsClarification: false,
    urgency: 1,
  },
  {
    name: 'p1 triggers urgency 1',
    text: 'P1 checkout errors',
    goal: 'investigate_failures',
    needsClarification: false,
    service: 'checkout',
    urgency: 1,
  },
  {
    name: 'sev1 triggers urgency 1',
    text: 'sev1 latency on gateway',
    goal: 'diagnose_latency',
    needsClarification: false,
    service: 'payments',
    urgency: 1,
  },
  {
    name: 'critical triggers urgency 1',
    text: 'critical failure in auth',
    goal: 'investigate_failures',
    needsClarification: false,
    service: 'auth',
    urgency: 1,
  },
  {
    name: 'respects defaultUrgency when not urgent',
    text: 'check search latency',
    ctx: { replayNow: REPLAY_NOW, defaultUrgency: 2 },
    goal: 'diagnose_latency',
    needsClarification: false,
    service: 'search',
    urgency: 2,
  },

  // Two-goal mixes & word-boundary safety
  {
    name: 'two-goal tie: slow payments after the deploy',
    text: 'slow payments after the deploy',
    goal: 'diagnose_latency',
    needsClarification: true,
    service: 'payments',
    from: '2026-12-01T12:55:00+05:30',
    minAlternatives: 1,
  },
  {
    name: 'two-goal tie: errors and latency on checkout',
    text: 'errors and latency on checkout',
    goal: 'investigate_failures',
    needsClarification: true,
    service: 'checkout',
    minAlternatives: 1,
  },
  {
    name: 'close two-goal margin (< 0.15) triggers clarification',
    text: 'failed transactions with timeout and slow performance',
    goal: 'investigate_failures',
    needsClarification: true,
    txnType: 'failed',
    errorCode: 'GATEWAY_TIMEOUT',
    minAlternatives: 1,
  },
  {
    name: 'dominant goal beats weaker secondary goal',
    text: 'failed transactions with timeout and performance issues',
    goal: 'investigate_failures',
    needsClarification: false,
    txnType: 'failed',
    errorCode: 'GATEWAY_TIMEOUT',
    minAlternatives: 1,
  },
  {
    name: 'word boundaries prevent substring false positives',
    text: 'check replay payload overview',
    goal: 'triage_alerts',
    needsClarification: true,
    service: undefined,
  },
]

describe('rulesDetector', () => {
  it('has at least 40 table-driven cases', () => {
    expect(CASES.length).toBeGreaterThanOrEqual(40)
  })

  it.each(CASES)('$name', (tc) => {
    const ctx = tc.ctx ?? DEFAULT_CTX
    const result = rulesDetector.detect(tc.text, ctx)

    expect(result.raw).toBe(tc.text)
    expect(result.goal).toBe(tc.goal)
    expect(result.needsClarification).toBe(tc.needsClarification)
    expect(result.confidence).toBeGreaterThanOrEqual(0)
    expect(result.confidence).toBeLessThanOrEqual(1)
    expect(result.timeRange.to).toBe('2026-12-01T16:45:00+05:30')

    if ('service' in tc) {
      expect(result.entities.service).toBe(tc.service)
    }
    if (tc.txnType !== undefined) {
      expect(result.entities.txnType).toBe(tc.txnType)
    }
    if (tc.errorCode !== undefined) {
      expect(result.entities.errorCode).toBe(tc.errorCode)
    }
    if (tc.from !== undefined) {
      expect(result.timeRange.from).toBe(tc.from)
    }
    if (tc.urgency !== undefined) {
      expect(result.urgency).toBe(tc.urgency)
    }
    if (tc.stage !== undefined) {
      expect(result.stage).toBe(tc.stage)
    }
    if (tc.minAlternatives !== undefined) {
      expect(result.alternatives.length).toBeGreaterThanOrEqual(tc.minAlternatives)
    }

    // Alternatives must exclude chosen goal, stay in 0..1, and be sorted descending.
    for (let i = 0; i < result.alternatives.length; i++) {
      const alt = result.alternatives[i]
      expect(alt.goal).not.toBe(result.goal)
      expect(alt.confidence).toBeGreaterThan(0)
      expect(alt.confidence).toBeLessThanOrEqual(1)
      if (i > 0) {
        expect(result.alternatives[i - 1].confidence).toBeGreaterThanOrEqual(alt.confidence)
      }
    }
  })

  it('is deterministic across repeated calls with identical inputs', () => {
    for (const tc of CASES) {
      const ctx = tc.ctx ?? DEFAULT_CTX
      const first = rulesDetector.detect(tc.text, ctx)
      const second = rulesDetector.detect(tc.text, ctx)
      expect(second).toEqual(first)
    }
  })

  it('computes alternatives and confidence using the exact scoring formula', () => {
    // 2 (errors) + 2 (timeouts) = 4 for investigate_failures; 2 (slow) for diagnose_latency; sum = 6
    // confidence = (4/6) * min(1, 4/2) = 0.67
    // margin = (4 - 2) / 6 = 0.33 >= 0.15 -> needsClarification = false
    const intent = rulesDetector.detect('errors, timeouts and slow checkout', DEFAULT_CTX)
    expect(intent.goal).toBe('investigate_failures')
    expect(intent.confidence).toBe(0.67)
    expect(intent.needsClarification).toBe(false)
    expect(intent.alternatives).toEqual([{ goal: 'diagnose_latency', confidence: 0.33 }])
  })
})
