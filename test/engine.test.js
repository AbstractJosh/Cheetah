const test = require('node:test');
const assert = require('node:assert/strict');
const { createEngine } = require('../src/engine');

const settle = () => new Promise((resolve) => setImmediate(resolve));

// Each ask() stays open until the test replies, so tests control which answer arrives first.
function setup() {
  const asks = [];
  const shown = [];
  let time = 100_000;

  const answerer = {
    async* ask(request) {
      const ask = { ...request, deltas: [], done: false, error: null, wake() {} };
      asks.push(ask);
      while (true) {
        while (ask.deltas.length) yield ask.deltas.shift();
        if (ask.error) throw ask.error;
        if (request.signal.aborted) throw new Error('Request was aborted.');
        if (ask.done) return;
        // Wait without spinning, so an unanswered request cannot keep the test run alive.
        await new Promise((resolve) => {
          ask.wake = resolve;
          request.signal.addEventListener('abort', resolve, { once: true });
        });
      }
    },
  };
  const engine = createEngine({
    answerer,
    now: () => time,
    onQuestion: (id, q) => shown.push(['question', id, q]),
    onText: (id, delta) => shown.push(['text', id, delta]),
    onDone: (id) => shown.push(['done', id]),
    onError: (message) => shown.push(['error', message]),
  });

  const api = {
    engine,
    asks,
    shown,
    wait: (ms) => { time += ms; },
    // One utterance as the app sees it: speech, a pause, then the finished transcript.
    async say(text) {
      engine.speechStart();
      time += 1000;
      engine.final(text, engine.pause());
      await settle();
    },
    async reply(index, text) {
      asks[index].done = true;
      await api.stream(index, text);
    },
    async stream(index, text) {
      asks[index].deltas.push(text);
      asks[index].wake();
      for (let i = 0; i < 5; i++) await settle();
    },
    async fail(index, message) {
      asks[index].error = new Error(message);
      asks[index].wake();
      for (let i = 0; i < 5; i++) await settle();
    },
  };
  return api;
}

test('small talk shows nothing', async () => {
  const { say, reply, shown } = setup();
  await say('Can everyone hear me?');
  await reply(0, 'SKIP');
  assert.deepEqual(shown, []);
});

test('a question shows its answer', async () => {
  const { say, reply, shown, asks } = setup();
  await say('Why SQLite?');
  await reply(0, 'Q: Why SQLite?\n- one user');
  assert.equal(asks[0].utterance, 'Why SQLite?');
  assert.deepEqual(shown, [['question', 1, 'Why SQLite?'], ['text', 1, '- one user'], ['done', 1]]);
});

test('speech that resumes after a short pause becomes one question', async () => {
  const { say, reply, shown, asks, wait } = setup();
  await say('Why did you pick');
  wait(1500);
  await say('SQLite over Postgres?');
  assert.equal(asks[0].signal.aborted, true);
  assert.equal(asks[1].utterance, 'Why did you pick SQLite over Postgres?');
  await reply(1, 'Q: Why SQLite?\n- one user');
  assert.deepEqual(shown.map((event) => event[0]), ['question', 'text', 'done']);
});

test('the unfinished half is not repeated as earlier conversation', async () => {
  const { say, asks, wait } = setup();
  await say('Why did you pick');
  wait(500);
  await say('SQLite?');
  assert.equal(asks[1].context, '');
});

test('speech after a long pause is separate and leaves the first request running', async () => {
  const { say, reply, shown, asks, wait } = setup();
  await say('Why SQLite?');
  wait(2500);
  await say('Sorry, my dog.');
  assert.equal(asks[0].signal.aborted, false);
  assert.equal(asks[1].utterance, 'Sorry, my dog.');
  await reply(1, 'SKIP');
  await reply(0, 'Q: Why SQLite?\n- one user');
  assert.deepEqual(shown[0], ['question', 1, 'Why SQLite?']);
});

