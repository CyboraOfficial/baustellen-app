// Offline-Lesespeicher für die PWA.
// Gespeichert werden nur die Baustellen, die der Nutzer sehen darf, und deren sichtbare Dateien.

export const OFFLINE_FILE_CACHE = "pb-files";
export const OFFLINE_MAX_TOTAL_BYTES = 500 * 1024 * 1024;
export const OFFLINE_MAX_FILE_BYTES = 50 * 1024 * 1024;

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

// Nur Baustellen, die auch in der Liste erscheinen (Status-Freigabe der Rolle).
export const selectOfflineProjects = (projects, allowedStatuses, getStatuses) =>
  (Array.isArray(projects) ? projects : []).filter((project) =>
    project?.id
    && (!allowedStatuses || getStatuses(project).some((status) => allowedStatuses.has(status)))
  );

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

// Gleicht den Datei-Cache mit den erlaubten Dateien ab:
// nicht mehr sichtbare Dateien werden entfernt, fehlende nacheinander geladen.
export const syncOfflineFiles = async ({
  urls,
  resolveDownloadUrl,
  isCancelled = () => false,
  maxTotalBytes = OFFLINE_MAX_TOTAL_BYTES,
  maxFileBytes = OFFLINE_MAX_FILE_BYTES
}) => {
  if (typeof caches === "undefined") return { cached: 0, skipped: 0, removed: 0 };
  const wanted = new Set(urls.map(normalizeFileCacheUrl));
  const cache = await caches.open(OFFLINE_FILE_CACHE);
  const existing = await cache.keys();
  let removed = 0;
  let totalBytes = 0;
  const present = new Set();

  for (const request of existing) {
    const key = normalizeFileCacheUrl(request.url);
    if (!wanted.has(key)) {
      await cache.delete(request);
      removed += 1;
      continue;
    }
    present.add(key);
    const response = await cache.match(request);
    totalBytes += Number(response?.headers.get("content-length")) || 0;
  }

  let cached = present.size;
  let skipped = 0;
  for (const url of wanted) {
    if (isCancelled()) break;
    if (present.has(url)) continue;
    try {
      const response = await fetch(await resolveDownloadUrl(url));
      if (!response.ok) {
        skipped += 1;
        continue;
      }
      const blob = await response.blob();
      if (blob.size > maxFileBytes || totalBytes + blob.size > maxTotalBytes) {
        skipped += 1;
        continue;
      }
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
