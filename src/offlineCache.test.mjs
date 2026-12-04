import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  buildOfflineFileUrls,
  isPocketBaseFileUrl,
  normalizeFileCacheUrl,
  resolveProjectFileUrl,
  selectOfflineProjects
} from "./offlineCache.mjs";

const getStatuses = (project) => project.statuses || [];

test("Projektdateien nutzen offline den Cache und online einen Datei-Token", async () => {
  let tokenCalls = 0;
  const pb = { files: {
    getToken: async () => { tokenCalls += 1; return "token"; },
    getURL: (_project, fileName, options) => `${fileName}${options ? `?token=${options.token}` : ""}`
  } };
  assert.equal(await resolveProjectFileUrl(pb, {}, "plan.pdf", true), "plan.pdf");
  assert.equal(tokenCalls, 0);
  assert.equal(await resolveProjectFileUrl(pb, {}, "plan.pdf", false), "plan.pdf?token=token");
  assert.equal(tokenCalls, 1);
  pb.files.getToken = async () => "";
  await assert.rejects(resolveProjectFileUrl(pb, {}, "plan.pdf", false), /Datei-Token/);
  pb.files.getToken = async () => { throw new Error("Netzwerkfehler"); };
  await assert.rejects(resolveProjectFileUrl(pb, {}, "plan.pdf", false), /Netzwerkfehler/);
});

test("Datei-Token wird aus der Cache-URL entfernt, andere Parameter bleiben", () => {
  assert.equal(
    normalizeFileCacheUrl("https://app.example.de/api/files/projects/p1/plan.pdf?token=abc&thumb=100x100"),
    "https://app.example.de/api/files/projects/p1/plan.pdf?thumb=100x100"
  );
  assert.equal(
    normalizeFileCacheUrl("https://app.example.de/api/files/projects/p1/plan.pdf?token=xyz"),
    normalizeFileCacheUrl("https://app.example.de/api/files/projects/p1/plan.pdf")
  );
});

test("nur PocketBase-Datei-URLs werden erkannt", () => {
  assert.equal(isPocketBaseFileUrl("https://app.example.de/api/files/projects/p1/a.jpg"), true);
  assert.equal(isPocketBaseFileUrl("https://app.example.de/api/collections/projects/records"), false);
  assert.equal(isPocketBaseFileUrl("https://app.example.de/_/"), false);
});

test("ohne Statusbeschränkung werden alle geladenen Baustellen übernommen", () => {
  const projects = [{ id: "a", statuses: ["Offen"] }, { id: "b", statuses: ["Fertig"] }, { name: "ohne id" }];
  assert.deepEqual(selectOfflineProjects(projects, null, getStatuses).map((p) => p.id), ["a", "b"]);
});

test("Statusbeschränkung der Rolle gilt auch für den Offline-Speicher", () => {
  const projects = [
    { id: "a", statuses: ["Geplant"] },
    { id: "b", statuses: ["Fertig"] },
    { id: "c", statuses: ["Fertig", "In Bearbeitung"] }
  ];
  const allowed = new Set(["Geplant", "In Bearbeitung"]);
  assert.deepEqual(selectOfflineProjects(projects, allowed, getStatuses).map((p) => p.id), ["a", "c"]);
});

test("nur sichtbare Dateien landen in der Download-Liste", () => {
  const projects = [
    { id: "a", files: ["frei.pdf", "geheim.pdf"] },
    { id: "b", files: ["foto.jpg"] }
  ];
  const getVisibleFiles = (project) => project.files.filter((name) => name !== "geheim.pdf");
  const getUrl = (project, name) => `https://app.example.de/api/files/projects/${project.id}/${name}?token=t`;
  assert.deepEqual(buildOfflineFileUrls(projects, getVisibleFiles, getUrl), [
    "https://app.example.de/api/files/projects/a/frei.pdf",
    "https://app.example.de/api/files/projects/b/foto.jpg"
  ]);
});

