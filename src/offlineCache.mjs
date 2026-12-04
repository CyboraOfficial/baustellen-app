// Offline-Lesespeicher für die PWA.
// Gespeichert werden nur die Baustellen, die der Nutzer sehen darf, und deren sichtbare Dateien.

export const OFFLINE_FILE_CACHE = "pb-files";
export const MB = 1024 * 1024;
export const OFFLINE_STORAGE_DEFAULT_MB = 500;
export const OFFLINE_STORAGE_MAX_MB = 10000;
export const OFFLINE_MAX_TOTAL_BYTES = OFFLINE_STORAGE_DEFAULT_MB * MB;
export const OFFLINE_MAX_FILE_BYTES = 50 * MB;

// Vom Nutzer eingestellter Offline-Speicher in MB (0 = keine Dateien offline).
export const normalizeOfflineStorageMb = (value, fallback = OFFLINE_STORAGE_DEFAULT_MB) => {
  if (value === "" || value === null || value === undefined) return fallback;
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(OFFLINE_STORAGE_MAX_MB, Math.max(0, Math.round(number)));
};

const DB_NAME = "baustellen-offline";
const DB_VERSION = 1;
const STORE = "snapshot";
const SNAPSHOT_KEY = "current";

// Der Datei-Token wechselt ständig; für den Cache zählt nur Pfad + übrige Parameter.
export const normalizeFileCacheUrl = (url) => {
  try {
    const parsed = new URL(url, "http://localhost");
    parsed.searchParams.delete("token");
    parsed.searchParams.sort();
    const isAbsolute = /^[a-z][a-z0-9+.-]*:/i.test(String(url));
    return isAbsolute ? parsed.toString() : `${parsed.pathname}${parsed.search}`;
  } catch {
    return String(url);
  }
};

export const isPocketBaseFileUrl = (url) => {
  try {
    return new URL(url, "http://localhost").pathname.startsWith("/api/files/");
  } catch {
    return false;
  }
};

export const isNetworkError = (error) =>
  (typeof navigator !== "undefined" && navigator.onLine === false)
  || error?.status === 0
  || error?.originalError instanceof TypeError
  || error instanceof TypeError;

export const resolveProjectFileUrl = async (pb, project, fileName, offline) => {
  if (offline) return pb.files.getURL(project, fileName);
  const token = await pb.files.getToken();
  if (!token) throw new Error("Datei-Token konnte nicht geladen werden.");
  return pb.files.getURL(project, fileName, { token });
};

// Standardmäßig nur laufende Baustellen offline speichern; Proforma und Abgerechnet nicht.
export const OFFLINE_STATUSES_EXCLUDED_BY_DEFAULT = ["Proforma Müller", "Proforma HSW", "Proforma WN", "Abgerechnet"];

export const getDefaultOfflineStatuses = (allStatuses) =>
  allStatuses.filter((status) => !OFFLINE_STATUSES_EXCLUDED_BY_DEFAULT.includes(status));

// Vom Nutzer gewählte Status für den Offline-Speicher (Reihenfolge wie allStatuses, mindestens einer).
export const normalizeOfflineStatuses = (value, allStatuses, fallback = getDefaultOfflineStatuses(allStatuses)) => {
  let list = value;
  if (typeof list === "string") {
    try { list = JSON.parse(list); } catch { list = null; }
  }
  if (!Array.isArray(list)) return fallback;
  const selected = allStatuses.filter((status) => list.includes(status));
  return selected.length ? selected : fallback;
};

// Nur Baustellen, die auch in der Liste erscheinen (Status-Freigabe der Rolle)
// und einen der für offline gewählten Status haben.
export const selectOfflineProjects = (projects, allowedStatuses, getStatuses, offlineStatuses = null) =>
  (Array.isArray(projects) ? projects : []).filter((project) => {
    if (!project?.id) return false;
    const statuses = getStatuses(project);
    return (!allowedStatuses || statuses.some((status) => allowedStatuses.has(status)))
      && (!offlineStatuses || statuses.some((status) => offlineStatuses.has(status)));
  });

// Liefert die normalisierten Cache-URLs aller sichtbaren Dateien.
export const buildOfflineFileUrls = (projects, getVisibleFiles, getUrl) => {
  const urls = [];
  (Array.isArray(projects) ? projects : []).forEach((project) => {
    getVisibleFiles(project).forEach((fileName) => {
      urls.push(normalizeFileCacheUrl(getUrl(project, fileName)));
    });
  });
  return [...new Set(urls)];
};

