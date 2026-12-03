import { copyFileSync, existsSync, mkdirSync, renameSync } from 'fs';
import type { MediaMove } from './prepare';

/**
 * Creates `mediaDir` and copies each move's source file there. A target that
 * already exists is left alone, so a re-run never clobbers an asset the operator
 * has already swapped in for this season. Copies go via a .tmp file and a rename,
 * so an interrupted copy (Ctrl-C mid-video) never leaves a truncated target that
 * the next run would keep. Missing sources are returned, not thrown.
 */
export function seedMedia(files: MediaMove[], mediaDir: string): { copied: number; missing: string[] } {
  mkdirSync(mediaDir, { recursive: true });
  let copied = 0;
  const missing: string[] = [];
  for (const { from, to } of files) {
    if (existsSync(to)) continue;
    if (!existsSync(from)) { missing.push(from); continue; }
    copyFileSync(from, `${to}.tmp`);
    renameSync(`${to}.tmp`, to);
    copied++;
  }
  return { copied, missing };
}
