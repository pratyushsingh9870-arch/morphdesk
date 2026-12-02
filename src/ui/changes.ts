// Pure layout diffing and concise summary for ChangeStrip.

export interface LayoutDiff {
  added: string[]
  removed: string[]
  movedUp: string[]
  movedDown: string[]
}

export function diffLayouts(
  prevIds: readonly string[] | null,
  nextIds: readonly string[],
): LayoutDiff {
  if (prevIds === null) {
    return { added: [], removed: [], movedUp: [], movedDown: [] }
  }

  const prevSet = new Set(prevIds)
  const nextSet = new Set(nextIds)

  const added = nextIds.filter((id) => !prevSet.has(id))
  const removed = prevIds.filter((id) => !nextSet.has(id))

  // Compare relative positions among shared items so pure additions/removals do
  // not falsely report surviving panels as having reordered.
  const sharedPrev = prevIds.filter((id) => nextSet.has(id))
  const sharedNext = nextIds.filter((id) => prevSet.has(id))
  const prevRank = new Map(sharedPrev.map((id, idx) => [id, idx]))

  const movedUp: string[] = []
  const movedDown: string[] = []

  sharedNext.forEach((id, nextIdx) => {
    const oldIdx = prevRank.get(id)!
    if (nextIdx < oldIdx) movedUp.push(id)
    else if (nextIdx > oldIdx) movedDown.push(id)
  })

  return { added, removed, movedUp, movedDown }
}

function formatCappedNames(names: readonly string[]): string {
  if (names.length === 0) return ''
  if (names.length === 1) return names[0]
  if (names.length === 2) return `${names[0]} and ${names[1]}`
  const remaining = names.length - 2
  return `${names[0]}, ${names[1]}, and ${remaining} more`
}

export function summarizeChange(
  diff: LayoutDiff,
  titleOf: (id: string) => string,
): string {
  const addedSentence =
    diff.added.length > 0 ? `Added ${formatCappedNames(diff.added.map(titleOf))}.` : ''

  const movedSentence =
    diff.movedUp.length > 0
      ? `${formatCappedNames(diff.movedUp.map(titleOf))} moved up.`
      : diff.movedDown.length > 0
        ? `${formatCappedNames(diff.movedDown.map(titleOf))} moved down.`
        : ''

  const removedCount = diff.removed.length
  const excludedSentence =
    removedCount > 0
      ? `${removedCount} ${removedCount === 1 ? 'panel' : 'panels'} left out (see Why this layout).`
      : ''

  // Keep the strip to at most two short sentences; when items are both added
  // and excluded, prefer those two over reporting relative moves.
  const sentences: string[] = []
  if (addedSentence) sentences.push(addedSentence)
  if (excludedSentence) sentences.push(excludedSentence)
  if (sentences.length < 2 && movedSentence) {
    if (addedSentence && !excludedSentence) sentences.push(movedSentence)
    else if (!addedSentence) sentences.unshift(movedSentence)
  }

  return sentences.join(' ')
}
