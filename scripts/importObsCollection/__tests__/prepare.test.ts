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
    { name: 'already', id: 'image_source', settings: { file: 'C:\\OBS\\SaT Winter 2026\\logo.png' } },
    { name: 'slides', id: 'slideshow', settings: { files: [{ value: 'C:/OBS/old/' }, { value: 'C:/' }] } },
  ],
  scene_order: [{ name: '4-Screen' }],
};
const src = (c: { sources: { name: string; settings?: Record<string, unknown> }[] }, name: string) => c.sources.find((s) => s.name === name)!.settings!;

describe('prepareCollection', () => {
  it('renames, remaps the canonical switchers, and leaves the rest alone', () => {
    const out = prepareCollection(input, 'SaT Winter 2026', 'C:\\OBS\\source-switching\\');
    expect(out.name).toBe('SaT Winter 2026');
    expect(src(out, 'ss_large')).toEqual({ current_source_file_path: 'C:/OBS/source-switching/large.txt', current_source_file_interval: 1000, sources: [1] });
    expect(src(out, 'ss_top_left').current_source_file_path).toBe('C:/OBS/source-switching/top_left.txt');
    expect(src(out, 'ss_other').current_source_file_path).toBe('C:/old/other.txt');
    expect(src(out, '4-Screen')).toEqual(src(input, '4-Screen'));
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
    expect(src(collection, 'bg').file).toBe('C:/OBS/SaT Winter 2026/bg1.png');
    expect(src(collection, 'intro').local_file).toBe('C:/OBS/SaT Winter 2026/intro.mp4');
    expect(files).toEqual([
      { from: 'C:\\Users\\x\\OBS\\SaT Summer 2025\\bg1.png', to: 'C:/OBS/SaT Winter 2026/bg1.png' },
      { from: 'C:/Users/x/OBS/SaT Summer 2025/intro.mp4', to: 'C:/OBS/SaT Winter 2026/intro.mp4' },
    ]);
    // switcher files, URLs, empty strings and the input itself are untouched
    expect(src(collection, 'ss_large').current_source_file_path).toBe('C:/old/large.txt');
    expect(src(collection, 'intro').nested).toEqual({ url: 'http://x/y.m3u8' });
    expect(src(collection, 'label')).toEqual(src(input, 'label'));
    // a file already in the season folder (any slash style) is normalised, not listed as a move
    expect(src(collection, 'already').file).toBe('C:/OBS/SaT Winter 2026/logo.png');
    // directories and drive roots have no basename and are left alone
    expect(src(collection, 'slides').files).toEqual([{ value: 'C:/OBS/old/' }, { value: 'C:/' }]);
    expect(JSON.stringify(input)).toBe(before);
  });

  it('refuses two different files that would share a basename', () => {
    const two = { name: 'n', sources: [
      { name: 'a', id: 'image_source', settings: { file: 'C:/a/bg.png' } },
      { name: 'b', id: 'image_source', settings: { file: 'C:/b/bg.png' } },
    ] };
    expect(() => relocateMedia(two, 'C:/OBS/S')).toThrow(/bg\.png/);
  });
});
