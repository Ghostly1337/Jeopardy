const test = require('node:test');
const assert = require('node:assert/strict');
const { loadCommon } = require('./load-common');

const { J } = loadCommon();
// Objekte aus der Sandbox haben andere Prototypen → für deepEqual in normale Objekte umwandeln
const plain = (x) => JSON.parse(JSON.stringify(x));

test('Punktwerte: Runde 1 100–500, Runde 2 200–1000', () => {
  assert.deepEqual([0, 1, 2, 3, 4].map((r) => J.pointsFor(0, r)), [100, 200, 300, 400, 500]);
  assert.deepEqual([0, 1, 2, 3, 4].map((r) => J.pointsFor(1, r)), [200, 400, 600, 800, 1000]);
});

test('Falsch kostet und Klauen bringt jeweils die Hälfte', () => {
  assert.equal(J.penaltyFor(0, 4), 250);
  assert.equal(J.stealFor(1, 4), 500);
  assert.equal(J.penaltyFor(1, 0), 100);
});

test('normalizeSet füllt fehlende Felder auf und übernimmt vorhandene', () => {
  const s = J.normalizeSet({ title: 'Quiz', rounds: [{ categories: [{ name: 'Tiere', clues: [{ q: 'F', a: 'A' }] }] }] });
  assert.equal(s.title, 'Quiz');
  assert.equal(s.rounds.length, 2);
  assert.equal(s.rounds[0].categories.length, 6);
  assert.equal(s.rounds[0].categories[0].name, 'Tiere');
  assert.equal(s.rounds[0].categories[0].clues[0].q, 'F');
  assert.equal(s.rounds[0].categories[0].clues[4].q, 'Frage für 500');
  assert.equal(s.rounds[1].categories[5].clues[4].q, 'Frage für 1000');
});

test('normalizeSet verwirft kaputte Eingaben', () => {
  assert.equal(J.normalizeSet(null).rounds.length, 2);
  assert.equal(J.normalizeSet('quatsch').title, 'Jeopardy');
});

test('safeImg lässt nur Web-Links und Bilddaten durch', () => {
  assert.equal(J.safeImg('https://x.de/a.png'), 'https://x.de/a.png');
  assert.equal(J.safeImg('  http://x.de/a.png '), 'http://x.de/a.png');
  assert.ok(J.safeImg('data:image/jpeg;base64,AAAA'));
  assert.equal(J.safeImg('javascript:alert(1)'), '');
  assert.equal(J.safeImg(' JaVaScRiPt:alert(1)'), '');
  assert.equal(J.safeImg('data:text/html;base64,AAAA'), '');
  assert.equal(J.safeImg('data:image/svg+xml;base64,AAAA'), '', 'SVG kann Skripte enthalten');
  assert.equal(J.safeImg(42), '');
  assert.equal(J.safeImg({}), '');
});

test('importierte Bilder werden beim Normalisieren geprüft', () => {
  const s = J.normalizeSet({ rounds: [{ categories: [{ clues: [{ img: 'javascript:x' }, { img: 'https://ok.de/b.png' }] }] }] });
  assert.equal(s.rounds[0].categories[0].clues[0].img, '');
  assert.equal(s.rounds[0].categories[0].clues[1].img, 'https://ok.de/b.png');
});

function gameState(overrides = {}) {
  return Object.assign(J.defaultState(), {
    players: [{ id: 'a', name: 'Anna', score: 100 }, { id: 'b', name: 'Ben', score: -50 }],
  }, overrides);
}

test('publicState verrät keine Antworten, solange nicht aufgedeckt', () => {
  const set = J.defaultSet();
  set.rounds[0].categories[2].clues[1].a = 'GEHEIM';
  const st = gameState({ current: { round: 0, cat: 2, row: 1, revealed: false, judged: {} } });
  const pub = J.publicState(set, st);
  assert.equal(pub.current.a, null);
  assert.ok(!JSON.stringify(pub).includes('GEHEIM'), 'Antwort darf nirgends im öffentlichen Zustand stehen');
  st.current.revealed = true;
  assert.equal(J.publicState(set, st).current.a, 'GEHEIM');
});

