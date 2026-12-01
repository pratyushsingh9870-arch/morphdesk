import type {
  Alert,
  DataService,
  Deploy,
  LogEvent,
  MetricPoint,
  ServiceName,
  Transaction,
} from '../types'
import { DEFAULT_SEED, generateSeedData, type MetricName } from './seed'

/**
 * Checks whether an ISO timestamp falls within the inclusive [from, to] window.
 * Compares epoch milliseconds so differing timezone offsets (e.g. Z vs +05:30) match accurately.
 */
function isWithinRange(at: string, fromMs: number, toMs: number): boolean {
  if (Number.isNaN(fromMs) || Number.isNaN(toMs) || fromMs > toMs) {
    return false
  }
  const atMs = Date.parse(at)
  return atMs >= fromMs && atMs <= toMs
}

/**
 * Creates a local, in-memory DataService backed by deterministic seeded data.
 * Never performs network requests or reads wall-clock time.
 */
export function createMockDataService(seed: number = DEFAULT_SEED): DataService {
  const dataset = generateSeedData(seed)

  return {
    async getAlerts(): Promise<Alert[]> {
      return dataset.alerts.map((alert) => ({ ...alert }))
    },

    async getDeploys(service?: ServiceName): Promise<Deploy[]> {
      const items = service
        ? dataset.deploys.filter((deploy) => deploy.service === service)
        : dataset.deploys
      return items.map((deploy) => ({ ...deploy }))
    },

    async getLogs(service: ServiceName, from: string, to: string): Promise<LogEvent[]> {
      const fromMs = Date.parse(from)
      const toMs = Date.parse(to)
      return dataset.logs
        .filter(
          (log) => log.service === service && isWithinRange(log.at, fromMs, toMs),
        )
        .map((log) => ({ ...log }))
    },

    async getMetric(service: ServiceName, metric: MetricName): Promise<MetricPoint[]> {
      return dataset.metrics[service][metric].map((point) => ({ ...point }))
    },

    async getTransactions(from: string, to: string): Promise<Transaction[]> {
      const fromMs = Date.parse(from)
      const toMs = Date.parse(to)
      return dataset.transactions
        .filter((txn) => isWithinRange(txn.at, fromMs, toMs))
        .map((txn) => ({ ...txn }))
    },
  }
}
