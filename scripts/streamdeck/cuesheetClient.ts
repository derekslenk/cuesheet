// Typed, resilient HTTP client for the cuesheet API. Every call is non-throwing:
// on network error / timeout / non-2xx it returns a sane fallback and logs a warning
// (mirrors lib/supervisorClient.ts). Localhost calls bypass auth (middleware.ts).
import type { Slot, Stream, Team } from './types.js'

export type SceneName =
  | '1-Screen' | '2-Screen' | '4-Screen'
  | 'Starting' | 'BRB' | 'Ending' | 'Donor' | 'Resources' | 'Movies'
export type ActiveMap = Partial<Record<Slot, string | null>>

/** OBS Program + Preview scene names; preview is null outside Studio Mode. */
export interface SceneState {
  program: string | null
  preview: string | null
}

/** One row of the supervisor /health snapshot; streamId is the stream's obs_source_name. */
export interface StreamHealth {
  streamId: string
  status: string
}

export interface SetActiveResult {
  ok: boolean
  /** HTTP status, or 0 on network error / timeout. */
  status: number
}

export interface CuesheetClient {
  getActive(): Promise<ActiveMap | null>
  getStreams(): Promise<Stream[]>
  getTeams(): Promise<Team[]>
  setActive(slot: Slot, id: number): Promise<SetActiveResult>
  setScene(sceneName: SceneName): Promise<boolean>
  triggerTransition(): Promise<boolean>
  /** null when OBS or the webui is unreachable. */
  getScenes(): Promise<SceneState | null>
  /** null when the supervisor is unreachable (so the deck shows "unknown", not "all fine"). */
  getStreamHealth(): Promise<StreamHealth[] | null>
  /** In-place restart of one supervised stream, by numeric stream id. */
  restartStream(id: number): Promise<boolean>
}

export interface ClientDeps {
  baseUrl: string
  timeoutMs?: number
  /** Injectable for tests; defaults to global fetch (Node 22+). */
  fetchImpl?: typeof fetch
  log?: (msg: string) => void
}

interface RawResponse {
  status: number
  body: unknown
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null
const ok2xx = (status: number): boolean => status >= 200 && status < 300

/** Unwrap the `{ success, data }` envelope; tolerate the legacy bare shape. */
function unwrap<T>(body: unknown, fallback: T): T {
  if (isObj(body) && 'data' in body) {
    const data = (body as { data?: unknown }).data
    return (data ?? fallback) as T
  }
  return (body ?? fallback) as T
}

export function createClient(deps: ClientDeps): CuesheetClient {
  const { baseUrl, timeoutMs = 4000, fetchImpl = fetch, log = () => {} } = deps

  async function req(path: string, init?: RequestInit): Promise<RawResponse | null> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const res = await fetchImpl(`${baseUrl}${path}`, { ...init, signal: controller.signal })
      let body: unknown = null
      try {
        body = await res.json()
      } catch {
        // non-JSON or empty body is fine for action endpoints
      }
      return { status: res.status, body }
    } catch (err) {
      log(`[deck] ${init?.method ?? 'GET'} ${path} failed: ${err instanceof Error ? err.message : String(err)}`)
      return null
    } finally {
      clearTimeout(timer)
    }
  }

  const jsonPost = (payload: unknown): RequestInit => ({
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  })

  return {
    async getActive() {
      const r = await req('/api/getActive')
      if (!r || r.status >= 400) return null
      return unwrap<ActiveMap>(r.body, {})
    },

    async getStreams() {
      const r = await req('/api/streams')
      if (!r || r.status >= 400) return []
      const data = unwrap<Stream[]>(r.body, [])
      return Array.isArray(data) ? data : []
    },

    async getTeams() {
      const r = await req('/api/teams')
      if (!r || r.status >= 400) return []
      const data = unwrap<Team[]>(r.body, [])
      return Array.isArray(data) ? data : []
    },

    async setActive(slot, id) {
      const r = await req('/api/setActive', jsonPost({ screen: slot, id }))
      if (!r) return { ok: false, status: 0 }
      return { ok: ok2xx(r.status), status: r.status }
    },

    async setScene(sceneName) {
      const r = await req('/api/setScene', jsonPost({ sceneName }))
      return !!r && ok2xx(r.status)
    },

    async triggerTransition() {
      const r = await req('/api/triggerTransition', { method: 'POST' })
      return !!r && ok2xx(r.status)
    },

    async getScenes() {
      const r = await req('/api/getCurrentScene')
      if (!r || r.status >= 400) return null
      const data = unwrap<{ sceneName?: unknown; previewSceneName?: unknown }>(r.body, {})
      const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
      return { program: str(data.sceneName), preview: str(data.previewSceneName) }
    },

    async getStreamHealth() {
      const r = await req('/api/supervisor/health')
      if (!r || r.status >= 400 || !isObj(r.body) || r.body.reachable !== true) return null
      const rows = Array.isArray(r.body.streams) ? r.body.streams : []
      return rows
        .filter(isObj)
        .filter((s) => typeof s.streamId === 'string' && typeof s.status === 'string')
        .map((s) => ({ streamId: s.streamId as string, status: s.status as string }))
    },

    async restartStream(id) {
      const r = await req(`/api/supervisor/streams/${id}/restart`, { method: 'POST' })
      // The route answers 200 with restarted:false when the supervisor is unreachable
      // or the stream is no longer supervised; only restarted:true is a restart.
      return !!r && ok2xx(r.status) && isObj(r.body) && r.body.restarted === true
    },
  }
}
