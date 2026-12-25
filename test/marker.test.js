const test = require('node:test');
const assert = require('node:assert/strict');
const { createMarkerParser } = require('../src/marker');

function run(chunks) {
  const result = { skipped: false, q: null, text: '' };
  const parser = createMarkerParser({
    onSkip: () => { result.skipped = true; },
    onQuestion: (q) => { result.q = q; },
    onText: (delta) => { result.text += delta; },
  });
  for (const chunk of chunks) parser.push(chunk);
  parser.end();
  return result;
}

test('SKIP split across chunks shows nothing', () => {
  assert.deepEqual(run(['SK', 'IP']), { skipped: true, q: null, text: '' });
});

test('text after SKIP is dropped', () => {
  assert.deepEqual(run(['SKIP\n', 'They are chatting.']), { skipped: true, q: null, text: '' });
});

test('question line is separated from streamed answer text', () => {
  assert.deepEqual(run(['Q: Why SQ', 'Lite?\n- sim', 'ple']),
    { skipped: false, q: 'Why SQLite?', text: '- simple' });
});

test('a space before the colon still counts, as French writes it', () => {
  assert.deepEqual(run(['Q ', ': la connexion\n- texte']), { skipped: false, q: 'la connexion', text: '- texte' });
});

test('leading blank lines before the marker are ignored', () => {
  assert.deepEqual(run(['\n', '\nQ: Why?\n- a']), { skipped: false, q: 'Why?', text: '- a' });
});

test('output without a marker stays quiet', () => {
  assert.deepEqual(run(['Sure! Here is\n- a']), { skipped: true, q: null, text: '' });
});

test('empty output stays quiet', () => {
  assert.equal(run([]).skipped, true);
});

test('a question with no answer text is still reported', () => {
  assert.deepEqual(run(['Q: Why SQLite?']), { skipped: false, q: 'Why SQLite?', text: '' });
});
