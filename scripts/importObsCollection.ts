/**
 * importObsCollection.ts
 *
 * Installs a scene-collection export into OBS under a new name and brings OBS up
 * on it. OBS does not watch basic/scenes and obs-websocket has no import request,
 * so short of a manual Scene Collection > Import the flow is: write the JSON, wait
 * for the operator to quit OBS, relaunch obs64 with --collection <name>, verify
 * over websocket.
 *
 * The default source, obs-scene/SaT_base.json, is the cleaned 10-scene layout
 * (1/2/4-Screen + infra scenes, empty switchers) exported after the 2026 winter
 * season switch. Importing a full season export instead needs
 * `npm run clean:obs-collection -- --apply` afterwards.
 *
 * Re-running with the same --name is safe: an existing collection file with that
 * name is kept as-is (OBS may have saved into it), --from and media seeding are
 * skipped, and the run proceeds to launch and verify. Delete the file first if
 * you want a fresh import.
 *
 * USAGE:
 *   npm run obs:import-collection -- --name "SaT Winter 2026"
 *     [--from obs-scene/SaT_base.json]          # source export
 *     [--file-dir C:/OBS/source-switching]      # default: FILE_DIRECTORY env, else ./files (as config.js)
 *     [--media-dir "C:/OBS/SaT Winter 2026"]    # season folder for overlays/videos; default: <file-dir parent>/<name>.
 *                                               # Created, seeded with the previous season's files, and every
 *                                               # image/video source re-pointed at it. Swap in new assets there.
 *     [--scenes-dir <dir>] [--obs-exe <path>]   # default: Scoop OBS, else %APPDATA% / Program Files; macOS Library, Linux XDG config
 *     [--no-launch]                             # write the collection + seed the media folder, don't touch OBS
 *   Launch/verify is Windows-only (other OSes get the command to run). The verify
 *   step reads OBS_WEBSOCKET_HOST/PORT/PASSWORD from .env.local via the npm script.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join, resolve } from 'path';
import { spawn, exec as execCb } from 'child_process';
import { promisify } from 'util';
import OBSWebSocket from 'obs-websocket-js';
import { prepareCollection, relocateMedia, ObsCollection } from './importObsCollection/prepare';
import { seedMedia } from './importObsCollection/seedMedia';
import { collectionNameTaken } from './importObsCollection/collectionNameTaken';
import { isObsRunning } from './convertBrowserToMedia/obsRunningCheck';

const exec = promisify(execCb);
const home = process.env.USERPROFILE ?? process.env.HOME ?? '';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  if (i < 0) return undefined;
  const v = process.argv[i + 1];
  if (v === undefined || v.startsWith('--')) throw new Error(`${name} needs a value`);
  return v;
}

function defaultScenesDir(): string {
  if (process.platform === 'win32') {
    const scoop = join(home, 'scoop/persist/obs-studio/config/obs-studio/basic/scenes');
    return existsSync(scoop) ? scoop : join(process.env.APPDATA ?? '', 'obs-studio/basic/scenes');
  }
  if (process.platform === 'darwin') return join(home, 'Library/Application Support/obs-studio/basic/scenes');
  return join(process.env.XDG_CONFIG_HOME ?? join(home, '.config'), 'obs-studio/basic/scenes');
}

function defaultObsExe(): string {
  return [join(home, 'scoop/apps/obs-studio/current/bin/64bit/obs64.exe'), 'C:/Program Files/obs-studio/bin/64bit/obs64.exe']
    .find(existsSync) ?? '';
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor(label: string, check: () => Promise<boolean>, timeoutMs: number): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (await check()) return;
    await sleep(1000);
  }
  throw new Error(`timed out waiting for ${label}`);
}

/** Current collection name, or null while the socket is still refusing. Any other websocket error (bad password, rpc mismatch) is fatal. */
async function currentCollection(url: string): Promise<string | null> {
  const obs = new OBSWebSocket();
  try {
    await obs.connect(url, process.env.OBS_WEBSOCKET_PASSWORD || undefined);
    return (await obs.call('GetSceneCollectionList')).currentSceneCollectionName;
  } catch (e) {
    if ((e as { code?: number }).code === -1) return null;
    throw e;
  } finally {
    await obs.disconnect();
  }
}

