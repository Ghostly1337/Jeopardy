// Fehler aus dem Komplettdurchlauf mit Testboard (23.12.2026): Siegerehrung und TV-Ansicht mit viel
// Inhalt, Joker bei Clip-Rennen, Neuladen von Host und Handy, voller Browserspeicher.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startEnv, openHost, joinPlayer, HOST_PASSWORD } = require('./helpers');

let env;
test.before(async () => { env = await startEnv({ JEOP_BUZZ_DELAY_MS: 1200 }); });
test.after(async () => { await env.stop(); });

const TV = { width: 1920, height: 1080 };
const CLIP = 'data:audio/wav;base64,' + (() => {
  const n = 16000;
  const b = Buffer.alloc(44 + n, 128);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40);
  return b.toString('base64');
})();
const cell = (host, cat, row) => host.locator('.cell.val').nth(row * 6 + cat);
const online = (host) => host.waitForFunction(() => document.getElementById('peerStatus')?.textContent === 'online');
const linked = (host, n) => host.waitForFunction((k) => document.querySelectorAll('#players .device:not(.off)').length === k, n, { timeout: 20000 });
const visible = (page, sel) => page.$eval(sel, (e) => {
  const r = e.getBoundingClientRect();
  return r.height > 0 && r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight + 1 && r.right <= innerWidth + 1;
});

test('Siegerehrung mit 12 Spielern: Sieger überall sichtbar', async () => {
  const { host, code } = await openHost(env, { names: Array.from({ length: 12 }, (_, i) => `Spieler ${i + 1}`) });
  const phone = await joinPlayer(env, code, { pick: 'Spieler 12' });
  const tv = await joinPlayer(env, code, { viewport: TV });
  await tv.click('#tvView');
  for (let i = 0; i < 12; i++) { // alle verschieden, damit neun Plätze unter dem Treppchen stehen
    await host.locator('.pscore').nth(i).fill(String(1200 - i * 100));
    await host.locator('.pscore').nth(i).press('Enter');
  }
  await host.click('#finishBtn');
  for (const p of [host, phone, tv]) {
    await p.waitForSelector('#finish.show .pod-winner');
    await p.waitForTimeout(600); // Einblenden abwarten
    assert.ok(await visible(p, '.pod-winner'), 'Sieger oben zu sehen');
    assert.ok(await visible(p, '.pod-col.p1 .pod-name'), 'Name auf Platz 1 zu sehen');
  }
  assert.ok(await visible(tv, '.pod-rest div:last-child'), 'TV zeigt auch den Letzten ohne Scrollen');
  assert.ok(await visible(tv, '#finish .finish-inner'), 'TV zeigt alles');
  await host.click('#finishBack');
  await tv.waitForSelector('#finish', { state: 'hidden' });
});

test('TV: lange Fragen, lange Wörter und Bild mit Reihenfolge passen auf den Schirm', async () => {
  const { host, code } = await openHost(env, { names: ['Anna', 'Ben'] });
  await host.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 800; c.height = 500;
    const s = J.loadSet();
    const cats = s.rounds[0].categories;
    cats[0].clues[0].q = 'Dieser Satz ist absichtlich sehr lang, damit er nicht auf den Schirm passt. '.repeat(7);
    Object.assign(cats[1].clues[0], { q: 'Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschaft', a: 'Rindfleischetikettierungsüberwachungsaufgabenübertragungsgesetz' });
    Object.assign(cats[2].clues[0], { q: 'Ordne diese Dinge', kind: 'order', a: 'Eins | Zwei | Drei | Vier | Fünf | Sechs', img: c.toDataURL('image/png') });
    J.saveSet(s);
  });
  await host.reload();
  await online(host);
  const phone = await joinPlayer(env, code, { pick: 'Anna' });
  const tv = await joinPlayer(env, code, { viewport: TV });
  await tv.click('#tvView');
  for (const c of [0, 1, 2]) {
    await cell(host, c, 0).click();
    await tv.waitForSelector('#overlay.show');
    await tv.waitForTimeout(900); // Öffnen-Animation und Bild
    for (const sel of ['#meta', '#q', '#overlayScores']) assert.ok(await visible(tv, sel), `Frage ${c}: ${sel} ganz zu sehen`);
    if (c === 2) assert.ok(await visible(tv, '#specialBox'));
    assert.ok(await phone.$eval('#overlay', (e) => e.scrollWidth <= e.clientWidth + 1), 'Handy: nichts läuft seitlich raus');
    if (c !== 2) {
      await host.click('#reveal');
      await tv.waitForFunction(() => document.getElementById('a').textContent !== '');
      await tv.waitForTimeout(500);
      assert.ok(await visible(tv, '#a'), 'Lösung ganz zu sehen');
    }
    await host.click('#cancel');
    await tv.waitForSelector('#overlay', { state: 'hidden' });
  }
  // Eine kurze Frage danach steht wieder in voller Größe da
  await cell(host, 3, 0).click();
  await tv.waitForSelector('#overlay.show');
  assert.equal(await tv.$eval('#overlay', (e) => e.style.zoom), '');
});

