const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desktopAPI", {
  getDownloadFolder: () => ipcRenderer.invoke("settings:getDownloadFolder"),
  setDownloadFolder: (folder) => ipcRenderer.invoke("settings:setDownloadFolder", folder),
  chooseDownloadFolder: () => ipcRenderer.invoke("settings:chooseDownloadFolder"),
  saveProjectFile: (data) => ipcRenderer.invoke('files:saveProjectFile', data),
  openFileInBrowser: (data) => ipcRenderer.invoke('files:openInBrowser', data),
  
  // --- UPDATER EVENTS ---
  onUpdateAvailable: (callback) => {
    const subscription = (_event, version) => callback(version);
    ipcRenderer.on('update-available', subscription);
    return () => ipcRenderer.removeListener('update-available', subscription);
  },
  onUpdateDownloaded: (callback) => {
    const subscription = () => callback();
    ipcRenderer.on('update-downloaded', subscription);
    return () => ipcRenderer.removeListener('update-downloaded', subscription);
  },
  onUpdateNotAvailable: (callback) => {
    const subscription = () => callback();
    ipcRenderer.on('update-not-available', subscription);
    return () => ipcRenderer.removeListener('update-not-available', subscription);
  },
  
  startDownload: () => ipcRenderer.send('start-download'),
  installUpdate: () => ipcRenderer.send('install-update'),
  
  onAppVersion: (callback) => {
    ipcRenderer.on('app-version', (_event, version) => callback(version));
  },

  onDownloadProgress: (callback) => {
    const subscription = (_event, progressObj) => callback(progressObj.percent);
    ipcRenderer.on('download-progress', subscription);
    return () => ipcRenderer.removeListener('download-progress', subscription);
  },
  
  // --- GENERISCHER SEND-KANAL ---
  // IN DEINER electron/preload.js ganz unten:

  send: (channel, data) => {
    // Nur die Updater-Kanäle; Dateien/URLs öffnet die Oberfläche nicht direkt über den Hauptprozess.
    const validChannels = ['check-updates', 'start-download', 'install-update'];
    if (validChannels.includes(channel)) {
      ipcRenderer.send(channel, data);
    } else {
      // Das hilft uns beim Suchen: Wenn ein Kanal blockiert wird, sehen wir es in der Browser-Konsole!
      console.error(`Preload-Brücke blockiert den Kanal: ${channel}`);
    }
  }
});