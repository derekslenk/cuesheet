/**
 * obsNames, and buildStreamGroupName which delegates to it, are imported by
 * processes that never load the database constants (streamdeck, load driver).
 * Neither may fail to import because EVENT_KEY is malformed: that validation
 * belongs to the table-name code, not to naming.
 */
describe('naming imports without EVENT_KEY validation', () => {
  const saved = process.env.EVENT_KEY;
  afterEach(() => {
    if (saved === undefined) delete process.env.EVENT_KEY;
    else process.env.EVENT_KEY = saved;
  });

  it('buildStreamGroupName loads and works under a malformed EVENT_KEY', async () => {
    process.env.EVENT_KEY = 'Worlds-2027';
    let name = '';
    await expect(
      jest.isolateModulesAsync(async () => {
        const { buildStreamGroupName } = await import('../streamGroupName');
        name = buildStreamGroupName({ name: 'Solo', team_name: null, group_name: null });
      })
    ).resolves.toBeUndefined();
    expect(name).toBe('_solo_stream');
  });
});
