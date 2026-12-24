const { contextBridge, ipcRenderer } = require('electron');

const SETUP_ACTIONS = ['state', 'change', 'sign-in', 'sign-out', 'claude-key', 'choose-folder', 'start'];

contextBridge.exposeInMainWorld('cheetah', {
  // Setup screen: each action resolves with the new state.
  run: (action, ...args) => (SETUP_ACTIONS.includes(action) ? ipcRenderer.invoke(action, ...args) : Promise.reject(new Error('Unknown action'))),
  openUsage: () => ipcRenderer.send('open-usage'),

  // Overlay
  on: (name, handler) => ipcRenderer.on(`overlay:${name}`, (event, ...args) => handler(...args)),
  sendAudio: (buffer) => ipcRenderer.send('audio', buffer),
  answerNow: () => ipcRenderer.send('answer-now'),
  openSetup: () => ipcRenderer.send('open-setup'),
  close: () => ipcRenderer.send('close'),
});
