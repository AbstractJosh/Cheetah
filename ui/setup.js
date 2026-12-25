const el = (id) => document.getElementById(id);
const plural = (count, one, many = `${one}s`) => `${count.toLocaleString('en')} ${count === 1 ? one : many}`;

let page = null; // 'chatgpt' or 'claude' while connecting an account; otherwise the state decides
let signInAttempt = 0;
let last = null; // the latest state
let updateLater = false; // "Not now" lasts until Cheetah starts again

const languageName = ({ languages, language }) => languages.find(({ code }) => code === language)?.name ?? 'English';

function nextStep(state) {
  if (!state.ready) return state.provider === 'claude' ? 'Set up Claude first' : 'Continue with ChatGPT first';
  if (state.projectLoading) return 'Reading your project folder';
  if (!state.project) return 'Choose your project folder first';
  if (state.speech.percent !== null) return `Downloading ${languageName(state)}`;
  if (!state.speech.ready) return `Download ${languageName(state)} first`;
  if (!state.consented) return 'Last step: tick the box';
  return '';
}

// What to say about the AI's notes on big files, documents and pictures, and what the button next to it does.
function studyLine({ study, project }) {
  if (study.reading) return [study.total ? `Making notes on big files and documents, ${study.done} of ${study.total}` : 'Looking for big files and documents', 'Skip', 'skip-study'];
  const noted = project?.noted ? `Notes made on ${plural(project.noted, 'big file or document', 'big files and documents')}` : '';
  if (study.problem) return [study.problem, 'Read the rest', 'study'];
  return [noted || (study.unfinished ? 'Big files and documents were skipped' : ''), study.unfinished ? 'Read the rest' : '', 'study'];
}

// What to say about the speech model of the chosen language, and what the button next to it does.
function speechLine(state) {
  const { ready, megabytes, percent, problem } = state.speech;
  if (ready) return ['', '', ''];
  if (percent !== null) return [`Downloading ${languageName(state)}, ${percent}%`, 'Cancel', 'cancel-speech'];
  if (problem) return [problem, 'Try again', 'download-speech'];
  return [`${languageName(state)} needs a ${megabytes} MB download, once`, 'Download', 'download-speech'];
}

function updateLine({ version, percent, waiting, problem }) {
  if (waiting) return `Cheetah ${version} installs when you close the app`;
  if (percent !== null) return `Downloading Cheetah ${version}, ${percent}%`;
  return problem ?? `Cheetah ${version} is out`;
}

// Not while the user is changing it: a download brings a new state every second.
function keep(id, value) {
  if (document.activeElement !== el(id)) el(id).value = value;
}

function show(state) {
  last = state;
  const connected = state.signedIn || state.hasClaudeKey;
  document.body.dataset.view = page ?? (connected ? 'setup' : 'welcome');
  el('welcome-problem').textContent = state.problem ?? '';

  const { update, askUpdates } = state;
  const agreed = Boolean(update) && update.percent !== null;
  const showUpdate = agreed || Boolean(update && askUpdates && !updateLater);
  el('update').hidden = !showUpdate;
  el('update-text').textContent = showUpdate ? updateLine(update) : '';
  for (const id of ['update-now', 'update-later', 'update-never']) el(id).hidden = agreed;
  el('update-now').textContent = update?.problem ? 'Try again' : 'Update';
  el('updates-on').hidden = askUpdates || showUpdate;

  el('plan-notice').hidden = !state.signedIn || state.planNoticeSeen || showUpdate;
  document.querySelector(`[name="provider"][value="${state.provider}"]`).checked = true;
  el('use-chatgpt').disabled = !state.signedIn;
  el('chatgpt-title').textContent = state.signedIn && state.provider === 'chatgpt' ? 'Using ChatGPT plan' : 'ChatGPT';
  el('email').textContent = state.signedIn ? state.email ?? '' : 'Not connected';
  el('usage').hidden = !state.signedIn;
  el('sign-out').hidden = !state.signedIn;
  el('add-chatgpt').hidden = state.signedIn;
  el('use-claude').disabled = !state.hasClaudeKey;
  el('claude-note').textContent = state.hasClaudeKey ? 'Key saved, encrypted on this PC' : 'Not connected';
  el('claude-remove').hidden = !state.hasClaudeKey;
  el('add-claude').hidden = state.hasClaudeKey;
  el('fast-row').hidden = !state.signedIn || state.provider !== 'chatgpt';
  el('fast').checked = state.fast;

  el('folder').textContent = state.projectDir ?? 'No folder chosen';
  el('folder').title = state.projectDir ?? '';
  const loaded = state.project ? `${plural(state.project.files, 'file')}, ${plural(state.project.characters, 'character')}` : '';
  el('files').textContent = state.projectLoading ? 'Reading files' : loaded;
  el('choose-folder').textContent = state.projectDir ? 'Change' : 'Choose folder';
  el('project-problem').textContent = state.projectProblem ?? '';
  el('project-problem').hidden = !state.projectProblem;
  const [studyText, button, action] = studyLine(state);
  el('study').hidden = !studyText;
  el('study-text').textContent = studyText;
  el('study-text').classList.toggle('problem', Boolean(state.study.problem));
  el('study-button').textContent = button;
  el('study-button').hidden = !button;
  el('study-button').dataset.action = action;
  const omitted = state.study.reading ? [] : state.project?.omitted ?? [];
  el('left-out').hidden = !omitted.length;
  el('left-out-title').textContent = `${plural(omitted.length, 'file')} left out`;
  el('omitted').replaceChildren(...omitted.map(({ path, reason }) => {
    const item = document.createElement('li');
    for (const text of [path, reason]) item.appendChild(document.createElement('span')).textContent = text;
    return item;
  }));

  if (!el('language').options.length) el('language').append(...state.languages.map(({ code, name }) => new Option(name, code)));
  keep('language', state.language);
  el('language').disabled = state.inCall;
  const [speechText, speechButton, speechAction] = speechLine(state);
  el('speech').hidden = !speechText;
  el('speech-text').textContent = speechText;
  el('speech-text').classList.toggle('problem', Boolean(state.speech.problem));
  el('speech-button').textContent = speechButton;
  el('speech-button').dataset.action = speechAction;

  keep('silence', state.silenceMs);
  keep('opacity', state.opacity);
  showSliders();
  keep('format', state.format);
  el('consented').checked = state.consented;

  const missing = nextStep(state);
  el('start').disabled = Boolean(missing) && !state.inCall;
  el('start').textContent = state.inCall ? 'Back to the call' : 'Start listening';
  el('next').textContent = state.problem ?? missing;
  el('next').classList.toggle('problem', Boolean(state.problem));
}

