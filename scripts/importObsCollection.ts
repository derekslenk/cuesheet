/**
 * importObsCollection.ts
 *
 * Installs a scene-collection export into OBS under a new name and brings OBS up
 * on it. A running OBS never rescans basic/scenes and obs-websocket has no import
 * request, so the flow is: write the JSON, wait for the operator to quit OBS,
 * relaunch obs64 with --collection <name>, verify over websocket.
 *
 * The default source, obs-scene/SaT_base.json, is the cleaned 10-scene layout
 * (1/2/4-Screen + infra scenes, empty switchers) exported after the 2026 winter
 * season switch. Importing a full season export instead needs
 * `npm run clean:obs-collection -- --apply` afterwards.
 *
 * USAGE:
 *   npm run obs:import-collection -- --name "SaT Winter 2026"
 *     [--from obs-scene/SaT_base.json]   # source export
 *     [--file-dir C:/OBS/source-switching]      # default: FILE_DIRECTORY env, else ./files (as config.js)
 *     [--media-dir "C:/OBS/SaT Winter 2026"]    # season folder for overlays/videos; default: <file-dir parent>/<name>.
 *                                               # Created, seeded with the previous season's files, and every
 *                                               # image/video source re-pointed at it. Swap in new assets there.
 *     [--scenes-dir <dir>] [--obs-exe <path>]   # default: Scoop OBS on Windows
 *     [--no-launch]                             # only write the file
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join, resolve } from 'path';
import { spawn, exec as execCb } from 'child_process';
import { promisify } from 'util';
import OBSWebSocket from 'obs-websocket-js';
import { prepareCollection, relocateMedia, ObsCollection } from './importObsCollection/prepare';
import { isObsRunning } from './convertBrowserToMedia/obsRunningCheck';

const exec = promisify(execCb);
const home = process.env.USERPROFILE ?? process.env.HOME ?? '';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function defaultScenesDir(): string {
  if (process.platform === 'win32') {
    const scoop = join(home, 'scoop/persist/obs-studio/config/obs-studio/basic/scenes');
    return existsSync(scoop) ? scoop : join(process.env.APPDATA ?? '', 'obs-studio/basic/scenes');
  }
  return join(home, 'Library/Application Support/obs-studio/basic/scenes');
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

async function currentCollection(): Promise<string | null> {
  const obs = new OBSWebSocket();
  try {
    const host = process.env.OBS_WEBSOCKET_HOST ?? '127.0.0.1';
    const port = process.env.OBS_WEBSOCKET_PORT ?? '4455';
    await obs.connect(`ws://${host}:${port}`, process.env.OBS_WEBSOCKET_PASSWORD || undefined);
    const r = await obs.call('GetSceneCollectionList');
    return r.currentSceneCollectionName;
  } catch {
    return null;
  } finally {
    await obs.disconnect().catch(() => {});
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

  const target = join(scenesDir, `${name.replace(/[^A-Za-z0-9_-]+/g, '_')}.json`);
  if (existsSync(target)) throw new Error(`${target} already exists; pick another --name or delete it first`);

  const renamed = prepareCollection(JSON.parse(readFileSync(from, 'utf8')) as ObsCollection, name, fileDir);
  const { collection, files } = relocateMedia(renamed, mediaDir);
  mkdirSync(mediaDir, { recursive: true });
  for (const { from: src, to } of files) {
    if (existsSync(to)) continue;
    if (existsSync(src)) copyFileSync(src, to);
    else console.warn(`  media missing, OBS will ask for it: ${src}`);
  }
  console.log(`media folder ${mediaDir}: ${files.length} source(s) re-pointed; drop this season's overlays/videos there`);

  const sceneCount = collection.sources.filter((s) => s.id === 'scene').length;
  mkdirSync(scenesDir, { recursive: true });
  writeFileSync(target, JSON.stringify(collection));
  console.log(`wrote ${target} (${sceneCount} scenes, switcher files under ${fileDir})`);
  if (!launch) return;

  const platform = process.platform;
  if (platform !== 'win32') {
    console.log(`Restart OBS with: obs --collection "${name}"`);
    return;
  }
  const exe = arg('--obs-exe') ?? defaultObsExe();
  if (!exe) throw new Error('obs64.exe not found; pass --obs-exe <path>');
  const obsExe = resolve(exe); // spawn's cwd is the exe's own folder, so a relative path would double up

  if (await isObsRunning({ exec, platform })) {
    console.log('OBS is running. Quit it now (File > Exit, confirm the prompt); waiting up to 5 min...');
    await waitFor('OBS to exit', async () => !(await isObsRunning({ exec, platform })), 5 * 60_000);
  }

  // obs64 resolves data/locale relative to its own bin/64bit directory.
  spawn(obsExe, ['--collection', name], { cwd: resolve(obsExe, '..'), detached: true, stdio: 'ignore' }).unref();
  console.log(`launched OBS --collection "${name}", waiting for websocket...`);
  await waitFor(`OBS to load "${name}"`, async () => (await currentCollection()) === name, 90_000);
  console.log(`OBS is on "${name}". Next: seed the event, then add streams in the webui.`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
