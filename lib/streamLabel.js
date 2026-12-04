// Stream-label helpers for both renderers: the HTML overlay browser source
// (Phase 2 / US-004) and the OBS-native five-input label.
//
// Pure / dependency-injected label logic, kept OUT of obsClient.js so it is
// directly unit-testable (obsClient.js imports the ESM-only obs-websocket-js,
// which can't be required under jest). createStreamLabelBrowserSource takes an
// injected { call } exactly like streamInputConfig.createStreamInput.

const {
  PLATE_COLOR,
  ACCENT_COLOR,
  ACCENT_WIDTH,
  PLATE_TOP_Y,
  buildNameTextSettings,
  computeUnifiedPlateLayout,
} = require('./labelLayout');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Which label renderer stream creation uses (createStreamGroupV2, obsScenes). 'html' (default) = one
// transparent browser_source per stream pointing at the Next overlay page;
// 'obs' = the legacy 5-input native-text path (kept as the instant revert).
function labelRenderer() {
  return (process.env.LABEL_RENDERER || 'html').trim().toLowerCase();
}

// shutdown-when-not-visible posture for the label browser source. Default true
// bounds CEF cost (only the cell the switcher is currently showing runs a
// browser process). The Phase 2 live spike (US-005) sets this against the perf
// budget; read from env at call time so it can flip without a code change.
function labelShutdownWhenHidden() {
  const v = (process.env.LABEL_SHUTDOWN_WHEN_HIDDEN || '').trim().toLowerCase();
  if (v === '') return true;
  return !['0', 'false', 'no', 'off'].includes(v);
}

// Frame rate cap for the label browser source. The label is mostly static
// (only brief CSS entrance animations + a slow viewer poll), so a low fps cuts
// CEF CPU markedly. Default 15 — PROVISIONAL, to be confirmed by the US-005
// live spike; env-tunable (LABEL_FPS) so it can be retuned without a code
// change. Clamped to a sane integer in [1,60]; bad input falls back to 15.
function labelFps() {
  const raw = parseInt((process.env.LABEL_FPS || '').trim(), 10);
  if (!Number.isInteger(raw)) return 15;
  return Math.min(60, Math.max(1, raw));
}

