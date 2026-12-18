// Prüfbericht im Editor (J.checkSet): leere Felder, kaputte Sonderfragen, typische Schreibfehler.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadCommon } = require('./load-common');

const { J } = loadCommon();
const plain = (x) => JSON.parse(JSON.stringify(x));

function filledSet() {
  const s = J.defaultSet();
  s.rounds.forEach((r, ri) => r.categories.forEach((c, ci) => {
    c.name = `Thema ${ri}-${ci}`;
    c.clues.forEach((cl, row) => { cl.q = `Frage ${ri}-${ci}-${row}`; cl.a = `Antwort ${ri}-${ci}-${row}`; cl.note = 'Lösung: x'; });
  }));
  return s;
}
const at = (issues, round, cat, row) => plain(issues.filter((i) => i.round === round && i.cat === cat && i.row === row));

test('Ein vollständiges Set hat keine Hinweise', () => {
  assert.deepEqual(plain(J.checkSet(filledSet())), []);
});

test('Platzhalter aus dem leeren Set und leere Felder zählen als „Noch nicht ausgefüllt“', () => {
  const issues = J.checkSet(J.defaultSet());
  assert.equal(issues.filter((i) => i.msg === 'Noch nicht ausgefüllt').length, 60);
  assert.equal(issues.filter((i) => i.row === -1 && i.level === 'warn').length, 12, 'Kategorie heißt noch „Kategorie N“');
  // Platzhalter-Antworten „Antwort“ gelten nicht als Doppelte
  assert.equal(issues.filter((i) => /ist auch Antwort/.test(i.msg)).length, 0);
  assert.ok(J.isBlankClue({ q: '', a: '' }, 0, 0));
  assert.ok(!J.isBlankClue({ q: '', a: '', img: 'https://x.de/a.png' }, 0, 0), 'Bildfrage ohne Text ist nicht leer');
});

test('Fehlende Frage/Antwort, kaputte Sonderfragen', () => {
  const s = filledSet();
  const c = s.rounds[0].categories[0].clues;
  c[0].q = '';
  c[1].a = '';
  c[2].kind = 'choice'; c[2].a = 'Nur eine';
  c[3].kind = 'estimate'; c[3].a = 'viele';
  c[4].kind = 'order'; c[4].a = 'A';
  s.rounds[0].categories[1].name = '';
  const issues = J.checkSet(s);
  assert.deepEqual(at(issues, 0, 0, 0).map((i) => i.msg), ['Frage fehlt']);
  assert.deepEqual(at(issues, 0, 0, 1).map((i) => i.msg), ['Antwort fehlt']);
  assert.deepEqual(at(issues, 0, 0, 2).map((i) => i.msg), ['Multiple Choice braucht mindestens 2 Antworten']);
  assert.deepEqual(at(issues, 0, 0, 3).map((i) => i.msg), ['Schätzfrage braucht eine Zahl als Antwort']);
  assert.deepEqual(at(issues, 0, 0, 4).map((i) => i.msg), ['Reihenfolge braucht mindestens 2 Einträge']);
  assert.deepEqual(at(issues, 0, 1, -1).map((i) => i.level), ['bad']);
  assert.ok(issues.every((i) => i.level === 'bad'));
});

test('Hinweise: Notiz ohne „Lösung:“, Antwort in der Frage, doppelte Antworten (auch über Runden)', () => {
  const s = filledSet();
  const r0 = s.rounds[0].categories;
  r0[0].clues[0].note = 'auch richtig: Flughund';
  r0[1].clues[0].q = 'Welcher Film spielt auf der Titanic?'; r0[1].clues[0].a = 'Titanic';
  r0[2].clues[0].a = 'Oktopus';
  s.rounds[1].categories[3].clues[4].a = 'oktopus';
  r0[3].clues[0].a = '8'; r0[3].clues[1].a = '8'; // Zahlen dürfen sich wiederholen
  const issues = J.checkSet(s);
  assert.deepEqual(at(issues, 0, 0, 0).map((i) => i.msg), ['Notiz beginnt nicht mit „Lösung: …“']);
  assert.deepEqual(at(issues, 0, 1, 0).map((i) => i.msg), ['Antwort steht schon in der Frage („Titanic“)']);
  assert.deepEqual(at(issues, 1, 3, 4).map((i) => i.msg), ['„oktopus“ ist auch Antwort bei Thema 0-2 · 100 (Runde 1)']);
  assert.equal(at(issues, 0, 3, 1).length, 0);
  assert.ok(issues.every((i) => i.level === 'warn'));
  // „Lösung :“ mit Leerzeichen und Großschreibung ist ok
  r0[0].clues[0].note = 'LÖSUNG : Fledermaus';
  assert.equal(at(J.checkSet(s), 0, 0, 0).length, 0);
});
