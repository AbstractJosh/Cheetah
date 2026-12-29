const { contextBridge, ipcRenderer } = require('electron');

const SETUP_ACTIONS = ['state', 'change', 'sign-in', 'cancel-sign-in', 'sign-out', 'claude-key', 'choose-folder', 'study', 'skip-study', 'start', 'update', 'download-speech', 'cancel-speech', 'delete-speech', 'delete-notes'];

contextBridge.exposeInMainWorld('cheetah', {
  // Setup screen: each action resolves with the new state.
  run: (action, ...args) => (SETUP_ACTIONS.includes(action) ? ipcRenderer.invoke(action, ...args) : Promise.reject(new Error('Unknown action'))),
  openPage: (name) => ipcRenderer.send('open-page', name),

  on: (name, handler) => ipcRenderer.on(`event:${name}`, (event, ...args) => handler(...args)),

  // Overlay
  sendAudio: (buffer) => ipcRenderer.send('audio', buffer),
  answerNow: () => ipcRenderer.send('answer-now'),
  popOut: () => ipcRenderer.send('pop-out'),
  openSetup: () => ipcRenderer.send('open-setup'),
  close: () => ipcRenderer.send('close'),
});
