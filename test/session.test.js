const test = require('node:test');
const assert = require('node:assert/strict');
const { createSession } = require('../src/session');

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
  const session = createSession({
    recognize: async () => words.shift(),
    answerer: { async* ask(request) { asks.push(request); yield 'Q: Why SQLite?\n- one user'; } },
    onQuestion: (id, question) => seen.push(question),
    onText: (id, text) => seen.push(text),
    onDone: () => seen.push('done'),
    onError: (message) => seen.push(message),
  });
  const hear = (loud, ms) => { for (let at = 0; at < ms; at += 20) session.audio(chunk(loud)); };
  return { session, seen, asks, hear };
}

test('call audio goes in and an answer comes out', async () => {
  const { hear, seen, asks } = setup(['Why SQLite?']);
  hear(true, 600);
  hear(false, 600);
  await settle();
  assert.equal(asks[0].utterance, 'Why SQLite?');
  assert.deepEqual(seen, ['Why SQLite?', '- one user', 'done']);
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
