import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { seedMedia } from '../seedMedia';

describe('seedMedia', () => {
  let root: string;
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'seed-')); });
  afterEach(() => { rmSync(root, { recursive: true, force: true }); });

  it('creates the folder, copies missing targets, keeps existing ones, and reports missing sources', () => {
    const old = join(root, 'old');
    const season = join(root, 'season', 'nested');
    writeFileSync(join(root, 'bg.png'), 'summer-bg');
    writeFileSync(join(root, 'intro.mp4'), 'summer-intro');
    const files = [
      { from: join(root, 'bg.png'), to: join(season, 'bg.png') },
      { from: join(root, 'intro.mp4'), to: join(season, 'intro.mp4') },
      { from: join(old, 'gone.png'), to: join(season, 'gone.png') },
    ];

    expect(seedMedia(files, season)).toEqual({ copied: 2, missing: [join(old, 'gone.png')] });
    expect(readFileSync(join(season, 'bg.png'), 'utf8')).toBe('summer-bg');
    expect(existsSync(join(season, 'gone.png'))).toBe(false);
    expect(existsSync(join(season, 'bg.png.tmp'))).toBe(false);

    // a leftover .tmp from an interrupted copy is overwritten, never kept as the target
    writeFileSync(join(season, 'intro.mp4.tmp'), 'half');
    rmSync(join(season, 'intro.mp4'));
    expect(seedMedia(files, season).copied).toBe(1);
    expect(readFileSync(join(season, 'intro.mp4'), 'utf8')).toBe('summer-intro');

    // operator swaps in this season's asset, then re-runs: it must survive
    writeFileSync(join(season, 'bg.png'), 'winter-bg');
    expect(seedMedia(files, season)).toEqual({ copied: 0, missing: [join(old, 'gone.png')] });
    expect(readFileSync(join(season, 'bg.png'), 'utf8')).toBe('winter-bg');
  });
});
