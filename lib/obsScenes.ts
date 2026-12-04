/**
 * The OBS scene lifecycle for streams and teams (server only).
 *
 * Given a team or stream row, makes sure OBS holds the scenes, inputs and
 * switcher entries that row implies. Every scene and input name it creates
 * comes from the obsNames leaf;
 * OBS is reached only through the injected call port, so the whole behaviour
 * is testable against lib/testing/fakeObs. Never import this from a client
 * component: the page reaches naming through lib/streamGroupName.
 */
import type OBSWebSocket from 'obs-websocket-js';
import { obsNames, type StreamRow, type TeamRow } from './obsNames';
import { SOURCE_SWITCHER_NAMES } from './constants';
import { relayUdpUrl } from './relayPort';
import { buildTeamTextSettings } from './labelLayout';
import { createStreamInput, fillStreamSceneItem, buildStreamInputConfig } from './streamInputConfig';
import { labelRenderer, textInputKind, ensureNativeLabel, createStreamLabelBrowserSource } from './streamLabel';

export * from './obsNames';

export type ObsCall = OBSWebSocket['call'];

export interface ObsScenes {
  ensureTeam(team: TeamRow): Promise<{ teamSceneUuid: string }>;
  ensureStream(row: StreamRow, opts?: { lockSources?: boolean }): Promise<{ teamSceneUuid: string; inputUrl: string }>;
}

// Where a stream scene sits inside its team scene.
const NESTED_STREAM_TRANSFORM = {
  alignment: 5,
  boundsAlignment: 0,
  boundsType: 'OBS_BOUNDS_SCALE_INNER',
  boundsWidth: 1600,
  boundsHeight: 900,
  scaleX: 1.0,
  scaleY: 1.0,
};

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const alreadyExists = (e: unknown) => (e as { code?: number }).code === 601;