test('Verpixelte Bilder: echtes Bild erst nach der letzten Stufe oder beim Aufdecken', () => {
  const set = J.defaultSet();
  const clue = set.rounds[0].categories[0].clues[0];
  clue.img = 'https://example.com/ECHT.png';
  clue.pixel = true;
  const st = gameState({ current: { round: 0, cat: 0, row: 0, revealed: false, judged: {} } });
  let pub = J.publicState(set, st);
  assert.equal(pub.current.img, null);
  assert.deepEqual(plain(pub.current.pixel), { step: 0, steps: J.PIXEL_STEPS.length, mode: 'pixel' });
  assert.ok(!JSON.stringify(pub).includes('ECHT'), 'echtes Bild darf nicht mitgeschickt werden');
  st.current.pixel = J.PIXEL_STEPS.length - 1;
  assert.equal(J.publicState(set, st).current.img, null);
  st.current.pixel = J.PIXEL_STEPS.length;
  pub = J.publicState(set, st);
  assert.equal(pub.current.img, clue.img);
  assert.equal(pub.current.pixel, null);
  st.current.pixel = 0;
  st.current.revealed = true;
  assert.equal(J.publicState(set, st).current.img, clue.img, 'Aufdecken zeigt das echte Bild');
  clue.pixel = false;
  st.current.revealed = false;
  assert.equal(J.publicState(set, st).current.img, clue.img, 'ohne Verpixeln wie bisher');
});

test('normalizeSet behält „verpixeln“ nur mit Bild', () => {
  const raw = J.defaultSet();
  raw.rounds[0].categories[0].clues[0] = { q: 'q', a: 'a', img: 'https://example.com/x.png', pixel: true };
  raw.rounds[0].categories[0].clues[1] = { q: 'q', a: 'a', img: '', pixel: true };
  raw.rounds[0].categories[0].clues[2] = { q: 'q', a: 'a', img: 'https://example.com/x.png', pixel: 'ja' };
  const s = J.normalizeSet(raw).rounds[0].categories[0].clues;
  assert.equal(s[0].pixel, true);
  assert.equal(s[1].pixel, undefined);
  assert.equal(s[2].pixel, undefined);
});

test('publicState schickt keine anderen Antworten mit', () => {
  const set = J.defaultSet();
  set.rounds.forEach((r) => r.categories.forEach((c) => c.clues.forEach((cl, i) => { cl.a = 'ANTWORT' + i; })));
  const pub = J.publicState(set, gameState());
  assert.ok(!JSON.stringify(pub).includes('ANTWORT'));
});

test('publicState versteckt Kategorien, die im Intro noch nicht dran waren', () => {
  const set = J.defaultSet();
  const pub = J.publicState(set, gameState({ intro: { round: 0, step: 2 } }));
  assert.deepEqual(plain(pub.categories), ['Kategorie 1', 'Kategorie 2', '', '', '', '']);
  assert.equal(pub.intro.name, 'Kategorie 2');
  assert.equal(J.publicState(set, gameState({ intro: { round: 0, step: 0 } })).intro.name, null);
});

test('publicState schickt Timer als Restzeit', () => {
  const set = J.defaultSet();
  const st = gameState({ current: { round: 0, cat: 0, row: 0, judged: {}, timer: { endsAt: Date.now() + 5000, total: 15000 } } });
  const t = J.publicState(set, st).current.timer;
  assert.ok(t.remaining > 4000 && t.remaining <= 5000);
  assert.equal(t.total, 15000);
});

