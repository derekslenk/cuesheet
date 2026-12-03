import { mkdtempSync, writeFileSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { collectionNameTaken } from '../collectionNameTaken';

describe('collectionNameTaken', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'scenes-')); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  it('finds a same-named collection under another filename, ignoring our own file and junk', () => {
    const ours = join(dir, 'SaT_Winter_2026.json');
    writeFileSync(ours, JSON.stringify({ name: 'SaT Winter 2026' }));
    writeFileSync(join(dir, 'Untitled.json'), JSON.stringify({ name: 'Untitled' }));
    writeFileSync(join(dir, 'Untitled.json.bak'), JSON.stringify({ name: 'SaT Winter 2026' }));
    writeFileSync(join(dir, 'broken.json'), '{not json');

    expect(collectionNameTaken(dir, 'SaT Winter 2026', ours)).toBeNull();

    writeFileSync(join(dir, 'SaT_Winter_2026 (2).json'), JSON.stringify({ name: 'SaT Winter 2026' }));
    expect(collectionNameTaken(dir, 'SaT Winter 2026', ours)).toBe(join(dir, 'SaT_Winter_2026 (2).json'));
  });
});
