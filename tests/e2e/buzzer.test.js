// Buzzer: Timer, Wartezustand, Frühstart-Sperre, Anti-Spam, fairer Buzzer, Klauen
const test = require('node:test');
const assert = require('node:assert/strict');
const { startEnv, openHost, joinPlayer, scoresOf } = require('./helpers');

let env;
test.before(async () => {
  env = await startEnv({ JEOP_TIMER_MS: 2500, JEOP_BUZZ_DELAY_MS: 1000, JEOP_BUZZ_WINDOW_MS: 1200, JEOP_PING_MS: 300 });
});
test.after(async () => { await env.stop(); });

// Warten bis der Buzzer scharf ist, dann „menschlich“ drücken
async function buzzCalmly(page, delay = 250) {
  await page.waitForSelector('#buzzer.live');
  await page.waitForTimeout(delay);
  await page.click('#buzzer');
}

test('Buzzer-Ablauf mit drei Spielern', async (t) => {
  const { host, code } = await openHost(env, { names: ['Anna', 'Ben', 'Cem'] });
  const anna = await joinPlayer(env, code, { pick: 'Anna' });
  const ben = await joinPlayer(env, code, { pick: 'Ben' });
  const cem = await joinPlayer(env, code, { pick: 'Cem' });
  await host.waitForFunction(() => document.querySelectorAll('#players .device').length === 3);

  await host.locator('.cell.val').first().click();
  await anna.waitForSelector('#overlay.show');

  await t.test('Buzzer ist sofort sichtbar, aber grau; wer am Zug ist, braucht keinen', async () => {
    await cem.waitForSelector('#buzzer.wait');
    assert.equal(await cem.textContent('#buzzer'), 'Noch nicht');
    await anna.waitForSelector('#buzzer.mine[disabled]');
    assert.equal(await anna.textContent('#buzzInfo'), 'Du bist am Zug: einfach antworten');
  });

  await t.test('Buzzer-Text ist nicht markierbar', async () => {
    const sel = await anna.$eval('#buzzer', (b) => getComputedStyle(b).userSelect || getComputedStyle(b).webkitUserSelect);
    assert.equal(sel, 'none');
  });

  await t.test('Drücken auf den grauen Buzzer sperrt kurz', async () => {
    await cem.click('#buzzer');
    await cem.waitForSelector('#buzzer.locked');
    assert.equal(await cem.textContent('#buzzer'), 'Zu früh!');
    await cem.waitForSelector('#buzzer.wait', { timeout: 3000 });
  });

  await t.test('Timer läuft bei allen und meldet das Ende', async () => {
    await host.click('#timerBtn');
    await anna.waitForSelector('#timerBox:not([hidden])');
    await anna.waitForFunction(() => window.__sfx.includes('timeup'), null, { timeout: 6000 });
    assert.ok(await anna.isHidden('#timerBox'));
  });

  await t.test('Nach „falsch“ öffnet der Buzzer erst nach einer Pause', async () => {
    await host.locator('.jrow').nth(1).locator('.red').click(); // Ben falsch
    await host.waitForFunction(() => document.getElementById('buzzStatus').textContent.includes('gleich'));
    await anna.waitForSelector('#buzzer.wait'); // direkt nach ✗ noch grau
    await anna.waitForSelector('#buzzer.live', { timeout: 3000 });
    // Bens Gerät bekommt das Update evtl. etwas später als Annas: darauf warten
    await ben.waitForSelector('#buzzer', { state: 'hidden', timeout: 5000 }); // Ben lag falsch und darf nicht mehr
    assert.equal(await anna.textContent('#buzzInfo'), 'Klauen bringt +50');
  });

  await t.test('Autoklicker: Wer in der Pause drückt, ist die ganze Runde gesperrt', async () => {
    // Zurück vor die Öffnung: Ben falsch rückgängig und erneut falsch → neue Buzzer-Runde
    await host.click('#undo');
    // Erst abwarten, dass der Buzzer nach dem Rückgängig wieder zu ist – sonst sieht man über das
    // langsamere Relay kurz noch den alten offenen Buzzer und buzzert in eine beendete Runde
    await anna.waitForSelector('#buzzer.mine');
    await cem.waitForSelector('#buzzer.wait');
    const box = await cem.locator('#buzzer').boundingBox();
    await host.locator('.jrow').nth(1).locator('.red').click();
    // Skript-Klicks (Konsole/Erweiterung) zählen gar nicht – auch nicht als Frühstart
    await cem.evaluate(() => {
      window.__spam = setInterval(() => {
        document.getElementById('buzzer').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      }, 60);
    });
    // Cem drückt echt in der Pause (wie ein Klicker, der auf den Öffnungszeitpunkt zielt) …
    await cem.waitForSelector('#buzzer[data-arming="1"]');
    await cem.mouse.click(box.x + box.width / 2, box.y + box.height / 2); // sofort, ohne Playwrights Warten
    // … und gleich nach dem Öffnen nochmal – zu spät, die Runde ist für ihn gesperrt
    await cem.waitForSelector('#buzzer.locked:not([data-arming="1"])', { timeout: 5000 });
    await cem.waitForFunction(() => document.getElementById('buzzInfo').textContent === 'Zu früh gedrückt – diese Runde gesperrt');
    await cem.click('#buzzer');
    await buzzCalmly(anna, 300);
    await host.waitForFunction(() => document.querySelector('.jrow.buzzed'), null, { timeout: 5000 });
    await cem.evaluate(() => clearInterval(window.__spam));
    assert.equal(await host.textContent('.jrow.buzzed .name'), '⚡ Anna');
    assert.doesNotMatch(await host.textContent('#buzzStatus'), /Cem/, 'Cems Buzz kam gar nicht an');
    await cem.waitForFunction(() => document.getElementById('buzzInfo').textContent.includes('Anna'));
  });

  await t.test('Fairer Buzzer: langsame Verbindung wird ausgeglichen – schnellere Reaktion gewinnt', async () => {
    await host.click('#undo'); // Buzz rückgängig → Buzzer wieder offen
    await host.click('#undo'); // Ben falsch rückgängig
    await anna.waitForSelector('#buzzer.mine'); // Buzzer zu abwarten (siehe oben)
    await cem.waitForSelector('#buzzer.wait');
    // Cem hat eine langsame Leitung: Antworten brauchen 350 ms länger (der Host misst das per Ping)
    await cem.evaluate(() => {
      const c = window.__jeopConn; const orig = c.send.bind(c);
      c.send = (m) => (m && m.type === 'pong' ? setTimeout(() => orig(m), 350) : orig(m));
    });
    await cem.waitForTimeout(1200); // ein paar Pings abwarten
    await host.locator('.jrow').nth(1).locator('.red').click();
    // Cems Buzzer erscheint (simuliert) 500 ms später – seine Uhr misst die Reaktion ab dem Erscheinen
    await cem.evaluate(() => {
      const o = performance.now.bind(performance); let off = 0;
      performance.now = () => o() + off; window.__late = () => { off = -500; };
    });
    await anna.waitForSelector('#buzzer.live');
    await cem.waitForSelector('#buzzer.live');
    await cem.evaluate(() => window.__late());
    await anna.waitForTimeout(500);
    await anna.click('#buzzer'); // kommt zuerst an, Reaktion ~500 ms
    await cem.waitForTimeout(150);
    await cem.click('#buzzer'); // kommt später an, hat aber nur ~150 ms gebraucht
    await host.waitForFunction(() => document.querySelector('.jrow.buzzed'), null, { timeout: 5000 });
    assert.equal(await host.textContent('.jrow.buzzed .name'), '⚡ Cem');
    assert.match(await host.textContent('#buzzStatus'), /Cem hat gebuzzert.*danach: Anna/);
    await anna.waitForFunction(() => document.getElementById('buzzInfo').textContent.startsWith('⚡ Cem war ') && document.getElementById('buzzInfo').textContent.includes('schneller'));
  });

  await t.test('Cem klaut: halbe Punkte, Buzzer danach zu', async () => {
    await host.locator('.jrow.buzzed .green').click();
    await anna.waitForFunction(() => document.getElementById('a').textContent === 'Antwort');
    assert.equal(await scoresOf(anna, '#overlayScores'), '0,-50,50');
    assert.ok(await anna.isHidden('#buzzer'));
    const sfx = await anna.evaluate(() => window.__sfx);
    for (const s of ['open', 'tick', 'timeup', 'wrong', 'buzzopen', 'buzz', 'right']) assert.ok(sfx.includes(s), 'Sound fehlt: ' + s);
  });

  assert.deepEqual(env.allErrors, []);
});

