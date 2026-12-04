import { fakeObs, FAKE_SOURCE_WIDTH } from '../testing/fakeObs';
import { SOURCE_SWITCHER_NAMES } from '../constants';

// The fake's call port is typed as obs-websocket's; tests drive it with plain strings.
const port = (obs: ReturnType<typeof fakeObs>) =>
  obs.call as unknown as (req: string, args?: Record<string, unknown>) => Promise<Record<string, unknown>>;

describe('fakeObs', () => {
  it('CreateInput adds the input and a scene item that shows it', async () => {
    const obs = fakeObs({ scenes: ['team'] });
    const call = port(obs);
    const { sceneItemId } = await call('CreateInput', {
      sceneName: 'team', inputName: 'team_alice', inputKind: 'ffmpeg_source', inputSettings: { input: 'udp://x' },
    });

    expect(obs.inputs.get('team_alice')).toMatchObject({ kind: 'ffmpeg_source', settings: { input: 'udp://x' } });
    expect(obs.scenes.get('team')!.items).toEqual([expect.objectContaining({ sceneItemId, sourceName: 'team_alice' })]);
    const { sceneItemTransform } = await call('GetSceneItemTransform', { sceneName: 'team', sceneItemId });
    expect(sceneItemTransform).toMatchObject({ sourceWidth: FAKE_SOURCE_WIDTH });
  });

  it('RemoveScene drops items in other scenes that show the removed scene', async () => {
    const obs = fakeObs({ scenes: ['team', 'team_alice_stream'] });
    const call = port(obs);
    await call('CreateSceneItem', { sceneName: 'team', sourceName: 'team_alice_stream' });
    await call('RemoveScene', { sceneName: 'team_alice_stream' });

    expect(obs.scenes.has('team_alice_stream')).toBe(false);
    expect(obs.scenes.get('team')!.items).toEqual([]);
    expect(obs.log.map((l) => l.request)).toEqual(['CreateSceneItem', 'RemoveScene']);
  });

  it('throws 600 for a missing resource and 601 for a duplicate create', async () => {
    const call = port(fakeObs({ scenes: ['team'] }));
    await expect(call('RemoveScene', { sceneName: 'nope' })).rejects.toMatchObject({ code: 600 });
    await expect(call('CreateScene', { sceneName: 'team' })).rejects.toMatchObject({ code: 601 });
  });

  it('SetInputSettings merges by default and replaces with overlay false', async () => {
    const obs = fakeObs({ scenes: ['s'] });
    const call = port(obs);
    await call('CreateInput', { sceneName: 's', inputName: 'i', inputKind: 'browser_source', inputSettings: { a: 1 } });
    await call('SetInputSettings', { inputName: 'i', inputSettings: { b: 2 } });
    expect(obs.inputs.get('i')!.settings).toEqual({ a: 1, b: 2 });
    await call('SetInputSettings', { inputName: 'i', inputSettings: { c: 3 }, overlay: false });
    expect(obs.inputs.get('i')!.settings).toEqual({ c: 3 });
  });

  it('seeds every source switcher with an empty source list', () => {
    const obs = fakeObs({ switchers: true });
    for (const name of SOURCE_SWITCHER_NAMES) {
      expect(obs.inputs.get(name)).toMatchObject({ kind: 'source_switcher', settings: { sources: [] } });
    }
  });

  it('failOn throws the given code for matching args only, and logs the attempt', async () => {
    const obs = fakeObs({ switchers: true });
    const call = port(obs);
    obs.failOn('SetInputSettings', (a) => a.inputName === 'ss_left', 207);

    await expect(call('SetInputSettings', { inputName: 'ss_left', inputSettings: {} })).rejects.toMatchObject({ code: 207 });
    await expect(call('SetInputSettings', { inputName: 'ss_right', inputSettings: {} })).resolves.toEqual({});
    expect(obs.log.map((l) => l.args.inputName)).toEqual(['ss_left', 'ss_right']);
  });
});
