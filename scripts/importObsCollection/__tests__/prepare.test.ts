import { prepareCollection, relocateMedia } from '../prepare';

const input = {
  name: 'SaT Summer 2026',
  sources: [
    { name: 'ss_large', id: 'source_switcher', settings: { current_source_file_path: 'C:/old/large.txt', current_source_file_interval: 1000, sources: [1] } },
    { name: 'ss_top_left', id: 'source_switcher', settings: { current_source_file_path: 'C:/old/top_left.txt' } },
    { name: 'ss_other', id: 'source_switcher', settings: { current_source_file_path: 'C:/old/other.txt' } },
    { name: '4-Screen', id: 'scene', settings: { items: [] } },
    { name: 'bg', id: 'image_source', settings: { file: 'C:\\Users\\x\\OBS\\SaT Summer 2025\\bg1.png', unload: false } },
    { name: 'intro', id: 'ffmpeg_source', settings: { local_file: 'C:/Users/x/OBS/SaT Summer 2025/intro.mp4', is_local_file: true, nested: { url: 'http://x/y.m3u8' } } },
    { name: 'label', id: 'browser_source', settings: { url: 'http://localhost:3000/overlay/stream/1', local_file: '' } },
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

describe('relocateMedia', () => {
  it('moves absolute media paths into the season folder by basename and lists the moves', () => {
    const before = JSON.stringify(input);
    const { collection, files } = relocateMedia(input, 'C:\\OBS\\SaT Winter 2026\\');
    expect(collection.sources[4].settings?.file).toBe('C:/OBS/SaT Winter 2026/bg1.png');
    expect(collection.sources[5].settings?.local_file).toBe('C:/OBS/SaT Winter 2026/intro.mp4');
    expect(files).toEqual([
      { from: 'C:\\Users\\x\\OBS\\SaT Summer 2025\\bg1.png', to: 'C:/OBS/SaT Winter 2026/bg1.png' },
      { from: 'C:/Users/x/OBS/SaT Summer 2025/intro.mp4', to: 'C:/OBS/SaT Winter 2026/intro.mp4' },
    ]);
    // switcher files, URLs, empty strings and the input itself are untouched
    expect(collection.sources[0].settings?.current_source_file_path).toBe('C:/old/large.txt');
    expect(collection.sources[5].settings?.nested).toEqual({ url: 'http://x/y.m3u8' });
    expect(collection.sources[6].settings).toEqual(input.sources[6].settings);
    expect(JSON.stringify(input)).toBe(before);
  });
});
