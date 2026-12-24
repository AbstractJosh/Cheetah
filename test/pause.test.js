const test = require('node:test');
const assert = require('node:assert/strict');
const { createPauseDetector } = require('../src/pause');

const RATE = 16000;

function samples(ms, sampleAt) {
  const count = (RATE * ms) / 1000;
  const buf = Buffer.alloc(count * 2);
  for (let i = 0; i < count; i++) buf.writeInt16LE(Math.round(sampleAt(i)), i * 2);
  return buf;
}
const tone = (ms) => samples(ms, (i) => 8000 * Math.sin((2 * Math.PI * 220 * i) / RATE));
const silence = (ms) => samples(ms, () => 0);
// Repeatable pseudo-random noise, so a failure can be reproduced.
const hiss = (ms) => samples(ms, (i) => 150 * Math.sin(i * i * 12.9898));

function run(...parts) {
  const events = [];
  const audio = [];
  const detector = createPauseDetector({
    onStart: () => events.push('start'),
    onAudio: (buf) => audio.push(buf),
    onPause: () => events.push('pause'),
  });
  const all = Buffer.concat(parts);
  const chunkBytes = (RATE * 0.02) * 2;
  for (let at = 0; at < all.length; at += chunkBytes) detector.push(all.subarray(at, at + chunkBytes));
  return { events, audio: Buffer.concat(audio) };
}

test('speech followed by silence is one start and one pause', () => {
  assert.deepEqual(run(silence(1000), tone(600), silence(600)).events, ['start', 'pause']);
});

test('a short gap inside a sentence is not a pause', () => {
  assert.deepEqual(run(tone(400), silence(200), tone(400), silence(600)).events, ['start', 'pause']);
});

test('silence sends no audio', () => {
  const { events, audio } = run(silence(5000));
  assert.deepEqual(events, []);
  assert.equal(audio.length, 0);
});

test('constant hiss is not mistaken for speech', () => {
  assert.deepEqual(run(hiss(3000), tone(600)).events, ['start']);
});

test('a single click is not speech', () => {
  assert.deepEqual(run(silence(1000), tone(20), silence(1000)).events, []);
});

test('speech keeps its beginning, with at most 300 ms of lead-in', () => {
  const { audio } = run(silence(1000), tone(600));
  const firstLoud = audio.findIndex((byte) => byte !== 0) / 2 / (RATE / 1000);
  assert.ok(firstLoud > 0 && firstLoud <= 300, `lead-in was ${firstLoud} ms`);
  const toneMs = audio.length / 2 / (RATE / 1000) - firstLoud;
  assert.ok(toneMs > 599, `kept only ${toneMs} ms of speech`);
});

test('two separate utterances give two starts and two pauses', () => {
  assert.deepEqual(run(tone(500), silence(700), tone(500), silence(700)).events,
    ['start', 'pause', 'start', 'pause']);
});

test('steady loud background noise does not hide the end of a question', () => {
  const noise = (i) => 850 * Math.sin(i * i * 12.9898);
  const noisy = (ms) => samples(ms, noise);
  const spoken = (ms) => samples(ms, (i) => noise(i) + 8000 * Math.sin((2 * Math.PI * 220 * i) / RATE));
  const { events } = run(noisy(5000), spoken(700), noisy(700));
  assert.deepEqual(events.slice(-2), ['start', 'pause']);
  assert.equal(events.length, 4, 'the noise itself is picked up once at most, then ignored');
});

// Loud with a 40 ms dip every 400 ms, like syllables.
const talking = (ms) => samples(ms, (i) => (i % 6400 < 640 ? 0 : 8000 * Math.sin((2 * Math.PI * 220 * i) / RATE)));

test('someone talking without a break is split without losing any audio', () => {
  const { events, audio } = run(silence(1000), talking(60_000), silence(600));
  assert.deepEqual(events, ['start', 'pause', 'start', 'pause', 'start', 'pause']);
  const heardMs = audio.length / 2 / (RATE / 1000);
  assert.ok(heardMs >= 60_500 && heardMs <= 60_900, `heard ${heardMs} ms of 60 s speech plus 500 ms pause and lead-in`);
});

test('a lull is announced once, before the pause, and again after more speech', () => {
  const events = [];
  const detector = createPauseDetector({
    lullMs: 200, onStart: () => events.push('start'), onAudio() {}, onLull: () => events.push('lull'), onPause: (ms) => events.push(`pause ${ms}`),
  });
  const all = Buffer.concat([tone(400), silence(300), tone(400), silence(600)]);
  for (let at = 0; at < all.length; at += 640) detector.push(all.subarray(at, at + 640));
  assert.deepEqual(events, ['start', 'lull', 'lull', 'pause 500']);
});

test('finishing early ends the speech during a lull, but not while someone is talking', () => {
  const events = [];
  const detector = createPauseDetector({
    lullMs: 200, onStart: () => events.push('start'), onAudio() {}, onPause: (ms) => events.push(`pause ${ms}`),
  });
  const feed = (buf) => { for (let at = 0; at < buf.length; at += 640) detector.push(buf.subarray(at, at + 640)); };
  detector.finish(); // nobody spoke yet
  feed(tone(400));
  detector.finish(); // still talking
  feed(silence(240));
  detector.finish();
  feed(silence(600));
  assert.deepEqual(events, ['start', 'pause 240']);
});

test('when a forced split lands on a lull, the lull is announced first', () => {
  for (let maxSpeechMs = 300; maxSpeechMs <= 900; maxSpeechMs += 20) {
    const events = [];
    const detector = createPauseDetector({
      maxSpeechMs, lullMs: 200, onStart() {}, onAudio() {}, onLull: () => events.push('lull'), onPause: (ms) => events.push(ms),
    });
    const all = Buffer.concat([tone(400), silence(600)]);
    for (let at = 0; at < all.length; at += 640) detector.push(all.subarray(at, at + 640));
    events.forEach((event, i) => { if (event >= 200) assert.equal(events[i - 1], 'lull', `split at ${maxSpeechMs}`); });
  }
});
