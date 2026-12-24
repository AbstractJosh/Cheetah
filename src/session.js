const { createPauseDetector } = require('./pause');
const { createTranscriber } = require('./transcriber');
const { createEngine } = require('./engine');

const LULL_MS = 200;

// Call audio in, answers out.
function createSession({ recognize, answerer, silenceMs, ...callbacks }) {
  const engine = createEngine({ answerer, ...callbacks });
  const transcriber = createTranscriber({ recognize, onFinal: engine.final, onError: callbacks.onError });
  let lullText; // recognised during the current lull, so the pause that follows need not repeat it
  const detector = createPauseDetector({
    silenceMs,
    lullMs: LULL_MS,
    onStart: engine.speechStart,
    onAudio: transcriber.append,
    onLull: async () => {
      const reading = transcriber.current();
      lullText = reading;
      const text = await reading.catch(() => '');
      // Compared so that a slow result never ends newer speech.
      if (text.endsWith('?') && lullText === reading) detector.finish();
    },
    onPause: (waitedMs) => {
      transcriber.commit(waitedMs >= LULL_MS ? lullText : undefined);
      lullText = undefined;
      engine.pause(waitedMs);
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
    setSilence: detector.setSilence,
    close() {
      transcriber.close();
      engine.stop();
    },
  };
}

module.exports = { createSession };
