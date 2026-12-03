# Plan: the stream scene lifecycle in OBS

Output of `/supermatt:improve-architecture` on 2026-12-03. Tracked as beads issue cuesheet-uw3. Vocabulary follows `GLOSSARY.md` (team scene, stream scene, stream input, label, source switcher, switcher file).

## Problem

- **Shallow, scattered modules.** `lib/obsClient.js` (1414 lines, 24 exports) holds the connection singleton, the live stream-scene create path (`createStreamGroupV2`), two teardown paths, a dead V1 create path, switcher bookkeeping, and a filesystem helper. Routes re-do parts of its work: `app/api/addStream/route.ts` checks input existence, hunts the team scene UUID and loops the switchers itself; the streams DELETE and teams DELETE routes each repeat a three-step teardown ritual.
- **Back-door information leakage.** The OBS naming scheme (`<group>_<stream>`, `_stream`, `_text`, `_label`, `_name_text`, `_name_text_bg`, `_team_bg`, `_accent`) is recomputed in `obsClient.js` (four functions), `streamLabel.js`, `streamGroupName.ts`, `addStream/route.ts` (`generateOBSSourceName`) and `teams/route.ts`, with three independent "clean name" implementations that happen to agree. `obs_source_name` in the DB and the supervisor's stream id are the same string, so the scheme is a persisted contract.
- **Temporal decomposition.** Create and teardown each hold their own inventory of what a stream scene contains. Teardown's list is hand-mirrored from creation; a missed suffix silently orphans OBS inputs, and the code comments already warn about it.
- **Integration risk in the seam.** Teardown order is load-bearing: removing a scene a source switcher still references crashes OBS. Today `deleteTeamComponents` removes orphan stream scenes without detaching them first.
- **Symptoms.** Change amplification (any rename touches six files) and unknown unknowns (teardown correctness can only be checked by reading every create path). The create orchestration is untested; only the helpers extracted for testability have tests.

## Proposed interface

Two files. `lib/obsNames.ts` is the pure naming leaf: it imports only `cleanObsName` (now in `lib/cleanObsName.ts`, re-exported from `lib/constants.ts`), so the client page can reach it through `buildStreamGroupName` without pulling the OBS connection, `fs` or `path` into the browser bundle. `lib/obsScenes.ts` is the server-only lifecycle module (Design C from the review, with three adjustments); it imports the leaf and re-exports it so routes have one import.

```ts
// lib/obsNames.ts (client-safe leaf)
// Note (cuesheet-66o.1 review, 2026-12-03): `StreamKey` below shipped as `StreamNamingInput`, and
// `cleanObsName` lives in lib/cleanObsName.ts (re-exported from constants.ts) so this leaf imports no
// module that validates EVENT_KEY on load.
export interface TeamRow   { team_name: string | null; group_name?: string | null }   // null as the DB join can yield
export interface StreamKey extends TeamRow { name: string }               // enough to NAME a stream
export interface StreamRow extends StreamKey { id: number; url: string }  // enough to BUILD a stream

export interface ObsNames {
  teamScene:   string;   // group_name || team_name, verbatim (team scenes are not cleaned today)
  streamScene: string;   // `${clean(group)}_${clean(name)}_stream`   (switcher value, switcher file content)
  streamInput: string;   // `${clean(group)}_${clean(name)}`          (== streams.obs_source_name)
  teamText:    string;   // `${clean(team_name)}_text`                (shared; exists only under renderer 'obs')
  labelInputs: { html: string; obs: string[] };   // `_label` | [_name_text, _name_text_bg, _team_bg, _accent]
}
export function obsNames(row: StreamKey): ObsNames;   // pure, total, the only composer of names

// lib/obsScenes.ts (server only)
import type OBSWebSocket from 'obs-websocket-js';
export type ObsCall = OBSWebSocket['call'];
export * from './obsNames';

export class TeardownAborted extends Error { readonly streamScene: string; readonly switcher: string }

export interface ObsScenes {
  ensureTeam(team: TeamRow): Promise<{ teamSceneUuid: string }>;
  ensureStream(row: StreamRow, opts?: { lockSources?: boolean }): Promise<{ teamSceneUuid: string; inputUrl: string }>;
  removeStream(row: StreamKey): Promise<ObsNames>;
  removeTeam(team: TeamRow, streams: { name: string }[]): Promise<{ removedStreams: number }>;  // team fields merged inside
  applyPlaybackPolicy(): Promise<{ total: number; updated: string[]; skipped: string[]; failed: { inputName: string; error: string }[] }>;
}
export function makeObsScenes(call: ObsCall): ObsScenes;
export const { ensureTeam, ensureStream, removeStream, removeTeam, applyPlaybackPolicy } = makeObsScenes(liveCall);
```

