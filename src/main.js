const path = require('node:path');
const { app, BrowserWindow, desktopCapturer, dialog, globalShortcut, ipcMain, net, screen, session, shell } = require('electron');
const { autoUpdater } = require('electron-updater');
const { openAccount } = require('./account');
const { checkClaudeKey } = require('./answerer');
const { createConnection } = require('./connection');
const { LANGUAGES } = require('./languages');
const { attached, follow, placeBeside, placeOverlay, snap } = require('./placement');
const { createSession } = require('./session');
const { createSpeechModels } = require('./speech-models');
const { openNotes } = require('./study');
const { loadRecognizer } = require('./transcriber');
const { createUpdates } = require('./updates');
const { isShortcut, showKeys } = require('../ui/shortcut');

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
  snapPx: between(0, 60),
  answerKeys: isShortcut,
  popOutKeys: isShortcut,
  printedKeys: (value) => typeof value === 'object' && value !== null && Object.entries(value).every(([key, name]) => isShortcut(key) && typeof name === 'string' && name.length <= 3),
  showInShares: yesNo,
  format: (value) => typeof value === 'string' && value.length <= 1000,
};

const { config, chatgpt } = openAccount();
const notes = openNotes(path.join(app.getPath('userData'), 'notes.json'));
const connection = createConnection({
  config,
  chatgpt,
  fetch: chromiumFetch,
  cache: notes,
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
let overlayWas; // its bounds when the docked answers last followed it
let call = null;
let shown = null; // the answer on the overlay
const popouts = []; // answers kept in windows of their own, oldest first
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
  applyShares(win); // before it is shown
  return win;
}

// Windows leaves protected windows out of screen shares.
function applyShares(win) {
  if (process.platform === 'win32') win.setContentProtection(!config.get().showInShares);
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
    downloads: speechModels.downloaded(LANGUAGES.map(({ code }) => code)),
    notes: notes.files(),
    notesSize: notes.size(),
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
  if (Object.hasOwn(SHORTCUTS, name)) checkFree(name, value);
  config.set({ [name]: value });
  for (const win of [overlay, ...popouts.map((popout) => popout.win)]) win?.setOpacity(config.get().opacity);
  call?.setSilence(config.get().silenceMs);
  if (Object.hasOwn(SHORTCUTS, name) && overlay) registerShortcuts();
  if (name === 'showInShares') BrowserWindow.getAllWindows().forEach(applyShares);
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
handle('delete-speech', async (code) => {
  if (overlay && speechModels.folder(code) === speechModels.folder(config.get().language)) throw new Error('This call uses that language. Delete it after the call');
  if (await confirmDelete('Delete this language download?', 'You can download it again.')) await speechModels.remove(code);
});
handle('delete-notes', async (about) => {
  if (about) return notes.remove(about);
  const detail = 'This deletes the notes on every project. Cheetah makes new ones the next time you open a folder with big files or documents, which uses some of your plan.\n\nThe folder that is open now keeps its notes until you close Cheetah.';
  if (await confirmDelete('Delete the notes on your project files?', detail)) notes.clear();
});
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

async function confirmDelete(message, detail) {
  const { response } = await dialog.showMessageBox(setup, { type: 'warning', title: 'Cheetah', message, detail, buttons: ['Delete', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true });
  return response === 0;
}

// ---- Overlay and call ----

function toOverlay(name, ...args) {
  if (overlay) overlay.webContents.send(`event:${name}`, ...args);
}

function showProvider() {
  toOverlay('provider', config.get().provider);
}

// The overlay and the answers popped out of it are the same kind of window.
function createFloating(bounds) {
  const win = createWindow({
    ...bounds,
    minWidth: 360,
    minHeight: 200,
    frame: false,
    alwaysOnTop: true,
    focusable: false, // clicking or updating it must not take the keyboard away from the call
    opacity: config.get().opacity,
  });
  win.setSkipTaskbar(false);
  return win;
}

async function openOverlay() {
  const areas = [screen.getPrimaryDisplay(), ...screen.getAllDisplays()].map((display) => display.workArea);
  overlay = createFloating(placeOverlay(config.get().bounds, areas));
  overlayWas = overlay.getBounds();
  const remember = () => config.set({ bounds: overlay.getBounds() });
  overlay.on('moved', remember);
  overlay.on('resized', remember);
  overlay.on('move', dockPopouts);
  overlay.on('resize', dockPopouts);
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
  registerShortcuts();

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
        onQuestion: (id, question) => {
          shown = { question, ownFormat: Boolean(config.get().format), text: '' };
          toOverlay('question', question, shown.ownFormat);
        },
        onText: (id, delta) => {
          shown.text += delta;
          toOverlay('text', delta);
          fillPopout(popouts.find(({ answer }) => answer === shown)); // popped out before it was complete
        },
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

// ---- Shortcuts ----

// Setting -> its button on the overlay and what it does.
const SHORTCUTS = { answerKeys: ['now', answerNow], popOutKeys: ['pop-out', popOut] };

function registerShortcuts() {
  globalShortcut.unregisterAll();
  toOverlay('shortcuts', Object.entries(SHORTCUTS).map(([setting, [button, work]]) => {
    const keys = config.get()[setting];
    return { button, keys: showKeys(keys, config.get().printedKeys), works: isShortcut(keys) && globalShortcut.register(keys, work) };
  }));
}

function checkFree(setting, keys) {
  if (Object.keys(SHORTCUTS).some((other) => other !== setting && config.get()[other] === keys)) throw new Error(`Cheetah already uses ${showKeys(keys, config.get().printedKeys)}`);
  if (globalShortcut.isRegistered(keys)) return; // it is this shortcut already
  if (!globalShortcut.register(keys, () => {})) throw new Error(`Another app uses ${showKeys(keys, config.get().printedKeys)}. Choose other keys`);
  globalShortcut.unregister(keys);
}

function answerNow() {
  if (!call) return;
  toOverlay('thinking');
  call.force();
}

// ---- Popped-out answers ----

function fillPopout(popout) {
  popout?.win.webContents.send('event:answer', popout.answer);
}

// Docked answers move along with the overlay.
function dockPopouts() {
  const now = overlay.getBounds();
  const { workArea } = screen.getDisplayMatching(now);
  for (const popout of popouts.filter(({ docked }) => docked)) {
    popout.bounds = follow(popout.bounds, overlayWas, now, workArea, boundsOfOthers(popout));
    popout.win.setBounds(popout.bounds);
  }
  overlayWas = now;
}

const boundsOfOthers = (popout) => popouts.filter((other) => other !== popout).map(({ bounds }) => bounds);

// After the user moved or resized one: those that touch the overlay, directly or through each other, are docked to it.
function redock() {
  const group = attached(overlay.getBounds(), popouts);
  for (const popout of popouts) popout.docked = group.includes(popout);
}

function snapWhileDragged(popout) {
  const { win } = popout;
  let grip = null; // where on the window the pointer holds it
  win.on('will-move', (event) => {
    event.preventDefault();
    const pointer = screen.getCursorScreenPoint();
    const { x, y } = win.getBounds();
    grip ??= { x: pointer.x - x, y: pointer.y - y };
    // From the pointer: the position Windows suggests goes on from the snapped spot, so the window would never come loose.
    const free = { ...popout.bounds, x: pointer.x - grip.x, y: pointer.y - grip.y };
    popout.bounds = snap(free, [overlay.getBounds(), ...boundsOfOthers(popout)], config.get().snapPx);
    win.setBounds(popout.bounds);
  });
  win.on('moved', () => {
    grip = null;
    redock();
  });
  win.on('resized', () => {
    popout.bounds = win.getBounds();
    redock();
  });
}

async function popOut() {
  if (!shown || popouts.some(({ answer }) => answer === shown)) return;
  const beside = overlay.getBounds();
  const bounds = placeBeside(beside, beside, screen.getDisplayMatching(beside).workArea, boundsOfOthers());
  const win = createFloating(bounds);
  const popout = { win, answer: shown, bounds, docked: true };
  popouts.push(popout);
  snapWhileDragged(popout);
  win.on('closed', () => popouts.splice(popouts.indexOf(popout), 1));
  await win.loadFile(path.join(UI, 'popout.html'));
  if (win.isDestroyed()) return;
  fillPopout(popout);
  win.showInactive();
}

ipcMain.on('audio', (event, buffer) => call?.audio(Buffer.from(buffer)));
ipcMain.on('answer-now', answerNow);
ipcMain.on('pop-out', popOut);
ipcMain.on('open-setup', () => {
  toSetup('settings');
  setup.show();
});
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
  const size = { width: 840, height: 540 };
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
