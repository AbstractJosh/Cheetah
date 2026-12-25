const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { modelFor } = require('./languages');
const { openLive } = require('./live');

const SAMPLE_RATE = 16000;
const MODEL_NAME = 'sherpa-onnx-nemo-parakeet_tdt_transducer_110m-en-36000-int8';
// The installer puts the model beside the app archive, not inside it.
const HOME = __dirname.includes('app.asar') ? process.resourcesPath : path.join(__dirname, '..');
const MODEL_DIR = path.join(HOME, 'models', MODEL_NAME);

// Greek writes its question mark as ";", and the rest of Cheetah looks for "?".
const tidy = (text, language) => (language === 'el' ? text.replace(/[;\u037e]/g, '?') : text).trim();

function modelFiles(modelDir) {
  const file = (name) => path.join(modelDir, name);
  return {
    transducer: { encoder: file('encoder.int8.onnx'), decoder: file('decoder.int8.onnx'), joiner: file('joiner.int8.onnx') },
    tokens: file('tokens.txt'),
    provider: 'cpu',
  };
}

// Resolves with openSpeech, which starts one stretch of speech: { push(pcm), read(), end() }.
// `read` gives the text of everything pushed so far, and the speech can go on after it.
async function loadRecognizer(modelDir, language = 'en') {
  if (modelFor(language).live) return openLive(new Worker(path.join(__dirname, 'live-worker.js'), { workerData: { modelDir, language } }));
  const { OfflineRecognizer } = require('sherpa-onnx-node'); // loaded late: tests without the model need no native code
  const recognizer = await OfflineRecognizer.createAsync({
    featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
    modelConfig: {
      ...modelFiles(modelDir),
      modelType: 'nemo_transducer',
      numThreads: language === 'en' ? 2 : 4, // leaves room for the call itself; the other model is six times bigger
    },
  });
  return atOnce(async (samples) => {
    const stream = recognizer.createStream();
    stream.acceptWaveform({ sampleRate: SAMPLE_RATE, samples });
    const { text } = await recognizer.decodeAsync(stream);
    return tidy(text, language);
  });
}

function toSamples(chunks) {
  const pcm = Buffer.concat(chunks);
  const samples = new Float32Array(pcm.length >> 1);
  for (let i = 0; i < samples.length; i++) samples[i] = pcm.readInt16LE(i * 2) / 32768;
  return samples;
}

// For models that read a stretch of speech in one go.
const atOnce = (recognize) => () => {
  const chunks = [];
  return { push: (pcm) => { chunks.push(pcm); }, read: () => recognize(toSamples(chunks)), end() {} };
};

const explain = (error) => (error.stopped ? error.message : 'Some speech could not be recognised');

function createTranscriber({ openSpeech, onFinal, onError }) {
  let speech = null; // what was said since the last commit
  let closed = false;
  let queue = Promise.resolve(); // one at a time, so text always arrives in the order it was spoken

  function read(from) {
    const result = queue.then(() => from.read());
    queue = result.catch(() => {});
    return result;
  }

  return {
    append(buf) {
      speech ??= openSpeech();
      speech.push(buf);
    },

    // `knownText` (or a promise of it) is what current() already returned for this speech.
    // `segment` is handed back with the text, to tell which stretch of speech it belongs to.
    commit(knownText, segment) {
      if (!speech) return;
      const said = speech;
      speech = null;
      const result = knownText === undefined ? read(said) : queue.then(() => knownText);
      queue = result.then(
        (text) => { if (!closed) onFinal(text, segment); },
        (error) => { if (!closed) onError(explain(error)); },
      ).finally(said.end);
    },

    // Waits for earlier speech to be reported first.
    async current() {
      if (!speech) {
        await queue;
        return '';
      }
      return read(speech);
    },

    close() { closed = true; },
  };
}

module.exports = { atOnce, createTranscriber, explain, loadRecognizer, MODEL_DIR, MODEL_NAME, modelFiles, SAMPLE_RATE, tidy, toSamples };