Invariants a caller must know:

- `clean` is `cleanObsName` from `lib/cleanObsName.ts` (re-exported from `lib/constants.ts`). Names are byte-identical to today's, including the null case: `obsNames` treats a null `team_name` and `group_name` as `''`, so `{ name: 'Solo', team_name: null, group_name: null }` still yields `_solo_stream` and `teamText` is `_text`. `buildStreamGroupName(row)` in `lib/streamGroupName.ts` becomes `obsNames(row).streamScene`, so its eleven callers (including `performance.ts` and `verifyGroups`, which pass null) and `streamGroupName.test.ts` change nothing.
- `removeTeam` takes the stream rows as the teams DELETE route already selects them (`SELECT *` from streams, no team columns) and merges the team's `team_name` and `group_name` into each before naming.
- Every `ensure*` is idempotent: each piece is check-then-create (scene, input, scene item, switcher entry, lock, transform). A second call with the same row changes nothing. Never stacks a duplicate scene item or switcher entry (today both can happen on re-add).
- `ensureTeam` creates `teamText` only when `LABEL_RENDERER === 'obs'`, styled by `labelLayout.buildTeamTextSettings`; never under `html`.
- `ensureStream` order: team scene, stream scene, stream input (kind and URL decided inside from `STREAM_USE_FFMPEG` and `relayUdpUrl(row.id)`), label for the active renderer, stream scene item in the team scene (1600x900 inner bounds), then append `streamScene` to every source switcher. Switcher registration is last so a switcher never references a half-built scene. `inputUrl` is what OBS was given.
- `removeStream` order: detach `streamScene` from every switcher, wait `OBS_BULK_PACE_MS`, remove its item from the team scene, `RemoveScene`, remove the stream input, remove every name in `labelInputs.html` and `.obs` that exists (both renderers, for mixed scenes). Shared `teamText` is kept.
- `removeTeam` order: `removeStream` for each DB stream (paced); then detach from every switcher any remaining `${clean(group)}_*_stream` scene (orphans not in the DB), pace, remove those scenes; remove browser-source inputs under the `${clean(group)}_` prefix plus the known label input names, plus `teamText` and `${teamText}_bg`; remove `teamScene` last. The sweep is kept to browser sources plus known label names, as today, so a user-owned input that happens to share the prefix survives.
- `Remove*` of an absent thing is a silent no-op, so `remove*` on an already-torn-down row succeeds.
- Error modes: any verb throws if OBS is unreachable or a create the stream cannot live without fails (team scene, stream scene, stream input, html label without id). Label layout and lock failures are logged, not thrown. `removeStream` and `removeTeam` throw `TeardownAborted` only when a switcher detach fails with a code other than 600 (ResourceNotFound), and nothing after the detach step has run. Switcher registration failures in `ensureStream` are logged per switcher, not thrown.

Usage, addStream POST after the change (the default case):

