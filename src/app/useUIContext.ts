import { useEffect, useState } from 'react'
import type { Device } from '../types'
import type { UIEnv } from './logic'

function deviceFromWidth(width: number): Device {
  if (width < 640) return 'phone'
  if (width < 1024) return 'tablet'
  return 'desktop'
}

function readEnvironment(): UIEnv {
  if (typeof window === 'undefined') {
    return {
      device: 'desktop',
      viewport: { w: 1440, h: 900 },
      pointer: 'fine',
      prefersReducedMotion: false,
    }
  }

  const pointerCoarse =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches
  const prefersReducedMotion =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches

  return {
    device: deviceFromWidth(window.innerWidth),
    viewport: { w: window.innerWidth, h: window.innerHeight },
    pointer: pointerCoarse ? 'coarse' : 'fine',
    prefersReducedMotion,
  }
}

export function useUIContext(): UIEnv {
  const [env, setEnv] = useState<UIEnv>(readEnvironment)

  useEffect(() => {
    if (typeof window === 'undefined') return

    const update = () => {
      const next = readEnvironment()
      // Only update state when device class, pointer, or reduced-motion changes,
      // preventing re-renders on every resize pixel within the same breakpoint.
      setEnv((prev) =>
        prev.device === next.device &&
        prev.pointer === next.pointer &&
        prev.prefersReducedMotion === next.prefersReducedMotion
          ? prev
          : next,
      )
    }

    const pointerQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(pointer: coarse)')
        : null
    const motionQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null

    window.addEventListener('resize', update)
    pointerQuery?.addEventListener('change', update)
    motionQuery?.addEventListener('change', update)

    return () => {
      window.removeEventListener('resize', update)
      pointerQuery?.removeEventListener('change', update)
      motionQuery?.removeEventListener('change', update)
    }
  }, [])

  return env
}
