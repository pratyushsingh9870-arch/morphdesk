// Shared contracts for MorphDesk. Change only with owner approval.

export type Goal =
  | 'investigate_failures'
  | 'diagnose_latency'
  | 'assess_deploy'
  | 'triage_alerts'
  | 'verify_recovery'

export type Stage = 'triage' | 'diagnose' | 'mitigate' | 'verify'
export type Urgency = 1 | 2 | 3 | 4 // 1 = P1 (most urgent)
export type Device = 'desktop' | 'tablet' | 'phone'

// ---------- Intent ----------
export interface StructuredIntent {
  raw: string
  goal: Goal
  confidence: number // 0..1
  alternatives: { goal: Goal; confidence: number }[]
  entities: { service?: string; txnType?: string; errorCode?: string }
  timeRange: { from: string; to: string } // ISO strings
  urgency: Urgency
  stage: Stage
  needsClarification: boolean
}

// ---------- Context ----------
export interface UIContext {
  device: Device
  viewport: { w: number; h: number }
  pointer: 'fine' | 'coarse'
  urgency: Urgency
  stage: Stage
  a11y: { largeText: boolean; reducedMotion: boolean; keyboardOnly: boolean }
}

// ---------- Components ----------
export type DataNeed = 'service' | 'txnType' | 'timeRange'
export type Variant = 'compact' | 'comfortable' | 'touch'

export interface ComponentManifest {
  id: string
  title: string
  relevance: Partial<Record<Goal, number>> // 0..1
  stages: Partial<Record<Stage, number>> // 0..1
  needs: DataNeed[]
  densityCost: number // attention units
  sizes: Record<Device, { cols: number; rows: number }>
  variants: Variant[]
}

// ---------- Layout ----------
export type Region = 'primary' | 'secondary' | 'rail'

export interface ScoreTerm {
  term: string
  value: number
}

export interface PlacedItem {
  id: string
  region: Region
  cols: number
  rows: number
  variant: Variant
  score: number
  reasons: ScoreTerm[]
}

export interface LayoutSpec {
  nav: 'stepper' | 'flow' | 'tabs'
  density: 'focus' | 'comfortable' | 'compact'
  items: PlacedItem[]
  hidden: { id: string; score: number }[]
}

// ---------- Feedback ----------
export interface FeedbackState {
  weights: Record<string, number> // key = `${goal}:${componentId}`
  pinned: string[]
  hidden: string[]
}

// ---------- Domain data ----------
export type ServiceName = 'checkout' | 'payments' | 'catalog' | 'auth' | 'search'

export interface Alert {
  id: string
  service: ServiceName
  severity: Urgency
  title: string
  at: string
}

export interface Deploy {
  id: string
  service: ServiceName
  version: string
  at: string
  author: string
}

export interface LogEvent {
  at: string
  service: ServiceName
  level: 'info' | 'warn' | 'error'
  message: string
}

export interface MetricPoint {
  at: string
  value: number
}

export interface Transaction {
  id: string
  at: string
  amount: number
  status: 'success' | 'failed'
  errorCode?: string
  gateway: string
}

// ---------- Data access (swap mock for API later) ----------
export interface DataService {
  getAlerts(): Promise<Alert[]>
  getDeploys(service?: ServiceName): Promise<Deploy[]>
  getLogs(service: ServiceName, from: string, to: string): Promise<LogEvent[]>
  getMetric(
    service: ServiceName,
    metric: 'errorRate' | 'latencyP95' | 'volume',
  ): Promise<MetricPoint[]>
  getTransactions(from: string, to: string): Promise<Transaction[]>
}
