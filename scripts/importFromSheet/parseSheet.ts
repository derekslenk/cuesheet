import { sanitizeString } from '../../lib/security';

/**
 * Pure sheet interpretation for scripts/importFromSheet.ts. The signup sheet
 * lays each team out as a 3-row block: display names, Discord IDs, Twitch URLs.
 */

export const ROLE_COLUMNS: Array<{ index: number; role: string }> = [
  { index: 4, role: 'Key Courier' },
  { index: 5, role: 'Tank' },
  { index: 6, role: 'Healer' },
  { index: 7, role: 'DPS' },
  { index: 8, role: 'DPS' },
  { index: 9, role: 'Standby' },
  { index: 10, role: 'Standby' },
];

export const TEMPLATE_TEAM_NAME = 'YOURTEAMNAMEHERE';

export interface SheetStreamer {
  team: string;
  name: string;
  login: string;
  role: string;
}

export interface SheetTeam {
  name: string;
  streamers: SheetStreamer[];
}

/** Accepts https://www.twitch.tv/x, http://, bare twitch.tv/x, trailing slashes. */
export function extractTwitchLogin(value: string | undefined): string | null {
  if (!value) return null;
  const match = value.match(/twitch\.tv\/([A-Za-z0-9_]+)/i);
  return match ? match[1].toLowerCase() : null;
}

export function normalizeName(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/**
 * The display name as the server will store it. addStream runs sanitizeString
 * (strips < > " / \ &, caps at 100 chars), and the re-run diff compares
 * normalizeName(stored) with this value. Normalize before so the cap never eats a
 * whitespace run, then again to collapse the gap a stripped character leaves:
 * "Kris / Leuv" -> "Kris Leuv" on the sheet, on the server, and on every re-run.
 */
export function displayName(raw: string | undefined, login: string): string {
  return normalizeName(sanitizeString(normalizeName(raw ?? ''))) || login;
}

export function parseSheet(rows: string[][]): SheetTeam[] {
  // Group consecutive rows sharing the same non-empty column A into blocks.
  const blocks: string[][][] = [];
  let current: string[][] = [];
  let currentKey = '';
  for (const row of rows) {
    const key = (row[0] ?? '').trim();
    if (key && key === currentKey) {
      current.push(row);
    } else {
      if (current.length > 0) blocks.push(current);
      current = key ? [row] : [];
      currentKey = key;
    }
  }
  if (current.length > 0) blocks.push(current);

  const teams: SheetTeam[] = [];
  for (const block of blocks) {
    const [names, , urls] = [block[0], block[1], block[2]];
    const teamName = (names[2] ?? '').trim() || (names[0] ?? '').trim();
    const slotNumber = (names[1] ?? '').trim();
    // Skip the header block ("Helper"/"#") and the signup template.
    if (!teamName || teamName === TEMPLATE_TEAM_NAME || !/^\d+$/.test(slotNumber)) continue;
    if (!urls) continue; // block too short to carry Twitch URLs

    const streamers: SheetStreamer[] = [];
    for (const { index, role } of ROLE_COLUMNS) {
      const login = extractTwitchLogin(urls[index]);
      if (!login) continue;
      streamers.push({ team: teamName, name: displayName(names[index], login), login, role });
    }
    teams.push({ name: teamName, streamers });
  }
  return teams;
}
