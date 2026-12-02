import { useEffect, useRef, useState, type DependencyList } from 'react'

export interface AsyncState<T> {
  data: T | null
  loading: boolean
  error: Error | null
}

function serializeDeps(deps: DependencyList): string {
  try {
    return JSON.stringify(deps)
  } catch {
    return deps.map((d) => String(d)).join('|')
  }
}

function toError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err))
}

export function useAsync<T>(fn: () => Promise<T>, deps: DependencyList): AsyncState<T> {
  const fnRef = useRef(fn)
  const depsKey = serializeDeps(deps)

  const [state, setState] = useState<{
    settledKey: string | null
    data: T | null
    error: Error | null
  }>({
    settledKey: null,
    data: null,
    error: null,
  })

  useEffect(() => {
    fnRef.current = fn
  })

  useEffect(() => {
    let cancelled = false

    fnRef
      .current()
      .then((data) => {
        if (!cancelled) {
          setState({ settledKey: depsKey, data, error: null })
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setState({ settledKey: depsKey, data: null, error: toError(err) })
        }
      })

    return () => {
      cancelled = true
    }
  }, [depsKey])

  const settled = state.settledKey === depsKey
  return {
    data: settled ? state.data : null,
    loading: !settled,
    error: settled ? state.error : null,
  }
}
