# Hinweise für Claude

## Quizfragen schreiben

Wenn neue Fragen, Kategorien oder Fragensets gewünscht sind:

### Schwierigkeit fest einstufen – und quer über alle Kategorien vergleichen
Jede Frage bekommt vor dem Einsortieren eine Stufe. Danach jede **Zeile** (alle 100er, alle 200er, …) über alle Kategorien vergleichen, nicht nur jede Spalte für sich. Eine 300er muss in jeder Kategorie ungefähr gleich schwer sein.

| Stufe (Board 1 / Board 2) | Wer weiß es? |
|:-:|---|
| 100 / 200 | fast jeder, auch Kinder |
| 200 / 400 | die meisten Erwachsenen |
| 300 / 600 | Allgemeinbildung, kurz überlegen |
| 400 / 800 | nur wer sich etwas auskennt |
| 500 / 1000 | nur 1–2 Leute in der Runde, oder eine faire Falle |

Board 2 (200–1000) ist insgesamt schwerer als Board 1.

### Typische Fehler (aus echtem Spiel-Feedback)
- **„Standardwissen“ unterschätzt:** Die Eule als Tier, das den Kopf extrem weit drehen kann, war als 500 eingeplant – das weiß aber jeder (eher 100). Bei jeder Frage fragen: *Wie viele in einer Freundesrunde wüssten das sofort?*
- **Populäres ist leicht:** Gangnam Style, Matrix, Biene Maja, „I have a dream“ sind niedrige Stufen, egal wie „wichtig“ sie klingen.
- **Ratbarkeit:** Zahlen mit wenigen sinnvollen Möglichkeiten (z. B. ein Jahr nahe am Erscheinen) und offensichtliche Bezüge (Judo → Japan) sind leichter, als sie wirken.
- **Nischenwissen ist schwer:** Begriffe aus dem American Football, Fachbegriffe, Jahreszahlen ohne Bezug.
- **Fan-Themen eine Stufe härter ansetzen** (Feedback Set 4): Bei Gaming/Popkultur (Pokémon, Minecraft, Star Wars, Marvel) kennt die Gruppe Grundwissen sofort – Glumanda-Typ, Wolf zähmen, Mjölnir, Yoda, Millennium Falke waren zu leicht. Ab 200/400 echtes Fanwissen nehmen; 500/1000 = Trivia, die nur Hardcore-Fans wissen.
- **Mehrdeutige Lückentexte vermeiden:** „Hopfen und Malz, …“ hat zwei gültige Enden – Hinweis so kappen, dass nur eine Ergänzung passt.
- **Keine Wiederholungen:** Neue Fragen vor dem Abgeben gegen alle bisherigen Sets abgleichen (Antworten und Stichwörter), auch Fragen, die der Nutzer selbst im Editor eingetragen hat. In Set 5 waren zuerst Guacamole, Oktopus, Spinnenbeine, erstes iPhone und Bill Gates doppelt.
- **Eindeutige Begriffe:** Bei Reihenfolge/Multiple Choice Versionen ausschreiben („PlayStation 2 (PS2)“, „Nintendo Switch (die erste)“).
- **Mitmach-Formate verteilen:** Schätzfrage, Multiple Choice/Fakt oder Fake und Reihenfolge auf beide Runden aufteilen und nicht nebeneinander setzen (Feedback Set 7).
- **Umstrittene Antworten vermeiden** (z. B. längster Fluss: Nil oder Amazonas).

### Form
- Hinweis (`q`) und Antwort (`a`) kurz; zulässige Varianten und Fallen in die **Host-Notiz** (`note`) – die sehen Spieler nie.
- **Jede Notiz beginnt mit der Lösung** (Wunsch des Nutzers): `Lösung: …`, danach ` · ` und Varianten/Fallen/Quelle. Bei Multiple Choice die richtige Option, bei Reihenfolge die richtige Folge mit „→“, bei Schätzfragen die Zahl. Gilt auch für normale Fragen.
- Fakten mit Quellen belegen; keine Songtexte abschreiben (Urheberrecht) – bei „Vervollständige den Songtext“ nur Song und Stelle nennen.
- Spielergruppe: Anfang 20, Gaming/Anime/Popkultur/Musik, deutschsprachig.