test("zu große Antworten werden abgebrochen statt vollständig geladen", async () => {
  const { readResponseLimited } = await import("./offlineCache.mjs");
  const bytes = new Uint8Array(10);

  const withLength = new Response(bytes, { headers: { "content-length": "10" } });
  assert.equal(await readResponseLimited(withLength, 5), null);

  let pulled = 0;
  const stream = new ReadableStream({
    pull(controller) {
      pulled += 1;
      if (pulled > 100) return controller.close();
      controller.enqueue(new Uint8Array(4));
    }
  });
  assert.equal(await readResponseLimited(new Response(stream), 10), null);
  assert.ok(pulled < 10, `es wurden ${pulled} Blöcke gelesen`);

  const small = await readResponseLimited(new Response(bytes), 20);
  assert.equal(small.size, 10);
});

// Nachgebauter Cache Storage für die Abgleich-Tests (nur was syncOfflineFiles nutzt).
const createFakeCaches = () => {
  const entries = new Map();
  const cache = {
    keys: async () => [...entries.keys()].map((url) => ({ url })),
    match: async (request) => entries.get(typeof request === "string" ? request : request.url)?.clone(),
    delete: async (request) => entries.delete(typeof request === "string" ? request : request.url),
    put: async (url, response) => { entries.set(url, response); }
  };
  return {
    entries,
    storage: {
      open: async () => cache,
      has: async () => entries.size > 0,
      delete: async () => entries.clear()
    }
  };
};

const fileResponse = (size) => new Response(new Uint8Array(size), { headers: { "content-length": String(size) } });

const withFakeEnvironment = async (sizes, action) => {
  const fake = createFakeCaches();
  const previousCaches = globalThis.caches;
  const previousFetch = globalThis.fetch;
  const fetched = [];
  globalThis.caches = fake.storage;
  globalThis.fetch = async (url) => {
    fetched.push(url);
    return fileResponse(sizes[url] ?? 0);
  };
  try {
    return await action(fake, fetched);
  } finally {
    globalThis.caches = previousCaches;
    globalThis.fetch = previousFetch;
  }
};

const urlsFor = (...names) => names.map((name) => `https://app.example.de/api/files/projects/p/${name}`);

test("Offline-Speicher hält das eingestellte Limit ein und lädt neueste Dateien zuerst", async () => {
  const { syncOfflineFiles } = await import("./offlineCache.mjs");
  const urls = urlsFor("neu.pdf", "mittel.pdf", "alt.pdf");
  const sizes = Object.fromEntries(urls.map((url) => [url, 40]));
  await withFakeEnvironment(sizes, async (fake) => {
    const result = await syncOfflineFiles({ urls, resolveDownloadUrl: async (url) => url, maxTotalBytes: 100, maxFileBytes: 100 });
    assert.equal(result.cached, 2);
    assert.deepEqual([...fake.entries.keys()], urls.slice(0, 2));
  });
});

test("kleineres Limit entfernt Dateien der ältesten Baustellen, Limit 0 entfernt alle", async () => {
  const { syncOfflineFiles } = await import("./offlineCache.mjs");
  const urls = urlsFor("a.pdf", "b.pdf", "c.pdf");
  const sizes = Object.fromEntries(urls.map((url) => [url, 30]));
  await withFakeEnvironment(sizes, async (fake, fetched) => {
    const resolveDownloadUrl = async (url) => url;
    await syncOfflineFiles({ urls, resolveDownloadUrl, maxTotalBytes: 1000, maxFileBytes: 1000 });
    assert.equal(fake.entries.size, 3);

    const smaller = await syncOfflineFiles({ urls, resolveDownloadUrl, maxTotalBytes: 65, maxFileBytes: 50 });
    assert.equal(smaller.removed, 1);
    assert.deepEqual([...fake.entries.keys()], urls.slice(0, 2));

    fetched.length = 0;
    const none = await syncOfflineFiles({ urls, resolveDownloadUrl, maxTotalBytes: 0, maxFileBytes: 0 });
    assert.equal(none.cached, 0);
    assert.equal(fake.entries.size, 0);
    assert.equal(fetched.length, 0);
  });
});

