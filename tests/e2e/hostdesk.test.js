// Host-Pult: Was man selten braucht, ist eingeklappt (Einstellungen, QR-Code nach Spielbeginn);
// die Wertungsknöpfe sind groß, wer gebuzzert hat, steht vorn.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startEnv, joinPlayer } = require('./helpers');

let env;
test.before(async () => { env = await startEnv({ JEOP_BUZZ_DELAY_MS: 200 }); });
test.after(async () => { await env.stop(); });

test('Host-Pult: eingeklappte Einstellungen, kompakter Raumcode, große Wertung', async (t) => {
  const host = await env.page({ extraInit: { noOpenSettings: true } });
  await host.goto(env.base + '/host.html');
  await host.evaluate(() => localStorage.clear());
  await host.reload();
  await host.waitForFunction(() => document.getElementById('peerStatus')?.textContent === 'online');
  for (const n of ['Anna', 'Ben', 'Alexander', 'Dora']) { await host.fill('#newName', n); await host.click('#addForm button'); }

  const code = await host.textContent('#code');
  let anna;

  await t.test('Einstellungen sind zu, Siegerehrung bleibt erreichbar', async () => {
    assert.ok(await host.isHidden('#themes'));
    assert.ok(await host.isHidden('#resetGame'));
    assert.ok(await host.isVisible('#finishBtn'));
    await host.click('#settings > summary');
    assert.ok(await host.isVisible('#themes'));
    // Doppelklick auf die Überschrift markiert keinen Text (sonst erscheint das Markier-Menü des Browsers)
    assert.equal(await host.$eval('#settings > summary', (e) => getComputedStyle(e).userSelect), 'none');
    await host.dblclick('#settings > summary');
    assert.equal(await host.evaluate(() => String(getSelection())), '');
    // … auch nicht, wenn die Einstellungen danach offen sind (dann stand „Farbschema“ markiert da)
    await host.click('#settings > summary');
    await host.dblclick('#settings > summary');
    await host.click('#settings > summary', { clickCount: 3 });
    assert.equal(await host.evaluate(() => String(getSelection())), '');
    if (!(await host.isVisible('#themes'))) await host.click('#settings > summary');
    for (const sel of ['#settings h3', '.side .panel h3', '#log']) {
      await host.dblclick(sel);
      assert.equal(await host.evaluate(() => String(getSelection())), '', sel);
    }
    assert.equal(await host.$eval('#link', (e) => getComputedStyle(e).userSelect), 'text', 'Beitrittslink bleibt markierbar');
    assert.equal(await host.$eval('#newName', (e) => getComputedStyle(e).userSelect), 'text');
    assert.equal(await host.getAttribute('#soundToggle', 'aria-pressed'), 'true');
    await host.click('#soundToggle');
    assert.equal(await host.getAttribute('#soundToggle', 'aria-pressed'), 'false');
    assert.equal(await host.textContent('#soundToggle'), '🔇 Sounds aus');
    await host.click('#soundToggle');
    await host.click('#settings > summary');
    assert.ok(await host.isHidden('#themes'));
  });

  await t.test('Namen sind in der Punkteliste ganz lesbar', async () => {
    const cut = await host.locator('.prow .pname').evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.textContent));
    assert.deepEqual(cut, []);
  });

  await t.test('„⋯“-Menü: am Zug setzen und Spieler entfernen', async () => {
    const row = host.locator('.prow').nth(1); // Ben
    assert.ok(await row.locator('.pmenu').isHidden());
    await row.locator('.pmore').click();
    // Baut sich die Liste neu auf (z. B. weil sich ein Gerät verbindet), bleibt das Menü offen
    anna = await joinPlayer(env, code, { pick: 'Anna' });
    await host.waitForFunction(() => document.querySelectorAll('#players .device').length === 1);
    assert.ok(await host.locator('.prow').nth(1).locator('.pmenu').isVisible(), 'Menü bleibt beim Neuaufbau offen');
    await row.locator('.turn-btn:text-is("🎯 Am Zug setzen")').click();
    await host.waitForSelector('.prow.has-turn .pname:text-is("Ben")');
    assert.ok(await host.locator('.prow').nth(1).locator('.pmenu').isHidden(), 'Menü schließt nach der Aktion');
    await host.locator('.prow').nth(2).locator('.pmore').click();
    await host.keyboard.press('Escape');
    assert.ok(await host.locator('.prow').nth(2).locator('.pmenu').isHidden(), 'Esc schließt');
    await host.locator('.prow').nth(3).locator('.pmore').click();
    await host.locator('.prow').nth(3).locator('.danger-item:text-is("✕ Spieler entfernen")').click(); // Rückfrage wird im Test bestätigt
    await host.waitForFunction(() => document.querySelectorAll('.prow').length === 3);
    await host.locator('.prow').nth(1).locator('.pmore').click();
    await host.locator('.prow').nth(1).locator('.turn-btn').click(); // wieder niemand am Zug
    await host.waitForFunction(() => !document.querySelector('.prow.has-turn'));
  });

  const ben = await joinPlayer(env, code, { pick: 'Ben' });
  await host.waitForFunction(() => document.querySelectorAll('#players .device').length === 2);

  await t.test('QR-Code: jederzeit ein- und ausblendbar; nach Spielbeginn von selbst eine Zeile', async () => {
    assert.ok(await host.isVisible('#qr'));
    // Auch vor dem ersten Feld (Runde 1) lässt sich der QR-Code ausblenden und wieder zeigen
    assert.equal(await host.textContent('#roomToggle'), 'QR-Code ausblenden');
    await host.click('#roomToggle');
    assert.ok(await host.isHidden('#qr'));
    assert.equal(await host.textContent('#roomToggle'), 'QR-Code zeigen');
    await host.click('#roomToggle');
    assert.ok(await host.isVisible('#qr'));
    await host.locator('.cell.val').first().click();
    await host.waitForSelector('#room.compact');
    assert.ok(await host.isHidden('#qr'));
    assert.equal((await host.textContent('#code')).length, 6, 'Raumcode bleibt lesbar');
    await host.click('#roomToggle');
    assert.ok(await host.isVisible('#qr'));
    assert.equal(await host.textContent('#roomToggle'), 'QR-Code ausblenden');
    await host.click('#roomToggle');
    assert.ok(await host.isHidden('#qr'));
  });

  await t.test('Wer gebuzzert hat, steht vorn; Wertungsknöpfe sind groß genug', async () => {
    await host.locator('.jrow').nth(0).locator('.red').click(); // Anna falsch → Buzzer öffnet
    await ben.waitForSelector('#buzzer.live', { timeout: 6000 });
    await ben.waitForTimeout(250);
    await ben.click('#buzzer');
    await host.waitForSelector('.jrow.buzzed .name:text-is("⚡ Ben")', { timeout: 6000 });
    const rows = await host.locator('.jrow').evaluateAll((els) => els.map((e) => ({ top: e.getBoundingClientRect().top, buzzed: e.classList.contains('buzzed') })));
    const first = rows.slice().sort((a, b) => a.top - b.top)[0];
    assert.ok(first.buzzed, 'gebuzzerte Zeile steht oben');
    for (const b of await host.locator('.jrow button').all()) {
      const box = await b.boundingBox();
      assert.ok(box.height >= 40 && box.width >= 80, `Knopf ${Math.round(box.width)}×${Math.round(box.height)}`);
    }
  });
  await t.test('Moduswechsel fragt nicht nach; „Rückgängig“ holt die Spieler zurück', async () => {
    await host.click('#cancel');
    let asked = false;
    host.on('dialog', () => { asked = true; });
    await host.click('#modeTeam');
    await host.waitForFunction(() => document.querySelectorAll('.prow').length === 0);
    assert.equal(asked, false, 'keine Browser-Rückfrage');
    await host.click('#undo');
    await host.waitForFunction(() => document.querySelectorAll('.prow').length === 3);
  });
  await anna.context().close();
  assert.deepEqual(env.allErrors, []);
});