## Projekt
- Statische Seite (HTML/CSS/JS), ausgeliefert von `server.mjs` (nutzt `middleware.js` und `lib/`), `Dockerfile` für Coolify. Host und Spieler sind nur über das WebSocket-Relay verbunden (`lib/ws-hub.mjs`, Client: `js/net.js`). WebRTC/PeerJS, das HTTP-Relay und alles für Vercel (`api/`, `vercel.json`) wurden im Dez. 2026 entfernt – nicht wieder einbauen.
- Verbindung (24.12.2026): Schwache Leitungen nicht zu früh kappen: Server trennt erst nach `deadAfterMs` (45 s) ohne Lebenszeichen, Host-Pult ebenso (`PEER_TIMEOUT_MS`). Spieler- und TV-Seite halten den Bildschirm wach (`J.keepAwake`) und prüfen nach Standby sofort die Leitung (`J.onWake`).
- Buzzer nur dort, wo man ihn braucht (Wunsch von Alexej, 23.12.2026): zu nach dem Aufdecken, „Dran!“ statt Buzzer für den Spieler am Zug. Song-Kategorien sind solo (`isSoloCat` in `js/common.js`, im Editor je Kategorie umschaltbar): zuerst antwortet nur, wer am Zug ist, erst nach ✗ öffnet der Buzzer zum Klauen.
- Tests: `npm test` (Unit + Browser über das WebSocket-Relay). Die CI führt dasselbe aus.
- Bei jeder Änderung an `js/` die `APP_VERSION` in `js/common.js` hochzählen: Handys mit altem Stand laden sich dann im Spiel selbst neu.
- Quizfragen nie ins Repo committen (öffentlich, Spieler könnten Antworten finden).
- Sicherheit: Alles aus Fragen, Namen und Netzwerk vor `innerHTML` mit `J.escapeHtml`/`safeColor`/`safeNum`/`safeImg` absichern (lieber `textContent`). Keine Inline-Skripte oder `on…=`-Attribute (CSP), keine Skripte von CDNs (nach `vendor/`, per Test gegen npm geprüft). Neue Laufzeitdateien in `pathAllowed` in `middleware.js` eintragen (sonst 404) und neue Ordner zusätzlich ins `Dockerfile`. Spieler-Nachrichten im Host immer prüfen.

## Geplant: Fragenpool mit Würfel-Modus (noch nicht gebaut)
Idee des Nutzers, umsetzen sobald genug Fragen da sind (Ziel: 3–4 Fragen pro Stufe in den Hauptkategorien).
- Pool-JSON (liegt beim Nutzer, nicht im Repo): `{ "type": "pool", "version": 1, "title", "levels", "categories": [{ "name", "clues": [{ "level": 1–5, "q", "a", "note", "img", "source" }] }] }`.
  Stufe statt Punktzahl: Stufe 1 = Board 1 100 / Board 2 200 … Stufe 5 = 500 / 1000 (Tabelle oben).
- Erster Pool (Nov 2026): 145 Fragen, 28 Kategorien aus Set 1–3; „Logo-Quiz“ + „Marken & Logos“ → „Logos & Marken“. Set 1 und 3 sind schon gespielt. Mythologie/Mathe Stufe 5 sind die Varianten, die der Nutzer selbst gewählt hat (stehen in seiner Pool-JSON).
- Umsetzung: Pool als Set-Art in der Bibliothek; „🎲 Board würfeln“ im Editor wählt 6 Kategorien und je eine Frage pro Stufe, Ergebnis ist ein normales Set (Host-Pult unverändert); 🎲 pro Feld zum Neuwürfeln; gespielte Fragen markieren und beim Würfeln überspringen; Listenansicht statt 6×5-Raster; Bilder lieber als Links (4 MB pro Set).
