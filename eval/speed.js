// Measures the time from the end of a spoken question to the first bullet, using a computer voice.
// Usage: put your keys in .env, then `npm run speed`. Takes about a minute and uses a little API credit.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createAnswerer } = require('../src/answerer');
const { createSession } = require('../src/session');

const ROOT = path.join(__dirname, '..');
const SILENCE_MS = 500;
const ROUNDS = 2;
const CHUNK_BYTES = 960; // 20 ms
const QUESTIONS = [
  'Why did you choose Electron instead of a web app?',
  'How do you decide whether something is a question?',
  'Walk me through what happens after someone stops talking.',
  'Where are the user\'s A P I keys stored?',
  'What happens if the connection drops during the call?',
];

try {
  process.loadEnvFile(path.join(ROOT, '.env'));
} catch {
  // Keys can also come from the environment.
}

function speak() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cheetah-speed-'));
  const script = `
    Add-Type -AssemblyName System.Speech
    $voice = New-Object System.Speech.Synthesis.SpeechSynthesizer
    $format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(24000, 'Sixteen', 'Mono')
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

async function measure(provider, apiKey, clips, project) {
  const answerer = createAnswerer({ provider, apiKey, projectText: project });
  await answerer.warm();
  const timings = [];
  const problems = [];
  let ready;
  let settled = () => {};
  const connected = new Promise((resolve, reject) => { ready = { resolve, reject }; });
  const session = createSession({
    openaiKey: process.env.OPENAI_API_KEY,
    answerer,
    silenceMs: SILENCE_MS,
    onStatus: (status, message) => {
      if (status === 'ready') ready.resolve();
      if (status === 'error') { problems.push(message); ready.reject(new Error(message)); settled(); }
    },
    onQuestion() {},
    onText() {},
    onDone: () => settled(),
    onError: (message) => { problems.push(message); settled(); },
    onTiming: (timing) => timings.push(timing),
  });
  await connected;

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
      const limit = question.length / 48 + 6000;
      await Promise.race([answered, new Promise((resolve) => setTimeout(resolve, limit))]);
      await new Promise((resolve) => setTimeout(resolve, 2200)); // long enough to count as a new question
    }
  }
  clearInterval(feed);
  session.close();
  return { provider, timings, problems };
}

async function main() {
  if (!process.env.OPENAI_API_KEY) throw new Error('Add OPENAI_API_KEY=... to the .env file first');
  const clips = speak();
  const project = projectText();
  const runs = [['openai', process.env.OPENAI_API_KEY], ['claude', process.env.ANTHROPIC_API_KEY]].filter(([, key]) => key);
  const results = await Promise.allSettled(runs.map(([provider, key]) => measure(provider, key, clips, project)));

  const asked = clips.length * ROUNDS;
  console.log(`Project text: ${project.length} characters. Pause setting: ${SILENCE_MS} ms.\n`);
  console.log('| Provider | Answered | Median | Slowest | Transcript after pause | First token | First bullet |');
  console.log('|---|---|---|---|---|---|---|');
  results.forEach((result, i) => {
    const [provider] = runs[i];
    if (result.status === 'rejected') return console.log(`| ${provider} | failed: ${result.reason.message} | | | | | |`);
    const { timings } = result.value;
    if (!timings.length) return console.log(`| ${provider} | 0 of ${asked} | | | | | |`);
    const total = timings.map((t) => SILENCE_MS + t.pauseToFinal + t.finalToFirstBullet);
    const mid = (key) => `${median(timings.map((t) => t[key]))} ms`;
    console.log(`| ${provider} | ${timings.length} of ${asked} | ${median(total)} ms | ${Math.max(...total)} ms `
      + `| ${mid('pauseToFinal')} | ${mid('finalToFirstToken')} | ${mid('finalToFirstBullet')} |`);
  });
  for (const result of results) {
    if (result.value?.problems.length) console.log(`\n${result.value.provider} problems: ${[...new Set(result.value.problems)].join('; ')}`);
  }
}

main().then(() => process.exit(0), (error) => { console.error(error.message); process.exit(1); });
