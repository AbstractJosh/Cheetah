const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSpeechModels } = require('../src/speech-models');
const { MODEL_DIR } = require('../src/transcriber');

const ENCODER = Buffer.alloc(3_000_000, 'speech');
const TOKENS = Buffer.from('a 0\nb 1\n');
const fileOf = (name, bytes) => ({ name, size: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') });
const modelNamed = (name) => ({ name, url: `https://models.example/${name}`, files: [fileOf('encoder.onnx', ENCODER), fileOf('tokens.txt', TOKENS)] });

// Arrives in pieces, as from a real server.
const inPieces = (bytes) => new Response(new ReadableStream({
  start(controller) {
    for (let at = 0; at < bytes.length; at += 65536) controller.enqueue(bytes.subarray(at, at + 65536));
    controller.close();
  },
}));

// A model server. `answer` can be replaced to misbehave.
function setup(t, { before = () => {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cheetah-models-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  before(dir);
  const shared = modelNamed('shared');
  const turkish = modelNamed('turkish');
  const table = { en: { bundled: true }, de: shared, fr: shared, tr: turkish };
  const requests = [];
  const seen = []; // what the settings would show for German after each change
  const server = { answer: (url) => inPieces(url.endsWith('tokens.txt') ? TOKENS : ENCODER) };
  const models = createSpeechModels({
    dir,
    modelFor: (code) => table[code],
    fetch: async (url, options) => { requests.push(url); return server.answer(url, options); },
    onChange: () => { seen.push(models.state('de')); server.onChange?.(); },
  });
  return { dir, models, requests, seen, server };
}

// Sends the first half, then waits for `finish`.
function slowly(bytes) {
  const gate = Promise.withResolvers();
  const body = new ReadableStream({
    async start(controller) {
      controller.enqueue(bytes.subarray(0, bytes.length / 2));
      await gate.promise;
      controller.enqueue(bytes.subarray(bytes.length / 2));
      controller.close();
    },
  });
  return { response: new Response(body), finish: gate.resolve };
}

const until = async (condition) => { while (!condition()) await new Promise((resolve) => setTimeout(resolve, 2)); };

test('the bundled language is always ready', (t) => {
  const { models } = setup(t);
  assert.equal(models.state('en').ready, true);
  assert.equal(models.folder('en'), MODEL_DIR);
});

test('nothing is fetched until the user asks', (t) => {
  const { models, requests } = setup(t);
  assert.deepEqual(models.state('de'), { ready: false, megabytes: 3, percent: null, problem: null });
  assert.deepEqual(requests, []);
});

test('a finished download is ready, also for other languages that share the model', async (t) => {
  const { dir, models, requests } = setup(t);
  await models.download('de');
  assert.deepEqual(requests, ['https://models.example/shared/encoder.onnx', 'https://models.example/shared/tokens.txt']);
  assert.deepEqual(models.state('de'), { ready: true, megabytes: 3, percent: null, problem: null });
  assert.equal(models.state('fr').ready, true);
  assert.equal(models.state('tr').ready, false);
  assert.ok(fs.readFileSync(path.join(models.folder('fr'), 'encoder.onnx')).equals(ENCODER));
  assert.ok(fs.readFileSync(path.join(models.folder('fr'), 'tokens.txt')).equals(TOKENS));
  assert.deepEqual(fs.readdirSync(dir), ['shared']);
  await models.download('fr');
  assert.equal(requests.length, 2, 'the same model is not downloaded again');
});

test('progress is reported in whole percents', async (t) => {
  const { models, seen } = setup(t);
  await models.download('de');
  const percents = seen.map(({ percent }) => percent).filter((percent) => percent !== null);
  assert.equal(percents[0], 0);
  assert.ok(percents.length > 3, 'moves along the way');
  assert.ok(percents.every((percent, i) => Number.isInteger(percent) && percent <= 100 && (i === 0 || percent > percents[i - 1])));
  assert.equal(seen.at(-1).ready, true);
});

test('a damaged download is thrown away', async (t) => {
  const { dir, models, server } = setup(t);
  server.answer = () => new Response(Buffer.alloc(ENCODER.length));
  await models.download('de');
  assert.deepEqual(models.state('de'), { ready: false, megabytes: 3, percent: null, problem: 'The download was damaged' });
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('a lost connection says so, and trying again works', async (t) => {
  const { dir, models, server } = setup(t);
  const { answer } = server;
  for (const fail of [() => { throw new Error('net::ERR_INTERNET_DISCONNECTED'); }, () => new Response('busy', { status: 503 })]) {
    server.answer = fail;
    await models.download('de');
    assert.equal(models.state('de').problem, 'The download stopped. Check your connection');
    assert.equal(models.state('de').percent, null);
    assert.deepEqual(fs.readdirSync(dir), []);
  }
  server.answer = answer;
  await models.download('de');
  assert.deepEqual(models.state('de'), { ready: true, megabytes: 3, percent: null, problem: null });
});

test('a full disk is explained', async (t) => {
  const { models, server } = setup(t);
  server.answer = () => new Response(new ReadableStream({
    start(controller) { controller.error(Object.assign(new Error('no space left on device'), { code: 'ENOSPC' })); },
  }));
  await models.download('de');
  assert.equal(models.state('de').problem, 'Not enough space on this PC');
});

test('cancelling leaves nothing behind and is not a problem', async (t) => {
  const { dir, models, server } = setup(t);
  server.answer = () => slowly(ENCODER).response;
  const done = models.download('de');
  await until(() => models.state('de').percent > 0);
  models.cancel('de');
  await done;
  assert.deepEqual(models.state('de'), { ready: false, megabytes: 3, percent: null, problem: null });
  assert.deepEqual(fs.readdirSync(dir), []);
  models.cancel('de'); // nothing left to cancel
});

test('another language shows its own state while one downloads', async (t) => {
  const { models, requests, server } = setup(t);
  const { answer } = server;
  const { response, finish } = slowly(ENCODER);
  server.answer = (url) => (url.endsWith('encoder.onnx') ? response : answer(url));
  const done = models.download('de');
  await until(() => models.state('de').percent > 0);
  assert.equal(models.state('fr').percent, models.state('de').percent, 'French uses the same model');
  assert.equal(models.state('tr').percent, null);
  models.cancel('tr');
  await models.download('fr');
  assert.equal(requests.length, 1, 'one download of a model at a time');
  finish();
  await done;
  assert.equal(models.state('de').ready, true);
});

test('leftovers of a closed app are removed and do not count', (t) => {
  const { dir, models } = setup(t, {
    before(folder) {
      fs.mkdirSync(path.join(folder, 'shared.new'));
      fs.writeFileSync(path.join(folder, 'shared.new', 'encoder.onnx'), ENCODER);
      fs.writeFileSync(path.join(folder, 'shared.new', 'tokens.txt'), TOKENS);
    },
  });
  assert.equal(models.state('de').ready, false);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('leftovers that another program holds on to do not stop Cheetah from starting', async (t) => {
  let holder;
  const { models } = setup(t, {
    before(folder) {
      const cwd = path.join(folder, 'shared.new');
      fs.mkdirSync(cwd);
      holder = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { cwd }); // Windows keeps a folder that is in use
    },
  });
  assert.equal(models.state('de').ready, false);
  holder.kill();
  await new Promise((resolve) => holder.on('exit', resolve));
  await models.download('de');
  assert.equal(models.state('de').ready, true);
});

test('a model with a missing or shortened file is not ready, and downloading repairs it', async (t) => {
  const { models } = setup(t);
  for (const damage of [(file) => fs.rmSync(file), (file) => fs.truncateSync(file, 1000)]) {
    await models.download('de');
    damage(path.join(models.folder('de'), 'encoder.onnx'));
    assert.equal(models.state('de').ready, false);
    await models.download('de');
    assert.equal(models.state('de').ready, true);
  }
});

test('a virus scanner looking at the new files does not spoil the download', async (t) => {
  const { dir, models, server } = setup(t);
  let scanning = false;
  server.onChange = () => {
    if (scanning || models.state('de').percent !== 100) return;
    scanning = true;
    const handle = fs.openSync(path.join(dir, 'shared.new', 'encoder.onnx'));
    setTimeout(() => fs.closeSync(handle), 300);
  };
  await models.download('de');
  assert.equal(scanning, true);
  assert.equal(models.state('de').ready, true);
});

test('downloads are listed once each, and can be deleted and fetched again', async (t) => {
  const { dir, models } = setup(t);
  const codes = ['en', 'de', 'fr', 'tr'];
  assert.deepEqual(models.downloaded(codes), []);
  await models.download('de');
  await models.download('tr');
  assert.deepEqual(models.downloaded(codes), [{ codes: ['de', 'fr'], megabytes: 3 }, { codes: ['tr'], megabytes: 3 }]);
  await models.remove('fr');
  assert.deepEqual(models.downloaded(codes), [{ codes: ['tr'], megabytes: 3 }]);
  assert.equal(models.state('de').ready, false);
  assert.deepEqual(fs.readdirSync(dir), ['turkish']);
  await models.download('de');
  assert.equal(models.state('de').ready, true);
});

test('a damaged download can be deleted too', async (t) => {
  const { dir, models } = setup(t);
  await models.download('de');
  fs.rmSync(path.join(models.folder('de'), 'encoder.onnx'));
  assert.equal(models.downloaded(['de']).length, 1);
  await models.remove('de');
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('the bundled language and a download that is still running are never deleted', async (t) => {
  const { models, server } = setup(t);
  await models.remove('en');
  assert.ok(models.downloaded(['en']).length === 0);
  const { answer } = server;
  const { response, finish } = slowly(ENCODER);
  server.answer = (url) => (url.endsWith('encoder.onnx') ? response : answer(url));
  const done = models.download('de');
  await until(() => models.state('de').percent > 0);
  await models.remove('de');
  finish();
  await done;
  assert.equal(models.state('de').ready, true);
});
