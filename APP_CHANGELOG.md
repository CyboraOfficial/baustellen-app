# Änderungen der Baustellen-App

## Unveröffentlicht

## 1.6.7

- Winterdienst: Neuer Tab in den Einstellungen mit allen Standorten und Status je Monat (November bis April), Einsätzen, automatischer Abrechnung nach hinterlegten Preisen und Excel-Export. Der Zugriff wird unter „Admin“ je Rolle freigeschaltet; anfangs sehen ihn nur Admins.
- Winterdienst: Aufmaß und Stundenzettel (Umspannwerke und Betriebsstellen) lassen sich je Monat fertig ausgefüllt als Excel-Datei exportieren. Grundlage ist die eigene, einmal hinterlegte Excel-Vorlage. Samstage, Sonntage und Feiertage werden beim Aufmaß automatisch der passenden Stundenart zugeordnet.
- Winterdienst: Admins können Standorte löschen.
- Winterdienst: Umspannwerke lassen sich auf dem Stundenzettel zu einem Block zusammenfassen; dem Kunden wird auch die Arbeitskraft nach Stunden berechnet.
- Meldungen erscheinen jetzt vor dem Einstellungsfenster und werden nicht mehr verdeckt.

## 1.6.6

- Protokoll: Zeigt jetzt genau, was geändert wurde (z. B. „Mast 3 · Aktion: Montage ➔ Tausch“). Änderungen eines Nutzers innerhalb kurzer Zeit werden zu einem Eintrag zusammengefasst, Details lassen sich aufklappen. Werte werden vollständig und ungekürzt gespeichert. Bestehende Protokolle werden dabei automatisch zusammengefasst, ohne Vorgänge zu löschen. Das Protokoll darf jetzt bis zu 20 MB groß werden statt 1 MB.
- Protokoll: Einträge können nachträglich nicht mehr gelöscht oder verändert werden; Name und Uhrzeit setzt der Server. Arbeiten mehrere Personen gleichzeitig an einer Baustelle, geht kein Eintrag mehr verloren. Neue Baustellen beginnen mit dem Eintrag „Baustelle angelegt“.
- Protokoll: Der .txt-Export funktioniert wieder. In der Desktop-App wird die Datei im eingestellten Standard-Downloadordner gespeichert, und der Speicherort wird angezeigt.

## 1.6.5

- Suche: ESC schließt eine über die Suche geöffnete Baustelle zuerst und behält den Suchbegriff; erst das nächste ESC leert die Suche.
- ESC schließt jetzt auch Einstellungen, Bauzeitenplan, Benachrichtigungen und die Popups der Nachkalkulation. Offene Unterfenster und Dropdowns werden dabei zuerst geschlossen.
- Aufmaß: „Kabel verlegen Mast“ wird nur noch automatisch vorbelegt, wenn auch Kabel im Graben verlegt wird.
- Nachkalkulation: LK-/SiKa-Tausch zählt nicht mehr als Mast-Montage, und Demontagen werden nicht mehr als Montagen gezählt.
- Nachkalkulation: Neue Ansicht „Masten-Ziel“ mit Soll/Ist je Monat, Verzug, noch zu stellenden Masten und nötigen Masten pro Arbeitstag bis Jahresende. Arbeitstage werden mit Feiertagen aus dem Internet berechnet (offline lokal). Das Ziel je Jahr stellen Admins unter „Admin“ → „Masten-Ziel“ ein.

## 1.6.4

## 1.6.3

## 1.6.2

