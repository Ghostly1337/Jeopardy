// Gemeinsames Gerüst für die Browser-Tests:
// - Webserver für das Repo mit denselben Bausteinen wie server.mjs: WebSocket-Relay (api/ws),
//   Fragensets im Speicher (api/sets) und api/ping – nur ohne Seitenpasswort (das prüfen die Unit-Tests)
// - Chromium über Playwright
const http = require('http');
const fs = require('fs');
const path = require('path');
const net = require('net');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '../..');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.woff2': 'font/woff2', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
};

function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

const HOST_PASSWORD = 'host-test-pw';
const GAME_PASSWORD = 'spielleiter-test-pw';
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.setEncoding('utf8');
    req.on('data', (c) => { data += c; });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

async function startEnv(init = {}) {
  const webPort = await freePort();
  // Fragenset-Speicher wie auf dem Server (mit Host-Passwort), hier im Arbeitsspeicher
  const { handleSets, memorySetStore } = await import('../../lib/sets-core.mjs');
  const setStore = memorySetStore();
  const sets = async (req, res) => {
    const u = new URL(req.url, 'http://x');
    const rawBody = req.method === 'POST' ? await readBody(req) : '';
    const headers = { get: (k) => req.headers[k.toLowerCase()] ?? null };
    const { status, json } = await handleSets({ method: req.method, query: u.searchParams, headers, rawBody }, setStore, HOST_PASSWORD);
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(json));
  };

  // Dieselbe strengere CSP im Test-Modus (Report-Only) wie server.mjs.
  // Gemeldete Verstöße (report-uri) landen in cspReports und lassen die Tests fehlschlagen.
  const { CSP_STRICT, CSP_REPORT_PATH, attachWs } = await import('../../server.mjs');
  const cspReportOnly = CSP_STRICT + '; report-uri ' + CSP_REPORT_PATH;
  const cspReports = [];

  const web = http.createServer(async (req, res) => {
    if (req.url.startsWith(CSP_REPORT_PATH)) {
      const body = await readBody(req);
      let r = {};
      try { r = JSON.parse(body)['csp-report'] || {}; } catch (e) { r = { raw: body.slice(0, 200) }; }
      cspReports.push(`${r['effective-directive'] || r['violated-directive']} blockiert=${r['blocked-uri']} seite=${r['document-uri']}`);
      res.writeHead(204);
      return res.end();
    }
    if (req.url.startsWith('/api/ping')) {
      // wie server.mjs mit gesetztem Spielleiter-Passwort; Tests bekommen es vorab (außer noGamePw)
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ ok: true, ws: true, hostGate: true }));
    }
    if (req.url.startsWith('/api/sets')) return sets(req, res);
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const file = path.join(ROOT, p);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404);
      return res.end();
    }
    res.writeHead(200, {
      'content-type': TYPES[path.extname(file)] || 'application/octet-stream',
      ...(file.endsWith('.html') ? { 'content-security-policy-report-only': cspReportOnly } : {}),
    });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((r) => web.listen(webPort, '127.0.0.1', r));
  // Dasselbe WebSocket-Relay wie server.mjs
  const { createHub } = await import('../../lib/ws-hub.mjs');
  const hub = createHub({ gamePassword: GAME_PASSWORD, hostPassword: HOST_PASSWORD });
  attachWs(web, hub, async () => ({ headers: new Headers({ 'x-real-ip': '127.0.0.1' }) }));

  const browser = await chromium.launch();
  const base = `http://127.0.0.1:${webPort}`;
  const errors = [];

  async function page({ viewport = { width: 1280, height: 800 }, extraInit = {} } = {}) {
    const ctx = await browser.newContext({ viewport });
    await ctx.route('https://img.example.com/**', (r) => r.fulfill({ body: TEST_PNG, contentType: 'image/png' }));
    await ctx.addInitScript(([vars, gamePw]) => {
      // Jeder CSP-Verstoß (auch im Test-Modus „report“) landet in der Konsole → zählt als Fehler
      document.addEventListener('securitypolicyviolation', (e) => {
        (window.__csp = window.__csp || []).push({ disposition: e.disposition, directive: e.effectiveDirective, blocked: e.blockedURI });
        if (!window.__cspExpected) console.error(`Content Security Policy (${e.disposition}): ${e.effectiveDirective} blockiert ${e.blockedURI}`);
      });
      Object.assign(window, vars);
      // Die Einstellungen im Host-Pult sind eingeklappt; Tests bedienen sie wie aufgeklappt
      // (das Einklappen selbst prüft hostdesk.test.js mit noOpenSettings)
      // Im Editor ist „Mehr“ pro Frage eingeklappt; Tests arbeiten mit aufgeklappten Details
      if (!vars.noOpenSettings) { try { localStorage.setItem('jeopardy.editorDetails', '1'); } catch (e) {} }
      if (!vars.noOpenSettings) document.addEventListener('DOMContentLoaded', () => { const d = document.getElementById('settings'); if (d) d.open = true; });
      if (gamePw && !vars.noGamePw) { try { sessionStorage.setItem('jeopardy.gamePw', gamePw); } catch (e) {} }
    // Punkte-Zählanimation standardmäßig aus, damit Tests keine Zwischenwerte lesen
    }, [{ JEOP_COUNT_MS: 0, JEOP_TEST: true, ...init, ...extraInit }, GAME_PASSWORD]);
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    // Verstöße gegen die Content-Security-Policy gelten als Fehler
    p.on('console', (m) => { if (m.type() === 'error' && /Content Security Policy/i.test(m.text())) errors.push('CSP: ' + m.text()); });
    // Dialoge bestätigen; Tests können mit p.nextDialog die Eingabe für prompt() vorgeben
    p.on('dialog', (d) => { const a = p.nextDialog; p.nextDialog = undefined; d.accept(a); });
    return p;
  }

  async function stop() {
    await browser.close();
    web.closeAllConnections();
    await new Promise((r) => web.close(r));
  }

  // Fehlerliste inklusive gemeldeter CSP-Verstöße (die meldet der Browser per report-uri)
  return { base, page, stop, errors, cspReports, get allErrors() { return [...errors, ...cspReports.map((r) => 'CSP-Report: ' + r)]; } };
}

