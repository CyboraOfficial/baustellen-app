import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { appendLogEntry, compactLog, createLogEntry } from "./projectLog.mjs";

const require = createRequire(import.meta.url);
const server = require("../pb_hooks/project_log_shared.js");

const T0 = Date.UTC(2026, 11, 10, 8, 0) / 1000;
const at = (seconds) => new Date(seconds * 1000);

const LEGACY = [
  { date: "10.12.2026, 08:00:00", user: "a", action: "Masten aktualisiert" },
  { date: "10.12.2026, 08:00:05", user: "a", action: "Masten aktualisiert" },
  { date: "10.12.2026, 08:01:00", user: "a", action: "Status geändert", changes: [{ field: "Status", old: "Offen", new: "In Arbeit" }] },
  { date: "11.07.2026, 08:00", user: "b", action: { kaputt: true } },
  { date: "11.12.2026, 08:00:00", user: "a", action: "Aufmaß aktualisiert" },
  { t: T0, u: "b", c: [["PGK", "", "1"], [{ x: 1 }]] },
  { t: T0 + 60, tf: T0, u: "b", c: [["PGK", "1", "2"]], m: 2, mf: ["Mast 5"] }
];

test("Server und Client rechnen gleich", () => {
  assert.deepEqual(server.compactLog(LEGACY), compactLog(LEGACY));
  for (const value of ["1.2.2026, 9:05:00", "10.07.2026, 14:00", "25.10.2026, 02:30", "kaputt"]) {
    assert.equal(server.parseGermanLogDate(value), compactLog([{ date: value, user: "a", action: "x" }])[0]?.t ?? 0);
  }
});

test("Server: neuer Eintrag bekommt Nutzer und Zeit vom Server", () => {
  const stored = compactLog([{ t: T0, u: "a", c: [["PGK", "", "1"]] }]);
  const forged = createLogEntry({ user: "chef@firma.de", time: at(T0 - 86400 * 30), changes: [["Notizen", "", "x"]] });
  const result = server.buildServerLog(stored, [...stored, forged], "b@firma.de", T0 + 3600);
  assert.deepEqual(result[1], { t: T0 + 3600, u: "b@firma.de", c: [["Notizen", "", "x"]] });
  assert.deepEqual(result[0], stored[0]);
});

test("Server: alte Einträge lassen sich nicht löschen oder umschreiben", () => {
  const stored = compactLog([
    { t: T0, u: "a", c: [["PGK", "", "1"]] },
    { t: T0 + 7200, u: "b", c: [["Notizen", "", "x"]] }
  ]);
  assert.deepEqual(server.buildServerLog(stored, [], "a", T0 + 9000), stored, "leeres Protokoll gesendet");
  const rewritten = [{ t: T0, u: "a", c: [["PGK", "", "gefälscht"]] }, stored[1]];
  assert.deepEqual(server.buildServerLog(stored, rewritten, "a", T0 + 9000), stored, "alter Eintrag umgeschrieben");
  const rewrittenLast = [stored[0], { ...stored[1], c: [["Notizen", "", "gefälscht"]] }];
  const result = server.buildServerLog(stored, rewrittenLast, "a", T0 + 9000);
  assert.deepEqual(result.slice(0, 2), stored, "fremder letzter Eintrag bleibt");
  assert.equal(result[2].u, "a");
});

test("Server: eigener Eintrag wird im Zeitfenster fortgeschrieben, auch mit Rücknahme", () => {
  let stored = [];
  const step = (time, changes) => {
    const entry = createLogEntry({ user: "a", time: at(time), changes });
    const proposed = appendLogEntry(stored, entry);
    stored = server.buildServerLog(stored, proposed, "a", time);
  };
  step(T0, [["PGK", "", "1"], ["Notizen", "", "x"]]);
  step(T0 + 300, [["PGK", "1", ""]]);
  step(T0 + 600, [["Notizen", "x", "xy"]]);
  assert.deepEqual(stored, [{ t: T0 + 600, tf: T0, u: "a", c: [["Notizen", "", "xy"]] }]);
  step(T0 + 3000, [["Typ", "A", "B"]]);
  assert.equal(stored.length, 2, "nach > 15 min Pause neuer Eintrag");
});

test("Server: gleichzeitige Bearbeitung überschreibt fremde Einträge nicht", () => {
  const stored = compactLog([{ t: T0, u: "a", c: [["PGK", "", "1"]] }]);
  const afterB = server.buildServerLog(stored, appendLogEntry(stored, createLogEntry({ user: "b", time: at(T0 + 60), changes: [["Typ", "A", "B"]] })), "b", T0 + 60);
  // a hat den Eintrag von b noch nicht gesehen
  const proposedByA = appendLogEntry(stored, createLogEntry({ user: "a", time: at(T0 + 120), changes: [["Notizen", "", "n"]] }));
  const result = server.buildServerLog(afterB, proposedByA, "a", T0 + 120);
  assert.deepEqual(result.map((e) => e.u), ["a", "b", "a"]);
});

test("Server: ältere App-Versionen hängen Einträge im alten Format an", () => {
  const stored = [{ date: "10.12.2026, 08:00:00", user: "a", action: "Masten aktualisiert" }];
  const proposed = [...stored, { date: "01.01.2020, 00:00:00", user: "gefälscht", action: "Name geändert", changes: [{ field: "Name", old: "A", new: "B" }] }];
  const result = server.buildServerLog(stored, proposed, "c", T0 + 7200);
  assert.equal(result.length, 2);
  assert.deepEqual(result[1], { t: T0 + 7200, u: "c", c: [["Name", "A", "B"]] });
});
