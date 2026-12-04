import { describe, expect, it } from 'vitest'
import { diffLayouts, summarizeChange } from './changes'

const TITLES: Record<string, string> = {
  'incident-summary': 'Incident summary',
  'failed-txn-table': 'Failed transactions',
  'failure-breakdown': 'Failures by gateway and error code',
  'correlation-hints': 'Possible correlations',
  'related-logs': 'Related logs',
  'alert-feed': 'Alerts',
  'error-rate-chart': 'Error rate',
}

const titleOf = (id: string) => TITLES[id] ?? id

describe('diffLayouts and summarizeChange', () => {
  it('returns an empty diff and empty summary when prevIds is null', () => {
    const diff = diffLayouts(null, ['incident-summary', 'failed-txn-table'])
    expect(diff).toEqual({ added: [], removed: [], movedUp: [], movedDown: [] })
    expect(summarizeChange(diff, titleOf)).toBe('')
  })

  it('returns an empty diff and empty summary when nothing changed', () => {
    const ids = ['incident-summary', 'failed-txn-table', 'alert-feed']
    const diff = diffLayouts(ids, [...ids])
    expect(diff).toEqual({ added: [], removed: [], movedUp: [], movedDown: [] })
    expect(summarizeChange(diff, titleOf)).toBe('')
  })

  it('detects added items and caps named additions at 2 plus "and N more"', () => {
    const two = diffLayouts(
      ['incident-summary', 'failed-txn-table'],
      ['incident-summary', 'failed-txn-table', 'correlation-hints', 'related-logs'],
    )
    expect(two).toEqual({
      added: ['correlation-hints', 'related-logs'],
      removed: [],
      movedUp: [],
      movedDown: [],
    })
    expect(summarizeChange(two, titleOf)).toBe('Added Possible correlations and Related logs.')

    const three = diffLayouts(
      ['incident-summary'],
      ['incident-summary', 'correlation-hints', 'related-logs', 'error-rate-chart'],
    )
    expect(summarizeChange(three, titleOf)).toBe(
      'Added Possible correlations, Related logs, and 1 more.',
    )
  })

  it('reports 1 removed item as a count pointing to the Why panel', () => {
    const diff = diffLayouts(
      ['incident-summary', 'failed-txn-table', 'alert-feed'],
      ['incident-summary', 'failed-txn-table'],
    )
    expect(diff).toEqual({
      added: [],
      removed: ['alert-feed'],
      movedUp: [],
      movedDown: [],
    })
    expect(summarizeChange(diff, titleOf)).toBe('1 panel left out (see Why this layout).')
  })

  it('reports multiple removed items as a count', () => {
    const diff = diffLayouts(
      ['incident-summary', 'alert-feed', 'error-rate-chart'],
      ['incident-summary'],
    )
    expect(summarizeChange(diff, titleOf)).toBe('2 panels left out (see Why this layout).')
  })

  it('detects reordered items without false moves on pure add/remove and caps moves at 2 names', () => {
    const diff = diffLayouts(
      ['incident-summary', 'failed-txn-table', 'failure-breakdown'],
      ['incident-summary', 'failure-breakdown', 'failed-txn-table'],
    )
    expect(diff).toEqual({
      added: [],
      removed: [],
      movedUp: ['failure-breakdown'],
      movedDown: ['failed-txn-table'],
    })
    expect(summarizeChange(diff, titleOf)).toBe('Failures by gateway and error code moved up.')

    const manyMoves = diffLayouts(
      ['incident-summary', 'alert-feed', 'correlation-hints', 'related-logs'],
      ['alert-feed', 'correlation-hints', 'related-logs', 'incident-summary'],
    )
    expect(summarizeChange(manyMoves, titleOf)).toBe(
      'Alerts, Possible correlations, and 1 more moved up.',
    )
  })

  it('keeps combined changes to at most two short sentences', () => {
    const diff = diffLayouts(
      ['incident-summary', 'failed-txn-table', 'failure-breakdown', 'alert-feed'],
      ['incident-summary', 'failure-breakdown', 'correlation-hints', 'related-logs'],
    )
    expect(diff).toEqual({
      added: ['correlation-hints', 'related-logs'],
      removed: ['failed-txn-table', 'alert-feed'],
      movedUp: [],
      movedDown: [],
    })
    expect(summarizeChange(diff, titleOf)).toBe(
      'Added Possible correlations and Related logs. 2 panels left out (see Why this layout).',
    )

    const allThree = diffLayouts(
      ['incident-summary', 'failed-txn-table', 'failure-breakdown', 'alert-feed'],
      ['failure-breakdown', 'incident-summary', 'correlation-hints'],
    )
    expect(summarizeChange(allThree, titleOf)).toBe(
      'Added Possible correlations. 2 panels left out (see Why this layout).',
    )
  })

  it('is deterministic and handles empty nextIds', () => {
    const first = diffLayouts(['incident-summary', 'alert-feed'], [])
    const second = diffLayouts(['incident-summary', 'alert-feed'], [])
    expect(second).toEqual(first)
    expect(first).toEqual({
      added: [],
      removed: ['incident-summary', 'alert-feed'],
      movedUp: [],
      movedDown: [],
    })
    expect(summarizeChange(first, titleOf)).toBe('2 panels left out (see Why this layout).')
  })

  it('produces a concise two-sentence device-switch summary when device simulation changes panel count', () => {
    const desktopIds = [
      'incident-summary',
      'failure-breakdown',
      'failed-txn-table',
      'error-rate-chart',
      'correlation-hints',
      'deploy-timeline',
    ]
    const phoneIds = ['incident-summary', 'failed-txn-table', 'failure-breakdown']
    const diff = diffLayouts(desktopIds, phoneIds)

    const summary = summarizeChange(diff, titleOf, {
      action: 'simulated:device:phone',
      device: 'phone',
      prevCount: desktopIds.length,
      nextCount: phoneIds.length,
    })

    expect(summary).toBe(
      'Switched to phone. Showing 3 panels instead of 6; Failed transactions moved up.',
    )
  })
})
