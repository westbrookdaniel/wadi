const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('wadiDesktop', {
  appVersion: () => ipcRenderer.invoke('app-version'),
  getStartFullscreen: () => ipcRenderer.invoke('start-fullscreen-get'),
  setStartFullscreen: value => ipcRenderer.invoke('start-fullscreen-set', value),
  onStartFullscreenChanged: callback => { const listener = (_event, value) => callback(value); ipcRenderer.on('start-fullscreen-changed', listener); return () => ipcRenderer.removeListener('start-fullscreen-changed', listener); },
  setLook: look => ipcRenderer.invoke('look-set', look),
  onSizeStep: callback => { const listener = (_event, step) => callback(step); ipcRenderer.on('size-step', listener); return () => ipcRenderer.removeListener('size-step', listener); },
  updateState: () => ipcRenderer.invoke('update-state'),
  checkUpdates: () => ipcRenderer.invoke('update-check'),
  downloadUpdate: () => ipcRenderer.invoke('update-download'),
  restartToUpdate: () => ipcRenderer.invoke('update-restart'),
  onUpdate: callback => { const listener = (_event, state) => callback(state); ipcRenderer.on('update-state', listener); return () => ipcRenderer.removeListener('update-state', listener); },
  onOpenSettings: callback => { const listener = () => callback(); ipcRenderer.on('open-settings', listener); return () => ipcRenderer.removeListener('open-settings', listener); },
  openPage: path => ipcRenderer.invoke('open-page', path),
  session: () => ipcRenderer.invoke('session'),
  signIn: () => ipcRenderer.invoke('sign-in'),
  request: (path, options) => ipcRenderer.invoke('api', path, options),
  cancelRequest: requestId => ipcRenderer.invoke('api-cancel', requestId),
  media: (action, payload) => ipcRenderer.invoke('media', action, payload),
  copyStreamLink: url => {
    if (!navigator.userActivation?.isActive) return Promise.reject(new Error('Copy requires a user action'));
    return ipcRenderer.invoke('copy-stream-link', url);
  },
  openExternal: url => ipcRenderer.invoke('external', url),
});