test('Gefälschte Buzzer-Zeit gewinnt nicht gegen einen echten schnellen Druck', async () => {
  const { host, code } = await openHost(env, { names: ['Anna', 'Ben', 'Cem'] });
  const anna = await joinPlayer(env, code, { pick: 'Anna' });
  const ben = await joinPlayer(env, code, { pick: 'Ben' });
  await host.waitForFunction(() => document.querySelectorAll('#players .device').length === 2);
  await host.locator('.cell.val').nth(1).click();
  // Erste Antwort falsch → Buzzer öffnet für die anderen (Klauen)
  await host.locator('.jrow').nth(2).locator('.red').click();
  await anna.waitForSelector('#buzzer.live');
  await ben.waitForSelector('#buzzer.live');
  // Ben drückt echt nach ~250 ms; Anna wartet länger und schickt dann „101 ms“ direkt an den Host
  await ben.waitForTimeout(250);
  await ben.click('#buzzer');
  await anna.waitForTimeout(700);
  const buzzId = await host.evaluate(() => J.loadState().current.buzz.id);
  await anna.evaluate((id) => window.__jeopConn.send({ type: 'buzz', id, reaction: 101 }), buzzId);
  await host.waitForSelector('.jrow.buzzed');
  assert.match(await host.textContent('.jrow.buzzed .name'), /Ben/, 'der echte, schnellere Druck gewinnt');
  await host.context().close();
  await anna.context().close();
  await ben.context().close();
});
