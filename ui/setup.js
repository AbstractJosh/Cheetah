const el = (id) => document.getElementById(id);
const plural = (count, word) => `${count.toLocaleString('en')} ${word}${count === 1 ? '' : 's'}`;

function nextStep(state) {
  if (!state.ready) return state.provider === 'claude' ? 'Add your Claude key first' : 'Sign in with ChatGPT first';
  if (state.projectLoading) return 'Reading your project folder';
  if (!state.project) return 'Choose your project folder first';
  if (!state.consented) return 'Last step: tick the box at the bottom';
  return '';
}

function show(state) {
  el('signed-out').hidden = state.signedIn;
  el('signed-in').hidden = !state.signedIn;
  el('email').textContent = state.email ?? '';
  el('plan-notice').hidden = !state.signedIn || state.planNoticeSeen;
  el('fast-row').hidden = !state.signedIn || state.provider !== 'chatgpt';
  el('fast').checked = state.fast;
  el('claude-form').hidden = state.hasClaudeKey;
  el('claude-saved').hidden = !state.hasClaudeKey;
  el('choose-provider').hidden = !(state.signedIn && state.hasClaudeKey);
  document.querySelector(`[name="provider"][value="${state.provider}"]`).checked = true;

  el('folder').textContent = state.projectDir ?? 'No folder chosen';
  el('folder').title = state.projectDir ?? '';
  const loaded = state.project ? `${plural(state.project.files, 'file')}, ${plural(state.project.characters, 'character')}` : '';
  el('files').textContent = state.projectLoading ? 'Reading files' : loaded;
  el('choose-folder').textContent = state.projectDir ? 'Change' : 'Choose folder';
  el('project-problem').textContent = state.projectProblem ?? '';
  el('project-problem').hidden = !state.projectProblem;
  const omitted = state.project?.omitted ?? [];
  el('left-out').hidden = !omitted.length;
  el('left-out-title').textContent = `${plural(omitted.length, 'file')} left out`;
  el('omitted').replaceChildren(...omitted.map(({ path, reason }) => {
    const item = document.createElement('li');
    for (const text of [path, reason]) item.appendChild(document.createElement('span')).textContent = text;
    return item;
  }));

  el('silence').value = state.silenceMs;
  el('opacity').value = state.opacity;
  showSliders();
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

let signInAttempt = 0;
const run = async (...args) => show(await cheetah.run(...args));
const change = (name, read) => (event) => run('change', name, read(event.target));

el('sign-in').addEventListener('click', () => {
  // Clicking again starts over, for when the browser page was closed.
  el('next').textContent = 'Approve Cheetah in your browser, then come back';
  el('next').classList.remove('problem');
  const attempt = ++signInAttempt;
  cheetah.run('sign-in').then((state) => { if (attempt === signInAttempt) show(state); }); // an earlier attempt just ends quietly
});
el('sign-out').addEventListener('click', () => run('sign-out'));
el('usage').addEventListener('click', cheetah.openUsage);
el('plan-notice-ok').addEventListener('click', () => run('change', 'planNoticeSeen', true));
el('fast').addEventListener('change', change('fast', (input) => input.checked));
el('consented').addEventListener('change', change('consented', (input) => input.checked));
el('silence').addEventListener('input', showSliders);
el('silence').addEventListener('change', change('silenceMs', (input) => Number(input.value)));
el('opacity').addEventListener('input', showSliders);
el('opacity').addEventListener('change', change('opacity', (input) => Number(input.value)));
for (const input of document.querySelectorAll('[name="provider"]')) input.addEventListener('change', change('provider', () => input.value));
el('claude-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const key = el('claude-key').value;
  el('claude-key').value = '';
  if (key.trim()) run('claude-key', key);
});
el('claude-remove').addEventListener('click', () => run('claude-key', ''));
el('choose-folder').addEventListener('click', () => run('choose-folder'));
el('start').addEventListener('click', () => run('start'));

cheetah.on('refresh', () => run('state')); // a project folder started or finished loading
// Reopened during a call. Not on focus: that would wipe a sign-in problem as the user returns from the browser.
document.addEventListener('visibilitychange', () => { if (!document.hidden) run('state'); });
run('state');