test("zu große Datei wird nach Erhöhung des Limits erneut versucht", async () => {
  const { syncOfflineFiles } = await import("./offlineCache.mjs");
  const urls = urlsFor("gross.pdf");
  await withFakeEnvironment({ [urls[0]]: 80 }, async (fake, fetched) => {
    const resolveDownloadUrl = async (url) => url;
    await syncOfflineFiles({ urls, resolveDownloadUrl, maxTotalBytes: 50, maxFileBytes: 50 });
    await syncOfflineFiles({ urls, resolveDownloadUrl, maxTotalBytes: 50, maxFileBytes: 50 });
    assert.equal(fetched.length, 1, "bei gleicher Grenze nicht erneut laden");
    await syncOfflineFiles({ urls, resolveDownloadUrl, maxTotalBytes: 100, maxFileBytes: 100 });
    assert.equal(fake.entries.size, 1);
  });
});

test("Speicher-Einstellung wird auf gültige MB-Werte begrenzt", async () => {
  const { normalizeOfflineStorageMb } = await import("./offlineCache.mjs");
  assert.equal(normalizeOfflineStorageMb("250"), 250);
  assert.equal(normalizeOfflineStorageMb(0), 0);
  assert.equal(normalizeOfflineStorageMb(-5), 0);
  assert.equal(normalizeOfflineStorageMb(99999), 10000);
  assert.equal(normalizeOfflineStorageMb(12.6), 13);
  assert.equal(normalizeOfflineStorageMb("abc", 300), 300);
  assert.equal(normalizeOfflineStorageMb("", 300), 300);
});

test("Nutzungsauswertung zählt Dateien und Bytes im Offline-Speicher", async () => {
  const { getOfflineStorageUsage, syncOfflineFiles } = await import("./offlineCache.mjs");
  const urls = urlsFor("x.pdf", "y.pdf");
  await withFakeEnvironment({ [urls[0]]: 10, [urls[1]]: 25 }, async () => {
    await syncOfflineFiles({ urls, resolveDownloadUrl: async (url) => url, maxTotalBytes: 1000, maxFileBytes: 1000 });
    const usage = await getOfflineStorageUsage(null);
    assert.deepEqual(usage, { files: 2, bytes: 35, savedAt: null, projects: 0 });
  });
});

test("offline nur Baustellen mit gewählten Status; Proforma und Abgerechnet standardmäßig nicht", async () => {
  const { getDefaultOfflineStatuses, selectOfflineProjects: select } = await import("./offlineCache.mjs");
  const all = ["Offen", "In Bearbeitung", "Proforma Müller", "Proforma HSW", "Proforma WN", "Abgerechnet"];
  const defaults = new Set(getDefaultOfflineStatuses(all));
  assert.deepEqual([...defaults], ["Offen", "In Bearbeitung"]);
  const projects = [
    { id: "offen", statuses: ["Offen"] },
    { id: "proforma", statuses: ["Proforma Müller"] },
    { id: "abgerechnet", statuses: ["Abgerechnet"] },
    { id: "gemischt", statuses: ["In Bearbeitung", "Proforma HSW"] }
  ];
  assert.deepEqual(select(projects, null, getStatuses, defaults).map((p) => p.id), ["offen", "gemischt"]);
  assert.deepEqual(select(projects, null, getStatuses, new Set(["Abgerechnet"])).map((p) => p.id), ["abgerechnet"]);
  // Rollen-Freigabe gilt zusätzlich.
  assert.deepEqual(select(projects, new Set(["Proforma HSW"]), getStatuses, defaults).map((p) => p.id), ["gemischt"]);
});

test("gespeicherte Offline-Status werden bereinigt", async () => {
  const { normalizeOfflineStatuses } = await import("./offlineCache.mjs");
  const all = ["Offen", "Geplant", "Abgerechnet"];
  assert.deepEqual(normalizeOfflineStatuses(["Abgerechnet", "Offen", "Unbekannt"], all), ["Offen", "Abgerechnet"]);
  assert.deepEqual(normalizeOfflineStatuses('["Geplant"]', all), ["Geplant"]);
  assert.deepEqual(normalizeOfflineStatuses([], all), ["Offen", "Geplant"]);
  assert.deepEqual(normalizeOfflineStatuses(undefined, all, ["Offen"]), ["Offen"]);
});
