/**
 * The one rule that turns a team, group or stream name into an OBS-safe name.
 * Side-effect free on purpose: the naming leaf and the stream-group-name
 * helper are imported by processes that never load the database constants,
 * and must not trip EVENT_KEY validation on import.
 */
export function cleanObsName(name: string): string {
    return name.toLowerCase().replace(/\s+/g, '_');
}
