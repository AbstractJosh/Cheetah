// Measures the time from the end of a spoken question to the first bullet, using a computer voice.
// Usage: `npm run speed`. Opens the ChatGPT sign-in if needed, takes about a minute and uses a little of your plan.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { app } = require('electron');
const { openAccount } = require('../src/account');
const { createAnswerer } = require('../src/answerer');
const { createSession } = require('../src/session');
const { loadRecognizer, MODEL_DIR } = require('../src/transcriber');

const ROOT = path.join(__dirname, '..');
const SILENCE_MS = 500;
const ROUNDS = 2;
const CHUNK_BYTES = 640; // 20 ms
const QUESTIONS = [
  'Why did you choose Electron instead of a web app?',
  'How do you decide whether something is a question?',
  'Walk me through what happens after someone stops talking.',
  'Where is the sign-in stored, and is it encrypted?',
  'What happens if the connection drops during the call?',
];

function speak() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cheetah-speed-'));
  const script = `
    Add-Type -AssemblyName System.Speech
    $voice = New-Object System.Speech.Synthesis.SpeechSynthesizer
    $format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, 'Sixteen', 'Mono')
    $i = 0
    foreach ($text in ($env:CHEETAH_QUESTIONS | ConvertFrom-Json)) {
      $voice.SetOutputToWaveFile((Join-Path $env:CHEETAH_DIR "$i.wav"), $format)
      $voice.Speak($text)
      $i++
    }
    $voice.Dispose()`;
  execFileSync('powershell', ['-NoProfile', '-Command', script],
    { env: { ...process.env, CHEETAH_QUESTIONS: JSON.stringify(QUESTIONS), CHEETAH_DIR: dir } });
  const clips = QUESTIONS.map((_, i) => {
    const pcm = fs.readFileSync(path.join(dir, `${i}.wav`)).subarray(44);
    let end = pcm.length - (pcm.length % 2);
    while (end > 0 && Math.abs(pcm.readInt16LE(end - 2)) < 200) end -= 2; // the voice adds its own silence
    return pcm.subarray(0, end);
  });
  fs.rmSync(dir, { recursive: true });
  return clips;
}

function projectText() {
  const files = ['docs/superpowers/specs', 'docs/superpowers/plans', 'src', 'ui']
    .flatMap((dir) => fs.readdirSync(path.join(ROOT, dir)).map((name) => `${dir}/${name}`));
  return files.map((file) => `=== ${file} ===\n${fs.readFileSync(path.join(ROOT, file), 'utf8')}`).join('\n');
}

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)];

async function measure({ provider, clips, recognize, ...options }) {
  const usage = [];
  const answerer = createAnswerer({ provider, ...options, onUsage: (use) => usage.push(use) });
  await answerer.warm();
  usage.length = 0;
  const timings = [];
  const problems = [];
  let settled = () => {};
  const session = createSession({
    recognize,
    answerer,
    silenceMs: SILENCE_MS,
    onQuestion() {},
    onText() {},
    onDone: () => settled(),
    onError: (message) => { problems.push(message); settled(); },
    onTiming: (timing) => timings.push(timing),
  });

  const quiet = Buffer.alloc(CHUNK_BYTES);
  let clip = quiet;
  let at = 0;
  let next = performance.now();
  // Feeds audio at the speed it would really arrive.
  const feed = setInterval(() => {
    for (; next <= performance.now(); next += 20) {
      const chunk = clip.subarray(at, at + CHUNK_BYTES);
      at += CHUNK_BYTES;
      session.audio(chunk.length === CHUNK_BYTES ? chunk : quiet);
    }
  }, 5);

  for (let round = 0; round < ROUNDS; round++) {
    for (const question of clips) {
      const answered = new Promise((resolve) => { settled = resolve; });
      clip = question;
      at = 0;
      const limit = question.length / 32 + 8000;
      await Promise.race([answered, new Promise((resolve) => setTimeout(resolve, limit))]);
      await new Promise((resolve) => setTimeout(resolve, 2200)); // long enough to count as a new question
    }
  }
  clearInterval(feed);
  session.close();
  return { provider, timings, problems, usage };
}

async function main() {
  await app.whenReady();
  const { config, chatgpt } = openAccount();
  if (!chatgpt.signedIn()) {
    console.log('Your browser is opening. Approve Cheetah there to continue...');
    await chatgpt.signIn();
  }
  const recognize = await loadRecognizer(MODEL_DIR);
  const shared = { clips: speak(), recognize, projectText: projectText() };
  const model = await chatgpt.model();
  const claudeKey = config.getSecret('claudeKey');
  const runs = [
    { provider: 'chatgpt', apiKey: chatgpt.token, model, ...shared },
    ...(claudeKey ? [{ provider: 'claude', apiKey: claudeKey, ...shared }] : []),
  ];
  const results = await Promise.allSettled(runs.map(measure));
  const { clips } = shared;

  const asked = clips.length * ROUNDS;
  console.log(`ChatGPT model: ${model}. Project text: ${shared.projectText.length} characters. Pause setting: ${SILENCE_MS} ms.\n`);
  console.log('| Provider | Answered | Median | Slowest | Transcript after pause | First token | First bullet |');
  console.log('|---|---|---|---|---|---|---|');
  results.forEach((result, i) => {
    const { provider } = runs[i];
    if (result.status === 'rejected') return console.log(`| ${provider} | failed: ${result.reason.message} | | | | | |`);
    const { timings } = result.value;
    if (!timings.length) return console.log(`| ${provider} | 0 of ${asked} | | | | | |`);
    const total = timings.map((t) => SILENCE_MS + t.pauseToFinal + t.finalToFirstBullet);
    const mid = (key) => `${median(timings.map((t) => t[key]))} ms`;
    console.log(`| ${provider} | ${timings.length} of ${asked} | ${median(total)} ms | ${Math.max(...total)} ms `
      + `| ${mid('pauseToFinal')} | ${mid('finalToFirstToken')} | ${mid('finalToFirstBullet')} |`);
  });
  for (const { value } of results) {
    if (!value?.usage.length) continue;
    const mid = (key) => median(value.usage.map((use) => use[key]));
    console.log(`\n${value.provider}: each question reads ${mid('input')} tokens, ${mid('cached')} of them from cache, and writes ${mid('output')}.`);
  }
  for (const result of results) {
    if (result.value?.problems.length) console.log(`\n${result.value.provider} problems: ${[...new Set(result.value.problems)].join('; ')}`);
  }
}

main().then(() => app.exit(0), (error) => { console.error(error.message); app.exit(1); });
