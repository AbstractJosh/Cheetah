const { parentPort, workerData } = require('node:worker_threads');
const { OnlineRecognizer } = require('sherpa-onnx-node');
const { modelFiles, SAMPLE_RATE, tidy, toSamples } = require('./transcriber');

// The model keeps the last words to itself until more sound follows. This much silence brings them out.
// 0.74 s is twice as quick, but then the final punctuation is missing more often (6 of 10 recordings instead of 4).
const SILENCE = new Float32Array(SAMPLE_RATE * 1.3);

const { modelDir, language } = workerData;
const recognizer = new OnlineRecognizer({
  featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
  modelConfig: { ...modelFiles(modelDir), numThreads: 4 },
});
const streams = new Map(); // speech -> stream

function open(speech) {
  const stream = recognizer.createStream();
  stream.setOption('language', language);
  streams.set(speech, stream);
  return stream;
}

function hear(stream, samples) {
  stream.acceptWaveform({ sampleRate: SAMPLE_RATE, samples });
  while (recognizer.isReady(stream)) recognizer.decode(stream);
}

parentPort.on('message', ({ speech, audio, read, end }) => {
  if (end) {
    streams.delete(speech);
    return;
  }
  const stream = streams.get(speech) ?? open(speech);
  if (audio) {
    hear(stream, toSamples([audio]));
    return;
  }
  try {
    hear(stream, SILENCE); // the stream is not finished: the person may go on
    parentPort.postMessage({ request: read, text: tidy(recognizer.getResult(stream).text, language) });
  } catch (error) {
    parentPort.postMessage({ request: read, error: error.message });
  }
});
parentPort.postMessage({ ready: true });
