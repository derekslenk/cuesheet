import { makeObsScenes, obsNames } from '../obsScenes';
import { fakeObs, type FakeObs } from '../testing/fakeObs';
import { SOURCE_SWITCHER_NAMES } from '../constants';
import { relayUdpUrl } from '../relayPort';
import { buildTeamTextSettings } from '../labelLayout';

const row = { id: 42, name: 'Alice', url: 'https://twitch.tv/alice', team_name: 'Red Team', group_name: null };
const names = obsNames(row);

// Everything a test can observe: scenes with their items, inputs with their state.
const state = (obs: FakeObs) => JSON.parse(JSON.stringify({ scenes: [...obs.scenes], inputs: [...obs.inputs] }));
const items = (obs: FakeObs, scene: string) => obs.scenes.get(scene)!.items.map((i) => [i.sourceName, i.locked]);
const switcherValues = (obs: FakeObs, switcher: string) =>
  (obs.inputs.get(switcher)!.settings.sources as { value: string }[]).map((s) => s.value);

// True when some console.error call mentions `text` in any argument.
const logged = (text: string) =>
  (console.error as jest.Mock).mock.calls.some((args) => args.map(String).join(' ').includes(text));

const ENV = ['LABEL_RENDERER', 'STREAM_USE_FFMPEG'] as const;
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  jest.restoreAllMocks();
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

function setup(renderer: 'html' | 'obs') {
  process.env.LABEL_RENDERER = renderer;
  const obs = fakeObs({ switchers: true });
  return { obs, scenes: makeObsScenes(obs.call) };
}

describe('ensureTeam', () => {
  it('returns the team scene uuid and creates no team text under the html renderer', async () => {
    const { obs, scenes } = setup('html');
    const { teamSceneUuid } = await scenes.ensureTeam(row);
    expect(teamSceneUuid).toBe(obs.scenes.get('Red Team')!.uuid);
    expect(obs.inputs.has(names.teamText)).toBe(false);
  });

  it('creates the styled team text in the team scene under the native renderer, once', async () => {
    const { obs, scenes } = setup('obs');
    const first = await scenes.ensureTeam(row);
    const second = await scenes.ensureTeam(row);
    expect(second).toEqual(first);
    expect(obs.inputs.get(names.teamText)!.settings).toEqual(buildTeamTextSettings('Red Team'));
    expect(items(obs, 'Red Team')).toEqual([[names.teamText, false]]);
  });
});

