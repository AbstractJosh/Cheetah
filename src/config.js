const fs = require('node:fs');
const path = require('node:path');

const DEFAULTS = {
  provider: 'chatgpt', fast: false, language: 'en', format: '', projectDir: null, silenceMs: 500, opacity: 1, bounds: null, consented: false, planNoticeSeen: false,
  askUpdates: true,
  snapPx: 20,
  answerKeys: 'Control+Space', popOutKeys: 'Control+Shift+Space', printedKeys: {}, showInShares: false,
};

function createConfig({ file, safeStorage }) {
  let settings = { ...DEFAULTS };
  let secrets = {};
  try {
    ({ secrets = {}, ...settings } = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(file, 'utf8')) });
  } catch {
    // Missing or damaged: start fresh.
  }

  function save() {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.new`, JSON.stringify({ ...settings, secrets }, null, 2), { mode: 0o600 });
    fs.renameSync(`${file}.new`, file); // a crash mid-write must not lose the sign-in
  }

  return {
    get: () => ({ ...settings }),

    set(patch) {
      settings = { ...settings, ...patch };
      save();
    },

    getSecret(name) {
      if (!secrets[name]) return null;
      try {
        return safeStorage.decryptString(Buffer.from(secrets[name], 'base64'));
      } catch {
        return null;
      }
    },

    setSecret(name, value) {
      if (value === null) {
        delete secrets[name];
      } else {
        if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows cannot store it safely, so it was not saved');
        secrets[name] = safeStorage.encryptString(value).toString('base64');
      }
      save();
    },
  };
}

module.exports = { createConfig };
