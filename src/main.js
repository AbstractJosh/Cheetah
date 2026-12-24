const path = require('node:path');
const { app, BrowserWindow, desktopCapturer, dialog, globalShortcut, ipcMain, net, screen, session, shell } = require('electron');
const { openAccount } = require('./account');
const { createAnswerer } = require('./answerer');
const { placeOverlay } = require('./placement');
const { loadProject } = require('./project');
const { createSession } = require('./session');
const { loadRecognizer, MODEL_DIR } = require('./transcriber');

const UI = path.join(__dirname, '..', 'ui');
const USAGE_PAGE = 'https://chatgpt.com/settings/usage';
const RETRY_MS = 5000;
// Chromium's network code keeps connections open between questions and honours the system proxy.
const chromiumFetch = (...args) => net.fetch(...args);
const between = (low, high) => (value) => typeof value === 'number' && value >= low && value <= high;
const yesNo = (value) => typeof value === 'boolean';
// The only settings the setup screen may change directly.
const CHANGEABLE = {
  provider: (value) => value === 'chatgpt' || value === 'claude',
  fast: yesNo,
  consented: yesNo,
  planNoticeSeen: yesNo,
  silenceMs: between(300, 1500),
  opacity: between(0.4, 1),
};

const { config, ...account } = openAccount();
let setup;
let overlay = null;
let call = null;
let project = null; // { text, included, omitted }
let projectProblem = null;
let quitting = false;

function createWindow(options) {
  return new BrowserWindow({
    show: false,
    backgroundColor: '#141415',
    title: 'Cheetah',
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
    ...options,
  });
}

// ---- Setup screen ----

function ready() {
  return config.get().provider === 'claude' ? Boolean(config.getSecret('claudeKey')) : account.chatgpt().signedIn();
}

function setupState() {
  const { bounds, ...settings } = config.get();
  return {
    ...settings,
    signedIn: account.chatgpt().signedIn(),
    email: account.chatgpt().email(),
    hasClaudeKey: Boolean(config.getSecret('claudeKey')),
    ready: ready(),
    project: project && { files: project.included.length, characters: project.text.length, omitted: project.omitted },
    projectProblem,
    inCall: overlay !== null,
  };
}

async function openProject(dir) {
  project = null;
  projectProblem = null;
  try {
    project = await loadProject(dir);
  } catch (error) {
    projectProblem = error.message;
  }
}

async function makeAnswerer() {
  const { provider, fast } = config.get();
  const shared = { provider, projectText: project.text, fetch: chromiumFetch };
  if (provider === 'claude') return createAnswerer({ ...shared, apiKey: config.getSecret('claudeKey') });
  const chatgpt = account.chatgpt();
  return createAnswerer({ ...shared, apiKey: chatgpt.token, model: await chatgpt.model(), fast });
}

// Settings changed during a call apply to the next question.
async function refreshCall() {
  if (!overlay) return;
  overlay.setOpacity(config.get().opacity);
  showProvider();
  call?.setSilence(config.get().silenceMs);
  if (call && project && ready()) call.setAnswerer(await makeAnswerer());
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
handle('change', async (name, value) => {
  if (!Object.hasOwn(CHANGEABLE, name) || !CHANGEABLE[name](value)) throw new Error('That setting is not valid');
  config.set({ [name]: value });
  await refreshCall();
});
handle('sign-in', async () => {
  await account.chatgpt().signIn();
  config.set({ provider: 'chatgpt' });
  setup.show();
  await refreshCall();
});
handle('sign-out', async () => {
  const confirmed = await account.chatgpt().signOut();
  if (config.getSecret('claudeKey')) config.set({ provider: 'claude' });
  await refreshCall();
  if (!confirmed) throw new Error('Signed out on this PC, but OpenAI could not be reached. Remove Cheetah in your ChatGPT settings to be sure');
});
handle('claude-key', async (key) => {
  const value = typeof key === 'string' ? key.trim() : '';
  config.setSecret('claudeKey', value || null);
  if (value && !account.chatgpt().signedIn()) config.set({ provider: 'claude' });
  if (!value) config.set({ provider: 'chatgpt' });
  await refreshCall();
});
handle('choose-folder', async () => {
  const { canceled, filePaths: [dir] } = await dialog.showOpenDialog(setup, { title: 'Choose your project folder', properties: ['openDirectory'] });
  if (canceled) return;
  config.set({ projectDir: dir });
  await openProject(dir);
  await refreshCall();
});
handle('start', async () => {
  if (!overlay) {
    if (!ready() || !project || !config.get().consented) throw new Error('Finish the steps above first');
    startCall().catch((error) => toOverlay('problem', error.message));
  }
  setup.hide();
});

// ---- Overlay and call ----

function toOverlay(name, ...args) {
  if (overlay) overlay.webContents.send(`overlay:${name}`, ...args);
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
  if (!globalShortcut.register('Control+Space', () => call?.force())) toOverlay('no-shortcut');

  // Keeps trying, so a lost connection or an expired sign-in only needs fixing, not a restart.
  while (overlay && !call) {
    try {
      const recognize = await loadRecognizer(MODEL_DIR);
      const answerer = await makeAnswerer();
      await answerer.warm();
      call = createSession({
        recognize,
        answerer,
        silenceMs: config.get().silenceMs,
        onQuestion: (id, question) => toOverlay('question', question),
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

ipcMain.on('audio', (event, buffer) => call?.audio(Buffer.from(buffer)));
ipcMain.on('answer-now', () => call?.force());
ipcMain.on('open-setup', () => setup.show());
ipcMain.on('open-usage', () => shell.openExternal(USAGE_PAGE));
ipcMain.on('close', () => app.quit());

// ---- App ----

app.on('web-contents-created', (event, contents) => {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', (navigation) => navigation.preventDefault());
});

app.whenReady().then(async () => {
  // Computer audio only. Windows requires asking for a screen too; the overlay drops it at once.
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    const [source] = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
    callback(source ? { video: source, audio: 'loopback' } : null);
  });

  if (config.get().projectDir) await openProject(config.get().projectDir);
  setup = createWindow({ width: 560, height: 800, minWidth: 440, minHeight: 480 });
  setup.on('close', (event) => {
    if (quitting || !overlay) return;
    event.preventDefault(); // the call goes on
    setup.hide();
  });
  setup.once('ready-to-show', () => setup.show());
  setup.loadFile(path.join(UI, 'setup.html'));
});

app.on('second-instance', () => setup?.show());
app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  call?.close();
});
app.on('window-all-closed', () => app.quit());
