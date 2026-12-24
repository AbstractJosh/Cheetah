const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { WebSocketServer } = require('ws');
const { createSession } = require('../src/session');

const RATE = 24000;
const chunk = (loud) => {
  const buf = Buffer.alloc(960); // 20 ms
  for (let i = 0; i < 480; i++) buf.writeInt16LE(loud ? Math.round(8000 * Math.sin((2 * Math.PI * 220 * i) / RATE)) : 0, i * 2);
  return buf;
};

async function until(check, what) {
  const deadline = Date.now() + 3000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

async function setup(t) {
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await once(server, 'listening');
  const received = [];
  const seen = [];
  const asks = [];
  let socket;
  server.on('connection', (connection) => {
    socket = connection;
    connection.on('message', (data) => received.push(JSON.parse(data).type));
  });
  const session = createSession({
    openaiKey: 'sk-test',
    url: `ws://127.0.0.1:${server.address().port}`,
    answerer: { async* ask(request) { asks.push(request); yield 'Q: Why SQLite?\n- one user'; } },
    onStatus: (status) => seen.push(status),
    onQuestion: (id, question) => seen.push(question),
    onText: (id, text) => seen.push(text),
    onDone: () => seen.push('done'),
    onError: (message) => seen.push(message),
  });
  t.after(() => { session.close(); socket?.terminate(); server.close(); });
  await until(() => seen.includes('ready') && received.length, 'connection');
  return {
    session, seen, asks, received,
    hear: (loud, ms) => { for (let at = 0; at < ms; at += 20) session.audio(chunk(loud)); },
    send: (event) => socket.send(JSON.stringify(event)),
  };
}

const PARTIAL = 'conversation.item.input_audio_transcription.delta';
const FINAL = 'conversation.item.input_audio_transcription.completed';

test('call audio goes in and an answer comes out', async (t) => {
  const { hear, send, seen, asks, received } = await setup(t);
  hear(true, 600);
  hear(false, 600);
  await until(() => received.at(-1) === 'input_audio_buffer.commit', 'commit');
  send({ type: FINAL, item_id: 'a', transcript: 'Why SQLite?' });
  await until(() => seen.includes('done'), 'answer');
  assert.equal(asks[0].utterance, 'Why SQLite?');
  assert.deepEqual(seen, ['connecting', 'ready', 'Why SQLite?', '- one user', 'done']);
});

test('answer now uses words still being spoken', async (t) => {
  const { session, hear, send, asks } = await setup(t);
  hear(true, 600);
  send({ type: PARTIAL, item_id: 'a', delta: 'So why did you' });
  await until(() => { session.force(); return asks.length; }, 'forced question');
  await until(() => asks.some((ask) => ask.utterance === 'So why did you'), 'partial words');
  assert.equal(asks.at(-1).force, true);
});

test('finished words are not counted twice by answer now', async (t) => {
  const { session, hear, send, seen, asks } = await setup(t);
  hear(true, 600);
  hear(false, 600);
  send({ type: PARTIAL, item_id: 'a', delta: 'Why SQLite' });
  send({ type: FINAL, item_id: 'a', transcript: 'Why SQLite?' });
  await until(() => seen.includes('done'), 'answer');
  session.force();
  assert.equal(asks.at(-1).utterance, 'Why SQLite?');
});
