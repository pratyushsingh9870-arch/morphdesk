import { create } from 'zustand'
import type { Alert, FeedbackState, Goal, Stage } from '../types'
import type { Composition } from '../engine/compose'
import { dataService } from '../data/dataService'
import {
  chooseGoal,
  clearSimulated,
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
  type AppState,
  type Overrides,
  type SimulatedContext,
  type ViewMode,
} from './logic'

const FEEDBACK_STORAGE_KEY = 'morphdesk.feedback.v1'
const EMPTY_FEEDBACK: FeedbackState = { weights: {}, pinned: [], hidden: [] }

function loadFeedback(): FeedbackState {
  if (typeof window === 'undefined') return EMPTY_FEEDBACK
  try {
    const raw = window.localStorage.getItem(FEEDBACK_STORAGE_KEY)
    if (!raw) return EMPTY_FEEDBACK
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return EMPTY_FEEDBACK
    const obj = parsed as Partial<FeedbackState>
    const weights: Record<string, number> = {}
    if (obj.weights && typeof obj.weights === 'object') {
      for (const [k, v] of Object.entries(obj.weights)) {
        if (typeof v === 'number' && Number.isFinite(v)) weights[k] = v
      }
    }
    const pinned = Array.isArray(obj.pinned)
      ? obj.pinned.filter((x): x is string => typeof x === 'string')
      : []
    const hidden = Array.isArray(obj.hidden)
      ? obj.hidden.filter((x): x is string => typeof x === 'string')
      : []
    return { weights, pinned, hidden }
  } catch {
    return EMPTY_FEEDBACK
  }
}

function saveFeedback(feedback: FeedbackState): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(FEEDBACK_STORAGE_KEY, JSON.stringify(feedback))
  } catch {
    // Ignore storage quota or restricted-mode errors.
  }
}

export interface AppActions {
  submitText: (text: string) => void
  chooseGoal: (goal: Goal) => void
  dismissClarification: () => void
  setStage: (stage: Stage) => void
  goNext: () => void
  goBack: () => void
  togglePin: (componentId: string) => void
  toggleHide: (componentId: string) => void
  resetFeedback: () => void
  setReplayNow: (ms: number) => void
  setOverrides: (partial: Partial<Overrides>) => void
  setSimulated: (partial: Partial<SimulatedContext>) => void
  clearSimulated: () => void
  setView: (view: ViewMode) => void
  setAlerts: (alerts: Alert[]) => void
  noteShown: (composition: Composition) => void
}

export const useAppStore = create<AppState & AppActions>()((set) => ({
  ...initialState(),
  feedback: loadFeedback(),

  submitText: (text) => set((s) => submitText(s, text)),
  chooseGoal: (goal) => set((s) => chooseGoal(s, goal)),
  dismissClarification: () => set((s) => dismissClarification(s)),
  setStage: (stage) => set((s) => setStage(s, stage)),
  goNext: () => set((s) => goNext(s)),
  goBack: () => set((s) => goBack(s)),
  togglePin: (componentId) =>
    set((s) => {
      const next = togglePin(s, componentId)
      saveFeedback(next.feedback)
      return next
    }),
  toggleHide: (componentId) =>
    set((s) => {
      const next = toggleHide(s, componentId)
      saveFeedback(next.feedback)
      return next
    }),
  resetFeedback: () =>
    set((s) => {
      const next = resetFeedback(s)
      saveFeedback(next.feedback)
      return next
    }),
  setReplayNow: (ms) => set((s) => setReplayNow(s, ms)),
  setOverrides: (partial) => set((s) => setOverrides(s, partial)),
  setSimulated: (partial) => set((s) => setSimulated(s, partial)),
  clearSimulated: () => set((s) => clearSimulated(s)),
  setView: (view) => set((s) => setView(s, view)),
  setAlerts: (alerts) => set((s) => setAlerts(s, alerts)),
  noteShown: (composition) => set((s) => noteShown(s, composition)),
}))

export async function loadAlerts(): Promise<void> {
  const alerts = await dataService.getAlerts()
  useAppStore.getState().setAlerts(alerts)
}
