import { planKeys, streamsForTeam, activeStreamName, slotStreamDown, escalatedStreamIds, type PlanData } from '../plan.js'
import { HOME_SLOT_KEYS, HOME_SCENE_KEYS, HOME_ACTION_KEYS, NAV, ITEM_KEYS, CAPACITY } from '../layout.js'
import { COLORS } from '../colors.js'
import { buildReverseIndex } from '../reverseLookup.js'
import type { DeckState } from '../stateMachine.js'
import type { Stream, Team } from '../types.js'

const mkStream = (over: Partial<Stream> & { id: number; name: string; team_id: number }): Stream => ({
  obs_source_name: '',
  url: '',
  team_name: null,
  group_name: null,
  ...over,
})

const teams: Team[] = [
  { team_id: 1, team_name: 'Jellyfish', group_name: 'Jellyfish' },
  { team_id: 2, team_name: 'Mango', group_name: null },
]
const streams: Stream[] = [
  mkStream({ id: 10, name: 'Palpatine', team_id: 1, team_name: 'Jellyfish', group_name: 'Jellyfish' }),
  mkStream({ id: 11, name: 'Vader', team_id: 1, team_name: 'Jellyfish', group_name: 'Jellyfish' }),
  mkStream({ id: 12, name: 'Shroud', team_id: 2, team_name: 'Mango', group_name: null }),
  mkStream({ id: 13, name: 'Gone', team_id: 2, team_name: 'Mango', group_name: null, disabled: 1 }),
]
const data: PlanData = {
  teams,
  streams,
  active: { large: 'jellyfish_palpatine_stream' },
  reverseIndex: buildReverseIndex(streams),
}

describe('helpers', () => {
  it('streamsForTeam excludes disabled and other teams', () => {
    expect(streamsForTeam(streams, 1).map((s) => s.name)).toEqual(['Palpatine', 'Vader'])
    expect(streamsForTeam(streams, 2).map((s) => s.name)).toEqual(['Shroud']) // Gone is disabled
  })
  it('activeStreamName resolves via the reverse index', () => {
    expect(activeStreamName('large', data)).toBe('Palpatine')
    expect(activeStreamName('left', data)).toBeNull()
  })
})

describe('home plan', () => {
  const plan = planKeys({ level: 'home', slot: null, teamId: null, page: 0 }, data)
  it('shows the occupied slot with the streamer name and plate color', () => {
    const k = plan.get(HOME_SLOT_KEYS.large)!
    expect(k.subtitle).toBe('Palpatine')
    expect(k.bg).toEqual(COLORS.plate)
    expect(k.accent).toEqual(COLORS.accent)
  })
  it('shows empty slots with a dash and the empty color', () => {
    const k = plan.get(HOME_SLOT_KEYS.left)!
    expect(k.subtitle).toBe('—')
    expect(k.bg).toEqual(COLORS.empty)
    expect(k.accent).toBeUndefined()
  })
  it('renders the global action keys', () => {
    expect(plan.get(HOME_SCENE_KEYS['1-Screen'].key)?.subtitle).toBe('1 SCR')
    expect(plan.get(HOME_SCENE_KEYS.Starting.key)?.subtitle).toBe('STARTING')
    expect(plan.get(HOME_ACTION_KEYS.goLive)?.subtitle).toBe('GO LIVE')
    expect(plan.get(HOME_ACTION_KEYS.refresh)?.subtitle).toBe('REFRESH')
  })
  it('without health or scene data: no outlines, plain scene keys, RESTART shows unknown', () => {
    expect(plan.get(HOME_SLOT_KEYS.large)?.border).toBeUndefined()
    expect(plan.get(HOME_SCENE_KEYS.BRB.key)?.bg).toEqual(COLORS.nav)
    expect(plan.get(HOME_ACTION_KEYS.restartCrashed)).toMatchObject({ subtitle: 'SUP ?', dim: true })
  })
})

describe('home plan: tally, health, restart', () => {
  const withSources = streams.map((s) => ({ ...s, obs_source_name: `src_${s.id}` }))
  const base: PlanData = {
    ...data,
    streams: withSources,
    active: { large: 'jellyfish_palpatine_stream', left: 'jellyfish_vader_stream' },
  }
  const home: DeckState = { level: 'home', slot: null, teamId: null, page: 0 }

  it('colours Program red and Preview green, and names the Preview on GO LIVE', () => {
    const plan = planKeys(home, { ...base, scenes: { program: '4-Screen', preview: 'BRB' } })
    expect(plan.get(HOME_SCENE_KEYS['4-Screen'].key)?.bg).toEqual(COLORS.program)
    expect(plan.get(HOME_SCENE_KEYS.BRB.key)?.bg).toEqual(COLORS.preview)
    expect(plan.get(HOME_SCENE_KEYS.Ending.key)?.bg).toEqual(COLORS.nav)
    expect(plan.get(HOME_ACTION_KEYS.goLive)?.title).toBe('BRB')
  })

  it('Program wins when Preview and Program are the same scene, and GO LIVE names nothing', () => {
    const plan = planKeys(home, { ...base, scenes: { program: 'BRB', preview: 'BRB' } })
    expect(plan.get(HOME_SCENE_KEYS.BRB.key)?.bg).toEqual(COLORS.program)
    expect(plan.get(HOME_ACTION_KEYS.goLive)?.title).toBeUndefined()
  })

  it('outlines a slot whose stream is not running, or not supervised at all', () => {
    const health = new Map([['src_10', 'running']]) // src_11 (Vader, left) missing
    const plan = planKeys(home, { ...base, health })
    expect(plan.get(HOME_SLOT_KEYS.large)?.border).toBeUndefined()
    expect(plan.get(HOME_SLOT_KEYS.left)?.border).toEqual(COLORS.error)
    expect(plan.get(HOME_SLOT_KEYS.right)?.border).toBeUndefined() // empty slot
    expect(slotStreamDown('left', { ...base, health: new Map([['src_11', 'escalated']]) })).toBe(true)
  })

  it('RESTART counts escalated streams and dims at zero', () => {
    const down = new Map([['src_10', 'escalated'], ['src_11', 'escalated'], ['src_12', 'running']])
    expect(planKeys(home, { ...base, health: down }).get(HOME_ACTION_KEYS.restartCrashed))
      .toMatchObject({ subtitle: '2 DOWN', bg: COLORS.error })
    expect(planKeys(home, { ...base, health: new Map([['src_10', 'running']]) })
      .get(HOME_ACTION_KEYS.restartCrashed)).toMatchObject({ subtitle: '0 DOWN', dim: true })
    expect(escalatedStreamIds(down)).toEqual(['src_10', 'src_11'])
  })
})