- Bauzeitenplan: Einplanungen lassen sich an beiden Seiten über die ganze Balkenhöhe verlängern und verkürzen (links der Start, rechts das Ende), auch per Touch.
- Bauzeitenplan (nur Ansicht): Ziehgriffe und Löschen-✕ werden nicht mehr angezeigt, und auf Touchgeräten lässt sich auch über Balken scrollen.
- Bauzeitenplan: Der Hinweis „x geplant“ bei Baustellen mit langem Namen wird wieder als kompaktes Etikett angezeigt und nicht mehr in die Höhe gezogen.
- Aufmaß: Bei Anfahrschäden ist der Schalter „Anfahrtspositionen abrechnen“ wieder da, mit dem LV-1.2.20 und LV-1.2.30 in der Abrechnung ein- oder ausgeblendet werden.
- Sicherheit: Nutzer, die nur zugewiesene Baustellen sehen, können im Bauzeitenplan auch über den Server nur noch Einträge der eigenen Truppen anlegen, ändern und löschen und nur bereits für sie sichtbare Baustellen einplanen.
- Sicherheit: Gesperrte Konten verlieren sofort den Zugriff, nicht erst nach Ablauf der Anmeldung.
- Sicherheit: Bearbeitungsrechte pro Reiter gelten jetzt auch auf dem Server – mit z. B. nur Masten-Rechten lassen sich keine Allgemein-, Aufmaß- oder Dateifelder mehr ändern, und eingeschränkte Nutzer können nur sichtbare Baustellen bearbeiten.
- Sicherheit: Eingeschränkte Nutzer ohne Truppe sehen keine geplanten Baustellen anderer Truppen mehr.
- Aufmaß: Der Bereich „Nachkalkulation“ wird nur noch mit dem Recht „Nachkalkulation“ angezeigt und gespeichert.
- PDF-Vorschau auf pdf.js 4 aktualisiert.
- Desktop-App: Nach dem Neuladen zeigt das Update-Banner wieder die richtige App-Version statt „1.0.2“.
- Baustellenübersicht: Das ✕ zum Leeren der Suche sitzt wieder mittig in der Suchleiste.
- Baustellenübersicht: Nach „← Zurück“ aus den Reitern Aufmaß, Abrechnung oder Dateien wird die Übersicht nicht mehr breit angezeigt.
- Dateien: In den Einstellungen lässt sich ein eigener Standard-Ordner für Uploads festlegen, der statt „Ohne Ordner“ vorausgewählt ist.

## 1.6.1

- Sicherheit: PDF-Vorschau gegen präparierte PDF-Dateien abgesichert; „Im Browser öffnen“ zeigt HTML-, SVG- und ähnliche Dateien nur noch als Text an.
- Sicherheit (Desktop-App): ungenutzte Datei- und Systemfunktionen entfernt, fremde Seiten und Fenster werden nicht mehr in der App geöffnet.
- In den Einstellungen lässt sich festlegen, wie viel Speicher die Handy-App (PWA) offline für Dateien nutzen darf (in MB, 0 = keine Dateien). Darunter steht, wie viel belegt ist und welcher Baustellen-Stand offline gespeichert ist.
- Offline werden standardmäßig nur laufende Baustellen gespeichert (ohne Proforma und Abgerechnet); welche Status offline gespeichert werden, lässt sich in den Einstellungen selbst auswählen.
- Erlaubt der Browser das Speichern für die Seite nicht (z. B. Firefox ohne Speicher-Berechtigung), weist die App jetzt darauf hin, statt offline ohne Baustellen zu starten.

## 1.6.0

- Projektdateien werden vom Server nur noch mit Anmeldung und passender Sicherheitsstufe (Datei und Ordner) ausgeliefert.
- Sicherheitsstufen und Ordner von Dateien über der eigenen Stufe lassen sich nicht mehr ändern; solche Dateien können auch nicht gelöscht werden.
- Die Handy-App (PWA) startet auch ohne Internet: Sichtbare Baustellen und deren freigegebene Dateien werden auf dem Gerät gespeichert und lassen sich offline lesen. Offline ist Bearbeiten gesperrt, ein Hinweis zeigt den Datenstand; beim Abmelden werden die Offline-Daten gelöscht.

## 1.5.9

- Formatierung von Text angepasst

## 1.5.8