// 1×1-Pixel-PNG als Testbild
const TEST_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

const PHONE = { width: 390, height: 844 };

// Host öffnen (frischer Zustand), optional Modus und Spieler/Teams anlegen
async function openHost(env, { names = [], mode = 'single', teamSize, viewport } = {}) {
  const host = await env.page({ viewport });
  await host.goto(env.base + '/host.html');
  await host.evaluate(() => localStorage.clear());
  await host.reload();
  await host.waitForFunction(() => document.getElementById('peerStatus')?.textContent === 'online');
  if (mode === 'team') await host.click('#modeTeam');
  if (teamSize) {
    await host.fill('#teamSize', String(teamSize));
    await host.press('#teamSize', 'Enter');
    await host.locator('#teamSize').blur();
  }
  for (const n of names) {
    await host.fill('#newName', n);
    await host.click('#addForm button');
  }
  const code = await host.textContent('#code');
  return { host, code };
}

// Spieler beitreten lassen: im Einzelmodus Namen wählen, im Team-Modus Team + eigener Name
async function joinPlayer(env, code, { pick, name, viewport = PHONE, sfx = true } = {}) {
  const p = await env.page({ viewport });
  await p.goto(env.base + '/player.html?room=' + code);
  await p.waitForSelector('#picker:not([hidden])');
  if (name) await p.fill('#pickerName', name);
  if (pick) await p.click(`.pick:has-text("${pick}")`);
  if (sfx) await p.evaluate(() => { window.__sfx = []; J.sfx = (n) => window.__sfx.push(n); });
  return p;
}

const scoresOf = (page, sel = '#scores') =>
  page.$$eval(`${sel} .score-value`, (els) => els.map((e) => e.textContent).join(','));

module.exports = { HOST_PASSWORD, GAME_PASSWORD, startEnv, openHost, joinPlayer, scoresOf, PHONE, TEST_PNG };
