const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { atOnce, createTranscriber, loadRecognizer, MODEL_DIR, tidy } = require('../src/transcriber');

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

// A recogniser whose results the test releases by hand. It "hears" the first sample of the audio.
function setup() {
  const pending = [];
  const finals = [];
  const errors = [];
  const transcriber = createTranscriber({
    openSpeech: atOnce((samples) => new Promise((resolve, reject) => {
      pending.push({ samples, finish: () => resolve(`heard ${Math.round(samples[0] * 32768)}`), fail: reject });
    })),
    onFinal: (text) => finals.push(text),
    onError: (message) => errors.push(message),
  });
  const speak = (value, count = 4) => {
    const buf = Buffer.alloc(count * 2);
    for (let i = 0; i < count; i++) buf.writeInt16LE(value, i * 2);
    transcriber.append(buf);
  };
  return { transcriber, pending, finals, errors, speak };
}

test('a finished stretch of speech becomes text', async () => {
  const { transcriber, pending, finals, speak } = setup();
  speak(100);
  speak(200);
  transcriber.commit();
  await settle();
  assert.equal(pending[0].samples.length, 8);
  pending[0].finish();
  await settle();
  assert.deepEqual(finals, ['heard 100']);
});

test('text arrives in the order it was spoken', async () => {
  const { transcriber, pending, finals, speak } = setup();
  speak(1);
  transcriber.commit();
  speak(2);
  transcriber.commit();
  for (let i = 0; i < 2; i++) {
    await settle();
    pending.at(-1).finish();
  }
  await settle();
  assert.deepEqual(finals, ['heard 1', 'heard 2']);
});

test('current() reads unfinished speech without ending it', async () => {
  const { transcriber, pending, finals, speak } = setup();
  speak(7);
  const current = transcriber.current();
  await settle();
  pending[0].finish();
  assert.equal(await current, 'heard 7');
  speak(8);
  transcriber.commit();
  await settle();
  assert.equal(pending[1].samples.length, 8, 'the earlier audio is still part of the question');
  pending[1].finish();
  await settle();
  assert.deepEqual(finals, ['heard 7']);
});

test('words already recognised are not recognised again', async () => {
  const { transcriber, pending, finals, speak } = setup();
  speak(7);
  transcriber.commit('Why SQLite?');
  await settle();
  assert.equal(pending.length, 0);
  assert.deepEqual(finals, ['Why SQLite?']);
  assert.equal(await transcriber.current(), '');
});

test('current() is empty when nobody is speaking', async () => {
  const { transcriber, pending } = setup();
  assert.equal(await transcriber.current(), '');
  assert.equal(pending.length, 0);
});

test('one failure is reported and later speech still works', async () => {
  const { transcriber, pending, finals, errors, speak } = setup();
  speak(1);
  transcriber.commit();
  await settle();
  pending[0].fail(new Error('out of memory'));
  await settle();
  speak(2);
  transcriber.commit();
  await settle();
  pending[1].finish();
  await settle();
  assert.deepEqual(errors, ['Some speech could not be recognised']);
  assert.deepEqual(finals, ['heard 2']);
});

test('nothing is reported after closing', async () => {
  const { transcriber, pending, finals, errors, speak } = setup();
  speak(1);
  transcriber.commit();
  await settle();
  transcriber.close();
  pending[0].finish();
  await settle();
  assert.deepEqual([finals, errors], [[], []]);
});

// Speech that is recognised while it arrives, like Turkish. Each letter stands for a piece of sound.
function setupLive() {
  const opened = [];
  const finals = [];
  const transcriber = createTranscriber({
    openSpeech: () => {
      const speech = { heard: '', ended: 0, push: (buf) => { speech.heard += buf.toString(); }, read: async () => speech.heard, end: () => { speech.ended++; } };
      opened.push(speech);
      return speech;
    },
    onFinal: (text, segment) => finals.push([text, segment]),
    onError: assert.fail,
  });
  return { transcriber, opened, finals, hear: (letter) => transcriber.append(Buffer.from(letter)) };
}

test('speech read early and then continued is one text', async () => {
  const { transcriber, opened, finals, hear } = setupLive();
  hear('a');
  assert.equal(opened[0].heard, 'a', 'the sound is passed on as it arrives');
  assert.equal(await transcriber.current(), 'a');
  hear('b');
  transcriber.commit(undefined, 'first');
  hear('c');
  transcriber.commit(undefined, 'second');
  await settle();
  assert.deepEqual(finals, [['ab', 'first'], ['c', 'second']]);
  assert.equal(opened.length, 2);
});

test('each stretch of speech is ended once its text is final', async () => {
  const { transcriber, opened, finals, hear } = setupLive();
  hear('a');
  const known = Promise.withResolvers();
  transcriber.commit(known.promise);
  await settle();
  assert.equal(opened[0].ended, 0, 'its text is still being read');
  known.resolve('a');
  await settle();
  hear('b');
  transcriber.commit();
  await settle();
  assert.deepEqual(finals.map(([text]) => text), ['a', 'b']);
  assert.deepEqual(opened.map(({ ended }) => ended), [1, 1]);
});

test('a Greek question ends in the question mark Cheetah looks for', () => {
  assert.equal(tidy(' Γιατί SQLite; ', 'el'), 'Γιατί SQLite?');
  assert.equal(tidy('Γιατί SQLite\u037e', 'el'), 'Γιατί SQLite?');
  assert.equal(tidy(' erst a; dann b ', 'de'), 'erst a; dann b');
});

test('the real speech model understands a spoken question', { timeout: 30_000, skip: !fs.existsSync(MODEL_DIR) && 'run "npm run model" first' }, async () => {
  const openSpeech = await loadRecognizer(MODEL_DIR);
  const pcm = fs.readFileSync(path.join(__dirname, 'fixtures', 'question.wav')).subarray(44);
  const finals = [];
  const transcriber = createTranscriber({ openSpeech, onFinal: (text) => finals.push(text), onError: assert.fail });
  transcriber.append(pcm);
  transcriber.commit();
  while (!finals.length) await settle();
  assert.equal(finals[0], 'Can you walk me through the login flow?');
});
