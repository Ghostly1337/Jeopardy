// Fragen mit Audio-/Video-Clip sind ein Buzzer-Rennen: Der Buzzer öffnet erst, wenn der Host den
// Clip startet; wer buzzert, hält den Clip bei allen an. Wer am Zug ist, bekommt den vollen Wert,
// alle anderen den eingestellten Anteil (Standard 50 %).
const test = require('node:test');
const assert = require('node:assert/strict');
const { startEnv, joinPlayer, scoresOf } = require('./helpers');

let env;
test.before(async () => { env = await startEnv({ JEOP_BUZZ_DELAY_MS: 300 }); });
test.after(async () => { await env.stop(); });

// Gültige WAV-Datei (Stille, 8 kHz mono 8 bit, ~4 s)
function wav(n = 32000) {
  const b = Buffer.alloc(44 + n, 128);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40);
  return b;
}
const CLIP = 'data:audio/wav;base64,' + wav().toString('base64');

async function buzzCalmly(page, delay = 250) {
  await page.waitForSelector('#buzzer.live', { timeout: 6000 });
  await page.waitForTimeout(delay);
  await page.click('#buzzer');
}
const hostPlaying = (host) => host.textContent('#mediaPlay').then((t) => t.startsWith('⏸'));

test('Clip-Fragen sind ein Buzzer-Rennen', async (t) => {
  const ed = await env.page();
  await ed.goto(env.base + '/editor.html');
  await ed.evaluate(() => localStorage.clear());
  await ed.reload();
  await ed.waitForFunction(() => localStorage.getItem('jeopardy.set'));
  await ed.evaluate((clip) => {
    const s = JSON.parse(localStorage.getItem('jeopardy.set'));
    for (const c of [0, 1]) Object.assign(s.rounds[0].categories[c].clues[0], { media: clip, mediaType: 'audio' });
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
  await anna.waitForFunction(() => document.getElementById('turnBanner').textContent.includes('Anna wählt'));

  await t.test('Buzzer bleibt zu, bis der Host den Clip startet – dann für alle offen', async () => {
    await host.locator('.cell.val').nth(0).click();
    await ben.waitForSelector('#buzzer.wait');
    assert.match(await host.textContent('#buzzStatus'), /Starte den Clip/);
    await ben.waitForTimeout(800);
    assert.ok(await ben.isVisible('#buzzer.wait'), 'ohne Abspielen kein Buzzer');
    await host.click('#mediaPlay');
    await ben.waitForSelector('#buzzer.live', { timeout: 6000 });
    await anna.waitForSelector('#buzzer.live', { timeout: 6000 });
  });

  await t.test('Wer buzzert, hält den Clip an; nicht am Zug → halbe Punkte', async () => {
    assert.ok(await hostPlaying(host), 'Clip läuft');
    await buzzCalmly(ben);
    await host.waitForSelector('.jrow.buzzed .name:text-is("⚡ Ben")', { timeout: 6000 });
    await host.waitForFunction(() => document.getElementById('mediaPlay').textContent.startsWith('▶'));
    await ben.waitForFunction(() => document.getElementById('playerMedia').paused);
    const ok = host.locator('.jrow.buzzed .green');
    assert.equal(await ok.textContent(), '✓ +50');
    await ok.click();
    await anna.waitForFunction(() => document.getElementById('a').textContent !== '');
    await host.click('#close');
    await host.waitForFunction(() => [...document.querySelectorAll('.pscore')].map((e) => e.value).join(',') === '0,50');
  });

  await t.test('Wer am Zug ist, bekommt den vollen Wert; nach „falsch“ läuft der Clip weiter', async () => {
    await anna.waitForFunction(() => document.getElementById('turnBanner').textContent.includes('Ben wählt'));
    await host.locator('.cell.val').nth(1).click();
    await anna.waitForSelector('#buzzer.wait');
    await host.click('#mediaPlay');
    await buzzCalmly(anna); // Anna ist nicht am Zug …
    await host.waitForSelector('.jrow.buzzed .name:text-is("⚡ Anna")', { timeout: 6000 });
    await host.locator('.jrow.buzzed .red').click(); // … und liegt falsch
    await host.waitForFunction(() => document.getElementById('mediaPlay').textContent.startsWith('⏸'), null, { timeout: 6000 });
    await buzzCalmly(ben); // Ben ist am Zug
    await host.waitForSelector('.jrow.buzzed .name:text-is("⚡ Ben")', { timeout: 6000 });
    assert.match(await host.textContent('.jrow.buzzed .green'), /^✓ \+50$/, 'nach „falsch“ = geklaut (halbe Punkte), wie bei normalen Fragen');
    await host.click('#undo'); // Buzz zurück
    await host.click('#undo'); // „falsch“ zurück → noch niemand gewertet
    await host.waitForFunction(() => !document.querySelector('.jrow.wrong'));
    assert.equal(await host.locator('.jrow').nth(1).locator('.green').textContent(), '✓ +100', 'Ben am Zug: voller Wert');
  });
  assert.deepEqual(env.allErrors, []);
});