function showSliders() {
  el('silence-value').textContent = `${(el('silence').value / 1000).toFixed(1)} s`;
  el('opacity-value').textContent = `${Math.round(el('opacity').value * 100)}%`;
}

function open(next) {
  page = next;
  show({ ...last, problem: null });
}

const run = async (...args) => show(await cheetah.run(...args));
const change = (name, read) => (event) => run('change', name, read(event.target));

async function signIn() {
  const attempt = ++signInAttempt;
  open('chatgpt');
  const state = await cheetah.run('sign-in');
  if (attempt !== signInAttempt && state.problem) return; // started again or left meanwhile
  page = null;
  show(state);
}
for (const id of ['sign-in', 'sign-in-again', 'add-chatgpt']) el(id).addEventListener('click', signIn);
el('chatgpt-back').addEventListener('click', () => {
  signInAttempt++;
  cheetah.run('cancel-sign-in');
  open(null);
});

function openClaude() {
  el('claude-status').textContent = 'Stored encrypted on this PC';
  el('claude-status').className = 'note';
  open('claude');
}
for (const id of ['to-claude', 'add-claude']) el(id).addEventListener('click', openClaude);
el('claude-back').addEventListener('click', () => open(null));
el('claude-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!el('claude-key').value.trim()) return;
  el('claude-save').disabled = true;
  el('claude-status').textContent = 'Checking the key';
  el('claude-status').className = 'note';
  const state = await cheetah.run('claude-key', el('claude-key').value);
  el('claude-save').disabled = false;
  if (state.problem) {
    el('claude-status').textContent = state.problem;
    el('claude-status').className = 'problem';
    return;
  }
  el('claude-key').value = '';
  page = null;
  show(state);
});
el('claude-remove').addEventListener('click', () => run('claude-key', ''));

for (const button of document.querySelectorAll('[data-open]')) button.addEventListener('click', () => cheetah.openPage(button.dataset.open));
el('sign-out').addEventListener('click', () => run('sign-out'));
el('update-now').addEventListener('click', () => run('update'));
el('update-later').addEventListener('click', () => { updateLater = true; show(last); });
el('update-never').addEventListener('click', () => run('change', 'askUpdates', false));
el('updates-on').addEventListener('click', () => { updateLater = false; run('change', 'askUpdates', true); });
el('plan-notice-ok').addEventListener('click', () => run('change', 'planNoticeSeen', true));
el('fast').addEventListener('change', change('fast', (input) => input.checked));
el('consented').addEventListener('change', change('consented', (input) => input.checked));
el('format').addEventListener('change', change('format', (input) => input.value.trim()));
el('silence').addEventListener('input', showSliders);
el('silence').addEventListener('change', change('silenceMs', (input) => Number(input.value)));
el('opacity').addEventListener('input', showSliders);
el('opacity').addEventListener('change', change('opacity', (input) => Number(input.value)));
for (const input of document.querySelectorAll('[name="provider"]')) input.addEventListener('change', change('provider', () => input.value));
el('choose-folder').addEventListener('click', () => run('choose-folder'));
for (const id of ['study-button', 'speech-button']) el(id).addEventListener('click', (event) => run(event.target.dataset.action));
el('language').addEventListener('change', change('language', (input) => input.value));
el('start').addEventListener('click', () => run('start'));

cheetah.on('refresh', () => run('state')); // a project folder started or finished loading
// Reopened during a call. Not on focus: that would wipe a sign-in problem as the user returns from the browser.
document.addEventListener('visibilitychange', () => { if (!document.hidden) run('state'); });
run('state');
