// Editor: pro Frage nur Frage, Antwort, Notiz (beschriftet); Fragenart, Tipp, Bild und Clip
// liegen unter „Mehr“. Multiple Choice und Reihenfolge haben eine Zeile pro Antwort.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startEnv, HOST_PASSWORD } = require('./helpers');

let env;
test.before(async () => { env = await startEnv(); });
test.after(async () => { await env.stop(); });

const saved = (page, cat = 0, row = 0) => page.evaluate(([c, r]) => JSON.parse(localStorage.getItem('jeopardy.set')).rounds[0].categories[c].clues[r], [cat, row]);

test('Editor: „Mehr“ eingeklappt, Antwortzeilen für Multiple Choice und Reihenfolge', async (t) => {
  const ed = await env.page({ viewport: { width: 1366, height: 768 }, extraInit: { noOpenSettings: true } });
  await ed.goto(env.base + '/editor.html');
  await ed.waitForSelector('#pwForm:not([hidden])');
  await ed.fill('#hostPw', HOST_PASSWORD);
  await ed.click('#pwForm button');
  await ed.waitForFunction(() => !document.getElementById('setSelect').disabled);
  const clue = (cat, row = 0) => ed.locator('.ed-cat').nth(cat).locator('.ed-clue').nth(row);

  await t.test('Nur Frage, Antwort, Notiz sichtbar – beschriftet; alle sechs Kategorien passen ins Fenster', async () => {
    const c = clue(0);
    assert.deepEqual(await c.locator('.ed-label:visible > span').allTextContents(), ['Frage', 'Antwort', 'Notiz · nur für dich']);
    assert.ok(await c.locator('.ed-kind').isHidden());
    assert.ok(await c.locator('.ed-img').isHidden());
    assert.equal(await c.locator('.ed-more > summary').textContent(), 'Mehr: Fragenart, Tipp, Bild, Clip');
    const fits = await ed.evaluate(() => { const g = document.getElementById('grid'); return g.scrollWidth <= g.clientWidth + 1; });
    assert.ok(fits, 'kein seitliches Scrollen bei 1366 px');
  });

  await t.test('Multiple Choice: eine Zeile pro Antwort, richtige oben; gespeichert mit „|“', async () => {
    const c = clue(0);
    await c.locator('.ed-more > summary').click();
    await c.locator('.ed-kind').selectOption('choice');
    assert.ok(await c.locator('.answer-field').isHidden());
    assert.equal(await c.locator('.ed-opt input').count(), 2);
    await c.locator('.ed-opt input').nth(0).fill('Adler');
    await c.locator('.ed-opt input').nth(1).fill('Löwe');
    await c.locator('.ed-opt-add').click();
    await c.locator('.ed-opt input').nth(2).fill('Bär | Hirsch'); // „|“ darf die Antworten nicht zerteilen
    assert.equal((await saved(ed)).a, 'Adler | Löwe | Bär / Hirsch');
    assert.equal((await saved(ed)).kind, 'choice');
    assert.equal(await c.locator('.ed-opt.right input').inputValue(), 'Adler');
    assert.equal(await c.locator('.ed-more > summary').textContent(), 'Mehr · 🅰️ Multiple Choice');
    assert.ok(await c.locator('.ed-hint').isHidden(), 'kein Tipp-Joker bei Sonderfragen');
  });

  await t.test('Reihenfolge: vier nummerierte Zeilen; zurück zu „normal“ zeigt wieder ein Feld', async () => {
    const c = clue(1);
    await c.locator('.ed-more > summary').click();
    await c.locator('.ed-kind').selectOption('order');
    assert.equal(await c.locator('.ed-opt input').count(), 4);
    for (const [i, v] of ['Game Boy', 'PS2', 'Wii', 'Switch'].entries()) await c.locator('.ed-opt input').nth(i).fill(v);
    assert.equal((await saved(ed, 1)).a, 'Game Boy | PS2 | Wii | Switch');
    await c.locator('.ed-kind').selectOption('');
    assert.ok(await c.locator('.answer-field').isVisible());
    assert.equal(await c.locator('.answer-field').inputValue(), 'Game Boy | PS2 | Wii | Switch');
    assert.equal((await saved(ed, 1)).kind, undefined);
  });

  await t.test('Schalter klappt „Mehr“ bei allen Fragen auf und merkt sich das', async () => {
    assert.ok(await clue(2).locator('.ed-kind').isHidden());
    await ed.check('#detailsToggle');
    assert.ok(await clue(2).locator('.ed-kind').isVisible());
    assert.ok(await clue(5, 4).locator('.ed-kind').isVisible());
    // erst neu laden, wenn die Änderungen auf dem Server liegen (gespeichert wird leicht verzögert)
    await ed.waitForFunction(() => document.getElementById('saved').textContent.includes('Server gespeichert'), null, { timeout: 15000 });
    await ed.reload();
    await ed.waitForFunction(() => !document.getElementById('setSelect').disabled);
    await ed.waitForSelector('.ed-clue');
    assert.ok(await ed.isChecked('#detailsToggle'));
    assert.ok(await clue(2).locator('.ed-kind').isVisible());
    // Nach dem Neuladen stehen die Antwortzeilen wieder da
    assert.equal(await clue(0).locator('.ed-opt input').nth(2).inputValue(), 'Bär / Hirsch');
  });
  assert.deepEqual(env.allErrors, []);
});
