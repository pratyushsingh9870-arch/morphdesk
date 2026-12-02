import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import type { LayoutSpec, PlacedItem, StructuredIntent, UIContext } from '../types'
import { RAIL_COLUMNS } from '../engine/compose'
import { feedbackKey } from '../engine/score'
import { PanelFrame } from './PanelFrame'

interface LayoutGridProps {
  items: readonly PlacedItem[]
  density: LayoutSpec['density']
  intent: StructuredIntent
  replayNow: number
  context: UIContext
  pinnedKeys: readonly string[]
  onTogglePin: (id: string) => void
  onToggleHide: (id: string) => void
}

const GRID_CLASS_BY_DEVICE: Record<UIContext['device'], string> = {
  desktop: 'grid-cols-12',
  tablet: 'grid-cols-8',
  phone: 'grid-cols-4',
}

function computeGridPlacements(
  items: readonly PlacedItem[],
  device: UIContext['device'],
): { item: PlacedItem; style: CSSProperties }[] {
  const hasRail = device === 'desktop' && items.some((i) => i.region === 'rail')
  let nextRailRow = 1
  const out: { item: PlacedItem; style: CSSProperties }[] = []

  for (const item of items) {
    const style: CSSProperties = {}
    if (device === 'desktop' && hasRail && item.region === 'rail') {
      style.gridColumn = `10 / span ${RAIL_COLUMNS}`
      style.gridRow = `${nextRailRow} / span ${item.rows}`
      nextRailRow += item.rows
    } else {
      style.gridColumn = `span ${item.cols} / span ${item.cols}`
      style.gridRow = `span ${item.rows} / span ${item.rows}`
    }
    out.push({ item, style })
  }

  return out
}

export function LayoutGrid({
  items,
  density,
  intent,
  replayNow,
  context,
  pinnedKeys,
  onTogglePin,
  onToggleHide,
}: LayoutGridProps) {
  const reducedMotion = context.a11y.reducedMotion
  const prevIdsRef = useRef<Set<string> | null>(null)
  const [pulsingIds, setPulsingIds] = useState<Set<string>>(() => new Set())
  const itemKey = items.map((i) => i.id).join('|')

  useEffect(() => {
    const prev = prevIdsRef.current
    const currentSet = new Set(items.map((i) => i.id))
    prevIdsRef.current = currentSet

    if (prev === null || reducedMotion) return

    const newlyAdded = items.map((i) => i.id).filter((id) => !prev.has(id))
    if (newlyAdded.length === 0) return

    const startTimer = window.setTimeout(() => {
      setPulsingIds(new Set(newlyAdded))
    }, 0)

    const clearTimer = window.setTimeout(() => {
      setPulsingIds(new Set())
    }, 620)

    return () => {
      window.clearTimeout(startTimer)
      window.clearTimeout(clearTimer)
    }
  }, [itemKey, items, reducedMotion])

  const pinnedSet = new Set(pinnedKeys)
  const itemPlacements = computeGridPlacements(items, context.device)

  return (
    <div
      className={`grid auto-rows-[minmax(140px,auto)] gap-4 ${GRID_CLASS_BY_DEVICE[context.device]}`}
    >
      <AnimatePresence initial={false}>
        {itemPlacements.map(({ item, style }) => {
          const isPinned = pinnedSet.has(feedbackKey(intent.goal, item.id))
          const isPulsing = !reducedMotion && pulsingIds.has(item.id)

          return (
            <motion.div
              key={item.id}
              style={style}
              layout={!reducedMotion}
              initial={reducedMotion ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={reducedMotion ? undefined : { opacity: 0 }}
              transition={{ duration: reducedMotion ? 0 : 0.22, ease: 'easeOut' }}
              className={isPulsing ? 'morph-added-pulse rounded-[10px]' : undefined}
            >
              <PanelFrame
                item={item}
                density={density}
                intent={intent}
                replayNow={replayNow}
                urgency={context.urgency}
                isPinned={isPinned}
                onTogglePin={onTogglePin}
                onToggleHide={onToggleHide}
              />
            </motion.div>
          )
        })}
      </AnimatePresence>
    </div>
  )
}