```ts
const team = await withDb((db) => db.get(`SELECT team_name, group_name, group_uuid FROM ${TABLE_NAMES.TEAMS} WHERE team_id = ?`, [team_id]));
if (!team) return NextResponse.json({ error: 'Team not found' }, { status: 404 });
const names = obsNames({ name, ...team });
const dup = await db.get(`SELECT id, name FROM ${TABLE_NAMES.STREAMS} WHERE obs_source_name = ?`, [names.streamInput]);
if (dup) return NextResponse.json({ error: 'Stream already exists', details: [...] }, { status: 409 });
const { lastID } = await db.run(`INSERT INTO ${TABLE_NAMES.STREAMS} (name, obs_source_name, url, team_id, role) VALUES (?, ?, ?, ?, ?)`, [name, names.streamInput, url, team_id, role]);
const id = lastID as number;
try {
  const r = await ensureStream({ id, name, url, ...team }, { lockSources });
  if (!team.group_uuid) await db.run(`UPDATE ${TABLE_NAMES.TEAMS} SET group_name = ?, group_uuid = ? WHERE team_id = ?`, [names.teamScene, r.teamSceneUuid, team_id]);
  await requestSupervisorReload();
  return NextResponse.json({ message: 'Stream added successfully', obsInputUrl: r.inputUrl }, { status: 201 });
} catch (e) {
  await db.run(`DELETE FROM ${TABLE_NAMES.STREAMS} WHERE id = ?`, [id]).catch((c) => console.error('rollback failed:', c));
  return NextResponse.json({ error: 'Failed to add stream' }, { status: 500 });
}
```

Other callers:

- streams DELETE: `const names = await removeStream(existingStream); await clearSwitcherFiles(names.streamScene);` inside the existing best-effort try; DB delete proceeds either way.
- teams DELETE: `await removeTeam(team, streams);` then `clearSwitcherFiles(obsNames({ ...s, ...team }).streamScene)` per stream; the per-stream loop in the route goes away.
- teams POST (`create_obs_group`), syncGroups: `const { teamSceneUuid } = await ensureTeam(team)`.
- createGroup: must fetch `team_name` for the team id, then `ensureTeam({ team_name, group_name: sanitizedGroupName })`. Today it skips the team name, so the team text would be named off the group; this fixes that latent bug.
- obsPlaybackSettings: `applyPlaybackPolicy()`, same response shape as today.
- setActive, performance.ts, verifyGroups, page.tsx, scripts: unchanged, through the `buildStreamGroupName` alias.

What the implementation hides: the connection, every obs-websocket request name and payload, scene-item ids and transforms, both label renderers and their one-versus-five input sets, text input kind discovery, `measureTextWidth` polling, lock and mute policy, the switcher `sources` entry shape, detach-before-remove, `OBS_BULK_PACE_MS`, ffmpeg-versus-browser kind and relay URL choice, and which clean rule applies to which name.

## Cohesion statement

- **Single responsibility:** given a stream or team row, this module makes OBS hold exactly the scenes, inputs and switcher entries that row implies, or none of them, in an order OBS survives.
- **Owns:** OBS object naming; team scene and stream scene creation; stream input creation and settings; label creation for both renderers; team-scene nesting; source switcher attach and detach; teardown order and pacing; orphan sweep on team removal; the playback-policy retrofit.
- **Stays out:**
  - The OBS connection singleton (`lib/obsClient.js` keeps connect, getOBSClient, getConnectionStatus, disconnect, ensureConnected). Five routes use only that.
  - Label geometry (`lib/labelLayout.js`), a pure tested leaf. Internal collaborator.
  - Stream input settings policy (`lib/streamInputConfig.js`). Internal collaborator, unchanged `{ call }` shape.
  - The HTML label browser source (`lib/streamLabel.js`). Internal collaborator; the native five-input code moves beside it as `ensureNativeLabel({ call }, names, row)` so both renderers live in one file. `streamLabelInputName` and `isLegacyTeamLabelInputName` are replaced by `obsNames`.
  - Switcher files. `clearTextFilesForStream` moves as-is to `lib/switcherFiles.ts` as `clearSwitcherFiles(streamScene)`, using `FILE_DIRECTORY()` from `config.js`. Candidate 2 of the review; not deepened here.
  - DB writes, supervisor reload, request validation. Routes keep them.

