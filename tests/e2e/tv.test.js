// TV-Ansicht: vom Sofa aus lesbar – große Kategorien und Frage, Punktestand als breite Leiste,
// nichts abgeschnitten und nichts zum Scrollen.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startEnv, openHost, joinPlayer } = require('./helpers');

let env;
test.before(async () => { env = await startEnv(); });
test.after(async () => { await env.stop(); });

const px = (page, sel) => page.$eval(sel, (e) => parseFloat(getComputedStyle(e).fontSize));

test('TV-Ansicht ist groß und passt ohne Scrollen', async (t) => {
  const { host, code } = await openHost(env, { names: ['Anna', 'Ben', 'Alexander', 'Dora'] });
  const tv = await joinPlayer(env, code, { viewport: { width: 1280, height: 720 } });
  const phone = await joinPlayer(env, code, { pick: 'Anna' });
  await tv.click('#tvView');
  await tv.waitForSelector('body.tv .cell.cat');
  await tv.waitForTimeout(800); // Einblend-Animationen der Tafel abwarten (sie skalieren die Felder)

  await t.test('Tafel: Kategorien groß, alles im Bild, Namen im Punktestand nicht gekürzt', async () => {
    const catPx = await px(tv, '.cell.cat');
    assert.ok(catPx >= 20, `Kategorien ${catPx}px bei ${await tv.evaluate(() => innerWidth)} px Breite`);
    assert.ok(await px(tv, '#scores .score-value') >= 48);
    const fit = await tv.evaluate(() => ({
      scroll: document.documentElement.scrollHeight <= window.innerHeight + 1,
      cut: [...document.querySelectorAll('#scores .score-name')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent),
      below: [...document.querySelectorAll('.cell, #scores .score')].filter((e) => e.getBoundingClientRect().bottom > window.innerHeight + 1).length,
    }));
    assert.deepEqual(fit, { scroll: true, cut: [], below: 0 });
  });

  await t.test('Frage: deutlich größer als am Handy, Punktestand über die Breite', async () => {
    await host.locator('.cell.val').first().click();
    await tv.waitForSelector('#overlay.show');
    await phone.waitForSelector('#overlay.show');
    await tv.waitForTimeout(900); // die Frage zoomt aus dem Feld heraus – erst danach messen
    const [big, small] = [await px(tv, '#q'), await px(phone, '#q')];
    assert.ok(big >= 60 && big > small * 1.8, `TV ${big}px, Handy ${small}px`);
    const bar = await tv.evaluate(() => {
      const r = [...document.querySelectorAll('#overlayScores .score')].map((e) => e.getBoundingClientRect());
      return { width: r[r.length - 1].right - r[0].left, cut: [...document.querySelectorAll('#overlayScores .score-name')].filter((e) => e.scrollWidth > e.clientWidth + 1).length, bottom: Math.max(...r.map((x) => x.bottom)) <= window.innerHeight + 1 };
    });
    assert.ok(bar.width > 1280 * 0.6, `Leiste ${Math.round(bar.width)} px breit`);
    assert.equal(bar.cut, 0);
    assert.ok(bar.bottom);
    assert.ok(await tv.isHidden('#buzzer'), 'kein Buzzer am TV');
  });
  assert.deepEqual(env.allErrors, []);
});