- Die Scrollleiste im Einstellungsdialog ist ausgeblendet; der Inhalt bleibt scrollbar.
- Die Balken der monatlichen Stundenübersicht zeigen Stunden mit zwei Nachkommastellen und Dezimalpunkt an.
- Monats- und Jahresdifferenzen der Nachkalkulation sind abrufbar; je Zeitraum stehen Maximum und Minimum übereinander, die Jahresübersicht ignoriert den Datumsfilter. Klicks zeigen die zugehörigen Baustellen; Excel enthält Projekt-, Monats- und Jahresdifferenzen.
- Baustellen-Detailübersichten der Nachkalkulation zeigen zusätzlich die Differenz zum Maximum-Zielwert.
- Die Zeitraum-Schaltflächen der Nachkalkulation haben eine dezente neutrale Hover-Hervorhebung.
- Die Netto- und Zielangaben in der Differenzübersicht sind jetzt so groß wie die zugehörigen Maximum-/Minimum-Zeilen.
- Die Aufmaß-Beschriftungen und Positionsüberschriften kommen ohne Emojis aus.
- Proforma- und Status-Erinnerungen lassen sich in den persönlichen Einstellungen getrennt ein- und ausschalten.
- Die Schaltfläche zum Entfernen einer Grabenoberfläche zeigt ein X.
- Die Eingaben für eine Grabenoberfläche stehen nebeneinander in einer Zeile.
- Grabenoberflächen unterscheiden zwischen Platten / Pflaster, Asphalt Fahrbahn und Asphalt Gehweg; bisheriger Asphalt wird als Fahrbahn übernommen.
- Die Beschriftung „Oberfläche:“ ist ohne Emoji mittig zum Select ausgerichtet.
- Bei Montage werden Gräben über 25 m und ihre zugeordneten Oberflächen vollständig unter ERW statt ANS abgerechnet.
- „Kabel verlegen Graben“ wird je Mast wie der Graben bis einschließlich 25 m unter ANS und darüber unter ERW abgerechnet.
- Bei „Netzanschluss >1m“ wird im leeren Feld „Kabel verlegen Mast“ ein Vorschlag von 1,5 m je Anschluss eingetragen.
- Bei Montage lassen sich Kabelmaterial, Kabel verlegen und Muffenmontage getrennt für ERW erfassen und auswerten. Abhängige Aufmaßwerte werden beim Ausblenden nach Bestätigung gelöscht.
- Die Müller-Abrechnung zeigt ANS, ÄND, ABR und ERW als eigene Abschnitte mit Positionen in Westnetz-LV-Reihenfolge; Positionstitel enthalten keine Auftragskürzel mehr und blaue Summen keine Einheit. Zul.-Einsand-Mengen werden aus Graben- und Montagegrubenpositionen abgeleitet; übrige Positionen bleiben separat sichtbar.
- Die HSW-Abrechnung zeigt zugeordnete Positionen in der Reihenfolge und mit den Bezeichnungen der LV-Vorlage; Positionen ohne eindeutiges Aufmaßfeld werden separat aufgeführt.
- Das Aufmaßfeld „Ausleger tauschen“ wird nicht mehr angeboten oder abgerechnet.

## 1.5.7

- Im Untermenü bei Montage, Tausch und Demontage lassen sich LK- und SiKa-Mengen für Montage, Demontage und Tausch erfassen.

## 1.5.6

- Bei Montage, Demontage, Tausch und LK-/SiKa-Tausch gibt es ein eigenes Aufmaß-Dropdown mit zusätzlichen Feldern für Ausleger und Steckdosenanschlüsse.

## 1.5.5

- Im Aufmaß lassen sich weitere Masten über die bekannte Anlagemaske hinzufügen; gemeinsame Mastdaten werden zum Masten-Tab übernommen und die Hinzufügen-Karte ist grün markiert.
- Die Abstände zwischen Aufmaß-Mastkarten, Hinzufügen-Schaltfläche und Nachkalkulation sind vereinheitlicht; das quadratische Mastnummer-Badge und die Aktionsauswahl sind gleich hoch und passend beschriftet, die Löschen-Schaltfläche zeigt ein X.
- Mastkarten, Mastnummer-Badges und die Aktionsstatistik kennzeichnen Montage blau, Demontage rot, Tausch lila und LK-/SiKa-Tausch gelb.
- Das gelbe Untermenü bei LK-/SiKa-Tausch zeigt seine Felder unter der Überschrift an.
- Die LK- und SiKa-Feldbeschriftungen im gelben Aufmaß-Untermenü sind weiß.
- Die separate Überschrift „LK / SiKa Tausch“ vor den zugehörigen Feldern wurde entfernt.
- Der Schalter für den automatischen Mindestansatz bei kurzen ANS-Anschlüssen wurde entfernt.
- Die Aktionsauswahl zeigt „LK / SiKa Tausch“ vollständig an.
- Die Felder im Aufmaß-Mastkopf bleiben in einer Zeile, zeigen ihre Bezeichnungen vollständig an, sind gleich hoch und benötigen keinen horizontalen Bildlauf.
- Die Schaltfläche zum vollständigen Neuladen des Aufmaßes zeigt ein monochromes Rotationssymbol.
- Die Tabs im Seitenkopf sind kompakter, damit mehr Platz für den Aufmaßbereich bleibt.
- Die Navigationsbuttons im Seitenkopf sind in Übersicht und Baustellenansicht gleich groß und oben gleich ausgerichtet.