const openDb = () => new Promise((resolve, reject) => {
  if (typeof indexedDB === "undefined") {
    reject(new Error("IndexedDB nicht verfügbar"));
    return;
  }
  const request = indexedDB.open(DB_NAME, DB_VERSION);
  request.onupgradeneeded = () => {
    if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE);
  };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

const runStore = async (mode, action) => {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const request = action(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request?.result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
};

const toPlain = (value) => JSON.parse(JSON.stringify(value ?? null));

export const saveOfflineSnapshot = async ({ userId, projects, rolePermissions, fileFolders }) => {
  if (!userId) return;
  await runStore("readwrite", (store) => store.put({
    userId,
    savedAt: Date.now(),
    projects: toPlain(projects) || [],
    rolePermissions: toPlain(rolePermissions) || [],
    fileFolders: toPlain(fileFolders) || []
  }, SNAPSHOT_KEY));
};

export const loadOfflineSnapshot = async (userId) => {
  if (!userId) return null;
  try {
    const snapshot = await runStore("readonly", (store) => store.get(SNAPSHOT_KEY));
    return snapshot?.userId === userId ? snapshot : null;
  } catch (error) {
    console.warn("Offline-Daten konnten nicht gelesen werden:", error);
    return null;
  }
};

export const clearOfflineData = async () => {
  try {
    await runStore("readwrite", (store) => store.delete(SNAPSHOT_KEY));
  } catch (error) {
    console.warn("Offline-Daten konnten nicht gelöscht werden:", error);
  }
  if (typeof caches !== "undefined") {
    await caches.delete(OFFLINE_FILE_CACHE).catch(() => {});
  }
};

// Liest eine Antwort höchstens bis `limit` Bytes. Ist sie größer, wird der Download abgebrochen
// und null zurückgegeben – ohne die ganze Datei zu übertragen.
export const readResponseLimited = async (response, limit) => {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > 0 && declared > limit) {
    await response.body?.cancel().catch(() => {});
    return null;
  }
  if (!response.body) {
    const blob = await response.blob();
    return blob.size > limit ? null : blob;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return new Blob(chunks, { type: response.headers.get("content-type") || "" });
};

// Zu große Dateien merken (URL -> Grenze, die sie überschritten haben), damit sie nicht bei
// jedem Abgleich erneut angefragt werden. Bei einer höheren Grenze wird es erneut versucht.
const oversizedUrls = new Map();

const cachedSize = async (cache, request) => {
  const response = await cache.match(request);
  return Number(response?.headers.get("content-length")) || 0;
};

// Belegter Offline-Speicher und Stand der gespeicherten Baustellen (für die Einstellungen).
export const getOfflineStorageUsage = async (userId) => {
  let files = 0;
  let bytes = 0;
  if (typeof caches !== "undefined" && await caches.has(OFFLINE_FILE_CACHE)) {
    const cache = await caches.open(OFFLINE_FILE_CACHE);
    for (const request of await cache.keys()) {
      files += 1;
      bytes += await cachedSize(cache, request);
    }
  }
  const snapshot = await loadOfflineSnapshot(userId);
  return {
    files,
    bytes,
    savedAt: snapshot?.savedAt || null,
    projects: Array.isArray(snapshot?.projects) ? snapshot.projects.length : 0
  };
};

// Abgleiche laufen nacheinander: ein abgebrochener Durchlauf kann nach dem Start eines neuen
// keine Datei mehr eintragen, die der neue bereits entfernt hat.
let syncQueue = Promise.resolve();

// Gleicht den Datei-Cache mit den erlaubten Dateien ab:
// nicht mehr sichtbare Dateien werden entfernt, fehlende nacheinander geladen.
export const syncOfflineFiles = (options) => {
  const run = () => runOfflineFileSync(options);
  syncQueue = syncQueue.then(run, run);
  return syncQueue;
};

const runOfflineFileSync = async ({
  urls,
  resolveDownloadUrl,
  isCancelled = () => false,
  maxTotalBytes = OFFLINE_MAX_TOTAL_BYTES,
  maxFileBytes = OFFLINE_MAX_FILE_BYTES
}) => {
  if (typeof caches === "undefined") return { cached: 0, skipped: 0, removed: 0 };
  if (isCancelled()) return { cached: 0, skipped: 0, removed: 0 };
  const wanted = new Set(urls.map(normalizeFileCacheUrl));
  const cache = await caches.open(OFFLINE_FILE_CACHE);
  const existing = await cache.keys();
  let removed = 0;
  let totalBytes = 0;
  const present = new Map();

  for (const request of existing) {
    const key = normalizeFileCacheUrl(request.url);
    if (!wanted.has(key)) {
      await cache.delete(request);
      removed += 1;
      continue;
    }
    const size = await cachedSize(cache, request);
    present.set(key, { request, size });
    totalBytes += size;
  }

  // Limit verkleinert: von hinten (älteste Baustellen) löschen, bis es wieder passt.
  if (totalBytes > maxTotalBytes) {
    for (const key of [...wanted].reverse()) {
      if (totalBytes <= maxTotalBytes) break;
      const entry = present.get(key);
      if (!entry) continue;
      await cache.delete(entry.request);
      present.delete(key);
      totalBytes -= entry.size;
      removed += 1;
    }
  }

  let cached = present.size;
  let skipped = 0;
  for (const url of wanted) {
    if (isCancelled()) break;
    if (present.has(url)) continue;
    const remaining = maxTotalBytes - totalBytes;
    // Budget ausgeschöpft: keine weiteren Downloads starten.
    if (remaining <= 0) break;
    if (oversizedUrls.has(url) && Math.min(maxFileBytes, remaining) <= oversizedUrls.get(url)) {
      skipped += 1;
      continue;
    }
    try {
      const response = await fetch(await resolveDownloadUrl(url));
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        skipped += 1;
        continue;
      }
      const limit = Math.min(maxFileBytes, remaining);
      const blob = await readResponseLimited(response, limit);
      if (!blob) {
        oversizedUrls.set(url, Math.max(limit, oversizedUrls.get(url) || 0));
        skipped += 1;
        continue;
      }
      // Rechte können sich während des Downloads geändert haben: dann nichts mehr eintragen.
      if (isCancelled()) break;
      const headers = new Headers(response.headers);
      headers.set("content-length", String(blob.size));
      await cache.put(url, new Response(blob, { status: 200, headers }));
      totalBytes += blob.size;
      cached += 1;
    } catch (error) {
      if (isNetworkError(error)) break;
      skipped += 1;
    }
  }

  return { cached, skipped, removed, totalBytes };
};
