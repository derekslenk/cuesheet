/**
 * Stateful in-memory OBS for lifecycle tests: a scene graph that answers the
 * obs-websocket requests the lifecycle code makes, through the same call port.
 *
 * Lives outside __tests__ because jest runs every .ts file there as a suite.
 */
import type OBSWebSocket from 'obs-websocket-js';
import { SOURCE_SWITCHER_NAMES } from '../constants';

export type ObsCall = OBSWebSocket['call'];
// The fake reads loosely shaped request args; obs-websocket-js types the port for callers.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Args = Record<string, any>;

export interface FakeSceneItem {
  sceneItemId: number;
  sourceName: string;
  enabled: boolean;
  locked: boolean;
  transform: Args;
}
export interface FakeScene { uuid: string; items: FakeSceneItem[] }
export interface FakeInput { uuid: string; kind: string; settings: Args; muted: boolean }
export interface LoggedRequest { request: string; args: Args }

export interface FakeObsSeed {
  /** Seed the source switchers (ss_*) as inputs with empty source lists. */
  switchers?: boolean;
  /** Scene names to exist before the test starts. */
  scenes?: string[];
}

export interface FakeObs {
  call: ObsCall;
  scenes: Map<string, FakeScene>;
  inputs: Map<string, FakeInput>;
  /** Every mutating request, in call order, including ones that then failed. */
  log: LoggedRequest[];
  /** Make `request` throw `{ code }` whenever `when(args)` holds (default: always). */
  failOn(request: string, when: ((args: Args) => boolean) | undefined, code: number): void;
}

/** Stable text width so measureTextWidth sees two equal readings and settles. */
export const FAKE_SOURCE_WIDTH = 400;
export const FAKE_SOURCE_HEIGHT = 60;

const INPUT_KINDS = ['browser_source', 'ffmpeg_source', 'text_gdiplus_v3', 'color_source_v3', 'source_switcher'];
const READ_ONLY = new Set([
  'GetSceneList', 'GetInputList', 'GetSceneItemList', 'GetInputSettings', 'GetInputKindList', 'GetSceneItemTransform',
]);

// jest's jsdom environment has no structuredClone; OBS payloads are JSON anyway.
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const obsError = (code: number, message: string) => Object.assign(new Error(message), { code });