test('publicState: Teamfarben nur im Team-Modus', () => {
  const set = J.defaultSet();
  assert.equal(J.publicState(set, gameState()).players[0].color, null);
  const pub = J.publicState(set, gameState({ mode: 'team', teamSize: 4 }));
  assert.equal(pub.mode, 'team');
  assert.equal(pub.teamSize, 4);
  assert.match(pub.players[0].color, /^#/);
  assert.notEqual(pub.players[0].color, pub.players[1].color);
});

test('„Am Zug“ geht reihum', () => {
  const ids = ['a', 'b', 'c'];
  assert.equal(J.nextTurn(ids, 'a'), 'b');
  assert.equal(J.nextTurn(ids, 'c'), 'a');
  assert.equal(J.nextTurn(ids, null), 'a');
  assert.equal(J.nextTurn(ids, 'weg'), 'a');
  assert.equal(J.nextTurn([], 'a'), null);
});

test('Wer am Zug ist und entfernt wird, gibt an den Nächsten weiter', () => {
  const ids = ['a', 'b', 'c'];
  assert.equal(J.turnAfterRemoval(ids, 'b', 'b'), 'c');
  assert.equal(J.turnAfterRemoval(ids, 'c', 'c'), 'a');
  assert.equal(J.turnAfterRemoval(ids, 'a', 'b'), 'a');
  assert.equal(J.turnAfterRemoval(['a'], 'a', 'a'), null);
});

test('Frühstart: unter 100 ms zählt nicht', () => {
  assert.equal(J.isEarly(0), true);
  assert.equal(J.isEarly(99), true);
  assert.equal(J.isEarly(100), false);
  assert.equal(J.isEarly(NaN), true);
  assert.equal(J.LOCK_MS, 1000);
  // Pause vor dem Öffnen: lang und zufällig genug, dass ein Autoklicker den Zeitpunkt nicht trifft
  assert.ok(J.BUZZ_PAUSE_MIN_MS >= 1000 && J.BUZZ_PAUSE_MAX_MS - J.BUZZ_PAUSE_MIN_MS >= 1500);
  assert.ok(J.SUSPECT_REACTION_MS > J.MIN_REACTION_MS);
});

test('Buzzer: schnellste gültige Reaktion gewinnt, Frühstarts werden ignoriert', () => {
  assert.deepEqual(plain(J.pickBuzzWinner([['a', 450], ['b', 300, 'Ben'], ['c', 20]])), { id: 'b', ms: 300, name: 'Ben' });
  assert.equal(J.pickBuzzWinner([['a', 10], ['b', 50]]), null);
  assert.equal(J.pickBuzzWinner([]), null);
});

test('Buzzer-Reihenfolge mit Abstand zum Schnellsten', () => {
  assert.deepEqual(plain(J.buzzRanking({ a: 412.4, b: 364, c: 'x', d: 980 })), [
    { id: 'b', ms: 364, gap: 0 }, { id: 'a', ms: 412, gap: 48 }, { id: 'd', ms: 980, gap: 616 },
  ]);
  assert.deepEqual(plain(J.buzzRanking(null)), []);
  assert.equal(J.fmtGap(48), '48 ms');
  assert.equal(J.fmtGap(0), '0 ms');
  assert.equal(J.fmtGap(1260), '1,26 s');
});

test('Buzzer-Wartezeit richtet sich nach der langsamsten Leitung (gedeckelt)', () => {
  assert.equal(J.buzzWindow([20, 40], 400), 400, 'schnelles WLAN: Grundwert');
  assert.equal(J.buzzWindow([20, 450], 400), 450 + J.NET_MARGIN_MS, 'eine langsame Leitung: länger warten');
  assert.equal(J.buzzWindow([5000], 400), 1000, 'nie länger als 1 s');
  assert.equal(J.buzzWindow([], 400), 400);
  assert.equal(J.buzzWindow([NaN, null], 400), 400);
});

test('Auszeichnung „Schnellster Reflex“ geht an die kürzeste Reaktion', () => {
  const players = [{ id: 'a', name: 'Anna' }, { id: 'b', name: 'Ben' }, { id: 'c', name: 'Cem' }];
  const stats = { a: { buzzWins: 2, bestMs: 312 }, b: { buzzWins: 1, bestMs: 287 }, c: { right: 1 } };
  const aw = J.awards(players, stats).find((x) => x.title === 'Schnellster Reflex');
  assert.deepEqual(plain(aw.names), ['Ben']);
  assert.equal(aw.value, '0,29 s');
  const teams = [{ id: 't1', name: 'Rot' }];
  const persons = { 't1:Anna': { name: 'Anna', team: 'Rot', buzzWins: 1, bestMs: 401 }, 't1:Ben': { name: 'Ben', team: 'Rot', buzzWins: 1, bestMs: 333 } };
  const tw = J.awards(teams, { t1: { buzzWins: 2, bestMs: 333 } }, persons).find((x) => x.title === 'Schnellster Reflex');
  assert.deepEqual(plain(tw.names), ['Ben (Rot)'], 'im Team-Modus an eine Person');
});

test('Teamgröße wird auf 1–20 begrenzt', () => {
  assert.equal(J.clampTeamSize(3), 3);
  assert.equal(J.clampTeamSize('5'), 5);
  assert.equal(J.clampTeamSize(0), 1);
  assert.equal(J.clampTeamSize(99), 20);
  assert.equal(J.clampTeamSize('abc'), 3);
  assert.equal(J.teamIsFull(2, 3), false);
  assert.equal(J.teamIsFull(3, 3), true);
});

test('Namen werden gekürzt und bereinigt', () => {
  assert.equal(J.cleanName('  Anna   Lena '), 'Anna Lena');
  assert.equal(J.cleanName('x'.repeat(40)).length, 24);
  assert.equal(J.cleanName(null), '');
});

test('Rangliste: Gleichstand teilt sich den Platz', () => {
  const r = J.ranking([{ name: 'A', score: 100 }, { name: 'B', score: 300 }, { name: 'C', score: 100 }, { name: 'D', score: 0 }]);
  assert.deepEqual(plain(r.map((p) => `${p.name}${p.place}`)), ['B1', 'A2', 'C2', 'D4']);
});

test('Auszeichnungen im Einzelmodus', () => {
  const players = [{ id: 'a', name: 'Anna' }, { id: 'b', name: 'Ben' }];
  const stats = { a: { right: 3, wrong: 1, buzzWins: 2, steals: 1 }, b: { right: 3, wrong: 4, buzzWins: 0, steals: 0 } };
  const aw = Object.fromEntries(J.awards(players, stats).map((x) => [x.title, plain(x.names)]));
  assert.deepEqual(aw['Buzzer-König'], ['Anna']);
  assert.deepEqual(aw['Treffsicher'], ['Anna', 'Ben']);
  assert.deepEqual(aw['Meiste Fehlversuche'], ['Ben']);
  assert.deepEqual(aw['Meisterdieb'], ['Anna']);
});

test('Auszeichnungen ohne Daten fallen weg', () => {
  assert.equal(J.awards([{ id: 'a', name: 'Anna' }], {}).length, 0);
});

test('Team-Modus: Buzzer-König geht an eine Person, der Rest an Teams', () => {
  const teams = [{ id: 't1', name: 'Rot' }, { id: 't2', name: 'Blau' }];
  const stats = { t1: { right: 2, buzzWins: 3 }, t2: { right: 1, wrong: 2, buzzWins: 1 } };
  const persons = { 't1:Anna': { name: 'Anna', team: 'Rot', buzzWins: 2 }, 't1:Ben': { name: 'Ben', team: 'Rot', buzzWins: 1 } };
  const aw = Object.fromEntries(J.awards(teams, stats, persons).map((x) => [x.title, plain(x.names)]));
  assert.deepEqual(aw['Buzzer-König'], ['Anna (Rot)']);
  assert.deepEqual(aw['Treffsicher'], ['Rot']);
  assert.deepEqual(aw['Meiste Fehlversuche'], ['Blau']);
});

test('Zeitformat für Reaktionszeiten', () => {
  assert.equal(J.fmtMs(420), '0,42 s');
  assert.equal(J.fmtMs(1260), '1,26 s');
});

test('Spielstand wird mit Standardwerten geladen', () => {
  const { J: fresh } = loadCommon();
  const st = fresh.loadState();
  assert.equal(st.mode, 'single');
  assert.equal(st.teamSize, 3);
  assert.deepEqual(plain(st.players), []);
});

test('Gespeicherter Team-Modus bleibt nach dem Laden erhalten', () => {
  const { J: fresh, localStorage } = loadCommon();
  localStorage.setItem('jeopardy.state', JSON.stringify({ mode: 'team', teamSize: 50, players: [{ id: 'x', name: 'Rot', score: 0 }] }));
  const st = fresh.loadState();
  assert.equal(st.mode, 'team');
  assert.equal(st.teamSize, 20);
  assert.equal(st.players[0].name, 'Rot');
});

test('Host-Notiz bleibt beim Host, auch nach dem Aufdecken', () => {
  const set = J.defaultSet();
  set.rounds[0].categories[0].clues[0] = { q: 'F', a: 'A', img: '', note: 'NOTIZ-NUR-HOST' };
  const st = gameState({ current: { round: 0, cat: 0, row: 0, revealed: true, judged: {} } });
  assert.ok(!JSON.stringify(J.publicState(set, st)).includes('NOTIZ-NUR-HOST'));
  assert.equal(J.normalizeSet(set).rounds[0].categories[0].clues[0].note, 'NOTIZ-NUR-HOST');
});

test('Punkte-Animation zeigt die Änderung mit Vorzeichen', () => {
  assert.equal(J.scoreDelta(null, { id: 'a', score: 100 }), '');
  assert.equal(J.scoreDelta({ a: 100 }, { id: 'a', score: 100 }), '');
  assert.match(J.scoreDelta({ a: 0 }, { id: 'a', score: 500 }), /class="delta pos">\+500</);
  assert.match(J.scoreDelta({ a: 0 }, { id: 'a', score: -250 }), /class="delta neg">−250</);
  assert.equal(J.scoreDelta({}, { id: 'neu', score: 100 }), '');
});

test('escapeHtml maskiert alle HTML-Sonderzeichen', () => {
  assert.equal(J.escapeHtml('<img src=x onerror=1>'), '&lt;img src=x onerror=1&gt;');
  assert.equal(J.escapeHtml(`"a" & 'b'`), '&quot;a&quot; &amp; &#39;b&#39;');
});

test('safeColor lässt nur Hex-Farben durch', () => {
  assert.equal(J.safeColor('#ef4444'), '#ef4444');
  assert.equal(J.safeColor('red;background:url(x)'), '');
  assert.equal(J.safeColor('#fff" onmouseover="x'), '');
  assert.equal(J.safeColor(null), '');
});

test('safeNum liefert immer eine endliche Zahl', () => {
  assert.equal(J.safeNum(250), 250);
  assert.equal(J.safeNum('-50'), -50);
  assert.equal(J.safeNum('<b>'), 0);
  assert.equal(J.safeNum(NaN), 0);
  assert.equal(J.safeNum(Infinity), 0);
  assert.equal(J.safeNum(undefined), 0);
});


test('normalizeSet behält HTML in Texten als reinen Text und verwirft unsichere Bilder', () => {
  const s = J.normalizeSet({ title: '<b>T</b>', rounds: [{ categories: [{ name: '<i>K</i>', clues: [{ q: '<img src=x onerror=1>', a: '<u>A</u>', img: 'javascript:1', kind: '<script>' }] }] }] });
  assert.equal(s.title, '<b>T</b>');
  const c = s.rounds[0].categories[0].clues[0];
  assert.equal(c.q, '<img src=x onerror=1>');
  assert.equal(c.img, '');
  assert.ok(!('kind' in c), 'unbekannte Frageart fliegt raus');
});

test('Zufall für Raumcode und Mischung kommt aus Web Crypto', () => {
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const r = J.cryptoRandom();
    assert.ok(r >= 0 && r < 1);
    seen.add(r);
  }
  assert.ok(seen.size > 190);
  assert.match(J.newRoomCode(), /^[A-HJ-NP-Z2-9]{6}$/);
});

