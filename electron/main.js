console.log("MAIN.JS WIRD GELADEN");

const { app, BrowserWindow, session, ipcMain, dialog, shell } = require('electron');
const path = require('path'); // Pfad separat importieren, damit .join() sicher definiert ist
const fs = require("fs");
const { randomUUID } = require('crypto');
const http = require('http');
const { autoUpdater } = require("electron-updater");

let mainWindow;
let basePath;
let configPath;
let isAppQuitting = false;

// In deiner electron/main.js

// IN DEINER electron/main.js

// 1. Sofort automatisch im Hintergrund herunterladen
autoUpdater.autoDownload = true;
autoUpdater.forceDevUpdateConfig = true; 

autoUpdater.on('checking-for-update', () => {
  console.log("Updater: Suche läuft...");
});

autoUpdater.on('update-available', (info) => {
  console.log(`Updater: Version ${info.version} gefunden. Download startet sofort im Hintergrund...`);
  // React kriegt Bescheid und kann z.B. "Update wird geladen..." im Banner zeigen
  if (mainWindow) mainWindow.webContents.send('download-progress', { percent: 0 });
});

autoUpdater.on('download-progress', (progressObj) => {
  console.log(`Hintergrund-Download: ${progressObj.percent.toFixed(2)}%`);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('download-progress', progressObj);
  }
});

autoUpdater.on('update-downloaded', (info) => {
  console.log("Updater: Download fertig. Warte auf Klick des Nutzers...");
  if (mainWindow && !mainWindow.isDestroyed()) {
    // Schaltet das Banner auf GRÜN
    mainWindow.webContents.send('update-downloaded');
  }
});

ipcMain.on('install-update', () => {
  console.log("Hauptprozess: Signal 'install-update' empfangen.");

  // Prüfen, ob wir im Entwicklungsmodus sind
  const isDev = !app.isPackaged; 

  if (isDev) {
    console.log("Entwicklungsmodus erkannt: Führe Standard-Neustart aus...");
    // Im Dev-Modus ohne Argumente, damit die App auf jeden Fall schließt und das Setup startet
    autoUpdater.quitAndInstall(); 
  } else {
    console.log("Produktionsmodus (EXE): Führe Silent-Installation aus...");
    // In der fertigen Exe läuft es komplett unsichtbar im Hintergrund
    autoUpdater.quitAndInstall(true, true); 

    setTimeout(() => {
      app.exit(0); // Beendet die App sauber, lässt dem Installer aber Zeit zu zünden
    }, 500);
  }
});

autoUpdater.on('update-not-available', () => {
  if (mainWindow) mainWindow.webContents.send('update-not-available');
});

autoUpdater.on('error', (err) => {
  if (mainWindow) mainWindow.webContents.send('update-not-available');
});

// IPC-Empfänger für den Start-Check von React
ipcMain.on('check-updates', () => {
  console.log("Hauptprozess: Starte checkForUpdatesAndNotify()...");
  autoUpdater.checkForUpdatesAndNotify().catch(err => {
    console.error("Fehler im Promise von checkForUpdates:", err);
  });
});

// In deiner electron/main.js

// IN DEINER electron/main.js

ipcMain.on('start-download', () => {
  console.log("Hauptprozess: Klick empfangen. Initialisiere Update-Download...");

  // Sicherheitshalber die Suche noch einmal intern triggern, 
  // damit der Updater die dev-app-update.yml frisch im Speicher hat
  autoUpdater.checkForUpdates().then(() => {
    console.log("Hauptprozess: Repository-Verbindung steht. Starte Download...");
    autoUpdater.downloadUpdate();
  }).catch(err => {
    console.error("Fehler beim Vorbereiten des Downloads:", err);
    // Falls es knallt, React zurücksetzen, damit es nicht ewig lädt
    if (mainWindow) mainWindow.webContents.send('update-not-available');
  });
});

// In deiner electron/main.js beim download-progress Event:
autoUpdater.on('download-progress', (progressObj) => {
  console.log(`Download-Fortschritt: ${progressObj.percent.toFixed(2)}%`);
  if (mainWindow && !mainWindow.isDestroyed()) {
    // Schickt das gesamte Objekt an React weiter
    mainWindow.webContents.send('download-progress', progressObj);
  }
});

// 3. WICHTIGSTES EVENT: Wenn der Download fertig ist!
autoUpdater.on('update-downloaded', (info) => {
  console.log("Updater: Download beendet! Version:", info.version);
  
  // Wir sagen React, dass die Datei bereitliegt -> Banner wird GRÜN
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('update-downloaded');
  }
});

// Befehle vom Frontend empfangen
ipcMain.on('start-download', () => {
  autoUpdater.downloadUpdate();
});

