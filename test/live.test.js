const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { openLive } = require('../src/live');
const { createListener } = require('../src/live-worker');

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
    await assert.rejects(open, { stopped: true });
    await assert.rejects(speech.read(), { stopped: true });
  }
});

test('a model that does not load is reported', async () => {
  const worker = fakeWorker();
  const opening = openLive(worker);
  worker.emit('error', new Error('no such file'));
  await assert.rejects(opening, /no such file/);
});

// The part inside the worker, with a recogniser that "hears" the first sample of each piece of sound.
function setupListener() {
  const replies = [];
  const recognizer = {
    createStream: () => ({ heard: [], waiting: 0, setOption(name, value) { this[name] = value; }, acceptWaveform({ samples }) { this.heard.push(Math.round(samples[0] * 32768)); this.waiting = 1; } }),
    isReady: (stream) => stream.waiting > 0,
    decode(stream) {
      stream.waiting = 0;
      if (stream.heard.at(-1) === 666) throw new Error('bad piece');
    },
    getResult: (stream) => ({ text: ` ${stream.language}: ${stream.heard.filter(Boolean).join(' ')} ` }),
  };
  const listen = createListener({ recognizer, language: 'tr', reply: (message) => replies.push(message) });
  const sound = (value) => { const audio = Buffer.alloc(2); audio.writeInt16LE(value); return new Uint8Array(audio); };
  return { listen, replies, sound };
}

test('a stretch of speech can be read early and go on', () => {
  const { listen, replies, sound } = setupListener();
  listen({ speech: 1, audio: sound(10) });
  listen({ speech: 1, read: 1 });
  listen({ speech: 1, audio: sound(20) });
  listen({ speech: 1, read: 2 });
  listen({ speech: 1, end: true });
  listen({ speech: 1, audio: sound(30) });
  listen({ speech: 1, read: 3 });
  assert.deepEqual(replies, [{ request: 1, text: 'tr: 10' }, { request: 2, text: 'tr: 10 20' }, { request: 3, text: 'tr: 30' }]);
});

test('sound that cannot be recognised costs only its own stretch of speech', () => {
  const { listen, replies, sound } = setupListener();
  listen({ speech: 1, audio: sound(666) });
  listen({ speech: 1, audio: sound(10) });
  listen({ speech: 1, read: 1 });
  listen({ speech: 2, audio: sound(20) });
  listen({ speech: 2, read: 2 });
  assert.deepEqual(replies, [{ request: 1, error: 'bad piece' }, { request: 2, text: 'tr: 20' }]);
});