test('Clip-Rennen und Neuladen', async (t) => {
  const { host, code } = await openHost(env, { names: ['Anna', 'Ben', 'Cem'] });
  await host.evaluate((clip) => {
    const s = J.loadSet();
    const cats = s.rounds[0].categories;
    Object.assign(cats[0].clues[0], { media: clip, mediaType: 'audio' });
    Object.assign(cats[1].clues[0], { kind: 'estimate', a: '330' });
    Object.assign(cats[1].clues[1], { kind: 'order', a: 'Eins | Zwei | Drei' });
    Object.assign(cats[1].clues[2], { kind: 'choice', a: 'Richtig | Falsch eins | Falsch zwei' });
    J.saveSet(s);
  }, CLIP);
  await host.reload();
  await online(host);
  const anna = await joinPlayer(env, code, { pick: 'Anna' });
  const ben = await joinPlayer(env, code, { pick: 'Ben' });
  await linked(host, 2);

  await t.test('Vor dem Clip-Start kann niemand Joker einsetzen, nach dem Buzz schon', async () => {
    await cell(host, 0, 0).click();
    await anna.waitForSelector('.joker');
    assert.equal(await anna.locator('.joker:not([disabled])').count(), 0);
    await host.click('#mediaPlay');
    await anna.waitForSelector('#buzzer.live');
    await anna.waitForTimeout(250);
    await anna.click('#buzzer');
    await anna.waitForSelector('.joker[data-kind="double"]:not([disabled])');
    assert.ok(await anna.isDisabled('.joker[data-kind="pass"]'));
    await host.click('#cancel');
  });

  await t.test('Aufdecken in der Pause und Rückgängig: Buzzer öffnet trotzdem', async () => {
    await cell(host, 2, 0).click();
    await host.locator('.jrow').first().locator('.red').click();
    await host.click('#reveal');
    await host.click('#undo');
    assert.match(await host.textContent('#buzzStatus'), /öffnet gleich/);
    await ben.waitForSelector('#buzzer.live', { timeout: 6000 });
    await host.click('#cancel');
  });

  await t.test('Host lädt in der Pause neu: Buzzer öffnet trotzdem', async () => {
    await cell(host, 2, 1).click();
    await host.locator('.jrow').first().locator('.red').click();
    await host.waitForFunction(() => JSON.parse(localStorage.getItem('jeopardy.state')).current.buzz.arming);
    await host.reload();
    await online(host);
    await linked(host, 2);
    await ben.waitForSelector('#buzzer.live', { timeout: 6000 });
    await host.waitForFunction(() => document.getElementById('buzzStatus').textContent.includes('Buzzer offen'));
  });

  await t.test('Buzz während der Host neu lädt geht nicht verloren', async () => {
    await host.goto('about:blank'); // Host-Pult ist weg
    await ben.waitForTimeout(250); // unter 100 ms gälte als Frühstart
    await ben.click('#buzzer');
    await host.goto(env.base + '/host.html');
    await online(host);
    await host.waitForSelector('.jrow.buzzed .name:text-is("⚡ Ben")', { timeout: 20000 });
    await ben.waitForSelector('#buzzer.mine');
    await host.click('#cancel');
  });

  await t.test('Buzz bei schon getrennter Verbindung kommt nach dem Neuverbinden an', async () => {
    await linked(host, 2);
    await cell(host, 2, 2).click();
    await host.locator('.jrow').first().locator('.red').click();
    await ben.waitForSelector('#buzzer.live', { timeout: 6000 });
    await host.goto('about:blank');
    await ben.waitForFunction(() => !window.__jeopConn.open);
    await ben.waitForTimeout(250); // unter 100 ms gälte als Frühstart
    await ben.click('#buzzer');
    await host.goto(env.base + '/host.html');
    await online(host);
    await host.waitForSelector('.jrow.buzzed .name:text-is("⚡ Ben")', { timeout: 20000 });
    await host.click('#cancel');
  });

  await t.test('Handy lädt nach der Abgabe neu: eigene Eingabe ist wieder da', async () => {
    await linked(host, 2);
    await cell(host, 1, 0).click();
    await ben.fill('#estInput', '300');
    await ben.press('#estInput', 'Enter');
    await host.waitForFunction(() => document.getElementById('special').textContent.includes('300'));
    await ben.reload();
    await ben.waitForFunction(() => document.querySelector('.special-status')?.textContent.includes('Dein Tipp: 300 ✓'));
    assert.equal(await ben.inputValue('#estInput'), '300');
    await host.click('#cancel');

    await cell(host, 1, 1).click();
    await ben.waitForSelector('.order-list.editable');
    await ben.locator('.order-list.editable li').first().locator('button:text-is("▼")').click();
    const list = () => ben.$$eval('.order-list.editable li span', (e) => e.map((x) => x.textContent).join());
    const sent = await list();
    await ben.click('#orderSend');
    await host.waitForFunction(() => document.getElementById('special').textContent.includes('1/3'));
    await ben.reload();
    await ben.waitForFunction(() => document.getElementById('orderSend')?.textContent.startsWith('Abgegeben'));
    assert.equal(await list(), sent);
    await host.click('#cancel');

    await cell(host, 1, 2).click();
    await ben.click('.mc-opt:has-text("Falsch eins")');
    await host.waitForFunction(() => document.getElementById('special').textContent.includes('1/3'));
    await ben.reload();
    await ben.waitForSelector('.mc-opt.picked:has-text("Falsch eins")');
    assert.equal(await anna.locator('.mc-opt.picked').count(), 0, 'andere sehen nichts davon');
    await host.click('#resolveBtn');
    await ben.waitForSelector('.mc-opt.wrong:has-text("Falsch eins")');
    await ben.reload();
    await ben.waitForSelector('.mc-opt.wrong:has-text("Falsch eins")');
    await host.click('#close');
  });
});

