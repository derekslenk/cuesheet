export interface StreamlinkCmdInput {
  upstreamUrl: string;
  quality?: string;
  streamlinkPath?: string;
  /**
   * Twitch OAuth token (the account's `auth-token`). When set, it is sent as an
   * `Authorization: OAuth <token>` API header. With a Twitch Turbo account this
   * yields genuinely ad-free streams (no ad-break gaps); without Turbo it has
   * no ad effect. Kept out of code/git — supplied via the TWITCH_OAUTH_TOKEN
   * env var by the runtime.
   */
  oauthToken?: string;
}

export interface StreamlinkCmd {
  cmd: string;
  args: string[];
}

export function buildStreamlinkCmd(input: StreamlinkCmdInput): StreamlinkCmd {
  const quality = input.quality ?? 'best';
  const args = ['--stdout', '--hls-live-restart'];
  // Authenticated requests can prevent ads outright (Turbo). streamlink filters
  // ad segments automatically since 7.5.0, so --twitch-disable-ads is obsolete
  // and intentionally omitted.
  const token = input.oauthToken?.trim();
  if (token) {
    args.push('--twitch-api-header', `Authorization=OAuth ${token}`);
  }
  args.push(input.upstreamUrl, quality);
  return {
    cmd: input.streamlinkPath ?? 'streamlink',
    args,
  };
}

export interface FfmpegRelayInput {
  port: number;
  ffmpegPath?: string;
}

export interface FfmpegRelayCmd {
  cmd: string;
  args: string[];
  obsInputUrl: string;
}

/**
 * Builds the streamlink→ffmpeg relay command: copies (no re-encode) the
 * MPEG-TS straight to the OBS UDP port. Single output on purpose — a second
 * tee leg (the removed in-browser preview) shared ffmpeg's write loop and
 * periodically stalled the OBS feed.
 */
export function buildFfmpegRelayCmd(input: FfmpegRelayInput): FfmpegRelayCmd {
  if (!Number.isInteger(input.port) || input.port < 1 || input.port > 65535) {
    throw new RangeError(`port must be an integer in [1, 65535], got ${input.port}`);
  }
  const obsTarget = `udp://127.0.0.1:${input.port}?pkt_size=1316`;
  const obsInputUrl = `udp://127.0.0.1:${input.port}`;
  const cmd = input.ffmpegPath ?? 'ffmpeg';
  return {
    cmd,
    args: ['-re', '-i', 'pipe:0', '-c', 'copy', '-f', 'mpegts', obsTarget],
    obsInputUrl,
  };
}