test('parseSetFile: gültig, kaputt, falsche Form, zu groß, unbekannte Fragearten', () => {
  const ok = J.parseSetFile(JSON.stringify({ title: 'T', rounds: [{ categories: [{ name: 'K', clues: [{ q: 'q', a: 'a', kind: 'choice' }] }] }] }));
  assert.equal(ok.title, 'T');
  assert.equal(ok.rounds[0].categories[0].clues[0].kind, 'choice');
  assert.throws(() => J.parseSetFile('{kaputt'), /JSON/);
  assert.throws(() => J.parseSetFile('[]'), /Kein gültiges Fragenset/);
  assert.throws(() => J.parseSetFile('null'), /Kein gültiges Fragenset/);
  assert.throws(() => J.parseSetFile('{"rounds":"x"}'), /Kein gültiges Fragenset/);
  assert.throws(() => J.parseSetFile('{"rounds":[]}', J.MAX_SET_FILE_BYTES + 1), /zu groß/);
  assert.throws(() => J.parseSetFile(JSON.stringify({ rounds: [{ categories: [{ clues: [{ kind: 'zauber' }] }] }] })), /Fragearten/);
  // __proto__ in der Datei verändert keine Objekte
  const p = J.parseSetFile('{"rounds":[],"__proto__":{"polluted":1}}');
  assert.equal(({}).polluted, undefined);
  assert.equal(p.polluted, undefined);
});

