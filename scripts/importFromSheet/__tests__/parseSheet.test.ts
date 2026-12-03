import { sanitizeString } from '../../../lib/security';
import { displayName, normalizeName, parseSheet } from '../parseSheet';

// One team block: row 0 names (col 2 = team, col 1 = slot number), row 1 Discord IDs, row 2 Twitch URLs.
// Role columns start at index 4 (Key Courier, Tank, Healer, DPS, DPS, Standby, Standby).
const rows = [
  ['Helper', '#', 'Team', '', 'Key Courier', 'Tank', 'Healer', 'DPS', 'DPS', 'Standby', 'Standby'],
  ['A', '1', 'Team A', '', 'Tom & Jerry', 'Kris / Leuv', 'Plain', '<>', '  Two   Spaces ', '', 'NoUrl'],
  ['A', '', '', '', 'disc1', 'disc2', 'disc3', 'disc4', 'disc5', '', 'disc7'],
  ['A', '', '', '', 'https://www.twitch.tv/tom/', 'twitch.tv/Kris', 'http://twitch.tv/plain', 'twitch.tv/angle', 'twitch.tv/two', '', ''],
  ['B', '2', 'YOURTEAMNAMEHERE', '', 'Tmpl', '', '', '', '', '', ''],
  ['B', '', '', '', '', '', '', '', '', '', ''],
  ['B', '', '', '', 'twitch.tv/tmpl', '', '', '', '', '', ''],
];

describe('parseSheet', () => {
  it('builds streamers with server-stable display names, lowercased logins and roles; skips header and template', () => {
    const teams = parseSheet(rows);
    expect(teams.map((t) => t.name)).toEqual(['Team A']);
    expect(teams[0].streamers).toEqual([
      { team: 'Team A', name: 'Tom Jerry', login: 'tom', role: 'Key Courier' },
      { team: 'Team A', name: 'Kris Leuv', login: 'kris', role: 'Tank' },
      { team: 'Team A', name: 'Plain', login: 'plain', role: 'Healer' },
      { team: 'Team A', name: 'angle', login: 'angle', role: 'DPS' }, // all-stripped name falls back to login
      { team: 'Team A', name: 'Two Spaces', login: 'two', role: 'DPS' },
    ]);
  });

  it('display names are a fixed point of the server sanitizer, so re-runs compare equal', () => {
    for (const raw of ['Kris/Leuv', 'Kris / Leuv', 'Tom & Jerry', ' a  "b" ', '<>', `Kris${' '.repeat(96)}Leuv`, 'x'.repeat(99) + '😀']) {
      const name = displayName(raw, 'login');
      // what addStream stores, then what the re-run diff compares it against
      expect(normalizeName(sanitizeString(name))).toBe(name);
    }
  });

  it('a long whitespace run is collapsed before the 100-char server cap can truncate it', () => {
    expect(displayName(`Kris${' '.repeat(96)}Leuv`, 'kris')).toBe('Kris Leuv');
  });
});
