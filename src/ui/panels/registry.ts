import type { ComponentType } from 'react'
import type { PanelProps } from './types'

// Real panel implementations are registered here in Task C; missing entries
// render PlaceholderPanel.
export const PANEL_COMPONENTS: Partial<Record<string, ComponentType<PanelProps>>> = {}
