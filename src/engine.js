const { createMarkerParser } = require('./marker');

const CONTINUE_MS = 2000; // speech resuming this soon after a pause belongs to the same sentence
const MAX_UTTERANCE_MS = 30_000; // people chatting with short gaps must not become one endless question
const CONTEXT_MS = 60_000;

function createEngine({ answerer, now = Date.now, onQuestion, onText, onDone, onError, onTiming = () => {} }) {
  const history = []; // { text, startedAt, endedAt }, oldest first
  const running = new Map(); // id -> AbortController
  let nextId = 1;
  let shownId = 0;
  let latestId = 0;
  let speech = { startedAt: 0, continues: false };
  let segment = null; // the last stretch of speech that ended in a pause

  function abortOlderThan(id) {
    for (const [other, controller] of running) if (other < id) controller.abort();
  }

  function contextBefore(entry) {
    const since = now() - CONTEXT_MS;
    return history.filter((other) => other !== entry && other.endedAt >= since).map((other) => other.text).join('\n');
  }

  async function answer({ utterance, context, force = false, pausedAt = null, silence }) {
    const id = nextId++;
    const controller = new AbortController();
    const { signal } = controller;
    const askedAt = now();
    let firstTokenAt = null;
    let answerText = '';
    let timed = pausedAt === null;
    latestId = id;
    running.set(id, controller);

    function reportTiming() {
      if (timed) return;
      timed = true;
      onTiming({
        silence,
        pauseToFinal: askedAt - pausedAt,
        finalToFirstToken: firstTokenAt - askedAt,
        finalToFirstBullet: now() - askedAt,
      });
    }

    const parser = createMarkerParser({
      onSkip: () => { if (force) onError('No answer found for that'); },
      onQuestion: (question) => {
        if (id < shownId) {
          controller.abort();
          return;
        }
        shownId = id;
        abortOlderThan(id);
        onQuestion(id, question);
      },
      onText: (delta) => {
        if (signal.aborted) return;
        onText(id, delta);
        answerText += delta;
        if (answerText.trimStart().includes('\n')) reportTiming();
      },
    });

    try {
      for await (const delta of answerer.ask({ utterance, context, force, signal })) {
        if (signal.aborted) return;
        firstTokenAt ??= now();
        parser.push(delta);
      }
      if (signal.aborted) return;
      parser.end();
      if (shownId === id) {
        if (answerText) reportTiming();
        onDone(id);
      }
    } catch (error) {
      if (!signal.aborted) onError(error.message);
    } finally {
      running.delete(id);
    }
  }

  return {
    speechStart() {
      const startedAt = now();
      speech = { startedAt, continues: segment !== null && startedAt - segment.pausedAt <= CONTINUE_MS };
    },

    pause(silence) {
      segment = { ...speech, pausedAt: now(), silence };
    },

    final(rawText) {
      const text = rawText.trim();
      if (!text) return;
      const { startedAt, continues, pausedAt, silence } = segment ?? { ...speech, pausedAt: now() };
      let entry = history.at(-1);
      if (continues && entry && startedAt - entry.startedAt <= MAX_UTTERANCE_MS) {
        entry.text += ` ${text}`;
        entry.endedAt = pausedAt;
        // Drop the draft for the unfinished sentence, but leave an answer that is already on screen.
        if (latestId !== shownId) running.get(latestId)?.abort();
      } else {
        entry = { text, startedAt, endedAt: pausedAt };
        history.push(entry);
        while (history.length > 1 && history[0].endedAt < now() - CONTEXT_MS) history.shift();
      }
      const tiny = entry.text.split(/\s+/).length < 3 && !entry.text.endsWith('?');
      if (!tiny) answer({ utterance: entry.text, context: contextBefore(entry), pausedAt, silence });
    },

    force(partialText) {
      const entry = history.at(-1);
      const utterance = [entry?.text, partialText.trim()].filter(Boolean).join(' ');
      if (!utterance) {
        onError('Nothing has been said yet');
        return;
      }
      answer({ utterance, context: contextBefore(entry), force: true });
    },

    setAnswerer(next) { answerer = next; },

    stop() { abortOlderThan(Infinity); },
  };
}

module.exports = { createEngine };
