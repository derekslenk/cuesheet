import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

const home = process.env.USERPROFILE ?? process.env.HOME ?? '';

/** OBS's per-user config dir: Scoop's persist dir on Windows when present, else the platform default. */
export function obsConfigDir(): string {
  if (process.platform === 'win32') {
    const scoop = join(home, 'scoop/persist/obs-studio/config/obs-studio');
    return existsSync(scoop) ? scoop : join(process.env.APPDATA ?? '', 'obs-studio');
  }
  if (process.platform === 'darwin') return join(home, 'Library/Application Support/obs-studio');
  return join(process.env.XDG_CONFIG_HOME ?? join(home, '.config'), 'obs-studio');
}

export const defaultScenesDir = (): string => join(obsConfigDir(), 'basic/scenes');

/** The collection file OBS is currently on, from user.ini `[Basic] SceneCollectionFile` (OBS 31+), or null when unknown. */
export function currentCollectionFile(configDir: string = obsConfigDir()): string | null {
  const ini = join(configDir, 'user.ini');
  if (!existsSync(ini)) return null;
  const m = readFileSync(ini, 'utf8').match(/^SceneCollectionFile=(.+)$/m);
  return m ? join(configDir, 'basic/scenes', m[1].trim()) : null;
}
