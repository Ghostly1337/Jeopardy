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
      : lib.kind === 'server' ? '☁ Auf dem Server gespeichert' : '💾 Nur in diesem Browser gespeichert';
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
    J.saveSet(set);
    round = 0;
    render();
    renderSetBar();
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

  function render() {
    titleEl.value = set.title;
    document.querySelectorAll('.tabs button').forEach((b) =>
      b.classList.toggle('primary', Number(b.dataset.round) === round)
    );
    grid.innerHTML = '';
    set.rounds[round].categories.forEach((cat, c) => {
      const col = document.createElement('div');
      col.className = 'ed-cat';
      const name = document.createElement('input');
      name.value = cat.name;
      name.placeholder = 'Kategorie';
      name.addEventListener('input', () => { cat.name = name.value; persist(); });
      col.appendChild(name);
      cat.clues.forEach((clue, row) => {
        const box = document.createElement('div');
        // Ab der zweiten Frage einer Kategorie stehen „Frage“ und „Notiz“ nicht mehr sichtbar über jedem Feld
        box.className = 'ed-clue' + (row > 0 ? ' compact' : '');
        box.innerHTML = `<div class="pts">${J.pointsFor(round, row)}</div>`;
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
        more.open = detailsOpen;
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
        col.appendChild(box);
      });
      grid.appendChild(col);
    });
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
    b.addEventListener('click', () => { round = Number(b.dataset.round); render(); })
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
