const BYTES_PER_MS = 32; // 16 kHz mono PCM16
const SPEECH_START_MS = 60; // ignores clicks
const MIN_SPEECH_RMS = 250;
const SPEECH_TO_NOISE = 3;
const NOISE_WINDOW_MS = 3000;

function rms(buf) {
  const count = buf.length >> 1;
  if (!count) return 0;
  let sum = 0;
  for (let i = 0; i < count; i++) {
    const sample = buf.readInt16LE(i * 2);
    sum += sample * sample;
  }
  return Math.sqrt(sum / count);
}

// ponytail: energy threshold, swap for a trained voice detector if music or noise triggers it
function createPauseDetector({ 
  silenceMs = 500, lullMs = 200, prerollMs = 300, maxSpeechMs = 25_000, onStart, onAudio, onLull = () => {}, onPause,
}) {
  let speaking = false;
  let loudMs = 0;
  let quietMs = 0;
  let speechMs = 0;
  // The quietest moment of the last few seconds is the background noise: speech always has gaps, a fan does not.
  const levels = [];
  let levelsMs = 0;
  let recent = []; // audio kept from just before speech is confirmed
  let recentMs = 0;

  function end() {
    speaking = false;
    loudMs = 0;
    onPause(quietMs);
  }

  return {
    push(buf) {
      const ms = buf.length / BYTES_PER_MS;
      const level = rms(buf);
      levels.push({ level, ms });
      levelsMs += ms;
      while (levelsMs - levels[0].ms >= NOISE_WINDOW_MS) levelsMs -= levels.shift().ms;
      const noise = levelsMs < NOISE_WINDOW_MS ? 0 : Math.min(...levels.map((entry) => entry.level));
      const loud = level > Math.max(MIN_SPEECH_RMS, noise * SPEECH_TO_NOISE);

      if (speaking) {
        onAudio(buf);
        const before = quietMs;
        quietMs = loud ? 0 : quietMs + ms;
        speechMs += ms;
        // Someone who never pauses is split, so recognising their speech stays quick.
        if (quietMs >= silenceMs || speechMs >= maxSpeechMs) end();
        else if (before < lullMs && quietMs >= lullMs) onLull();
        return;
      }

      loudMs = loud ? loudMs + ms : 0;
      recent.push(buf);
      recentMs += ms;
      while (recentMs - recent[0].length / BYTES_PER_MS >= prerollMs) {
        recentMs -= recent.shift().length / BYTES_PER_MS;
      }
      if (loudMs >= SPEECH_START_MS) {
        speaking = true;
        quietMs = 0;
        speechMs = 0;
        onStart();
        for (const chunk of recent) onAudio(chunk);
        recent = [];
        recentMs = 0;
      }
    },

    setSilence(ms) { silenceMs = ms; },

    // Ends the speech without waiting for the full pause, unless someone started talking again.
    finish() {
      if (speaking && quietMs >= lullMs) end();
    },
  };
}

module.exports = { createPauseDetector };
