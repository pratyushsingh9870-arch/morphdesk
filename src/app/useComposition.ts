import { useEffect, useMemo } from 'react'
import { buildContext, compose, type AppState } from './logic'
import { useAppStore } from './store'
import { useUIContext } from './useUIContext'

export function useComposition() {
  const replayNow = useAppStore((s) => s.replayNow)
  const alerts = useAppStore((s) => s.alerts)
  const intent = useAppStore((s) => s.intent)
  const urgentFromText = useAppStore((s) => s.urgentFromText)
  const stage = useAppStore((s) => s.stage)
  const overrides = useAppStore((s) => s.overrides)
  const simulated = useAppStore((s) => s.simulated)
  const view = useAppStore((s) => s.view)
  const feedback = useAppStore((s) => s.feedback)
  const lastShown = useAppStore((s) => s.lastShown)
  const noteShown = useAppStore((s) => s.noteShown)

  const env = useUIContext()

  const { context, composition } = useMemo(() => {
    // Do NOT subscribe to currentShown: noteShown updates currentShown in the
    // effect below, and only user actions promote currentShown -> lastShown.
    const state: AppState = {
      replayNow,
      alerts,
      intent,
      pendingClarification: null,
      urgentFromText,
      stage,
      overrides,
      simulated,
      view,
      feedback,
      lastShown,
      currentShown: null,
      lastAction: null,
      actionSeq: 0,
    }
    const context = buildContext(state, env)
    const composition = compose(state, context)
    return { context, composition }
  }, [
    replayNow,
    alerts,
    intent,
    urgentFromText,
    stage,
    overrides,
    simulated,
    view,
    feedback,
    lastShown,
    env,
  ])

  useEffect(() => {
    if (view === 'static') return
    noteShown(composition)
  }, [composition, noteShown, view])

  return { composition, context, env, view, simulated }
}
