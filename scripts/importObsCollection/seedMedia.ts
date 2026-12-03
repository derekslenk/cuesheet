import { copyFileSync, existsSync, mkdirSync } from 'fs';
import type { MediaMove } from './prepare';

/**
 * Creates `mediaDir` and copies each move's source file there. A target that
 * already exists is left alone, so a re-run never clobbers an asset the operator
 * has already swapped in for this season. Missing sources are returned, not thrown.
 */
export function seedMedia(files: MediaMove[], mediaDir: string): { copied: number; missing: string[] } {
  mkdirSync(mediaDir, { recursive: true });
  let copied = 0;
  const missing: string[] = [];
  for (const { from, to } of files) {
    if (existsSync(to)) continue;
    if (existsSync(from)) { copyFileSync(from, to); copied++; } else missing.push(from);
  }
  return { copied, missing };
}
