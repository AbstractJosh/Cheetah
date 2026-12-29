const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openNotes, studyFiles } = require('../src/study');

const textOf = (parts) => parts.filter((part) => part.type === 'text').map((part) => part.text).join('\n');

// Runs a study with a stand-in AI that answers "notes N" and remembers what it was sent.
function setup(t, files, { answer = (n) => `notes ${n}`, reason = 'too large' } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cheetah-study-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), content);
  }
  const sent = [];
  const cacheFile = path.join(root, '.notes.json');
  const run = (options = {}) => studyFiles({
    root,
    omitted: Object.keys(files).map((name) => ({ path: name, reason })),
    read: async (parts) => { sent.push(parts); return answer(sent.length, parts); },
    cache: openNotes(cacheFile),
    ...options,
  });
  return { root, run, sent };
}
const PICTURE = Buffer.alloc(12 * 1024, 7);

test('documents, pictures and big text files each get notes, and the rest is listed', async (t) => {
  const { run, sent } = setup(t, {
    'report.pdf': Buffer.from('%PDF'), 'plan.docx': Buffer.from('PK'), 'flow.PNG': PICTURE, 'big.csv': 'a,b\n1,2\n', 'demo.mp4': Buffer.from([0, 1]),
  }, { answer: (n, parts) => `about ${parts[0].text.split('File: ')[1].trim()}` });
  const { notes, noted, omitted, problem } = await run();
  assert.equal(problem, null);
  assert.deepEqual(noted, ['report.pdf', 'plan.docx', 'flow.PNG', 'big.csv']);
  assert.deepEqual(omitted, [{ path: 'demo.mp4', reason: 'too large' }]);
  assert.match(notes, /=== notes on report\.pdf ===\nabout report\.pdf\n/);
  assert.match(notes, /=== files not read ===\ndemo\.mp4\n/);

  const about = (name) => sent.find((parts) => parts[0].text.endsWith(`File: ${name}\n`));
  const file = (name) => about(name)[1];
  assert.deepEqual(file('report.pdf'), { type: 'document', name: 'report.pdf', mime: 'application/pdf', data: Buffer.from('%PDF').toString('base64') });
  assert.equal(file('plan.docx').mime, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  assert.deepEqual([file('flow.PNG').type, file('flow.PNG').mime], ['image', 'image/png']);
  assert.match(textOf(about('big.csv')), /1\|a,b\n2\|1,2/);
});

test('a long text file is read in parts that cover every line once', async (t) => {
  const lines = Array.from({ length: 9000 }, (_, i) => `row ${i + 1} ${'x'.repeat(40)}`);
  const { run, sent } = setup(t, { 'log.txt': lines.join('\n') });
  const { notes, noted } = await run();
  assert.deepEqual(noted, ['log.txt']);
  assert.ok(sent.length >= 2);
  const seen = sent.flatMap((parts) => [...textOf(parts).matchAll(/^(\d+)\|row (\d+) /gm)].map(([, number, row]) => [Number(number), Number(row)]));
  assert.deepEqual(seen, lines.map((_, i) => [i + 1, i + 1]));
  assert.match(notes, /=== notes on log\.txt, lines 1-\d+ ===/);
});

test('later parts are told the first line, which often names the columns', async (t) => {
  const { run, sent } = setup(t, { 'data.csv': `time,level_m\n${'2026-01-01,1.25\n'.repeat(20_000)}` });
  await run();
  assert.ok(sent.length >= 2);
  assert.ok(!sent[0][0].text.includes('time,level_m'));
  for (const [intro] of sent.slice(1)) assert.match(intro.text, /The file starts with this line: time,level_m\n$/);
  assert.match(sent[0][0].text, /File: data\.csv, lines 1-\d+\n$/, 'the label must not run into the first line number');
});

test('a file without line breaks is still split into parts', async (t) => {
  const { run, sent } = setup(t, { 'data.json': 'z'.repeat(450_000) });
  await run();
  assert.ok(sent.length >= 3);
  assert.equal(sent.map((parts) => parts[1].text).join('').match(/z{100,}/g).join('').length, 450_000);
});

test('an enormous file is sampled in four places, and the notes say so', async (t) => {
  const line = `${'y'.repeat(99)}\n`;
  const { run, sent } = setup(t, { 'huge.log': `FIRST\n${line.repeat(60_000)}LAST\n` });
  const { notes } = await run();
  assert.equal(sent.length, 4);
  assert.match(textOf(sent[0]), /FIRST/);
  assert.match(textOf(sent[3]), /LAST/);
  assert.ok(sent.every((parts) => !/^\d+\|/m.test(textOf(parts))), 'no line numbers, because they are not known');
  assert.match(notes, /=== notes on huge\.log, sample 4 of 4 ===/);
});

test('unchanged files are not read again, changed ones are', async (t) => {
  const { root, run, sent } = setup(t, { 'a.pdf': 'one', 'b.pdf': 'two' });
  const first = await run();
  const again = await run();
  assert.equal(sent.length, 2);
  assert.equal(again.notes, first.notes);
  fs.writeFileSync(path.join(root, 'b.pdf'), 'three');
  assert.match((await run()).notes, /=== notes on b\.pdf ===\nnotes 3/);
  assert.equal(sent.length, 3);
});

function notesFile(t, content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cheetah-notes-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'notes.json');
  if (content) fs.writeFileSync(file, JSON.stringify(content));
  return file;
}