async function main(): Promise<void> {
  const name = arg('--name');
  if (!name) throw new Error('--name <collection name> is required');
  const from = resolve(arg('--from') ?? 'obs-scene/SaT_base.json');
  // Same default as config.js FILE_DIRECTORY(); OBS needs it absolute since its cwd is bin/64bit.
  const fileDir = resolve(arg('--file-dir') ?? process.env.FILE_DIRECTORY ?? './files');
  const mediaDir = resolve(arg('--media-dir') ?? join(dirname(fileDir), name));
  const scenesDir = arg('--scenes-dir') ?? defaultScenesDir();
  const launch = !process.argv.includes('--no-launch');
  const platform = process.platform;
  const wsHost = process.env.OBS_WEBSOCKET_HOST ?? '127.0.0.1';
  const wsUrl = `ws://${wsHost}:${process.env.OBS_WEBSOCKET_PORT ?? '4455'}`;

  // Everything that can refuse does so before any file is written.
  const exe = launch && platform === 'win32' ? (arg('--obs-exe') ?? defaultObsExe()) : '';
  if (launch && platform === 'win32' && !exe) throw new Error('obs64.exe not found; pass --obs-exe <path>');
  if (launch && !/^(127\.|localhost$)/.test(wsHost)) throw new Error(`OBS_WEBSOCKET_HOST=${wsHost}: this script writes local files and launches local OBS; run it on the OBS host`);
  mkdirSync(scenesDir, { recursive: true });
  const target = join(scenesDir, `${name.replace(/[^A-Za-z0-9_-]+/g, '_')}.json`);
  const taken = collectionNameTaken(scenesDir, name, target);
  if (taken) throw new Error(`${taken} already defines a collection named "${name}"; pick another --name or delete it first`);

  if (existsSync(target)) {
    // Re-run: keep what OBS may have saved into it and go straight to launch. Different name = different collection that happens to sanitize to the same filename.
    let existing: string | undefined;
    try { existing = JSON.parse(readFileSync(target, 'utf8')).name; } catch { /* unreadable: treated as a different collection below */ }
    if (existing !== name) throw new Error(`${target} already exists but defines collection "${existing ?? '<unreadable>'}", not "${name}"; delete or rename it first`);
    console.log(`${target} already exists; keeping it and skipping media seeding (delete it first for a fresh import)`);
  } else {
    const renamed = prepareCollection(JSON.parse(readFileSync(from, 'utf8')) as ObsCollection, name, fileDir);
    const { collection, files } = relocateMedia(renamed, mediaDir);
    if (files.length && files.every((f) => !existsSync(f.from) && !existsSync(f.to))) throw new Error(`none of the ${files.length} media files referenced by ${from} exist here, and ${mediaDir} has none of them either; wrong --from or wrong machine?\n  ${files.map((f) => f.from).join('\n  ')}`);
    const { copied, missing } = seedMedia(files, mediaDir);
    console.log(`media folder ${mediaDir}: ${files.length} source(s) re-pointed, ${copied} file(s) copied${missing.length ? `, ${missing.length} missing (OBS will ask for them):\n  ${missing.join('\n  ')}` : ''}`);
    writeFileSync(target, JSON.stringify(collection));
    console.log(`wrote ${target} (${collection.sources.filter((s) => s.id === 'scene').length} scenes, switcher files under ${fileDir})`);
  }
  if (!launch) return;
  if (platform !== 'win32') {
    console.log(`Restart OBS with: obs --collection "${name}"`);
    return;
  }

  if (await isObsRunning({ exec, platform })) {
    console.log('OBS is running. Quit it now (File > Exit, confirm the prompt); waiting up to 5 min...');
    await waitFor('OBS to exit (still listed by tasklist)', async () => !(await isObsRunning({ exec, platform })), 5 * 60_000);
  }

  // obs64 resolves data/locale relative to its own bin/64bit directory; the exe path must be absolute or spawn doubles it against that cwd.
  const obsExe = resolve(exe);
  const child = spawn(obsExe, ['--collection', name], { cwd: resolve(obsExe, '..'), detached: true, stdio: 'ignore' });
  let died = '';
  child.once('error', (e) => { died = `could not start ${obsExe}: ${e.message}`; });
  child.once('exit', (code, sig) => { died = `OBS exited right after launch (code ${code ?? sig}); if it showed the Safe Mode prompt, quit via File > Exit next time`; });
  child.unref();
  console.log(`launched OBS --collection "${name}", waiting for ${wsUrl}...`);
  let seen: string | null = null;
  try {
    await waitFor(`OBS to load "${name}"`, async () => {
      if (died) throw new Error(died);
      seen = await currentCollection(wsUrl);
      return seen === name;
    }, 90_000);
  } catch (e) {
    throw new Error(`${(e as Error).message}${seen ? ` (OBS reports collection "${seen}")` : ''}`);
  }
  console.log(`OBS is on "${name}". Next: npm run event:switch -- --to <key> --write-env, restart the webui, seed the event if empty, then add streams in the webui.`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
