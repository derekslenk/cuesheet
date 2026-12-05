// Pure "what does each key show" planner: given the navigation state + roster data,
// produce a Map<keyIndex, KeySpec>. No device, no canvas — fully unit-testable.
import {
  HOME_SLOT_KEYS,
  HOME_SCENE_KEYS,
  HOME_ACTION_KEYS,
  NAV,
  ITEM_KEYS,
  pageItems,
  pageCount,
} from './layout.js'
import { COLORS } from './colors.js'
import type { KeySpec } from './render.js'
import type { DeckState } from './stateMachine.js'
import type { ActiveMap, SceneName, SceneState } from './cuesheetClient.js'
import type { Slot, Stream, Team } from './types.js'

const SLOT_LABELS: Record<Slot, string> = {
  large: 'LARGE',
  left: 'LEFT',
  right: 'RIGHT',
  top_left: 'TOP L',
  top_right: 'TOP R',
  bottom_left: 'BOT L',
  bottom_right: 'BOT R',
}

export interface PlanData {
  teams: readonly Team[]
  streams: readonly Stream[]
  active: ActiveMap
  reverseIndex: Map<string, number>
  /** Supervisor status by obs_source_name; null/undefined = supervisor unknown or unreachable. */
  health?: Map<string, string> | null
  /** OBS Program/Preview; null/undefined = unknown. */
  scenes?: SceneState | null
}

/** The stream shown in a slot, via getActive -> reverse index. */
function activeStream(slot: Slot, data: PlanData): Stream | undefined {
  const group = data.active[slot]
  const id = group ? data.reverseIndex.get(group) : undefined
  return id == null ? undefined : data.streams.find((s) => s.id === id)
}

/** True when the supervisor is known and the slot's stream is not running (missing counts as down). */
export function slotStreamDown(slot: Slot, data: PlanData): boolean {
  const stream = activeStream(slot, data)
  if (!stream || !data.health) return false
  return data.health.get(stream.obs_source_name) !== 'running'
}

/** Supervised streams the crash-loop guard gave up on; these are what RESTART brings back. */
export function escalatedStreamIds(health: Map<string, string> | null | undefined): string[] {
  if (!health) return []
  return [...health].filter(([, status]) => status === 'escalated').map(([id]) => id)
}

export type SourceStatus = 'running' | 'escalated' | 'stopped' | 'unknown'

/** Same rule as the webui streams-page badge (app/(app)/streams/page.tsx statusOf). */
export function sourceStatus(stream: Stream, health: Map<string, string> | null | undefined): SourceStatus {
  if (!health) return stream.disabled ? 'stopped' : 'unknown'
  const s = health.get(stream.obs_source_name)
  if (s === 'escalated') return 'escalated'
  return s ? 'running' : 'stopped'
}

const SOURCE_BADGE: Record<SourceStatus, Pick<KeySpec, 'title' | 'bg' | 'dim'>> = {
  running: { title: '● LIVE', bg: COLORS.preview },
  escalated: { title: '▲ CRASHED', bg: COLORS.error },
  stopped: { title: '■ STOPPED', bg: COLORS.empty, dim: true },
  unknown: { title: '? UNKNOWN', bg: COLORS.unknown },
}

/** Enabled streams for a team, in roster order. */
export function streamsForTeam(streams: readonly Stream[], teamId: number): Stream[] {
  return streams.filter((s) => s.team_id === teamId && !s.disabled)
}

/** Resolve the streamer name currently shown in a slot (via getActive -> reverse index). */
export function activeStreamName(slot: Slot, data: PlanData): string | null {
  return activeStream(slot, data)?.name ?? null
}

function actionKey(label: string): KeySpec {
  return { subtitle: label, bg: COLORS.nav, fg: COLORS.navText }
}

/** Scene key with OBS tally colours: red on Program, green on Preview (Program wins). */
function sceneKey(scene: SceneName, label: string, scenes: SceneState | null | undefined): KeySpec {
  if (scenes?.program === scene) return { subtitle: label, bg: COLORS.program }
  if (scenes?.preview === scene) return { subtitle: label, bg: COLORS.preview }
  return actionKey(label)
}

function restartKey(health: Map<string, string> | null | undefined): KeySpec {
  if (!health) return { ...actionKey('SUP ?'), title: 'RESTART', dim: true }
  const n = escalatedStreamIds(health).length
  if (n === 0) return { ...actionKey('0 DOWN'), title: 'RESTART', dim: true }
  return { title: 'RESTART', subtitle: `${n} DOWN`, bg: COLORS.error }
}

/** Build the full key plan for the current state. Keys absent from the map are blanked. */
export function planKeys(state: DeckState, data: PlanData): Map<number, KeySpec> {
  const plan = new Map<number, KeySpec>()

  if (state.level === 'home') {
    for (const slot of Object.keys(HOME_SLOT_KEYS) as Slot[]) {
      const name = activeStreamName(slot, data)
      plan.set(HOME_SLOT_KEYS[slot], {
        title: SLOT_LABELS[slot],
        subtitle: name ?? '—',
        bg: name ? COLORS.plate : COLORS.empty,
        accent: name ? COLORS.accent : undefined,
        border: slotStreamDown(slot, data) ? COLORS.error : undefined,
      })
    }
    for (const scene of Object.keys(HOME_SCENE_KEYS) as SceneName[]) {
      const { key, label } = HOME_SCENE_KEYS[scene]
      plan.set(key, sceneKey(scene, label, data.scenes))
    }
    // GO LIVE names what it will cut to, when Preview differs from Program.
    const preview = data.scenes?.preview
    const cueing = preview && preview !== data.scenes?.program ? preview : undefined
    plan.set(HOME_ACTION_KEYS.goLive, { ...actionKey('GO LIVE'), title: cueing })
    plan.set(HOME_ACTION_KEYS.refresh, actionKey('REFRESH'))
    plan.set(HOME_ACTION_KEYS.restartCrashed, restartKey(data.health))
    plan.set(HOME_ACTION_KEYS.sources, actionKey('SOURCES'))
    return plan
  }

  if (state.level === 'sources') {
    pageItems(data.streams, state.page).forEach((stream, pos) => {
      plan.set(ITEM_KEYS[pos], { ...SOURCE_BADGE[sourceStatus(stream, data.health)], subtitle: stream.name })
    })
    setNav(plan, state.page, pageCount(data.streams.length))
    return plan
  }

  const labels: string[] =
    state.level === 'teams'
      ? data.teams.map((t) => t.team_name)
      : streamsForTeam(data.streams, state.teamId ?? -1).map((s) => s.name)

  const visible = pageItems(labels, state.page)
  visible.forEach((label, pos) => {
    plan.set(ITEM_KEYS[pos], { subtitle: label, bg: COLORS.plate, accent: COLORS.accent })
  })

  setNav(plan, state.page, pageCount(labels.length))
  return plan
}

function setNav(plan: Map<number, KeySpec>, page: number, pages: number): void {
  plan.set(NAV.BACK, actionKey('BACK'))
  plan.set(NAV.PREV, { ...actionKey('‹'), dim: page <= 0 })
  plan.set(NAV.NEXT, { ...actionKey('›'), dim: page >= pages - 1 })
}