test('all saved notes can be deleted at once', (t) => {
  const file = notesFile(t);
  const notes = openNotes(file);
  notes.clear(); // nothing there yet
  notes.set('a', 'about a', { project: 'C:/shop', path: 'a.pdf' });
  notes.clear();
  assert.deepEqual(notes.files(), []);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), []);
  assert.equal(openNotes(file).get('a'), undefined);
});

test('the size of the notes is what they take up on this PC', (t) => {
  const file = notesFile(t);
  const notes = openNotes(file);
  assert.equal(notes.size(), 0);
  notes.set('a', 'x'.repeat(5000), { project: 'C:/shop', path: 'a.pdf' });
  assert.equal(notes.size(), fs.statSync(file).size);
  notes.clear();
  assert.equal(notes.size(), 0);
});

test('the notes on one file can be deleted, all parts of it, and the others stay', (t) => {
  const file = notesFile(t);
  const notes = openNotes(file);
  const big = { project: 'C:/shop', path: 'big.csv' };
  notes.set('1', 'lines 1-10', big);
  notes.set('2', 'lines 11-20', big);
  notes.set('3', 'a plan', { project: 'C:/shop', path: 'a.pdf' });
  notes.set('4', 'another plan', { project: 'C:/blog', path: 'big.csv' });
  assert.deepEqual(notes.files(), [{ project: 'C:/blog', path: 'big.csv' }, { project: 'C:/shop', path: 'a.pdf' }, big]);
  notes.remove(big);
  const reopened = openNotes(file);
  assert.deepEqual(reopened.files(), [{ project: 'C:/blog', path: 'big.csv' }, { project: 'C:/shop', path: 'a.pdf' }]);
  assert.equal(reopened.get('1'), undefined);
  assert.equal(reopened.get('4'), 'another plan');
});

test('notes from older versions still count, and learn their file when it is opened again', (t) => {
  const file = notesFile(t, { a: 'about a', b: 'about b', broken: 7 });
  const notes = openNotes(file);
  const unknown = { project: null, path: null };
  assert.deepEqual(notes.files(), [unknown]);
  assert.equal(notes.get('a', { project: 'C:/shop', path: 'a.pdf' }), 'about a');
  assert.deepEqual(openNotes(file).files(), [unknown, { project: 'C:/shop', path: 'a.pdf' }]);
  notes.remove(unknown);
  assert.equal(notes.get('b'), undefined);
  assert.equal(notes.get('a'), 'about a');
});

test('reading a folder saves which file each note is on', async (t) => {
  const { root, run } = setup(t, { 'docs/report.pdf': Buffer.from('%PDF') });
  await run();
  assert.deepEqual(openNotes(path.join(root, '.notes.json')).files(), [{ project: root, path: 'docs/report.pdf' }]);
});

test('a damaged notes file is ignored', async (t) => {
  const { root, run, sent } = setup(t, { 'a.pdf': 'one' });
  fs.writeFileSync(path.join(root, '.notes.json'), '{"half');
  assert.deepEqual((await run()).noted, ['a.pdf']);
  assert.equal(sent.length, 1);
});

