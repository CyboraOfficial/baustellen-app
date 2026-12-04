import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  buildOfflineFileUrls,
  isPocketBaseFileUrl,
  normalizeFileCacheUrl,
  selectOfflineProjects
} from "./offlineCache.mjs";

const getStatuses = (project) => project.statuses || [];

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
