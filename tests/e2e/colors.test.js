// Farb-Rollen: Akzent = „hier kann man etwas tun“, --turn = wer dran ist, --green = richtig/Lösung.
// Geprüft in den Schemata, die gespielt werden (Nacht, Graphit) und in „Hell“.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startEnv, openHost, joinPlayer } = require('./helpers');

let env;
test.before(async () => { env = await startEnv(); });
test.after(async () => { await env.stop(); });

const roles = (page) => page.evaluate(() => {
  const probe = (v) => { const d = document.createElement('i'); d.style.color = `var(${v})`; document.body.appendChild(d); const c = getComputedStyle(d).color; d.remove(); return c; };
  const css = (sel, prop) => { const e = document.querySelector(sel); return e ? getComputedStyle(e)[prop] : null; };
  return {
    accent: probe('--accent'), turn: probe('--turn'), green: probe('--green'),
    turnChip: css('#overlayScores .score.turn', 'borderTopColor'),
    answer: css('#a', 'color'),
    meta: css('#meta', 'color'),
  };
});

test('Am Zug, Lösung und Beschriftung nutzen nicht mehr die Akzentfarbe', async () => {
  const { host, code } = await openHost(env, { names: ['Anna', 'Ben'] });
  const p = await joinPlayer(env, code, { pick: 'Ben' });
  await host.locator('.cell.val').first().click();
  await host.locator('.jrow').nth(0).locator('.green').click(); // Anna richtig → Antwort sichtbar
  await p.waitForFunction(() => document.getElementById('a').textContent !== '');
  // Grünes Aufleuchten der Punktekachel (läuft über Updates hinweg weiter) erst abklingen lassen
  await p.waitForFunction(() => !document.getAnimations().some((a) => /^tile(Up|Down)$/.test(a.animationName) && a.playState === 'running'));
  for (const theme of ['nacht', 'graphit', 'hell']) {
    await host.click(`#themes [data-theme="${theme}"], #themes button:has-text("${theme[0].toUpperCase() + theme.slice(1)}")`);
    await p.waitForFunction((t) => document.documentElement.dataset.theme === t, theme);
    const r = await roles(p);
    assert.notEqual(r.turn, r.accent, `${theme}: „am Zug“ hat eine eigene Farbe`);
    assert.equal(r.turnChip, r.turn, `${theme}: Kärtchen „am Zug“ in --turn`);
    assert.equal(r.answer, r.green, `${theme}: Lösung in --green`);
    assert.notEqual(r.meta, r.accent, `${theme}: Kategorie-Zeile ist neutral`);
  }
  assert.deepEqual(env.allErrors, []);
});
