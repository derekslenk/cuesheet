/**
 * Verifies that for every stream in the DB, the stream-group name produced by
 * `setActive` exists as a `value` in each `source_switcher` source in the OBS
 * scene-collection JSON.
 *
 * PURPOSE: S4' pre-mortem kill switch — catches mismatches between what the
 * webui writes to the switcher file and what the OBS plugin's sources list
 * actually contains.
 *
 * Usage:
 *   npm run verify:switcher-coverage            # live OBS collection (user.ini SceneCollectionFile) + FILE_DIRECTORY/sources.db
 *   npx tsx scripts/verifySwitcherCoverage.ts --scene /path/to/scene.json --db /path/to/sources.db
 *
 * Exit 0 — every stream group is present in every switcher.
 * Exit 1 — entries missing, or nothing to verify (no switchers in the scene, or 0 streams
 *          in the DB) unless --allow-empty is passed.
 */

import { isMain } from '../lib/isMain';
import * as fs from 'fs';
import * as path from 'path';
import sqlite3 from 'sqlite3';
import { open } from 'sqlite';
import { TABLE_NAMES } from '../lib/constants';
import { buildStreamGroupName, type StreamGroupInput } from '../lib/streamGroupName';
import { currentCollectionFile } from './importObsCollection/obsPaths';

// ── CLI arg parsing ──────────────────────────────────────────────────────────

function parseCoverageArgs(argv: string[]): { scenePath: string; sceneSource: string; dbPath: string; allowEmpty: boolean } {
  // Default to the collection OBS is actually on; the repo export is only a fallback for machines without OBS.
  const live = currentCollectionFile();
  let scenePath = live ?? path.resolve(process.cwd(), 'obs-scene/SaT.json');
  let sceneSource = live ? 'from OBS user.ini' : 'REPO EXPORT FALLBACK, not the live OBS collection';
  let dbPath = path.join(path.resolve(process.env.FILE_DIRECTORY || './files'), 'sources.db');
  const allowEmpty = argv.includes('--allow-empty');

  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--scene' && argv[i + 1]) {
      scenePath = path.resolve(argv[++i]); sceneSource = 'from --scene';
    } else if (argv[i] === '--db' && argv[i + 1]) {
      dbPath = path.resolve(argv[++i]);
    }
  }

  return { scenePath, sceneSource, dbPath, allowEmpty };
}

// ── Type helpers ─────────────────────────────────────────────────────────────

interface SwitcherSource {
  value: string;
  [key: string]: unknown;
}