export function fakeObs(seed: FakeObsSeed = {}): FakeObs {
  const scenes = new Map<string, FakeScene>();
  const inputs = new Map<string, FakeInput>();
  const log: LoggedRequest[] = [];
  const failures: { request: string; when?: (args: Args) => boolean; code: number }[] = [];
  let nextId = 1;
  const uuid = () => `fake-uuid-${nextId++}`;

  const sceneName = (a: Args): string => {
    const name = a.sceneName ?? [...scenes].find(([, s]) => s.uuid === a.sceneUuid)?.[0];
    if (name === undefined || !scenes.has(name)) throw obsError(600, `No scene ${a.sceneName ?? a.sceneUuid}`);
    return name;
  };
  const scene = (a: Args) => scenes.get(sceneName(a))!;
  const item = (a: Args) => {
    const found = scene(a).items.find((i) => i.sceneItemId === a.sceneItemId);
    if (!found) throw obsError(600, `No scene item ${a.sceneItemId}`);
    return found;
  };
  const input = (a: Args) => {
    const name = a.inputName ?? [...inputs].find(([, i]) => i.uuid === a.inputUuid)?.[0];
    const found = name === undefined ? undefined : inputs.get(name);
    if (!found) throw obsError(600, `No input ${a.inputName ?? a.inputUuid}`);
    return { name: name as string, found };
  };
  const sourceExists = (name: string) => scenes.has(name) || inputs.has(name);
  const addItem = (target: FakeScene, sourceName: string, enabled = true) => {
    const it: FakeSceneItem = { sceneItemId: nextId++, sourceName, enabled, locked: false, transform: {} };
    target.items.push(it);
    return it.sceneItemId;
  };
  // OBS drops every scene item that shows a source when the source goes away.
  const dropItemsOf = (sourceName: string) => {
    for (const s of scenes.values()) s.items = s.items.filter((i) => i.sourceName !== sourceName);
  };

  const handlers: Record<string, (a: Args) => unknown> = {
    GetSceneList: () => ({
      scenes: [...scenes].map(([name, s], sceneIndex) => ({ sceneName: name, sceneUuid: s.uuid, sceneIndex })),
    }),
    GetInputList: (a) => ({
      inputs: [...inputs]
        .filter(([, i]) => !a.inputKind || i.kind === a.inputKind)
        .map(([name, i]) => ({ inputName: name, inputUuid: i.uuid, inputKind: i.kind, unversionedInputKind: i.kind })),
    }),
    GetInputKindList: () => ({ inputKinds: [...INPUT_KINDS] }),
    GetInputSettings: (a) => {
      const { found } = input(a);
      return { inputSettings: clone(found.settings), inputKind: found.kind };
    },
    GetSceneItemList: (a) => ({
      sceneItems: scene(a).items.map((i, sceneItemIndex) => ({
        sceneItemId: i.sceneItemId,
        sceneItemIndex,
        sourceName: i.sourceName,
        sourceUuid: (scenes.get(i.sourceName) ?? inputs.get(i.sourceName))?.uuid,
        sceneItemEnabled: i.enabled,
        sceneItemLocked: i.locked,
        inputKind: inputs.get(i.sourceName)?.kind ?? null,
        isGroup: false,
      })),
    }),
    GetSceneItemTransform: (a) => ({
      sceneItemTransform: { ...item(a).transform, sourceWidth: FAKE_SOURCE_WIDTH, sourceHeight: FAKE_SOURCE_HEIGHT },
    }),

    CreateScene: (a) => {
      if (sourceExists(a.sceneName)) throw obsError(601, `Source ${a.sceneName} exists`);
      const s: FakeScene = { uuid: uuid(), items: [] };
      scenes.set(a.sceneName, s);
      return { sceneUuid: s.uuid };
    },
    RemoveScene: (a) => {
      const name = sceneName(a);
      scenes.delete(name);
      dropItemsOf(name);
    },
    CreateInput: (a) => {
      const target = scene(a);
      if (sourceExists(a.inputName)) throw obsError(601, `Source ${a.inputName} exists`);
      const i: FakeInput = { uuid: uuid(), kind: a.inputKind, settings: clone(a.inputSettings ?? {}), muted: false };
      inputs.set(a.inputName, i);
      return { inputUuid: i.uuid, sceneItemId: addItem(target, a.inputName, a.sceneItemEnabled ?? true) };
    },
    RemoveInput: (a) => {
      const { name } = input(a);
      inputs.delete(name);
      dropItemsOf(name);
    },
    SetInputSettings: (a) => {
      const { found } = input(a);
      const next = clone(a.inputSettings ?? {});
      found.settings = a.overlay === false ? next : { ...found.settings, ...next };
    },
    SetInputMute: (a) => {
      input(a).found.muted = a.inputMuted;
    },
    CreateSceneItem: (a) => {
      const target = scene(a);
      const source = a.sourceName ?? [...scenes, ...inputs].find(([, x]) => x.uuid === a.sourceUuid)?.[0];
      if (source === undefined || !sourceExists(source)) throw obsError(600, `No source ${a.sourceName ?? a.sourceUuid}`);
      // Real OBS stacks a duplicate item too; the lifecycle code must check first.
      return { sceneItemId: addItem(target, source, a.sceneItemEnabled ?? true) };
    },
    RemoveSceneItem: (a) => {
      const it = item(a);
      const s = scene(a);
      s.items = s.items.filter((i) => i !== it);
    },
    SetSceneItemLocked: (a) => {
      item(a).locked = a.sceneItemLocked;
    },
    SetSceneItemIndex: (a) => {
      const s = scene(a);
      const it = item(a);
      s.items = s.items.filter((i) => i !== it);
      s.items.splice(a.sceneItemIndex, 0, it);
    },
    SetSceneItemTransform: (a) => {
      const it = item(a);
      it.transform = { ...it.transform, ...a.sceneItemTransform };
    },
  };

  for (const name of seed.scenes ?? []) handlers.CreateScene({ sceneName: name });
  if (seed.switchers) {
    for (const name of SOURCE_SWITCHER_NAMES) {
      inputs.set(name, { uuid: uuid(), kind: 'source_switcher', settings: { sources: [] }, muted: false });
    }
  }

  const call = (async (request: string, args: Args = {}) => {
    if (!READ_ONLY.has(request)) log.push({ request, args: clone(args) });
    const failure = failures.find((f) => f.request === request && (!f.when || f.when(args)));
    if (failure) throw obsError(failure.code, `Injected ${request} failure`);
    const handler = handlers[request];
    if (!handler) throw obsError(204, `Fake OBS does not model ${request}`);
    return handler(args) ?? {};
  }) as unknown as ObsCall;

  return {
    call,
    scenes,
    inputs,
    log,
    failOn: (request, when, code) => {
      failures.push({ request, when, code });
    },
  };
}
