import { useEffect, useRef, useState, type RefObject } from 'react'

export const NARROW_PANEL_PX = 480

export function isNarrowPanel(width: number): boolean {
  return width < NARROW_PANEL_PX
}

export function useContainerWidth(): [RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement | null>(null)
  const [width, setWidth] = useState<number>(Number.POSITIVE_INFINITY)

  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return
    const el = ref.current
    if (!el) return

    const observer = new ResizeObserver((entries) => {
      const next = entries[0]?.contentRect.width
      if (typeof next !== 'number' || !Number.isFinite(next)) return
      setWidth((prev) => (isNarrowPanel(prev) === isNarrowPanel(next) ? prev : next))
    })

    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  return [ref, width]
}
