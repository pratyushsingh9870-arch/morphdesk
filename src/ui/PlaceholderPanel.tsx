interface PlaceholderPanelProps {
  score?: number
  isAnchor?: boolean
}

export function PlaceholderPanel({ isAnchor = false }: PlaceholderPanelProps) {
  if (isAnchor) {
    return (
      <p className="hidden truncate text-[0.8125rem] text-muted md:block">
        This view is being built. Its place here was decided by the layout engine.
      </p>
    )
  }

  return (
    <p className="max-w-[78ch] text-[0.9375rem] text-muted">
      This view is being built. Its place here was decided by the layout engine.
    </p>
  )
}