## 1.5.4

- Rollen und Truppen werden über Pop-ups im Benutzerbereich verwaltet; Rollen lassen sich direkt in der Sicherheitsstufenliste sortieren und löschen.
- Die Dateiordner-Verwaltung ist als Pop-up im Admin-Bereich erreichbar; der bisherige Tab „Benutzer“ heißt nun „Admin“.
- Buttons, Dropdowns und weitere Bedienelemente zeigen kurze, einheitliche Tooltips nach kurzem Hover; Mausklicks blenden sie nicht unmittelbar ein.
- Tooltips lassen sich in den privaten Einstellungen benutzerspezifisch ein- und ausschalten und werden geräteübergreifend synchronisiert.
- Der Login-Bildschirm zeigt App-Tipps, die alle 30 Sekunden wechseln und sich mit Pfeilen durchblättern lassen.
- Beim An- und Abmelden werden geöffnete Dialoge und Pop-ups geschlossen; persönliche Einstellungen bleiben erhalten.
- Die Boden-Rakete für Schutzrohre bis d90 kann in Metern für ANS, ÄND und ABR erfasst werden.
- Die Aufmaß-Felder in den Bereichen ANS, ÄND und ABR zeigen diese Kürzel nicht mehr in ihren Bezeichnungen.

## 1.5.3

- Der Changelog kann jederzeit in den Einstellungen geöffnet werden.
- Neue Benutzer werden über einen kompakten Dialog mit Rollenwahl angelegt.
- Im Changelog ist zunächst nur die neueste Version aufgeklappt.

## 1.5.2

- Nach einem Update zeigt ein Hinweis die Änderungen seit der zuletzt bestätigten Version.
- Der bestätigte Stand wird über das Benutzerkonto zwischen Geräten synchronisiert.

## 1.5.1

- Passwörter können zurückgesetzt und geändert werden.
- Dateiordner werden standardmäßig aufgeklappt angezeigt.
- Das Erscheinungsbild der Oberfläche wurde vereinheitlicht.

## 1.5.0

- Benutzerkonten können freigegeben und über Rollen und Berechtigungen verwaltet werden.
- Ein Dunkelmodus und Sicherheitseinstellungen für Dateien wurden ergänzt.
- Projektvorlagen berücksichtigen LK-/SiKa-Tausch und geplante Leuchten.
- Kabel- und Muffenmengen werden im Aufmaß nach Vorgang aufgeschlüsselt angezeigt.
- Projektnotizen werden auf den Projektkarten angezeigt.

## 1.4.14

- Fehlermeldungen beim Datei-Upload zeigen abgelehnte Dateien verständlicher an.
- Die Dateigrenzen für Projekte wurden angepasst.

## 1.4.13

- Die Zuordnung und Synchronisierung von Benutzereinstellungen wurde verbessert.

## 1.4.12

- Die Synchronisierung von Einstellungen berücksichtigt gelöschte Datensätze zuverlässiger.

## 1.4.11

- Die serverseitige Grundlage für geräteübergreifende Benutzereinstellungen wurde ergänzt.
- Das Deployment von PocketBase-Migrationen wurde angepasst.

## 1.4.10

- Das Deployment berücksichtigt PocketBase-Migrationen.

## 1.4.9

- Erledigte Benachrichtigungen werden gespeichert und geräteübergreifend synchronisiert.
- Die Dateivorschau wird bei Bedarf geladen; Hinweise werden zuverlässiger ausgeblendet.
- Der Wechsel zwischen Projektstatus wurde verbessert.

