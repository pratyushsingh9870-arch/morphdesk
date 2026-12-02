import type { StructuredIntent } from '../../types'

// Every panel MUST visibly respond to density and variant (e.g. focus shows
// 5 table rows, comfortable 10, compact 20; touch uses >= 44px tap targets).
export interface PanelProps {
  componentId: string
  density: 'focus' | 'comfortable' | 'compact' // focus = fewest rows/labels, compact = most rows
  variant: 'compact' | 'comfortable' | 'touch' // touch = large tap targets (>= 44px), comfortable = larger text
  intent: StructuredIntent
  replayNow: number
  timeRange: { from: string; to: string }
}