interface SceneSourceEntry {
  id: string;
  name: string;
  settings: {
    sources: SwitcherSource[];
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

interface SceneCollection {
  sources?: SceneSourceEntry[];
  [key: string]: unknown;
}

// ── Scene parsing ─────────────────────────────────────────────────────────────

function parseSwitcherCoverage(sceneJson: SceneCollection): Map<string, Set<string>> {
  const coverage = new Map<string, Set<string>>();
  for (const src of sceneJson.sources ?? []) {
    if (src.id !== 'source_switcher') continue;
    const values = new Set<string>((src.settings?.sources ?? []).map((s) => s.value));
    // If the same switcher name appears more than once, keep the larger set.
    const existing = coverage.get(src.name);
    if (!existing || values.size > existing.size) {
      coverage.set(src.name, values);
    }
  }
  return coverage;
}

// ── DB helpers ────────────────────────────────────────────────────────────────

async function queryStreams(dbFilePath: string): Promise<StreamGroupInput[]> {
  const db = await open({ filename: dbFilePath, driver: sqlite3.Database });

  try {
    // Try with group_name first (present after addGroupNameToTeams migration).
    try {
      const rows = await db.all<StreamGroupInput[]>(
        `SELECT s.name, t.team_name, t.group_name
         FROM ${TABLE_NAMES.STREAMS} s
         LEFT JOIN ${TABLE_NAMES.TEAMS} t ON s.team_id = t.team_id`,
      );
      return rows;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.includes('no such column')) throw err;
      // Fall back: teams table lacks group_name (pre-migration DB).
      const rows = await db.all<Array<{ name: string; team_name: string | null }>>(
        `SELECT s.name, t.team_name
         FROM ${TABLE_NAMES.STREAMS} s
         LEFT JOIN ${TABLE_NAMES.TEAMS} t ON s.team_id = t.team_id`,
      );
      return rows.map((r) => ({ ...r, group_name: null }));
    }
  } finally {
    await db.close();
  }
}

// ── Main ──────────────────────────────────────────────────────────────────────

export async function run(argv: string[]): Promise<void> {
  const { scenePath, sceneSource, dbPath, allowEmpty } = parseCoverageArgs(argv);

  // Step 1: Parse scene JSON.
  if (!fs.existsSync(scenePath)) {
    console.error(`❌ Scene file not found: ${scenePath}`);
    process.exitCode = 1; return;
  }

  const sceneJson = JSON.parse(fs.readFileSync(scenePath, 'utf8')) as SceneCollection;
  const switcherCoverage = parseSwitcherCoverage(sceneJson);

  // OBS only writes this file when it saves (deferred after a change, on exit), so say how old it is.
  const ageSec = Math.round((Date.now() - fs.statSync(scenePath).mtimeMs) / 1000);
  console.log(`Scene: ${scenePath} (${sceneSource}; saved ${ageSec}s ago)`);
  if (switcherCoverage.size === 0) {
    console.error('❌ No source_switcher sources found in scene file; nothing to verify.');
    if (!allowEmpty) { process.exitCode = 1; return; }
  } else {
    console.log(`  switchers: ${[...switcherCoverage.keys()].sort().join(', ')}`);
  }

  // Step 2: Load streams from DB, handling missing DB/tables gracefully.
  let streams: StreamGroupInput[] = [];

  if (!fs.existsSync(dbPath)) {
    console.log(`ℹ️  DB not found at ${dbPath} — treating as 0 streams.`);
  } else {
    try {
      streams = await queryStreams(dbPath);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('no such table')) {
        console.log(`ℹ️  Tables not yet created in DB (${msg}) — treating as 0 streams.`);
      } else {
        throw err;
      }
    }
  }

  // Step 3: Derive stream-group names (same logic as setActive:46-49).
  const streamGroupNames = streams.map(buildStreamGroupName);

  const numSwitchers = switcherCoverage.size;
  const totalExpected = streamGroupNames.length * numSwitchers;

  if (streamGroupNames.length === 0) {
    // Zero streams means nothing was verified; that is only a pass when the caller says so (--allow-empty).
    console.log(`DB: ${dbPath} — 0 streams for event ${TABLE_NAMES.STREAMS}`);
    if (allowEmpty) { console.log('✅ Switcher coverage check: 0 stream groups; nothing to verify (--allow-empty)'); return; }
    console.error('❌ Switcher coverage check: 0 streams loaded; nothing verified. Check FILE_DIRECTORY/EVENT_KEY, or pass --allow-empty.');
    process.exitCode = 1; return;
  }

  // Step 4: Check coverage per switcher.
  let totalMatched = 0;
  const missingMap = new Map<string, string[]>();

  for (const [switcherName, values] of switcherCoverage) {
    const missing: string[] = [];
    for (const sgn of streamGroupNames) {
      if (values.has(sgn)) {
        totalMatched++;
      } else {
        missing.push(sgn);
      }
    }
    if (missing.length > 0) {
      missingMap.set(switcherName, missing);
    }
  }

  // Step 5: Report.
  if (missingMap.size === 0) {
    console.log(
      `✅ Switcher coverage check: ${streamGroupNames.length} stream groups × ${numSwitchers} switchers = ${totalExpected} expected; ${totalMatched} matched`,
    );
    return;
  }

  console.error(
    `❌ Switcher coverage check: ${streamGroupNames.length} stream groups × ${numSwitchers} switchers = ${totalExpected} expected; ${totalMatched} matched`,
  );
  for (const [switcherName, missing] of [...missingMap.entries()].sort()) {
    console.error(`  Missing in ${switcherName}: ${missing.join(', ')}`);
  }
  process.exitCode = 1;
}

if (isMain(import.meta)) {
  run(process.argv.slice(2)).catch((err) => {
    console.error('Fatal error:', err);
    process.exit(1);
  });
}
