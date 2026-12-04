// Startseite: Raumcode eingeben (groß, bereinigt) und beitreten; Links für die Spielleitung.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startEnv, openHost } = require('./helpers');

let env;
test.before(async () => { env = await startEnv(); });
test.after(async () => { await env.stop(); });

test('Startseite: Code wird bereinigt, zu kurze Codes erklärt, Beitreten führt in den Raum', async () => {
  const { host, code } = await openHost(env, { names: ['Anna'] });
  const p = await env.page({ viewport: { width: 390, height: 780 } });
  await p.goto(env.base + '/index.html');
  assert.equal(await p.textContent('label[for=code]'), 'Raumcode vom Host');
  await p.fill('#code', 'ab');
  assert.equal(await p.inputValue('#code'), 'AB', 'immer groß');
  await p.click('#joinBtn');
  assert.match(await p.textContent('#joinHint'), /sechs Zeichen/);
  assert.ok(p.url().endsWith('/index.html'), 'bleibt auf der Startseite');
  await p.fill('#code', ` ${code.toLowerCase().slice(0, 3)}-${code.toLowerCase().slice(3)} `); // wie aus einem Chat kopiert
  assert.equal(await p.inputValue('#code'), code);
  assert.equal(await p.textContent('#joinHint'), '');
  await p.press('#code', 'Enter');
  await p.waitForURL(`**/player.html?room=${code}`);
  await p.waitForSelector('.pick:has-text("Anna")');
  // nichts ragt aus dem Handy-Bildschirm
  await p.goto(env.base + '/index.html');
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  assert.deepEqual(await p.locator('.host-links a').allTextContents(), ['Spiel hosten', 'Fragen bearbeiten']);
  assert.deepEqual(env.allErrors, []);
  await host.context().close();
});
