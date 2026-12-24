const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, desktopCapturer, ipcMain, session } = require('electron');
const { createAnswerer } = require('./answerer');
const { createSession } = require('./session');
const { loadRecognizer, MODEL_DIR } = require('./transcriber');

const ROOT = path.join(__dirname, '..');
const SILENCE_MS = 500;

try {
  process.loadEnvFile(path.join(ROOT, '.env'));
} catch {
  // Keys can also come from the environment.
}

let overlay;
let call;

function createOverlay() {
  overlay = new BrowserWindow({
    width: 440,
    height: 260,
    minWidth: 300,
    minHeight: 160,
    frame: false,
    alwaysOnTop: true,
    focusable: false, // clicking or updating it must not take the keyboard away from the call
    show: false,
    backgroundColor: '#14161a',
    title: 'Cheetah',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
  });
  overlay.setSkipTaskbar(false);
  overlay.loadFile(path.join(ROOT, 'ui', 'overlay.html'));
  overlay.once('ready-to-show', () => overlay.showInactive());
}

function toOverlay(name, ...args) {
  if (!overlay.isDestroyed()) overlay.webContents.send(`session:${name}`, ...args);
}

async function startCall() {
  toOverlay('status', 'connecting');
  const recognize = await loadRecognizer(MODEL_DIR);
  const provider = process.env.ANTHROPIC_API_KEY ? 'claude' : 'openai';
  const apiKey = provider === 'claude' ? process.env.ANTHROPIC_API_KEY : process.env.OPENAI_API_KEY;
  const docs = path.join(ROOT, 'docs', 'superpowers', 'specs');
  const projectText = fs.readdirSync(docs).map((name) => fs.readFileSync(path.join(docs, name), 'utf8')).join('\n');
  const answerer = createAnswerer({ provider, apiKey, projectText });
  answerer.warm().catch((error) => toOverlay('error', error.message));
  call = createSession({
    recognize,
    answerer,
    silenceMs: SILENCE_MS,
    onQuestion: (id, question) => toOverlay('question', question),
    onText: (id, delta) => toOverlay('text', delta),
    onDone: () => toOverlay('done'),
    onError: (message) => toOverlay('error', message),
    onTiming: (t) => console.log(
      `speech end -> first bullet ${SILENCE_MS + t.pauseToFinal + t.finalToFirstBullet} ms`
      + ` (pause ${SILENCE_MS}, transcript ${t.pauseToFinal}, first token ${t.finalToFirstToken}, first bullet ${t.finalToFirstBullet})`,
    ),
  });
  toOverlay('status', 'ready');
}

app.whenReady().then(() => {
  // Computer audio only. Windows requires asking for a screen too; the overlay drops it at once.
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    const [screen] = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
    callback(screen ? { video: screen, audio: 'loopback' } : null);
  });

  ipcMain.on('audio', (event, buffer) => call?.audio(Buffer.from(buffer)));
  ipcMain.on('answer-now', () => call?.force());
  ipcMain.on('close', () => app.quit());

  createOverlay();
  if (process.env.OPENAI_API_KEY) startCall().catch((error) => toOverlay('error', error.message));
  else overlay.webContents.once('did-finish-load', () => toOverlay('error', 'Add OPENAI_API_KEY to the .env file, then restart'));
});

app.on('window-all-closed', () => {
  call?.close();
  app.quit();
});