test('a newer question replaces one still being answered', async () => {
  const { say, reply, shown, asks, wait } = setup();
  await say('Why SQLite?');
  wait(5000);
  await say('How do you test it?');
  await reply(1, 'Q: How is it tested?\n- node:test');
  assert.equal(asks[0].signal.aborted, true);
  assert.deepEqual(shown.map((event) => event[1]), [2, 2, 2]);
});

test('a late answer to an older question never replaces a newer one', async () => {
  const { say, shown, asks, wait } = setup();
  await say('Why SQLite?');
  wait(5000);
  await say('How do you test it?');
  // Both arrive in the same moment, the newer one first.
  asks[1].deltas.push('Q: How is it tested?\n- node:test');
  asks[0].deltas.push('Q: Why SQLite?\n- late');
  asks[1].wake();
  asks[0].wake();
  for (let i = 0; i < 5; i++) await settle();
  const last = shown.filter((event) => event[0] === 'question').at(-1);
  assert.deepEqual(last, ['question', 2, 'How is it tested?']);
  const afterNewest = shown.slice(shown.indexOf(last));
  assert.ok(afterNewest.every((event) => event[1] === 2));
});

test('earlier conversation covers only the last minute', async () => {
  const { say, asks, wait } = setup();
  await say('Very old remark.');
  wait(61_000);
  await say('We use Postgres.');
  wait(10_000);
  await say('Why not you?');
  assert.equal(asks[2].context, 'We use Postgres.');
});

test('forcing uses the latest speech, including words not finished yet', async () => {
  const { say, reply, engine, asks, wait } = setup();
  await say('I wonder about SQLite.');
  await reply(0, 'SKIP');
  wait(3000);
  engine.speechStart();
  engine.force('and whether it');
  await settle();
  assert.equal(asks[1].force, true);
  assert.equal(asks[1].utterance, 'I wonder about SQLite. and whether it');
});

test('forcing during a pause answers the last thing said', async () => {
  const { say, reply, engine, asks } = setup();
  await say('Tell us about the queue.');
  await reply(0, 'SKIP');
  engine.force('');
  await settle();
  assert.equal(asks[1].utterance, 'Tell us about the queue.');
});

test('forcing before anyone spoke explains why nothing happens', async () => {
  const { engine, asks, shown } = setup();
  engine.force('');
  await settle();
  assert.equal(asks.length, 0);
  assert.deepEqual(shown, [['error', 'Nothing has been said yet']]);
});

test('a forced request the AI still skips says so', async () => {
  const { say, reply, engine, shown } = setup();
  await say('We had a long week.');
  await reply(0, 'SKIP');
  engine.force('');
  await settle();
  await reply(1, 'SKIP');
  assert.deepEqual(shown, [['error', 'No answer found for that']]);
});

test('a failed request is reported, a cancelled one is not', async () => {
  const { say, fail, shown, wait } = setup();
  await say('Why did you');
  wait(500);
  await say('pick SQLite?');
  for (let i = 0; i < 5; i++) await settle();
  assert.deepEqual(shown, []);
  await fail(1, 'Rate limited');
  assert.deepEqual(shown, [['error', 'Rate limited']]);
});

test('empty transcripts are ignored', async () => {
  const { say, asks } = setup();
  await say('  ');
  assert.equal(asks.length, 0);
});

test('timings are reported without any words that were said', async () => {
  const timings = [];
  let time = 0;
  const engine = createEngine({
    answerer: { async* ask() { time += 300; yield 'Q: Why?\n'; time += 50; yield '- one user\n- more'; } },
    now: () => time,
    onQuestion() {}, onText() {}, onDone() {}, onError() {},
    onTiming: (timing) => timings.push(timing),
  });
  engine.speechStart();
  const segment = engine.pause(500);
  time += 200;
  engine.final('Why SQLite?', segment);
  for (let i = 0; i < 5; i++) await settle();
  assert.deepEqual(timings, [{ silence: 500, pauseToFinal: 200, finalToFirstToken: 300, finalToFirstBullet: 350 }]);
});

