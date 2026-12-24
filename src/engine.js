const { createMarkerParser } = require('./marker');

const CONTINUE_MS = 2000; // speech resuming this soon after a pause belongs to the same sentence
const MAX_UTTERANCE_MS = 30_000; // people chatting with short gaps must not become one endless question
const CONTEXT_MS = 60_000;

function createEngine({ answerer, now = Date.now, onQuestion, onText, onDone, onError, onTiming = () => {} }) {
  const history = []; // { text, startedAt, endedAt }, oldest first
  const running = new Map(); // id -> { controller, utterance, force }
  let nextId = 1;
  let shownId = 0;
  let latestId = 0;
  let startedAt = 0;

  function abortOlderThan(id) {
    for (const [other, request] of running) if (other < id) request.controller.abort();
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
    running.set(id, { controller, utterance, force });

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
    speechStart() { startedAt = now(); },

    // Returns what final() needs to know about the stretch of speech that just ended.
    pause(silence) { return { startedAt, pausedAt: now(), silence }; },

    final(rawText, { startedAt: from, pausedAt, silence }) {
      const text = rawText.trim();
      if (!text) return;
      const tiny = text.split(/\s+/).length < 3 && !text.endsWith('?');
      let entry = history.at(-1);
      let force = false;
      if (entry && from - entry.endedAt <= CONTINUE_MS && from - entry.startedAt <= MAX_UTTERANCE_MS) {
        const filler = tiny && entry.text.endsWith('?'); // "Right." after a question changes nothing
        entry.text += ` ${text}`;
        entry.endedAt = pausedAt;
        if (filler) return;
        // Drop the draft for the unfinished sentence, but leave an answer that is already on screen.
        const draft = latestId === shownId ? undefined : running.get(latestId);
        draft?.controller.abort();
        force = draft?.force ?? false; // the user is still waiting for the answer they asked for
      } else {
        entry = { text, startedAt: from, endedAt: pausedAt };
        history.push(entry);
        while (history.length > 1 && history[0].endedAt < now() - CONTEXT_MS) history.shift();
      }
      const worthAsking = force || entry.text.endsWith('?') || entry.text.split(/\s+/).length >= 3;
      if (worthAsking) answer({ utterance: entry.text, context: contextBefore(entry), force, pausedAt, silence });
    },

    force(partialText) {
      const entry = history.at(-1);
      const utterance = [entry?.text, partialText.trim()].filter(Boolean).join(' ');
      if (!utterance) {
        onError('Nothing has been said yet');
        return;
      }
      if ([...running.values()].some((request) => request.force && request.utterance === utterance)) return;
      answer({ utterance, context: contextBefore(entry), force: true });
    },

    stop() { abortOlderThan(Infinity); },
  };
}

module.exports = { createEngine };
