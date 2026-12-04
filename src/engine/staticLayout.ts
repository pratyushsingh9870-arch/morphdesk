import type { ComponentManifest, LayoutSpec, PlacedItem, UIContext } from '../types'
import { variantFor } from './compose'

/**
 * Static baseline dashboard: places every component in fixed registry order
 * using its manifest size, with no scoring, anchor banner, pins, or hides.
 */
export function staticLayout(
  manifests: readonly ComponentManifest[],
  context: UIContext,
): LayoutSpec {
  const preferredVariant = variantFor(context)

  const items: PlacedItem[] = manifests.map((manifest) => {
    const size = manifest.sizes[context.device]
    const variant = manifest.variants.includes(preferredVariant)
      ? preferredVariant
      : manifest.variants[0]

    return {
      id: manifest.id,
      region: 'secondary',
      cols: size.cols,
      rows: size.rows,
      variant,
      score: 0,
      reasons: [],
    }
  })

  return {
    nav: 'stepper',
    density: 'comfortable',
    items,
    hidden: [],
  }
}