test('Gespeicherter Spielstand verrät Spielern keine Lösung einer offenen Schätz-/MC-Frage', () => {
  const set = J.defaultSet();
  Object.assign(set.rounds[0].categories[0].clues[0], { kind: 'estimate', a: '1024', note: 'geheim' });
  Object.assign(set.rounds[0].categories[1].clues[0], { kind: 'choice', a: 'Richtig | Falsch' });
  const st = J.defaultState();
  st.players = [{ id: 'a', name: 'Anna', score: 0 }];
  st.current = { round: 0, cat: 0, row: 0, revealed: false, judged: {}, kind: 'estimate', est: { guesses: { a: 1000 } } };
  // wie nach Neuladen: über JSON
  const pub = JSON.stringify(J.publicState(set, JSON.parse(JSON.stringify(st))));
  assert.ok(!pub.includes('1024'), 'Schätzantwort');
  assert.ok(!pub.includes('geheim'), 'Host-Notiz');
  assert.ok(!pub.includes('1000'), 'Tipps der anderen');
  st.current = { round: 0, cat: 1, row: 0, revealed: false, judged: {}, kind: 'choice', mc: { perm: [1, 0], answers: { a: 0 } } };
  const mc = J.publicState(set, st).current.mc;
  assert.equal(mc.correct, null);
  assert.equal(mc.picks, null);
});