## 1.4.8

- Die Einstellungen enthalten Bereiche für allgemeine Einstellungen und Nachkalkulation.
- Der Bauzeitenplan bietet Ansichtsoptionen, Größenänderung der Zeilen, Kalenderzoom und eine Heute-Funktion.
- Die Bündelung von Kartenmarkierungen kann ein- und ausgeschaltet werden.
- Dateikomprimierung und Statuswechsel wurden verbessert.

## 1.4.7

- Datumsfilter starten standardmäßig am Jahresanfang und enden am aktuellen Tag.

## 1.4.6

- Zahleneingaben im Aufmaß werden geprüft und bereinigt.

## 1.4.5

- Projektdateien können umbenannt werden.
- Projektstatus, Aufmaßübersicht und Benachrichtigungen wurden überarbeitet.
- Die Dateivorschau verhindert unnötige Aktualisierungen der Ansicht.

## 1.4.4

- Der Build für Windows-Releases wurde angepasst.

## 1.4.3

- Eine Dateivorschau wurde ergänzt.
- Weitere Felder für Kabelanschlüsse und die Erkennung deutscher Datumsangaben wurden ergänzt.

## 1.4.2

- Der Bauzeitenplan bietet eine Suche und Filter für Projekttypen.
- Restarbeitstage und Überbuchungen werden bei der Planung berücksichtigt.
- Weitere Projektstatus einschließlich „Geplant“ und nicht abgerechneter Status wurden ergänzt.
- Die Erfassung von Demontage-Mengen wurde angepasst.

## 1.4.1

- Im Bauzeitenplan können mehrere BZP-Status gefiltert werden.

## 1.4.0

- Ein Bauzeitenplan mit Kolonnenverwaltung und Terminplanung wurde ergänzt.
- Die Anmeldung wird beim Start erneuert.

## 1.3.7

- Der Projektstatus „Proforma WN weggeschickt“ wurde ergänzt.
- Oberflächen für Gräben und Montagegruben können differenzierter erfasst werden.
- Müller-Sonderpositionen wurden ergänzt.

## 1.3.6

- Die Darstellung der Kartenmarkierungen wurde angepasst.

## 1.3.5

- Die Symbole und das Erscheinungsbild der Kartenmarkierungen wurden überarbeitet.

## 1.3.4

- Montagegruben werden bei der Berechnung von Oberflächen berücksichtigt.

## 1.3.3

- Oberflächenberechnungen und die Berechnung des durchschnittlichen Stundensatzes wurden verbessert.
- Die Abrechnung berücksichtigt abrechenbare Mehrmengen.

## 1.3.2

- Beim Auftragsexport können mehrere Filterwerte ausgewählt werden.

## 1.3.1

- Als Standardoberfläche wird Gras statt Platten verwendet.

## 1.3.0

- Eine Heatmap mit Einstellungen für die Kartenansicht wurde ergänzt.
- Projektstatus und Projekttypen können mit Mehrfachauswahl gefiltert werden.
- Im Aufmaß wurden Flächenberechnung und Eingabefelder erweitert; für Netzanschlüsse unter einem Meter gibt es einen Mindestansatz.
- Mastpositionen und zugehörige Aktionen wurden ergänzt.

## 1.2.9

- Die Erfassung und Abrechnung von Netzanschlüssen wurde angepasst.
- Oberflächenpositionen enthalten zusätzliche Maßangaben.

## 1.2.8

- Die Berücksichtigung von Montage- und Grabenoberflächen in der Abrechnung wurde überarbeitet.

## 1.2.7

- Ein vorheriger Sicherungsstand der Anwendung wurde wiederhergestellt.

## 1.2.6

- Die Dateiverschlüsselung wurde korrigiert.

## 1.2.5

- Die Verwaltung des Verschlüsselungspassworts und der Zugriff auf geschützte Dateien wurden verbessert.

## 1.2.4