## Dependency strategy

Category 4, true external (OBS over obs-websocket). The module takes an `ObsCall` port typed as `OBSWebSocket['call']`, so request and response types come from obs-websocket-js for free.

- **Production adapter:** `const liveCall: ObsCall = async (req, args) => (await (await import('./obsClient')).getOBSClient()).call(req, args);` The lazy import keeps the ESM-only obs-websocket-js out of jest's module graph. Routes import the pre-bound verbs and never touch the connection.
- **Client safety:** `lib/obsScenes.ts` is never imported from a client component. The page (`app/(app)/page.tsx`, `'use client'`) reaches naming only through `lib/streamGroupName.ts`, which imports the `lib/obsNames.ts` leaf. A dynamic import does not keep a module out of the browser bundle, so the lifecycle module must not sit on that path.
- **Test adapter:** `lib/testing/fakeObs.ts`, `fakeObs(seed?)` returning `{ call, scenes, inputs, log, failOn }`. It lives outside `__tests__` because `jest.config.js` treats every `.ts` file under `__tests__` as a suite and would fail it for containing no tests. A stateful in-memory scene graph: answers GetSceneList, GetInputList, GetSceneItemList, GetInputSettings, GetSceneItemTransform (settles `sourceWidth` so `measureTextWidth` converges) and GetInputKindList from its maps; mutates on CreateScene, RemoveScene (which also drops items in other scenes that reference it, as OBS does), CreateInput (adds input and scene item), RemoveInput, SetInputSettings (honours `overlay`), SetInputMute, CreateSceneItem, RemoveSceneItem, SetSceneItemLocked, SetSceneItemTransform. Missing resource throws `{ code: 600 }`, duplicate create `{ code: 601 }`. `switchers: true` seeds the seven `ss_*` inputs with empty `sources`. `log` records every mutating request in order. `failOn(request, when, err)` reproduces the detach-failure scenario.
- **Internal seams**, unchanged in shape so the fake exercises them end to end: `streamInputConfig.js`, `streamLabel.js`, `labelLayout.js`.

## Testing strategy

New tests at the interface:

- `lib/__tests__/obsNames.test.ts`: `obsNames` output equals a frozen fixture captured from today's `createStreamGroupV2`, `deleteStreamComponents`, `buildStreamGroupName` and `generateOBSSourceName` for the same inputs (byte identity). Include a name with spaces and mixed case, and the null-team case.
- `lib/__tests__/obsScenes.lifecycle.test.ts` on `fakeObs`:
  - `ensureStream` on an empty fake produces the expected scenes, inputs, scene items, lock state and one switcher entry per switcher, under both `LABEL_RENDERER` values.
  - `ensureStream` twice changes nothing on the second call (no duplicate items or switcher entries).
  - Round trip: `ensureStream` then `removeStream` leaves the fake equal to its seed. This is the guard against a create-without-teardown mismatch.
  - `removeStream` aborts before any `RemoveScene`, `RemoveSceneItem` or `RemoveInput` when a switcher detach fails with code 207, and proceeds when the code is 600 (ported from `obsClient.teardown.test.js`).
  - `removeTeam` detaches an orphan stream scene (present in OBS, absent from the stream list) from every switcher before removing it.
  - `removeTeam` leaves a non-browser input named `<prefix>_custom` in place.
  - `ensureTeam` creates `teamText` only under `LABEL_RENDERER=obs`.
  - `ensureStream` throws without `id` under the html renderer.
- `lib/__tests__/switcherFiles.test.ts`: clears only the files whose content equals the stream scene, in a temp directory.

Old tests to remove, in their own commit after the new ones are green:

