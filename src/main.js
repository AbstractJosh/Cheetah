const path = require('node:path');
const { app, BrowserWindow, desktopCapturer, dialog, globalShortcut, ipcMain, net, screen, session, shell } = require('electron');
const { autoUpdater } = require('electron-updater');
const { openAccount } = require('./account');
const { checkClaudeKey } = require('./answerer');
const { createConnection } = require('./connection');
const { LANGUAGES } = require('./languages');
const { placeOverlay } = require('./placement');
const { createSession } = require('./session');
const { createSpeechModels } = require('./speech-models');
const { openNotes } = require('./study');
const { loadRecognizer } = require('./transcriber');
const { createUpdates } = require('./updates');

const UI = path.join(__dirname, '..', 'ui');
// The only web pages the windows may open.
const PAGES = {
  usage: 'https://chatgpt.com/settings/usage',
  claudeBilling: 'https://claude.ai/settings/billing',
  claudeKeys: 'https://platform.claude.com/keys/api-keys',
};
const RETRY_MS = 5000;
// Chromium's network code keeps connections open between questions and honours the system proxy.
const chromiumFetch = (...args) => net.fetch(...args);
const between = (low, high) => (value) => typeof value === 'number' && value >= low && value <= high;
const yesNo = (value) => typeof value === 'boolean';
// The only settings the setup screen may change directly.
const CHANGEABLE = {
  provider: (value) => value === 'chatgpt' || value === 'claude',
  language: (value) => LANGUAGES.some(({ code }) => code === value),
  fast: yesNo,
  consented: yesNo,
  planNoticeSeen: yesNo,
  askUpdates: yesNo,
  silenceMs: between(300, 1500),
  opacity: between(0.4, 1),
  format: (value) => typeof value === 'string' && value.length <= 1000,
};

const { config, chatgpt } = openAccount();
const connection = createConnection({
  config,
  chatgpt,
  fetch: chromiumFetch,
  cache: openNotes(path.join(app.getPath('userData'), 'notes.json')),
  onProjectChange: () => toSetup('refresh'),
});
const speechModels = createSpeechModels({
  dir: path.join(app.getPath('userData'), 'models'),
  fetch: chromiumFetch,
  onChange: () => toSetup('refresh'),
});
const updates = createUpdates({ updater: autoUpdater, inCall: () => overlay !== null, onChange: () => toSetup('refresh') });
let setup;
let overlay = null;
let call = null;
let quitting = false;

function createWindow(options) {
  const win = new BrowserWindow({
    show: false,
    backgroundColor: '#0f0f10',
    title: 'Cheetah',
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
    ...options,
  });
  // Exclude both settings and the overlay from screen shares before either is shown.
  if (process.platform === 'win32') win.setContentProtection(true);
  return win;
}

// ---- Setup screen ----

function toSetup(name) {
  if (setup && !setup.isDestroyed()) setup.webContents.send(`event:${name}`);
}

function setupState() {
  const { bounds, ...settings } = config.get();
  const { content, loading, problem, study } = connection.project();
  return {
    ...settings,
    signedIn: chatgpt().signedIn(),
    email: chatgpt().email(),
    hasClaudeKey: Boolean(config.getSecret('claudeKey')),
    ready: connection.ready(),
    project: content && { files: content.included.length, characters: content.text.length, noted: content.noted.length, omitted: content.omitted },
    study,
    languages: LANGUAGES,
    speech: speechModels.state(settings.language),
    projectLoading: loading,
    projectProblem: problem,
    inCall: overlay !== null,
    update: updates.state(),
  };
}

// Every setup action answers with the new state, plus what went wrong, if anything did.
function handle(name, work) {
  ipcMain.handle(name, async (event, ...args) => {
    let problem = null;
    try {
      await work(...args);
    } catch (error) {
      problem = error.message;
    }
    return { ...setupState(), problem };
  });
}

