import { prepareCollection } from '../prepare';

const input = {
  name: 'SaT Summer 2026',
  sources: [
    { name: 'ss_large', id: 'source_switcher', settings: { current_source_file_path: 'C:/old/large.txt', current_source_file_interval: 1000, sources: [1] } },
    { name: 'ss_top_left', id: 'source_switcher', settings: { current_source_file_path: 'C:/old/top_left.txt' } },
    { name: 'ss_other', id: 'source_switcher', settings: { current_source_file_path: 'C:/old/other.txt' } },
    { name: '4-Screen', id: 'scene', settings: { items: [] } },
  ],
  scene_order: [{ name: '4-Screen' }],
};

describe('prepareCollection', () => {
  it('renames, remaps the canonical switchers, and leaves the rest alone', () => {
    const out = prepareCollection(input, 'SaT Winter 2026', 'C:\\OBS\\source-switching\\');
    expect(out.name).toBe('SaT Winter 2026');
    expect(out.sources[0].settings).toEqual({ current_source_file_path: 'C:/OBS/source-switching/large.txt', current_source_file_interval: 1000, sources: [1] });
    expect(out.sources[1].settings?.current_source_file_path).toBe('C:/OBS/source-switching/top_left.txt');
    expect(out.sources[2].settings?.current_source_file_path).toBe('C:/old/other.txt');
    expect(out.sources[3]).toEqual(input.sources[3]);
    expect(out.scene_order).toEqual(input.scene_order);
  });

  it('does not mutate its input', () => {
    const before = JSON.stringify(input);
    prepareCollection(input, 'x', '/tmp');
    expect(JSON.stringify(input)).toBe(before);
  });
});