- Die Aktion LK-/SiKa-Tausch und zugehörige Projektfelder wurden ergänzt.
- Positionen für Gefahr im Verzug sowie Mitarbeiter und Geräte wurden ergänzt.
- Eine geschätzte Dauer wird berechnet; die Statistik und Mastbezeichnungen wurden überarbeitet.
- Dateiverschlüsselung und eine Migration bestehender Dateien wurden ergänzt.

## 1.2.3

- Subkosten werden in der Nachkalkulation berücksichtigt.

## 1.2.2

- Projekttypen werden für Filter und Nachkalkulation vereinheitlicht.

## 1.2.1

- Proforma-Rechnungen können nachverfolgt werden; Erinnerungen wurden ergänzt.
- Erinnerungen werden nach dem Laden der Projekte geprüft.

## 1.2.0

- Änderungen werden automatisch gespeichert.
- Die Berechnung von Muffen und die Auswahl von Oberflächen wurden angepasst.
- Projektfilter und die gemeinsame Erfassung von Masten wurden verbessert.

## 1.1.11

- Transporte können bei der Projektanlage erfasst werden.

## 1.1.10

- Der Standardwert des Statusfilters wurde angepasst.

## 1.1.9

- Der Statusfilter und das Verschieben von Projektkarten wurden verbessert.

## 1.1.8

- Montagegruben werden bei der Oberflächenberechnung als Stück statt als Fläche gezählt.

## 1.1.7

- Projektauswahl und Layout der Detailansicht wurden verbessert.

## 1.1.6

- Ein Abrechnungsbereich mit detaillierter Übersicht wurde ergänzt.
- Aufmaß und Seitenleiste wurden überarbeitet; Standardwerte für Mastdaten und Oberflächen wurden angepasst.
- Bei der Demontage wurde die Möglichkeit zum Hinzufügen korrigiert.

## 1.1.5

- Die Felder AB HSW, AB Müller und PGK werden bereits beim Anlegen eines Projekts gespeichert.

## 1.1.4

- AB HSW und AB Müller werden in getrennten Feldern erfasst.
- Die Installation von Updates wurde angepasst.

## 1.1.3

- Masten und Leuchten können verwaltet und gemeinsam bearbeitet werden.
- Statistiken zu Montage, Demontage und Tausch wurden ergänzt.
- Ein Aufmaßbereich für Materialien wurde ergänzt.
- Bei fehlenden Pflichtfeldern erscheint ein Hinweis.

## 1.1.2

- Die Update-Prüfung und Update-Hinweise wurden überarbeitet.
- Der Fortschritt beim Herunterladen eines Updates wird angezeigt.

## 1.1.1

- Projektstatus und Navigation in der Detailansicht wurden angepasst.
- Weitere offene Projektstatus wurden ergänzt.

## 1.1.0

- Dieser Tag enthält gegenüber Version 1.0.9 keine weiteren Commits.

## 1.0.9

- Die Karte bietet eine Satellitenansicht.
- Seitenleiste, Projektliste und Kartensteuerung wurden optisch überarbeitet.

## 1.0.8

- Hinweise und Verarbeitung von Updates wurden verbessert.

## 1.0.7

- Der App-Name und die Backend-Adressen für Entwicklung und Produktion wurden angepasst.

## 1.0.6

- Der automatische Update- und Veröffentlichungsprozess für die Desktop-App wurde angepasst.
- Die Backend-Adresse für den Produktivbetrieb wurde aktualisiert.

## 1.0.5

- Dieser Tag enthält gegenüber Version 1.0.4 keine weiteren Commits.

## 1.0.4

- Die App wurde für die Nutzung als installierbare Web-App und auf iOS angepasst.
- Update-Hinweise und eine Option zum Merken der E-Mail-Adresse wurden ergänzt.
- Bilder werden beim Hochladen komprimiert.

## 1.0.3

- Ein Web-App-Manifest wurde ergänzt und die Unterstützung als installierbare Web-App verbessert.
- Die Sicherheitsrichtlinie für die Web-App wurde angepasst.

## 1.0.1

- Die Backend-Adresse und die Sicherheitsrichtlinie der Web-App wurden angepasst.

## 1.0.0

- Erste Version der Baustellen-App mit PocketBase-Anbindung und Kartenansicht.
- Der Build und die Veröffentlichung der Electron-App wurden eingerichtet.