handle('state', () => {});
handle('change', (name, value) => {
  if (!Object.hasOwn(CHANGEABLE, name) || !CHANGEABLE[name](value)) throw new Error('That setting is not valid');
  if (name === 'language' && overlay) throw new Error('Change the language after the call');
  config.set({ [name]: value });
  overlay?.setOpacity(config.get().opacity);
  call?.setSilence(config.get().silenceMs);
  showProvider();
  if (name === 'provider') connection.study(); // the other AI may read what this one could not
  if (name === 'askUpdates' && value) updates.check();
});
handle('sign-in', async () => {
  await chatgpt().signIn();
  config.set({ provider: 'chatgpt' });
  showProvider();
  connection.study();
  setup.show();
});
handle('cancel-sign-in', () => chatgpt().cancelSignIn());
handle('sign-out', async () => {
  const confirmed = await chatgpt().signOut();
  if (config.getSecret('claudeKey')) config.set({ provider: 'claude' });
  showProvider();
  if (!confirmed) throw new Error('Signed out on this PC, but OpenAI could not be reached. Remove Cheetah in your ChatGPT settings to be sure');
});
handle('claude-key', async (key) => {
  const value = typeof key === 'string' ? key.trim() : '';
  if (value) await checkClaudeKey({ apiKey: value, fetch: chromiumFetch });
  config.setSecret('claudeKey', value || null);
  config.set({ provider: value ? 'claude' : 'chatgpt' });
  showProvider();
  connection.study();
});
handle('update', () => { updates.install(); });
handle('download-speech', () => { speechModels.download(config.get().language); });
handle('cancel-speech', () => speechModels.cancel(config.get().language));
handle('study', () => { connection.study(); });
handle('skip-study', () => connection.skipStudy());
handle('choose-folder', async () => {
  const { canceled, filePaths: [dir] } = await dialog.showOpenDialog(setup, { title: 'Choose your project folder', properties: ['openDirectory'] });
  if (canceled) return;
  config.set({ projectDir: dir });
  await connection.openProject(dir);
});
handle('start', () => {
  if (!overlay) {
    const { consented, language } = config.get();
    if (!connection.ready() || !connection.project().content || !speechModels.state(language).ready || !consented) throw new Error('Finish the steps above first');
    startCall().catch((error) => toOverlay('problem', error.message));
  }
  setup.hide();
});

// ---- Overlay and call ----

function toOverlay(name, ...args) {
  if (overlay) overlay.webContents.send(`event:${name}`, ...args);
}

function showProvider() {
  toOverlay('provider', config.get().provider);
}

async function openOverlay() {
  const areas = [screen.getPrimaryDisplay(), ...screen.getAllDisplays()].map((display) => display.workArea);
  overlay = createWindow({
    ...placeOverlay(config.get().bounds, areas),
    minWidth: 360,
    minHeight: 200,
    frame: false,
    alwaysOnTop: true,
    focusable: false, // clicking or updating it must not take the keyboard away from the call
    opacity: config.get().opacity,
  });
  overlay.setSkipTaskbar(false);
  const remember = () => config.set({ bounds: overlay.getBounds() });
  overlay.on('moved', remember);
  overlay.on('resized', remember);
  overlay.on('closed', () => {
    overlay = null;
    app.quit();
  });
  await overlay.loadFile(path.join(UI, 'overlay.html'));
  overlay?.showInactive();
}

async function startCall() {
  await openOverlay();
  toOverlay('project', path.basename(config.get().projectDir));
  showProvider();
  if (!globalShortcut.register('Control+Space', answerNow)) toOverlay('no-shortcut');

  const { language } = config.get();
  let openSpeech;
  try {
    openSpeech = await loadRecognizer(speechModels.folder(language), language);
  } catch (error) {
    console.error(error);
    toOverlay('problem', `Speech recognition could not start. ${language === 'en' ? 'Reinstall Cheetah' : 'Close Cheetah and open it again'}`);
    return;
  }
  // Keeps trying, so a lost connection or an expired sign-in only needs fixing, not a restart.
  while (overlay && !call) {
    try {
      await connection.warm();
      call = createSession({
        openSpeech,
        answerer: connection,
        silenceMs: config.get().silenceMs,
        onQuestion: (id, question) => toOverlay('question', question, Boolean(config.get().format)),
        onText: (id, delta) => toOverlay('text', delta),
        onDone: () => {},
        onError: (message) => toOverlay('problem', message),
      });
      toOverlay('ready');
    } catch (error) {
      toOverlay('problem', error.message);
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
    }
  }
}

function answerNow() {
  if (!call) return;
  toOverlay('thinking');
  call.force();
}

ipcMain.on('audio', (event, buffer) => call?.audio(Buffer.from(buffer)));
ipcMain.on('answer-now', answerNow);
ipcMain.on('open-setup', () => setup.show());
ipcMain.on('open-page', (event, name) => { if (Object.hasOwn(PAGES, name)) shell.openExternal(PAGES[name]); });
ipcMain.on('close', () => app.quit());

// ---- App ----

app.on('web-contents-created', (event, contents) => {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', (navigation) => navigation.preventDefault());
});

app.whenReady().then(() => {
  // Computer audio only. Windows requires asking for a screen too; the overlay drops it at once.
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    const [source] = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
    callback(source ? { video: source, audio: 'loopback' } : null);
  });

  // The smallest size at which every screen fits without scrolling.
  const size = { width: 840, height: 557 };
  setup = createWindow({ ...size, minWidth: size.width, minHeight: size.height, useContentSize: true, backgroundColor: '#0b0b0c' });
  setup.on('close', (event) => {
    if (quitting || !overlay) return;
    event.preventDefault(); // the call goes on
    setup.hide();
  });
  setup.once('ready-to-show', () => setup.show());
  setup.loadFile(path.join(UI, 'setup.html'));
  if (config.get().projectDir) connection.openProject(config.get().projectDir);
  if (config.get().askUpdates) updates.check();
});

app.on('second-instance', () => setup?.show());
app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  call?.close();
});
app.on('window-all-closed', () => app.quit());