// In deiner electron/main.js
// In deiner electron/main.js (ca. Zeile 35)
// In deiner electron/main.js
ipcMain.on('install-update', () => {
  console.log("Update-Installation wird ausgeführt...");
  
  // 1. Alle Standard-Schließ-Listener von Electron entfernen, damit nichts blockiert
  app.removeAllListeners("window-all-closed");
  
  // 2. Den Updater anweisen, die App zu schließen und das Setup zu starten
  autoUpdater.quitAndInstall(false, true); 
  
  // 3. Nach einer minimalen Verzögerung die App hart beenden, 
  // falls Electron beim "sauberen" Schließen hängen bleibt
  setTimeout(() => {
    app.exit(0);
  }, 500);
});

autoUpdater.on('update-not-available', () => {
  mainWindow.webContents.send('update-not-available');
});

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function readJsonSafe(filePath, fallback = {}) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJsonSafe(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf8");
}

function getConfig() {
  ensureDir(path.dirname(configPath));
  return readJsonSafe(configPath, {});
}

function saveConfig(config) {
  ensureDir(path.dirname(configPath));
  writeJsonSafe(configPath, config);
}

async function chooseBaseFolder(force = false) {
  const config = getConfig();

  if (!force && config.basePath && fs.existsSync(config.basePath)) {
    basePath = config.basePath;
    return basePath;
  }

  const result = await dialog.showOpenDialog({
    title: "Baustellen-Ordner wählen",
    properties: ["openDirectory", "createDirectory"]
  });

  if (result.canceled || !result.filePaths?.[0]) return null;

  basePath = result.filePaths[0];
  saveConfig({ ...config, basePath });
  ensureDir(basePath);
  return basePath;
}


function createWindow() {
  // In der main.js innerhalb von createWindow
  session.defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
    details.requestHeaders['User-Agent'] = 'MeineBaustellenApp/1.0';
    callback({ cancel: false, requestHeaders: details.requestHeaders });
  });

  mainWindow = new BrowserWindow({
    width: 1500,
    height: 950,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    }
  });

  // Das App-Fenster zeigt nur die App selbst. Neue Fenster und fremde Seiten werden nicht darin
  // geöffnet, damit keine fremde Seite Zugriff auf die Desktop-Schnittstelle (preload) bekommt.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    const appUrl = mainWindow.webContents.getURL();
    const sameApp = appUrl && new URL(url).origin === new URL(appUrl).origin && new URL(url).pathname === new URL(appUrl).pathname;
    if (!sameApp) {
      event.preventDefault();
      if (/^https:\/\//i.test(url)) shell.openExternal(url);
    }
  });

    // In deiner electron/main.js innerhalb oder direkt nach der Fenster-Erstellung:
  mainWindow.once('ready-to-show', () => {
    // Holt sich die Version direkt aus der package.json
    const appVersion = app.getVersion(); 
    mainWindow.webContents.send('app-version', appVersion);
  });

  const isDev = !app.isPackaged;

  if (isDev) {
    mainWindow.loadURL("http://localhost:5173");
    mainWindow.webContents.openDevTools();
  } else {
    mainWindow.loadFile(path.join(__dirname, "../dist/index.html"));
  }

  // --- AB HIER: UPDATER-LOGIK FÜR DAS FENSTER ---
  mainWindow.on('close', (e) => {
    // Wenn die App NICHT aktiv beendet wird (isAppQuitting ist false),
    // kannst du hier das Schließen verhindern. Wenn du das gar nicht tust,
    // kannst du diesen Block auch leer lassen.
    if (!isAppQuitting) {
      // Falls du das Fenster z.B. nur verstecken willst:
      // e.preventDefault();
      // mainWindow.hide();
    }
  });
}

app.on('before-quit', () => {
  isAppQuitting = true;
});

