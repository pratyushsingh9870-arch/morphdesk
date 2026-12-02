import { useEffect, useMemo } from 'react'
import { buildContext, compose } from './logic'
import { useAppStore } from './store'
import { useUIContext } from './useUIContext'

export function useComposition() {
  const replayNow = useAppStore((s) => s.replayNow)
  const alerts = useAppStore((s) => s.alerts)
  const intent = useAppStore((s) => s.intent)
  const pendingClarification = useAppStore((s) => s.pendingClarification)
  const urgentFromText = useAppStore((s) => s.urgentFromText)
  const stage = useAppStore((s) => s.stage)
  const overrides = useAppStore((s) => s.overrides)
  const feedback = useAppStore((s) => s.feedback)
  const lastShown = useAppStore((s) => s.lastShown)
  const recordShown = useAppStore((s) => s.recordShown)

  const env = useUIContext()

  const { context, composition } = useMemo(() => {
    const state = {
      replayNow,
      alerts,
      intent,
      pendingClarification,
      urgentFromText,
      stage,
      overrides,
      feedback,
      lastShown,
    }
    const context = buildContext(state, env)
    const composition = compose(state, context)
    return { context, composition }
  }, [
    replayNow,
    alerts,
    intent,
    pendingClarification,
    urgentFromText,
    stage,
    overrides,
    feedback,
    lastShown,
    env,
  ])

  useEffect(() => {
    recordShown(composition)
  }, [composition, recordShown])

  return { composition, context }
}
