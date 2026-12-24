const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cheetah', {
  sendAudio: (buffer) => ipcRenderer.send('audio', buffer),
  answerNow: () => ipcRenderer.send('answer-now'),
  close: () => ipcRenderer.send('close'),
  on: (name, handler) => ipcRenderer.on(`session:${name}`, (event, ...args) => handler(...args)),
});
