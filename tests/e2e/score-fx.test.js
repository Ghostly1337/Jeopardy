// Punkte-Animation: „+400“ steigt auf, „−400“ sinkt ab, Zahl zählt hoch,
// ein zweites Update mitten in der Animation schneidet sie nicht ab, weniger Bewegung wird beachtet
const test = require('node:test');
const assert = require('node:assert/strict');
const { startEnv } = require('./helpers');

let env;
test.before(async () => { env = await startEnv(); });
test.after(async () => { await env.stop(); });

// Eigene Punkteleiste auf der Spielerseite, gefüttert wie von renderScores im Spiel
async function scorePage(opts = {}) {
  const page = await env.page({ extraInit: { JEOP_COUNT_MS: 600 } });
  if (opts.reduced) await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(env.base + '/player.html?room=TEST1');
  await page.evaluate(() => {
    const el = document.createElement('div');
    el.id = 'fxTest';
    el.className = 'scores';
    document.body.appendChild(el);
    window.__players = [{ id: 'a', name: 'Anna', score: 0 }, { id: 'b', name: 'Ben', score: 0 }];
    window.__render = (scores) => {
      if (scores) window.__players.forEach((p) => { if (p.id in scores) p.score = scores[p.id]; });
      J.renderScores(el, window.__players.map((p) => ({ ...p })), 'a', 'a');
    };
    window.__render();
  });
  return page;
}

test('Gewinn steigt auf, Abzug sinkt ab, Zahl zählt hoch', async () => {
  const page = await scorePage();
  await page.evaluate(() => window.__render({ a: 400, b: -400 }));
  const info = await page.evaluate(() => [...document.querySelectorAll('#fxTest .score')].map((t) => ({
    cls: t.className,
    delta: t.querySelector('.delta')?.textContent,
    anim: t.querySelector('.delta') && getComputedStyle(t.querySelector('.delta')).animationName,
    value: t.querySelector('.score-value').textContent,
  })));
  assert.match(info[0].cls, /fx-up/);
  assert.equal(info[0].delta, '+400');
  assert.equal(info[0].anim, 'deltaUp');
  assert.match(info[1].cls, /fx-down/);
  assert.equal(info[1].delta, '−400');
  assert.equal(info[1].anim, 'deltaDown');
  assert.notEqual(info[0].value, '400', 'startet beim alten Wert und zählt hoch');
  await page.waitForFunction(() => document.querySelector('#fxTest .score-value').textContent === '400');
  assert.deepEqual(env.allErrors, []);
});

test('Zweites Update mitten in der Animation schneidet sie nicht ab', async () => {
  const page = await scorePage();
  await page.evaluate(() => window.__render({ a: 400 }));
  await page.waitForTimeout(300);
  // z. B. Ben wird kurz danach bewertet: Annas „+400“ bleibt, läuft weiter statt neu zu starten
  await page.evaluate(() => window.__render({ b: -200 }));
  const anna = await page.evaluate(() => {
    const t = document.querySelector('#fxTest .score');
    const d = t.querySelector('.delta');
    return { delta: d?.textContent, delay: d && parseFloat(d.style.animationDelay), value: Number(t.querySelector('.score-value').textContent) };
  });
  assert.equal(anna.delta, '+400');
  assert.ok(anna.delay <= -250, 'setzt fort, Delay ' + anna.delay);
  assert.ok(anna.value > 200, 'zählt vom Zwischenstand weiter, nicht wieder ab 0: ' + anna.value);
  assert.equal(await page.textContent('#fxTest .score:nth-child(2) .delta'), '−200');
  // Nach dem Ende verschwindet der Effekt beim nächsten Update
  await page.waitForTimeout(1900);
  await page.evaluate(() => window.__render());
  assert.equal(await page.$$eval('#fxTest .delta', (d) => d.length), 0);
  assert.equal(await page.textContent('#fxTest .score-value'), '400');
});

test('Weniger Bewegung: Zahl springt sofort, „+400“ blendet nur ein', async () => {
  const page = await scorePage({ reduced: true });
  await page.evaluate(() => window.__render({ a: 400 }));
  assert.equal(await page.textContent('#fxTest .score-value'), '400');
  assert.equal(await page.$eval('#fxTest .delta', (d) => getComputedStyle(d).animationName), 'deltaFade');
  assert.equal(await page.$eval('#fxTest .score', (t) => getComputedStyle(t).animationName), 'none');
});
