// Füllt die hinterlegten Excel-Vorlagen (Aufmaß, Stundenzettel) mit den Einsätzen
// eines Monats. Das Blatt wird aus Zeilen der Vorlage neu zusammengesetzt, dadurch
// bleiben Logo, Rahmen, Spaltenbreiten und Unterschrift erhalten.
import { STUNDENARTEN, getArbeitsstunden, getKondition, getMinuten, getSaisonStart, getStundenart, normalizeObjekte } from "./winterdienst.mjs";

export const VORLAGEN = [
  { typ: "aufmass", label: "Aufmaß" },
  { typ: "stundenzettel", label: "Stundenzettel" },
  { typ: "betriebsstelle", label: "Stundenzettel" }
];
export const getVorlagenTyp = (standort) => {
  // Bei mehreren Adressen wäre nicht erkennbar, wo der Einsatz war.
  if (standort.art === "einsatz") return normalizeObjekte(standort.objekte).length === 0 ? "betriebsstelle" : null;
  return { aufmass: "aufmass", umspannwerk: "stundenzettel" }[standort.art] || null;
};

const BLATT = "xl/worksheets/sheet1.xml";
const ZEILEN_JE_SEITE = { aufmass: 50, stundenzettel: 33 };

const escapeXml = (text) => String(text)
  // eslint-disable-next-line no-control-regex
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const unescapeXml = (text) => text
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const runde = (value) => Math.round((value + Number.EPSILON) * 100) / 100;
const zahlText = (value) => value.toLocaleString("de-DE", { maximumFractionDigits: 2 });

// Excel zählt Tage ab dem 30.12.1899.
export const toExcelDatum = (iso) => {
  const [jahr, monat, tag] = iso.split("-").map(Number);
  return Math.round(Date.UTC(jahr, monat - 1, tag) / 86400000) + 25569;
};
const formatDatum = (date) =>
  `${String(date.getDate()).padStart(2, "0")}.${String(date.getMonth() + 1).padStart(2, "0")}.${date.getFullYear()}`;

const attribut = (attrs, name) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attrs)?.[1];