// Base URL OBS's browser source uses to reach the Next app. Host-local by
// default; set LABEL_OVERLAY_BASE_URL=http://<host-ip>:3000 if OBS is remote
// (the /api auth middleware bypasses localhost/127.0.0.1/192.168.*).
function labelOverlayUrl(streamId) {
  const base = (process.env.LABEL_OVERLAY_BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
  return `${base}/overlay/stream/${streamId}`;
}

// The single per-stream label input name. Deliberately suffixed `_label` so it
// is distinct from the video source (`${group}_${stream}`) and from every
// legacy label suffix (_name_text/_name_text_bg/_team_bg/_accent) — so teardown
// matches it exactly once (see isLegacyTeamLabelInputName).
function streamLabelInputName(cleanGroupName, cleanStreamName) {
  return `${cleanGroupName}_${cleanStreamName}_label`;
}

// Predicate for the legacy per-team/per-stream NATIVE label inputs swept by
// deleteTeamComponents. Intentionally does NOT match the `_label` browser
// source (that is removed once by the generic team browser-source sweep), so a
// team teardown never double-removes the HTML label.
function isLegacyTeamLabelInputName(inputName, cleanGroupName, textSourceName) {
  return (
    inputName === `${textSourceName}_bg` ||
    (inputName.startsWith(`${cleanGroupName}_`) && (
      inputName.endsWith('_name_text') ||
      inputName.endsWith('_name_text_bg') ||
      inputName.endsWith('_team_bg') ||
      inputName.endsWith('_accent')
    ))
  );
}

// Create (or update) the one transparent browser_source that renders a stream's
// HTML label, full-canvas in its nested scene. Takes an injected { call } like
// createStreamInput so it is unit-testable with a mock OBS client.
async function createStreamLabelBrowserSource(
  { call },
  { sceneName, inputName, streamId, lockSources = true }
) {
  // Fail loud: without a streamId the URL would be /overlay/stream/undefined,
  // which renders a guaranteed NO-DATA label even though the OBS wiring
  // "succeeds". Refuse so the caller (addStream) errors and rolls back rather
  // than silently shipping a broken overlay.
  if (streamId === undefined || streamId === null) {
    throw new Error(
      `createStreamLabelBrowserSource requires a streamId for "${inputName}" — refusing to create an overlay pointing at /overlay/stream/undefined`
    );
  }
  const inputSettings = {
    url: labelOverlayUrl(streamId),
    width: 1920,
    height: 1080,
    // Cap the render framerate for this mostly-static page (fps_custom must be
    // set for OBS to honor a non-default fps). Bounds CEF CPU per label.
    fps_custom: true,
    fps: labelFps(),
    // restart_when_active:false matches the documented anti-flicker default
    // (streamInputConfig.js): under shutdown:true the page reloads on show,
    // which already replays the CSS entrance animation.
    restart_when_active: false,
    shutdown: labelShutdownWhenHidden(),
  };

  const { inputs } = await call('GetInputList');
  let created = false;
  if (!inputs.some((i) => i.inputName === inputName)) {
    try {
      await call('CreateInput', { sceneName, inputName, inputKind: 'browser_source', inputSettings });
      created = true;
      console.log('[label] Created label browser source:', inputName, inputSettings.url);
    } catch (e) {
      // 601: a concurrent ensure created it first; update theirs instead.
      if (e?.code !== 601) throw e;
    }
  }
  if (!created) {
    await call('SetInputSettings', { inputName, inputSettings, overlay: false });
    await ensureSceneItem({ call }, sceneName, inputName);
  }

  // Labels are silent; mute via the proven SetInputMute mechanism.
  await call('SetInputMute', { inputName, inputMuted: true });

  // Full-canvas, top-left (the HTML positions the plate within 1920x1080).
  const { sceneItems } = await call('GetSceneItemList', { sceneName });
  const item = sceneItems.find((it) => it.sourceName === inputName);
  if (item) {
    // A mispositioned label is still usable; don't abort the stream build over it.
    await call('SetSceneItemTransform', {
      sceneName,
      sceneItemId: item.sceneItemId,
      sceneItemTransform: { positionX: 0, positionY: 0, scaleX: 1.0, scaleY: 1.0, alignment: 5 },
    }).catch((e) => console.error('[label] Failed to position label browser source:', inputName, e.message));
    if (lockSources) {
      await call('SetSceneItemLocked', {
        sceneName,
        sceneItemId: item.sceneItemId,
        sceneItemLocked: true,
      }).catch((e) => console.error('[label] Failed to lock label browser source:', e.message));
    }
  }
  return inputName;
}

// Color-source kind preference chain, newest first, for older OBS builds.
const COLOR_SOURCE_KINDS = ['color_source_v3', 'color_source_v2', 'color_source'];
const TEXT_SOURCE_KINDS = ['text_gdiplus_v2', 'text_gdiplus', 'text_ft2_source_v2', 'text_ft2_source', 'text_source'];

// The text input kind this OBS build offers: a known kind by preference, else
// any kind with 'text' in its name.
async function textInputKind({ call }) {
  const { inputKinds } = await call('GetInputKindList');
  const kind = TEXT_SOURCE_KINDS.find((k) => inputKinds.includes(k))
    || inputKinds.find((k) => k.toLowerCase().includes('text'));
  if (!kind) throw new Error('No text input kind found');
  return kind;
}

// Ensure one of a stream's label inputs (plate box, accent bar, streamer text)
// exists with `inputSettings` applied and has an item in the scene (one is
// added only if none exists).
// CreateInput both creates the input and adds the scene item.
async function ensureLabelInput({ call }, sceneName, inputName, kinds, inputSettings) {
  const { inputs } = await call('GetInputList');
  if (!inputs.some((input) => input.inputName === inputName)) {
    let lastError;
    for (const inputKind of kinds) {
      try {
        await call('CreateInput', { sceneName, inputName, inputKind, inputSettings });
        return;
      } catch (error) {
        // 601: a concurrent ensure created it first; fall through and update it.
        if (error?.code === 601) {
          lastError = undefined;
          break;
        }
        lastError = error;
      }
    }
    if (lastError) throw lastError;
  }
  await call('SetInputSettings', { inputName, inputSettings });
  await ensureSceneItem({ call }, sceneName, inputName);
}

// Ensure `sourceName` has an item in the scene and return its id. After adding
// one, drop any a concurrent ensure added too, keeping the bottom-most.
async function ensureSceneItem({ call }, sceneName, sourceName) {
  const itemsOf = async () =>
    (await call('GetSceneItemList', { sceneName })).sceneItems.filter((item) => item.sourceName === sourceName);
  const found = await itemsOf();
  if (found.length) return found[0].sceneItemId;
  await call('CreateSceneItem', { sceneName, sourceName });
  const [keep, ...extra] = await itemsOf();
  for (const item of extra) {
    // 600: the other ensure removed this duplicate first.
    await call('RemoveSceneItem', { sceneName, sceneItemId: item.sceneItemId }).catch((e) => {
      if (e?.code !== 600) throw e;
    });
  }
  return keep.sceneItemId;
}

// Poll GetSceneItemTransform until the text source reports the same non-zero
// sourceWidth on two consecutive reads. Mid-rasterization OBS can briefly
// report transient partial sizes (observed sourceHeight 4 for a 543×95 label),
// so "first non-zero" is not trustworthy. Returns 0 if the width never
// settles, making the plate layout fall back to its font-metric estimate.
async function measureTextWidth({ call }, sceneName, sceneItemId) {
  let previousWidth = -1;
  for (let i = 0; i < 8; i++) {
    const { sceneItemTransform } = await call('GetSceneItemTransform', { sceneName, sceneItemId });
    const width = sceneItemTransform.sourceWidth || 0;
    if (width > 0 && width === previousWidth) return width;
    previousWidth = width;
    await sleep(100);
  }
  return 0;
}

// The OBS-native five-input label (LABEL_RENDERER=obs) in a stream scene: two
// plate boxes, an accent bar, the shared team text and the streamer-name text,
// measured and laid out as one plate. Creating the inputs and scene items
// throws; a missing item, lock failures and layout failures are logged.
// `teamText` must already exist (the team scene owns it); `labelInputs` holds
// the four native input names (the shape of obsNames().labelInputs).
async function ensureNativeLabel({ call }, { sceneName, teamText, labelInputs, teamName, streamName, lockSources = true }) {
  const { nameText, nameTextBg, teamBg, accent } = labelInputs;
  // Bottom-to-top: plate boxes, accent bar, then the text lines on top.
  // CreateInput/CreateSceneItem stack newest-above-oldest, so creation order
  // IS z-order. Sizes are placeholders until the measured layout below.
  await ensureLabelInput({ call }, sceneName, teamBg, COLOR_SOURCE_KINDS, { color: PLATE_COLOR, width: 800, height: 100 });
  await ensureLabelInput({ call }, sceneName, nameTextBg, COLOR_SOURCE_KINDS, { color: PLATE_COLOR, width: 800, height: 100 });
  await ensureLabelInput({ call }, sceneName, accent, COLOR_SOURCE_KINDS, { color: ACCENT_COLOR, width: ACCENT_WIDTH, height: 100 });
  await ensureSceneItem({ call }, sceneName, teamText);
  await ensureLabelInput({ call }, sceneName, nameText, [await textInputKind({ call })], buildNameTextSettings(streamName));

  const { sceneItems } = await call('GetSceneItemList', { sceneName });
  const byName = (n) => sceneItems.find((item) => item.sourceName === n);
  const teamTextItem = byName(teamText);
  const teamBgItem = byName(teamBg);
  const nameTextItem = byName(nameText);
  const nameBgItem = byName(nameTextBg);
  const accentItem = byName(accent);
  if (!(teamTextItem && teamBgItem && nameTextItem && nameBgItem && accentItem)) {
    console.error('[label] Label items missing in nested scene; skipping label layout');
    return;
  }

  // A re-added item lands on top (e.g. a plate over the team text); raise each
  // to the top bottom-to-top so every ensure restores the stacking above.
  for (const { sceneItemId } of [teamBgItem, nameBgItem, accentItem, teamTextItem, nameTextItem]) {
    await call('SetSceneItemIndex', { sceneName, sceneItemId, sceneItemIndex: sceneItems.length - 1 })
      .catch((e) => console.error('[label] Failed to restack label item:', e.message));
  }

  try {
    if (lockSources) {
      for (const { sceneItemId } of [teamTextItem, teamBgItem, nameTextItem, nameBgItem, accentItem]) {
        await call('SetSceneItemLocked', { sceneName, sceneItemId, sceneItemLocked: true })
          .catch((e) => console.error('[label] Failed to lock label item:', e.message));
      }
    }

    // Initial placement so OBS rasterizes both text sources for measuring.
    for (const { sceneItemId } of [teamTextItem, nameTextItem]) {
      await call('SetSceneItemTransform', {
        sceneName,
        sceneItemId,
        sceneItemTransform: { positionX: 960, positionY: PLATE_TOP_Y, scaleX: 1.0, scaleY: 1.0, alignment: 0 },
      });
    }

    const [teamTextWidth, nameTextWidth] = await Promise.all([
      measureTextWidth({ call }, sceneName, teamTextItem.sceneItemId),
      measureTextWidth({ call }, sceneName, nameTextItem.sceneItemId),
    ]);
    const layout = computeUnifiedPlateLayout({
      teamTextWidth,
      nameTextWidth,
      teamTextLength: teamName.length,
      nameTextLength: streamName.length,
    });

    await call('SetInputSettings', { inputName: teamBg, inputSettings: { width: layout.plateWidth, height: layout.topBoxHeight } });
    await call('SetInputSettings', { inputName: nameTextBg, inputSettings: { width: layout.plateWidth, height: layout.bottomBoxHeight } });
    await call('SetInputSettings', { inputName: accent, inputSettings: { width: ACCENT_WIDTH, height: layout.plateHeight } });

    // Boxes anchor at their center (alignment 0), text lines at their left
    // edge vertically centered (1), the accent bar at its top-left (5).
    const placements = [
      [teamBgItem, layout.boxCenterX, layout.topBoxCenterY, 0],
      [nameBgItem, layout.boxCenterX, layout.bottomBoxCenterY, 0],
      [teamTextItem, layout.textX, layout.teamTextCenterY, 1],
      [nameTextItem, layout.textX, layout.nameTextCenterY, 1],
      [accentItem, layout.accentX, layout.accentY, 5],
    ];
    for (const [item, positionX, positionY, alignment] of placements) {
      await call('SetSceneItemTransform', {
        sceneName,
        sceneItemId: item.sceneItemId,
        sceneItemTransform: { positionX, positionY, scaleX: 1.0, scaleY: 1.0, alignment },
      });
    }
  } catch (positionError) {
    console.error('[label] Failed to lay out labels:', positionError.message || positionError);
  }
}

module.exports = {
  textInputKind,
  ensureSceneItem,
  ensureNativeLabel,
  labelRenderer,
  labelShutdownWhenHidden,
  labelFps,
  labelOverlayUrl,
  streamLabelInputName,
  isLegacyTeamLabelInputName,
  createStreamLabelBrowserSource,
};
