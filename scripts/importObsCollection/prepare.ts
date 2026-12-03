import { SOURCE_SWITCHER_NAMES } from '../../lib/constants';

interface ObsSource { name: string; id: string; settings?: Record<string, unknown> }
export interface ObsCollection { name: string; sources: ObsSource[]; [k: string]: unknown }

const toPosix = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '');
const isAbsPath = (v: unknown): v is string => typeof v === 'string' && /^([A-Za-z]:[\\/]|\/)/.test(v);

/**
 * Pure: returns a copy of an exported scene collection renamed to `name`, with the
 * 7 source_switcher inputs pointed at `${fileDir}/${screen}.txt`. Everything else
 * (scenes, layout, transitions) is carried over unchanged.
 */
export function prepareCollection(input: ObsCollection, name: string, fileDir: string): ObsCollection {
  const dir = toPosix(fileDir);
  const switchers = new Set<string>(SOURCE_SWITCHER_NAMES);
  const out: ObsCollection = JSON.parse(JSON.stringify(input));
  out.name = name;
  for (const s of out.sources) {
    if (s.id !== 'source_switcher' || !switchers.has(s.name)) continue;
    s.settings = { ...s.settings, current_source_file_path: `${dir}/${s.name.replace(/^ss_/, '')}.txt` };
  }
  return out;
}

export interface MediaMove { from: string; to: string }

/**
 * Pure: points every absolute media path in non-switcher source settings (image
 * files, videos, local HTML) at `${mediaDir}/<basename>` and lists the moves, so
 * the caller can create the season folder and seed it from the previous files.
 */
export function relocateMedia(input: ObsCollection, mediaDir: string): { collection: ObsCollection; files: MediaMove[] } {
  const dir = toPosix(mediaDir);
  const collection: ObsCollection = JSON.parse(JSON.stringify(input));
  const files: MediaMove[] = [];
  const walk = (o: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(o)) {
      if (isAbsPath(v)) {
        const to = `${dir}/${v.split(/[\\/]/).pop()}`;
        if (to !== v) files.push({ from: v, to });
        o[k] = to;
      } else if (v && typeof v === 'object') walk(v as Record<string, unknown>);
    }
  };
  for (const s of collection.sources) if (s.id !== 'source_switcher' && s.settings) walk(s.settings);
  return { collection, files };
}
