// Teardown order is load-bearing: RemoveScene on a scene a source switcher still
// references crashes OBS. Drives the real deleteStreamComponents through a fake
// obs-websocket client and asserts it stops before RemoveScene when a detach fails.
jest.mock('obs-websocket-js', () => {
  const call = jest.fn();
  class OBSWebSocket {
    constructor() {
      this.identified = false;
      this.call = call;
    }
    on() {}
    async connect() {
      this.identified = true;
    }
  }
  return { OBSWebSocket, __call: call };
});

const { __call: call } = require('obs-websocket-js');
const { deleteStreamComponents } = require('../obsClient');

const SCENE = 'alpha_nova_stream';

function fakeObs({ failSwitcher, code }) {
  call.mockImplementation(async (request, args) => {
    if (request === 'GetInputSettings') {
      if (args.inputName === failSwitcher) throw Object.assign(new Error('detach failed'), { code });
      return { inputSettings: { sources: [{ value: SCENE }] } };
    }
    if (request === 'GetSceneItemList') return { sceneItems: [] };
    if (request === 'GetInputList') return { inputs: [] };
    return {};
  });
}

const requestsMade = () => call.mock.calls.map(([request]) => request);

describe('deleteStreamComponents teardown order', () => {
  beforeEach(() => {
    call.mockReset();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  it('aborts before RemoveScene when a switcher detach fails', async () => {
    fakeObs({ failSwitcher: 'ss_left', code: 207 });

    await expect(deleteStreamComponents('Nova', 'Alpha', 'Alpha')).rejects.toThrow(/could not detach it from ss_left/);

    expect(requestsMade()).not.toContain('RemoveScene');
    expect(requestsMade()).not.toContain('RemoveSceneItem');
    expect(requestsMade()).not.toContain('RemoveInput');
  });

  it('treats a missing switcher (code 600) as nothing to detach and proceeds', async () => {
    fakeObs({ failSwitcher: 'ss_left', code: 600 });

    await expect(deleteStreamComponents('Nova', 'Alpha', 'Alpha')).resolves.toMatchObject({ success: true });

    expect(requestsMade()).toContain('RemoveScene');
  });
});
