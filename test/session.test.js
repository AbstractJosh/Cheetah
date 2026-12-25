const test = require('node:test');
const assert = require('node:assert/strict');
const { createSession } = require('../src/session');
const { atOnce } = require('../src/transcriber');

const RATE = 16000;
const chunk = (loud) => {
  const buf = Buffer.alloc(640); // 20 ms
  for (let i = 0; i < 320; i++) buf.writeInt16LE(loud ? Math.round(8000 * Math.sin((2 * Math.PI * 200 * i) / RATE)) : 0, i * 2);
  return buf;
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

function setup(words) {
  const seen = [];
  const asks = [];
  const timings = [];
  const session = createSession({
    openSpeech: atOnce(async () => words.shift()),
    answerer: { async* ask(request) { asks.push(request); yield 'Q: Why SQLite?\n- one user'; } },
    onQuestion: (id, question) => seen.push(question),
    onText: (id, text) => seen.push(text),
    onDone: () => seen.push('done'),
    onError: (message) => seen.push(message),
    onTiming: (timing) => timings.push(timing),
  });
  const hear = (loud, ms) => { for (let at = 0; at < ms; at += 20) session.audio(chunk(loud)); };
  return { session, seen, asks, hear, timings };
}

test('call audio goes in and an answer comes out', async () => {
  const { hear, seen, asks } = setup(['Why SQLite?']);
  hear(true, 600);
  hear(false, 600);
  await settle();
  assert.equal(asks[0].utterance, 'Why SQLite?');
  assert.deepEqual(seen, ['Why SQLite?', '- one user', 'done']);
});

test('when recognition has stopped for good, the user is told what to do', async () => {
  const seen = [];
  const stopped = Object.assign(new Error('Close Cheetah and open it again'), { stopped: true });
  const session = createSession({
    openSpeech: () => ({ push() {}, read: () => Promise.reject(stopped), end() {} }),
    answerer: {}, onQuestion() {}, onText() {}, onDone() {}, onError: (message) => seen.push(message),
  });
  for (let at = 0; at < 600; at += 20) session.audio(chunk(true));
  await session.force();
  for (let at = 0; at < 600; at += 20) session.audio(chunk(false));
  await settle();
  assert.deepEqual(seen, ['Close Cheetah and open it again', 'Close Cheetah and open it again']);
});

test('answer now uses words still being spoken', async () => {
  const { session, hear, asks } = setup(['So why did you']);
  hear(true, 600);
  session.force();
  await settle();
  assert.equal(asks[0].utterance, 'So why did you');
  assert.equal(asks[0].force, true);
});

test('finished words are not counted twice by answer now', async () => {
  const { session, hear, asks } = setup(['Why SQLite?']);
  hear(true, 600);
  hear(false, 600);
  await settle();
  session.force();
  await settle();
  assert.equal(asks.at(-1).utterance, 'Why SQLite?');
});

test('a sentence that ends as a question is asked without waiting for the full pause', async () => {
  const { hear, asks, timings } = setup(['Why SQLite?']);
  hear(true, 600);
  hear(false, 220);
  await settle();
  assert.equal(asks[0]?.utterance, 'Why SQLite?');
  assert.equal(timings[0].silence, 220);
  hear(false, 600);
  await settle();
  assert.equal(asks.length, 1, 'the rest of the pause does not ask again');
});

test('an unfinished sentence still waits for the full pause', async () => {
  const { hear, asks } = setup(['Why did you pick', 'Why did you pick SQLite over Postgres?']);
  hear(true, 600);
  hear(false, 220);
  await settle();
  assert.equal(asks.length, 0);
  hear(true, 600);
  hear(false, 220);
  await settle();
  assert.deepEqual(asks.map((ask) => ask.utterance), ['Why did you pick SQLite over Postgres?']);
});

test('the wait after speech can be changed during a call', async () => {
  const { session, hear, asks } = setup(['We should talk about the budget.']);
  session.setSilence(1000);
  hear(true, 600);
  hear(false, 700);
  await settle();
  assert.equal(asks.length, 0);
  hear(false, 400);
  await settle();
  assert.equal(asks.length, 1);
});
