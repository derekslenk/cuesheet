/**
 * Derives the stream-group name that setActive writes to the switcher file.
 *
 * Kept as the entry point its callers (routes, scripts, the client page)
 * already use; the naming rule itself lives in obsNames.
 */
import { obsNames, type StreamNamingInput } from './obsNames';

export type StreamGroupInput = StreamNamingInput;

/**
 * Returns the stream-group name for a given stream row, e.g.
 * `jellyfish_palpatine_stream`.
 */
export function buildStreamGroupName(stream: StreamGroupInput): string {
  return obsNames(stream).streamScene;
}
