// Handy-Ansicht der Spieler: Tafel liegt quer (Kategorie links, Werte daneben) und ist lesbar,
// der eigene Punktestand steht vorn, Joker sind groß genug, der Emoji-Knopf überdeckt nichts.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startEnv, openHost, joinPlayer } = require('./helpers');

let env;
test.before(async () => { env = await startEnv({ JEOP_BUZZ_DELAY_MS: 200 }); });
test.after(async () => { await env.stop(); });

const NAMES = ['Anna', 'Ben', 'Cem', 'Dora', 'Emil', 'Finn', 'Greta', 'Hans', 'Ida', 'Jonas'];

for (const viewport of [{ width: 390, height: 780 }, { width: 360, height: 640 }]) {
  test(`Handy ${viewport.width}×${viewport.height}: Tafel, Punktestand, Joker`, async (t) => {
    const { host, code } = await openHost(env, { names: NAMES });
    const p = await joinPlayer(env, code, { pick: 'Jonas', viewport }); // letzter in der Liste
    await p.waitForSelector('.cell.val');
    await p.waitForTimeout(700);

    await t.test('Tafel: je Kategorie eine Zeile, Name ganz lesbar, nichts außerhalb', async () => {
      const b = await p.evaluate(() => {
        const cats = [...document.querySelectorAll('#board .cell.cat')].map((e) => e.getBoundingClientRect());
        const vals = [...document.querySelectorAll('#board .cell.val')].map((e) => e.getBoundingClientRect());
        const mid = (r) => r.top + r.height / 2;
        return {
          oneColumn: cats.every((c) => Math.abs(c.left - cats[0].left) < 1),
          // Feld 0 = 100er der 1. Kategorie, Feld 1 = 100er der 2. Kategorie …
          sameRow: cats.every((c, i) => Math.abs(mid(vals[i]) - mid(c)) < 2 && vals[i].left > c.right - 1),
          clipped: [...document.querySelectorAll('#board .cell.cat')].filter((e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1).length,
          outside: [...cats, ...vals].filter((r) => r.right > window.innerWidth + 1 || r.bottom > window.innerHeight + 1 || r.left < -1).length,
          catFont: parseFloat(getComputedStyle(document.querySelector('#board .cell.cat')).fontSize),
          scroll: document.documentElement.scrollHeight <= window.innerHeight + 1,
        };
      });
      assert.deepEqual({ ...b, catFont: b.catFont >= 12 }, { oneColumn: true, sameRow: true, clipped: 0, outside: 0, catFont: true, scroll: true });
    });

    await t.test('Eigener Punktestand steht vorn und ist im Bild – auch bei 10 Spielern', async () => {
      const me = await p.evaluate(() => {
        const el = document.querySelector('#scores .score.me');
        const r = el.getBoundingClientRect();
        const all = [...document.querySelectorAll('#scores .score')];
        const pos = (e) => e.getBoundingClientRect();
        const first = all.slice().sort((a, b) => pos(a).top - pos(b).top || pos(a).left - pos(b).left)[0];
        return {
          name: el.querySelector('.score-name').textContent, first: first === el,
          inView: r.left >= -1 && r.right <= window.innerWidth + 1,
          // nichts angeschnitten: alle Kärtchen ganz im Bild, kein Name und keine Zahl gekürzt, nichts zum Wischen
          outside: all.filter((e) => pos(e).left < -1 || pos(e).right > window.innerWidth + 1 || pos(e).bottom > window.innerHeight + 1).length,
          cut: [...document.querySelectorAll('#scores .score-name, #scores .score-value')].filter((e) => e.scrollWidth > e.clientWidth + 1).length,
          scrolls: document.getElementById('scores').scrollWidth > document.getElementById('scores').clientWidth + 1,
        };
      });
      assert.deepEqual(me, { name: 'Jonas', first: true, inView: true, outside: 0, cut: 0, scrolls: false });
    });

    await t.test('Frage: Joker groß genug, Emoji-Knopf überdeckt die Kategorie-Zeile nicht', async () => {
      await host.locator('.cell.val').nth(5).click();
      await p.waitForSelector('#overlay.show');
      await p.waitForSelector('#jokerBar:not([hidden])');
      await p.waitForTimeout(900);
      for (const j of await p.locator('.joker').all()) {
        const box = await j.boundingBox();
        assert.ok(box.height >= 44, `Joker ${Math.round(box.height)} px hoch`);
      }
      const o = await p.evaluate(() => {
        const a = document.getElementById('meta').getBoundingClientRect();
        const t = document.querySelector('#reactBar .react-toggle');
        const b = t && t.offsetParent ? t.getBoundingClientRect() : null;
        const me = document.querySelector('#overlayScores .score.me').getBoundingClientRect();
        const cards = [...document.querySelectorAll('#overlayScores .score')].map((e) => e.getBoundingClientRect());
        return {
          outside: cards.filter((r) => r.left < -1 || r.right > window.innerWidth + 1 || r.bottom > window.innerHeight + 1).length,
          cut: [...document.querySelectorAll('#overlayScores .score-name, #overlayScores .score-value')].filter((e) => e.scrollWidth > e.clientWidth + 1).length,
          overlap: !!b && !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom),
          meInView: me.left >= -1 && me.right <= window.innerWidth + 1 && me.bottom <= window.innerHeight + 1,
        };
      });
      assert.deepEqual(o, { outside: 0, cut: 0, overlap: false, meInView: true });
    });
    assert.deepEqual(env.allErrors, []);
    await host.context().close();
    await p.context().close();
  });
}
