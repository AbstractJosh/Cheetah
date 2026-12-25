const test = require('node:test');
const assert = require('node:assert/strict');
const { readAnswer } = require('../ui/bullets');

test('bullets are split, and a closing line of file references is set apart', () => {
  assert.deepEqual(readAnswer('- Encrypted on this PC.\n- Uses `safeStorage`.\n- `src/config.js:32-51`, `src/account.js:9`\n'), {
    bullets: ['Encrypted on this PC.', 'Uses `safeStorage`.'], references: ['src/config.js:32-51', 'src/account.js:9'],
  });
});

test('the ways the AI really writes references are understood', () => {
  for (const [line, references] of [
    ['`pause.js:19-20,48-55`; `session.js:12-28`', ['pause.js:19-20,48-55', 'session.js:12-28']],
    ['Relevant references: `main.js:18-30`, `main.js:37-39`', ['main.js:18-30', 'main.js:37-39']],
    ['2026-12-25-cheetah-design.md:51-65; main.js:41-48', ['2026-12-25-cheetah-design.md:51-65', 'main.js:41-48']],
    ['`docs/report.pdf p. 4`, `slides.pptx slide 12`, `docs/flow.png`', ['docs/report.pdf p. 4', 'slides.pptx slide 12', 'docs/flow.png']],
    ['data/gauges.csv, lines 1–4947; docs/report.pdf p. 2', ['data/gauges.csv, lines 1–4947', 'docs/report.pdf p. 2']],
    ['`chatgpt.js:71-76, 136-140, 164-181`', ['chatgpt.js:71-76, 136-140, 164-181']],
  ]) assert.deepEqual(readAnswer(`- Yes.\n- ${line}`), { bullets: ['Yes.'], references }, line);
});

test('a sentence that mentions a file stays a bullet', () => {
  assert.deepEqual(readAnswer('- Refreshes tokens; `chatgpt.js:71-95`').bullets, ['Refreshes tokens; `chatgpt.js:71-95`']);
});

test('half-written answers read sensibly while they arrive', () => {
  assert.deepEqual(readAnswer(''), { bullets: [], references: [] });
  assert.deepEqual(readAnswer('-').bullets, []);
  assert.deepEqual(readAnswer('- Encry').bullets, ['Encry']);
  assert.deepEqual(readAnswer('- One\n  continued\n- Two').bullets, ['One continued', 'Two']);
});

test('references on a line of their own are set apart even without a dash', () => {
  assert.deepEqual(readAnswer('- Mean error is 0.14 m.\n\ndocs/report.pdf p. 2; docs/report.pdf p. 1\n'), {
    bullets: ['Mean error is 0.14 m.'], references: ['docs/report.pdf p. 2', 'docs/report.pdf p. 1'],
  });
});

test('an answer in the user\'s own format keeps its lines as written', () => {
  const script = 'So, we picked SQLite.\n\nIt needs no server.\n  - not even locally\n`src/db.js:4-9`';
  assert.deepEqual(readAnswer(script, true), {
    bullets: ['So, we picked SQLite.', 'It needs no server.', '  - not even locally'], references: ['src/db.js:4-9'],
  });
  assert.deepEqual(readAnswer('1. One\n2. Two', true), { bullets: ['1. One', '2. Two'], references: [] });
  assert.deepEqual(readAnswer('', true), { bullets: [], references: [] });
});
