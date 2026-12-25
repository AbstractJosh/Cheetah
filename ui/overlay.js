const el = (id) => document.getElementById(id);
const NO_AUDIO_MS = 15_000;

let answer = '';
let asWritten = false; // the answer follows the user's own format, not our bullets
let ready = false;
let thinking = false; // the user pressed "Answer now" and nothing has come back yet
let soundProblem = false;
let heardAudio = false;
let listeningSince = null;

function showProblem(message) {
  soundProblem = false;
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

// `code` becomes monospace. Built from text nodes, so nothing in an answer can act as HTML.
function fill(node, text) {
  node.replaceChildren(...text.split('`').map((part, i) => {
    if (i % 2 === 0) return document.createTextNode(part);
    const code = document.createElement('code');
    code.textContent = part;
    return code;
  }));
}

function showAnswer() {
  const { bullets, references } = readAnswer(answer, asWritten);
  const list = el('bullets');
  list.classList.toggle('as-written', asWritten);
  while (list.children.length > bullets.length) list.lastChild.remove();
  bullets.forEach((text, i) => {
    const item = list.children[i] ?? list.appendChild(document.createElement('li'));
    if (item.dataset.text === text) return;
    item.dataset.text = text;
    fill(item, text);
  });
  el('references').replaceChildren(...references.map((text) => {
    const item = document.createElement('span');
    item.textContent = text;
    return item;
  }));
}

cheetah.on('project', (name) => { el('empty').textContent = `Answers from ${name} appear here when someone asks about it`; });
cheetah.on('provider', (provider) => {
  el('provider').textContent = provider === 'claude' ? 'Using your Claude API key' : 'Using ChatGPT plan';
  el('usage').hidden = provider === 'claude';
});
cheetah.on('no-shortcut', () => {
  el('shortcut').hidden = true;
  el('now').classList.add('plain');
  showProblem('Ctrl+Space is in use. Click "Answer now" instead.');
});
cheetah.on('ready', () => {
  ready = true;
  listeningSince = Date.now();
  if (!el('problem').textContent.startsWith('Ctrl+Space')) showProblem();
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
  answer = '';
  asWritten = ownFormat;
  showAnswer();
  el('question').parentElement.scrollTop = 0;
});
cheetah.on('text', (delta) => {
  answer += delta;
  showAnswer();
});
cheetah.on('problem', (message) => {
  thinking = false;
  showProblem(message);
  showStatus();
});

el('now').addEventListener('click', cheetah.answerNow);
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
