import { SOURCE_SWITCHER_NAMES } from '../../lib/constants';

interface ObsSource { name: string; id: string; settings?: Record<string, unknown> }
export interface ObsCollection { name: string; sources: ObsSource[]; [k: string]: unknown }

/**
 * Pure: returns a copy of an exported scene collection renamed to `name`, with the
 * 7 source_switcher inputs pointed at `${fileDir}/${screen}.txt`. Everything else
 * (scenes, layout, transitions) is carried over unchanged.
 */
export function prepareCollection(input: ObsCollection, name: string, fileDir: string): ObsCollection {
  const dir = fileDir.replace(/\\/g, '/').replace(/\/+$/, '');
  const switchers = new Set<string>(SOURCE_SWITCHER_NAMES);
  const out: ObsCollection = JSON.parse(JSON.stringify(input));
  out.name = name;
  for (const s of out.sources) {
    if (s.id !== 'source_switcher' || !switchers.has(s.name)) continue;
    s.settings = { ...s.settings, current_source_file_path: `${dir}/${s.name.replace(/^ss_/, '')}.txt` };
  }
  return out;
}
