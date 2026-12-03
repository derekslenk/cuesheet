import { mkdtempSync, writeFileSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { currentCollectionFile } from '../obsPaths';

describe('currentCollectionFile', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'obscfg-')); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  it('reads SceneCollectionFile from user.ini and resolves it under basic/scenes', () => {
    writeFileSync(join(dir, 'user.ini'), '[General]\r\nConfirmOnExit=true\r\n\r\n[Basic]\r\nSceneCollection=SaT Winter 2026\r\nSceneCollectionFile=SaT_Winter_2026.json\r\n');
    expect(currentCollectionFile(dir)).toBe(join(dir, 'basic/scenes', 'SaT_Winter_2026.json'));
  });

  it('returns null without user.ini or without the key', () => {
    expect(currentCollectionFile(dir)).toBeNull();
    writeFileSync(join(dir, 'user.ini'), '[Basic]\nProfile=Untitled\n');
    expect(currentCollectionFile(dir)).toBeNull();
  });
});
