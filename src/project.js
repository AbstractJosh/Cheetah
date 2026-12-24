// Turns a project folder into the text the AI answers from. Never writes to the folder.
const fs = require('node:fs/promises');
const path = require('node:path');
const ignore = require('ignore');

const MAX_FILE_BYTES = 200 * 1024;

const CODE = ['js', 'cjs', 'mjs', 'jsx', 'ts', 'tsx', 'py', 'go', 'rs', 'java', 'kt', 'cs', 'rb', 'php', 'swift', 'c', 'cpp', 'h'];
const SECRET_NAMES = ['credential', 'credentials', 'secret', 'secrets', 'password', 'passwords'];

// Anything starting with a dot is skipped as well: .env, .npmrc, .git, .aws and so on.
const NEVER = ignore().add([
  // credentials.json, secrets.yml, passwords.txt and so on, but not the source code that handles them
  ...SECRET_NAMES.flatMap((name) => [name, `${name}.*`, ...CODE.map((extension) => `!${name}.${extension}`)]),
  'node_modules/', 'bower_components/', 'secrets/', 'dist/', 'build/', 'target/', 'coverage/', 'venv/', '__pycache__/',
  '*.env', '*.env.*', 'env.local', '*.pem', '*.key', '*.p8', '*.pfx', '*.p12', '*.jks', '*.keystore', '*.kdbx', '*.ppk', 'id_rsa*', 'id_dsa*', 'id_ecdsa*', 'id_ed25519*',
  '*credentials*.json', 'client_secret*.json', '*service*account*.json', '*firebase-adminsdk*.json', 'token.json', 'kubeconfig*',
  'local.settings.json', 'appsettings*.json', 'wp-config.php', '*.tfvars', '*.tfvars.json', '*.tfstate', '*.tfstate.*',
  'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'poetry.lock', 'uv.lock', 'Pipfile.lock',
  '*.min.js', '*.min.css', '*.js.map', '*.css.map', 'Cargo.lock', 'composer.lock', 'Gemfile.lock', 'packages.lock.json',
]);
const ACCESS_KEY = /\b(?:sk-[\w-]{20,}|[rs]k_live_\w{16,}|sk_test_\w{16,}|gh[pousr]_\w{30,}|github_pat_\w{30,}|AKIA[0-9A-Z]{16}|AIza[\w-]{35}|xox[abprs]-[\w-]{10,})/g;

function rank(file) {
  if (/^readme(\.\w+)?$/i.test(file)) return 0;
  if (/(^|\/)docs?\//i.test(file) || /\.(md|mdx|txt|rst|adoc)$/i.test(file)) return 1;
  return 2;
}

// ponytail: .gitignore files above the chosen folder are not read; walk up to the repo root if people pick subfolders
function isIgnored(rules, file) {
  let ignored = false;
  for (const { base, matcher } of rules) {
    const result = matcher.test(file.slice(base.length));
    if (result.ignored) ignored = true;
    else if (result.unignored) ignored = false;
  }
  return ignored;
}

async function listFiles(root, maxFiles) {
  const files = [];
  async function walk(dir, parentRules) {
    const entries = await fs.readdir(path.join(root, dir), { withFileTypes: true }).catch((error) => {
      if (dir === '') throw error;
      return []; // a subfolder this account may not open
    });
    const rules = [...parentRules];
    if (entries.some((entry) => entry.name === '.gitignore' && entry.isFile())) {
      const text = await fs.readFile(path.join(root, dir, '.gitignore'), 'utf8').catch(() => '');
      rules.push({ base: dir, matcher: ignore().add(text) });
    }
    for (const found of entries) {
      if (found.name.startsWith('.')) continue;
      const file = dir + found.name;
      // Node can list OneDrive files as links. lstat tells them from real links, which are neither files nor
      // directories here, so nothing outside the folder is ever reached.
      const entry = found.isSymbolicLink() ? await fs.lstat(path.join(root, file)).catch(() => found) : found;
      if (entry.isDirectory()) {
        if (!NEVER.ignores(`${file}/`) && !isIgnored(rules, `${file}/`)) await walk(`${file}/`, rules);
      } else if (entry.isFile() && !NEVER.ignores(file) && !isIgnored(rules, file)) {
        if (files.push(file) > maxFiles) throw new Error('That folder has too many files. Choose the project folder itself');
      }
    }
  }
  await walk('', []);
  return files.sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1));
}

const blankKeys = (text) => text.replace(ACCESS_KEY, '[secret removed]');

// The text that may be sent, or the reason why none of it may.
function cleanText(data) {
  if (data.includes(0)) return { reason: 'not text' };
  const text = data.toString('utf8').replace(/^\uFEFF/, '');
  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text)) return { reason: 'contains a private key' };
  return { text: blankKeys(text) };
}

async function readText(file) {
  if ((await fs.stat(file)).size > MAX_FILE_BYTES) return { reason: 'too large' };
  return cleanText(await fs.readFile(file));
}

async function loadProject(root, { maxChars = 250_000, maxFiles = 20_000 } = {}) {
  let files;
  try {
    files = await listFiles(root, maxFiles);
  } catch (error) {
    throw error.code ? new Error('That folder could not be opened') : error;
  }

  const included = [];
  const omitted = [];
  let text = '';
  for (const file of files) {
    const result = await readText(path.join(root, file)).catch(() => ({ reason: 'could not be read' }));
    if (result.reason) {
      omitted.push({ path: file, reason: result.reason });
      continue;
    }
    const lines = result.text.replace(/\r?\n$/, '').split(/\r?\n/);
    const block = `=== ${file} ===\n${lines.map((line, i) => `${i + 1}|${line}`).join('\n')}\n`;
    if (text.length + block.length > maxChars) {
      omitted.push({ path: file, reason: 'no space left' });
    } else {
      text += block;
      included.push(file);
    }
  }
  if (!included.length) throw new Error('No readable project files found');
  return { text, included, omitted };
}

module.exports = { blankKeys, cleanText, loadProject };
