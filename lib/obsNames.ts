/**
 * Every OBS object name a stream or team owns, from one pure function.
 *
 * Client-safe: imports only the clean-name rule. Derives the names the create
 * and teardown paths use today; once the lifecycle module delegates to it, a
 * rename is a one-place change and whatever is created is also torn down.
 */
import { cleanObsName } from './cleanObsName';

export interface TeamRow {
  team_name: string | null;
  group_name?: string | null;
}

export interface StreamNamingInput extends TeamRow {
  name: string;
}

export interface StreamRow extends StreamNamingInput {
  id: number;
  url: string;
}

export interface ObsNames {
  /** Team scene: the group name, else the team name, verbatim. */
  teamScene: string;
  /** Stream scene; also what setActive writes to the switcher file. */
  streamScene: string;
  /** Stream input, whatever its kind; equals the persisted obs_source_name. */
  streamInput: string;
  /** Shared per-team text input, named off the team even when a group is set. */
  teamText: string;
  /** Per-stream label inputs: the HTML renderer's one, and the native renderer's four. */
  labelInputs: { html: string; nameText: string; nameTextBg: string; teamBg: string; accent: string };
}

export function obsNames(row: StreamNamingInput): ObsNames {
  const teamScene = row.group_name || row.team_name || '';
  const prefix = `${cleanObsName(teamScene)}_${cleanObsName(row.name)}`;
  const nameText = `${prefix}_name_text`;
  return {
    teamScene,
    streamScene: `${prefix}_stream`,
    streamInput: prefix,
    teamText: `${cleanObsName(row.team_name ?? '')}_text`,
    labelInputs: {
      html: `${prefix}_label`,
      nameText,
      nameTextBg: `${nameText}_bg`,
      teamBg: `${prefix}_team_bg`,
      accent: `${prefix}_accent`,
    },
  };
}
