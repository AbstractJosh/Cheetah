const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { openLive } = require('../src/live');

// Stands in for the worker thread: the test answers for it.
function fakeWorker() {
  const sent = [];
  return Object.assign(new EventEmitter(), { sent, postMessage: (message) => sent.push(message) });
}

async function setup() {
  const worker = fakeWorker();
  const opening = openLive(worker);
  worker.emit('message', { ready: true });
  return { worker, openSpeech: await opening };
}

test('sound is sent as it arrives, before anyone reads', async () => {
  const { worker, openSpeech } = await setup();
  const first = openSpeech();
  const sound = Buffer.from([1, 2]);
  first.push(sound);
  const second = openSpeech();
  second.push(sound);
  first.end();
  const [a, b, c] = worker.sent;
  assert.deepEqual([a.audio, b.audio], [sound, sound]);
  assert.notEqual(a.speech, b.speech);
  assert.deepEqual(c, { speech: a.speech, end: true });
});

test('reads get their own text, also when answered out of order', async () => {
  const { worker, openSpeech } = await setup();
  const early = openSpeech().read();
  const late = openSpeech().read();
  const failing = openSpeech().read();
  const [first, second, third] = worker.sent.map(({ read }) => read);
  worker.emit('message', { request: second, text: 'iki' });
  worker.emit('message', { request: third, error: 'out of memory' });
  worker.emit('message', { request: first, text: 'bir' });
  assert.deepEqual([await early, await late], ['bir', 'iki']);
  await assert.rejects(failing, /out of memory/);
});

test('a worker that stops fails open and later reads', async () => {
  for (const stop of [(worker) => worker.emit('error', new Error('crashed')), (worker) => worker.emit('exit', 1)]) {
    const { worker, openSpeech } = await setup();
    const speech = openSpeech();
    const open = speech.read();
    stop(worker);
    await assert.rejects(open);
    await assert.rejects(speech.read());
  }
});

test('a model that does not load is reported', async () => {
  const worker = fakeWorker();
  const opening = openLive(worker);
  worker.emit('error', new Error('no such file'));
  await assert.rejects(opening, /no such file/);
});