test('Buzzer: gefälschte Reaktionszeiten werden auf das Plausible hochgesetzt', () => {
  // Host misst 900 ms seit dem Öffnen, Netz hin+zurück 200 ms → echt möglich: 900 − (200 + Puffer) … 900
  const lower = 900 - 200 - J.NET_MARGIN_MS;
  assert.equal(J.plausibleReaction(650, 900, 200), 650, 'ehrliche Angabe bleibt');
  assert.equal(J.plausibleReaction(101, 900, 200), lower, 'gefälscht schnell → Untergrenze');
  assert.equal(J.plausibleReaction(5000, 900, 200), 900, 'langsamer als gemessen geht nicht');
  assert.equal(J.plausibleReaction('x', 900, 200), lower, 'keine Angabe → Host-Messung');
  assert.equal(J.plausibleReaction(101, 2000, 99999), 2000 - 900 - J.NET_MARGIN_MS, 'absichtlich langsame Pings: Spielraum gedeckelt (Relay 900 ms)');
  assert.equal(J.plausibleReaction(300, 900, 99999, 300), 900 - 300 - J.NET_MARGIN_MS, 'Deckel WebRTC 300 ms');
  assert.equal(J.plausibleReaction(50, 120, 0), 100 <= 120 - J.NET_MARGIN_MS ? 120 - J.NET_MARGIN_MS : null, 'Frühstart bleibt Frühstart');
  assert.equal(J.plausibleReaction(80, null, 0), null, 'ohne Messung: Frühstart-Grenze');
  assert.equal(J.plausibleReaction(250, null, 0), 250, 'ohne Messung: Angabe');
  assert.equal(J.netDelay([120, 80, 300]), 120, 'Median, ein Ausreißer zählt nicht');
  assert.equal(J.netDelay([100, 200]), 150);
  assert.equal(J.netDelay([]), null);
});
