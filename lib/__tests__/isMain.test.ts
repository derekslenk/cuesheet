import path from 'path';
import { isMain } from '../isMain';

const meta = (m: Partial<ImportMeta>) => m as ImportMeta;

describe('isMain', () => {
  const argv = process.argv;
  afterEach(() => { process.argv = argv; });

  it('trusts import.meta.main when the runtime sets it (bun, node >= 24.2)', () => {
    expect(isMain(meta({ main: true, filename: '/x/a.ts' }))).toBe(true);
    expect(isMain(meta({ main: false, filename: path.resolve(process.argv[1]) }))).toBe(false);
  });

  it('falls back to argv[1] when main is undefined (tsx)', () => {
    process.argv = ['node', '/x/a.ts'];
    expect(isMain(meta({ filename: path.resolve('/x/a.ts') }))).toBe(true);
    expect(isMain(meta({ filename: path.resolve('/x/b.ts') }))).toBe(false);
    process.argv = ['node'];
    expect(isMain(meta({ filename: path.resolve('/x/a.ts') }))).toBe(false);
  });
});
