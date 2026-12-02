import { useEffect, useRef, useState } from 'react'
import { DEFAULT_INTENT } from '../app/logic'
import { toIstIso } from '../app/clock'
import { loadAlerts, useAppStore } from '../app/store'
import { useComposition } from '../app/useComposition'
import { feedbackKey } from '../engine/score'
import { variantFor } from '../engine/compose'
import { ChangeStrip } from './ChangeStrip'
import { ClarificationChips } from './ClarificationChips'
import { IntentBar } from './IntentBar'
import { LayoutGrid } from './LayoutGrid'
import { PanelFrame } from './PanelFrame'
import { ReplayControl } from './ReplayControl'
import { StageNav } from './StageNav'
import { WhyPanel } from './WhyPanel'

export function AppShell() {
  const [whyOpen, setWhyOpen] = useState(false)
  const whyButtonRef = useRef<HTMLButtonElement>(null)

  const replayNow = useAppStore((s) => s.replayNow)
  const storedIntent = useAppStore((s) => s.intent)
  const pendingClarification = useAppStore((s) => s.pendingClarification)
  const pinnedKeys = useAppStore((s) => s.feedback.pinned)
  const hiddenKeys = useAppStore((s) => s.feedback.hidden)
  const lastAction = useAppStore((s) => s.lastAction)
  const actionSeq = useAppStore((s) => s.actionSeq)

  const submitText = useAppStore((s) => s.submitText)
  const chooseGoal = useAppStore((s) => s.chooseGoal)
  const dismissClarification = useAppStore((s) => s.dismissClarification)
  const setStage = useAppStore((s) => s.setStage)
  const goNext = useAppStore((s) => s.goNext)
  const goBack = useAppStore((s) => s.goBack)
  const togglePin = useAppStore((s) => s.togglePin)
  const toggleHide = useAppStore((s) => s.toggleHide)
  const resetFeedback = useAppStore((s) => s.resetFeedback)
  const setReplayNow = useAppStore((s) => s.setReplayNow)

  const { composition, context } = useComposition()

  useEffect(() => {
    void loadAlerts()
  }, [])

  const effectiveIntent = storedIntent ?? {
    ...DEFAULT_INTENT,
    timeRange: { from: DEFAULT_INTENT.timeRange.from, to: toIstIso(replayNow) },
  }
  const variant = variantFor(context)

  const anchorItem = composition.layout.items.find((item) =>
    item.reasons.some((r) => r.term === 'anchor'),
  )
  const gridItems = composition.layout.items.filter(
    (item) => !item.reasons.some((r) => r.term === 'anchor'),
  )
  const allShownIds = composition.layout.items.map((item) => item.id)

  const whyButtonHeight = variant === 'touch' ? 'min-h-11' : 'min-h-10'
  const showSideColumn = whyOpen && context.device !== 'phone'

  const goalPrefix = `${composition.goal}:`
  const goalHiddenCount = hiddenKeys.filter((k) => k.startsWith(goalPrefix)).length
  const goalPinnedCount = pinnedKeys.filter((k) => k.startsWith(goalPrefix)).length
  const hasAnyPinsOrHides = pinnedKeys.length > 0 || hiddenKeys.length > 0

  const handleCloseWhy = () => {
    setWhyOpen(false)
    if (context.device === 'phone') {
      window.setTimeout(() => whyButtonRef.current?.focus(), 0)
    }
  }

  return (
    <div
      className={
        showSideColumn
          ? 'min-h-screen bg-mineral text-ink sm:grid sm:grid-cols-[minmax(0,1fr)_360px]'
          : 'min-h-screen bg-mineral text-ink'
      }
    >
      <div className="min-w-0">
        <header className="border-b border-rule bg-surface">
          <div className="mx-auto flex max-w-7xl flex-col gap-2.5 px-4 py-3 sm:gap-4 sm:px-6 sm:py-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <h1 className="text-[1.75rem] font-bold leading-none tracking-tight text-ink">
                MorphDesk
              </h1>
              <button
                ref={whyButtonRef}
                type="button"
                aria-pressed={whyOpen}
                aria-expanded={whyOpen}
                aria-controls="why-panel"
                onClick={() => setWhyOpen((open) => !open)}
                className={`rounded-[6px] border px-3.5 py-2 text-[0.9375rem] font-bold ${whyButtonHeight} ${
                  whyOpen
                    ? 'border-morph bg-morph text-surface'
                    : 'border-morph bg-surface text-morph hover:bg-mineral'
                }`}
              >
                Why this layout
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:gap-4 lg:grid-cols-12 lg:items-start">
              <div className="lg:col-span-7">
                <IntentBar
                  intent={effectiveIntent}
                  hasTypedIntent={storedIntent !== null}
                  device={context.device}
                  urgency={context.urgency}
                  variant={variant}
                  onSubmit={submitText}
                />
              </div>
              <div className="lg:col-span-5">
                <ReplayControl
                  replayNow={replayNow}
                  variant={variant}
                  onSelect={setReplayNow}
                />
              </div>
            </div>
          </div>
        </header>

        <main className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-3 sm:gap-4 sm:px-6 sm:py-4">
          <ClarificationChips
            pending={pendingClarification}
            variant={variant}
            onChoose={chooseGoal}
            onCancel={dismissClarification}
          />

          {composition.layout.nav !== 'flow' && (
            <StageNav
              nav={composition.layout.nav}
              goal={composition.goal}
              stage={composition.stage}
              variant={variant}
              onSelectStage={setStage}
              onNext={goNext}
              onBack={goBack}
            />
          )}

          <ChangeStrip
            shownIds={allShownIds}
            lastAction={lastAction}
            actionSeq={actionSeq}
          />

          {(goalHiddenCount > 0 || goalPinnedCount > 0) && (
            <div className="flex flex-wrap items-center gap-2 text-[0.8125rem] text-muted">
              <span className="tabular-nums">
                You&apos;ve hidden {goalHiddenCount}{' '}
                {goalHiddenCount === 1 ? 'panel' : 'panels'} and pinned {goalPinnedCount} for this
                task.
              </span>
              <button
                type="button"
                onClick={resetFeedback}
                className={`rounded-[6px] border border-rule bg-surface px-2.5 py-0.5 text-[0.8125rem] font-bold text-morph hover:border-morph ${
                  variant === 'touch' ? 'min-h-11' : 'min-h-7'
                }`}
              >
                Reset
              </button>
            </div>
          )}

          {anchorItem && (
            <PanelFrame
              item={anchorItem}
              density={composition.layout.density}
              intent={effectiveIntent}
              replayNow={replayNow}
              urgency={context.urgency}
              isPinned={pinnedKeys.includes(feedbackKey(effectiveIntent.goal, anchorItem.id))}
              onTogglePin={togglePin}
              onToggleHide={toggleHide}
            />
          )}

          <LayoutGrid
            items={gridItems}
            density={composition.layout.density}
            intent={effectiveIntent}
            replayNow={replayNow}
            context={context}
            pinnedKeys={pinnedKeys}
            onTogglePin={togglePin}
            onToggleHide={toggleHide}
          />

          {composition.layout.nav === 'flow' && (
            <StageNav
              nav={composition.layout.nav}
              goal={composition.goal}
              stage={composition.stage}
              variant={variant}
              onSelectStage={setStage}
              onNext={goNext}
              onBack={goBack}
            />
          )}
        </main>
      </div>

      <WhyPanel
        isOpen={whyOpen}
        composition={composition}
        device={context.device}
        variant={variant}
        hasAnyPinsOrHides={hasAnyPinsOrHides}
        onResetFeedback={resetFeedback}
        onClose={handleCloseWhy}
      />
    </div>
  )
}