export function makeObsScenes(call: ObsCall): ObsScenes {
  const port = { call };

  async function ensureScene(sceneName: string): Promise<string> {
    const { scenes } = await call('GetSceneList');
    const existing = scenes.find((s) => s.sceneName === sceneName);
    if (existing) return existing.sceneUuid as string;
    try {
      return (await call('CreateScene', { sceneName })).sceneUuid;
    } catch (e) {
      // 601: a concurrent ensure (double submit) created it between our read and create.
      if (!alreadyExists(e)) throw e;
      const after = (await call('GetSceneList')).scenes.find((s) => s.sceneName === sceneName);
      if (!after) throw e;
      return after.sceneUuid as string;
    }
  }

  async function hasInput(inputName: string): Promise<boolean> {
    const { inputs } = await call('GetInputList');
    return inputs.some((i) => i.inputName === inputName);
  }

  async function sceneItemId(sceneName: string, sourceName: string): Promise<number | undefined> {
    const { sceneItems } = await call('GetSceneItemList', { sceneName });
    return sceneItems.find((i) => i.sourceName === sourceName)?.sceneItemId as number | undefined;
  }

  async function lock(sceneName: string, id: number | undefined, what: string) {
    if (id === undefined) return;
    try {
      await call('SetSceneItemLocked', { sceneName, sceneItemId: id, sceneItemLocked: true });
    } catch (e) {
      console.error('[obsScenes] Failed to lock:', what, message(e));
    }
  }

  async function ensureTeam(team: TeamRow) {
    const names = obsNames({ ...team, name: '' });
    const teamSceneUuid = await ensureScene(names.teamScene);
    // Only the native renderer shows the shared team text; the HTML overlay draws the team name itself.
    if (labelRenderer() === 'obs') {
      const inputSettings = buildTeamTextSettings(team.team_name ?? '');
      if (await hasInput(names.teamText)) {
        await call('SetInputSettings', { inputName: names.teamText, inputSettings });
      } else {
        const inputKind = await textInputKind(port);
        try {
          await call('CreateInput', { sceneName: names.teamScene, inputName: names.teamText, inputKind, inputSettings });
        } catch (e) {
          // 601: a concurrent ensure created it first; update theirs instead.
          if (!alreadyExists(e)) throw e;
          await call('SetInputSettings', { inputName: names.teamText, inputSettings });
        }
      }
    }
    return { teamSceneUuid };
  }

  async function ensureStreamInput(sceneName: string, inputName: string, url: string, useFfmpegSource: boolean, lockSources: boolean) {
    const { inputKind } = buildStreamInputConfig({ url, useFfmpegSource });
    const { inputs } = await call('GetInputList');
    const current = inputs.find((i) => i.inputName === inputName);
    // OBS can't change an input's kind, so after a STREAM_USE_FFMPEG flip the old input is replaced.
    if (current && current.inputKind !== inputKind) {
      // 600: a concurrent ensure already removed it.
      await call('RemoveInput', { inputName }).catch((e) => {
        if ((e as { code?: number }).code !== 600) throw e;
      });
    }
    let created = false;
    if (!current || current.inputKind !== inputKind) {
      try {
        await createStreamInput(port, { sceneName, inputName, url, useFfmpegSource });
        created = true;
      } catch (e) {
        // 601: a concurrent ensure created it first; fall through and re-apply ours to it.
        if (!alreadyExists(e)) throw e;
      }
    }
    if (!created) {
      // The input outlives its scene item when a stream scene was removed by hand.
      const existing = await sceneItemId(sceneName, inputName);
      const id = existing ?? (await call('CreateSceneItem', { sceneName, sourceName: inputName })).sceneItemId;
      // Mute first and let it throw: an unmuted ffmpeg_source is silent locally but still broadcasts its audio.
      await call('SetInputMute', { inputName, inputMuted: true });
      try {
        await fillStreamSceneItem(port, { sceneName, sceneItemId: id });
      } catch (e) {
        console.error('[obsScenes] Failed to fill scene with stream input:', inputName, message(e));
      }
      // Re-apply settings so a changed URL or playback policy takes effect; a stale URL must not pass silently.
      const { inputSettings } = buildStreamInputConfig({ url, useFfmpegSource });
      await call('SetInputSettings', { inputName, inputSettings, overlay: false });
    }
    const id = await sceneItemId(sceneName, inputName);
    // A recreated or re-added item lands on top; the full-canvas video must sit under the label.
    if (id !== undefined) {
      try {
        await call('SetSceneItemIndex', { sceneName, sceneItemId: id, sceneItemIndex: 0 });
      } catch (e) {
        console.error('[obsScenes] Failed to move stream input to the bottom:', inputName, message(e));
      }
    }
    if (lockSources) await lock(sceneName, id, inputName);
  }

  async function nestInTeamScene(teamScene: string, streamScene: string) {
    try {
      const id =
        (await sceneItemId(teamScene, streamScene)) ??
        (await call('CreateSceneItem', { sceneName: teamScene, sourceName: streamScene, sceneItemEnabled: true })).sceneItemId;
      // Applied every time so a transform that failed on an earlier call is repaired.
      await call('SetSceneItemTransform', { sceneName: teamScene, sceneItemId: id, sceneItemTransform: NESTED_STREAM_TRANSFORM });
    } catch (e) {
      console.error('[obsScenes] Failed to nest stream scene in team scene:', streamScene, teamScene, message(e));
    }
  }

  async function registerInSwitchers(streamScene: string) {
    for (const inputName of SOURCE_SWITCHER_NAMES) {
      try {
        const { inputSettings } = await call('GetInputSettings', { inputName });
        const sources = Array.isArray(inputSettings.sources) ? (inputSettings.sources as { value?: string }[]) : [];
        if (sources.some((s) => s.value === streamScene)) continue;
        await call('SetInputSettings', {
          inputName,
          inputSettings: { ...inputSettings, sources: [...sources, { hidden: false, selected: false, value: streamScene }] },
        });
      } catch (e) {
        console.error('[obsScenes] Failed to add stream scene to switcher:', streamScene, inputName, message(e));
      }
    }
  }

  async function ensureStream(row: StreamRow, { lockSources = true }: { lockSources?: boolean } = {}) {
    const names = obsNames(row);
    // ffmpeg_source fed by the Streamlink relay is the default; STREAM_USE_FFMPEG=false is the browser_source rollback.
    const useFfmpegSource = process.env.STREAM_USE_FFMPEG !== 'false';
    const inputUrl = useFfmpegSource ? relayUdpUrl(row.id) : row.url;

    const { teamSceneUuid } = await ensureTeam(row);
    await ensureScene(names.streamScene);
    await ensureStreamInput(names.streamScene, names.streamInput, inputUrl, useFfmpegSource, lockSources);

    if (labelRenderer() === 'obs') {
      await ensureNativeLabel(port, {
        sceneName: names.streamScene,
        teamText: names.teamText,
        labelInputs: names.labelInputs,
        teamName: row.team_name ?? '',
        streamName: row.name,
        lockSources,
      });
    } else {
      await createStreamLabelBrowserSource(port, {
        sceneName: names.streamScene,
        inputName: names.labelInputs.html,
        streamId: row.id,
        lockSources,
      });
    }

    await nestInTeamScene(names.teamScene, names.streamScene);
    // Last, so a switcher never points at a half-built scene.
    await registerInSwitchers(names.streamScene);
    return { teamSceneUuid, inputUrl };
  }

  return { ensureTeam, ensureStream };
}

// Lazy import keeps the ESM-only obs-websocket-js out of jest's module graph.
const liveCall = (async (request: string, args?: object) => {
  const { getOBSClient } = await import('./obsClient');
  return (await getOBSClient()).call(request, args);
}) as ObsCall;

export const { ensureTeam, ensureStream } = makeObsScenes(liveCall);
