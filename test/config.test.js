const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createConfig } = require('../src/config');

// Reversible stand-in for Windows' encryption, so tests can tell protected text from plain text.
const safeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (text) => Buffer.from([...text].reverse().join('')),
  decryptString: (buf) => [...buf.toString()].reverse().join(''),
};

function setup(t, storage = safeStorage) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cheetah-config-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const file = path.join(dir, 'nested', 'config.json');
  return { file, open: () => createConfig({ file, safeStorage: storage }) };
}

test('settings survive a restart', (t) => {
  const { open } = setup(t);
  open().set({ projectDir: 'C:/work' });
  assert.equal(open().get().projectDir, 'C:/work');
});

test('the interview is in English until the user chooses a language, and the choice is kept', (t) => {
  const { open } = setup(t);
  assert.equal(open().get().language, 'en');
  open().set({ language: 'de' });
  assert.equal(open().get().language, 'de');
});

test('secrets survive a restart but are never written in plain text', (t) => {
  const { open, file } = setup(t);
  open().setSecret('claudeKey', 'sk-ant-plain');
  assert.equal(open().getSecret('claudeKey'), 'sk-ant-plain');
  const saved = fs.readFileSync(file, 'utf8');
  assert.ok(!saved.includes('sk-ant-plain'));
  assert.ok(!Buffer.from(JSON.parse(saved).secrets.claudeKey, 'base64').toString().includes('sk-ant-plain'));
});

test('settings never include secrets, and saving settings keeps them', (t) => {
  const { open } = setup(t);
  const config = open();
  config.setSecret('claudeKey', 'sk-ant-plain');
  config.set({ provider: 'claude' });
  assert.ok(!JSON.stringify(config.get()).includes('secret'));
  assert.equal(open().getSecret('claudeKey'), 'sk-ant-plain');
});

test('a secret can be deleted', (t) => {
  const { open } = setup(t);
  const config = open();
  config.setSecret('claudeKey', 'x');
  config.setSecret('claudeKey', null);
  assert.equal(open().getSecret('claudeKey'), null);
});

test('nothing is saved if Windows cannot encrypt', (t) => {
  const { open, file } = setup(t, { ...safeStorage, isEncryptionAvailable: () => false });
  assert.throws(() => open().setSecret('claudeKey', 'x'), /cannot store it safely/);
  assert.equal(fs.existsSync(file), false);
});

test('a damaged file falls back to defaults', (t) => {
  const { open, file } = setup(t);
  open().set({ provider: 'claude' });
  fs.writeFileSync(file, '{"provider": ');
  const settings = open().get();
  assert.equal(settings.provider, 'chatgpt');
  assert.equal(settings.fast, false);
  assert.equal(settings.consented, false);
});

test('a secret that can no longer be decrypted counts as missing', (t) => {
  const { open } = setup(t, { ...safeStorage, decryptString: () => { throw new Error('other user'); } });
  const config = open();
  config.setSecret('claudeKey', 'x');
  assert.equal(config.getSecret('claudeKey'), null);
});
