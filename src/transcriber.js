const WebSocket = require('ws');

const URL = 'wss://api.openai.com/v1/realtime?intent=transcription';
const SESSION = {
  type: 'session.update',
  session: {
    type: 'transcription',
    audio: {
      input: {
        format: { type: 'audio/pcm', rate: 24000 },
        transcription: { model: 'gpt-live-transcribe', delay: 'low' },
        turn_detection: null, // this model leaves finding pauses to us
      },
    },
  },
};
const BACKLOG_BYTES = 10 * 48000; // 10 s of 24 kHz mono PCM16
const FIRST_RETRY_MS = 500;
const MAX_RETRY_MS = 8000;
const STABLE_MS = 10_000;
const FATAL_CODES = new Set(['insufficient_quota', 'invalid_api_key']);
const HARMLESS_CODES = new Set(['input_audio_buffer_commit_empty']);

function createTranscriber({ apiKey, url = URL, heartbeatMs = 5000, onPartial, onFinal, onStatus }) {
  const partials = new Map();
  let socket;
  let stopped = false;
  let retryMs = FIRST_RETRY_MS;
  let retryTimer;
  let backlog = []; // sent once connected
  let backlogBytes = 0;

  function stop() {
    stopped = true;
    clearTimeout(retryTimer);
    socket.terminate();
  }

  function fail(message) {
    if (stopped) return;
    stop();
    onStatus('error', message);
  }

  function receive(data) {
    const event = JSON.parse(data);
    const id = event.item_id;
    switch (event.type) {
      case 'conversation.item.input_audio_transcription.delta':
        partials.set(id, (partials.get(id) ?? '') + event.delta);
        onPartial(id, partials.get(id));
        break;
      case 'conversation.item.input_audio_transcription.completed':
        partials.delete(id);
        onFinal(id, event.transcript);
        break;
      case 'conversation.item.input_audio_transcription.failed':
        partials.delete(id);
        onStatus('error', event.error?.message ?? 'Some speech could not be transcribed');
        break;
      case 'error':
        if (HARMLESS_CODES.has(event.error?.code)) break;
        if (FATAL_CODES.has(event.error?.code)) fail(event.error.message);
        else onStatus('error', event.error?.message ?? 'Transcription error');
        break;
    }
  }

  function connect() {
    const current = new WebSocket(url, { headers: { Authorization: `Bearer ${apiKey}` }, handshakeTimeout: 10_000 });
    socket = current;
    let openedAt = 0;
    let alive = true;
    let heartbeat;

    current.on('open', () => {
      openedAt = Date.now();
      current.send(JSON.stringify(SESSION));
      for (const { event } of backlog) current.send(event);
      backlog = [];
      backlogBytes = 0;
      heartbeat = setInterval(() => {
        if (!alive) return current.terminate();
        alive = false;
        current.ping();
      }, heartbeatMs);
      onStatus('ready');
    });
    current.on('pong', () => { alive = true; });
    current.on('message', (data) => { if (!stopped) receive(data); });
    current.on('unexpected-response', (request, response) => {
      if (response.statusCode === 401 || response.statusCode === 403) fail('OpenAI rejected the API key');
      else current.terminate();
    });
    current.on('error', () => {}); // always followed by 'close'
    current.on('close', () => {
      clearInterval(heartbeat);
      if (stopped) return;
      partials.clear();
      if (openedAt && Date.now() - openedAt >= STABLE_MS) retryMs = FIRST_RETRY_MS;
      onStatus('reconnecting');
      retryTimer = setTimeout(connect, retryMs);
      retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
    });
  }

  function send(event, bytes) {
    const text = JSON.stringify(event);
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(text);
      return;
    }
    if (stopped) return;
    backlog.push({ event: text, bytes });
    backlogBytes += bytes;
    while (backlogBytes > BACKLOG_BYTES) backlogBytes -= backlog.shift().bytes;
  }

  onStatus('connecting');
  connect();

  return {
    append: (buf) => send({ type: 'input_audio_buffer.append', audio: buf.toString('base64') }, buf.length),
    commit: () => send({ type: 'input_audio_buffer.commit' }, 0),
    close: stop,
  };
}

module.exports = { createTranscriber };
