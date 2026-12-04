import { useState } from 'react'
import { CheckCircle } from 'lucide-react'
import type { Goal, MetricPoint, ServiceName } from '../../types'
import { dataService } from '../../data/dataService'
import { SERVICES } from '../../data/seed'
import type { ServiceMetricSeries } from './metrics'
import { resolveRunbookSteps, type ResolvedRunbookStep } from './runbooks'
import type { PanelProps } from './types'
import { useAsync } from './useAsync'
import { isNarrowPanel, useContainerWidth } from './useContainerWidth'

export function RunbookChecklistPanel({
  density,
  variant,
  intent,
  replayNow,
}: PanelProps) {
  const [containerRef, containerWidth] = useContainerWidth()
  const narrow = isNarrowPanel(containerWidth)
  const intentService = intent.entities.service ?? ''

  // Manual checkboxes live strictly in component state and reset whenever goal changes.
  const [manualState, setManualState] = useState<{
    goal: Goal
    checked: Record<string, boolean>
  }>({
    goal: intent.goal,
    checked: {},
  })

  const manualChecked = manualState.goal === intent.goal ? manualState.checked : {}

  const toggleManualStep = (stepId: string) => {
    setManualState((prev) => {
      const currentMap = prev.goal === intent.goal ? prev.checked : {}
      return {
        goal: intent.goal,
        checked: {
          ...currentMap,
          [stepId]: !currentMap[stepId],
        },
      }
    })
  }

  const { data, loading, error } = useAsync<ResolvedRunbookStep[]>(async () => {
    const [deploys, metricEntries] = await Promise.all([
      dataService.getDeploys(),
      Promise.all(
        SERVICES.map(async (service) => {
          const [errorRate, latencyP95, volume] = await Promise.all([
            dataService.getMetric(service, 'errorRate'),
            dataService.getMetric(service, 'latencyP95'),
            dataService.getMetric(service, 'volume'),
          ])
          return [service, { errorRate, latencyP95, volume }] as const
        }),
      ),
    ])

    const metricsByService = Object.fromEntries(metricEntries) as Record<
      ServiceName,
      ServiceMetricSeries & { errorRate: MetricPoint[]; latencyP95: MetricPoint[]; volume: MetricPoint[] }
    >

    return resolveRunbookSteps({
      goal: intent.goal,
      intentService: intentService || undefined,
      deploys,
      metricsByService,
      replayNow,
    })
  }, [intent.goal, intentService, replayNow])

  const textSize =
    variant === 'comfortable'
      ? 'text-[0.9375rem]'
      : variant === 'compact'
        ? 'text-[0.8125rem]'
        : 'text-[0.9375rem]'
  const rowMinHeight = variant === 'touch' ? 'min-h-11' : ''
  const checkboxSize = variant === 'touch' ? 'h-5 w-5' : 'h-4 w-4'

  let content: React.ReactNode
  if (loading) {
    content = <p className={`${textSize} text-muted`}>Loading…</p>
  } else if (error || !data) {
    content = (
      <p className={`${textSize} text-sev-1`}>
        Could not load runbook steps{error ? `: ${error.message}` : '.'}
      </p>
    )
  } else if (data.length === 0) {
    content = (
      <p className={`${textSize} text-muted`}>
        No runbook steps are configured for this task.
      </p>
    )
  } else {
    const doneCount = data.filter((s) => s.doneFromData || Boolean(manualChecked[s.id])).length

    content = (
      <div className="flex flex-col gap-3">
        <p className={`max-w-[78ch] font-bold text-ink tabular-nums ${textSize}`}>
          {doneCount} of {data.length} runbook {data.length === 1 ? 'step' : 'steps'} complete.
        </p>

        <ul aria-label="Runbook checklist" className="flex flex-col divide-y divide-rule">
          {data.map((step, idx) => {
            const isChecked = step.doneFromData || Boolean(manualChecked[step.id])
            return (
              <li key={step.id} className="py-1">
                <label
                  className={`flex cursor-pointer ${
                    narrow
                      ? 'flex-col items-start gap-1 py-1.5'
                      : 'items-center justify-between gap-3 py-1.5'
                  } ${rowMinHeight} ${step.doneFromData ? 'cursor-default' : ''}`}
                >
                  <span className="flex items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={isChecked}
                      disabled={step.doneFromData}
                      onChange={() => {
                        if (!step.doneFromData) toggleManualStep(step.id)
                      }}
                      className={`shrink-0 accent-morph ${checkboxSize}`}
                    />
                    <span
                      className={`${textSize} ${
                        isChecked ? 'text-muted line-through' : 'text-ink'
                      }`}
                    >
                      {density === 'compact' ? `${idx + 1}. ` : ''}
                      {step.label}
                    </span>
                  </span>

                  {step.doneFromData && step.evidenceText && (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-[4px] bg-mineral px-2 py-0.5 text-[0.75rem] tabular-nums text-morph">
                      <CheckCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      {step.evidenceText}
                    </span>
                  )}

                  {!step.doneFromData && density !== 'focus' && step.evidence && (
                    <span className="shrink-0 text-[0.75rem] text-muted">
                      Waiting for {step.evidence === 'rollback' ? 'rollback' : '15 min stability'}
                    </span>
                  )}
                </label>
              </li>
            )
          })}
        </ul>
      </div>
    )
  }

  return (
    <div ref={containerRef} className="w-full">
      {content}
    </div>
  )
}
