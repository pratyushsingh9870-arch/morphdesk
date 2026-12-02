// Deterministic, rules-based intent detector for MorphDesk.
// Pure module: no Date.now(), no randomness, no I/O.
//
// Known limitations:
// - Negation is not understood (e.g., "no errors today?" still detects failures).
// - "today" and "after the deploy" use fixed timestamps for the seeded 1 Dec dataset.

import type { Goal, ServiceName, Stage, StructuredIntent, Urgency } from '../types'
import type { DetectContext, IntentDetector } from './detector'

interface WeightedPhrase {
  pattern: RegExp
  weight: 1 | 2
}

// Fixed goal order also acts as a deterministic tie-breaker when two goals
// score identically (such ties always trigger needsClarification anyway).
const GOAL_ORDER: readonly Goal[] = [
  'investigate_failures',
  'diagnose_latency',
  'assess_deploy',
  'triage_alerts',
  'verify_recovery',
]

// Weighted phrase lexicon per goal. Each pattern is tested once per input so
// repeated occurrences of the same word do not artificially inflate confidence.
const GOAL_PHRASES: Record<Goal, readonly WeightedPhrase[]> = {
  investigate_failures: [
    { pattern: /\bfail(?:ed|ing|ures?|s)?\b/i, weight: 2 },
    { pattern: /\bdeclin(?:ed|ing|es?)\b/i, weight: 2 },
    { pattern: /\berrors?\b(?!\s+rates?\b)/i, weight: 2 },
    { pattern: /\b(?:timeouts?|timed out)\b/i, weight: 2 },
    { pattern: /\bnot going through\b/i, weight: 1 },
  ],
  diagnose_latency: [
    { pattern: /\bslow(?:er|ing|down|ly)?\b/i, weight: 2 },
    { pattern: /\blatenc(?:y|ies)\b/i, weight: 2 },
    { pattern: /\bp(?:95|99)\b/i, weight: 2 },
    { pattern: /\blag(?:ging|gy|s)?\b/i, weight: 2 },
    { pattern: /\btaking (?:too )?long\b/i, weight: 2 },
    { pattern: /\bperformance\b/i, weight: 1 },
  ],
  assess_deploy: [
    { pattern: /\bdeploy(?:ed|ments?|s)?\b/i, weight: 2 },
    { pattern: /\breleas(?:ed?|es|ing)\b/i, weight: 2 },
    { pattern: /\b(?:rollouts?|rolled out)\b/i, weight: 2 },
    { pattern: /\bversions?\b/i, weight: 2 },
    { pattern: /\bwhat(?:'s| has)? changed\b/i, weight: 2 },
    { pattern: /\bnew build\b/i, weight: 1 },
  ],
  triage_alerts: [
    { pattern: /\balerts?\b/i, weight: 2 },
    { pattern: /\bfiring\b/i, weight: 2 },
    { pattern: /\bpaged\b/i, weight: 2 },
    { pattern: /\bon fire\b/i, weight: 2 },
    { pattern: /\bwhat(?:'s| is) wrong\b/i, weight: 2 },
    { pattern: /\boverview\b/i, weight: 1 },
  ],
  verify_recovery: [
    { pattern: /\bfix(?:ed)?\b/i, weight: 2 },
    { pattern: /\brecover(?:ed|ing|y|s)?\b/i, weight: 2 },
    { pattern: /\bback to (?:normal|baseline)\b/i, weight: 2 },
    { pattern: /\b(?:rollback|rolled back)\b/i, weight: 2 },
    { pattern: /\b(?:rollback worked|did (?:it|that|this|the (?:rollback|deploy|release)) work)\b/i, weight: 2 },
    { pattern: /\bstill broken\b/i, weight: 1 },
  ],
}

const SERVICE_SYNONYMS: readonly { service: ServiceName; pattern: RegExp }[] = [
  { service: 'checkout', pattern: /\b(?:checkout|cart)\b/i },
  { service: 'payments', pattern: /\b(?:payments?|pay|gateway)\b/i },
  { service: 'catalog', pattern: /\b(?:catalog|products?|inventory)\b/i },
  { service: 'auth', pattern: /\b(?:auth|login|sign\s*in|sso)\b/i },
  { service: 'search', pattern: /\b(?:search|quer(?:y|ies))\b/i },
]

const FAILURE_TXN_PATTERNS: readonly RegExp[] = [
  /\b(?:fail(?:ed|ing|ures?)|declined)\s+(?:transactions?|txns?|payments?)\b/i,
  /\b(?:transactions?|txns?|payments?)\s+(?:are\s+|is\s+)?(?:fail(?:ed|ing|ures?)|declined|not going through)\b/i,
]

const TIMEOUT_PATTERN = /\b(?:timeouts?|timed out|gateway_timeout)\b/i
const URGENT_PATTERN = /\b(?:urgent|urgently|asap|p1|sev\s*-?\s*1|critical)\b/i

const DEPLOY_TIME_PATTERN = /\b(?:after|since)\s+(?:the\s+)?(?:deploy|deployment|release|rollout)\b/i
const LUNCH_TIME_PATTERN = /\b(?:since|after)\s+lunch\b/i
const LAST_HOUR_PATTERN = /\b(?:last|past)\s+(?:(?:1\s+)?hour|60\s+min(?:utes?|s)?)\b/i

// Separate global copies for .replace so the .test patterns above stay stateless.
const DEPLOY_TIME_REPLACE = new RegExp(DEPLOY_TIME_PATTERN.source, 'gi')
const LUNCH_TIME_REPLACE = new RegExp(LUNCH_TIME_PATTERN.source, 'gi')
const LAST_HOUR_REPLACE = new RegExp(LAST_HOUR_PATTERN.source, 'gi')

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000
const ONE_HOUR_MS = 60 * 60 * 1000

const DEFAULT_DAY_START = '2026-12-01T00:00:00+05:30'
const LUNCH_START = '2026-12-01T13:00:00+05:30'
const DEPLOY_START = '2026-12-01T12:55:00+05:30'

function normalizeText(text: string): string {
  // Convert smart/curly apostrophes to ASCII so contractions like today’s and
  // what’s match the same word-boundary patterns as ASCII apostrophes.
  return text.replace(/[\u2018\u2019]/g, "'")
}

function roundToTwo(value: number): number {
  return Math.round(value * 100) / 100
}

// Formats epoch ms as an explicit +05:30 ISO string independent of host TZ.
function toIstIso(ms: number): string {
  const shifted = new Date(ms + IST_OFFSET_MS)
  const yyyy = shifted.getUTCFullYear()
  const mm = String(shifted.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(shifted.getUTCDate()).padStart(2, '0')
  const hh = String(shifted.getUTCHours()).padStart(2, '0')
  const min = String(shifted.getUTCMinutes()).padStart(2, '0')
  const ss = String(shifted.getUTCSeconds()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}T${hh}:${min}:${ss}+05:30`
}

function extractEntities(normalized: string): StructuredIntent['entities'] {
  const entities: StructuredIntent['entities'] = {}

  // Pick the earliest-mentioned service in the utterance for deterministic disambiguation.
  let earliestIndex = Number.POSITIVE_INFINITY
  for (const entry of SERVICE_SYNONYMS) {
    const match = entry.pattern.exec(normalized)
    if (match && match.index < earliestIndex) {
      earliestIndex = match.index
      entities.service = entry.service
    }
  }

  if (FAILURE_TXN_PATTERNS.some((pattern) => pattern.test(normalized))) {
    entities.txnType = 'failed'
  }

  const allowsGatewayTimeout =
    entities.service === undefined ||
    entities.service === 'payments' ||
    entities.service === 'checkout'

  if (allowsGatewayTimeout && TIMEOUT_PATTERN.test(normalized)) {
    entities.errorCode = 'GATEWAY_TIMEOUT'
  }

  return entities
}

function extractTimeRange(
  normalized: string,
  replayNow: number,
): StructuredIntent['timeRange'] {
  const to = toIstIso(replayNow)
  let from = DEFAULT_DAY_START

  if (DEPLOY_TIME_PATTERN.test(normalized)) {
    from = DEPLOY_START
  } else if (LUNCH_TIME_PATTERN.test(normalized)) {
    from = LUNCH_START
  } else if (LAST_HOUR_PATTERN.test(normalized)) {
    from = toIstIso(replayNow - ONE_HOUR_MS)
  }

  if (Date.parse(from) > replayNow) {
    from = DEFAULT_DAY_START
  }

  return { from, to }
}

function stripTimeQualifiers(normalized: string): string {
  return normalized
    .replace(DEPLOY_TIME_REPLACE, ' ')
    .replace(LUNCH_TIME_REPLACE, ' ')
    .replace(LAST_HOUR_REPLACE, ' ')
}

function goalConfidence(score: number, sum: number): number {
  if (sum === 0) return 0
  // Single weak match (score = 1) is capped at 0.50 so it triggers clarification.
  return roundToTwo((score / sum) * Math.min(1, score / 2))
}

function extractUrgency(normalized: string, defaultUrgency: Urgency): Urgency {
  return URGENT_PATTERN.test(normalized) ? 1 : defaultUrgency
}

function scoreGoals(normalized: string): {
  goal: Goal
  confidence: number
  alternatives: { goal: Goal; confidence: number }[]
  needsClarification: boolean
} {
  const scored = GOAL_ORDER.map((goal, index) => {
    let score = 0
    for (const phrase of GOAL_PHRASES[goal]) {
      if (phrase.pattern.test(normalized)) {
        score += phrase.weight
      }
    }
    return { goal, score, index }
  })

  const sum = scored.reduce((acc, item) => acc + item.score, 0)
  if (sum === 0) {
    return {
      goal: 'triage_alerts',
      confidence: 0,
      alternatives: [],
      needsClarification: true,
    }
  }

  const ranked = [...scored].sort((a, b) => b.score - a.score || a.index - b.index)
  const top = ranked[0].score
  const second = ranked[1].score

  const confidence = goalConfidence(top, sum)
  const margin = (top - second) / sum
  const needsClarification = confidence < 0.55 || margin < 0.15

  const alternatives = ranked
    .slice(1)
    .filter((item) => item.score > 0)
    .map((item) => ({
      goal: item.goal,
      confidence: goalConfidence(item.score, sum),
    }))
    .sort((a, b) => b.confidence - a.confidence)

  return {
    goal: ranked[0].goal,
    confidence,
    alternatives,
    needsClarification,
  }
}

export const rulesDetector: IntentDetector = {
  detect(text: string, ctx: DetectContext): StructuredIntent {
    const normalized = normalizeText(text)
    const { goal, confidence, alternatives, needsClarification } = scoreGoals(
      stripTimeQualifiers(normalized),
    )
    const stage: Stage = goal === 'verify_recovery' ? 'verify' : 'triage'

    return {
      raw: text,
      goal,
      confidence,
      alternatives,
      entities: extractEntities(normalized),
      timeRange: extractTimeRange(normalized, ctx.replayNow),
      urgency: extractUrgency(normalized, ctx.defaultUrgency),
      stage,
      needsClarification,
    }
  },
}
