(function () {
  let set = J.loadSet();
  let round = 0;
  const grid = document.getElementById('grid');
  const titleEl = document.getElementById('title');
  const savedEl = document.getElementById('saved');
  let savedTimer;

  // ---------- Fragenset-Bibliothek ----------
  const $ = (id) => document.getElementById(id);
  const selectEl = $('setSelect');
  const sourceEl = $('setSource');
  let lib = null;        // Server- oder lokale Bibliothek, null bis entsperrt
  let sets = [];         // [{id, name}]
  let active = null;     // id des aktiven Sets
  let syncTimer = null;
  let dirty = false;     // ungespeicherte Änderungen am aktiven Set
  let syncing = Promise.resolve();

  function showSaved(text, error) {
    savedEl.textContent = text;
    savedEl.classList.toggle('error', !!error);
    clearTimeout(savedTimer);
    if (!error) savedTimer = setTimeout(() => (savedEl.textContent = ''), 1500);
  }

  const activeName = () => (sets.find((s) => s.id === active) || {}).name || set.title || 'Fragenset';

  // Aktives Set in die Bibliothek schreiben (verzögert, damit nicht jeder Tastendruck eine Anfrage ist)
  function scheduleSync() {
    dirty = true;
    if (!lib || !active) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(syncNow, 700);
  }
  function syncNow() {
    clearTimeout(syncTimer);
    syncTimer = null;
    if (!lib || !active || !dirty) return syncing;
    dirty = false;
    const id = active;
    const data = JSON.parse(JSON.stringify(set));
    syncing = syncing.then(() => lib.save(id, activeName(), data)).then(() => {
      if (lib.kind === 'server') showSaved('Auf dem Server gespeichert ✓');
    }).catch((e) => {
      dirty = true;
      showSaved(e.status === 401 ? 'Nicht gespeichert – Host-Passwort ungültig' : 'Server-Speichern fehlgeschlagen: ' + e.message, true);
      if (e.status === 401) lock(true);
    });
    return syncing;
  }

  function persist() {
    const ok = J.saveSet(set);
    if (!ok) showSaved('Speichern fehlgeschlagen – Speicher voll?', true);
    else if (!lib || lib.kind === 'local') showSaved('Gespeichert ✓');
    scheduleSync();
    afterChange();
    return ok;
  }

  function renderSetBar() {
    const ready = !!lib;
    selectEl.innerHTML = '';
    if (!ready) {
      selectEl.add(new Option('— gesperrt —', ''));
    } else {
      sets.forEach((s) => selectEl.add(new Option(s.name, s.id, false, s.id === active)));
    }
    selectEl.disabled = !ready;
    ['setNew', 'setDup', 'setRename', 'setDel'].forEach((id) => ($(id).disabled = !ready));
    sourceEl.classList.remove('error');
    sourceEl.textContent = !ready ? '🔒 Gespeicherte Sets gesperrt'
      : lib.kind === 'server' ? 'Auf dem Server gespeichert' : 'Nur in diesem Browser gespeichert';
  }

  function lock(wrong, lockedFor) {
    lib = null;
    $('pwForm').hidden = false;
    $('pwError').textContent = lockedFor
      ? `Zu viele Versuche – bitte in ${lockedFor >= 120 ? Math.ceil(lockedFor / 60) + ' Minuten' : lockedFor + ' Sekunden'} erneut probieren.`
      : wrong ? 'Falsches Passwort.' : '';
    renderSetBar();
  }

  async function refreshList() {
    sets = (await lib.list()).map(({ id, name }) => ({ id, name }));
  }

  // Set in den Editor (und als Arbeitskopie fürs Host-Pult) laden
  async function openSet(id) {
    await syncNow();
    const s = await lib.get(id);
    set = J.normalizeSet(s.data);
    active = id;
    dirty = false;
    J.sets.setActiveId(id);
    const stored = J.saveSet(set);
    round = 0;
    sel = null;
    render();
    renderSetBar();
    // Ohne Arbeitskopie im Browser würde das Host-Pult unbemerkt das vorherige Set spielen
    if (!stored) {
      sourceEl.textContent = '⚠ Zu groß für den Browserspeicher – das Host-Pult spielt noch das vorherige Set';
      sourceEl.classList.add('error');
      alert(`„${s.name}“ passt nicht in den Browserspeicher. Das Host-Pult spielt deshalb noch das vorherige Set. ` +
        'Nutze Links statt hochgeladener Clips und Bilder oder lösche andere Sets in diesem Browser.');
    }
  }

  async function createSet(name, data) {
    await syncNow();
    const id = await lib.save(null, name, data);
    await refreshList();
    await openSet(id);
  }

  function askName(text, value) {
    const n = prompt(text, value);
    return n && n.trim() ? n.trim().slice(0, 60) : null;
  }

  async function connect(password) {
    sourceEl.textContent = 'Verbinde…';
    const res = await J.sets.connect(password);
    if (res.needsPassword) return lock(res.wrong, res.lockedFor);
    lib = res.lib;
    $('pwForm').hidden = true;
    await refreshList();
    active = J.sets.activeId();
    if (sets.some((s) => s.id === active)) {
      // Bibliothek ist maßgeblich (z. B. wenn das Set auf einem anderen Gerät bearbeitet wurde)
      await openSet(active);
    } else if (!sets.length || !J.sets.isBlank(set)) {
      // Erster Start bzw. eigene Fragen in diesem Browser → als Set übernehmen
      const name = J.sets.isBlank(set) ? 'Mein Fragenset' : (set.title || 'Mein Fragenset');
      await createSet(name, set);
    } else {
      await openSet(sets[0].id);
    }
  }

  async function guard(fn) {
    try {
      await fn();
    } catch (e) {
      if (e.status === 401) return lock(true);
      sourceEl.textContent = 'Fehler: ' + e.message;
      sourceEl.classList.add('error');
    }
  }

  selectEl.addEventListener('change', () => guard(() => openSet(selectEl.value)));
  $('setNew').addEventListener('click', () => guard(async () => {
    const name = askName('Name des neuen Fragensets:', 'Neues Fragenset');
    if (name) await createSet(name, J.defaultSet());
  }));
  $('setDup').addEventListener('click', () => guard(async () => {
    const name = askName('Name der Kopie:', activeName() + ' (Kopie)');
    if (name) await createSet(name, JSON.parse(JSON.stringify(set)));
  }));
  $('setRename').addEventListener('click', () => guard(async () => {
    const name = askName('Neuer Name:', activeName());
    if (!name) return;
    await syncNow();
    await lib.rename(active, name);
    await refreshList();
    renderSetBar();
  }));
  $('setDel').addEventListener('click', () => guard(async () => {
    if (!confirm(`Fragenset „${activeName()}“ endgültig löschen?`)) return;
    clearTimeout(syncTimer);
    await syncing;
    await lib.remove(active);
    active = null; // nicht beim Wechsel wieder speichern
    dirty = false;
    await refreshList();
    if (sets.length) await openSet(sets[0].id);
    else await createSet('Neues Fragenset', J.defaultSet());
  }));
  $('pwForm').addEventListener('submit', (e) => {
    e.preventDefault();
    guard(() => connect($('hostPw').value));
  });
  // Vor dem Verlassen ausstehende Änderungen noch senden
  window.addEventListener('pagehide', () => { if (syncTimer) syncNow(); });

  // Bild-Zeile pro Frage: Vorschau mit ✕, oder Link-Feld + Upload
  function imageControls(clue) {
    const wrap = document.createElement('div');
    wrap.className = 'ed-img';
    function draw() {
      wrap.innerHTML = '';
      if (clue.img) {
        const thumb = document.createElement('img');
        thumb.src = J.safeImg(clue.img);
        thumb.alt = '';
        const del = document.createElement('button');
        del.className = 'small ghost';
        del.textContent = '✕ Entfernen';
        del.addEventListener('click', () => { clue.img = ''; delete clue.pixel; delete clue.zoom; delete clue.zoomAt; persist(); draw(); });
        // Verpixeln: Bild startet grob und wird im Spiel per Knopf schärfer
        const px = document.createElement('label');
        px.className = 'ed-pixel';
        px.title = 'Bild startet verpixelt, du machst es im Spiel schrittweise schärfer. Verlinkte Bilder lieber hochladen.';
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.checked = !!clue.pixel;
        box.addEventListener('change', () => {
          if (box.checked) { clue.pixel = true; delete clue.zoom; } else delete clue.pixel;
          persist();
          draw();
        });
        thumb.classList.toggle('pixel-preview', !!clue.pixel);
        px.append(box, ' Verpixeln');
        // Zoom: Bild startet stark herangezoomt (Bildmitte) und zoomt im Spiel stufenweise heraus
        const zm = document.createElement('label');
        zm.className = 'ed-zoom';
        zm.title = 'Bild startet als kleiner Ausschnitt (Bildmitte) und zoomt im Spiel stufenweise heraus.';
        const zbox = document.createElement('input');
        zbox.type = 'checkbox';
        zbox.checked = !!clue.zoom;
        zbox.addEventListener('change', () => {
          if (zbox.checked) { clue.zoom = true; delete clue.pixel; } else { delete clue.zoom; delete clue.zoomAt; }
          persist();
          draw();
        });
        zm.append(zbox, ' Zoom');
        wrap.append(thumb, del, px, zm);
        return;
      }
      const url = document.createElement('input');
      url.placeholder = 'Bild-Link (optional)';
      url.addEventListener('change', () => {
        const v = J.safeImg(url.value);
        if (url.value.trim() && !v) {
          url.classList.add('invalid');
          url.title = 'Link muss mit http:// oder https:// beginnen';
          return;
        }
        clue.img = v;
        persist();
        draw();
      });
      const file = document.createElement('input');
      file.type = 'file';
      file.accept = 'image/*';
      file.hidden = true;
      const up = document.createElement('button');
      up.className = 'small';
      up.textContent = '📁';
      up.title = 'Bild hochladen';
      up.addEventListener('click', () => file.click());
      file.addEventListener('change', async () => {
        const f = file.files[0];
        if (!f) return;
        up.textContent = '…';
        try {
          clue.img = await J.compressImage(f);
          if (!persist()) {
            clue.img = '';
            persist();
            alert('Das Bild passt nicht mehr in den Browserspeicher. Nutze lieber einen Bild-Link oder entferne andere hochgeladene Bilder.');
          }
        } catch (e) {
          alert(e.message);
        }
        draw();
      });
      wrap.append(url, up, file);
    }
    draw();
    return wrap;
  }

  // „Mehr“ (Fragenart, Tipp, Bild, Clip) ist pro Frage eingeklappt; der Schalter klappt alle auf
  const DETAILS_KEY = 'jeopardy.editorDetails';
  let detailsOpen = false;
  try { detailsOpen = localStorage.getItem(DETAILS_KEY) === '1'; } catch (e) {}
  const detailsToggle = document.getElementById('detailsToggle');
  detailsToggle.checked = detailsOpen;
  detailsToggle.addEventListener('change', () => {
    detailsOpen = detailsToggle.checked;
    try { localStorage.setItem(DETAILS_KEY, detailsOpen ? '1' : '0'); } catch (e) {}
    document.querySelectorAll('.ed-more').forEach((d) => { d.open = detailsOpen; });
  });

  // ---------- Ansicht: Bearbeiten (Raster mit allen Feldern) oder Board (wie im Spiel + Leiste) ----------
  const VIEW_KEY = 'jeopardy.editorView';
  let view = 'edit';
  try { if (localStorage.getItem(VIEW_KEY) === 'board') view = 'board'; } catch (e) {}
  let sel = null; // gewähltes Feld in der Board-Ansicht: { cat, row }, row -1 = Kategoriename
  function setView(v) {
    view = v;
    try { localStorage.setItem(VIEW_KEY, v); } catch (e) {}
    render();
  }
  $('viewEdit').addEventListener('click', () => setView('edit'));
  $('viewBoard').addEventListener('click', () => setView('board'));

  function render() {
    titleEl.value = set.title;
    document.querySelectorAll('.tabs button').forEach((b) =>
      b.classList.toggle('primary', Number(b.dataset.round) === round)
    );
    $('viewEdit').classList.toggle('primary', view === 'edit');
    $('viewBoard').classList.toggle('primary', view === 'board');
    grid.hidden = view !== 'edit';
    $('boardView').hidden = view !== 'board';
    $('detailsLabel').hidden = view !== 'edit';
    grid.innerHTML = '';
    if (view === 'edit') {
      set.rounds[round].categories.forEach((cat, c) => {
        const col = document.createElement('div');
        col.className = 'ed-cat';
        const name = document.createElement('input');
        name.value = cat.name;
        name.placeholder = 'Kategorie';
        name.dataset.cat = c;
        const solo = soloBox(cat);
        name.addEventListener('input', () => { cat.name = name.value; solo.refresh(); persist(); });
        col.append(name, solo);
        cat.clues.forEach((clue, row) => col.appendChild(clueBox(cat, clue, c, row)));
        grid.appendChild(col);
      });
    } else {
      renderBoard();
      renderDrawer();
    }
    refreshChecks();
  }

  // Häkchen „Solo“ je Kategorie. Song-Kategorien sind von selbst solo, bis man es umstellt.
  function soloBox(cat) {
    const l = document.createElement('label');
    l.className = 'ed-solo';
    l.title = 'Zuerst antwortet nur, wer am Zug ist. Erst nach einer falschen Antwort dürfen die anderen buzzern und klauen. „Song erraten“ und Kategorien mit mindestens drei Audio-Clips sind von selbst solo.';
    const box = document.createElement('input');
    box.type = 'checkbox';
    l.refresh = () => { box.checked = J.isSoloCat(cat); }; // Name geändert → Vorgabe kann sich ändern
    l.refresh();
    box.addEventListener('change', () => { cat.solo = box.checked; persist(); });
    l.append(box, ' Solo: erst nach ✗ buzzern');
    return l;
  }

  // ---------- Prüfbericht ----------
  let reportOpen = false;
  let issues = [];
  const whereText = (it) => {
    const cat = set.rounds[it.round].categories[it.cat];
    const name = (cat.name || '').trim() || `Kategorie ${it.cat + 1}`;
    return `Runde ${it.round + 1} · ${name}` + (it.row < 0 ? '' : ` · ${J.pointsFor(it.round, it.row)}`);
  };
  // Nach jeder Änderung (verzögert): Bericht, Markierungen und Board auffrischen
  let checkTimer = null;
  function afterChange() {
    clearTimeout(checkTimer);
    checkTimer = setTimeout(() => {
      if (view === 'board') renderBoard();
      refreshChecks();
    }, 200);
  }
  function refreshChecks() {
    issues = J.checkSet(set);
    renderReport();
    markGrid();
    const r = set.rounds[round];
    if (view === 'board') {
      const filled = r.categories.reduce((n, cat) => n + cat.clues.filter((cl, row) => !J.isBlankClue(cl, round, row)).length, 0);
      const total = r.categories.length * J.ROWS;
      const here = issues.filter((it) => it.round === round).length;
      $('edHint').textContent = `${filled} von ${total} Feldern ausgefüllt` + (here ? ` · ${here} ${here === 1 ? 'Hinweis' : 'Hinweise'} in dieser Runde` : '');
    } else {
      $('edHint').textContent = 'Alles wird automatisch gespeichert.';
    }
  }
  function renderReport() {
    const box = $('report');
    box.hidden = !reportOpen;
    if (!reportOpen) return;
    const bad = issues.filter((it) => it.level === 'bad').length;
    const warn = issues.length - bad;
    const counts = $('reportCounts');
    counts.replaceChildren();
    const chip = (cls, text) => { const s = document.createElement('span'); s.className = 'ed-chip ' + cls; s.textContent = text; counts.appendChild(s); };
    if (!issues.length) chip('ok', 'Alles in Ordnung ✓');
    if (bad) chip('bad', `${bad} ${bad === 1 ? 'Fehler' : 'Fehler'}`);
    if (warn) chip('warn', `${warn} ${warn === 1 ? 'Hinweis' : 'Hinweise'}`);
    const list = $('reportList');
    list.replaceChildren();
    const MAX = 60;
    issues.slice(0, MAX).forEach((it) => {
      const li = document.createElement('li');
      const dot = document.createElement('span');
      dot.className = 'ed-dot ' + it.level;
      const where = document.createElement('span');
      where.className = 'where';
      where.textContent = whereText(it);
      const what = document.createElement('span');
      what.className = 'what';
      what.textContent = it.msg;
      const go = document.createElement('button');
      go.type = 'button';
      go.className = 'small ghost';
      go.textContent = 'Zeigen';
      go.addEventListener('click', () => showIssue(it));
      li.append(dot, where, what, go);
      list.appendChild(li);
    });
    if (issues.length > MAX) {
      const li = document.createElement('li');
      li.className = 'more';
      li.textContent = `… und ${issues.length - MAX} weitere`;
      list.appendChild(li);
    }
  }
  // Markierungen im Raster (nur solange der Bericht offen ist)
  function markGrid() {
    if (view !== 'edit') return;
    grid.querySelectorAll('.ed-flag').forEach((el) => el.remove());
    grid.querySelectorAll('.issue-bad, .issue-warn').forEach((el) => el.classList.remove('issue-bad', 'issue-warn'));
    if (!reportOpen) return;
    for (const it of issues) {
      if (it.round !== round) continue;
      if (it.row < 0) {
        const inp = grid.querySelector(`.ed-cat > input[data-cat="${it.cat}"]`);
        if (inp) inp.classList.add('issue-' + it.level);
        continue;
      }
      const box = grid.querySelector(`.ed-clue[data-cat="${it.cat}"][data-row="${it.row}"]`);
      if (!box) continue;
      if (!box.classList.contains('issue-bad')) box.classList.add('issue-' + it.level);
      if (it.level === 'bad') box.classList.remove('issue-warn');
      const f = document.createElement('div');
      f.className = 'ed-flag ' + it.level;
      f.textContent = it.msg;
      box.querySelector('.ed-clue-head').after(f);
    }
  }
  function showIssue(it) {
    round = it.round;
    if (view === 'board') {
      sel = { cat: it.cat, row: it.row };
      render();
      $('drawer').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      const first = $('drawer').querySelector('input, textarea');
      if (first) first.focus({ preventScroll: true });
      return;
    }
    render();
    const target = it.row < 0
      ? grid.querySelector(`.ed-cat > input[data-cat="${it.cat}"]`)
      : grid.querySelector(`.ed-clue[data-cat="${it.cat}"][data-row="${it.row}"]`);
    if (!target) return;
    target.scrollIntoView({ block: 'center', behavior: 'smooth' });
    target.classList.remove('pulse');
    void target.offsetWidth;
    target.classList.add('pulse');
    const field = target.matches('input') ? target : target.querySelector('textarea');
    if (field) field.focus({ preventScroll: true });
  }
  function openReport() {
    reportOpen = true;
    refreshChecks();
    $('report').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  $('checkBtn').addEventListener('click', openReport);
  $('reportClose').addEventListener('click', () => { reportOpen = false; refreshChecks(); });

  // ---------- Board-Ansicht ----------
  function renderBoard() {
    const board = $('edBoard');
    board.replaceChildren();
    const cats = set.rounds[round].categories;
    const levelAt = (c, row) => {
      const mine = issues.filter((it) => it.round === round && it.cat === c && it.row === row);
      return mine.some((it) => it.level === 'bad') ? 'bad' : mine.length ? 'warn' : '';
    };
    const isSel = (c, row) => sel && sel.cat === c && sel.row === row;
    cats.forEach((cat, c) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'cell cat' + (isSel(c, -1) ? ' sel' : '') + (cat.name.trim() ? '' : ' empty');
      b.textContent = cat.name.trim() || `Kategorie ${c + 1}`;
      b.title = 'Kategorie umbenennen';
      b.addEventListener('click', () => select(c, -1));
      board.appendChild(b);
    });
    for (let row = 0; row < J.ROWS; row++) {
      cats.forEach((cat, c) => {
        const cl = cat.clues[row];
        const empty = J.isBlankClue(cl, round, row);
        const lvl = empty ? '' : levelAt(c, row);
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'cell val' + (empty ? ' empty' : '') + (lvl ? ' issue-' + lvl : '') + (isSel(c, row) ? ' sel' : '');
        b.dataset.cat = c;
        b.dataset.row = row;
        const v = document.createElement('span');
        v.className = 'v';
        v.textContent = J.pointsFor(round, row);
        const icons = document.createElement('span');
        icons.className = 'icons';
        icons.textContent = [
          { estimate: '🔢', order: '↕️', choice: '🅰️' }[cl.kind] || '',
          cl.img ? '🖼' : '',
          cl.media ? (J.mediaTypeOf(cl) === 'video' ? '🎬' : '🔊') : '',
        ].filter(Boolean).join(' ');
        const mini = document.createElement('span');
        mini.className = 'mini';
        mini.textContent = empty ? 'noch leer' : (J.orderItems(cl.a)[0] || cl.a || '');
        b.append(v, icons, mini);
        b.addEventListener('click', () => select(c, row));
        board.appendChild(b);
      });
    }
  }
  function select(c, row) {
    sel = { cat: c, row };
    renderBoard();
    renderDrawer();
    const first = $('drawer').querySelector('textarea, input');
    if (first) first.focus({ preventScroll: true });
  }
  function renderDrawer() {
    const d = $('drawer');
    d.replaceChildren();
    if (!sel) {
      const p = document.createElement('p');
      p.className = 'hint';
      p.textContent = 'Klick auf ein Feld, um es hier zu bearbeiten. Gestrichelt = noch leer, Punkt = Hinweis aus dem Prüfbericht.';
      d.appendChild(p);
      return;
    }
    const cat = set.rounds[round].categories[sel.cat];
    const h = document.createElement('h3');
    h.textContent = (cat.name.trim() || `Kategorie ${sel.cat + 1}`) + (sel.row < 0 ? '' : ' · ' + J.pointsFor(round, sel.row));
    d.appendChild(h);
    if (sel.row < 0) {
      const l = document.createElement('label');
      l.className = 'ed-label';
      const t = document.createElement('span');
      t.textContent = 'Name der Kategorie';
      const inp = document.createElement('input');
      inp.value = cat.name;
      inp.placeholder = 'Kategorie';
      const solo = soloBox(cat);
      inp.addEventListener('input', () => { cat.name = inp.value; solo.refresh(); h.textContent = inp.value.trim() || `Kategorie ${sel.cat + 1}`; persist(); });
      l.append(t, inp);
      d.append(l, solo);
      return;
    }
    d.appendChild(clueBox(cat, cat.clues[sel.row], sel.cat, sel.row, true));
  }

  // ---------- Vorschau: so sehen TV und Handys die Frage ----------
  const pv = $('preview');
  let pvAt = null;
  let pvSolved = false;
  let pvPerm = null;
  function openPreview(c, row) {
    pvAt = { cat: c, row };
    pvSolved = false;
    pvPerm = null;
    drawPreview();
    if (!pv.open) pv.showModal();
  }
  function stepPreview(dir) {
    // Spaltenweise durch die Runde: Kategorie 1 von 100 bis 500, dann Kategorie 2 …
    const n = J.CATS * J.ROWS;
    const i = (pvAt.cat * J.ROWS + pvAt.row + dir + n) % n;
    openPreview(Math.floor(i / J.ROWS), i % J.ROWS);
  }
  function stageContent(clue, cat, value, phone) {
    const frag = document.createDocumentFragment();
    const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
    frag.appendChild(el('div', 'clue-meta', `${cat.name || 'Kategorie'} – ${value}`));
    const img = J.safeImg(clue.img);
    if (img) {
      const i = el('img', 'clue-img');
      i.alt = '';
      i.src = img;
      frag.appendChild(i);
    }
    const media = J.safeMedia(clue.media);
    if (media) {
      const kind = J.mediaTypeOf(clue);
      if (phone) frag.appendChild(el('div', 'ed-pv-chip', kind === 'video' ? '🎬 Video-Clip' : '🔊 Audio-Clip'));
      else {
        const m = el(kind === 'video' ? 'video' : 'audio', 'ed-pv-media');
        m.controls = true;
        m.preload = 'metadata';
        m.src = media;
        frag.appendChild(m);
      }
    }
    if (clue.q) frag.appendChild(el('div', 'clue-text', clue.q));
    const items = J.orderItems(clue.a);
    const box = el('div', 'special-box');
    if (clue.kind === 'choice' && items.length) {
      if (!pvPerm || pvPerm.length !== items.length) pvPerm = J.choicePerm(items);
      const mc = el('div', 'mc' + (pvSolved ? ' revealed' : ''));
      pvPerm.forEach((orig, i) => {
        const b = el('button', 'mc-opt' + (pvSolved && orig === 0 ? ' right' : ''));
        b.type = 'button';
        b.disabled = true;
        b.append(el('span', 'mc-letter', 'ABCDEFGH'[i]), el('span', 'mc-text', items[orig]));
        mc.appendChild(b);
      });
      box.appendChild(mc);
    } else if (clue.kind === 'order' && items.length) {
      if (!pvPerm || pvPerm.length !== items.length) pvPerm = items.length > 1 ? J.shufflePerm(items.length) : [0];
      const ol = el('ol', 'order-list' + (pvSolved ? ' solved' : ''));
      (pvSolved ? items.map((_, i) => i) : pvPerm).forEach((i) => { const li = el('li'); li.appendChild(el('span', null, items[i])); ol.appendChild(li); });
      box.appendChild(ol);
    } else if (clue.kind === 'estimate') {
      if (phone && !pvSolved) {
        const f = el('div', 'est-form');
        const inp = el('input');
        inp.placeholder = 'Deine Schätzung';
        inp.disabled = true;
        f.appendChild(inp);
        box.appendChild(f);
      } else if (!pvSolved) box.appendChild(el('div', 'special-status', '🔢 Alle tippen eine Zahl'));
    }
    if (box.childNodes.length) frag.appendChild(box);
    if (pvSolved && clue.kind !== 'choice' && clue.kind !== 'order' && clue.a) frag.appendChild(el('div', 'clue-answer', clue.a));
    if (phone && !clue.kind && !pvSolved) {
      const b = el('button', 'buzzer', 'BUZZ');
      b.type = 'button';
      b.disabled = true;
      frag.appendChild(b);
    }
    return frag;
  }
  function drawPreview() {
    if (!pvAt) return;
    const cat = set.rounds[round].categories[pvAt.cat];
    const clue = cat.clues[pvAt.row];
    const value = J.pointsFor(round, pvAt.row);
    $('pvTitle').textContent = `Vorschau · ${cat.name || 'Kategorie ' + (pvAt.cat + 1)} · ${value}`;
    $('pvQuestion').classList.toggle('primary', !pvSolved);
    $('pvSolution').classList.toggle('primary', pvSolved);
    $('pvTv').replaceChildren(stageContent(clue, cat, value, false));
    $('pvPhone').replaceChildren(stageContent(clue, cat, value, true));
    const notes = [];
    if (J.isBlankClue(clue, round, pvAt.row)) notes.push('Dieses Feld ist noch leer.');
    if (clue.img && clue.pixel) notes.push('Im Spiel startet das Bild verpixelt und wird per Knopf schärfer.');
    if (clue.img && clue.zoom) notes.push('Im Spiel startet das Bild als kleiner Ausschnitt und zoomt heraus.');
    if (clue.kind === 'choice' || clue.kind === 'order') notes.push('Im Spiel wird die Reihenfolge jedes Mal neu gemischt.');
    if (pvSolved && clue.note) notes.push('Deine Notiz: ' + clue.note);
    $('pvNote').textContent = notes.join(' ');
  }
  $('pvQuestion').addEventListener('click', () => { pvSolved = false; drawPreview(); });
  $('pvSolution').addEventListener('click', () => { pvSolved = true; drawPreview(); });
  $('pvPrev').addEventListener('click', () => stepPreview(-1));
  $('pvNext').addEventListener('click', () => stepPreview(1));
  $('pvClose').addEventListener('click', () => pv.close());
  pv.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); stepPreview(-1); }
    if (e.key === 'ArrowRight') { e.preventDefault(); stepPreview(1); }
  });
  // Klick neben das Fenster schließt es
  pv.addEventListener('click', (e) => { if (e.target === pv) pv.close(); });
  // Clips anhalten, wenn die Vorschau zugeht
  pv.addEventListener('close', () => { $('pvTv').replaceChildren(); $('pvPhone').replaceChildren(); });

  // Ein Fragenfeld (Frage, Antwort, Notiz, „Mehr“). Im Raster und in der Leiste der Board-Ansicht gleich.
  function clueBox(cat, clue, c, row, inDrawer = false) {
    const box = document.createElement('div');
    // Ab der zweiten Frage einer Kategorie stehen „Frage“ und „Notiz“ nicht mehr sichtbar über jedem Feld
    box.className = 'ed-clue' + (row > 0 && !inDrawer ? ' compact' : '');
    box.dataset.cat = c;
    box.dataset.row = row;
    const head = document.createElement('div');
    head.className = 'ed-clue-head';
    const pts = document.createElement('div');
    pts.className = 'pts';
    pts.textContent = J.pointsFor(round, row);
    const eye = document.createElement('button');
    eye.type = 'button';
    eye.className = 'small ghost ed-eye';
    eye.textContent = '👁 Vorschau';
    eye.title = 'So sehen TV und Handys diese Frage';
    eye.addEventListener('click', () => openPreview(c, row));
    head.append(pts, eye);
    box.appendChild(head);
    const label = (text, el, std) => {
      const l = document.createElement('label');
      l.className = 'ed-label' + (std ? ' std' : '');
      const t = document.createElement('span');
      t.textContent = text;
      l.append(t, el);
      return l;
    };
    const q = document.createElement('textarea');
    q.value = clue.q;
    q.placeholder = 'Was die Spieler sehen';
    q.addEventListener('input', () => { clue.q = q.value; persist(); });
    const a = document.createElement('input');
    a.className = 'answer-field';
    a.value = clue.a;
    a.addEventListener('input', () => { clue.a = a.value; persist(); });
    const note = document.createElement('input');
    note.className = 'note-field';
    note.value = clue.note || '';
    note.placeholder = 'Notiz für dich, z. B. „auch richtig: …“';
    note.addEventListener('input', () => { clue.note = note.value; persist(); });
    // Fragenart: normal, Schätzfrage (alle tippen eine Zahl), Reihenfolge (alle sortieren), Multiple Choice
    const kind = document.createElement('select');
    kind.className = 'ed-kind';
    kind.innerHTML = '<option value="">Normale Frage</option><option value="estimate">🔢 Schätzfrage</option><option value="order">↕️ Reihenfolge</option><option value="choice">🅰️ Multiple Choice</option>';
    kind.value = clue.kind || '';
    const aLabel = label('Antwort', a);
    const opts = optionFields(clue, a);
    const hint = hintControls(clue, a);
    const more = document.createElement('details');
    more.className = 'ed-more';
    more.open = detailsOpen || inDrawer;
    const sum = document.createElement('summary');
    more.appendChild(sum);
    // Zusammenfassung: was unter „Mehr“ eingestellt ist, sieht man auch eingeklappt
    const summarize = () => {
      const chips = [];
      const k = { estimate: '🔢 Schätzfrage', order: '↕️ Reihenfolge', choice: '🅰️ Multiple Choice' }[clue.kind];
      if (k) chips.push(k);
      if (!clue.kind && J.hintType(clue) !== 'letters') chips.push('💡 ' + (J.HINT_TYPES.find((t) => t.id === J.hintType(clue)) || {}).label);
      if (clue.img) chips.push(clue.pixel ? '🖼 Bild (verpixelt)' : clue.zoom ? '🖼 Bild (Zoom)' : '🖼 Bild');
      if (clue.media) chips.push(J.mediaTypeOf(clue) === 'video' ? '🎬 Video' : '🔊 Audio');
      sum.textContent = chips.length ? 'Mehr · ' + chips.join(' · ') : 'Mehr: Fragenart, Tipp, Bild, Clip';
      sum.classList.toggle('set', chips.length > 0);
    };
    const applyKind = () => {
      const multi = clue.kind === 'choice' || clue.kind === 'order';
      aLabel.hidden = multi;
      opts.el.hidden = !multi;
      if (multi) opts.draw();
      aLabel.firstChild.textContent = clue.kind === 'estimate' ? 'Richtige Zahl' : 'Antwort';
      a.placeholder = clue.kind === 'estimate' ? 'z. B. 330' : 'Sehen die Spieler nach dem Aufdecken';
      hint.hidden = !!clue.kind; // Joker gibt es nur bei normalen Fragen
      summarize();
    };
    kind.addEventListener('change', () => {
      if (kind.value) clue.kind = kind.value; else delete clue.kind;
      applyKind();
      persist();
    });
    more.append(label('Fragenart', kind), hint, imageControls(clue));
    if (window.JMedia) more.appendChild(JMedia.editorControls(clue, persist));
    // Bild/Clip/Tipp ändern sich in eigenen Bausteinen → Zusammenfassung nach jeder Eingabe auffrischen
    for (const ev of ['change', 'input', 'click']) more.addEventListener(ev, () => setTimeout(summarize, 0));
    applyKind();
    box.append(label('Frage', q, true), aLabel, opts.el, label('Notiz · nur für dich', note, true), more);
    return box;
  }

  // Multiple Choice / Reihenfolge: eine Zeile pro Antwort statt „A | B | C | D“ in einem Feld.
  // Gespeichert wird weiter als Text mit „|“ (bei Multiple Choice steht die richtige Antwort zuerst).
  const MAX_OPTS = 6;
  function optionFields(clue, answerInput) {
    const el = document.createElement('div');
    el.className = 'ed-opts';
    let parts = [];
    const save = () => {
      clue.a = parts.map((p) => p.trim()).filter(Boolean).join(' | ');
      answerInput.value = clue.a;
      answerInput.dispatchEvent(new Event('input')); // Tipp-Vorschau usw. auffrischen, speichert auch
    };
    function draw(reparse = true) {
      const choice = clue.kind === 'choice';
      if (reparse) parts = J.orderItems(clue.a);
      while (parts.length < (choice ? 2 : 4)) parts.push('');
      el.replaceChildren();
      const head = document.createElement('span');
      head.className = 'ed-opts-head';
      head.textContent = choice ? 'Antworten – die richtige steht oben' : 'Richtige Reihenfolge, von oben nach unten';
      el.appendChild(head);
      parts.forEach((text, i) => {
        const row = document.createElement('div');
        row.className = 'ed-opt' + (choice && i === 0 ? ' right' : '');
        const tag = document.createElement('span');
        tag.className = 'ed-opt-tag';
        tag.textContent = choice ? (i === 0 ? '✓' : '✗') : String(i + 1);
        const inp = document.createElement('input');
        inp.value = text;
        inp.placeholder = choice ? (i === 0 ? 'Richtige Antwort' : 'Falsche Antwort') : `${i + 1}. Stelle`;
        inp.addEventListener('input', () => { parts[i] = inp.value.replace(/\|/g, '/'); save(); });
        row.append(tag, inp);
        el.appendChild(row);
      });
      if (parts.length < MAX_OPTS) {
        const add = document.createElement('button');
        add.type = 'button';
        add.className = 'small ghost ed-opt-add';
        add.textContent = '＋ Antwort';
        add.addEventListener('click', () => {
          parts.push(''); // leere Zeile; gespeichert wird sie erst, wenn etwas drinsteht
          draw(false);
          const inputs = el.querySelectorAll('input');
          inputs[inputs.length - 1].focus();
        });
        el.appendChild(add);
      }
    }
    return { el, draw };
  }

  // Tipp-Art für den 💡-Joker: Auswahl, eigener Text und Vorschau, was der Spieler sieht
  function hintControls(clue, answerInput) {
    const wrap = document.createElement('div');
    wrap.className = 'ed-hint';
    wrap.hidden = !!clue.kind;
    const sel = document.createElement('select');
    sel.title = 'Was zeigt der Tipp-Joker bei dieser Frage?';
    sel.innerHTML = J.HINT_TYPES.map((t) => `<option value="${t.id}">💡 ${J.escapeHtml(t.label)}</option>`).join('');
    sel.value = J.hintType(clue);
    const text = document.createElement('input');
    text.className = 'ed-hint-text';
    text.maxLength = 200;
    text.placeholder = 'Dein Tipp, z. B. „Hat mit Stacks zu tun“';
    text.value = clue.hintText || '';
    const preview = document.createElement('div');
    preview.className = 'ed-hint-preview';
    const update = () => {
      text.hidden = sel.value !== 'custom';
      const h = J.hintFor(clue);
      preview.textContent = h == null ? 'Tipp-Joker ist bei dieser Frage gesperrt' : h ? 'Spieler sieht: ' + h : '';
    };
    sel.addEventListener('change', () => {
      if (sel.value === 'letters') delete clue.hint; else clue.hint = sel.value;
      if (sel.value !== 'custom') delete clue.hintText; else clue.hintText = text.value;
      update(); persist();
    });
    text.addEventListener('input', () => { clue.hintText = text.value; update(); persist(); });
    answerInput.addEventListener('input', update);
    update();
    wrap.append(sel, text, preview);
    return wrap;
  }

  titleEl.addEventListener('input', () => { set.title = titleEl.value; persist(); });

  document.querySelectorAll('.tabs button').forEach((b) =>
    b.addEventListener('click', () => { round = Number(b.dataset.round); sel = null; render(); })
  );

  document.getElementById('export').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(set, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safe = (set.title || 'jeopardy').replace(/[^\w\-äöüÄÖÜß ]+/g, '').trim() || 'jeopardy';
    a.href = url;
    a.download = safe + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  const fileInput = document.getElementById('importFile');
  document.getElementById('importBtn').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    if (!file) return;
    try {
      if (file.size > J.MAX_SET_FILE_BYTES) throw new Error('Die Datei ist zu groß (höchstens 8 MB).');
      const imported = J.parseSetFile(await file.text(), file.size);
      if (lib) {
        // Import legt ein neues Set an, statt das aktive zu überschreiben
        const base = file.name.replace(/\.json$/i, '');
        await createSet((imported.title && imported.title !== 'Jeopardy' ? imported.title : base).slice(0, 60), imported);
      } else {
        set = imported;
        persist();
        render();
      }
      openReport(); // Nach dem Import gleich zeigen, was fehlt oder auffällt
    } catch (e) {
      alert('Import fehlgeschlagen: ' + e.message);
    }
    fileInput.value = '';
  });

  document.getElementById('reset').addEventListener('click', () => {
    if (!confirm('Alle Kategorien, Fragen und Antworten löschen?')) return;
    set = J.defaultSet();
    persist();
    render();
  });

  render();
  renderSetBar();
  guard(() => connect());
})();