test('a long chat with short gaps does not grow into one endless question', async () => {
  const { say, asks, wait } = setup();
  for (let i = 0; i < 40; i++) {
    await say(`remark${i}`);
    wait(1000);
  }
  const longest = Math.max(...asks.map((ask) => ask.utterance.split(' ').length));
  assert.ok(longest <= 16, `one question held ${longest} remarks`);
});

test('an answer already on screen keeps going if the added words turn out to be nothing', async () => {
  const { say, reply, stream, shown, asks, wait } = setup();
  await say('Why SQLite?');
  await stream(0, 'Q: Why SQLite?\n- one');
  wait(1000);
  await say('Right, got that one.');
  assert.equal(asks[0].signal.aborted, false);
  await reply(1, 'SKIP');
  await reply(0, ' user');
  assert.deepEqual(shown.map((event) => event[2]).filter(Boolean), ['Why SQLite?', '- one', ' user']);
});

test('stopping cancels everything still running', async () => {
  const { engine, say, asks, wait } = setup();
  await say('Why SQLite?');
  wait(5000);
  await say('How do you test it?');
  engine.stop();
  assert.deepEqual(asks.map((ask) => ask.signal.aborted), [true, true]);
});

test('tiny remarks are not worth a request, unless they are questions or build up to one', async () => {
  const { say, asks, wait, engine } = setup();
  await say('Okay, cool.');
  wait(5000);
  await say('Yeah.');
  assert.equal(asks.length, 0);
  wait(5000);
  await say('Why?');
  assert.equal(asks.length, 1);
  assert.equal(asks[0].context, 'Okay, cool.\nYeah.');
  wait(5000);
  await say('So why');
  await say('did you pick it');
  assert.equal(asks.length, 2);
  assert.equal(asks[1].utterance, 'So why did you pick it');
  wait(5000);
  await say('Go on.');
  engine.force('');
  assert.equal(asks.length, 3, 'asking on purpose always works');
});

test('answer now survives someone who keeps talking', async () => {
  const { say, reply, engine, asks, shown, wait } = setup();
  await say('So tell us about the queue.');
  await reply(0, 'SKIP');
  engine.force('');
  wait(500);
  await say('Yeah, um.');
  assert.equal(asks[1].signal.aborted, true);
  assert.equal(asks[2].force, true);
  await reply(2, 'SKIP');
  assert.deepEqual(shown, [['error', 'No answer found for that']]);
});

test('pressing answer now again while it is working asks only once', async () => {
  const { say, engine, asks } = setup();
  await say('So tell us about the queue.');
  engine.force('');
  engine.force('');
  assert.equal(asks.length, 2);
  engine.force('and the retries');
  assert.equal(asks.length, 3, 'new words are a new request');
});

test('a filler word after a question neither delays nor repeats the answer', async () => {
  const { say, reply, asks, shown, wait } = setup();
  await say('Why did you pick SQLite?');
  wait(500);
  await say('Right.');
  assert.equal(asks.length, 1);
  assert.equal(asks[0].signal.aborted, false);
  await reply(0, 'Q: SQLite\n- one user');
  assert.equal(shown[0][0], 'question');
});

test('noises without words do not tie two separate remarks together', async () => {
  const { say, asks, wait } = setup();
  await say('Why did you pick SQLite?');
  for (let i = 0; i < 5; i++) {
    wait(1000);
    await say('');
  }
  wait(1000);
  await say('Okay that sounds good to me.');
  assert.equal(asks[1].utterance, 'Okay that sounds good to me.');
});

test('slow recognition does not mix up which words belong together', async () => {
  const { engine, asks, wait } = setup();
  const speak = () => {
    engine.speechStart();
    wait(1000);
    return engine.pause();
  };
  const first = speak();
  wait(5000);
  const second = speak();
  engine.final('Why did you pick SQLite?', first);
  engine.final('How do you test all of it', second);
  await settle();
  assert.equal(asks[1].utterance, 'How do you test all of it');
});