describe('teams plan', () => {
  const state: DeckState = { level: 'teams', slot: 'large', teamId: null, page: 0 }
  const plan = planKeys(state, data)
  it('lists teams on the item keys', () => {
    expect(plan.get(ITEM_KEYS[0])?.subtitle).toBe('Jellyfish')
    expect(plan.get(ITEM_KEYS[1])?.subtitle).toBe('Mango')
  })
  it('renders nav keys with PREV/NEXT dimmed on a single page', () => {
    expect(plan.get(NAV.BACK)?.subtitle).toBe('BACK')
    expect(plan.get(NAV.PREV)?.dim).toBe(true)
    expect(plan.get(NAV.NEXT)?.dim).toBe(true)
  })
})

describe('streamers plan', () => {
  it('lists only the selected team\'s enabled streamers', () => {
    const plan = planKeys({ level: 'streamers', slot: 'large', teamId: 1, page: 0 }, data)
    expect(plan.get(ITEM_KEYS[0])?.subtitle).toBe('Palpatine')
    expect(plan.get(ITEM_KEYS[1])?.subtitle).toBe('Vader')
    expect(plan.get(ITEM_KEYS[2])).toBeUndefined()
  })
})

describe('pagination in the plan', () => {
  const manyTeams: Team[] = Array.from({ length: 35 }, (_, i) => ({
    team_id: i + 1,
    team_name: `Team ${i + 1}`,
    group_name: null,
  }))
  const bigData: PlanData = { ...data, teams: manyTeams }

  it('page 0 fills all item keys and only NEXT is active', () => {
    const plan = planKeys({ level: 'teams', slot: 'large', teamId: null, page: 0 }, bigData)
    expect(plan.get(ITEM_KEYS[0])?.subtitle).toBe('Team 1')
    expect(plan.get(ITEM_KEYS[CAPACITY - 1])?.subtitle).toBe('Team 29')
    expect(plan.get(NAV.PREV)?.dim).toBe(true)
    expect(plan.get(NAV.NEXT)?.dim).toBe(false)
  })

  it('page 1 shows the remainder and only PREV is active', () => {
    const plan = planKeys({ level: 'teams', slot: 'large', teamId: null, page: 1 }, bigData)
    expect(plan.get(ITEM_KEYS[0])?.subtitle).toBe('Team 30')
    expect(plan.get(ITEM_KEYS[5])?.subtitle).toBe('Team 35')
    expect(plan.get(ITEM_KEYS[6])).toBeUndefined()
    expect(plan.get(NAV.PREV)?.dim).toBe(false)
    expect(plan.get(NAV.NEXT)?.dim).toBe(true)
  })
})

describe('sources plan', () => {
  const src = streams.map((s, i) => ({ ...s, obs_source_name: `src_${i}` }))
  const sources: DeckState = { level: 'sources', slot: null, teamId: null, page: 0 }

  it('home has a SOURCES key', () => {
    expect(planKeys({ level: 'home', slot: null, teamId: null, page: 0 }, data).get(HOME_ACTION_KEYS.sources)?.subtitle).toBe('SOURCES')
  })
  it('badges every stream by supervisor status, matching the webui streams page', () => {
    const health = new Map([['src_0', 'running'], ['src_1', 'escalated'], ['src_2', 'starting']])
    const plan = planKeys(sources, { ...data, streams: src, health })
    expect(plan.get(ITEM_KEYS[0])).toMatchObject({ title: '● LIVE', subtitle: 'Palpatine', bg: COLORS.preview })
    expect(plan.get(ITEM_KEYS[1])).toMatchObject({ title: '▲ CRASHED', subtitle: 'Vader', bg: COLORS.error })
    expect(plan.get(ITEM_KEYS[2])).toMatchObject({ title: '● LIVE', subtitle: 'Shroud' }) // any non-escalated status counts as running
    expect(plan.get(ITEM_KEYS[3])).toMatchObject({ title: '■ STOPPED', subtitle: 'Gone' }) // not supervised
    expect(plan.get(NAV.BACK)?.subtitle).toBe('BACK')
  })
  it('falls back to the DB disabled flag when the supervisor is unreachable', () => {
    const plan = planKeys(sources, { ...data, streams: src, health: null })
    expect(plan.get(ITEM_KEYS[0])?.title).toBe('? UNKNOWN')
    expect(plan.get(ITEM_KEYS[3])?.title).toBe('■ STOPPED')
  })
})
