// Gemeinsame Logik für Editor, Host und Spieleransicht.
(function () {
  const CATS = 6;
  const ROWS = 5;
  const ROUNDS = 2;
  const SET_KEY = 'jeopardy.set';
  // Bei jeder Änderung am Spiel-Code hochzählen: Handys mit anderem Stand laden sich dann neu,
  // statt z. B. neue Fragearten falsch anzuzeigen.
  const APP_VERSION = '2026-12-24.1';
  const STATE_KEY = 'jeopardy.state';
  const ROOM_KEY = 'jeopardy.room';
  const PEER_PREFIX = 'jeop-ghostly-';

  // Runde 1: 100–500, Runde 2: 200–1000
  function pointsFor(round, row) {
    return (row + 1) * 100 * (round + 1);
  }

  // Falsche Antwort kostet die Hälfte des Feldwerts
  function penaltyFor(round, row) {
    return pointsFor(round, row) / 2;
  }

  // Geklaute Frage (nach einer falschen Antwort) bringt nur die Hälfte
  function stealFor(round, row) {
    return pointsFor(round, row) / 2;
  }

  function defaultSet() {
    return {
      title: 'Jeopardy',
      rounds: Array.from({ length: ROUNDS }, (_, r) => ({
        categories: Array.from({ length: CATS }, (_, c) => ({
          name: `Kategorie ${r * CATS + c + 1}`,
          clues: Array.from({ length: ROWS }, (_, row) => ({
            q: `Frage für ${pointsFor(r, row)}`,
            a: 'Antwort',
            img: '',
            note: '',
          })),
        })),
      })),
    };
  }

  // Bringt beliebiges (z. B. importiertes) JSON in die erwartete Form.
  function normalizeSet(raw) {
    const base = defaultSet();
    if (!raw || typeof raw !== 'object') return base;
    base.title = typeof raw.title === 'string' ? raw.title : base.title;
    for (let r = 0; r < ROUNDS; r++) {
      const rr = raw.rounds && raw.rounds[r];
      for (let c = 0; c < CATS; c++) {
        const cc = rr && rr.categories && rr.categories[c];
        if (!cc) continue;
        const cat = base.rounds[r].categories[c];
        if (typeof cc.name === 'string') cat.name = cc.name;
        if (typeof cc.solo === 'boolean') cat.solo = cc.solo;
        for (let row = 0; row < ROWS; row++) {
          const cl = cc.clues && cc.clues[row];
          if (!cl) continue;
          if (typeof cl.q === 'string') cat.clues[row].q = cl.q;
          if (typeof cl.a === 'string') cat.clues[row].a = cl.a;
          const img = safeImg(cl.img);
          if (img) cat.clues[row].img = img;
          if (typeof cl.note === 'string') cat.clues[row].note = cl.note;
          if (cl.pixel === true && img) cat.clues[row].pixel = true;
          else if (cl.zoom === true && img) {
            cat.clues[row].zoom = true;
            const at = cl.zoomAt;
            if (at && Number.isFinite(at.x) && Number.isFinite(at.y)) {
              cat.clues[row].zoomAt = { x: Math.min(1, Math.max(0, at.x)), y: Math.min(1, Math.max(0, at.y)) };
            }
          }
          if (CLUE_KINDS.includes(cl.kind)) cat.clues[row].kind = cl.kind;
          const media = safeMedia(cl.media); // ungültige oder zu große Clips fallen beim Laden/Import weg
          if (media) {
            cat.clues[row].media = media;
            cat.clues[row].mediaType = mediaTypeOf({ media, mediaType: cl.mediaType });
          }
          if (HINT_TYPES.some((t) => t.id === cl.hint) && cl.hint !== 'letters') cat.clues[row].hint = cl.hint;
          if (cl.hint === 'custom' && typeof cl.hintText === 'string') cat.clues[row].hintText = cl.hintText.slice(0, 200);
        }
      }
    }
    return base;
  }

  // Nur Web-Adressen oder hochgeladene Bilder zulassen (kein javascript: o. ä.)
  function safeImg(v) {
    if (typeof v !== 'string') return '';
    v = v.trim();
    return /^https?:\/\//i.test(v) || /^data:image\/(png|jpe?g|gif|webp);base64,/i.test(v) ? v : '';
  }

  // ---------- Audio-/Video-Clips ----------
  // Erlaubt: https-Links oder hochgeladene Clips als data:audio/… bzw. data:video/… (base64).
  // Kein http (wird auf https-Seiten ohnehin blockiert), kein HTML/SVG, kein javascript:.
  const MEDIA_LIMITS = { audio: 1_500_000, video: 2_000_000 }; // Bytes der Datei
  const MEDIA_DATA_RE = /^data:(audio|video)\/[a-z0-9.+-]+(;codecs=[^;,"'<>]+)?;base64,[a-z0-9+/=]+$/i;
  const MEDIA_VIDEO_EXT = /\.(mp4|webm|mov|m4v|ogv)$/i;
  const mediaDataMax = (kind) => Math.ceil(MEDIA_LIMITS[kind] * 4 / 3) + 200; // base64-Länge inkl. Kopf
  function safeMedia(v) {
    if (typeof v !== 'string') return '';
    v = v.trim();
    const m = /^data:(audio|video)\//i.exec(v);
    if (m) return v.length <= mediaDataMax(m[1].toLowerCase()) && MEDIA_DATA_RE.test(v) ? v : '';
    if (!/^https:\/\//i.test(v) || v.length > 2000) return '';
    try { const u = new URL(v); return u.protocol === 'https:' && u.hostname ? u.href : ''; } catch (e) { return ''; }
  }
  // 'audio' | 'video' (aus der Frage, dem data:-Typ oder der Dateiendung) oder null ohne gültigen Clip
  function mediaTypeOf(clue) {
    const src = clue && safeMedia(clue.media);
    if (!src) return null;
    const m = /^data:(audio|video)\//i.exec(src);
    if (m) return m[1].toLowerCase();
    if (clue.mediaType === 'audio' || clue.mediaType === 'video') return clue.mediaType;
    try { return MEDIA_VIDEO_EXT.test(new URL(src).pathname) ? 'video' : 'audio'; } catch (e) { return 'audio'; }
  }
  // Solo-Kategorie: Zuerst antwortet nur, wer am Zug ist (kein Buzzer-Rennen). Nach ✗ wird normal geklaut.
  // Im Editor umschaltbar (cat.solo). Ohne Angabe gelten Song-Kategorien als solo: der Name
  // („Song erraten“, „Errate den Song“) oder mindestens drei Audio-Clips.
  const SONG_NAME_RE = /\bsongs?\b.*\berrat|\berrat.*\bsongs?\b/i;
  function isSoloCat(cat) {
    if (!cat) return false;
    if (typeof cat.solo === 'boolean') return cat.solo;
    return SONG_NAME_RE.test(cat.name || '') || (cat.clues || []).filter((cl) => mediaTypeOf(cl) === 'audio').length >= 3;
  }
  // Upload prüfen → Fehlertext oder null
  function mediaFileError(file) {
    if (!file) return 'Keine Datei gewählt.';
    const type = file.type && file.type.split('/')[0];
    if (type !== 'audio' && type !== 'video') return 'Das ist keine Audio- oder Videodatei.';
    const max = MEDIA_LIMITS[type];
    if (file.size > max) {
      return `Die ${type === 'audio' ? 'Audiodatei' : 'Videodatei'} ist zu groß (${(file.size / 1e6).toFixed(1)} MB). ` +
        `Erlaubt sind höchstens ${(max / 1e6).toFixed(1).replace('.0', '')} MB – kürze den Clip oder nutze einen Link.`;
    }
    return null;
  }

  // Hochgeladenes Bild verkleinern (max. 1000 px, JPEG), damit es in den Browserspeicher
  // passt und schnell an die Spieler übertragen wird.
  function compressImage(file, max = 1000, quality = 0.75) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, max / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff'; // transparente PNGs nicht schwarz werden lassen
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Bild konnte nicht gelesen werden')); };
      img.src = url;
    });
  }

  // ---------- Joker ----------
  // Jeder Spieler bzw. jedes Team hat jeden Joker einmal pro Spiel (über beide Runden). Einsetzen
  // darf nur, wer gerade dran ist, und pro Frage höchstens einen Joker.
  const JOKERS = [
    { id: 'double', icon: '🎲', name: 'Doppelt oder nichts', desc: 'Richtig: doppelte Punkte · Falsch: voller Abzug' },
    { id: 'hint', icon: '💡', name: 'Tipp', desc: 'Ein Tipp zur Antwort – nur für dich' },
    { id: 'pass', icon: '👉', name: 'Weitergeben', desc: 'Wer am Zug ist, gibt die Frage an jemand anderen weiter' },
  ];
  const jokerInfo = (id) => JOKERS.find((j) => j.id === id) || null;

  // Darf pid den Joker jetzt einsetzen? → null wenn ja, sonst ein kurzer Grund.
  // cur: aktuelle Frage (Host-Zustand oder öffentlicher Zustand), players: [{id, usedJokers}]
  function jokerBlock(kind, { cur, players, turn, pid, target }) {
    if (!jokerInfo(kind)) return 'Unbekannter Joker';
    const p = players.find((x) => x.id === pid);
    if (!p) return 'Nur für Spieler';
    if ((p.usedJokers || []).includes(kind)) return 'Schon benutzt';
    if (!cur) return 'Erst wenn eine Frage offen ist';
    if (cur.kind && cur.kind !== 'normal') return 'Nicht bei dieser Frageart';
    if (kind === 'hint' && cur.noHint) return 'Bei dieser Frage gibt es keinen Tipp';
    const judged = cur.judged || {};
    const buzz = cur.buzz || {};
    const jk = cur.jokers || {};
    if (cur.revealed || Object.values(judged).includes('right')) return 'Frage ist schon gelöst';
    if (judged[pid]) return 'Du hast schon geantwortet';
    // Höchstens ein Joker pro Person/Team und Frage
    if ((jk.double || []).includes(pid) || (jk.hint || []).includes(pid) || (jk.pass && jk.pass.from === pid)) {
      return 'Nur ein Joker pro Frage';
    }
    if (whoIsUp(cur, turn) !== pid) return 'Nur wenn du dran bist';
    if (kind === 'pass') {
      if (pid !== turn || jk.pass || buzz.winner) return 'Nur wer am Zug ist, vor der ersten Antwort';
      if (target === undefined) return null; // Ziel wird gleich gewählt
      if (target === pid || !players.some((x) => x.id === target)) return 'Ungültiges Ziel';
      return null;
    }
    return null;
  }

  // Wer muss gerade antworten? Gebuzzert → der Buzzer-Gewinner; weitergegeben → das Ziel;
  // sonst vor der ersten Antwort, wer am Zug ist. Bei offenem Buzzer ist niemand dran, bei
  // Clip-Rennen (mediaRace/race) auch vor dem Start nicht: dort zählt nur der Buzzer.
  function whoIsUp(cur, turn) {
    if (!cur || cur.revealed) return null;
    const judged = cur.judged || {};
    const buzz = cur.buzz || {};
    const jk = cur.jokers || {};
    if (Object.values(judged).includes('right')) return null;
    if (buzz.winner && !judged[buzz.winner]) return buzz.winner;
    if (buzz.open || buzz.arming || cur.mediaRace || cur.race) return null;
    if (jk.pass && !judged[jk.pass.to]) return jk.pass.to;
    if (!Object.keys(judged).length) return turn || null;
    return null;
  }

  // Tipp: „Mona Lisa“ → „M _ _ _   L _ _ _“. Ziffern werden nie verraten (sonst wäre „6“ die Antwort).
  function hintPattern(answer) {
    return String(answer || '').trim().split(/\s+/).filter(Boolean).map((word) => [...word].map((ch, i) => {
      if (/\p{L}/u.test(ch)) return i === 0 ? ch.toUpperCase() : '_';
      if (/\p{N}/u.test(ch)) return '_';
      return ch;
    }).join(' ')).join('   ');
  }

  // Tipp-Arten, im Editor pro Frage wählbar. Ohne Angabe: Anfangsbuchstaben + Länge.
  const HINT_TYPES = [
    { id: 'letters', label: 'Anfangsbuchstaben + Länge' },
    { id: 'length', label: 'Nur die Länge' },
    { id: 'first', label: 'Nur der erste Buchstabe' },
    { id: 'firstlast', label: 'Erster und letzter Buchstabe' },
    { id: 'words', label: 'Anzahl der Wörter' },
    { id: 'custom', label: 'Eigener Tipp-Text' },
    { id: 'none', label: 'Kein Tipp möglich' },
  ];
  const hintType = (clue) => (clue && HINT_TYPES.some((t) => t.id === clue.hint) ? clue.hint : 'letters');
  // Wörter der Antwort maskieren; keep(i, n) entscheidet, welche Buchstaben sichtbar bleiben. Ziffern nie.
  function maskAnswer(answer, keep) {
    return String(answer || '').trim().split(/\s+/).filter(Boolean).map((word) => {
      const chars = [...word];
      const letters = chars.map((ch, i) => (/\p{L}/u.test(ch) ? i : -1)).filter((i) => i >= 0);
      return chars.map((ch, i) => {
        if (/\p{L}/u.test(ch)) return keep(letters.indexOf(i), letters.length) ? (i === letters[0] ? ch.toUpperCase() : ch) : '_';
        if (/\p{N}/u.test(ch)) return '_';
        return ch;
      }).join(' ');
    }).join('   ');
  }
  // Text, den der Tipp-Joker zeigt, oder null bei „Kein Tipp möglich“
  function hintFor(clue) {
    const a = clue ? clue.a : '';
    switch (hintType(clue)) {
      case 'none': return null;
      case 'length': return maskAnswer(a, () => false);
      case 'first': {
        const m = String(a || '').match(/\p{L}/u);
        return m ? `Beginnt mit „${m[0].toUpperCase()}“` : maskAnswer(a, () => false);
      }
      case 'firstlast': return maskAnswer(a, (i, n) => i === 0 || i === n - 1);
      case 'words': {
        const n = String(a || '').trim().split(/\s+/).filter(Boolean).length;
        return n === 1 ? 'Ein Wort' : `${n} Wörter`;
      }
      case 'custom': {
        const t = String((clue && clue.hintText) || '').trim();
        return t || hintPattern(a);
      }
      default: return hintPattern(a);
    }
  }

  // Punkte unter Berücksichtigung von „Doppelt oder nichts“
  // Punkteverteilung: Wer am Zug ist, bekommt den vollen Wert; alle anderen Richtigen nur einen
  // Anteil (Einstellung im Host-Pult). Klauen, Abzüge und „Doppelt oder nichts“ bleiben unberührt.
  const OTHER_SHARES = [100, 75, 50, 25, 0];
  const DEFAULT_OTHER_SHARE = 50;
  const cleanShare = (v) => (OTHER_SHARES.includes(Number(v)) ? Number(v) : DEFAULT_OTHER_SHARE);
  const shareOf = (value, pct) => Math.round((value * pct) / 100);

  // active: am Zug (oder niemand ist am Zug) · otherShare: Anteil in % für alle anderen
  function judgePoints(round, row, { stolen, double, active = true, otherShare = 100 }) {
    const value = pointsFor(round, row);
    const base = stolen ? stealFor(round, row) : value;
    if (double) return { gain: base * 2, penalty: value };
    const gain = stolen || active ? base : shareOf(value, cleanShare(otherShare));
    return { gain, penalty: penaltyFor(round, row) };
  }

  // ---------- Verpixelte Bilder ----------
  // Bild startet grob verpixelt und wird per Knopf schärfer. Werte = Pixel an der längeren Seite;
  // nach der letzten Stufe (oder beim Aufdecken) sieht man das echte Bild.
  const PIXEL_STEPS = [6, 10, 16, 28];

  // Aktuelle Pixelstufe oder null, wenn das echte Bild gezeigt werden darf
  // Zoom-Bild: Vergrößerungsfaktor je Stufe (12 = nur ein Zwölftel der Breite sichtbar)
  const ZOOM_STEPS = [12, 6, 3, 1.6];
  const imgSteps = (clue) => (clue && clue.pixel ? PIXEL_STEPS : clue && clue.zoom ? ZOOM_STEPS : null);
  const imgMode = (clue) => (clue && clue.pixel ? 'pixel' : clue && clue.zoom ? 'zoom' : null);

  // Aktuelle Stufe (verpixelt oder gezoomt) oder null, wenn das echte Bild gezeigt werden darf
  function pixelLevel(clue, cur) {
    const steps = imgSteps(clue);
    if (!steps || !safeImg(clue.img) || !cur || cur.revealed) return null;
    const lvl = Math.max(0, Math.floor(cur.pixel || 0));
    return lvl < steps.length ? lvl : null;
  }

  // Zoom: Ausschnitt um den Fokuspunkt (0–1, Standard Bildmitte), auf 480 px Breite gebracht.
  // Wie beim Verpixeln bekommen die Spieler nur diesen Ausschnitt, nie das ganze Bild.
  function zoomCrop(src, factor, at) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      if (!/^data:/i.test(src)) img.crossOrigin = 'anonymous';
      img.onload = () => {
        const W = img.naturalWidth, H = img.naturalHeight;
        const w = W / factor, h = H / factor;
        const cx = (at && at.x != null ? at.x : 0.5) * W, cy = (at && at.y != null ? at.y : 0.5) * H;
        const x = Math.min(W - w, Math.max(0, cx - w / 2)), y = Math.min(H - h, Math.max(0, cy - h / 2));
        const canvas = document.createElement('canvas');
        canvas.width = 480;
        canvas.height = Math.max(1, Math.round(480 * h / w));
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, x, y, w, h, 0, 0, canvas.width, canvas.height);
        try {
          resolve(canvas.toDataURL('image/jpeg', 0.8));
        } catch (e) {
          reject(new Error('Bild lässt sich nicht zoomen – bitte hochladen statt verlinken'));
        }
      };
      img.onerror = () => reject(new Error('Bild lässt sich nicht zoomen – bitte hochladen statt verlinken'));
      img.src = src;
    });
  }

  // ---------- Schätzfrage und Reihenfolge ----------
  const CLUE_KINDS = ['estimate', 'order', 'choice'];
  const isSpecialKind = (k) => CLUE_KINDS.includes(k);

  // „330 m“, „1.234,5“, „384 400 km“, „-12“ → Zahl (deutsches und englisches Format)
  function parseNumber(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    let s = String(v || '').replace(/[\s\u00a0']/g, '');
    const m = s.match(/-?[\d.,]+/);
    if (!m) return null;
    s = m[0];
    if (s.includes(',') && s.includes('.')) {
      s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    } else if (s.includes(',')) {
      s = s.replace(',', '.'); // nur Komma: Dezimalkomma (deutsch)
    } else if (/^-?[1-9]\d{0,2}(\.\d{3})+$/.test(s)) { // 1.234 / 384.400: Tausenderpunkte
      s = s.replace(/\./g, '');
    }
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }

  // Wer liegt am nächsten? (Gleichstand: alle) → ids
  function estimateWinners(guesses, answer) {
    const ids = Object.keys(guesses).filter((id) => Number.isFinite(guesses[id]));
    if (!ids.length || !Number.isFinite(answer)) return [];
    const best = Math.min(...ids.map((id) => Math.abs(guesses[id] - answer)));
    return ids.filter((id) => Math.abs(guesses[id] - answer) === best);
  }

  // Reihenfolge: Antwort „A | B | C | D“ in richtiger Reihenfolge
  const orderItems = (answer) => String(answer || '').split('|').map((x) => x.trim()).filter(Boolean);
  // Gemischte Reihenfolge, die nie zufällig schon stimmt
  // Kryptografischer Zufall in [0, 1) – für Raumcodes und das Mischen der Antworten,
  // damit sich nichts aus früheren Werten vorhersagen lässt. Fallback nur ohne Web Crypto.
  function cryptoRandom() {
    try {
      const a = new Uint32Array(1);
      crypto.getRandomValues(a);
      return a[0] / 4294967296;
    } catch (e) {
      return Math.random();
    }
  }
  function shufflePerm(n, rnd = cryptoRandom) {
    const p = [...Array(n).keys()];
    if (n < 2) return p;
    do {
      for (let i = n - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1));
        [p[i], p[j]] = [p[j], p[i]];
      }
    } while (p.every((v, i) => v === i));
    return p;
  }
  // Echte Zufallsmischung (darf auch unverändert bleiben) – für Multiple Choice. shufflePerm passt nicht:
  // Bei zwei Optionen (Fakt/Fake) bliebe nur das Vertauschen, die Lösung stünde immer an Position B.
  // Zwei-Wege-Fragen (Fakt/Fake, Wahr/Falsch, Ja/Nein) stehen immer in derselben Reihenfolge,
  // damit die Position nie etwas verrät; alles andere wird zufällig gemischt.
  const FIXED_PAIRS = [['fakt', 'fake'], ['wahr', 'falsch'], ['richtig', 'falsch'], ['ja', 'nein'], ['true', 'false']];
  function choicePerm(items, rnd = cryptoRandom) {
    if (items.length === 2) {
      const low = items.map((s) => String(s).trim().toLowerCase());
      const pair = FIXED_PAIRS.find((p) => p.includes(low[0]) && p.includes(low[1]) && low[0] !== low[1]);
      if (pair) return pair.map((w) => low.indexOf(w));
    }
    return randomPerm(items.length, rnd);
  }
  function randomPerm(n, rnd = cryptoRandom) {
    const p = [...Array(n).keys()];
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [p[i], p[j]] = [p[j], p[i]];
    }
    return p;
  }
  // Gültige Abgabe: eine Permutation von 0..n-1 (Indizes der Original-Reihenfolge)
  const isPerm = (a, n) => Array.isArray(a) && a.length === n && [...a].sort((x, y) => x - y).every((v, i) => v === i);
  const orderCorrect = (a) => Array.isArray(a) && a.every((v, i) => v === i);

  // Bild auf wenige Pixel verkleinern (nur im Browser des Hosts). Die Spieler bekommen nur
  // dieses Mini-Bild und vergrößern es per CSS – das echte Bild erreicht sie erst beim Aufdecken.
  function pixelate(src, blocks) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      if (!/^data:/i.test(src)) img.crossOrigin = 'anonymous';
      img.onload = () => {
        const scale = blocks / Math.max(img.naturalWidth, img.naturalHeight);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        try {
          resolve(canvas.toDataURL('image/png'));
        } catch (e) {
          reject(new Error('Bild lässt sich nicht verpixeln – bitte hochladen statt verlinken'));
        }
      };
      img.onerror = () => reject(new Error('Bild lässt sich nicht verpixeln – bitte hochladen statt verlinken'));
      img.src = src;
    });
  }

  // Import einer Set-Datei: Größe, JSON-Form und Fragearten prüfen, dann normalisieren.
  // Wirft einen Fehler mit verständlicher Meldung; der Inhalt wird nie als Code ausgeführt.
  const MAX_SET_FILE_BYTES = 8 * 1024 * 1024;
  function parseSetFile(text, size = String(text || '').length) {
    if (size > MAX_SET_FILE_BYTES) throw new Error('Die Datei ist zu groß (höchstens 8 MB).');
    let data;
    try { data = JSON.parse(text); } catch (e) { throw new Error('Keine gültige JSON-Datei'); }
    if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data.rounds)) throw new Error('Kein gültiges Fragenset');
    // Unbekannte Fragearten (Datei ist neuer als diese Seite) nicht still verwerfen
    const unknown = data.rounds.flatMap((r) => (r && Array.isArray(r.categories) ? r.categories : []))
      .flatMap((c) => (c && Array.isArray(c.clues) ? c.clues : []))
      .some((cl) => cl && cl.kind && !CLUE_KINDS.includes(cl.kind));
    if (unknown) throw new Error('Das Set nutzt Fragearten, die diese Seite noch nicht kennt. Bitte die Seite neu laden (Strg+Shift+R) und nochmal importieren.');
    return normalizeSet(data);
  }

  // Prüfbericht für den Editor: findet leere Felder, kaputte Sonderfragen und typische Fehler
  // beim Fragenschreiben (Notiz ohne „Lösung:“, Antwort steht in der Frage, doppelte Antworten).
  // Liefert [{ round, cat, row, level: 'bad' | 'warn', msg }]; row -1 = Kategoriename.
  // Feld ist noch leer oder hat nur den Platzhalter aus defaultSet („Frage für 300“ / „Antwort“)
  function isBlankClue(cl, round, row) {
    const q = String(cl.q || '').trim();
    const a = String(cl.a || '').trim();
    if (cl.img || cl.media) return false;
    return (!q && !a) || (q === `Frage für ${pointsFor(round, row)}` && a === 'Antwort' && !cl.kind);
  }
  function checkSet(set) {
    const out = [];
    const norm = (v) => String(v || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9ß]+/g, ' ').trim();
    const seen = new Map();
    const rounds = (set && Array.isArray(set.rounds)) ? set.rounds : [];
    rounds.forEach((r, ri) => (r.categories || []).forEach((cat, ci) => {
      const catName = String(cat.name || '').trim();
      if (!catName) out.push({ round: ri, cat: ci, row: -1, level: 'bad', msg: 'Kategorie hat keinen Namen' });
      else if (/^Kategorie \d+$/.test(catName)) out.push({ round: ri, cat: ci, row: -1, level: 'warn', msg: `Kategorie heißt noch „${catName}“` });
      (cat.clues || []).forEach((cl, row) => {
        const add = (level, msg) => out.push({ round: ri, cat: ci, row, level, msg });
        const q = String(cl.q || '').trim();
        const a = String(cl.a || '').trim();
        const hasMedia = !!(cl.img || cl.media);
        if (isBlankClue(cl, ri, row)) return add('bad', 'Noch nicht ausgefüllt');
        if (!q && !hasMedia) add('bad', 'Frage fehlt');
        if (!a) add('bad', cl.kind === 'estimate' ? 'Richtige Zahl fehlt' : 'Antwort fehlt');
        const note = String(cl.note || '').trim();
        if (note && !/^lösung\s*:/i.test(note)) add('warn', 'Notiz beginnt nicht mit „Lösung: …“');
        if (!a) return;
        const items = orderItems(a);
        if (cl.kind === 'choice' && items.length < 2) add('bad', 'Multiple Choice braucht mindestens 2 Antworten');
        else if (cl.kind === 'order' && items.length < 2) add('bad', 'Reihenfolge braucht mindestens 2 Einträge');
        else if (cl.kind === 'estimate' && parseNumber(a) == null) add('bad', 'Schätzfrage braucht eine Zahl als Antwort');
        if (cl.kind) return;
        const na = norm(a);
        if (na.length >= 4 && (' ' + norm(q) + ' ').includes(' ' + na + ' ')) add('warn', `Antwort steht schon in der Frage („${a}“)`);
        if (na.length >= 2 && !/^[\d ]+$/.test(na)) {
          const here = `${catName || 'Kategorie ' + (ci + 1)} · ${pointsFor(ri, row)}`;
          const prev = seen.get(na);
          if (prev) add('warn', `„${a}“ ist auch Antwort bei ${prev.where}${prev.round !== ri ? ` (Runde ${prev.round + 1})` : ''}`);
          else seen.set(na, { where: here, round: ri });
        }
      });
    }));
    return out;
  }

  // Beitrittslink: nur der Raumcode. Query und Fragment der aktuellen Seite (z. B. Passwörter)
  // werden bewusst nicht übernommen.
  function joinUrl(href, code) {
    const u = new URL('player.html', href);
    u.search = '?room=' + encodeURIComponent(code);
    u.hash = '';
    return u.href;
  }

  // ---------- Spielregeln (reine Funktionen, unit-getestet) ----------
  // „Am Zug“ geht reihum in Listenreihenfolge.
  function nextTurn(ids, current) {
    if (!ids.length) return null;
    const i = ids.indexOf(current);
    return ids[(i + 1) % ids.length]; // unbekannt/null → erster (i = -1)
  }
  // Wer bekommt den Zug, wenn ein Spieler entfernt wird?
  function turnAfterRemoval(ids, current, removedId) {
    if (current !== removedId) return current;
    const rest = ids.filter((id) => id !== removedId);
    if (!rest.length) return null;
    const i = ids.indexOf(removedId);
    return ids.slice(i + 1).find((id) => id !== removedId) || rest[0];
  }

  // Anti-Spam: Wer zu früh drückt, wird gesperrt; Reaktionen unter MIN_REACTION_MS gelten als Frühstart.
  const LOCK_MS = 1000;
  const MIN_REACTION_MS = 100;
  // Zufällige Pause vor dem Öffnen nach „falsch“ / beim Bilder-Rennen
  const BUZZ_PAUSE_MIN_MS = 1000;
  const BUZZ_PAUSE_MAX_MS = 3000;
  // Darunter bekommt der Host einen Hinweis „verdächtig schnell“ (Menschen am Touchscreen: meist 200–350 ms)
  const SUSPECT_REACTION_MS = 150;
  const isEarly = (reactionMs) => !(reactionMs >= MIN_REACTION_MS);

  // Buzzer fälschungssicher: Die Reaktionszeit vom Handy ist nur eine Angabe. Der Host misst selbst,
  // wie lange es seit dem Öffnen gedauert hat (hostMs = Hinweg + Reaktion + Rückweg) und kennt die
  // Netzwerk-Verzögerung zu diesem Gerät (netMs, aus Pings). Echt sein kann die Angabe nur zwischen
  // hostMs − netMs und hostMs; außerhalb wird sie auf diese Grenzen gesetzt.
  // So bringt „101 ms“ zu schicken nichts mehr. netMs ist gedeckelt, damit absichtlich langsame
  // Ping-Antworten den Spielraum nicht vergrößern.
  const NET_MARGIN_MS = 120;
  function plausibleReaction(clientMs, hostMs, netMs, cap = 900) {
    const h = Number(hostMs);
    let c = Number(clientMs);
    if (hostMs == null || !Number.isFinite(h)) return Number.isFinite(c) && !isEarly(c) ? Math.min(60000, Math.round(c)) : null;
    const net = Math.min(Math.max(0, Number(netMs) || 0), cap) + NET_MARGIN_MS;
    const lower = h - net;
    if (!Number.isFinite(c)) c = lower;
    const r = Math.min(60000, Math.round(Math.min(h, Math.max(c, lower))));
    return isEarly(r) ? null : r;
  }
  // Netzwerk-Verzögerung eines Geräts: Median der letzten Ping-Rundreisen (einzelne Ausreißer –
  // z. B. ein kurz ausgelastetes Gerät – öffnen so keinen Spielraum; normales Schwanken fängt der Puffer ab)
  function netDelay(samples) {
    if (!Array.isArray(samples) || !samples.length) return null;
    const s = samples.filter(Number.isFinite).sort((a, b) => a - b);
    if (!s.length) return null;
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
  }

  // Schnellste gültige Reaktion gewinnt. entries: [[id, ms, name?], ...]
  function pickBuzzWinner(entries) {
    let best = null;
    for (const [id, ms, name] of entries) {
      if (!Number.isFinite(ms) || isEarly(ms)) continue;
      if (!best || ms < best.ms) best = { id, ms, name: name || null };
    }
    return best;
  }

  // Reihenfolge der Buzzer-Runde: [{ id, ms, gap }] – gap = Abstand zum Schnellsten in ms
  function buzzRanking(reactions) {
    const list = Object.entries(reactions || {})
      .filter(([, ms]) => Number.isFinite(ms))
      .map(([id, ms]) => ({ id, ms: Math.round(ms) }))
      .sort((a, b) => a.ms - b.ms);
    return list.map((e) => ({ ...e, gap: e.ms - list[0].ms }));
  }
  // 48 → „48 ms“, 1260 → „1,26 s“ (Abstände sind meist klein, dafür sind Millisekunden anschaulicher)
  const fmtGap = (ms) => (ms < 1000 ? Math.round(ms) + ' ms' : fmtMs(ms));

  // Wie lange der Host nach dem ersten Buzz auf weitere wartet. Wer eine langsame Leitung hat,
  // kommt später an, obwohl er vielleicht schneller gedrückt hat: Sein Buzz ist höchstens um seine
  // Netzwerk-Rundreise verspätet. Also mindestens so lange warten wie die langsamste Leitung
  // (plus Puffer), aber nie länger als 1 s, damit niemand das Spiel absichtlich aufhält.
  const BUZZ_WINDOW_MAX_MS = 1000;
  function buzzWindow(netDelays, base = 400) {
    const worst = Math.max(0, ...(netDelays || []).filter(Number.isFinite));
    return Math.round(Math.min(Math.max(base, worst + NET_MARGIN_MS), Math.max(base, BUZZ_WINDOW_MAX_MS)));
  }

  // Team-Modus
  function clampTeamSize(n) {
    n = parseInt(n, 10);
    return Number.isFinite(n) ? Math.min(20, Math.max(1, n)) : 3;
  }
  const teamIsFull = (members, teamSize) => members >= clampTeamSize(teamSize);
  const TEAM_COLORS = ['#ef4444', '#3b82f6', '#22c55e', '#eab308', '#a855f7', '#f97316', '#14b8a6', '#ec4899'];
  const teamColor = (index) => TEAM_COLORS[index % TEAM_COLORS.length];
  function cleanName(n) {
    return String(n || '').replace(/\s+/g, ' ').trim().slice(0, 24);
  }

  function emptyUsed() {
    return Array.from({ length: ROUNDS }, () =>
      Array.from({ length: CATS }, () => Array(ROWS).fill(false))
    );
  }

  function defaultState() {
    return {
      round: 0, used: emptyUsed(), players: [], current: null, turn: null, finished: false,
      stats: {}, personStats: {}, mode: 'single', teamSize: 3, history: [], otherShare: DEFAULT_OTHER_SHARE,
    };
  }

  function load(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      return v ? JSON.parse(v) : fallback();
    } catch (e) {
      return fallback();
    }
  }

  function save(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      console.warn('Speichern fehlgeschlagen', e);
      return false;
    }
  }

  const loadSet = () => normalizeSet(load(SET_KEY, defaultSet));
  const saveSet = (s) => save(SET_KEY, s);

  function loadState() {
    const s = load(STATE_KEY, defaultState);
    const d = defaultState();
    return {
      round: s.round === 1 ? 1 : 0,
      used: Array.isArray(s.used) && s.used.length === ROUNDS ? s.used : d.used,
      players: Array.isArray(s.players) ? s.players : [],
      current: s.current || null,
      turn: typeof s.turn === 'string' ? s.turn : null,
      stats: s.stats && typeof s.stats === 'object' ? s.stats : {},
      personStats: s.personStats && typeof s.personStats === 'object' ? s.personStats : {},
      mode: s.mode === 'team' ? 'team' : 'single',
      teamSize: clampTeamSize(s.teamSize),
      otherShare: cleanShare(s.otherShare),
      finished: !!s.finished,
      history: Array.isArray(s.history) ? s.history : [],
      // Gerät → Team/Spieler, an das es seit Spielbeginn gebunden ist
      bindings: s.bindings && typeof s.bindings === 'object' && !Array.isArray(s.bindings)
        ? Object.fromEntries(Object.entries(s.bindings).filter(([k, v]) => typeof v === 'string' && k.length <= 64))
        : {},
    };
  }
  const saveState = (s) => save(STATE_KEY, s);

  function roomCode() {
    let code = localStorage.getItem(ROOM_KEY);
    if (!code) {
      code = newRoomCode();
    }
    return code;
  }
  function newRoomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 6; i++) code += chars[Math.floor(cryptoRandom() * chars.length)];
    try { localStorage.setItem(ROOM_KEY, code); } catch (e) {}
    return code;
  }
  const peerId = (code) => PEER_PREFIX + code.toUpperCase();

  // Schätzfrage: vor dem Auflösen nur, WER getippt hat – nicht was
  function publicEstimate(cur) {
    const e = cur.est || {};
    const guesses = e.guesses || {};
    return {
      submitted: Object.keys(guesses),
      revealed: !!cur.revealed,
      guesses: cur.revealed ? guesses : null,
      answer: cur.revealed ? (e.answer != null ? e.answer : null) : null,
      winners: cur.revealed ? e.winners || [] : [],
    };
  }
  // Reihenfolge: gemischte Begriffe; Lösung und Abgaben erst nach dem Auflösen
  function publicOrder(clue, cur) {
    const o = cur.ord || {};
    const items = orderItems(clue.a);
    const perm = isPerm(o.perm, items.length) ? o.perm : items.map((_, i) => i);
    return {
      items: perm.map((i) => items[i]),
      perm: null, // bleibt geheim, sonst wäre die Lösung ablesbar
      submitted: Object.keys(o.answers || {}),
      revealed: !!cur.revealed,
      correct: cur.revealed ? items : null,
      results: cur.revealed ? Object.fromEntries(Object.entries(o.answers || {}).map(([id, a]) => [id, orderCorrect(a)])) : null,
    };
  }

  // Multiple Choice: Antwort „Richtig | Falsch | Falsch | Falsch“ (richtige zuerst), gemischt angezeigt
  function publicChoice(clue, cur) {
    const m = cur.mc || {};
    const items = orderItems(clue.a);
    const perm = isPerm(m.perm, items.length) ? m.perm : items.map((_, i) => i);
    const answers = m.answers || {};
    return {
      options: perm.map((i) => items[i]),
      submitted: Object.keys(answers),
      revealed: !!cur.revealed,
      // erst nach dem Auflösen: welche angezeigte Option richtig war, wer was gewählt hat
      correct: cur.revealed ? perm.indexOf(0) : null,
      picks: cur.revealed ? Object.fromEntries(Object.entries(answers).map(([id, orig]) => [id, perm.indexOf(orig)])) : null,
    };
  }

  // Was die Spieler sehen dürfen: keine Antworten, außer der aktuellen nach dem Aufdecken.
  function publicState(set, state) {
    const r = state.round;
    const cur = state.current;
    let current = null;
    if (cur) {
      const clue = set.rounds[cur.round].categories[cur.cat].clues[cur.row];
      current = {
        cat: cur.cat,
        row: cur.row,
        category: set.rounds[cur.round].categories[cur.cat].name,
        value: pointsFor(cur.round, cur.row),
        q: clue.q,
        // Verpixelte Bilder: echtes Bild erst nach der letzten Stufe; das Mini-Bild setzt der Host ein
        img: pixelLevel(clue, cur) == null ? safeImg(clue.img) || null : null,
        // Nur die Art des Clips; die Daten kommen als eigene 'media'-Nachricht (sonst bei jedem Update mit)
        media: mediaTypeOf(clue),
        pixel: pixelLevel(clue, cur) == null ? null : { step: pixelLevel(clue, cur), steps: imgSteps(clue).length, mode: imgMode(clue) },
        kind: CLUE_KINDS.includes(clue.kind) ? clue.kind : 'normal',
        est: clue.kind === 'estimate' ? publicEstimate(cur) : null,
        ord: clue.kind === 'order' ? publicOrder(clue, cur) : null,
        mc: clue.kind === 'choice' ? publicChoice(clue, cur) : null,
        a: cur.revealed ? clue.a : null,
        revealed: !!cur.revealed,
        // Joker: wer was gesetzt hat (der Tipp-Inhalt geht nur privat an den Spieler)
        jokers: {
          double: (cur.jokers && cur.jokers.double) || [],
          hint: (cur.jokers && cur.jokers.hint) || [],
          pass: (cur.jokers && cur.jokers.pass) || null,
        },
        noHint: hintType(clue) === 'none',
        judged: cur.judged || {},
        buzz: cur.buzz || { open: false, winner: null },
        race: !!cur.mediaRace, // Clip-Frage: Buzzer öffnet erst mit dem Clip, niemand ist vorher dran
        // Restzeit statt Uhrzeit, damit abweichende Geräteuhren egal sind
        timer: cur.timer
          ? { remaining: Math.max(0, cur.timer.endsAt - Date.now()), total: cur.timer.total }
          : null,
      };
    }
    // Runden-Intro: noch nicht aufgedeckte Kategorien bleiben leer
    const intro = state.intro && state.intro.round === r ? state.intro : null;
    const names = set.rounds[r].categories.map((c) => c.name);
    return {
      title: set.title,
      theme: getTheme(),
      round: r,
      categories: names.map((n, i) => (intro && i >= intro.step ? '' : n)),
      intro: intro ? { step: intro.step, name: intro.step > 0 ? names[intro.step - 1] : null } : null,
      values: Array.from({ length: ROWS }, (_, row) => pointsFor(r, row)),
      used: state.used[r],
      players: state.players.map((p, i) => ({
        id: p.id, name: p.name, score: p.score,
        usedJokers: Array.isArray(p.usedJokers) ? p.usedJokers : [],
        color: state.mode === 'team' ? teamColor(i) : null,
      })),
      mode: state.mode === 'team' ? 'team' : 'single',
      teamSize: clampTeamSize(state.teamSize),
      turn: state.turn || null,
      finished: !!state.finished,
      reactionsOff: !!state.reactionsOff,
      otherShare: cleanShare(state.otherShare),
      stats: state.stats || {},
      personStats: state.mode === 'team' ? state.personStats || {} : {},
      current,
    };
  }

  // Farbthemen (Werte nur für die Vorschau im Host; das eigentliche Styling steckt in style.css)
  const THEMES = [
    { id: 'graphit', name: 'Graphit', sw: ['#1d1e22', '#34d399'] },
    { id: 'hell', name: 'Hell', sw: ['#ffffff', '#18181b'] },
    { id: 'nacht', name: 'Nacht', sw: ['#5b21b6', '#f472b6'] },
    { id: 'wald', name: 'Wald', sw: ['#1b5e3b', '#e9d8a6'] },
    { id: 'klassisch', name: 'Klassisch', sw: ['#2f55f0', '#ffc940'] },
  ];
  const THEME_KEY = 'jeopardy.theme';
  function getTheme() {
    try {
      const t = localStorage.getItem(THEME_KEY);
      if (THEMES.some((x) => x.id === t)) return t;
    } catch (e) {}
    return 'graphit';
  }
  function applyTheme(id) {
    if (!THEMES.some((x) => x.id === id)) id = 'graphit';
    document.documentElement.dataset.theme = id;
  }
  function setTheme(id) {
    try { localStorage.setItem(THEME_KEY, id); } catch (e) {}
    applyTheme(id);
  }

  // ---------- Sounds (per Web Audio erzeugt, keine Dateien nötig) ----------
  const SOUND_KEY = 'jeopardy.sound';
  let audio = null;
  function soundOn() {
    try { return localStorage.getItem(SOUND_KEY) !== 'off'; } catch (e) { return true; }
  }
  function setSoundOn(on) {
    try { localStorage.setItem(SOUND_KEY, on ? 'on' : 'off'); } catch (e) {}
  }
  function audioCtx() {
    if (!audio) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      audio = new AC();
    }
    if (audio.state === 'suspended') audio.resume();
    return audio;
  }
  // Browser erlauben Ton erst nach einer Nutzeraktion → beim ersten Tippen freischalten.
  function unlockAudio() {
    const ctx = audioCtx();
    return !!ctx && ctx.state === 'running';
  }
  function audioUnlocked() {
    return !!audio && audio.state === 'running';
  }

  function tone(ctx, { freq, to, start = 0, dur = 0.15, type = 'sine', vol = 0.2, filter, dest }) {
    const t = ctx.currentTime + start;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (to) osc.frequency.exponentialRampToValueAtTime(to, t + dur);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(vol, t + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let node = osc;
    if (filter) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = filter;
      osc.connect(f);
      node = f;
    }
    node.connect(gain).connect(dest || ctx.destination);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  const SOUNDS = {
    // Aufsteigender Dreiklang
    right(ctx) {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) =>
        tone(ctx, { freq: f, start: i * 0.08, dur: i === 3 ? 0.45 : 0.18, type: 'triangle', vol: 0.22 })
      );
    },
    // Dumpfer „Bonk“
    wrong(ctx) {
      tone(ctx, { freq: 160, to: 60, dur: 0.3, type: 'sine', vol: 0.45 });
    },
    // Kurzes „Swoosh“ beim Öffnen einer Frage
    open(ctx) {
      tone(ctx, { freq: 380, to: 900, dur: 0.18, type: 'sine', vol: 0.14 });
      tone(ctx, { freq: 760, start: 0.12, dur: 0.25, type: 'triangle', vol: 0.08 });
    },
    // Jemand hat gebuzzert
    buzz(ctx) {
      tone(ctx, { freq: 1046.5, dur: 0.12, type: 'square', vol: 0.12, filter: 3000 });
      tone(ctx, { freq: 1568, start: 0.1, dur: 0.3, type: 'square', vol: 0.1, filter: 3000 });
    },
    // Buzzer ist offen
    buzzopen(ctx) {
      tone(ctx, { freq: 660, dur: 0.1, type: 'triangle', vol: 0.18 });
      tone(ctx, { freq: 660, start: 0.16, dur: 0.1, type: 'triangle', vol: 0.18 });
    },
    // Zeit abgelaufen
    timeup(ctx) {
      tone(ctx, { freq: 330, dur: 0.35, type: 'square', vol: 0.12, filter: 1200 });
      tone(ctx, { freq: 247, start: 0.4, dur: 0.6, type: 'square', vol: 0.12, filter: 1200 });
    },
    // Sekunden-Tick in den letzten 5 Sekunden
    tick(ctx) {
      tone(ctx, { freq: 1200, dur: 0.05, type: 'sine', vol: 0.12 });
    },
    // Rundenstart: aufsteigender Akkord
    intro(ctx) {
      [261.63, 329.63, 392, 523.25, 659.25].forEach((f, i) =>
        tone(ctx, { freq: f, start: i * 0.11, dur: 1.2 - i * 0.1, type: 'triangle', vol: 0.12 })
      );
      tone(ctx, { freq: 130.81, dur: 1.4, type: 'sine', vol: 0.15 });
    },
    // Kategorie wird aufgedeckt: Wusch + heller Ton
    catreveal(ctx) {
      tone(ctx, { freq: 200, to: 1200, dur: 0.25, type: 'sine', vol: 0.08 });
      tone(ctx, { freq: 987.77, start: 0.2, dur: 0.5, type: 'triangle', vol: 0.12 });
      tone(ctx, { freq: 1479.98, start: 0.24, dur: 0.45, type: 'sine', vol: 0.06 });
    },
    // Fanfare zur Siegerehrung
    fanfare(ctx) {
      const notes = [[523.25, 0, 0.14], [523.25, 0.16, 0.14], [523.25, 0.32, 0.14], [659.25, 0.48, 0.5],
        [587.33, 1.0, 0.14], [659.25, 1.16, 0.14], [783.99, 1.32, 0.9]];
      notes.forEach(([f, s, d]) => {
        tone(ctx, { freq: f, start: s, dur: d, type: 'sawtooth', vol: 0.1, filter: 2200 });
        tone(ctx, { freq: f * 2, start: s, dur: d, type: 'triangle', vol: 0.06 });
      });
    },
    // Joker eingesetzt: kurzes Glitzern
    joker(ctx) {
      [1318.5, 1568, 2093].forEach((f, i) => tone(ctx, { freq: f, start: i * 0.06, dur: 0.25, type: 'sine', vol: 0.1 }));
    },
    // Heller Glockenton beim Aufdecken
    reveal(ctx) {
      tone(ctx, { freq: 880, dur: 0.5, type: 'sine', vol: 0.16 });
      tone(ctx, { freq: 1320, start: 0.04, dur: 0.45, type: 'sine', vol: 0.08 });
    },
  };

  // Timer-Sound (nur TV-Ansicht und Host-Pult): Uhr-Ticken jede Sekunde, tiefer Herzschlag
  // alle 2,5 s (am Ende etwas kräftiger), leise Piepser bei 3-2-1. Alles wird beim Start
  // vorausgeplant und hängt an einem eigenen Regler, damit Stopp sofort alles verstummen lässt.
  // Musik-Spuren: jede hat einen eigenen Lautstärkeregler, damit Stopp sofort alles verstummen lässt
  const tracks = {};
  function startTrack(name, schedule) {
    stopTrack(name);
    const ctx = audioCtx();
    if (!ctx) return;
    const bus = ctx.createGain();
    bus.connect(ctx.destination);
    schedule((o) => tone(ctx, { ...o, dest: bus }));
    tracks[name] = { ctx, bus };
  }
  function stopTrack(name) {
    const tr = tracks[name];
    if (!tr) return;
    delete tracks[name];
    tr.bus.gain.setTargetAtTime(0.0001, tr.ctx.currentTime, 0.08);
    setTimeout(() => tr.bus.disconnect(), 600);
  }

  function startTimerMusic(remainingMs) {
    startTrack('timer', (T) => {
      const R = remainingMs / 1000;
      for (let t = R % 1, k = 0; t < R - 0.05; t += 1, k++) {
        T({ freq: k % 2 ? 1400 : 1800, start: t, dur: 0.025, type: 'square', vol: 0.02 });
      }
      for (let t = 0.5; t < R; t += 2.5) {
        const v = R - t <= 5 ? 0.32 : 0.22;
        T({ freq: 55, start: t, dur: 0.22, vol: v });
        T({ freq: 52, start: t + 0.24, dur: 0.26, vol: v * 0.7 });
      }
      [3, 2, 1].forEach((s) => { if (R - s > 0.05) T({ freq: 880, start: R - s, dur: 0.1, vol: 0.08 }); });
    });
  }
  const stopTimerMusic = () => stopTrack('timer');
  const timerMusicOn = () => !!tracks.timer;

  function sfx(name) {
    const ctx = audioCtx();
    if (!ctx || !Object.prototype.hasOwnProperty.call(SOUNDS, name)) return;
    try { SOUNDS[name](ctx); } catch (e) { console.warn('Sound fehlgeschlagen', e); }
  }

  // Timer-Anzeige (Host und Spieler): Balken + Sekunden
  function renderTimer(el, remaining, total) {
    if (remaining == null) { el.hidden = true; return; }
    el.hidden = false;
    const secs = Math.ceil(remaining / 1000);
    el.classList.toggle('urgent', secs <= 5);
    el.querySelector('.timer-num').textContent = secs;
    el.querySelector('.timer-fill').style.width = (100 * remaining / total) + '%';
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[ch]);
  }

  // Farbe für style-Attribute: nur #hex (aus der Teampalette); alles andere fällt weg
  function safeColor(c) {
    return typeof c === 'string' && /^#[0-9a-f]{3,8}$/i.test(c) ? c : '';
  }
  // Zahl für innerHTML: Netzwerkdaten können Strings sein → immer endliche Zahl
  function safeNum(n) {
    n = Number(n);
    return Number.isFinite(n) ? n : 0;
  }

  // Wie lange „+400“ schwebt und die Kachel leuchtet (ms); passt zu .delta in style.css
  const SCORE_FX_MS = 1800;
  const reducedMotion = () => !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);

  // meId: eigener Spieler/eigenes Team auf diesem Gerät (wird hervorgehoben)
  function renderScores(el, players, turnId, meId) {
    if (!players.length) {
      el.innerHTML = '<div class="score-empty">Noch keine Spieler</div>';
      el.__prev = null;
      el.__fx = null;
      return;
    }
    const prev = el.__prev || null;
    const now = performance.now();
    // Laufende Effekte je Spieler: überleben das nächste Update (z. B. zweite Bewertung kurz danach)
    const fx = {};
    for (const [id, f] of Object.entries(el.__fx || {})) if (now - f.t0 < SCORE_FX_MS) fx[id] = f;
    for (const p of players) {
      const to = safeNum(p.score);
      if (!prev || !(p.id in prev) || safeNum(prev[p.id]) === to) continue;
      const run = fx[p.id];
      const from = run ? shownValue(run, now) : safeNum(prev[p.id]);
      fx[p.id] = { from, to, d: to - safeNum(prev[p.id]), t0: now };
    }
    el.__prev = Object.fromEntries(players.map((p) => [p.id, p.score]));
    el.__fx = fx;
    el.innerHTML = players.map((p) => `
      <div class="score${p.id && p.id === turnId ? ' turn' : ''}${p.id && p.id === meId ? ' me' : ''}"${safeColor(p.color) ? ` style="--team:${safeColor(p.color)}"` : ''}>
        <div class="score-name">${safeColor(p.color) ? '<i class="team-dot"></i>' : ''}${escapeHtml(p.name)}</div>
        <div class="score-value ${safeNum(p.score) < 0 ? 'neg' : ''}">${safeNum(p.score)}</div>
      </div>`).join('');
    // Geänderte Punkte: Kachel leuchtet grün/rot auf, „+400“ steigt auf bzw. „−400“ sinkt ab,
    // die Zahl rollt vom alten zum neuen Wert. Ein neues Update setzt die Effekte an der
    // Stelle fort, an der sie gerade waren (negative animation-delay), statt sie abzuschneiden.
    el.querySelectorAll('.score').forEach((tile, i) => {
      const f = fx[players[i].id];
      if (!f) return;
      const delay = -(now - f.t0) + 'ms';
      tile.classList.add(f.d > 0 ? 'fx-up' : 'fx-down');
      tile.style.animationDelay = delay;
      const span = document.createElement('span');
      span.className = 'delta ' + (f.d > 0 ? 'pos' : 'neg');
      span.textContent = (f.d > 0 ? '+' : '−') + Math.abs(f.d);
      span.style.animationDelay = delay;
      tile.appendChild(span);
      countUp(tile.querySelector('.score-value'), f);
    });
  }
  // Angezeigter Zwischenwert beim Hochzählen (ease-out)
  function countDur() {
    if (reducedMotion()) return 0;
    return window.JEOP_COUNT_MS != null ? window.JEOP_COUNT_MS : 700;
  }
  function shownValue(f, now) {
    const dur = countDur();
    const k = dur ? Math.min(1, Math.max(0, (now - f.t0) / dur)) : 1;
    return Math.round(f.from + (f.to - f.from) * (1 - Math.pow(1 - k, 3)));
  }
  function countUp(node, f) {
    if (!countDur() || typeof requestAnimationFrame !== 'function') return;
    (function step(now) {
      if (!node.isConnected) return; // inzwischen neu gezeichnet, der neue Knoten zählt weiter
      node.textContent = shownValue(f, now);
      if (now - f.t0 < countDur()) requestAnimationFrame(step);
      else node.textContent = f.to;
    })(performance.now());
  }
  // ---------- Runden-Intro ----------
  // Großes Overlay: erst „Runde X“, dann jede Kategorie einzeln
  function renderIntro(el, intro, round, values) {
    el.classList.toggle('show', !!intro);
    if (!intro) { el.dataset.step = ''; return; }
    const key = round + ':' + intro.step;
    if (el.dataset.step === key) return; // Animation nicht bei jedem Update neu starten
    el.dataset.step = key;
    const kicker = el.querySelector('.intro-kicker');
    const title = el.querySelector('.intro-title');
    const sub = el.querySelector('.intro-sub');
    if (intro.step === 0) {
      kicker.textContent = 'Jeopardy';
      title.textContent = 'Runde ' + (round + 1);
      sub.textContent = values[0] + ' – ' + values[values.length - 1] + ' Punkte';
    } else {
      kicker.textContent = `Kategorie ${intro.step} von ${CATS}`;
      title.textContent = intro.name || '';
      sub.textContent = '';
    }
    const inner = el.querySelector('.intro-inner');
    inner.classList.remove('anim');
    void inner.offsetWidth; // Reflow, damit die Animation neu startet
    inner.classList.add('anim');
  }

  // Klassen für Board-Zellen während/nach dem Intro
  function introCellClass(intro, catIndex) {
    if (!intro) return '';
    if (catIndex >= intro.step) return ' hidden-cat';
    return catIndex === intro.step - 1 ? ' flip' : '';
  }

  // Banner „Anna wählt“
  function renderTurn(el, players, turnId) {
    const p = players.find((x) => x.id === turnId);
    el.hidden = !p;
    if (p) el.innerHTML = `<span class="turn-label">Am Zug</span> ${escapeHtml(p.name)} wählt`;
  }

  // ---------- Siegerehrung ----------
  // Platzierung mit Gleichstand (1, 1, 3 …)
  function ranking(players) {
    const sorted = [...players].sort((a, b) => b.score - a.score);
    let place = 0;
    return sorted.map((p, i) => {
      if (i === 0 || p.score !== sorted[i - 1].score) place = i + 1;
      return { ...p, place };
    });
  }

  // 420 → „0,42 s“
  function fmtMs(ms) {
    return (ms / 1000).toFixed(2).replace('.', ',') + ' s';
  }

  // Auszeichnungen aus der Spielstatistik (nur vergeben, wenn es etwas zu zeigen gibt)
  const AWARDS = [
    { icon: '⚡', title: 'Buzzer-König', key: 'buzzWins', best: 'max', fmt: (v) => v + '× zuerst gebuzzert' },
    { icon: '⏱️', title: 'Schnellster Reflex', key: 'bestMs', best: 'min', fmt: (v) => fmtMs(v) },
    { icon: '🦝', title: 'Meisterdieb', key: 'steals', best: 'max', fmt: (v) => v + '× geklaut' },
    { icon: '🎯', title: 'Treffsicher', key: 'right', best: 'max', fmt: (v) => v + ' richtig' },
    { icon: '🙈', title: 'Meiste Fehlversuche', key: 'wrong', best: 'max', fmt: (v) => v + ' falsch' },
  ];
  // persons (nur Team-Modus): { key: { name, team, buzzWins, bestMs } } – Buzzer-Preise gehen dann an eine Person
  function awards(players, stats, persons) {
    stats = stats || {};
    const personList = persons && Object.keys(persons).length
      ? Object.values(persons).map((x) => ({ p: { name: `${x.name} (${x.team})` }, s: x }))
      : null;
    const out = [];
    AWARDS.forEach((a) => {
      const source = (a.key === 'buzzWins' || a.key === 'bestMs') && personList
        ? personList
        : players.map((p) => ({ p, s: stats[p.id] || {} }));
      const vals = source
        .map(({ p, s }) => ({ p, v: s[a.key] }))
        .filter((x) => typeof x.v === 'number' && (a.best === 'min' || x.v > 0));
      if (!vals.length) return;
      const best = a.best === 'min' ? Math.min(...vals.map((x) => x.v)) : Math.max(...vals.map((x) => x.v));
      const who = vals.filter((x) => x.v === best).map((x) => x.p.name);
      out.push({ ...a, names: who, value: a.fmt(best) });
    });
    return out;
  }

  function renderPodium(el, players, title, stats, persons) {
    const ranked = ranking(players);
    const top = ranked.filter((p) => p.place <= 3);
    const rest = ranked.filter((p) => p.place > 3);
    // Reihenfolge auf dem Treppchen: 2 – 1 – 3
    const slot = (place) => top.filter((p) => p.place === place);
    const col = (place) => {
      const ps = slot(place);
      if (!ps.length) return '<div class="pod-col empty"></div>';
      return `<div class="pod-col p${place}">
        <div class="pod-names">${ps.map((p) => `<div class="pod-name">${escapeHtml(p.name)}</div>`).join('')}</div>
        <div class="pod-score${safeNum(ps[0].score) < 0 ? ' neg' : ''}">${safeNum(ps[0].score)}</div>
        <div class="pod-block"><span>${place}</span></div>
      </div>`;
    };
    const winners = slot(1).map((p) => escapeHtml(p.name)).join(' & ');
    el.innerHTML = `
      <div class="pod-title">${escapeHtml(title || 'Endstand')}</div>
      <div class="pod-winner">${winners ? '🏆 ' + winners : 'Keine Spieler'}</div>
      <div class="podium">${col(2)}${col(1)}${col(3)}</div>
      ${rest.length ? `<div class="pod-rest">${rest.map((p) =>
        `<div><span>${safeNum(p.place)}.</span> ${escapeHtml(p.name)} <b>${safeNum(p.score)}</b></div>`).join('')}</div>` : ''}
      ${(() => {
        const list = awards(players, stats, persons);
        return list.length ? `<div class="awards">${list.map((a, i) => `
          <div class="award" style="--d:${1.2 + i * 0.25}s">
            <div class="award-icon">${escapeHtml(a.icon)}</div>
            <div class="award-title">${escapeHtml(a.title)}</div>
            <div class="award-name">${a.names.map(escapeHtml).join(' & ')}</div>
            <div class="award-value">${escapeHtml(a.value)}</div>
          </div>`).join('')}</div>` : '';
      })()}`;
  }

  // ---------- Live-Reaktionen ----------
  const REACTIONS = ['😂', '👏', '😱', '🔥', '🤔'];
  // Spam-Sperre: mindestens REACT_GAP_MS zwischen zwei Emojis, höchstens REACT_MAX in REACT_WINDOW_MS.
  // Wer mehr schickt (auch zu schnell hintereinander), pausiert REACT_LOCK_MS.
  const REACT_MAX = 3;
  const REACT_WINDOW_MS = 10000;
  const REACT_GAP_MS = 1500;
  const REACT_LOCK_MS = 20000;
  // Reine Funktion (testbar): entscheidet über eine Reaktion und gibt den neuen Zustand zurück
  function reactGate(gate, now) {
    const g = gate || { times: [], lockUntil: 0 };
    if (now < g.lockUntil) return { ok: false, locked: true, gate: g, wait: g.lockUntil - now };
    const times = g.times.filter((t) => now - t < REACT_WINDOW_MS);
    const tooFast = times.length > 0 && now - times[times.length - 1] < REACT_GAP_MS;
    if (times.length >= REACT_MAX || tooFast) {
      const next = { times: [], lockUntil: now + REACT_LOCK_MS };
      return { ok: false, locked: true, justLocked: true, gate: next, wait: REACT_LOCK_MS };
    }
    times.push(now);
    return { ok: true, locked: false, gate: { times, lockUntil: 0 } };
  }
  function showReaction(emoji, name) {
    if (!REACTIONS.includes(emoji)) return;
    let layer = document.getElementById('reactLayer');
    if (!layer) {
      layer = document.createElement('div');
      layer.id = 'reactLayer';
      layer.className = 'react-layer';
      document.body.appendChild(layer);
    }
    while (layer.childElementCount >= 15) layer.firstElementChild.remove(); // höchstens 15 gleichzeitig auf dem Bildschirm
    const el = document.createElement('div');
    el.className = 'react-float';
    el.style.left = (8 + Math.random() * 84) + '%';
    el.style.setProperty('--sway', (Math.random() * 80 - 40).toFixed(0) + 'px');
    el.innerHTML = `<span class="react-emoji">${escapeHtml(emoji)}</span>${name ? `<span class="react-name">${escapeHtml(name)}</span>` : ''}`;
    el.addEventListener('animationend', () => el.remove());
    layer.appendChild(el);
  }

  // Konfetti als DOM-Elemente (keine Bibliothek nötig)
  function confetti(el, count = 140) {
    el.querySelectorAll('.confetti').forEach((c) => c.remove());
    if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const colors = ['var(--accent)', 'var(--accent-2)', '#f87171', '#60a5fa', '#fbbf24', '#a78bfa', '#ffffff'];
    const frag = document.createDocumentFragment();
    for (let i = 0; i < count; i++) {
      const c = document.createElement('i');
      c.className = 'confetti';
      c.style.left = Math.random() * 100 + '%';
      c.style.background = colors[i % colors.length];
      c.style.animationDelay = (Math.random() * 2.5).toFixed(2) + 's';
      c.style.animationDuration = (3 + Math.random() * 3).toFixed(2) + 's';
      c.style.setProperty('--drift', (Math.random() * 200 - 100).toFixed(0) + 'px');
      c.style.setProperty('--spin', (Math.random() * 1080 - 540).toFixed(0) + 'deg');
      if (i % 3 === 0) c.style.borderRadius = '50%';
      frag.appendChild(c);
    }
    el.appendChild(frag);
  }

  // Bildschirm wach halten (Screen Wake Lock). Der Browser gibt die Sperre frei, sobald die Seite
  // verdeckt ist; deshalb beim Zurückkommen neu anfordern. Manche Geräte erlauben es erst nach einem Tipp.
  let wakeLock = null;
  let wakePending = false;
  async function lockScreen() {
    if (!('wakeLock' in navigator) || document.visibilityState !== 'visible' || wakeLock || wakePending) return;
    wakePending = true;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } catch (e) {}
    wakePending = false;
  }
  function keepAwake() {
    lockScreen();
    document.addEventListener('visibilitychange', lockScreen);
    document.addEventListener('click', lockScreen);
  }
  // Seite wieder sichtbar oder Netz zurück
  function onWake(fn) {
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') fn(); });
    window.addEventListener('online', fn);
    window.addEventListener('pageshow', (e) => { if (e.persisted) fn(); });
  }

  window.J = {
    PIXEL_STEPS, ZOOM_STEPS, imgSteps, imgMode, pixelLevel, pixelate, zoomCrop,
    CLUE_KINDS, isSpecialKind, parseNumber, estimateWinners, orderItems, shufflePerm, randomPerm, choicePerm, cryptoRandom, isPerm, orderCorrect, JOKERS, jokerInfo, jokerBlock, whoIsUp, hintPattern, OTHER_SHARES, DEFAULT_OTHER_SHARE, cleanShare, shareOf, HINT_TYPES, hintType, hintFor, judgePoints,
    keepAwake, onWake,
    APP_VERSION, CATS, ROWS, ROUNDS, SET_KEY,
    pointsFor, defaultSet, normalizeSet, defaultState,
    loadSet, saveSet, loadState, saveState,
    safeMedia, mediaTypeOf, isSoloCat, mediaFileError, MEDIA_LIMITS, roomCode, newRoomCode, peerId, joinUrl, parseSetFile, checkSet, isBlankClue, MAX_SET_FILE_BYTES, publicState, escapeHtml, safeColor, safeNum, renderScores,
    THEMES, getTheme, applyTheme, setTheme,
    penaltyFor, stealFor, sfx, startTimerMusic, stopTimerMusic, timerMusicOn, soundOn, setSoundOn, unlockAudio, audioUnlocked, renderTimer,
    TIMER_MS: 15000,
    safeImg, compressImage, renderTurn, renderPodium, confetti, ranking,
    renderIntro, introCellClass,
    nextTurn, turnAfterRemoval, LOCK_MS, MIN_REACTION_MS, BUZZ_PAUSE_MIN_MS, BUZZ_PAUSE_MAX_MS, SUSPECT_REACTION_MS, isEarly, plausibleReaction, netDelay, NET_MARGIN_MS, pickBuzzWinner, buzzRanking, fmtGap, buzzWindow,
    clampTeamSize, teamIsFull, teamColor, cleanName,
    fmtMs, awards, REACTIONS, showReaction, reactGate, REACT_MAX, REACT_WINDOW_MS, REACT_GAP_MS, REACT_LOCK_MS, BUZZ_WINDOW_MS: 400,
    // Übers Relay kommen Buzzes ungleichmäßiger an (HTTP statt Direktverbindung) → länger sammeln
  };
})();
