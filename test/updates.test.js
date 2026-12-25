const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createUpdates } = require('../src/updates');

// Stands in for electron-updater, which needs a packaged app and the network.
function setup({ found = { isUpdateAvailable: true, updateInfo: { version: '1.3.0' } } } = {}) {
  const did = [];
  const state = { inCall: false, changes: 0, download: Promise.withResolvers() };
  const updater = Object.assign(new EventEmitter(), {
    autoDownload: true,
    checkForUpdates: async () => { did.push('check'); if (found instanceof Error) throw found; return found; },
    downloadUpdate: () => { did.push('download'); return state.download.promise; },
    quitAndInstall: () => did.push('install'),
  });
  const updates = createUpdates({ updater, inCall: () => state.inCall, onChange: () => { state.changes++; } });
  return { updates, updater, state, did };
}

test('a new version is offered, and nothing is downloaded before the user agrees', async () => {
  const { updates, updater, state, did } = setup();
  assert.equal(updates.state(), null);
  await updates.check();
  assert.deepEqual(updates.state(), { version: '1.3.0', percent: null, waiting: false, problem: null });
  assert.equal(state.changes, 1);
  assert.equal(updater.autoDownload, false);
  assert.deepEqual(did, ['check']);
});

test('nothing is offered when Cheetah is current, runs from source, or cannot reach GitHub', async () => {
  for (const found of [{ isUpdateAvailable: false, updateInfo: { version: '1.1.0' } }, null, new Error('net::ERR_INTERNET_DISCONNECTED')]) {
    const { updates, state } = setup({ found });
    await updates.check();
    assert.equal(updates.state(), null);
    assert.equal(state.changes, 0);
  }
});

test('after the user agrees it downloads, shows progress and installs', async () => {
  const { updates, updater, state, did } = setup();
  await updates.check();
  const done = updates.install();
  assert.equal(updates.state().percent, 0);
  updater.emit('download-progress', { percent: 41.7 });
  assert.equal(updates.state().percent, 41);
  updates.install(); // a second click
  state.download.resolve();
  await done;
  assert.deepEqual(did, ['check', 'download', 'install']);
});

test('an update never closes Cheetah during a call', async () => {
  const { updates, state, did } = setup();
  await updates.check();
  const done = updates.install();
  state.inCall = true; // started while it was downloading
  state.download.resolve();
  await done;
  assert.deepEqual(did, ['check', 'download']);
  assert.equal(updates.state().waiting, true);
});

test('a failed download says so and can be tried again', async () => {
  const { updates, updater, state, did } = setup();
  await updates.check();
  const first = updates.install();
  updater.emit('error', new Error('sha512 checksum mismatch')); // electron-updater reports a failure both ways
  state.download.reject(new Error('sha512 checksum mismatch'));
  await first;
  assert.deepEqual(updates.state(), { version: '1.3.0', percent: null, waiting: false, problem: 'The update could not be installed' });
  state.download = Promise.withResolvers();
  const second = updates.install();
  assert.equal(updates.state().problem, null);
  state.download.resolve();
  await second;
  assert.deepEqual(did, ['check', 'download', 'download', 'install']);
});

test('an installer that will not start is reported instead of leaving the download at 100%', async () => {
  const { updates, updater, state } = setup();
  await updates.check();
  state.download.resolve();
  await updates.install();
  updater.emit('error', new Error('spawn EPERM'));
  assert.equal(updates.state().problem, 'The update could not be installed');
});

test('update checks do not carry an ID for this PC', () => {
  assert.deepEqual(setup().updater.requestHeaders, { 'x-user-staging-id': '' });
});
