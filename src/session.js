const { createPauseDetector } = require('./pause');
const { createTranscriber } = require('./transcriber');
const { createEngine } = require('./engine');

// Call audio in, answers out.
function createSession({ recognize, answerer, silenceMs, ...callbacks }) {
  const engine = createEngine({ answerer, ...callbacks });
  const transcriber = createTranscriber({ recognize, onFinal: engine.final, onError: callbacks.onError });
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
    async force() {
      try {
        engine.force(await transcriber.current());
      } catch {
        callbacks.onError('Some speech could not be recognised');
      }
    },
    setAnswerer: engine.setAnswerer,
    close() {
      transcriber.close();
      engine.stop();
    },
  };
}

module.exports = { createSession };
