const path = require('node:path');
const { app, net, safeStorage, shell } = require('electron');
const { createConfig } = require('./config');
const { createChatGPT } = require('./chatgpt');

// The app and the eval scripts share one sign-in, so both must use the same folder.
app.setPath('userData', path.join(app.getPath('appData'), 'Cheetah'));
// Two copies renewing one sign-in at once would end it.
if (!app.requestSingleInstanceLock()) {
  console.error('Cheetah is already running');
  app.exit(1);
}

function openAccount() {
  const config = createConfig({ file: path.join(app.getPath('userData'), 'config.json'), safeStorage });
  let chatgpt;
  return {
    config,
    // Created on first use: Windows' encryption is only available once the app is ready.
    chatgpt: () => (chatgpt ??= createChatGPT({
      load: () => JSON.parse(config.getSecret('chatgpt') ?? 'null'),
      save: (record) => config.setSecret('chatgpt', JSON.stringify(record)),
      openExternal: (url) => shell.openExternal(url),
      fetch: (...args) => net.fetch(...args), // honours the system proxy, unlike Node's own
    })),
  };
}

module.exports = { openAccount };
