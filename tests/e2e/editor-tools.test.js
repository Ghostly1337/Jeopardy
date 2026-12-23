// Editor-Werkzeuge: Prüfbericht, Board-Ansicht mit Leiste und Vorschau (TV + Handy).
const test = require('node:test');
const assert = require('node:assert/strict');
const { startEnv, HOST_PASSWORD } = require('./helpers');

let env;
test.before(async () => { env = await startEnv(); });
test.after(async () => { await env.stop(); });

test('Editor: Prüfbericht, Board-Ansicht und Vorschau', async (t) => {
  const ed = await env.page({ viewport: { width: 1440, height: 900 }, extraInit: { noOpenSettings: true } });
  await ed.goto(env.base + '/editor.html');
  await ed.waitForSelector('#pwForm:not([hidden])');
  await ed.fill('#hostPw', HOST_PASSWORD);
  await ed.click('#pwForm button');
  await ed.waitForFunction(() => !document.getElementById('setSelect').disabled);
  const clue = (cat, row = 0) => ed.locator('.ed-cat').nth(cat).locator('.ed-clue').nth(row);

  await t.test('Prüfen zeigt den Bericht; „Zeigen“ springt zum Feld und markiert es', async () => {
    await ed.locator('.ed-cat > input').first().fill('Filme');
    await clue(0).locator('textarea').fill('Welcher Film spielt auf der Titanic?');
    await clue(0).locator('.answer-field').fill('Titanic');
    await clue(0).locator('.note-field').fill('auch richtig: Titanic (1997)');
    assert.ok(await ed.locator('#report').isHidden());
    await ed.click('#checkBtn');
    await ed.waitForSelector('#report:not([hidden])');
    const rows = await ed.locator('#reportList li').allTextContents();
    assert.ok(rows.some((r) => r.includes('Runde 1 · Filme · 100') && r.includes('Antwort steht schon in der Frage')), rows.slice(0, 5).join('\n'));
    assert.ok(rows.some((r) => r.includes('Runde 1 · Filme · 100') && r.includes('Notiz beginnt nicht mit')));
    assert.ok(rows.some((r) => r.includes('Noch nicht ausgefüllt')));
    assert.match(await ed.locator('.ed-clue.issue-warn[data-cat="0"][data-row="0"] .ed-flag').first().textContent(), /Notiz|Antwort/);
    // Korrigieren lässt den Hinweis verschwinden
    await clue(0).locator('.note-field').fill('Lösung: Titanic');
    await ed.waitForFunction(() => ![...document.querySelectorAll('#reportList li')].some((li) => li.textContent.includes('Notiz beginnt')));
    // Ein Feld aus Runde 2 zeigen → Tab wechselt, Feld bekommt den Fokus
    const r2 = ed.locator('#reportList li', { hasText: 'Runde 2' }).first();
    await r2.locator('button').click();
    assert.equal(await ed.locator('.tabs button.primary').getAttribute('data-round'), '1');
    assert.ok(await ed.evaluate(() => !!document.activeElement.closest('.ed-clue, .ed-cat')));
    await ed.click('.tabs button[data-round="0"]');
  });

  await t.test('Board-Ansicht: Raster wie im Spiel, Leiste bearbeitet das Feld, Ansicht bleibt gemerkt', async () => {
    await ed.click('#viewBoard');
    assert.ok(await ed.locator('#grid').isHidden());
    assert.equal(await ed.locator('#edBoard .cell.cat').count(), 6);
    assert.equal(await ed.locator('#edBoard .cell.val').count(), 30);
    assert.equal(await ed.locator('#edBoard .cell.cat').first().textContent(), 'Filme');
    assert.equal(await ed.locator('#edBoard .cell.val.empty').count(), 29);
    const cell = ed.locator('#edBoard .cell.val[data-cat="1"][data-row="2"]');
    await cell.click();
    assert.match(await ed.locator('#drawer h3').textContent(), /Kategorie 2 · 300/);
    await ed.locator('#drawer textarea').fill('Wie heißt der Klempner von Nintendo?');
    await ed.locator('#drawer .answer-field').fill('Mario');
    await ed.waitForFunction(() => document.querySelector('#edBoard .cell.val[data-cat="1"][data-row="2"] .mini').textContent === 'Mario');
    assert.ok(!(await cell.getAttribute('class')).includes('empty'));
    assert.match(await ed.locator('#edHint').textContent(), /2 von 30 Feldern ausgefüllt/);
    // Kategorie umbenennen über die Kopfzelle
    await ed.locator('#edBoard .cell.cat').nth(1).click();
    // erst neu laden, wenn genau diese Änderung auf dem Server liegt (gespeichert wird verzögert)
    const savedOnServer = ed.waitForResponse((r) => r.url().includes('/api/sets') && r.request().method() !== 'GET' && (r.request().postData() || '').includes('Gaming'), { timeout: 15000 });
    await ed.locator('#drawer .ed-label input').fill('Gaming');
    await ed.waitForFunction(() => document.querySelectorAll('#edBoard .cell.cat')[1].textContent === 'Gaming');
    await savedOnServer;
    await ed.reload();
    await ed.waitForFunction(() => !document.getElementById('setSelect').disabled);
    assert.ok(await ed.locator('#boardView').isVisible(), 'Board-Ansicht nach dem Neuladen');
    assert.equal(await ed.locator('#edBoard .cell.cat').nth(1).textContent(), 'Gaming');
  });

  await t.test('Vorschau: TV und Handy, Multiple Choice gemischt, „Mit Lösung“ markiert die richtige', async () => {
    await ed.locator('#edBoard .cell.val[data-cat="2"][data-row="0"]').click();
    await ed.locator('#drawer textarea').fill('Welches Gewürz ist das teuerste?');
    await ed.locator('#drawer .ed-kind').selectOption('choice');
    const opts = ed.locator('#drawer .ed-opt input');
    await opts.nth(0).fill('Safran');
    await opts.nth(1).fill('Zimt');
    await ed.locator('#drawer .ed-opt-add').click();
    await opts.nth(2).fill('Vanille');
    await ed.locator('#drawer .ed-eye').click();
    await ed.waitForSelector('#preview[open]');
    assert.equal(await ed.locator('#pvTitle').textContent(), 'Vorschau · Kategorie 3 · 100');
    for (const id of ['#pvTv', '#pvPhone']) {
      assert.equal(await ed.locator(`${id} .clue-text`).textContent(), 'Welches Gewürz ist das teuerste?');
      assert.deepEqual((await ed.locator(`${id} .mc-text`).allTextContents()).sort(), ['Safran', 'Vanille', 'Zimt']);
      assert.equal(await ed.locator(`${id} .mc-opt.right`).count(), 0);
    }
    await ed.click('#pvSolution');
    assert.equal(await ed.locator('#pvTv .mc-opt.right .mc-text').textContent(), 'Safran');
    assert.equal(await ed.locator('#pvPhone .mc-opt.right .mc-text').textContent(), 'Safran');
    // Pfeiltasten blättern durch die Runde (spaltenweise)
    await ed.keyboard.press('ArrowRight');
    assert.equal(await ed.locator('#pvTitle').textContent(), 'Vorschau · Kategorie 3 · 200');
    await ed.keyboard.press('ArrowLeft');
    await ed.keyboard.press('ArrowLeft');
    assert.equal(await ed.locator('#pvTitle').textContent(), 'Vorschau · Gaming · 500');
    await ed.keyboard.press('Escape');
    await ed.waitForSelector('#preview:not([open])', { state: 'attached' });
    // Auch im Raster gibt es die Vorschau
    await ed.click('#viewEdit');
    await clue(1, 2).locator('.ed-eye').click();
    assert.equal(await ed.locator('#pvTv .clue-text').textContent(), 'Wie heißt der Klempner von Nintendo?');
    assert.equal(await ed.locator('#pvPhone .buzzer').count(), 1);
    await ed.click('#pvSolution');
    assert.equal(await ed.locator('#pvTv .clue-answer').textContent(), 'Mario');
    await ed.click('#pvClose');
  });
  assert.deepEqual(env.allErrors, []);
});
