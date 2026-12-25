const { parentPort, workerData } = require('node:worker_threads');
const { modelFiles, SAMPLE_RATE, tidy, toSamples } = require('./transcriber');

// The model keeps the last words to itself until more sound follows. This much silence brings them out.
// 0.74 s is twice as quick, but then the final punctuation is missing more often (6 of 10 recordings instead of 4).
const SILENCE = new Float32Array(SAMPLE_RATE * 1.3);

// Handles the messages that live.js sends.
function createListener({ recognizer, language, reply }) {
  const speeches = new Map(); // speech -> { stream, error }

  return ({ speech, audio, read, end }) => {
    if (end) {
      speeches.delete(speech);
      return;
    }
    if (!speeches.has(speech)) speeches.set(speech, {});
    const said = speeches.get(speech);
    try {
      if (said.error) throw said.error;
      if (!said.stream) {
        said.stream = recognizer.createStream();
        said.stream.setOption('language', language);
      }
      // The silence does not finish the stream: the person may go on.
      said.stream.acceptWaveform({ sampleRate: SAMPLE_RATE, samples: audio ? toSamples([audio]) : SILENCE });
      while (recognizer.isReady(said.stream)) recognizer.decode(said.stream);
      if (read) reply({ request: read, text: tidy(recognizer.getResult(said.stream).text, language) });
    } catch (error) {
      said.error = error; // costs this stretch of speech, not the rest of the call
      if (read) reply({ request: read, error: error.message });
    }
  };
}

if (parentPort && workerData?.modelDir) {
  const { OnlineRecognizer } = require('sherpa-onnx-node');
  const { modelDir, language } = workerData;
  const recognizer = new OnlineRecognizer({
    featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
    modelConfig: { ...modelFiles(modelDir), numThreads: 4 },
  });
  parentPort.on('message', createListener({ recognizer, language, reply: (message) => parentPort.postMessage(message) }));
  parentPort.postMessage({ ready: true });
}

module.exports = { createListener };
