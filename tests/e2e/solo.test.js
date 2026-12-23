// Wo der Buzzer nichts zu suchen hat: Solo-Kategorien („Song erraten“) und Fragen,
// deren Lösung schon zu sehen ist.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startEnv, joinPlayer } = require('./helpers');

let env;
test.before(async () => { env = await startEnv({ JEOP_BUZZ_DELAY_MS: 200 }); });
test.after(async () => { await env.stop(); });

const CLIP = 'data:audio/wav;base64,' + (() => {
  const n = 16000;
  const b = Buffer.alloc(44 + n, 128);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40);
  return b.toString('base64');
})();
const info = (p, text) => p.waitForFunction((t) => document.getElementById('buzzInfo').textContent === t, text);
const scores = (host, want) => host.waitForFunction((w) => [...document.querySelectorAll('.pscore')].map((e) => e.value).join(',') === w, want);

test('Solo-Kategorie und Buzzer nach dem Aufdecken', async (t) => {
  const ed = await env.page();
  await ed.goto(env.base + '/editor.html');
  await ed.evaluate(() => localStorage.clear());
  await ed.reload();
  await ed.waitForFunction(() => localStorage.getItem('jeopardy.set'));
  await ed.evaluate((clip) => {
    const s = JSON.parse(localStorage.getItem('jeopardy.set'));
    s.rounds[0].categories[0].name = 'Song erraten';
    for (const cl of s.rounds[0].categories[0].clues) Object.assign(cl, { media: clip, mediaType: 'audio' });
    localStorage.setItem('jeopardy.set', JSON.stringify(s));
  }, CLIP);

  const host = await ed.context().newPage();
  await host.goto(env.base + '/host.html');
  await host.waitForFunction(() => document.getElementById('peerStatus')?.textContent === 'online');
  for (const n of ['Anna', 'Ben']) { await host.fill('#newName', n); await host.click('#addForm button'); }
  const code = await host.textContent('#code');
  const anna = await joinPlayer(env, code, { pick: 'Anna' });
  const ben = await joinPlayer(env, code, { pick: 'Ben' });
  await host.waitForFunction(() => document.querySelectorAll('#players .device').length === 2);
  const cell = (cat, row) => host.locator('.cell.val').nth(row * 6 + cat);

  await t.test('Song: am Anfang ist nur Anna dran, der Start des Clips öffnet keinen Buzzer', async () => {
    await cell(0, 0).click();
    await info(anna, 'Du bist am Zug: einfach antworten');
    await host.click('#mediaPlay');
    await ben.waitForFunction(() => !document.getElementById('playerMedia').paused);
    await ben.waitForTimeout(500);
    assert.ok(await ben.isVisible('#buzzer.wait'));
    assert.ok(await anna.isVisible('#buzzer.mine'));
  });

  await t.test('Falsch: Buzzer öffnet für die anderen, Ben klaut für halbe Punkte', async () => {
    await host.locator('.jrow').first().locator('.red').click();
    await ben.waitForSelector('#buzzer.live');
    await anna.waitForSelector('#buzzer', { state: 'hidden' });
    await ben.waitForTimeout(250);
    await ben.click('#buzzer');
    await host.waitForSelector('.jrow.buzzed .name:text-is("⚡ Ben")', { timeout: 6000 });
    await host.locator('.jrow.buzzed .green').click();
    await scores(host, '-50,50');
    await host.click('#close');
  });

  await t.test('Nächster Song: Ben ist dran und bekommt den vollen Wert', async () => {
    await cell(0, 1).click();
    await info(ben, 'Du bist am Zug: einfach antworten');
    await host.locator('.jrow').nth(1).locator('.green').click();
    await scores(host, '-50,250');
    await host.click('#close');
  });

  await t.test('Normale Frage: Aufdecken schließt den offenen Buzzer', async () => {
    await cell(1, 0).click();
    await host.locator('.jrow').first().locator('.red').click(); // Anna falsch → Klauen
    await ben.waitForSelector('#buzzer.live');
    await host.click('#reveal');
    await ben.waitForSelector('#buzzer', { state: 'hidden' });
    assert.ok(await host.isDisabled('#buzzBtn'));
    await host.click('#close');
  });

  await t.test('✗ nach dem Aufdecken öffnet den Buzzer nicht mehr', async () => {
    await cell(1, 1).click();
    await host.click('#reveal');
    await host.locator('.jrow').nth(1).locator('.red').click();
    await anna.waitForTimeout(600);
    assert.ok(await anna.isHidden('#buzzer'));
    assert.equal(await host.textContent('#buzzBtn'), 'Buzzer öffnen');
    await host.click('#close');
  });

  await t.test('Editor: Häkchen ist bei Songs gesetzt, abwählbar und wird gespeichert', async () => {
    await ed.reload();
    await ed.waitForSelector('.ed-cat .ed-solo');
    const box = (i) => ed.locator('.ed-cat').nth(i).locator('.ed-solo input');
    assert.equal(await box(0).isChecked(), true);
    assert.equal(await box(1).isChecked(), false);
    await ed.locator('.ed-cat').nth(1).locator('> input').fill('Errate den Song');
    assert.equal(await box(1).isChecked(), true, 'folgt dem Namen');
    await box(0).uncheck();
    await ed.waitForFunction(() => JSON.parse(localStorage.getItem('jeopardy.set')).rounds[0].categories[0].solo === false);
  });
  assert.deepEqual(env.allErrors, []);
});
