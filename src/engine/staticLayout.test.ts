import { describe, expect, it } from 'vitest'
import type { Device, Stage, UIContext, Urgency } from '../types'
import { GOALS, MANIFESTS, STAGES } from '../registry/manifests'
import { staticLayout } from './staticLayout'

function makeContext(overrides: Partial<UIContext> = {}): UIContext {
  return {
    device: 'desktop',
    viewport: { w: 1440, h: 900 },
    pointer: 'fine',
    urgency: 2,
    stage: 'triage',
    a11y: { largeText: false, reducedMotion: false, keyboardOnly: false },
    ...overrides,
  }
}

describe('staticLayout', () => {
  it('contains all 15 component ids in exact registry order for every device, urgency and stage', () => {
    const expectedIds = MANIFESTS.map((m) => m.id)
    const devices: Device[] = ['desktop', 'tablet', 'phone']
    const urgencies: Urgency[] = [1, 2, 3, 4]

    for (const device of devices) {
      for (const urgency of urgencies) {
        for (const stage of STAGES) {
          const layout = staticLayout(MANIFESTS, makeContext({ device, urgency, stage }))
          expect(layout.items.map((item) => item.id)).toEqual(expectedIds)
          expect(layout.hidden).toEqual([])
        }
      }
    }
  })

  it('uses fixed manifest sizes with no anchor, no rail, no scoring and no intent dependence', () => {
    const expectedIds = MANIFESTS.map((m) => m.id)
    const desktopTriage = staticLayout(MANIFESTS, makeContext({ device: 'desktop', urgency: 1, stage: 'triage' }))
    const desktopVerify = staticLayout(MANIFESTS, makeContext({ device: 'desktop', urgency: 4, stage: 'verify' }))

    expect(desktopTriage).toEqual(desktopVerify)
    expect(desktopTriage.nav).toBe('stepper')
    expect(desktopTriage.density).toBe('comfortable')

    for (let i = 0; i < MANIFESTS.length; i++) {
      const manifest = MANIFESTS[i]
      const item = desktopTriage.items[i]
      expect(item.id).toBe(expectedIds[i])
      expect(item.region).toBe('secondary')
      expect(item.cols).toBe(manifest.sizes.desktop.cols)
      expect(item.rows).toBe(manifest.sizes.desktop.rows)
      expect(item.score).toBe(0)
      expect(item.reasons).toEqual([])
    }

    // Confirm GOALS constant covers all 5 goals independently of staticLayout.
    expect(GOALS).toHaveLength(5)
    for (const stage of ['triage', 'diagnose', 'mitigate', 'verify'] satisfies Stage[]) {
      const layout = staticLayout(MANIFESTS, makeContext({ device: 'tablet', stage }))
      expect(layout.items.map((item) => item.id)).toEqual(expectedIds)
      layout.items.forEach((item, idx) => {
        expect(item.cols).toBe(MANIFESTS[idx].sizes.tablet.cols)
        expect(item.rows).toBe(MANIFESTS[idx].sizes.tablet.rows)
      })
    }
  })
})
