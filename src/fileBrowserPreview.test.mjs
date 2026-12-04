import { strict as assert } from "node:assert";
import { test } from "node:test";
import { getSafeBrowserPreviewType } from "./fileBrowserPreview.mjs";

test("Dateien mit möglichen Skripten werden nur als Text geöffnet", () => {
  for (const name of ["angriff.html", "ANGRIFF.HTM", "bild.svg", "daten.xml", "seite.xhtml", "code.js"]) {
    assert.equal(getSafeBrowserPreviewType(name), "text/plain; charset=utf-8", name);
  }
});

test("ungefährliche Formate werden direkt angezeigt", () => {
  assert.equal(getSafeBrowserPreviewType("plan.PDF"), "application/pdf");
  assert.equal(getSafeBrowserPreviewType("foto.jpeg"), "image/jpeg");
  assert.equal(getSafeBrowserPreviewType("video.mp4"), "video/mp4");
});

test("unbekannte Formate werden nur heruntergeladen", () => {
  assert.equal(getSafeBrowserPreviewType("tabelle.xlsx"), "application/octet-stream");
  assert.equal(getSafeBrowserPreviewType("ohne-endung"), "application/octet-stream");
  assert.equal(getSafeBrowserPreviewType("seite.html.exe"), "application/octet-stream");
  assert.equal(getSafeBrowserPreviewType(".html"), "application/octet-stream");
});