- `lib/__tests__/obsClient.teardown.test.js` (replaced by the lifecycle test's abort cases).
- The two name assertions in `lib/__tests__/streamLabelBrowserSource.test.js` (`streamLabelInputName`, `isLegacyTeamLabelInputName`); the rest of that file stays.
- `lib/__tests__/streamGroupName.test.ts` stays, since the alias stays.

Route tests to retarget: `app/api/__tests__/teams.test.ts`, `teams-branding.test.ts`, `streamsRole.test.ts` mock `@/lib/obsScenes` instead of `@/lib/obsClient`.

Test environment: jest with the existing config; no external process. The fake must model RemoveScene cascading item removal faithfully or the round-trip test passes vacuously.

## Migration strategy

Incremental, old and new coexisting for a few commits, single switchover per route. `lib/obsScenes.ts` lands first with tests and no callers. Routes move one at a time. `obsClient.js` loses its lifecycle functions in the last step, once nothing imports them. No data migration: names are byte-identical, so existing OBS collections and DB rows keep working.

## Implementation steps

1. **Pin today's names.** Write `lib/__tests__/obsNames.test.ts` with fixtures captured by calling today's functions in a scratch script, including the null-team case. Create the pure leaf `lib/obsNames.ts` with `obsNames`, `ObsNames` and the row types; it imports only `cleanObsName`. Point `lib/streamGroupName.ts` at it and confirm `streamGroupName.test.ts` and `npm run build` still pass (the client page imports it). Delete `generateOBSSourceName` from addStream and the inline `_text` in teams POST later, in step 5. Scope: small.
2. **Build the fake.** `lib/testing/fakeObs.ts` as specified, with `lib/__tests__/fakeObs.test.ts` checking that CreateInput adds an item, RemoveScene cascades, and `failOn` fires. Scope: medium.
3. **Lifecycle verbs behind the seam.** Create `lib/obsScenes.ts` (server only) that re-exports the leaf and adds `makeObsScenes`, `ensureTeam`, `ensureStream`, `removeStream`, `removeTeam`, `applyPlaybackPolicy`, `TeardownAborted` and `liveCall`, porting bodies from `createStreamGroupV2`, `createGroupIfNotExists`, `ensureTeamLabelText`, `deleteStreamComponents`, `deleteTeamComponents`, `addSourceToSwitcher`, `removeSourceFromSwitcher`. Move the native label code (`ensureStreamLabelInput`, `measureTextWidth`, `getAvailableTextInputKind`, the five-input layout block) into `lib/streamLabel.js` as `ensureNativeLabel`. Write `obsScenes.lifecycle.test.ts` first, red, then port until green. Scope: large; the bulk of the work.
4. **Switcher files.** Move `clearTextFilesForStream` to `lib/switcherFiles.ts` as `clearSwitcherFiles` with its test. Scope: small.
5. **Move the routes.** In order: addStream, streams DELETE, teams DELETE, teams POST, createGroup (add the team-name fetch), syncGroups, obsPlaybackSettings. Retarget the three route tests. Run the existing route tests after each. Scope: medium.
6. **Delete the old paths.** Remove from `obsClient.js`: `createStreamGroup`, `addSourceToGroup`, `createTextSource`, `getAvailableTextInputKind`, `addSourceToSwitcher`, `removeSourceFromSwitcher`, `createGroupIfNotExists`, `createStreamGroupV2`, `applyPlaybackSettingsToInputs`, `deleteStreamComponents`, `deleteTeamComponents`, `clearTextFilesForStream`, the helper trio, and the streamLabel and labelLayout imports. It keeps lines 1 to 120 and the connection exports. Delete `obsClient.teardown.test.js` and the two name tests in `streamLabelBrowserSource.test.js` in their own commit. Scope: small, mostly deletion.
7. **Quality gates.** `npm test`, `npm run lint`, `npm run type-check`, `npm run build`. Then an operator check against a real OBS: add a stream, confirm it appears in every switcher once, delete it, confirm no `<group>_<stream>*` inputs remain, delete a team with an orphan scene present.

Follow-up issues, not this change: the `${clean(group)}_` prefix sweep can match a sibling team whose cleaned name is a prefix of another (`red` versus `red_team`), pre-existing. Candidate 2 from the review, deepening the switcher file module, is a separate `/supermatt:improve-architecture` run.