function liesBlatt(xml, stringsXml) {
  const strings = [...stringsXml.matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)].map(([, inhalt = ""]) =>
    [...inhalt.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "").matchAll(/<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g)].map(([, t = ""]) => unescapeXml(t)).join(""));
  const start = xml.indexOf("<sheetData>");
  const ende = xml.indexOf("</sheetData>");
  if (start < 0 || ende < 0) throw new Error("Die Vorlage enthält kein lesbares Tabellenblatt.");
  const zeilen = new Map();
  for (const [, attrs, inhalt = ""] of xml.slice(start, ende).matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const zellen = new Map();
    for (const [, zellAttrs, zellInhalt = ""] of inhalt.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const wert = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(zellInhalt)?.[1];
      zellen.set(attribut(zellAttrs, "r").replace(/\d+/, ""), {
        stil: attribut(zellAttrs, "s"),
        attrs: zellAttrs.replace(/(^|\s)(r|s)="[^"]*"/g, ""),
        // Formeln werden beim Zusammensetzen neu geschrieben, sonst zeigen sie auf alte Zeilen.
        inhalt: zellInhalt.replace(/<f\b[^>]*?(?:\/>|>[\s\S]*?<\/f>)/g, ""),
        text: attribut(zellAttrs, "t") === "s" ? strings[Number(wert)] ?? "" : unescapeXml(wert || "")
      });
    }
    zeilen.set(Number(attribut(attrs, "r")), { attrs: attrs.replace(/(^|\s)(r|spans)="[^"]*"/g, ""), zellen });
  }
  const verbunden = [...xml.matchAll(/<mergeCell ref="([A-Z]+)(\d+):([A-Z]+)(\d+)"\/>/g)]
    .map(([, von, r1, bis, r2]) => ({ von, bis, zeile: Number(r1), hoehe: Number(r2) - Number(r1) }));
  const text = (spalte, zeile) => (zeilen.get(zeile)?.zellen.get(spalte)?.text || "").trim();
  const nummern = [...zeilen.keys()].sort((a, b) => a - b);
  return {
    xml, start, ende, zeilen, verbunden, text,
    letzte: nummern[nummern.length - 1],
    suche: (spalte, pruefung, ab = 1) => nummern.find((n) => n >= ab && pruefung(text(spalte, n))),
    stil: (spalte, zeile) => zeilen.get(zeile)?.zellen.get(spalte)?.stil
  };
}

const zelleXml = (ref, zelle, wert) => {
  const stil = zelle?.stil ? ` s="${zelle.stil}"` : "";
  if (wert === undefined) {
    return zelle.inhalt ? `<c r="${ref}"${stil}${zelle.attrs}>${zelle.inhalt}</c>` : `<c r="${ref}"${stil}/>`;
  }
  if (wert === null || wert === "") return `<c r="${ref}"${stil}/>`;
  if (typeof wert === "number") return `<c r="${ref}"${stil}><v>${wert}</v></c>`;
  if (typeof wert === "object") return `<c r="${ref}"${stil}><f>${escapeXml(wert.formel)}</f><v>${wert.wert}</v></c>`;
  return `<c r="${ref}"${stil} t="inlineStr"><is><t xml:space="preserve">${escapeXml(wert)}</t></is></c>`;
};

// plan: [{ vorlage, werte, umbruch }] – umbruch beginnt eine neue Druckseite.
function schreibeBlatt(blatt, plan) {
  const merges = [];
  const umbrueche = [];
  const zeilenXml = plan.map(({ vorlage, werte = {}, umbruch }, index) => {
    const nr = index + 1;
    if (umbruch) umbrueche.push(index);
    const zeile = blatt.zeilen.get(vorlage);
    if (!zeile) return "";
    for (const m of blatt.verbunden) {
      if (m.zeile === vorlage) merges.push(`${m.von}${nr}:${m.bis}${nr + m.hoehe}`);
    }
    const spalten = [...new Set([...zeile.zellen.keys(), ...Object.keys(werte)])].sort((a, b) => a.length - b.length || a.localeCompare(b));
    return `<row r="${nr}"${zeile.attrs}>${spalten.map((s) => zelleXml(`${s}${nr}`, zeile.zellen.get(s), werte[s])).join("")}</row>`;
  }).join("");

  let nach = blatt.xml.slice(blatt.ende)
    .replace(/<mergeCells\b[\s\S]*?<\/mergeCells>/, "")
    .replace(/<(rowBreaks)\b[\s\S]*?<\/\1>/, "");
  if (merges.length) {
    // Reihenfolge laut Format: nach sheetData und Schutz/Filter, vor allem Weiteren.
    nach = nach.replace("</sheetData>", `</sheetData><mergeCells count="${merges.length}">${merges.map((ref) => `<mergeCell ref="${ref}"/>`).join("")}</mergeCells>`);
  }
  if (umbrueche.length) {
    const breaks = `<rowBreaks count="${umbrueche.length}" manualBreakCount="${umbrueche.length}">${umbrueche.map((id) => `<brk id="${id}" max="16383" man="1"/>`).join("")}</rowBreaks>`;
    const anker = ["</headerFooter>", /<pageSetup\b[^>]*\/>/, /<pageMargins\b[^>]*\/>/].find((a) => (typeof a === "string" ? nach.includes(a) : a.test(nach)));
    if (!anker) throw new Error("Die Vorlage hat keine Druckeinstellungen.");
    nach = nach.replace(anker, (treffer) => treffer + breaks);
  }
  const vor = blatt.xml.slice(0, blatt.start)
    .replace(/<dimension\b[^>]*\/>/, `<dimension ref="A1:G${plan.length}"/>`)
    .replace(/ topLeftCell="[^"]*"/g, "")
    .replace(/<selection\b[^>]*\/>/g, "<selection activeCell=\"A1\" sqref=\"A1\"/>");
  return `${vor}<sheetData>${zeilenXml}${nach}`;
}

const fehlt = (was) => new Error(`In der Vorlage fehlt „${was}“. Bitte eine passende Vorlage hinterlegen.`);
const muss = (zeile, was) => {
  if (!zeile) throw fehlt(was);
  return zeile;
};
const beginntMit = (anfang) => (text) => text.toLowerCase().startsWith(anfang.toLowerCase());
const verbatim = (von, bis) => Array.from({ length: Math.max(0, bis - von + 1) }, (_, i) => ({ vorlage: von + i }));
const setze = (zeilen, vorlage, werte) =>
  zeilen.map((z) => (z.vorlage === vorlage ? { ...z, werte: { ...z.werte, ...werte } } : z));
// Unterschriftszeilen: Ort bleibt, das Datum wird aktualisiert; auf Wunsch ohne Unterschrift.
const fuss = (blatt, von, bis, { ausgestellt, unterschrift }) => verbatim(von, bis).map((z) => {
  const werte = {};
  let vorher = "";
  for (const [spalte, zelle] of blatt.zeilen.get(z.vorlage)?.zellen || []) {
    // Manche Vorlagen haben das Datum in einer eigenen Zelle neben „Ort, den“.
    if (/, den\s*$/.test(vorher) && /^\d{5}$/.test(zelle.text)) {
      werte[spalte] = toExcelDatum(`${ausgestellt.getFullYear()}-${ausgestellt.getMonth() + 1}-${ausgestellt.getDate()}`);
    }
    vorher = zelle.text;
    if (/, den \d{1,2}\.\d{1,2}\.\d{4}\s*$/.test(zelle.text)) {
      werte[spalte] = zelle.text.replace(/\d{1,2}\.\d{1,2}\.\d{4}\s*$/, formatDatum(ausgestellt));
    }
    if (!unterschrift && /\svm="/.test(zelle.attrs)) werte[spalte] = null;
  }
  return { ...z, werte };
});

export function planeAufmass(blatt, { standort, monat, einsaetze, nummer, ausgestellt, unterschrift }) {
  const k = getKondition(standort, monat);
  if (!k) throw new Error("Für diesen Monat ist kein Preisstand hinterlegt.");
  const { suche, text, stil } = blatt;
  const inB = (anfang, ab) => muss(suche("B", beginntMit(anfang), ab), anfang);
  const nrKopf = muss(suche("F", beginntMit("Aufmaß-Nr")), "Aufmaß-Nr.");
  const seiteKopf = muss(suche("G", beginntMit("Seite"), nrKopf), "Seite");
  const zeitraum = muss(suche("A", beginntMit("Leistungszeitraum")), "Leistungszeitraum");
  const bereitschaft = muss(suche("A", beginntMit("Pos")), "Pos.") + 1;
  const normal = inB("ArbKraft Winterdienst Normalstunde");
  const nrFolge = muss(suche("F", beginntMit("Aufmaß-Nr"), nrKopf + 1), "Aufmaß-Nr. auf Seite 2");
  const seiteFolge = muss(suche("G", beginntMit("Seite"), nrFolge), "Seite auf Seite 2");
  const pkw = inB("PKW/Kleinbus");
  const lkwKlein = inB("LKW bis");
  const lkwGross = inB("LKW über");
  const streugut = inB("Streugut");
  const klein = inB("Kleinmaterial");
  const unterschriftZeile = inB("Unterschrift Auftragnehmer", klein);
  const gesamt = (ab) => muss(suche("C", beginntMit("Gesamt"), ab), "Gesamt");
  // Leere Zeilen mit demselben Rahmen wie die erste sind die Plätze des Abschnitts.
  const plaetze = (erste) => Array.from({ length: gesamt(erste) - erste }, (_, i) => erste + i).filter((z) => stil("A", z) === stil("A", erste)).length;

  const liste = [...einsaetze].sort((a, b) => a.datum.localeCompare(b.datum));
  const preis = (feld, label) => {
    if (k[feld] === null) throw new Error(`Für „${label}“ ist kein Preis hinterlegt.`);
    return k[feld];
  };
  const posten = (vorlage, label, menge, datum, einzelpreis, erste) => ({
    vorlage,
    posten: { menge, einzelpreis },
    werte: { ...(erste ? {} : { A: null }), B: label, D: menge, E: datum, F: einzelpreis }
  });
  const leer = (vorlage) => ({ vorlage, werte: { A: null, B: null, D: null, E: null, F: null, G: null } });

  const abschnitt = (erste, eintraege, feld, label, menge, mitLeerzeilen, minimum = plaetze(erste)) => {
    // Hat ein Abschnitt nur eine Zeile, dient sie auch als Muster für weitere.
    const muster = minimum > 1 ? erste + 1 : erste;
    const zeilen = eintraege.map((e, i) =>
      posten(i === 0 ? erste : muster, label, menge(e), toExcelDatum(e.datum), preis(feld, label), i === 0));
    if (zeilen.length === 0) {
      zeilen.push({ vorlage: erste, posten: { menge: 0, einzelpreis: 0 }, werte: { D: null, E: null, ...(k[feld] === null ? {} : { F: k[feld] }) } });
    }
    const fuell = mitLeerzeilen ? Math.max(0, minimum - zeilen.length) : 0;
    for (let i = 0; i < fuell; i += 1) zeilen.push(leer(muster));
    zeilen[0].abschnitt = erste;
    return zeilen;
  };
  const summe = (erste, leerBeiNull = false) => ({ vorlage: gesamt(erste), summe: erste, leerBeiNull });
  const unveraendert = (vorlage) => ({ vorlage, posten: { menge: 0 }, werte: { D: null, E: null } });

  const baue = (mitLeerzeilen) => {
    const stunden = (e) => Number(e.stunden) || 0;
    const mitStunden = liste.filter((e) => stunden(e) > 0);
    const fluss = [];
    for (const { id, label, preis: feld } of STUNDENARTEN) {
      const bezeichnung = `ArbKraft Winterdienst ${label}`;
      const erste = inB(bezeichnung);
      fluss.push(...abschnitt(erste, mitStunden.filter((e) => getStundenart(e) === id), feld, bezeichnung, stunden, mitLeerzeilen, id === "feiertag" ? 1 : undefined));
      // Bei Feiertagen hat die Vorlage keine Summenzeile.
      if (id !== "feiertag") fluss.push(summe(erste, id === "nacht"));
    }
    const kopfPkw = verbatim(pkw - 3, pkw - 1);
    kopfPkw[0].zusammen = 4;
    fluss.push(...kopfPkw, ...abschnitt(pkw, mitStunden, "satzFahrzeug", text("B", pkw), stunden, mitLeerzeilen), summe(pkw));
    fluss.push(unveraendert(lkwKlein), unveraendert(lkwGross));
    // Streugut und Unterschriften bleiben zusammen, normalerweise auf einer eigenen Seite.
    const letzterTeil = [...verbatim(streugut - 2, streugut - 1), ...abschnitt(streugut, liste.filter((e) => Number(e.salz) > 0), "satzSalz", text("B", streugut), (e) => Number(e.salz), mitLeerzeilen), summe(streugut), unveraendert(klein)];
    const ende = fuss(blatt, klein + 1, muss(suche("B", (t) => /, den \d/.test(t), unterschriftZeile), "Ort und Datum unter der Unterschrift"), { ausgestellt, unterschrift });
    ende[0].zusammen = ende.length;
    letzterTeil[0].zusammen = Math.min(letzterTeil.length + ende.length + 1, ZEILEN_JE_SEITE.aufmass);
    letzterTeil[0].abstand = pkw - 3;
    fluss.push(...letzterTeil, ...ende);

    // Kopfzeilen der Folgeseiten samt Leerzeilen bis zur Tabelle.
    let kopfEnde = seiteFolge;
    while (kopfEnde - seiteFolge < 2 && !["A", "B", "C", "D"].some((s) => text(s, kopfEnde + 1)) && stil("A", kopfEnde + 1) !== stil("A", normal)) kopfEnde += 1;

    let plan = setze(verbatim(1, normal - 1), nrKopf, { G: nummer });
    plan = setze(plan, zeitraum, { C: toExcelDatum(`${monat}-01`) });
    plan = setze(plan, bereitschaft, { D: 1, E: toExcelDatum(`${monat}-01`), F: preis("bereitschaft", "Bereitschaftspauschale") });
    plan.find((z) => z.vorlage === bereitschaft).posten = { menge: 1, einzelpreis: k.bereitschaft };
    plan.find((z) => z.vorlage === seiteKopf).seite = 1;
    let seite = 1;
    let belegt = plan.length;
    for (const zeile of fluss) {
      if (belegt + (zeile.zusammen || 1) > ZEILEN_JE_SEITE.aufmass) {
        seite += 1;
        const kopf = verbatim(nrFolge, kopfEnde);
        kopf[0].umbruch = true;
        kopf.find((z) => z.vorlage === seiteFolge).seite = seite;
        plan.push(...kopf);
        belegt = kopf.length;
      } else if (zeile.abstand) {
        plan.push({ vorlage: zeile.abstand });
        belegt += 1;
      }
      plan.push(zeile);
      belegt += 1;
    }
    return { plan, seiten: seite };
  };

  let ergebnis = baue(true);
  if (ergebnis.seiten > 3) ergebnis = baue(false);

  const anfaenge = new Map();
  return ergebnis.plan.map((zeile, index) => {
    const nr = index + 1;
    const werte = { ...zeile.werte };
    if (zeile.seite) werte.G = `Seite ${zeile.seite}/${ergebnis.seiten}`;
    // Nummer auf Folgeseiten als Text, damit jede Seite auch ohne Neuberechnung stimmt.
    if (zeile.umbruch) werte.G = nummer;
    if (zeile.abschnitt) anfaenge.set(zeile.abschnitt, nr);
    if (zeile.posten) {
      werte.G = { formel: `D${nr}*F${nr}`, wert: runde(zeile.posten.menge * (zeile.posten.einzelpreis || 0)) };
    }
    if (zeile.summe) {
      const von = anfaenge.get(zeile.summe);
      const menge = ergebnis.plan.slice(von - 1, index).reduce((wert, z) => wert + (z.posten?.menge || 0), 0);
      werte.D = zeile.leerBeiNull && !menge ? null : { formel: `SUM(D${von}:D${nr - 1})`, wert: runde(menge) };
    }
    return { vorlage: zeile.vorlage, werte, umbruch: zeile.umbruch };
  });
}

// Das erste Umspannwerk des Standorts erscheint mit einzelnen Einsätzen, jedes weitere
// wie in der Vorlage als eigener Block darunter.
export function planeStundenzettel(blatt, { standort, monat, einsaetze, ausgestellt, unterschrift }) {
  const { suche, text } = blatt;
  const kopf = muss(suche("A", (t) => t === "Datum"), "Datum");
  const monatZeile = muss(suche("A", beginntMit("Monat")), "Monat");
  // Ein Dreierblock der Vorlage (Arbeitskraft, Bagger, Salz) dient als Muster.
  const block = muss(suche("B", beginntMit("Arbtskrft"), kopf + 1), "Arbtskrft./Monteur");
  if (!beginntMit("Hydr")(text("B", block + 1)) || !beginntMit("Streusalz")(text("B", block + 2))) throw fehlt("Hydr. Mobil-Bagger / Streusalz");
  const unterschriftZeile = muss(suche("A", beginntMit("Unterschrift"), block), "Unterschrift Auftraggeber");

  const dreier = ({ datum, beginn, ende, stunden, bagger, salz }) => [
    {
      vorlage: block,
      zusammen: 3,
      werte: {
        A: datum ? toExcelDatum(datum) : null,
        C: beginn === null ? null : beginn / 1440,
        D: ende === null ? null : ende / 1440,
        E: null,
        F: "x",
        G: stunden ? `${zahlText(stunden)} Std.` : null
      }
    },
    { vorlage: block + 1, werte: { A: null, G: bagger ? `${zahlText(bagger)} Std.` : null } },
    { vorlage: block + 2, werte: { A: null, G: salz ? `${zahlText(salz)} SK` : null } }
  ];
  const zusammenfassen = (liste) => {
    const zeiten = (feld) => liste.map((e) => getMinuten(e[feld])).filter((wert) => wert !== null);
    const summe = (wert) => runde(liste.reduce((s, e) => s + (Number(wert(e)) || 0), 0));
    const beginn = zeiten("beginn");
    const ende = zeiten("ende");
    return {
      datum: liste[0].datum,
      beginn: beginn.length ? Math.min(...beginn) : null,
      ende: ende.length ? Math.max(...ende) : null,
      stunden: summe(getArbeitsstunden),
      bagger: summe((e) => e.baggerStunden),
      salz: summe((e) => e.salz)
    };
  };
  const leer = () => ({ vorlage: block + 1, werte: { A: null, B: null, C: null, D: null, E: null, F: null, G: null } });

  const alle = einsaetze.filter((e) => e.standort === standort.id).sort((a, b) => a.datum.localeCompare(b.datum));
  const [haupt = "", ...weitere] = normalizeObjekte(standort.objekte);
  const objektVon = (e) => e.objekt || haupt;
  // Inzwischen umbenannte Umspannwerke behalten ihren Block, damit kein Einsatz fehlt.
  const bloecke = [...new Set([...weitere, ...alle.map(objektVon)])].filter((objekt) => objekt !== haupt);

  const inhalt = alle.filter((e) => objektVon(e) === haupt).flatMap((e) => dreier(zusammenfassen([e])));
  if (inhalt.length === 0) inhalt.push(leer(), leer(), leer());
  for (const objekt of bloecke) {
    const liste = alle.filter((e) => objektVon(e) === objekt);
    if (liste.length === 0) continue;
    const titel = muss(suche("A", beginntMit("Umspannwerke"), kopf), "Umspannwerke");
    inhalt.push({ vorlage: titel, zusammen: 4, werte: { B: objekt } });
    const tage = [...new Set(liste.map((e) => e.datum))];
    for (const tag of tage) {
      const daten = zusammenfassen(liste.filter((e) => e.datum === tag));
      // Bei nur einem Einsatz bleibt das Datum wie in der Vorlage leer.
      inhalt.push(...dreier({ ...daten, datum: tage.length > 1 ? tag : "" }));
    }
  }
  inhalt.push(leer());

  const ende = fuss(blatt, unterschriftZeile - 2, blatt.letzte, { ausgestellt, unterschrift });
  ende[0].zusammen = ende.length;
  return aufSeiten([...setze(verbatim(1, kopf), monatZeile, { C: toExcelDatum(`${monat}-01`) }), ...inhalt, ...ende]);
}

// Eine Zeile je Tag mit Anzahl der Einsätze.
export function planeBetriebsstelle(blatt, { standort, monat, einsaetze, ausgestellt, unterschrift }) {
  const { suche, text } = blatt;
  const kopf = muss(suche("B", beginntMit("Anzahl Einsätze")), "Anzahl Einsätze");
  const objekt = muss(suche("A", beginntMit("Objekt")), "Objekt");
  const monatZeile = muss(suche("A", beginntMit("Monat")), "Monat");
  const unterschriftZeile = muss(suche("A", beginntMit("Unterschrift"), kopf), "Unterschrift Auftraggeber");
  if (unterschriftZeile <= kopf + 1) throw fehlt("Zeile mit einem Einsatz");

  const liste = einsaetze.filter((e) => e.standort === standort.id);
  const inhalt = [...new Set(liste.map((e) => e.datum))].sort().map((datum) => {
    const tag = liste.filter((e) => e.datum === datum);
    const kreuz = (leistung) => (tag.some((e) => e.leistung === leistung) ? "x" : null);
    return { vorlage: kopf + 1, werte: { A: toExcelDatum(datum), B: tag.length, C: kreuz("streuen"), D: kreuz("raeumen_streuen") } };
  });
  const ende = fuss(blatt, unterschriftZeile - 1, blatt.letzte, { ausgestellt, unterschrift });
  ende[0].zusammen = ende.length;

  let anfang = setze(verbatim(1, kopf), monatZeile, { B: toExcelDatum(`${monat}-01`) });
  // Die Bezeichnung der Vorlage bleibt, solange sie zum Standort passt.
  const name = text("B", objekt);
  if (!name || !beginntMit(name)(standort.name)) anfang = setze(anfang, objekt, { B: standort.name });
  return aufSeiten([...anfang, ...inhalt, ...ende]);
}

function aufSeiten(zeilen) {
  const plan = [];
  let belegt = 0;
  for (const zeile of zeilen) {
    const umbruch = belegt + (zeile.zusammen || 1) > ZEILEN_JE_SEITE.stundenzettel;
    if (umbruch) belegt = 0;
    plan.push({ vorlage: zeile.vorlage, werte: zeile.werte, umbruch });
    belegt += 1;
  }
  return plan;
}

const PLANER = { aufmass: planeAufmass, stundenzettel: planeStundenzettel, betriebsstelle: planeBetriebsstelle };

// Je nach Auslieferung liegt der ZIP-Teil der Bibliothek direkt oder unter "default".
const getCfb = (XLSX) => XLSX.CFB || XLSX.default.CFB;

function oeffneVorlage(CFB, bytes) {
  let paket;
  try { paket = CFB.read(bytes, { type: "array" }); } catch { throw new Error("Die Vorlage ist keine gültige Excel-Datei (.xlsx)."); }
  const lies = (pfad) => {
    const datei = CFB.find(paket, `/${pfad}`);
    return datei?.content ? new TextDecoder().decode(Uint8Array.from(datei.content)) : null;
  };
  const xml = lies(BLATT);
  if (!xml) throw new Error("Die Vorlage ist keine gültige Excel-Datei (.xlsx).");
  return { paket, lies, blatt: liesBlatt(xml, lies("xl/sharedStrings.xml") || "") };
}

// daten: siehe planeAufmass/planeStundenzettel. Ergibt die fertige Datei als Uint8Array.
export function erstelleNachweis(XLSX, typ, vorlage, daten) {
  const CFB = getCfb(XLSX);
  const { paket, lies, blatt } = oeffneVorlage(CFB, vorlage);
  const schreibe = (pfad, text) => {
    const datei = CFB.find(paket, `/${pfad}`);
    datei.content = new TextEncoder().encode(text);
    datei.size = datei.content.length;
  };
  const jahr = getSaisonStart(new Date(Number(daten.monat.slice(0, 4)), Number(daten.monat.slice(5)) - 1, 1));
  schreibe(BLATT, schreibeBlatt(blatt, PLANER[typ](blatt, daten))
    .replace(/<oddHeader>[\s\S]*?<\/oddHeader>/, (kopf) => kopf.replace(/\d{4}\/\d{4}/, `${jahr}/${jahr + 1}`)));

  // Die Berechnungsreihenfolge verweist auf alte Zellen; Excel legt sie selbst neu an.
  const arbeitsmappe = lies("xl/workbook.xml")
    .replace(/<mc:AlternateContent\b[\s\S]*?<\/mc:AlternateContent>/, "")
    .replace(/<calcPr\b([^>]*?)\/>/, (_, attrs) => `<calcPr${attrs.replace(/\sfullCalcOnLoad="[^"]*"/, "")} fullCalcOnLoad="1"/>`);
  schreibe("xl/workbook.xml", arbeitsmappe);
  if (lies("xl/calcChain.xml")) {
    CFB.utils.cfb_del(paket, "/xl/calcChain.xml");
    schreibe("[Content_Types].xml", lies("[Content_Types].xml").replace(/<Override\b[^>]*calcChain[^>]*\/>/, ""));
    schreibe("xl/_rels/workbook.xml.rels", lies("xl/_rels/workbook.xml.rels").replace(/<Relationship\b[^>]*calcChain[^>]*\/>/, ""));
  }
  return Uint8Array.from(CFB.write(paket, { type: "array", fileType: "zip", compression: true }));
}

// Probelauf beim Hinterlegen, damit eine unpassende Vorlage sofort auffällt.
export function pruefeVorlage(XLSX, typ, bytes) {
  const art = { aufmass: "aufmass", stundenzettel: "umspannwerk", betriebsstelle: "einsatz" }[typ];
  const probe = { id: "p", name: "Probe", art, objekte: typ === "stundenzettel" ? ["A", "B"] : [], konditionen: [{ bereitschaft: 1, satzNormal: 1, satzFahrzeug: 1, satzSalz: 1 }] };
  erstelleNachweis(XLSX, typ, bytes, {
    standort: probe,
    monat: "2026-12",
    einsaetze: ["", "B"].map((objekt) => ({ standort: "p", objekt, datum: "2026-12-01", leistung: "streuen", stunden: 1, salz: 1 })),
    nummer: "1",
    ausgestellt: new Date(),
    unterschrift: true
  });
}

export const getDateiname = (typ, standort, monat) => {
  const [jahr, m] = monat.split("-").map(Number);
  const name = `${VORLAGEN.find((v) => v.typ === typ).label} Winterdienst ${standort.name} ${new Date(jahr, m - 1, 1).toLocaleDateString("de-DE", { month: "long" })} ${jahr}`;
  return `${name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-").replace(/\s+/g, " ").slice(0, 150)}.xlsx`;
};
