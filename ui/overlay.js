const el = (id) => document.getElementById(id);
const STATUS = { connecting: 'Connecting', ready: 'Listening', reconnecting: 'Reconnecting', error: 'Problem' };

function problem(message) {
  el('problem').textContent = message ?? '';
  el('problem').hidden = !message;
}

cheetah.on('status', (status, message) => {
  el('dot').className = `dot ${status}`;
  el('status').textContent = STATUS[status];
  problem(message);
});
cheetah.on('question', (question) => {
  problem();
  el('question').textContent = question;
  el('answer').textContent = '';
});
cheetah.on('text', (delta) => { el('answer').textContent += delta; });
cheetah.on('error', problem);
el('now').addEventListener('click', cheetah.answerNow);
el('close').addEventListener('click', cheetah.close);

async function listen() {
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: true,
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
  for (const track of stream.getVideoTracks()) track.stop();
  const context = new AudioContext({ sampleRate: 16000 });
  await context.audioWorklet.addModule('pcm-worklet.js');
  const pcm = new AudioWorkletNode(context, 'pcm', { numberOfOutputs: 0 });
  pcm.port.onmessage = ({ data }) => cheetah.sendAudio(data);
  context.createMediaStreamSource(new MediaStream(stream.getAudioTracks())).connect(pcm);
}

listen().catch((error) => problem(`Cannot hear the computer's audio: ${error.message}`));
