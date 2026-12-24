const { createPauseDetector } = require('./pause');
const { createTranscriber } = require('./transcriber');
const { createEngine } = require('./engine');

// Call audio in, answers out.
function createSession({ openaiKey, url, answerer, silenceMs, onStatus, ...callbacks }) {
  const unfinished = new Map(); // words heard but not finalised, by transcription item
  const engine = createEngine({ answerer, ...callbacks });
  const transcriber = createTranscriber({
    apiKey: openaiKey,
    url,
    onPartial: (id, text) => unfinished.set(id, text),
    onFinal: (id, text) => {
      unfinished.delete(id);
      engine.final(text);
    },
    onStatus: (status, message) => {
      if (status === 'reconnecting') unfinished.clear();
      onStatus(status, message);
    },
  });
  const detector = createPauseDetector({
    silenceMs,
    onStart: engine.speechStart,
    onAudio: transcriber.append,
    onPause: () => {
      transcriber.commit();
      engine.pause();
    },
  });

  return {
    audio: detector.push,
    force: () => engine.force([...unfinished.values()].join(' ')),
    setAnswerer: engine.setAnswerer,
    close() {
      transcriber.close();
      engine.stop();
    },
  };
}

module.exports = { createSession };
