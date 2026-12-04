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
