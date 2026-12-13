// Engine status helpers (t_6eeb0769 wiring law).
// The engine worker snapshot serves `last_heartbeat` as epoch SECONDS
// (float). Convert honestly for display; never guess the unit.

export interface EngineWorker {
  account?: string
  state?: string
  pid?: number | null
  last_heartbeat?: number | string | null
  orders_filled?: number
}

export function heartbeatAgeSeconds(worker?: EngineWorker | null): number | null {
  const hb = worker?.last_heartbeat
  if (hb == null) return null
  const seconds =
    typeof hb === 'number'
      ? hb
      : Number.isFinite(Date.parse(String(hb)))
        ? Date.parse(String(hb)) / 1000
        : Number(hb)
  if (!Number.isFinite(seconds)) return null
  return Math.max(0, Math.round(Date.now() / 1000 - seconds))
}
