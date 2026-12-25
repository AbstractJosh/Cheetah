const test = require('node:test');
const assert = require('node:assert/strict');
const { createConnection } = require('../src/connection');

const REJECTED = Object.assign(new Error('Sign in again'), { code: 'subscription_sharing_invalid_user' });

function setup() {
  const settings = { provider: 'chatgpt', fast: false };
  const secrets = { claudeKey: null };
  const made = [];
  const folders = {}; // dir -> { promise, resolve, reject }
  const state = { signedIn: true, renews: true, renewals: 0, models: [], fail: [], changes: 0 };
  const studies = []; // { options, resolve, reject }
  const connection = createConnection({
    config: { get: () => ({ ...settings }), getSecret: (name) => secrets[name] },
    chatgpt: () => ({
      signedIn: () => state.signedIn,
      token: 'token-function',
      model: () => (state.models.length ? state.models.shift() : Promise.resolve('m')),
      renew: async () => { state.renewals++; if (!state.renews) state.signedIn = false; return state.renews; },
    }),
    onProjectChange: () => { state.changes++; },
    makeNotes: (options) => { const study = { options, ...Promise.withResolvers() }; studies.push(study); return study.promise; },
    load: (dir) => (folders[dir] = Promise.withResolvers()).promise,
    create: (options) => {
      made.push(options);
      const attempt = () => { const error = state.fail.shift(); if (error) throw error; };
      return { warm: async () => attempt(), read: async (parts) => { attempt(); return `${options.provider} read ${parts}`; }, async* ask() { attempt(); yield `${options.provider}:${options.apiKey}:${options.projectText}:${options.fast ?? ''}`; } };
    },
  });
  const ask = async () => { let text = ''; for await (const part of connection.ask({})) text += part; return text; };
  const open = async (dir, text = dir) => { const done = connection.openProject(dir); folders[dir].resolve({ text, included: [], omitted: [] }); await done; };
  return { connection, settings, secrets, made, folders, state, studies, ask, open };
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

test('a new answer format is used from the next question, with either AI', async () => {
  const { settings, secrets, ask, open, made } = setup();
  await open('A');
  secrets.claudeKey = 'key';
  for (const provider of ['chatgpt', 'claude']) {
    settings.provider = provider;
    for (const format of ['', 'a script']) {
      settings.format = format;
      await ask();
      assert.equal(made.at(-1).provider, provider);
      assert.equal(made.at(-1).format, format);
    }
  }
});

test('a new language is used from the next question', async () => {
  const { settings, ask, open, made } = setup();
  settings.language = 'en';
  await open('A');
  await ask();
  settings.language = 'de';
  await ask();
  await ask();
  assert.deepEqual(made.map(({ language }) => language), ['en', 'de']);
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

const NOTES = { notes: '+notes', noted: ['b.pdf'], omitted: [], problem: null, unfinished: false };

test('opening a folder has the left-out files read, and the notes join the next question', async () => {
  const { connection, folders, studies, state, ask } = setup();
  const opening = connection.openProject('A');
  folders.A.resolve({ text: 'A', included: ['a.js'], omitted: [{ path: 'b.pdf', reason: 'not text' }] });
  await opening;
  const [{ options, resolve }] = studies;
  assert.equal(options.root, 'A');
  assert.deepEqual(options.omitted, [{ path: 'b.pdf', reason: 'not text' }]);
  const before = state.changes;
  options.onProgress(2, 5);
  assert.deepEqual([connection.project().study.reading, connection.project().study.done, connection.project().study.total], [true, 2, 5]);
  assert.ok(state.changes > before);
  assert.match(await ask(), /:A:/, 'a call can go on meanwhile');
  assert.equal(await options.read('parts'), 'chatgpt read parts');
  resolve(NOTES);
  await new Promise(setImmediate);
  assert.equal(connection.project().study.reading, false);
  assert.deepEqual(connection.project().content.noted, ['b.pdf']);
  assert.match(await ask(), /:A\+notes:/);
});

test('reading waits for a sign-in, and never runs twice at once', async () => {
  const { connection, state, studies, open } = setup();
  state.signedIn = false;
  await open('A');
  assert.equal(studies.length, 0);
  state.signedIn = true;
  connection.study();
  connection.study();
  assert.equal(studies.length, 1);
});

test('choosing another folder stops the reading and drops its notes', async () => {
  const { studies, open, ask } = setup();
  await open('A');
  await open('B');
  assert.equal(studies[0].options.signal.aborted, true);
  assert.equal(studies[1].options.signal.aborted, false);
  studies[0].resolve(NOTES);
  await new Promise(setImmediate);
  assert.match(await ask(), /:B:/);
});

test('skipping, then reading the rest, keeps the original files as the starting point', async () => {
  const { connection, studies, open, ask } = setup();
  await open('A');
  connection.skipStudy();
  assert.equal(studies[0].options.signal.aborted, true);
  studies[0].resolve({ ...NOTES, unfinished: true });
  await new Promise(setImmediate);
  assert.equal(connection.project().study.unfinished, true);
  connection.study();
  studies[1].resolve({ ...NOTES, notes: '+all' });
  await new Promise(setImmediate);
  assert.match(await ask(), /:A\+all:/);
});

test('a rejected sign-in while reading is renewed, and a failed reading is reported', async () => {
  const { connection, state, studies, open } = setup();
  await open('A');
  state.fail.push(REJECTED);
  assert.equal(await studies[0].options.read('parts'), 'chatgpt read parts');
  assert.equal(state.renewals, 1);
  studies[0].reject(new Error('Disk is full'));
  await new Promise(setImmediate);
  assert.deepEqual([connection.project().study.reading, connection.project().study.problem], [false, 'Disk is full']);
});
