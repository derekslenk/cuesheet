/**
 * The one rule that turns a team_name, group_name or stream name into an
 * OBS-safe name. Side-effect free on purpose: obsNames and buildStreamGroupName
 * are imported by processes that never load the database constants, and must
 * not trip EVENT_KEY validation on import.
 */
export function cleanObsName(name: string): string {
    return name.toLowerCase().replace(/\s+/g, '_');
}
