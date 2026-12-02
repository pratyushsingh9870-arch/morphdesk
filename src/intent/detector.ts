import type { StructuredIntent, Urgency } from '../types'

export interface DetectContext {
  replayNow: number // epoch ms
  defaultUrgency: Urgency
}

export interface IntentDetector {
  detect(text: string, ctx: DetectContext): StructuredIntent
}
