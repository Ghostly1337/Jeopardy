// Buzzer-Rennen mit 10 Spielern + TV: Reihenfolge, Abstand in ms, Einblendung am TV, Auszeichnung
const test = require('node:test');
const assert = require('node:assert/strict');
const { startEnv, openHost, joinPlayer } = require('./helpers');

let env;
test.before(async () => { env = await startEnv({ JEOP_BUZZ_WINDOW_MS: 5000, JEOP_PING_MS: 300 }); });
test.after(async () => { await env.stop(); });

const NAMES = ['Anna', 'Ben', 'Cem', 'Dana', 'Emil', 'Fatma', 'Gina', 'Hugo', 'Ida', 'Jan'];

test('Zehn Spieler buzzern: alle sehen, wer wie viel schneller war', async (t) => {
  const { host, code } = await openHost(env, { names: NAMES });
  const phones = [];
  for (const n of NAMES) phones.push(await joinPlayer(env, code, { pick: n }));
  const tv = await joinPlayer(env, code, { viewport: { width: 1280, height: 720 } });
  await tv.click('#tvView');
  await tv.waitForSelector('body.tv .cell.cat');
  await host.waitForFunction((n) => document.querySelectorAll('#players .device').length === n, NAMES.length);

  await host.locator('.cell.val').first().click();
  await phones[0].waitForSelector('#overlay.show');
  await host.click('#buzzBtn');
  await Promise.all(phones.map((p) => p.waitForSelector('#buzzer.live')));

  // Nacheinander drücken, jeweils mit Abstand: Anna zuerst, Jan zuletzt
  await phones[0].waitForTimeout(300);
  for (const p of phones) {
    await p.click('#buzzer');
    await p.waitForTimeout(40);
  }

  await t.test('Host sieht die Reihenfolge mit Abstand zum Schnellsten', async () => {
    await host.waitForFunction(() => document.querySelector('.jrow.buzzed'), null, { timeout: 8000 });
    assert.equal(await host.textContent('.jrow.buzzed .name'), '⚡ Anna');
    const status = await host.textContent('#buzzStatus');
    const gaps = [...status.matchAll(/\(\+(\d+) ms\)|\(\+(\d),(\d\d) s\)/g)].map((m) => (m[1] ? Number(m[1]) : Number(m[2]) * 1000 + Number(m[3]) * 10));
    assert.equal(gaps.length, NAMES.length - 1, status);
    assert.deepEqual(gaps, [...gaps].sort((a, b) => a - b), 'aufsteigend sortiert');
    assert.ok(gaps[0] > 0, status);
  });

  await t.test('TV zeigt Zeit und Vorsprung unter dem Namen', async () => {
    await tv.waitForSelector('#buzzShow.go');
    assert.equal(await tv.textContent('.buzz-show-name'), '⚡ Anna');
    assert.match(await tv.textContent('.buzz-show-sub'), /^\d,\d\d s · (\d+ ms|\d,\d\d s) vor \S+$/);
    assert.ok(await tv.isVisible('.buzz-show-sub'));
  });

  await t.test('Handys: Gewinner sieht Vorsprung, die anderen ihren Rückstand', async () => {
    await phones[0].waitForFunction(() => document.getElementById('buzzInfo').textContent.startsWith('Du bist dran!'));
    assert.match(await phones[0].textContent('#buzzInfo'), /^Du bist dran! \(\d,\d\d s, (\d+ ms|\d,\d\d s) vor \S+\)$/);
    for (const p of phones.slice(1)) {
      await p.waitForFunction(() => document.getElementById('buzzInfo').textContent.startsWith('⚡ Anna war'));
      assert.match(await p.textContent('#buzzInfo'), /^⚡ Anna war (\d+ ms|\d,\d\d s) schneller: \d,\d\d s vs\. deine \d,\d\d s$/);
    }
    // Buzz-Sound kommt auf allen Geräten an
    for (const p of [...phones, tv]) await p.waitForFunction(() => window.__sfx.includes('buzz'));
  });

  await t.test('Siegerehrung: „Schnellster Reflex“', async () => {
    await host.locator('.jrow.buzzed .green').click();
    await host.click('#finishBtn');
    await tv.waitForSelector('#finish.show .awards');
    await tv.waitForTimeout(1800);
    const aw = await tv.$$eval('.award', (els) => els.map((e) => e.querySelector('.award-title').textContent + '=' + e.querySelector('.award-name').textContent));
    assert.ok(aw.includes('Schnellster Reflex=Anna'), aw.join(' | '));
  });
});
