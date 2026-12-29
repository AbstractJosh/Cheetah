const NO_AUDIO_MS = 15_000;

let answer = '';
let asWritten = false; // the answer follows the user's own format, not our bullets
let ready = false;
let thinking = false; // the user pressed "Answer now" and nothing has come back yet
let soundProblem = false;
let shortcutProblem = false;
let heardAudio = false;
let listeningSince = null;

function showProblem(message) {
  soundProblem = false;
  shortcutProblem = false;
  el('problem').textContent = message ?? '';
  el('problem').hidden = !message;
}

function showStatus() {
  const silent = !heardAudio && listeningSince !== null && Date.now() - listeningSince > NO_AUDIO_MS;
  if (!ready) el('status').textContent = 'Getting ready';
  else if (thinking) el('status').textContent = 'Thinking';
  else el('status').textContent = silent ? 'No call audio yet' : 'Listening';
}
setInterval(showStatus, 1000);

cheetah.on('project', (name) => { el('empty').textContent = `Answers from ${name} appear here when someone asks about it`; });
cheetah.on('provider', (provider) => {
  el('provider').textContent = provider === 'claude' ? 'Using your Claude API key' : 'Using ChatGPT plan';
  el('usage').hidden = provider === 'claude';
});
cheetah.on('shortcuts', (shortcuts) => {
  for (const { button, keys, works } of shortcuts) {
    el(button).classList.toggle('plain', !works);
    el(button).title = works ? `${el(button).dataset.hint} (${keys})` : el(button).dataset.hint;
    el(button).querySelector('kbd').textContent = keys;
  }
  const taken = shortcuts.filter(({ works }) => !works).map(({ keys }) => keys).join(' and ');
  if (taken) showProblem(`Another app uses ${taken}. Click the button instead, or choose other keys in the settings.`);
  else if (shortcutProblem) showProblem();
  shortcutProblem = Boolean(taken);
});
cheetah.on('ready', () => {
  ready = true;
  listeningSince = Date.now();
  if (!shortcutProblem) showProblem();
  showStatus();
});
cheetah.on('thinking', () => {
  thinking = true;
  showProblem();
  showStatus();
});
cheetah.on('question', (question, ownFormat) => {
  thinking = false;
  showProblem();
  showStatus();
  el('empty').hidden = true;
  el('question').textContent = question;
  el('pop-out').hidden = false;
  answer = '';
  asWritten = ownFormat;
  showAnswer(answer, asWritten);
  el('question').parentElement.scrollTop = 0;
});
cheetah.on('text', (delta) => {
  answer += delta;
  showAnswer(answer, asWritten);
});
cheetah.on('problem', (message) => {
  thinking = false;
  showProblem(message);
  showStatus();
});

el('now').addEventListener('click', cheetah.answerNow);
el('pop-out').addEventListener('click', cheetah.popOut);
el('setup').addEventListener('click', cheetah.openSetup);
el('close').addEventListener('click', cheetah.close);
el('usage').addEventListener('click', () => cheetah.openPage('usage'));

let loudest = 0;
function hear({ data }) {
  for (const sample of new Int16Array(data)) loudest = Math.max(loudest, Math.abs(sample));
  cheetah.sendAudio(data);
}
setInterval(() => {
  if (loudest > 100) heardAudio = true;
  const level = [300, 2000, 8000].filter((step) => loudest > step).length;
  if (el('spots').dataset.level !== String(level)) el('spots').dataset.level = level;
  loudest = 0;
}, 100);

async function listen() {
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: true,
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
  for (const track of stream.getVideoTracks()) track.stop();
  const [audio] = stream.getAudioTracks();
  const context = new AudioContext({ sampleRate: 16000 });
  try {
    await context.audioWorklet.addModule('pcm-worklet.js');
  } catch (error) {
    context.close();
    throw error;
  }
  const pcm = new AudioWorkletNode(context, 'pcm', { numberOfOutputs: 0 });
  pcm.port.onmessage = hear;
  context.createMediaStreamSource(new MediaStream([audio])).connect(pcm);
  // Happens when the sound output changes, for example when headphones are plugged in.
  audio.addEventListener('ended', () => {
    context.close();
    start();
  });
  if (soundProblem) showProblem();
}

function start() {
  listen().catch((error) => {
    showProblem(`Cannot hear the computer's sound: ${error.message}`);
    soundProblem = true;
    setTimeout(start, 5000);
  });
}
start();
