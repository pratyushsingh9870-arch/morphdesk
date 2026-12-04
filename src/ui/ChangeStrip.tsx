import { useEffect, useRef, useState } from 'react'
import type { Device } from '../types'
import type { ViewMode } from '../app/logic'
import { MANIFEST_BY_ID } from '../registry/manifests'
import { diffLayouts, summarizeChange } from './changes'

interface ChangeStripProps {
  shownIds: readonly string[]
  lastAction: string | null
  actionSeq: number
  device?: Device
  view?: ViewMode
}

export function ChangeStrip({
  shownIds,
  lastAction,
  actionSeq,
  device,
  view = 'adaptive',
}: ChangeStripProps) {
  const prevIdsRef = useRef<readonly string[] | null>(null)
  const prevSeqRef = useRef<number>(0)
  const latestRef = useRef({ shownIds, lastAction, actionSeq, device, view })
  const [summary, setSummary] = useState('')
  const shownKey = shownIds.join('|')

  useEffect(() => {
    latestRef.current = { shownIds, lastAction, actionSeq, device, view }
  })

  useEffect(() => {
    const {
      shownIds: currentIds,
      lastAction: currentAction,
      actionSeq: currentSeq,
      device: currentDevice,
      view: currentView,
    } = latestRef.current

    if (currentView === 'static') {
      prevSeqRef.current = currentSeq
      const timer = window.setTimeout(() => {
        setSummary('')
      }, 0)
      return () => window.clearTimeout(timer)
    }

    // Ignore non-user updates (initial mount, background alert loading, viewport resize)
    // while keeping prevIdsRef aligned so the next user action diffs cleanly.
    if (currentAction === null || currentSeq === 0 || currentSeq === prevSeqRef.current) {
      prevIdsRef.current = currentIds
      prevSeqRef.current = currentSeq
      return
    }

    const prevIds = prevIdsRef.current
    prevIdsRef.current = currentIds
    prevSeqRef.current = currentSeq

    if (prevIds === null) return

    const diff = diffLayouts(prevIds, currentIds)
    const nextSummary = summarizeChange(diff, (id) => MANIFEST_BY_ID.get(id)?.title ?? id, {
      action: currentAction,
      device: currentDevice,
      prevCount: prevIds.length,
      nextCount: currentIds.length,
    })

    const timer = window.setTimeout(() => {
      setSummary(nextSummary)
    }, 0)

    return () => window.clearTimeout(timer)
  }, [actionSeq, lastAction, shownKey, view])

  if (view === 'static' || lastAction === null || !summary) {
    return null
  }

  return (
    <div role="status" aria-live="polite">
      <p className="max-w-[78ch] border-l-4 border-l-morph bg-surface px-4 py-2 text-[0.9375rem] text-ink">
        {summary}
      </p>
    </div>
  )
}
