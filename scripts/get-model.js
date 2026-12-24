// Downloads the speech model (103 MB) into models/ and checks it is exactly the file we tested.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { MODEL_DIR, MODEL_NAME } = require('../src/transcriber');

const URL = `https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/${MODEL_NAME}.tar.bz2`;
const SHA256 = 'f628312e9fdf8686374cb01a69425c41732529d540860311f16f37cbc32cfe9b';

async function main() {
  if (fs.existsSync(MODEL_DIR)) return console.log('The speech model is already here.');
  console.log('Downloading the speech model (103 MB)...');
  const response = await fetch(URL);
  if (!response.ok) throw new Error(`Download failed: HTTP ${response.status}`);
  const archive = Buffer.from(await response.arrayBuffer());
  const hash = crypto.createHash('sha256').update(archive).digest('hex');
  if (hash !== SHA256) throw new Error(`The download is not the expected file (SHA-256 ${hash})`);

  const parent = path.dirname(MODEL_DIR);
  fs.mkdirSync(parent, { recursive: true });
  const unpacking = fs.mkdtempSync(path.join(parent, 'unpacking-'));
  try {
    fs.writeFileSync(path.join(unpacking, 'model.tar.bz2'), archive);
    // Windows' own tar: Git's would read "C:" as a remote computer.
    const tar = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
    execFileSync(tar, ['-xjf', 'model.tar.bz2'], { cwd: unpacking });
    fs.renameSync(path.join(unpacking, MODEL_NAME), MODEL_DIR);
  } finally {
    fs.rmSync(unpacking, { recursive: true, force: true });
  }
  console.log('Speech model ready.');
}

main().catch((error) => { console.error(error.message); process.exit(1); });
