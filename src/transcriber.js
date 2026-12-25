const path = require('node:path');

const SAMPLE_RATE = 16000;
const MODEL_NAME = 'sherpa-onnx-nemo-parakeet_tdt_transducer_110m-en-36000-int8';
// The installer puts the model beside the app archive, not inside it.
const HOME = __dirname.includes('app.asar') ? process.resourcesPath : path.join(__dirname, '..');
const MODEL_DIR = path.join(HOME, 'models', MODEL_NAME);

// Greek writes its question mark as ";", and the rest of Cheetah looks for "?".
const tidy = (text, language) => (language === 'el' ? text.replace(/[;\u037e]/g, '?') : text).trim();

async function loadRecognizer(modelDir, language = 'en') {
  const { OfflineRecognizer } = require('sherpa-onnx-node'); // loaded late: tests without the model need no native code
  const file = (name) => path.join(modelDir, name);
  const recognizer = await OfflineRecognizer.createAsync({
    featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
    modelConfig: {
      transducer: {
        encoder: file('encoder.int8.onnx'),
        decoder: file('decoder.int8.onnx'),
        joiner: file('joiner.int8.onnx'),
      },
      tokens: file('tokens.txt'),
      modelType: 'nemo_transducer',
      numThreads: language === 'en' ? 2 : 4, // leaves room for the call itself; the other model is six times bigger
      provider: 'cpu',
    },
  });
  return async (samples) => {
    const stream = recognizer.createStream();
    stream.acceptWaveform({ sampleRate: SAMPLE_RATE, samples });
    const { text } = await recognizer.decodeAsync(stream);
    return tidy(text, language);
  };
}

function toSamples(chunks) {
  const pcm = Buffer.concat(chunks);
  const samples = new Float32Array(pcm.length >> 1);
  for (let i = 0; i < samples.length; i++) samples[i] = pcm.readInt16LE(i * 2) / 32768;
  return samples;
}

function createTranscriber({ recognize, onFinal, onError }) {
  let speech = []; // audio since the last commit
  let closed = false;
  let queue = Promise.resolve(); // one at a time, so text always arrives in the order it was spoken

  function transcribe(chunks) {
    const result = queue.then(() => recognize(toSamples(chunks)));
    queue = result.catch(() => {});
    return result;
  }

  return {
    append(buf) { speech.push(buf); },

    // `knownText` (or a promise of it) is what current() already returned for this speech.
    // `segment` is handed back with the text, to tell which stretch of speech it belongs to.
    commit(knownText, segment) {
      if (!speech.length) return;
      const result = knownText === undefined ? transcribe(speech) : queue.then(() => knownText);
      speech = [];
      queue = result.then(
        (text) => { if (!closed) onFinal(text, segment); },
        () => { if (!closed) onError('Some speech could not be recognised'); },
      );
    },

    // Waits for earlier speech to be reported first.
    async current() {
      if (!speech.length) {
        await queue;
        return '';
      }
      return transcribe(speech);
    },

    close() { closed = true; },
  };
}

module.exports = { createTranscriber, loadRecognizer, MODEL_DIR, MODEL_NAME, tidy };
