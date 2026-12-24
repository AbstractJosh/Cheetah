const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { WebSocketServer } = require('ws');
const { createTranscriber } = require('../src/transcriber');

// A local stand-in for OpenAI's socket. `sockets` lists connections, `messages` everything received.
async function fakeOpenAI(t, options = {}) {
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1', ...options });
  await once(server, 'listening');
  const state = { sockets: [], messages: [], keys: [], url: `ws://127.0.0.1:${server.address().port}` };
  server.on('connection', (socket, request) => {
    state.sockets.push(socket);
    state.keys.push(request.headers.authorization);
    socket.on('message', (data) => state.messages.push(JSON.parse(data)));
  });
  t.after(() => { for (const socket of state.sockets) socket.terminate(); server.close(); });
  return state;
}

async function until(check, what) {
  const deadline = Date.now() + 3000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function start(t, url, options = {}) {
  const seen = { partial: [], final: [], status: [] };
  const transcriber = createTranscriber({
    apiKey: 'sk-test',
    url,
    ...options,
    onPartial: (id, text) => seen.partial.push([id, text]),
    onFinal: (id, text) => seen.final.push([id, text]),
    onStatus: (status, message) => seen.status.push(message ? [status, message] : [status]),
  });
  t.after(() => transcriber.close());
  const is = (status) => () => seen.status.at(-1)?.[0] === status;
  return { transcriber, seen, is };
}

test('opens a transcription session with the right settings', async (t) => {
  const server = await fakeOpenAI(t);
  const { is } = start(t, server.url);
  await until(is('ready'), 'ready');
  await until(() => server.messages.length, 'first message');
  assert.equal(server.keys[0], 'Bearer sk-test');
  assert.deepEqual(server.messages[0], {
    type: 'session.update',
    session: {
      type: 'transcription',
      audio: {
        input: {
          format: { type: 'audio/pcm', rate: 24000 },
          transcription: { model: 'gpt-live-transcribe', delay: 'low' },
          turn_detection: null,
        },
      },
    },
  });
});

test('sends audio and the end of a turn', async (t) => {
  const server = await fakeOpenAI(t);
  const { transcriber, is } = start(t, server.url);
  await until(is('ready'), 'ready');
  transcriber.append(Buffer.from([1, 2, 3, 4]));
  transcriber.commit();
  await until(() => server.messages.length === 3, 'audio and commit');
  assert.deepEqual(server.messages.slice(1), [
    { type: 'input_audio_buffer.append', audio: 'AQIDBA==' },
    { type: 'input_audio_buffer.commit' },
  ]);
});

test('builds up partial text per item and reports the final text', async (t) => {
  const server = await fakeOpenAI(t);
  const { seen, is } = start(t, server.url);
  await until(is('ready'), 'ready');
  const send = (event) => server.sockets[0].send(JSON.stringify(event));
  const delta = 'conversation.item.input_audio_transcription.delta';
  send({ type: delta, item_id: 'a', delta: 'Why ' });
  send({ type: delta, item_id: 'b', delta: 'Hello' });
  send({ type: delta, item_id: 'a', delta: 'SQLite' });
  send({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'a', transcript: 'Why SQLite?' });
  await until(() => seen.final.length, 'final text');
  assert.deepEqual(seen.partial, [['a', 'Why '], ['b', 'Hello'], ['a', 'Why SQLite']]);
  assert.deepEqual(seen.final, [['a', 'Why SQLite?']]);
});

test('reconnects after a drop and sends what was said meanwhile', async (t) => {
  const server = await fakeOpenAI(t);
  const { transcriber, seen, is } = start(t, server.url);
  await until(is('ready'), 'ready');
  server.sockets[0].terminate();
  await until(is('reconnecting'), 'reconnecting');
  transcriber.append(Buffer.from([9, 9]));
  transcriber.commit();
  await until(is('ready'), 'ready again');
  await until(() => server.messages.length === 4, 'buffered audio');
  assert.deepEqual(seen.status, [['connecting'], ['ready'], ['reconnecting'], ['ready']]);
  assert.deepEqual(server.messages.map((message) => message.type),
    ['session.update', 'session.update', 'input_audio_buffer.append', 'input_audio_buffer.commit']);
});

test('keeps only the newest 10 seconds while disconnected', async (t) => {
  const server = await fakeOpenAI(t);
  const { transcriber, is } = start(t, server.url);
  await until(is('ready'), 'ready');
  server.sockets[0].terminate();
  await until(is('reconnecting'), 'reconnecting');
  const second = (value) => Buffer.alloc(48000, value);
  for (let i = 1; i <= 12; i++) transcriber.append(second(i));
  transcriber.commit();
  await until(() => server.messages.at(-1)?.type === 'input_audio_buffer.commit', 'commit');
  const audio = server.messages.filter((message) => message.type === 'input_audio_buffer.append');
  assert.equal(audio.length, 10);
  assert.equal(Buffer.from(audio[0].audio, 'base64')[0], 3);
});

test('a rejected key is reported and not retried', async (t) => {
  let attempts = 0;
  const server = http.createServer();
  server.on('upgrade', (request, socket) => {
    attempts++;
    socket.end('HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const { seen, is } = start(t, `ws://127.0.0.1:${server.address().port}`);
  await until(is('error'), 'error');
  await new Promise((resolve) => setTimeout(resolve, 700)); // longer than the first retry delay
  assert.equal(attempts, 1);
  assert.deepEqual(seen.status, [['connecting'], ['error', 'OpenAI rejected the API key']]);
});

test('closing on purpose does not reconnect', async (t) => {
  const server = await fakeOpenAI(t);
  const { transcriber, seen, is } = start(t, server.url);
  await until(is('ready'), 'ready');
  transcriber.close();
  await new Promise((resolve) => setTimeout(resolve, 700));
  assert.equal(server.sockets.length, 1);
  assert.deepEqual(seen.status, [['connecting'], ['ready']]);
});

test('an error message from OpenAI is shown', async (t) => {
  const server = await fakeOpenAI(t);
  const { seen, is } = start(t, server.url);
  await until(is('ready'), 'ready');
  server.sockets[0].send(JSON.stringify({ type: 'error', error: { message: 'You have no credit left' } }));
  await until(is('error'), 'error');
  assert.deepEqual(seen.status.at(-1), ['error', 'You have no credit left']);
});

test('a connection that goes silent, as when Wi-Fi drops, is replaced', async (t) => {
  const server = await fakeOpenAI(t, { autoPong: false });
  const { seen } = start(t, server.url, { heartbeatMs: 50 });
  await until(() => server.sockets.length === 2, 'second connection');
  assert.deepEqual(seen.status.slice(0, 3), [['connecting'], ['ready'], ['reconnecting']]);
});

test('running out of credit stops instead of retrying forever', async (t) => {
  const server = await fakeOpenAI(t);
  const { seen, is } = start(t, server.url);
  await until(is('ready'), 'ready');
  server.sockets[0].send(JSON.stringify({ type: 'error', error: { code: 'insufficient_quota', message: 'No credit' } }));
  server.sockets[0].close();
  await until(is('error'), 'error');
  await new Promise((resolve) => setTimeout(resolve, 700));
  assert.equal(server.sockets.length, 1);
  assert.deepEqual(seen.status.at(-1), ['error', 'No credit']);
});

test('committing a moment with no audio is not shown as a problem', async (t) => {
  const server = await fakeOpenAI(t);
  const { seen, is } = start(t, server.url);
  await until(is('ready'), 'ready');
  const send = (event) => server.sockets[0].send(JSON.stringify(event));
  send({ type: 'error', error: { code: 'input_audio_buffer_commit_empty', message: 'buffer too small' } });
  send({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'a', transcript: 'Hi' });
  await until(() => seen.final.length, 'final text');
  assert.ok(is('ready')());
});
