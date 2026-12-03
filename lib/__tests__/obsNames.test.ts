import { obsNames, type StreamKey } from '../obsNames';
import { buildStreamGroupName } from '../streamGroupName';

// Frozen fixture: names captured from the code paths that produced them before
// obsNames existed — createStreamGroupV2 / deleteStreamComponents in
// lib/obsClient.js, streamLabelInputName in lib/streamLabel.js,
// generateOBSSourceName in app/api/addStream/route.ts, and
// buildStreamGroupName. obsNames must reproduce every one byte for byte.
const cases: { row: StreamKey; names: ReturnType<typeof obsNames> }[] = [
  {
    row: { name: 'Palpatine', team_name: 'Jellyfish', group_name: null },
    names: {
      teamScene: 'Jellyfish',
      streamScene: 'jellyfish_palpatine_stream',
      streamInput: 'jellyfish_palpatine',
      teamText: 'jellyfish_text',
      labelInputs: {
        html: 'jellyfish_palpatine_label',
        nameText: 'jellyfish_palpatine_name_text',
        nameTextBg: 'jellyfish_palpatine_name_text_bg',
        teamBg: 'jellyfish_palpatine_team_bg',
        accent: 'jellyfish_palpatine_accent',
      },
    },
  },
  {
    // Spaces and mixed case, with a group set: the group names the scenes and
    // inputs, the team still names the shared team text.
    row: { name: 'Big  Stream', team_name: 'Red  Team', group_name: 'Merged Group' },
    names: {
      teamScene: 'Merged Group',
      streamScene: 'merged_group_big_stream_stream',
      streamInput: 'merged_group_big_stream',
      teamText: 'red_team_text',
      labelInputs: {
        html: 'merged_group_big_stream_label',
        nameText: 'merged_group_big_stream_name_text',
        nameTextBg: 'merged_group_big_stream_name_text_bg',
        teamBg: 'merged_group_big_stream_team_bg',
        accent: 'merged_group_big_stream_accent',
      },
    },
  },
  {
    // No team at all: the empty prefix yields the leading-underscore names
    // buildStreamGroupName has always produced for a solo stream.
    row: { name: 'Solo', team_name: null, group_name: null },
    names: {
      teamScene: '',
      streamScene: '_solo_stream',
      streamInput: '_solo',
      teamText: '_text',
      labelInputs: {
        html: '_solo_label',
        nameText: '_solo_name_text',
        nameTextBg: '_solo_name_text_bg',
        teamBg: '_solo_team_bg',
        accent: '_solo_accent',
      },
    },
  },
];

describe('obsNames', () => {
  it.each(cases)('reproduces every OBS name for $row.name', ({ row, names }) => {
    expect(obsNames(row)).toEqual(names);
  });

  it('is what buildStreamGroupName returns for the stream scene', () => {
    for (const { row } of cases) {
      expect(buildStreamGroupName(row)).toBe(obsNames(row).streamScene);
    }
  });
});