test('Editor warnt, wenn das Set nicht in den Browserspeicher passt', async () => {
  const ed = await env.page();
  const dialogs = [];
  ed.on('dialog', (d) => dialogs.push(d.message()));
  await ed.goto(env.base + '/editor.html');
  await ed.waitForSelector('#pwForm:not([hidden])');
  await ed.fill('#hostPw', HOST_PASSWORD);
  await ed.click('#pwForm button');
  await ed.waitForFunction(() => !document.getElementById('setSelect').disabled);
  // Speicher fast füllen, dann ein Set mit großem Bild importieren
  await ed.evaluate(() => localStorage.setItem('fuellung', 'x'.repeat(4_500_000)));
  const img = 'data:image/png;base64,' + 'A'.repeat(1_200_000);
  const set = { title: 'Riesig', rounds: [{ categories: [{ name: 'Bilder', clues: [{ q: 'x', a: 'y', img }] }] }] };
  await ed.setInputFiles('#importFile', { name: 'riesig.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(set)) });
  await ed.waitForFunction(() => document.getElementById('setSource').textContent.includes('Zu groß für den Browserspeicher'));
  assert.ok(dialogs.some((m) => m.includes('„Riesig“ passt nicht in den Browserspeicher')), dialogs.join(' | '));
});

test('Keine Fehler in den Seiten', () => assert.deepEqual(env.allErrors, []));