test('one file the AI cannot read does not stop the others', async (t) => {
  const { run } = setup(t, { 'a.pdf': 'one', 'b.pdf': 'two' }, {
    answer: (n, parts) => { if (parts[0].text.endsWith('a.pdf\n')) throw Object.assign(new Error('ChatGPT could not answer (bad_file)'), { onlyThis: true }); return 'fine'; },
  });
  const { noted, omitted, problem, unfinished } = await run();
  assert.deepEqual(noted, ['b.pdf']);
  assert.deepEqual(omitted, [{ path: 'a.pdf', reason: 'ChatGPT could not answer (bad_file)' }]);
  assert.equal(problem, null);
  assert.equal(unfinished, false);
});

test('a used-up plan stops the reading, keeps what is done and can go on later', async (t) => {
  let limited = true;
  const files = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`${i}.pdf`, `${i}`]));
  const { run, sent } = setup(t, files, { answer: (n) => { if (limited && n > 2) throw new Error('Your ChatGPT plan limit is used up for now'); return `ok ${n}`; } });
  const first = await run();
  assert.equal(first.problem, 'Your ChatGPT plan limit is used up for now');
  assert.equal(first.unfinished, true);
  assert.equal(first.noted.length, 2);
  assert.ok(first.omitted.every((file) => file.reason === 'not read yet'));
  assert.ok(sent.length <= 5, 'nothing new is started after the problem');
  limited = false;
  const before = sent.length;
  const second = await run();
  assert.equal(second.noted.length, 8);
  assert.equal(sent.length - before, 6);
});

test('skipping keeps the finished notes and is not a problem', async (t) => {
  const skip = new AbortController();
  const files = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`${i}.pdf`, `${i}`]));
  const { run } = setup(t, files, { answer: (n) => { if (n > 3) throw new Error('aborted'); if (n === 3) skip.abort(); return 'ok'; } });
  const { noted, problem, unfinished } = await run({ signal: skip.signal });
  assert.equal(problem, null);
  assert.equal(unfinished, true);
  assert.ok(noted.length >= 1 && noted.length < 8);
});

test('keys never leave in text, and never end up in the notes', async (t) => {
  const key = `ghp_${'b2'.repeat(18)}`;
  const { run, sent } = setup(t, { 'big.txt': `token ${key}`, 'secret.txt': '-----BEGIN PRIVATE KEY-----\nabc', 'shot.png': PICTURE }, { answer: () => `It shows ${key}` });
  const { notes, omitted } = await run();
  assert.ok(!JSON.stringify(sent).includes(key));
  assert.ok(!notes.includes(key));
  assert.match(notes, /It shows \[secret removed\]/);
  assert.deepEqual(omitted, [{ path: 'secret.txt', reason: 'contains a private key' }]);
});

test('requests, their number at once, and the length of the notes are limited', async (t) => {
  let now = 0;
  let most = 0;
  const files = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`${String(i).padStart(2, '0')}.pdf`, `${i}`]));
  const progress = [];
  const { run, sent } = setup(t, files, {
    answer: async () => { most = Math.max(most, ++now); await new Promise((resolve) => setTimeout(resolve, 5)); now--; return 'long line\n'.repeat(400); },
  });
  const { notes, noted, omitted } = await run({ onProgress: (done, total) => progress.push([done, total]) });
  assert.equal(sent.length, 40);
  assert.equal(most, 3);
  assert.equal(noted.length, 40);
  assert.deepEqual(omitted[0], { path: '40.pdf', reason: 'over the reading limit' });
  assert.ok(notes.length <= 65_000, `${notes.length}`);
  assert.match(notes, /notes on 39\.pdf ===\nlong line/, 'every file keeps a share');
  assert.deepEqual(progress[0], [0, 40]);
  assert.deepEqual(progress.at(-1), [40, 40]);
});

test('icons, oversized documents and vanished files are left out', async (t) => {
  const { root, run, sent } = setup(t, { 'icon.png': Buffer.alloc(900), 'photo.jpg': Buffer.alloc(6 * 1024 * 1024), 'book.pdf': Buffer.alloc(21 * 1024 * 1024), 'gone.pdf': 'x' });
  fs.rmSync(path.join(root, 'gone.pdf'));
  const { omitted } = await run();
  assert.equal(sent.length, 0);
  assert.deepEqual(omitted.map((file) => file.reason), ['small picture', 'too large', 'too large', 'could not be read']);
});