describe('ensureStream', () => {
  it('builds team scene, stream scene, muted stream input, html label, nesting and one entry per switcher', async () => {
    const { obs, scenes } = setup('html');
    const result = await scenes.ensureStream(row);

    expect(result).toEqual({ teamSceneUuid: obs.scenes.get('Red Team')!.uuid, inputUrl: relayUdpUrl(42) });
    expect([...obs.scenes.keys()]).toEqual(['Red Team', names.streamScene]);
    expect(items(obs, names.streamScene)).toEqual([[names.streamInput, true], [names.labelInputs.html, true]]);
    expect(items(obs, 'Red Team')).toEqual([[names.streamScene, false]]);
    expect(obs.inputs.get(names.streamInput)).toMatchObject({ kind: 'ffmpeg_source', muted: true, settings: { input: relayUdpUrl(42) } });
    expect(obs.inputs.get(names.labelInputs.html)).toMatchObject({ kind: 'browser_source', muted: true });
    expect(obs.inputs.has(names.teamText)).toBe(false);
    for (const ss of SOURCE_SWITCHER_NAMES) expect(switcherValues(obs, ss)).toEqual([names.streamScene]);

    // Switcher registration is the last step.
    const tail = obs.log.slice(-SOURCE_SWITCHER_NAMES.length);
    expect(tail.map((l) => [l.request, l.args.inputName])).toEqual(SOURCE_SWITCHER_NAMES.map((ss) => ['SetInputSettings', ss]));
  });

  it('builds the native five-input label under the obs renderer', async () => {
    const { obs, scenes } = setup('obs');
    await scenes.ensureStream(row);

    const { teamBg, nameTextBg, accent, nameText } = names.labelInputs;
    expect(items(obs, names.streamScene)).toEqual([
      [names.streamInput, true],
      [teamBg, true],
      [nameTextBg, true],
      [accent, true],
      [names.teamText, true],
      [nameText, true],
    ]);
    expect(obs.inputs.get(nameText)!.settings.text).toBe('Alice');
    expect(obs.inputs.has(names.labelInputs.html)).toBe(false);
    for (const ss of SOURCE_SWITCHER_NAMES) expect(switcherValues(obs, ss)).toEqual([names.streamScene]);
  });

  it('uses a browser source at the upstream url when the ffmpeg toggle is off', async () => {
    const { obs, scenes } = setup('html');
    process.env.STREAM_USE_FFMPEG = 'false';
    const { inputUrl } = await scenes.ensureStream(row);
    expect(inputUrl).toBe(row.url);
    expect(obs.inputs.get(names.streamInput)).toMatchObject({ kind: 'browser_source', settings: { url: row.url } });
  });

  it.each(['html', 'obs'] as const)('replaces an existing input of the other kind after the ffmpeg toggle flips (%s), keeping it under the label', async (renderer) => {
    const { obs, scenes } = setup(renderer);
    process.env.STREAM_USE_FFMPEG = 'false';
    await scenes.ensureStream(row);
    delete process.env.STREAM_USE_FFMPEG;

    await scenes.ensureStream(row);

    expect(obs.inputs.get(names.streamInput)).toMatchObject({
      kind: 'ffmpeg_source', muted: true, settings: { input: relayUdpUrl(row.id) },
    });
    expect(items(obs, names.streamScene).filter(([n]) => n === names.streamInput)).toHaveLength(1);
    expect(items(obs, names.streamScene)[0][0]).toBe(names.streamInput);
  });

  it('logs a failed label transform and still nests and registers the stream', async () => {
    const { obs, scenes } = setup('html');
    obs.failOn('SetSceneItemTransform', (a) => a.sceneName === names.streamScene && a.sceneItemTransform.boundsType === undefined, 500);

    await expect(scenes.ensureStream(row)).resolves.toBeDefined();
    expect(logged('position label')).toBe(true);
    expect(switcherValues(obs, 'ss_large')).toEqual([names.streamScene]);
  });

  it.each(['html', 'obs'] as const)('is idempotent under the %s renderer: a second call adds nothing', async (renderer) => {
    const { obs, scenes } = setup(renderer);
    await scenes.ensureStream(row);
    const before = state(obs);
    const logLength = obs.log.length;

    await scenes.ensureStream(row);

    expect(state(obs)).toEqual(before);
    const second = obs.log.slice(logLength);
    expect(second.filter((l) => l.request.startsWith('Create'))).toEqual([]);
    expect(second).toEqual(expect.arrayContaining([
      expect.objectContaining({ request: 'SetInputSettings', args: expect.objectContaining({ inputName: names.streamInput }) }),
      expect.objectContaining({ request: 'SetInputMute', args: { inputName: names.streamInput, inputMuted: true } }),
    ]));
  });

  it('throws without a row id under the html renderer', async () => {
    const { scenes } = setup('html');
    process.env.STREAM_USE_FFMPEG = 'false';
    await expect(scenes.ensureStream({ ...row, id: undefined as unknown as number })).rejects.toThrow(/streamId/);
  });

  it('logs nesting and per-switcher failures instead of throwing', async () => {
    const { obs, scenes } = setup('html');
    obs.failOn('CreateSceneItem', (a) => a.sceneName === 'Red Team', 500);
    obs.failOn('SetInputSettings', (a) => a.inputName === 'ss_left', 207);

    await expect(scenes.ensureStream(row)).resolves.toBeDefined();
    expect(logged(`team scene: ${names.streamScene}`)).toBe(true);
    expect(logged('ss_left')).toBe(true);
    expect(switcherValues(obs, 'ss_left')).toEqual([]);
    expect(switcherValues(obs, 'ss_right')).toEqual([names.streamScene]);
  });

  it('re-mutes and re-points an existing input even when its fill transform fails', async () => {
    const { obs, scenes } = setup('html');
    await scenes.ensureStream(row);
    obs.inputs.get(names.streamInput)!.muted = false;
    const inputItem = obs.scenes.get(names.streamScene)!.items.find((i) => i.sourceName === names.streamInput)!;
    obs.failOn('SetSceneItemTransform', (a) => a.sceneItemId === inputItem.sceneItemId, 500);

    await scenes.ensureStream(row);
    expect(obs.inputs.get(names.streamInput)!.muted).toBe(true);
    expect(logged('fill')).toBe(true);
  });

  it('mutes a new stream input before anything else can fail, and logs a failed fill', async () => {
    const { obs, scenes } = setup('html');
    obs.failOn('SetSceneItemTransform', (a) => a.sceneName === names.streamScene && a.sceneItemTransform.boundsWidth === 1920, 500);
    await expect(scenes.ensureStream(row)).resolves.toBeDefined();
    expect(obs.inputs.get(names.streamInput)!.muted).toBe(true);
    expect(logged('fill')).toBe(true);
  });

  it('keeps an existing input muted and throws when its settings cannot be re-applied', async () => {
    const { obs, scenes } = setup('html');
    await scenes.ensureStream(row);
    obs.inputs.get(names.streamInput)!.muted = false;
    obs.failOn('SetInputSettings', (a) => a.inputName === names.streamInput, 500);

    await expect(scenes.ensureStream(row)).rejects.toMatchObject({ code: 500 });
    expect(obs.inputs.get(names.streamInput)!.muted).toBe(true);
  });

  it('appends a second stream of the same team to every switcher and the team scene', async () => {
    const { obs, scenes } = setup('html');
    const bob = { ...row, id: 43, name: 'Bob' };
    await scenes.ensureStream(row);
    await scenes.ensureStream(bob);

    const both = [names.streamScene, obsNames(bob).streamScene];
    expect([...obs.scenes.keys()].filter((s) => s === 'Red Team')).toHaveLength(1);
    expect(items(obs, 'Red Team').map(([source]) => source)).toEqual(both);
    for (const ss of SOURCE_SWITCHER_NAMES) expect(switcherValues(obs, ss)).toEqual(both);
  });

  it('nests the stream scene at 1600x900 and repairs a transform that failed earlier', async () => {
    const { obs, scenes } = setup('html');
    obs.failOn('SetSceneItemTransform', (a) => a.sceneName === 'Red Team' && obs.log.filter((l) => l.request === 'SetSceneItemTransform' && l.args.sceneName === 'Red Team').length === 1, 500);
    await scenes.ensureStream(row);
    expect(obs.scenes.get('Red Team')!.items[0].transform).toEqual({});

    await scenes.ensureStream(row);
    expect(obs.scenes.get('Red Team')!.items).toHaveLength(1);
    expect(obs.scenes.get('Red Team')!.items[0].transform).toMatchObject({
      boundsType: 'OBS_BOUNDS_SCALE_INNER', boundsWidth: 1600, boundsHeight: 900,
    });
  });

  it('gives a surviving input exactly one locked item when its stream scene was removed by hand', async () => {
    const { obs, scenes } = setup('html');
    await scenes.ensureStream(row);
    await (obs.call as unknown as (r: string, a: object) => Promise<unknown>)('RemoveScene', { sceneName: names.streamScene });

    await scenes.ensureStream(row);
    expect(items(obs, names.streamScene)).toEqual([[names.streamInput, true], [names.labelInputs.html, true]]);
    expect(items(obs, 'Red Team')).toEqual([[names.streamScene, false]]);
  });

  it('tolerates a stream scene created concurrently between the read and the create', async () => {
    const { obs, scenes } = setup('html');
    obs.failOn('CreateScene', (a) => {
      if (a.sceneName !== names.streamScene || obs.scenes.has(names.streamScene)) return false;
      obs.scenes.set(names.streamScene, { uuid: 'other-writer', items: [] });
      return true;
    }, 601);
    await expect(scenes.ensureStream(row)).resolves.toBeDefined();
    expect(obs.scenes.get(names.streamScene)!.uuid).toBe('other-writer');
  });

  it.each(['html', 'obs'] as const)('survives two concurrent ensures of one stream (%s renderer)', async (renderer) => {
    const { obs, scenes } = setup(renderer);
    await Promise.all([scenes.ensureStream(row), scenes.ensureStream(row), scenes.ensureTeam(row)]);
    expect(obs.inputs.get(names.streamInput)).toMatchObject({ muted: true, settings: { input: relayUdpUrl(42) } });
    expect(items(obs, names.streamScene)[0]).toEqual([names.streamInput, true]);
  });

  it.each(['html', 'obs'] as const)('leaves one item per source when two ensures repair a hand-cleared scene (%s renderer)', async (renderer) => {
    const { obs, scenes } = setup(renderer);
    await scenes.ensureStream(row);
    const before = items(obs, names.streamScene);
    // Clear the stream scene and its nesting by hand; the inputs survive.
    obs.scenes.get(names.streamScene)!.items = [];
    obs.scenes.get('Red Team')!.items = obs.scenes.get('Red Team')!.items.filter((i) => i.sourceName !== names.streamScene);

    await Promise.all([scenes.ensureStream(row), scenes.ensureStream(row)]);
    expect(items(obs, names.streamScene)).toEqual(before);
    expect(items(obs, 'Red Team').filter(([s]) => s === names.streamScene)).toHaveLength(1);
  });

  it('replaces a wrong-kind stream input once when two ensures race', async () => {
    const { obs, scenes } = setup('html');
    process.env.STREAM_USE_FFMPEG = 'false';
    await scenes.ensureStream(row);
    process.env.STREAM_USE_FFMPEG = 'true';
    await Promise.all([scenes.ensureStream(row), scenes.ensureStream(row)]);
    expect(obs.inputs.get(names.streamInput)).toMatchObject({ kind: 'ffmpeg_source', muted: true });
  });

  it('restores native label stacking when a plate item is re-added over the text', async () => {
    const { obs, scenes } = setup('obs');
    await scenes.ensureStream(row);
    const before = items(obs, names.streamScene);
    const scene = obs.scenes.get(names.streamScene)!;
    scene.items = scene.items.filter((i) => i.sourceName !== names.labelInputs.teamBg);

    await scenes.ensureStream(row);
    expect(items(obs, names.streamScene)).toEqual(before);
  });

  it('keeps a replacement input a concurrent ensure made during a kind flip', async () => {
    const { obs, scenes } = setup('html');
    process.env.STREAM_USE_FFMPEG = 'false';
    await scenes.ensureStream(row);
    process.env.STREAM_USE_FFMPEG = 'true';
    // The other ensure removes and recreates the input between our read and our removal.
    obs.failOn('RemoveInput', () => {
      if (obs.inputs.get(names.streamInput)!.uuid === 'other-writer') return false;
      obs.inputs.set(names.streamInput, { uuid: 'other-writer', kind: 'ffmpeg_source', settings: {}, muted: true });
      return false;
    }, 0);
    await scenes.ensureStream(row);
    expect(obs.inputs.get(names.streamInput)).toMatchObject({ uuid: 'other-writer', settings: { input: relayUdpUrl(42) } });
  });

  it('throws when the stream scene cannot be created', async () => {
    const { obs, scenes } = setup('html');
    obs.failOn('CreateScene', (a) => a.sceneName === names.streamScene, 500);
    await expect(scenes.ensureStream(row)).rejects.toMatchObject({ code: 500 });
  });
});
