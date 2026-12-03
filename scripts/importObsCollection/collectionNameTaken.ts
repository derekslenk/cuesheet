import { readdirSync, readFileSync } from 'fs';
import { join, resolve } from 'path';

/**
 * Path of another file in `scenesDir` that already defines a collection named
 * `name`, or null. OBS resolves `--collection` by the `name` field inside each
 * JSON, not by filename, so a same-named collection under a different filename
 * would make it ambiguous which one OBS loads. `except` is the file we own.
 */
export function collectionNameTaken(scenesDir: string, name: string, except: string): string | null {
  for (const f of readdirSync(scenesDir).filter((f) => f.endsWith('.json'))) {
    const p = join(scenesDir, f);
    if (resolve(p) === resolve(except)) continue;
    try { if (JSON.parse(readFileSync(p, 'utf8')).name === name) return p; } catch { /* not a collection file */ }
  }
  return null;
}
