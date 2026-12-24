const test = require('node:test');
const assert = require('node:assert/strict');
const { createConnection } = require('../src/connection');

const REJECTED = Object.assign(new Error('Sign in again'), { code: 'subscription_sharing_invalid_user' });

function setup() {
  const settings = { provider: 'chatgpt', fast: false };
  const secrets = { claudeKey: null };
  const made = [];
  const folders = {}; // dir -> { promise, resolve, reject }
  const state = { signedIn: true, renews: true, renewals: 0, models: [], fail: [] };
  const connection = createConnection({
    config: { get: () => ({ ...settings }), getSecret: (name) => secrets[name] },
    chatgpt: () => ({
      signedIn: () => state.signedIn,
      token: 'token-function',
      model: () => (state.models.length ? state.models.shift() : Promise.resolve('m')),
      renew: async () => { state.renewals++; if (!state.renews) state.signedIn = false; return state.renews; },
    }),
    load: (dir) => (folders[dir] = Promise.withResolvers()).promise,
    create: (options) => {
      made.push(options);
      const attempt = () => { const error = state.fail.shift(); if (error) throw error; };
      return { warm: async () => attempt(), async* ask() { attempt(); yield `${options.provider}:${options.apiKey}:${options.projectText}:${options.fast ?? ''}`; } };
    },
  });
  const ask = async () => { let text = ''; for await (const part of connection.ask({})) text += part; return text; };
  const open = async (dir, text = dir) => { const done = connection.openProject(dir); folders[dir].resolve({ text, included: [], omitted: [] }); await done; };
  return { connection, settings, secrets, made, folders, state, ask, open };
}

test('questions go to the AI, plan and folder chosen right now', async () => {
  const { settings, secrets, ask, open, made } = setup();
  await open('A');
  assert.equal(await ask(), 'chatgpt:token-function:A:false');
  settings.fast = true;
  assert.equal(await ask(), 'chatgpt:token-function:A:true');
  secrets.claudeKey = 'key';
  settings.provider = 'claude';
  assert.equal(await ask(), 'claude:key:A:');
  await open('B');
  assert.equal(await ask(), 'claude:key:B:');
  await ask();
  assert.equal(made.length, 4, 'nothing is rebuilt without a reason');
});

test('a removed key or a sign-out stops questions at once, saying what to do', async () => {
  const { settings, secrets, state, ask, open, connection } = setup();
  await assert.rejects(ask(), { message: 'Choose your project folder first' });
  await open('A');
  settings.provider = 'claude';
  secrets.claudeKey = 'key';
  await ask();
  secrets.claudeKey = null;
  assert.equal(connection.ready(), false);
  await assert.rejects(ask(), { message: 'Add your Claude key first' });
  settings.provider = 'chatgpt';
  state.signedIn = false;
  await assert.rejects(ask(), { message: 'Sign in with ChatGPT first' });
});

test('switching while the first choice is still connecting uses the second', async () => {
  const { settings, secrets, state, ask, open } = setup();
  await open('A');
  const slow = Promise.withResolvers();
  state.models.push(slow.promise);
  const first = ask();
  settings.provider = 'claude';
  secrets.claudeKey = 'key';
  assert.equal(await ask(), 'claude:key:A:');
  slow.resolve('m');
  await first;
  assert.equal(await ask(), 'claude:key:A:');
});

test('picking a second folder while the first is still loading keeps the second', async () => {
  const { connection, folders, ask } = setup();
  const first = connection.openProject('slow');
  assert.equal(connection.project().loading, true);
  await assert.rejects(ask(), { message: 'Still reading your project folder' });
  const second = connection.openProject('quick');
  folders.quick.resolve({ text: 'quick', included: ['a'], omitted: [] });
  await second;
  folders.slow.resolve({ text: 'slow', included: ['b'], omitted: [] });
  await first;
  assert.match(await ask(), /:quick:/);
  assert.equal(connection.project().loading, false);
});

test('an unreadable folder is reported, and questions explain it', async () => {
  const { connection, folders, ask } = setup();
  const opening = connection.openProject('gone');
  folders.gone.reject(new Error('That folder could not be opened'));
  await opening;
  assert.equal(connection.project().problem, 'That folder could not be opened');
  await assert.rejects(ask(), { message: 'That folder could not be opened' });
});

test('a rejected sign-in is renewed and the question asked again', async () => {
  const { state, ask, open } = setup();
  await open('A');
  state.fail.push(REJECTED);
  assert.match(await ask(), /^chatgpt/);
  assert.equal(state.renewals, 1);
});

test('if renewing fails, the user is told to sign in again', async () => {
  const { state, ask, open, connection } = setup();
  await open('A');
  state.renews = false;
  state.fail.push(REJECTED);
  await assert.rejects(ask(), { message: 'Sign in again' });
  assert.equal(connection.ready(), false);
  state.signedIn = true;
  state.fail.push(REJECTED);
  await assert.rejects(connection.warm(), { message: 'Sign in again' });
});

test('a failed connection attempt is tried again next time', async () => {
  const { state, ask, open } = setup();
  await open('A');
  state.models.push(Promise.reject(new Error('No connection to ChatGPT')));
  await assert.rejects(ask(), { message: 'No connection to ChatGPT' });
  assert.match(await ask(), /^chatgpt/);
});
