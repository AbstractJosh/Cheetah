const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, desktopCapturer, ipcMain, net, session } = require('electron');
const { openAccount } = require('./account');
const { createAnswerer } = require('./answerer');
const { createSession } = require('./session');
const { loadRecognizer, MODEL_DIR } = require('./transcriber');

const ROOT = path.join(__dirname, '..');
const SILENCE_MS = 500;
// Chromium's network code keeps connections open between questions and honours the system proxy.
const chromiumFetch = (...args) => net.fetch(...args);

const account = openAccount();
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
  // Interim until the setup screen exists: sign in on first start.
  if (!account.chatgpt.signedIn()) await account.chatgpt.signIn();
  const docs = path.join(ROOT, 'docs', 'superpowers', 'specs');
  const projectText = fs.readdirSync(docs).map((name) => fs.readFileSync(path.join(docs, name), 'utf8')).join('\n');
  const answerer = createAnswerer({ provider: 'chatgpt', apiKey: account.chatgpt.token, model: await account.chatgpt.model(), projectText, fetch: chromiumFetch });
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
      `speech end -> first bullet ${t.silence + t.pauseToFinal + t.finalToFirstBullet} ms`
      + ` (silence ${t.silence}, transcript ${t.pauseToFinal}, first token ${t.finalToFirstToken}, first bullet ${t.finalToFirstBullet})`,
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
  overlay.webContents.once('did-finish-load', () => startCall().catch((error) => toOverlay('error', error.message)));
});

app.on('window-all-closed', () => {
  call?.close();
  app.quit();
});