app.whenReady().then(async () => {
  configPath = path.join(app.getPath("userData"), "settings.json");
  const selected = await chooseBaseFolder(false);

  if (!selected) {
    app.quit();
    return;
  }

  createWindow();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

ipcMain.handle("settings:getDownloadFolder", async () => {
  const config = getConfig();
  const downloadPath = config.downloadPath && fs.existsSync(config.downloadPath)
    ? config.downloadPath
    : basePath;
  return { path: downloadPath || "" };
});

ipcMain.handle("settings:setDownloadFolder", async (_event, folder) => {
  try {
    const downloadPath = path.resolve(String(folder || "").trim().replace(/^"|"$/g, ""));
    if (!folder || !String(folder).trim()) return { ok: false, error: "Bitte einen Pfad eingeben." };
    ensureDir(downloadPath);
    saveConfig({ ...getConfig(), downloadPath });
    return { ok: true, path: downloadPath };
  } catch (error) {
    return { ok: false, error: error.message || "Ordner konnte nicht angelegt werden." };
  }
});

ipcMain.handle("settings:chooseDownloadFolder", async () => {
  const config = getConfig();
  const currentPath = config.downloadPath && fs.existsSync(config.downloadPath) ? config.downloadPath : basePath;
  const result = await dialog.showOpenDialog({
    title: "Standard-Speicherort für Datei-Downloads wählen",
    defaultPath: currentPath || app.getPath("downloads"),
    properties: ["openDirectory", "createDirectory"]
  });
  if (result.canceled || !result.filePaths?.[0]) return { ok: false };

  const downloadPath = result.filePaths[0];
  saveConfig({ ...config, downloadPath });
  return { ok: true, path: downloadPath };
});

ipcMain.handle("files:saveProjectFile", async (_, { fileName, data }) => {
  const config = getConfig();
  const downloadPath = config.downloadPath && fs.existsSync(config.downloadPath)
    ? config.downloadPath
    : basePath;
  if (!downloadPath || !fs.existsSync(downloadPath)) {
    throw new Error("Der Standard-Speicherort für Downloads ist nicht verfügbar.");
  }

  const requestedFileName = String(fileName || "");
  const baseFileName = path.basename(requestedFileName);
  const safeFileName = baseFileName.replace(/[<>:"|?*\u0000-\u001f]/g, "_").replace(/[. ]+$/g, "");
  if (!safeFileName || safeFileName === "." || safeFileName === ".." || baseFileName !== requestedFileName) {
    throw new Error("Ungültiger Dateiname.");
  }

  let fileBuffer;
  if (data instanceof ArrayBuffer) {
    fileBuffer = Buffer.from(data);
  } else if (ArrayBuffer.isView(data)) {
    fileBuffer = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  } else {
    throw new Error("Die Datei enthält keine gültigen Binärdaten.");
  }

  ensureDir(downloadPath);
  const parsedFileName = path.parse(safeFileName);
  let destinationPath = path.join(downloadPath, safeFileName);
  let duplicateIndex = 1;
  while (fs.existsSync(destinationPath)) {
    destinationPath = path.join(downloadPath, `${parsedFileName.name} (${duplicateIndex})${parsedFileName.ext}`);
    duplicateIndex += 1;
  }
  fs.writeFileSync(destinationPath, fileBuffer);
  return { success: true, path: destinationPath };
});

ipcMain.handle("files:openInBrowser", async (_, { fileName, data }) => {
  const requestedFileName = String(fileName || "");
  const baseFileName = path.basename(requestedFileName);
  const safeFileName = baseFileName.replace(/[<>:"|?*\u0000-\u001f]/g, "_").replace(/[. ]+$/g, "");
  if (!safeFileName || safeFileName === "." || safeFileName === ".." || baseFileName !== requestedFileName) {
    throw new Error("Ungültiger Dateiname.");
  }

  let fileBuffer;
  if (data instanceof ArrayBuffer) {
    fileBuffer = Buffer.from(data);
  } else if (ArrayBuffer.isView(data)) {
    fileBuffer = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  } else {
    throw new Error("Die Datei enthält keine gültigen Binärdaten.");
  }

  const previewFolder = path.join(app.getPath("temp"), "baustellen-app-previews");
  ensureDir(previewFolder);
  const previewPath = path.join(previewFolder, `${randomUUID()}-${safeFileName}`);
  fs.writeFileSync(previewPath, fileBuffer);

  const extension = path.extname(safeFileName).toLowerCase();
  const contentTypes = {
    ".pdf": "application/pdf",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".svg": "text/plain; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".log": "text/plain; charset=utf-8",
    ".csv": "text/csv; charset=utf-8",
    ".html": "text/plain; charset=utf-8",
    ".htm": "text/plain; charset=utf-8",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav"
  };
  const token = randomUUID();
  const server = http.createServer((request, response) => {
    if (request.method !== "GET" || request.url !== `/${token}/${encodeURIComponent(safeFileName)}`) {
      response.writeHead(404).end();
      return;
    }

    response.writeHead(200, {
      "Content-Type": contentTypes[extension] || "application/octet-stream",
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(safeFileName)}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store"
    });
    fs.createReadStream(previewPath).pipe(response);
  });

  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Lokaler Browser-Viewer konnte nicht gestartet werden.");
    await shell.openExternal(`http://127.0.0.1:${address.port}/${token}/${encodeURIComponent(safeFileName)}`);
  } catch (error) {
    server.close();
    fs.rmSync(previewPath, { force: true });
    throw new Error(`Datei konnte nicht im Browser geöffnet werden: ${error.message}`);
  }

  const cleanupTimer = setTimeout(() => {
    server.close((error) => {
      if (error) console.error("Lokaler Browser-Viewer konnte nicht beendet werden:", error);
    });
    fs.rm(previewPath, { force: true }, (error) => {
      if (error) console.error("Temporäre Browser-Vorschau konnte nicht gelöscht werden:", error);
    });
  }, 30 * 60 * 1000);
  cleanupTimer.unref();
  return { success: true };
});
