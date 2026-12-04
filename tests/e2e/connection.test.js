// Runden-Intro und Verbindung: Abbrüche heilen sich selbst
const test = require('node:test');
const assert = require('node:assert/strict');
const { startEnv, openHost, joinPlayer } = require('./helpers');

let env;
test.before(async () => { env = await startEnv({ JEOP_INTRO_MS: 500 }); });
test.after(async () => { await env.stop(); });

test('Verbindung läuft über das WebSocket-Relay des Servers; nichts geht an fremde Dienste', async () => {
  const { host } = await openHost(env);
  assert.equal(await host.evaluate(() => J.net.mode), 'ws');
  assert.equal(await host.evaluate(() => typeof window.Peer), 'undefined', 'PeerJS ist nicht mehr geladen');
  assert.equal(await host.locator('#turnBox').count(), 0, 'keine Verbindungshilfe mehr');
  const csp = await host.getAttribute('meta[http-equiv="Content-Security-Policy"]', 'content');
  assert.match(csp, /connect-src 'self';/);
  await host.context().close();
});

test('Runden-Intro bei Host und Spieler', async (t) => {
  const { host, code } = await openHost(env, { names: ['Anna'] });
  const p = await joinPlayer(env, code, { pick: 'Anna', viewport: { width: 1280, height: 800 } });

  await t.test('Intro beginnt mit „Runde 1“, Kategorien bleiben verdeckt', async () => {
    await host.click('#introBtn');
    await p.waitForSelector('#intro.show');
    assert.equal(await p.textContent('#intro .intro-title'), 'Runde 1');
    assert.equal(await p.locator('#board .cell.cat.hidden-cat').count(), 6);
    assert.ok(!(await p.textContent('#board')).includes('Kategorie'), 'Namen noch nicht im Spieler-DOM');
  });

  await t.test('Host und Spieler sehen denselben Kategorienamen', async () => {
    await p.waitForFunction(() => document.querySelector('#intro .intro-title').textContent === 'Kategorie 3');
    await host.waitForFunction(() => document.querySelector('#intro .intro-title').textContent === 'Kategorie 3');
  });

  await t.test('Während des Intros öffnet ein Klick keine Frage', async () => {
    await host.locator('.cell.val').first().click({ force: true }).catch(() => {});
    assert.ok(await host.isHidden('#clue'));
  });

  await t.test('Intro endet, alle Kategorien sichtbar, Sounds kamen an', async () => {
    await p.waitForSelector('#intro:not(.show)', { state: 'attached', timeout: 10000 });
    assert.equal(await p.locator('#board .cell.cat.hidden-cat').count(), 0);
    const sfx = await p.evaluate(() => window.__sfx);
    assert.equal(sfx[0], 'intro');
    assert.equal(sfx.filter((x) => x === 'catreveal').length, 6);
  });

  await t.test('Rundenwechsel startet das Intro, Überspringen beendet es', async () => {
    await host.click('#r1');
    await p.waitForFunction(() => document.querySelector('#intro .intro-title').textContent === 'Runde 2');
    assert.equal(await p.textContent('#intro .intro-sub'), '200 – 1000 Punkte');
    await host.click('#introSkip');
    await p.waitForSelector('#intro:not(.show)', { state: 'attached' });
    await host.locator('.cell.val').first().click();
    await p.waitForSelector('#overlay.show');
  });
  await host.context().close();
  await p.context().close();
});

// WebSocket-Relay: Bricht die Verbindung ab (Funkloch), bauen Spieler und Host sie selbst neu auf –
// mit derselben Kennung, das Spiel läuft ohne neues Beitreten weiter.
test('Verbindungsabbruch heilt sich selbst', async () => {
  const { host, code } = await openHost(env, { names: ['Anna'] });
  const p = await joinPlayer(env, code, { pick: 'Anna' });
  await host.waitForFunction(() => document.querySelectorAll('#players .device').length === 1);

  await p.evaluate(() => window.__jeopConn.ws.close()); // Spieler-Verbindung kappen
  await p.waitForFunction(() => window.__jeopConn.ready === true, null, { timeout: 10000 });
  await host.locator('.cell.val').nth(0).click();
  await p.waitForSelector('#overlay.show');
  assert.equal(await p.textContent('#me'), 'Du: Anna', 'kein neues Beitreten nötig');

  await host.evaluate(() => window.__peer.ws.close()); // Host-Verbindung kappen
  await host.waitForFunction(() => window.__peer.ready === true, null, { timeout: 10000 });
  await host.click('#close');
  await p.waitForSelector('#overlay:not(.show)', { state: 'attached', timeout: 10000 });
  assert.equal(await host.locator('#players .device').count(), 1, 'Spieler bleibt verbunden');
  assert.deepEqual(env.allErrors, []);
  await host.context().close();
  await p.context().close();
});
