const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadProject } = require('../src/project');

function folder(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cheetah-project-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), content);
  }
  return root;
}

test('files are headed by their path and numbered by line', async (t) => {
  const root = folder(t, { 'src/app/main.js': 'const a = 1;\r\nrun(a);\r\n' });
  const project = await loadProject(root);
  assert.equal(project.text, '=== src/app/main.js ===\n1|const a = 1;\n2|run(a);\n');
  assert.deepEqual(project.included, ['src/app/main.js']);
  assert.deepEqual(project.omitted, []);
});

test('secrets, dependencies and build output are never read', async (t) => {
  const secret = 'TOP-SECRET-VALUE';
  const hidden = [
    '.env', '.env.local', 'server/.env.production', '.npmrc', 'cert.pem', 'cert.PEM', 'private.key', 'id_rsa', 'id_ed25519', 'credentials.json',
    'config/credentials', 'google-credentials.json', 'client_secret_123.json', 'secrets.yml', 'store.pfx', 'prod.tfvars',
    'prod.env', 'docker/app.env', 'app.env.production', 'env.local', 'secret.json', 'secrets/db.yaml', 'passwords.txt', 'local.settings.json',
    'appsettings.json', 'appsettings.Production.json', 'terraform.tfstate.backup', 'prod.tfvars.json', 'service_account.json',
    'serviceAccountKey.json', 'my-firebase-adminsdk-1.json', 'token.json', 'cert.p8', 'kubeconfig', 'wp-config.php', '.git/config', '.aws/config',
    'node_modules/a/index.js', 'web/node_modules/b/index.js', 'dist/app.js', 'build/app.js', '__pycache__/x.py', 'package-lock.json', 'yarn.lock',
    'lib/jquery.min.js', 'site.min.css', 'app.js.map',
  ];
  const root = folder(t, { 'index.js': 'ok', ...Object.fromEntries(hidden.map((name) => [name, secret])) });
  const project = await loadProject(root);
  assert.deepEqual(project.included, ['index.js']);
  assert.ok(!project.text.includes(secret));
});

test('a private key inside an ordinary file keeps that file out', async (t) => {
  const root = folder(t, { 'check.js': 'text.includes("PRIVATE KEY-----")', 'notes.txt': 'x\n-----BEGIN RSA PRIVATE KEY-----\nabc' });
  const project = await loadProject(root);
  assert.deepEqual(project.included, ['check.js'], 'only mentioning keys is fine');
  assert.deepEqual(project.omitted, [{ path: 'notes.txt', reason: 'contains a private key' }]);
});

test('access keys written into code are blanked out', async (t) => {
  const keys = [`sk-proj-${'a1'.repeat(20)}`, `ghp_${'b2'.repeat(18)}`, 'AKIAABCDEFGHIJKLMNOP', `AIza${'c'.repeat(35)}`, 'xoxb-1234567890-abcdef', `sk_live_${'d4'.repeat(12)}`];
  const root = folder(t, { 'config.js': keys.map((key) => `use("${key}")`).join('\n') });
  const { text } = await loadProject(root);
  for (const key of keys) assert.ok(!text.includes(key), key);
  assert.equal(text.match(/use\("\[secret removed\]"\)/g).length, keys.length);
});

test('.gitignore files are respected, including nested ones and exceptions', async (t) => {
  const root = folder(t, {
    '.gitignore': '*.log\n/private/\ngenerated.*\n!node_modules\n',
    'a.log': 'x', 'private/a.js': 'x', 'sub/private/kept.js': 'x', 'generated.js': 'x',
    'node_modules/m.js': 'x',
    'sub/.gitignore': 'local.js\n!keep.log\n',
    'sub/local.js': 'x', 'sub/keep.log': 'x', 'sub/deep/local.js': 'x', 'local.js': 'x',
  });
  const { included } = await loadProject(root);
  assert.deepEqual([...included].sort(), ['local.js', 'sub/keep.log', 'sub/private/kept.js']);
});

test('files that are not text or are too large are left out and listed', async (t) => {
  const root = folder(t, { 'a.js': 'ok', 'logo.png': Buffer.from([1, 0, 2]), 'data.csv': 'x'.repeat(200 * 1024 + 1) });
  const { included, omitted } = await loadProject(root);
  assert.deepEqual(included, ['a.js']);
  assert.deepEqual(omitted, [{ path: 'data.csv', reason: 'too large' }, { path: 'logo.png', reason: 'not text' }]);
});

test('links leading out of the folder are not followed', async (t) => {
  const outside = folder(t, { 'outside.js': 'x' });
  const root = folder(t, { 'a.js': 'ok' });
  fs.symlinkSync(outside, path.join(root, 'link'), 'junction');
  assert.deepEqual((await loadProject(root)).included, ['a.js']);
});

test('when space runs out, the README and docs come before source, in whole files', async (t) => {
  const root = folder(t, {
    'a.js': 'a'.repeat(300), 'b.js': 'b'.repeat(20), 'docs/guide.html': 'g'.repeat(20), 'NOTES.md': 'n'.repeat(20), 'readme.md': 'r'.repeat(20),
  });
  const { text, included, omitted } = await loadProject(root, { maxChars: 260 });
  assert.deepEqual(included, ['readme.md', 'NOTES.md', 'docs/guide.html', 'b.js']);
  assert.deepEqual(omitted, [{ path: 'a.js', reason: 'no space left' }]);
  assert.ok(text.length <= 260);
});

test('loading twice gives exactly the same text', async (t) => {
  const root = folder(t, { 'b.js': '1', 'a/c.js': '2', 'a.js': '3', 'B/d.md': '4', 'README.md': '5' });
  assert.equal((await loadProject(root)).text, (await loadProject(root)).text);
});

test('an empty, missing or enormous folder is refused in plain words', async (t) => {
  await assert.rejects(loadProject(folder(t, { '.env': 'x' })), { message: 'No readable project files found' });
  await assert.rejects(loadProject(path.join(os.tmpdir(), 'cheetah-does-not-exist')), { message: 'That folder could not be opened' });
  const root = folder(t, { 'a.js': 'x', 'b.js': 'x', 'c.js': 'x' });
  await assert.rejects(loadProject(root, { maxFiles: 2 }), { message: 'That folder has too many files. Choose the project folder itself' });
});

test('source files that merely handle secrets are still read', async (t) => {
  const names = ['credentials.js', 'secrets.py', 'secret.ts', 'passwords.go', 'environment.js'];
  const root = folder(t, Object.fromEntries(names.map((name) => [name, 'ok'])));
  assert.deepEqual([...(await loadProject(root)).included].sort(), [...names].sort());
});
