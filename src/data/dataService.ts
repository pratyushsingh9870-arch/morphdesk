import type { DataService } from '../types'
import { createMockDataService } from './mockDataService'

/**
 * Single data entry point for the MorphDesk UI.
 * Swap this binding later to connect a backend API without changing callers.
 */
export const dataService: DataService = createMockDataService()
