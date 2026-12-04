(function () {
  let set = J.loadSet();
  let state = J.loadState();
  const HISTORY_LIMIT = 200;
  const $ = (id) => document.getElementById(id);

  // ---------- State-Änderungen mit Undo ----------
  function snapshot(label) {
    return {
      label,
      round: state.round,
      used: JSON.parse(JSON.stringify(state.used)),
      players: JSON.parse(JSON.stringify(state.players)),
      current: state.current ? JSON.parse(JSON.stringify(state.current)) : null,
      turn: state.turn,
      finished: state.finished,
      stats: JSON.parse(JSON.stringify(state.stats || {})),
      personStats: JSON.parse(JSON.stringify(state.personStats || {})),
      mode: state.mode,
      teamSize: state.teamSize,
    };
  }

  function mutate(label, fn) {
    state.history.push(snapshot(label));
    if (state.history.length > HISTORY_LIMIT) state.history.shift();
    fn();
    commit();
  }

  function undo() {
    const snap = state.history.pop();
    if (!snap) return;
    stopIntro(false);
    state.round = snap.round;
    state.used = snap.used;
    state.players = snap.players;
    state.current = snap.current;
    state.turn = snap.turn || null;
    state.finished = !!snap.finished;
    state.stats = snap.stats || {};
    state.personStats = snap.personStats || {};
    if (snap.mode) state.mode = snap.mode;
    if (snap.teamSize) state.teamSize = snap.teamSize;
    pendingBuzz = null;
    if (state.current) state.current.timer = null; // alte Timer nicht wiederbeleben
    commit();
  }

  function commit() {
    J.saveState(state);
    render();
    broadcast();
  }

  // ---------- Rendering ----------
  // Raumcode-Karte: QR-Code und Link braucht man nur beim Beitreten. Läuft das Spiel, klappt sie
  // auf eine Zeile zusammen; „QR-Code zeigen“ holt sie zurück (z. B. für Nachzügler).
  let roomOpen = false;
  function renderRoom() {
    const started = gameStarted();
    if (!started) roomOpen = false;
    $('room').classList.toggle('compact', started && !roomOpen);
    $('roomToggle').hidden = !started;
    $('roomToggle').textContent = roomOpen ? 'QR-Code ausblenden' : 'QR-Code zeigen';
    $('roomToggle').setAttribute('aria-expanded', String(roomOpen));
  }
  $('roomToggle').addEventListener('click', () => { roomOpen = !roomOpen; renderRoom(); });

  function render() {
    if (typeof renderReactToggle === 'function') renderReactToggle();
    if (typeof renderShare === 'function') renderShare();
    renderBoard();
    renderClue();
    renderPlayers();
    renderLog();
    renderFinish();
    renderModeUI();
    renderRoom();
    // Gleiche Daten wie bei den Spielern (inkl. Kategoriename) – sonst bleibt der Titel leer
    J.renderIntro($('intro'), J.publicState(set, state).intro,
      state.round, Array.from({ length: J.ROWS }, (_, row) => J.pointsFor(state.round, row)));
    $('introBtn').disabled = !!state.current || !!state.intro;
    J.renderTurn($('turnBanner'), state.players, state.turn);
    $('r0').className = state.round === 0 ? 'primary' : '';
    $('r1').className = state.round === 1 ? 'primary' : '';
    $('undo').disabled = state.history.length === 0;
  }

  function renderBoard() {
    const r = state.round;
    const cats = set.rounds[r].categories;
    const board = $('board');
    board.innerHTML = '';
    const intro = state.intro && state.intro.round === r ? state.intro : null;
    board.classList.toggle('intro-active', !!intro);
    cats.forEach((c, i) => {
      const el = document.createElement('div');
      el.className = 'cell cat' + J.introCellClass(intro, i);
      el.textContent = c.name;
      board.appendChild(el);
    });
    for (let row = 0; row < J.ROWS; row++) {
      for (let c = 0; c < J.CATS; c++) {
        const el = document.createElement('div');
        const used = state.used[r][c][row];
        const cur = state.current;
        const active = cur && cur.round === r && cur.cat === c && cur.row === row;
        el.className = 'cell val' + (used ? ' used' : '') + (active ? ' active' : '');
        el.textContent = J.pointsFor(r, row);
        el.title = cats[c].clues[row].q;
        el.style.setProperty('--i', row * J.CATS + c);
        el.addEventListener('click', () => onCell(c, row));
        board.appendChild(el);
      }
    }
  }

  function onCell(cat, row) {
    if (state.intro) return;
    const r = state.round;
    if (state.used[r][cat][row]) {
      if (confirm('Dieses Feld wieder freigeben?')) {
        mutate(`Feld ${J.pointsFor(r, row)} „${set.rounds[r].categories[cat].name}“ freigegeben`, () => {
          state.used[r][cat][row] = false;
        });
      }
      return;
    }
    // Verpixelte Bilder: Buzzer-Rennen – der Buzzer öffnet sofort für alle, wer das Bild
    // zuerst erkennt, darf antworten (sonst könnte der Spieler am Zug einfach abwarten)
    const race = J.pixelLevel(set.rounds[r].categories[cat].clues[row], { revealed: false }) != null && state.players.length > 0;
    const clue = set.rounds[r].categories[cat].clues[row];
    const kind = J.CLUE_KINDS.includes(clue.kind) ? clue.kind : 'normal';
    // Fragen mit Clip sind ebenfalls ein Buzzer-Rennen – der Buzzer öffnet aber erst, wenn der Host
    // den Clip startet (sonst könnte man einfach abwarten, bis alles zu sehen/hören ist)
    const mediaRace = !race && kind === 'normal' && !!J.safeMedia(clue.media) && state.players.length > 0;
    mutate(`Frage ${J.pointsFor(r, row)} „${set.rounds[r].categories[cat].name}“ geöffnet`, () => {
      state.current = {
        round: r, cat, row, revealed: false, judged: {}, kind,
        buzz: race ? { open: false, winner: null, arming: true } : closedBuzz(), timer: null,
        ...(mediaRace ? { mediaRace: true } : {}),
      };
      // Schätzfrage / Reihenfolge: alle geben am Handy ab, du löst auf
      if (kind === 'estimate') state.current.est = { guesses: {} };
      if (kind === 'order') state.current.ord = { perm: J.shufflePerm(J.orderItems(clue.a).length), answers: {} };
      if (kind === 'choice') state.current.mc = { perm: J.choicePerm(J.orderItems(clue.a)), answers: {} };
    });
    sound('open');
    if (race) armBuzz();
  }

  const nameOf = (pid) => (state.players.find((p) => p.id === pid) || {}).name || '?';
  const isTeam = () => state.mode === 'team';
  const ids = () => state.players.map((p) => p.id);
  // „Anna (Team Rot)“ im Team-Modus, sonst nur der Spielername
  const whoBuzzed = (buzz) => (isTeam() && buzz.winnerName ? `${buzz.winnerName} (${nameOf(buzz.winner)})` : nameOf(buzz.winner));

  // ---------- Buzzer ----------
  // Spieler, die bei dieser Frage noch nicht gewertet wurden
  function unjudged() {
    const j = state.current.judged || {};
    return state.players.filter((p) => !j[p.id]);
  }

  // Neue Buzzer-Runde mit eigener ID, damit verspätete Buzzes aus einer älteren Runde nicht zählen
  // Der Host merkt sich, wann er den Buzzer geöffnet hat – die Zeit vom Handy wird damit geprüft
  let buzzOpenedAt = null; // { id, t } mit performance.now()
  const openBuzz = () => {
    const id = Date.now().toString(36) + Math.floor(J.cryptoRandom() * 46656).toString(36);
    buzzOpenedAt = { id, t: performance.now() };
    return { open: true, winner: null, id };
  };
  const closedBuzz = () => ({ open: false, winner: null });

  function stat(pid) {
    if (!state.stats) state.stats = {};
    return state.stats[pid] || (state.stats[pid] = { right: 0, wrong: 0, buzzWins: 0, steals: 0 });
  }

  // Fairer Buzzer: Jedes Handy misst die Reaktionszeit ab dem Moment, in dem der Knopf dort
  // erschien. Der Host sammelt nach dem ersten Buzz kurz alle weiteren ein und nimmt die
  // schnellste Reaktion – so entscheidet der Reflex, nicht die Internetleitung.
  let pendingBuzz = null;
  function handleBuzz(conn, msg) {
    const cur = state.current;
    const pid = conn.playerId;
    if (!cur || !cur.buzz || !cur.buzz.open || !pid) return;
    if (msg.id !== cur.buzz.id) return;
    if (!state.players.some((p) => p.id === pid) || (cur.judged || {})[pid]) return;
    // Handy-Zeit gegen die eigene Messung prüfen (gefälschte „101 ms“ werden hochgesetzt)
    const hostMs = buzzOpenedAt && buzzOpenedAt.id === cur.buzz.id ? performance.now() - buzzOpenedAt.t : null;
    const reaction = J.plausibleReaction(msg.reaction, hostMs, J.netDelay(conn.rtts), J.net.mode === 'relay' ? 900 : 300);
    if (reaction == null) return; // unmenschlich schnell = Frühstart, zählt nicht
    if (!pendingBuzz || pendingBuzz.id !== cur.buzz.id) {
      pendingBuzz = { id: cur.buzz.id, entries: new Map() };
      setTimeout(decideBuzz, window.JEOP_BUZZ_WINDOW_MS || (J.net.mode === 'relay' ? J.BUZZ_WINDOW_RELAY_MS : J.BUZZ_WINDOW_MS));
    }
    // Pro Spieler/Team zählt die schnellste Reaktion (im Team-Modus kann jedes Mitglied drücken)
    const prev = pendingBuzz.entries.get(pid);
    if (!prev || reaction < prev.ms) pendingBuzz.entries.set(pid, { ms: reaction, name: conn.memberName || null });
  }

  // ---------- Schätzfrage / Reihenfolge ----------
  // Abgaben ändern nur den Zwischenstand (ohne Undo-Eintrag); erst „Auflösen“ vergibt Punkte.
  function handleSubmission(conn, msg) {
    const cur = state.current;
    const pid = conn.playerId;
    if (!cur || cur.revealed || !pid || !state.players.some((p) => p.id === pid)) return;
    const clue = set.rounds[cur.round].categories[cur.cat].clues[cur.row];
    if (msg.type === 'estimate' && cur.kind === 'estimate') {
      const v = J.parseNumber(msg.value);
      if (v == null || Math.abs(v) > 1e15) return;
      cur.est.guesses[pid] = v;
    } else if (msg.type === 'order' && cur.kind === 'order') {
      const n = J.orderItems(clue.a).length;
      if (!J.isPerm(msg.order, n)) return;
      cur.ord.answers[pid] = msg.order.map((i) => cur.ord.perm[i]); // angezeigte Position → Original
    } else if (msg.type === 'choice' && cur.kind === 'choice') {
      const n = J.orderItems(clue.a).length;
      if (!Number.isInteger(msg.pick) || msg.pick < 0 || msg.pick >= n) return;
      cur.mc.answers[pid] = cur.mc.perm[msg.pick]; // 0 = richtige Antwort
    } else return;
    commit();
    // Team-Modus: alle im Team sehen sofort, was für sie abgegeben wurde (sonst zählt unbemerkt
    // die zuletzt angekommene Abgabe eines anderen Mitglieds)
    sendTeamAnswer(pid, conn, msg.type === 'estimate' ? cur.est.guesses[pid]
      : msg.type === 'choice' ? msg.pick : msg.order);
  }

  function sendTeamAnswer(pid, from, value) {
    if (!isTeam()) return;
    const cur = state.current;
    const out = { type: 'teamAnswer', key: `${cur.round}:${cur.cat}:${cur.row}`, kind: cur.kind, value, by: from.memberName || null };
    teamDrafts.delete(pid + '|' + out.key);
    conns.forEach((c) => { if (c.open && c.playerId === pid) c.send(out); });
  }

  function resolveSpecial() {
    const cur = state.current;
    if (!cur || cur.revealed) return;
    const clue = set.rounds[cur.round].categories[cur.cat].clues[cur.row];
    const value = J.pointsFor(cur.round, cur.row);
    let winners = [];
    if (cur.kind === 'estimate') {
      const answer = J.parseNumber(clue.a);
      winners = J.estimateWinners(cur.est.guesses, answer);
      cur.est.answer = answer;
    } else if (cur.kind === 'choice') {
      winners = Object.keys(cur.mc.answers).filter((id) => cur.mc.answers[id] === 0);
    } else {
      winners = Object.keys(cur.ord.answers).filter((id) => J.orderCorrect(cur.ord.answers[id]));
    }
    winners = winners.filter((id) => state.players.some((p) => p.id === id));
    // Multiple Choice und Reihenfolge: wer falsch abgegeben hat, verliert den halben Wert (wie sonst bei ✗).
    // Schätzfrage: kein Abzug – da liegt fast jeder daneben, es zählt nur, wer am nächsten ist.
    const penalty = J.penaltyFor(cur.round, cur.row);
    const answers = cur.kind === 'choice' ? cur.mc.answers : cur.kind === 'order' ? cur.ord.answers : {};
    // Multiple Choice / Reihenfolge: Enthalten gibt es nicht – wer nichts abgibt, zählt wie falsch
    const losers = cur.kind === 'estimate' ? []
      : state.players.map((p) => p.id).filter((id) => !winners.includes(id));
    const gainOf = (id) => scoreFor(cur, id).gain;
    const label = [winners.length ? winners.map((id) => `${nameOf(id)} +${gainOf(id)}`).join(', ') : 'niemand richtig',
      losers.length ? `${losers.map(nameOf).join(', ')} −${penalty}` : ''].filter(Boolean).join(' · ');
    mutate(`Aufgelöst: ${label}`, () => {
      if (cur.kind === 'estimate') cur.est.winners = winners;
      cur.pts = {};
      winners.forEach((id) => {
        cur.pts[id] = gainOf(id);
        state.players.find((p) => p.id === id).score += cur.pts[id];
        cur.judged[id] = 'right';
        stat(id).right++;
      });
      losers.forEach((id) => {
        state.players.find((p) => p.id === id).score -= penalty;
        cur.judged[id] = 'wrong';
        stat(id).wrong++;
      });
      cur.revealed = true;
      cur.timer = null;
      state.used[cur.round][cur.cat][cur.row] = true;
    });
    sound(winners.length ? 'right' : 'wrong');
  }
  $('resolveBtn').addEventListener('click', resolveSpecial);

  // Abgaben-Übersicht im Host-Pult
  function renderSpecial(cur, clue) {
    const box = $('special');
    const special = J.isSpecialKind(cur.kind);
    box.hidden = !special;
    $('judge').hidden = special;
    $('buzzBtn').hidden = special;
    $('reveal').hidden = special;
    $('resolveBtn').hidden = !special || cur.revealed;
    if (!special) return;
    const value = J.pointsFor(cur.round, cur.row);
    const answers = cur.kind === 'estimate' ? cur.est.guesses : cur.kind === 'choice' ? cur.mc.answers : cur.ord.answers;
    const items = cur.kind !== 'estimate' ? J.orderItems(clue.a) : null;
    const n = Object.keys(answers).length;
    const rows = state.players.map((p) => {
      const has = p.id in answers;
      let detail = has ? '✓ abgegeben' : '… wartet';
      if (has && cur.kind === 'estimate') detail = String(answers[p.id]).replace('.', ',');
      if (has && cur.kind === 'choice') detail = (answers[p.id] === 0 ? '✓ ' : '✗ ') + items[answers[p.id]];
      if (has && cur.kind === 'order') detail = (J.orderCorrect(answers[p.id]) ? '✓ ' : '✗ ') + answers[p.id].map((i) => items[i]).join(' → ');
      const won = cur.judged[p.id] === 'right';
      const lost = cur.judged[p.id] === 'wrong';
      const pen = J.penaltyFor(cur.round, cur.row);
      const got = cur.pts && p.id in cur.pts ? cur.pts[p.id] : scoreFor(cur, p.id).gain;
      const mark = state.turn === p.id ? '🎯 ' : '';
      return `<div class="srow${won ? ' won' : ''}${lost ? ' lost' : ''}"><span class="name">${mark}${J.escapeHtml(p.name)}</span><span>${J.escapeHtml(detail)}${won ? ` · +${got}` : ''}${lost ? ` · −${pen}` : ''}</span></div>`;
    }).join('');
    const total = state.players.length;
    const head = cur.kind === 'estimate' ? `🔢 Schätzfrage – ${n}/${total} getippt`
      : cur.kind === 'choice' ? `🅰️ Multiple Choice – ${n}/${total} gewählt` : `↕️ Reihenfolge – ${n}/${total} abgegeben`;
    const pen = J.penaltyFor(cur.round, cur.row);
    const share = otherShare();
    const other = state.turn && share !== 100 ? J.shareOf(value, share) : null;
    const plus = other == null ? `+${value}` : `+${value} (🎯 am Zug) bzw. +${other} (alle anderen)`;
    const rule = cur.kind === 'estimate' ? `Wer am nächsten dran ist, bekommt ${plus} (kein Abzug)`
      : cur.kind === 'choice' ? `Richtig: ${plus}, falsch oder keine Abgabe: −${pen}`
        : `Komplett richtige Reihenfolge: ${plus}, sonst (auch ohne Abgabe): −${pen}`;
    box.innerHTML = `<div class="special-head">${head}</div>${rows}` +
      (cur.revealed ? '' : `<div class="hint">${rule}. Abgaben lassen sich bis zum Auflösen ändern.</div>`);
  }

  // ---------- Joker ----------
  function handleJoker(conn, msg) {
    const pid = conn.playerId;
    const kind = msg.kind;
    const target = kind === 'pass' ? msg.target : undefined;
    if (kind === 'pass' && typeof target !== 'string') return;
    const cur = state.current;
    if (!cur || !pid || !J.jokerInfo(kind)) return;
    const clueNow = set.rounds[cur.round].categories[cur.cat].clues[cur.row];
    if (J.jokerBlock(kind, { cur: { ...cur, noHint: J.hintType(clueNow) === 'none' }, players: state.players, turn: state.turn, pid, target })) return;
    const p = state.players.find((x) => x.id === pid);
    const info = J.jokerInfo(kind);
    const who = isTeam() && conn.memberName ? `${conn.memberName} (${p.name})` : p.name;
    const label = kind === 'pass' ? `👉 ${who} gibt weiter an ${nameOf(target)}` : `${info.icon} ${who}: ${info.name}`;
    mutate(label, () => {
      p.usedJokers = [...(p.usedJokers || []), kind];
      const jk = cur.jokers || (cur.jokers = {});
      if (kind === 'pass') jk.pass = { from: pid, to: target, by: who };
      else jk[kind] = [...(jk[kind] || []), pid];
    });
    sound('joker');
    if (kind === 'hint') sendHint(pid);
  }

  // Tipp nur an die Geräte dieses Spielers/Teams schicken – nie an alle
  function sendHint(pid) {
    const cur = state.current;
    if (!cur || !((cur.jokers && cur.jokers.hint) || []).includes(pid)) return;
    const clue = set.rounds[cur.round].categories[cur.cat].clues[cur.row];
    const msg = { type: 'hint', key: `${cur.round}:${cur.cat}:${cur.row}`, text: J.hintFor(clue) || '' };
    conns.forEach((c) => { if (c.open && c.playerId === pid) c.send(msg); });
  }

  function decideBuzz() {
    const pb = pendingBuzz;
    pendingBuzz = null;
    const cur = state.current;
    if (!pb || !cur || !cur.buzz || !cur.buzz.open || cur.buzz.id !== pb.id) return; // inzwischen geschlossen
    const best = J.pickBuzzWinner([...pb.entries].map(([id, e]) => [id, e.ms, e.name]));
    if (!best) return;
    const reactions = Object.fromEntries([...pb.entries].map(([id, e]) => [id, e.ms]));
    const buzz = { open: false, winner: best.id, winnerName: best.name, id: pb.id, reactions };
    if (window.JMedia) JMedia.pauseForBuzz(); // Clip hält bei allen an
    // Schneller als ein Mensch am Handy realistisch drückt: dem Host als Hinweis zeigen
    const sus = best.ms < J.SUSPECT_REACTION_MS ? ' ⚠️ verdächtig schnell' : '';
    mutate(`⚡ ${whoBuzzed(buzz)} buzzert (${J.fmtMs(best.ms)})${sus}`, () => {
      cur.buzz = buzz;
      cur.timer = null;
      stat(best.id).buzzWins++;
      if (isTeam() && best.name) {
        const key = best.id + ':' + best.name;
        const ps = state.personStats || (state.personStats = {});
        const entry = ps[key] || (ps[key] = { name: best.name, team: nameOf(best.id), buzzWins: 0 });
        entry.buzzWins++;
      }
    });
    sound('buzz');
  }

  // Nach einer falschen Antwort öffnet der Buzzer erst nach einer zufälligen Pause (1–3 s),
  // damit niemand den Zeitpunkt erraten oder einen Autoklicker darauf einstellen kann.
  // Wer in der Pause drückt, ist für die Runde gesperrt (player.js). Die Pause erzeugt keinen Undo-Eintrag.
  function armBuzz() {
    const cur = state.current;
    const fixed = window.JEOP_BUZZ_DELAY_MS;
    const delay = fixed != null ? fixed : J.BUZZ_PAUSE_MIN_MS + J.cryptoRandom() * (J.BUZZ_PAUSE_MAX_MS - J.BUZZ_PAUSE_MIN_MS);
    setTimeout(() => {
      if (state.current !== cur || !cur.buzz || !cur.buzz.arming) return;
      cur.buzz = openBuzz();
      commit();
      sound('buzzopen');
      if (window.JMedia) JMedia.resumeAfterBuzz(); // nach „falsch“ läuft der Clip weiter
    }, delay);
  }

  // Clip-Frage: Sobald der Host den Clip startet, öffnet der Buzzer (nach der zufälligen Pause) für alle
  function mediaStarted() {
    const cur = state.current;
    if (!cur || !cur.mediaRace || !cur.buzz || cur.buzz.open || cur.buzz.arming || cur.buzz.winner) return;
    const judged = cur.judged || {};
    if (Object.values(judged).includes('right') || !unjudged().length) return;
    cur.buzz = { open: false, winner: null, arming: true };
    commit(); // bewusst ohne Undo-Eintrag
    armBuzz();
  }

  // ---------- Timer ----------
  let lastTickSec = null;
  function startTimer() {
    const total = window.JEOP_TIMER_MS || J.TIMER_MS;
    state.current.timer = { endsAt: Date.now() + total, total };
    lastTickSec = null;
    commit(); // bewusst ohne Undo-Eintrag
  }
  function stopTimer() {
    state.current.timer = null;
    commit();
  }
  let musicFor = null; // Timer, für den gerade der Timer-Sound läuft
  setInterval(() => {
    const t = state.current && state.current.timer;
    if (!t) {
      J.renderTimer($('timerBox'), null);
      if (musicFor) { musicFor = null; J.stopTimerMusic(); }
      return;
    }
    const remaining = t.endsAt - Date.now();
    if (musicFor !== t.endsAt && remaining > 0) {
      musicFor = t.endsAt;
      if (J.soundOn()) J.startTimerMusic(remaining);
    }
    if (remaining <= 0) {
      state.current.timer = null;
      commit();
      sound('timeup');
      return;
    }
    J.renderTimer($('timerBox'), remaining, t.total);
    const sec = Math.ceil(remaining / 1000);
    if (sec <= 5 && sec !== lastTickSec && J.soundOn() && !J.timerMusicOn()) J.sfx('tick');
    lastTickSec = sec;
  }, 100);

  // Sounds lokal abspielen und an alle Spieler schicken
  function sound(name) {
    if (!J.soundOn()) return;
    J.sfx(name);
    const msg = { type: 'sfx', name };
    conns.forEach((c) => { if (c.open) c.send(msg); });
  }

  function renderClue() {
    const cur = state.current;
    $('clue').classList.toggle('show', !!cur);
    if (window.JMedia) JMedia.hostClue(cur ? set.rounds[cur.round].categories[cur.cat].clues[cur.row] : null, cur ? `${cur.round}:${cur.cat}:${cur.row}` : null);
    if (!cur) return;
    const cat = set.rounds[cur.round].categories[cur.cat];
    const clue = cat.clues[cur.row];
    const value = J.pointsFor(cur.round, cur.row);
    const penalty = J.penaltyFor(cur.round, cur.row);
    const judged = cur.judged || (cur.judged = {});
    const solved = Object.values(judged).includes('right');
    // Geklaut: Hat schon jemand falsch geantwortet, gibt es für die richtige Antwort nur die Hälfte
    const stolen = Object.values(judged).includes('wrong');
    const gain = stolen ? J.stealFor(cur.round, cur.row) : value;
    $('clueMeta').textContent = `${cat.name} – ${value}` + (cur.revealed ? ' · Antwort ist für Spieler sichtbar' : '');
    $('clueQ').textContent = clue.q;
    // Verpixelt: Host sieht dasselbe wie die Spieler (die Antwort steht ja darunter)
    const lvl = J.pixelLevel(clue, cur);
    const px = lvl == null ? null : pixelImg(clue, lvl);
    const img = lvl == null ? J.safeImg(clue.img) : px && px.src;
    $('clueImg').hidden = !img;
    $('clueImg').classList.toggle('pixel', lvl != null && J.imgMode(clue) === 'pixel');
    $('clueImg').classList.toggle('zoomed', lvl != null && J.imgMode(clue) === 'zoom');
    if (img && $('clueImg').getAttribute('src') !== img) $('clueImg').src = img;
    $('pixelHint').textContent = px && px.error ? '⚠ ' + px.error : '';
    $('pixelHint').hidden = !(px && px.error);
    $('pixelBtn').hidden = lvl == null;
    if (lvl != null) {
      const n = J.imgSteps(clue).length;
      $('pixelBtn').textContent = lvl + 1 < n
        ? (J.imgMode(clue) === 'zoom' ? `🔍 Rauszoomen (${lvl + 1}/${n})` : `🔍 Schärfer (${lvl + 1}/${n})`)
        : '🖼 Ganzes Bild zeigen';
    }
    $('clueA').textContent = clue.a;
    $('clueNote').textContent = clue.note || '';
    $('clueNote').hidden = !clue.note;
    $('reveal').disabled = cur.revealed;
    renderSpecial(cur, clue);

    // Buzzer- und Timer-Steuerung
    const buzz = cur.buzz || (cur.buzz = { open: false, winner: null });
    const jk = cur.jokers || {};
    const pass = jk.pass && !Object.keys(judged).length ? jk.pass : null;
    const status = $('buzzStatus');
    if (solved) {
      status.textContent = '';
    } else if (buzz.arming) {
      status.textContent = '🔔 Buzzer öffnet gleich …';
    } else if (cur.mediaRace && !buzz.winner && !Object.keys(judged).length) {
      status.textContent = '▶ Starte den Clip – dann öffnet der Buzzer für alle';
    } else if (buzz.open) {
      status.textContent = stolen
        ? `🔔 Buzzer offen – wer zuerst drückt, darf klauen (+${gain} bei richtig)`
        : '🔔 Buzzer offen – wer zuerst drückt, darf antworten';
    } else if (buzz.winner && !judged[buzz.winner]) {
      const rx = buzz.reactions || {};
      const others = Object.keys(rx).filter((id) => id !== buzz.winner)
        .sort((a, b) => rx[a] - rx[b]).map((id) => `${nameOf(id)} ${J.fmtMs(rx[id])}`);
      status.textContent = `⚡ ${whoBuzzed(buzz)} hat gebuzzert und ist dran` +
        (rx[buzz.winner] != null ? ` (${J.fmtMs(rx[buzz.winner])})` : '') +
        (others.length ? ` · danach: ${others.join(', ')}` : '');
    } else {
      status.textContent = '';
    }
    if (pass && !buzz.winner && !solved) status.textContent = `👉 ${pass.by || nameOf(pass.from)} gibt weiter: ${nameOf(pass.to)} muss antworten`;
    status.hidden = !status.textContent;
    const jparts = [];
    (jk.double || []).forEach((id) => jparts.push(`🎲 ${nameOf(id)}: Doppelt oder nichts`));
    (jk.hint || []).forEach((id) => jparts.push(`💡 ${nameOf(id)}: Tipp (${J.hintFor(clue) || '–'})`));
    $('jokerStatus').textContent = jparts.join(' · ');
    $('jokerStatus').hidden = !jparts.length;
    $('buzzBtn').textContent = buzz.open ? 'Buzzer schließen' : 'Buzzer öffnen';
    $('buzzBtn').disabled = solved;
    $('timerBtn').textContent = cur.timer ? '⏱ Neu starten' : '⏱ 15 s Timer';
    $('timerStop').hidden = !cur.timer;
    if (cur.timer) J.renderTimer($('timerBox'), Math.max(0, cur.timer.endsAt - Date.now()), cur.timer.total);
    else J.renderTimer($('timerBox'), null);

    const judge = $('judge');
    judge.innerHTML = '';
    if (!state.players.length) {
      judge.innerHTML = `<span class="hint">Lege rechts ${isTeam() ? 'Teams' : 'Spieler'} an, um Punkte zu vergeben.</span>`;
    }
    state.players.forEach((p) => {
      const verdict = judged[p.id];
      const rowEl = document.createElement('div');
      const isWinner = (buzz.winner === p.id || (pass && pass.to === p.id && !buzz.winner)) && !verdict;
      const double = (jk.double || []).includes(p.id);
      const { gain, penalty } = scoreFor(cur, p.id, { stolen, double });
      rowEl.className = 'jrow' + (verdict ? ' ' + verdict : '') + (isWinner ? ' buzzed' : '');
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = (isWinner ? (buzz.winner === p.id ? '⚡ ' : '👉 ') : '') + p.name + (isWinner && isTeam() && buzz.winnerName ? ` (${buzz.winnerName})` : '')
        + (double ? ' 🎲' : '') + ((jk.hint || []).includes(p.id) ? ' 💡' : '');
      // Pro Frage: nur ein Spieler kann richtig liegen, jeder Spieler wird höchstens einmal gewertet.
      // Korrekturen gehen über „Rückgängig“.
      if (verdict) {
        const tag = document.createElement('span');
        tag.className = 'verdict';
        const got = cur.pts && p.id in cur.pts ? cur.pts[p.id] : gain; // beim Werten festgehalten
        tag.textContent = verdict === 'right' ? `✓ +${got}` + (stolen ? ' (geklaut)' : '') : `✗ −${penalty}`;
        rowEl.append(name, tag);
        judge.appendChild(rowEl);
        return;
      }
      const ok = document.createElement('button');
      ok.className = 'green small';
      ok.textContent = `✓ +${gain}`;
      if (stolen) ok.title = 'Geklaut: halbe Punkte';
      ok.disabled = solved;
      ok.addEventListener('click', () => {
        mutate(`${p.name} richtig (+${gain}${stolen ? ', geklaut' : ''})`, () => {
          p.score += gain;
          (state.current.pts = state.current.pts || {})[p.id] = gain;
          state.current.judged[p.id] = 'right';
          stat(p.id).right++;
          if (stolen) stat(p.id).steals = (stat(p.id).steals || 0) + 1;
          state.current.buzz = closedBuzz();
          state.current.timer = null;
          state.current.revealed = true;
          state.used[cur.round][cur.cat][cur.row] = true;
        });
        sound('right');
      });
      const bad = document.createElement('button');
      bad.className = 'red small';
      bad.textContent = `✗ −${penalty}`;
      bad.disabled = solved;
      bad.addEventListener('click', () => {
        let opened = false;
        mutate(`${p.name} falsch (−${penalty})`, () => {
          p.score -= penalty;
          state.current.judged[p.id] = 'wrong';
          stat(p.id).wrong++;
          state.current.timer = null;
          // Klauen: Buzzer öffnet für alle, die noch nicht gewertet wurden
          opened = unjudged().length > 0;
          state.current.buzz = opened ? { open: false, winner: null, arming: true } : closedBuzz();
        });
        sound('wrong');
        if (opened) armBuzz();
      });
      rowEl.append(name, ok, bad);
      judge.appendChild(rowEl);
    });
  }

  // Offenes Menü merken: Die Liste baut sich öfter neu auf (z. B. wenn sich ein Gerät verbindet) –
  // dabei darf das Menü nicht unter dem Mauszeiger zuklappen.
  let openMenuPid = null;
  function closePlayerMenus() {
    openMenuPid = null;
    document.querySelectorAll('.pmenu').forEach((m) => { m.hidden = true; });
    document.querySelectorAll('.pmore').forEach((b) => b.setAttribute('aria-expanded', 'false'));
  }
  document.addEventListener('click', closePlayerMenus);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePlayerMenus(); });

  function renderPlayers() {
    const box = $('players');
    // Tippt der Host gerade eine Punktzahl, darf ein Neuaufbau (z. B. weil sich ein Spieler
    // verbindet) die Eingabe nicht verwerfen: Wert und Fokus danach wiederherstellen.
    const active = document.activeElement;
    const typing = active && active.classList.contains('pscore') && box.contains(active)
      ? { id: active.dataset.pid, value: active.value } : null;
    box.innerHTML = '';
    state.players.forEach((p) => {
      const row = document.createElement('div');
      row.className = 'prow';

      const name = document.createElement('span');
      name.className = 'pname';
      name.textContent = p.name;
      name.title = p.name; // sehr lange Namen werden gekürzt – per Tooltip ganz lesbar
      if (linkedPlayers().has(p.id)) {
        const dev = document.createElement('span');
        dev.className = 'device';
        dev.title = isTeam() ? 'Geräte verbunden – klicken zum Trennen' : 'Gerät verbunden – klicken zum Trennen';
        dev.addEventListener('click', (e) => {
          e.stopPropagation();
          const q = isTeam()
            ? `Alle Geräte von ${p.name} trennen? Sie müssen ihr Team neu wählen.`
            : `Gerät von ${p.name} trennen? Der Name wird wieder frei.`;
          if (confirm(q)) releasePlayer(p.id);
        });
        name.prepend(dev);
      }
      name.addEventListener('click', () => {
        const n = prompt('Neuer Name', p.name);
        if (n && n.trim() && n.trim() !== p.name) {
          mutate(`${p.name} umbenannt in ${n.trim()}`, () => { p.name = n.trim(); });
        }
      });

      const score = document.createElement('input');
      score.type = 'number';
      score.className = 'pscore';
      score.dataset.pid = p.id;
      score.value = typing && typing.id === p.id ? typing.value : p.score;
      score.addEventListener('change', () => {
        const v = parseInt(score.value, 10);
        if (Number.isNaN(v) || v === p.score) { score.value = p.score; return; }
        mutate(`${p.name}: ${p.score} → ${v} (manuell)`, () => { p.score = v; });
      });

      const btns = document.createElement('span');
      btns.className = 'pbtns';
      const plus = document.createElement('button');
      plus.className = 'small green';
      plus.textContent = '+100';
      plus.addEventListener('click', () => mutate(`${p.name} +100 (manuell)`, () => { p.score += 100; }));
      const minus = document.createElement('button');
      minus.className = 'small red';
      minus.textContent = '−100';
      minus.addEventListener('click', () => mutate(`${p.name} −100 (manuell)`, () => { p.score -= 100; }));
      const del = document.createElement('button');
      del.className = 'pmenu-item danger-item';
      del.textContent = isTeam() ? '✕ Team entfernen' : '✕ Spieler entfernen';
      del.addEventListener('click', () => {
        if (confirm(`${p.name} entfernen?`)) {
          mutate(`${p.name} entfernt`, () => {
            state.turn = J.turnAfterRemoval(ids(), state.turn, p.id);
            state.players = state.players.filter((x) => x.id !== p.id);
          });
        }
      });
      const turnBtn = document.createElement('button');
      const hasTurn = state.turn === p.id;
      turnBtn.className = 'pmenu-item turn-btn' + (hasTurn ? ' on' : '');
      turnBtn.textContent = hasTurn ? '🎯 Nicht mehr am Zug' : '🎯 Am Zug setzen';
      turnBtn.addEventListener('click', () =>
        mutate(hasTurn ? 'Niemand am Zug' : `${p.name} ist am Zug`, () => { state.turn = hasTurn ? null : p.id; })
      );
      // Selten gebraucht (am Zug setzen, entfernen) → kleines Menü; so bleibt die Zeile kurz
      // und „Entfernen“ liegt nicht neben „−100“
      const more = document.createElement('button');
      more.className = 'small ghost pmore';
      more.textContent = '⋯';
      more.title = 'Mehr';
      more.setAttribute('aria-label', `Mehr zu ${p.name}`);
      more.setAttribute('aria-haspopup', 'true');
      more.setAttribute('aria-expanded', 'false');
      const menu = document.createElement('div');
      menu.className = 'pmenu';
      menu.hidden = openMenuPid !== p.id;
      more.setAttribute('aria-expanded', String(!menu.hidden));
      menu.append(turnBtn, del);
      // Klick auf einen Menüpunkt schließt das Menü (vor der Aktion, die neu zeichnet)
      menu.addEventListener('click', () => { openMenuPid = null; }, true);
      more.addEventListener('click', (e) => {
        e.stopPropagation();
        const open = menu.hidden;
        closePlayerMenus();
        menu.hidden = !open;
        openMenuPid = open ? p.id : null;
        more.setAttribute('aria-expanded', String(open));
      });
      btns.append(plus, minus, more, menu);
      if (hasTurn) row.classList.add('has-turn');
      row.append(name, score, btns);
      if (isTeam()) {
        const names = teamMembers().get(p.id) || [];
        const mem = document.createElement('div');
        mem.className = 'pmembers';
        mem.style.setProperty('--team', J.teamColor(state.players.indexOf(p)));
        mem.textContent = (names.length ? '📱 ' + names.join(', ') : 'Noch niemand beigetreten') + ` · ${names.length}/${state.teamSize}`;
        row.appendChild(mem);
      }
      box.appendChild(row);
    });
    if (typing) {
      const again = box.querySelector(`.pscore[data-pid="${CSS.escape(typing.id)}"]`);
      if (again) again.focus();
    }
  }

  function renderLog() {
    const items = state.history.slice(-15).reverse();
    $('log').innerHTML = items.length
      ? items.map((h) => `<div>${J.escapeHtml(h.label)}</div>`).join('')
      : '<div>Noch keine Aktionen</div>';
  }

  // ---------- Buttons ----------
  $('reveal').addEventListener('click', () => {
    mutate('Antwort aufgedeckt', () => { state.current.revealed = true; });
    sound('reveal');
  });
  function renderSoundToggle() {
    $('soundToggle').textContent = J.soundOn() ? '🔊 Sounds an' : '🔇 Sounds aus';
    $('soundToggle').classList.toggle('on', J.soundOn());
    $('soundToggle').setAttribute('aria-pressed', String(J.soundOn()));
  }
  // Einstellung „Punkte für Richtige, die nicht am Zug sind“ – nach Spielbeginn gesperrt
  function renderShare() {
    const sel = $('otherShare');
    if (!sel) return;
    if (!sel.options.length) {
      J.OTHER_SHARES.forEach((v) => sel.add(new Option(v === 100 ? '100 % (volle Punkte)' : `${v} %`, String(v))));
      sel.addEventListener('change', () => {
        const v = J.cleanShare(sel.value);
        if (gameStarted()) { renderShare(); return; }
        state.otherShare = v; // Einstellung, kein Spielzug: ohne Rückgängig-Eintrag
        commit();
      });
    }
    sel.value = String(otherShare());
    sel.disabled = gameStarted();
    $('otherShareNote').textContent = gameStarted() ? 'Gesperrt, solange das Spiel läuft („Spielstand zurücksetzen“ gibt sie frei).' : '';
  }
  function renderReactToggle() {
    if (!$('reactToggle')) return;
    $('reactToggle').textContent = state.reactionsOff ? '🚫 Emojis aus' : '😀 Emojis an';
    $('reactToggle').classList.toggle('on', !state.reactionsOff);
    $('reactToggle').setAttribute('aria-pressed', String(!state.reactionsOff));
  }
  $('reactToggle').addEventListener('click', () => {
    state.reactionsOff = !state.reactionsOff;
    renderReactToggle();
    commit();
  });
  renderReactToggle();
  $('soundToggle').addEventListener('click', () => {
    J.setSoundOn(!J.soundOn());
    renderSoundToggle();
    if (J.soundOn()) J.sfx('right');
  });
  renderSoundToggle();
  $('close').addEventListener('click', () => {
    const cur = state.current;
    mutate('Frage geschlossen', () => {
      state.used[cur.round][cur.cat][cur.row] = true;
      state.current = null;
      state.turn = J.nextTurn(ids(), state.turn);
    });
  });
  $('cancel').addEventListener('click', () =>
    mutate('Frage abgebrochen', () => { state.current = null; })
  );
  $('buzzBtn').addEventListener('click', () => {
    const open = !state.current.buzz.open;
    mutate(open ? 'Buzzer geöffnet' : 'Buzzer geschlossen', () => {
      state.current.buzz = open ? openBuzz() : closedBuzz();
    });
    if (open) sound('buzzopen');
  });
  $('timerBtn').addEventListener('click', startTimer);
  $('pixelBtn').addEventListener('click', () => {
    state.current.pixel = (state.current.pixel || 0) + 1;
    commit(); // wie der Timer ohne Undo-Eintrag
  });

  // ---------- Verpixelte Bilder ----------
  // Mini-Bilder je Stufe einmal berechnen; bis sie fertig sind, bekommen Spieler kein Bild
  const pixelCache = new Map();
  function pixelImg(clue, lvl) {
    const src = J.safeImg(clue.img);
    const mode = J.imgMode(clue);
    const n = J.imgSteps(clue)[lvl];
    const at = clue.zoomAt || null;
    const key = mode + n + (at ? `@${at.x},${at.y}` : '') + '|' + src.length + '|' + src.slice(0, 64) + src.slice(-64);
    if (!pixelCache.has(key)) {
      pixelCache.set(key, { src: null });
      (mode === 'zoom' ? J.zoomCrop(src, n, at) : J.pixelate(src, n))
        .then((u) => pixelCache.set(key, { src: u }))
        .catch((e) => pixelCache.set(key, { src: null, error: e.message }))
        .then(() => { renderClue(); broadcast(); });
    }
    return pixelCache.get(key);
  }

  // ---------- Einzel- / Team-Modus ----------
  function renderModeUI() {
    $('modeSingle').className = isTeam() ? '' : 'primary';
    $('modeTeam').className = isTeam() ? 'primary' : '';
    $('teamSizeRow').hidden = !isTeam();
    if (document.activeElement !== $('teamSize')) $('teamSize').value = state.teamSize;
    $('newName').placeholder = isTeam() ? 'Team hinzufügen' : 'Spieler hinzufügen';
    $('playersHint').textContent = isTeam()
      ? 'Spieler wählen am Handy ihr Team und geben ihren Namen ein. Punkte zählen nur fürs Team.'
      : 'Punkte direkt eintippen oder mit ± anpassen. Namen anklicken zum Umbenennen.';
  }
  function setMode(mode) {
    if (state.mode === mode) return;
    if (state.players.length && !confirm('Moduswechsel entfernt alle Spieler/Teams und setzt die Punkte zurück. (Rückgängig möglich)')) return;
    conns.forEach((c) => {
      if (c.playerId) { c.playerId = null; c.memberName = null; if (c.open) c.send({ type: 'released' }); }
    });
    mutate(mode === 'team' ? 'Team-Modus' : 'Einzelspieler-Modus', () => {
      state.mode = mode;
      state.players = [];
      state.turn = null;
      state.current = null;
      state.stats = {};
      state.personStats = {};
    });
  }
  $('modeSingle').addEventListener('click', () => setMode('single'));
  $('modeTeam').addEventListener('click', () => setMode('team'));
  $('teamSize').addEventListener('change', () => {
    state.teamSize = J.clampTeamSize($('teamSize').value);
    $('teamSize').value = state.teamSize;
    commit(); // betrifft nur neue Beitritte, niemand fliegt raus
  });

  // ---------- Siegerehrung ----------
  let shownFinished = false;
  function renderFinish() {
    const el = $('finish');
    el.classList.toggle('show', !!state.finished);
    if (state.finished) {
      J.renderPodium($('podium'), state.players, set.title, state.stats, isTeam() ? state.personStats : null);
      if (!shownFinished) J.confetti(el);
    }
    shownFinished = !!state.finished;
  }
  $('finishBtn').addEventListener('click', () => {
    if (!state.players.length) { alert(isTeam() ? 'Es gibt noch keine Teams.' : 'Es gibt noch keine Spieler.'); return; }
    mutate('🏆 Siegerehrung', () => { state.finished = true; state.current = null; });
    sound('fanfare');
  });
  $('finishBack').addEventListener('click', () =>
    mutate('Zurück zum Spiel', () => { state.finished = false; })
  );
  $('timerStop').addEventListener('click', stopTimer);
  function switchRound(r) {
    if (state.round === r) return;
    stopIntro(false);
    mutate('Runde ' + (r + 1), () => { state.round = r; state.current = null; });
    startIntro();
  }
  $('r0').addEventListener('click', () => switchRound(0));
  $('r1').addEventListener('click', () => switchRound(1));

  // ---------- Runden-Intro ----------
  // Läuft ohne Undo-Eintrag; der Host taktet die Schritte, die Spieler zeigen nur an.
  const INTRO_TITLE_MS = window.JEOP_INTRO_MS || 2600;
  const INTRO_CAT_MS = window.JEOP_INTRO_MS || 1900;
  let introTimer = null;
  let dealTimer = null;
  function startIntro() {
    if (state.current) return;
    clearTimeout(introTimer);
    state.intro = { round: state.round, step: 0 };
    commit();
    sound('intro');
    introTimer = setTimeout(nextIntroStep, INTRO_TITLE_MS);
  }
  function nextIntroStep() {
    if (!state.intro) return;
    const step = state.intro.step + 1;
    if (step > J.CATS) { stopIntro(true); return; }
    state.intro.step = step;
    commit();
    sound('catreveal');
    introTimer = setTimeout(nextIntroStep, INTRO_CAT_MS);
  }
  function stopIntro(deal) {
    clearTimeout(introTimer);
    if (!state.intro) return;
    state.intro = null;
    // Punktefelder „austeilen“
    $('board').classList.toggle('deal', !!deal);
    clearTimeout(dealTimer);
    dealTimer = setTimeout(() => $('board').classList.remove('deal'), 2000);
    commit();
  }
  $('introBtn').addEventListener('click', startIntro);
  $('introSkip').addEventListener('click', () => stopIntro(true));
  $('undo').addEventListener('click', undo);
  $('addForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('newName').value.trim();
    if (!name) return;
    mutate(`${name} hinzugefügt`, () => {
      state.players.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name, score: 0 });
      if (!state.turn) state.turn = state.players[0].id; // Der Erste in der Liste beginnt
    });
    $('newName').value = '';
  });
  $('resetGame').addEventListener('click', () => {
    if (!confirm('Alle Felder freigeben und Punkte auf 0 setzen? (Rückgängig möglich)')) return;
    mutate('Spielstand zurückgesetzt', () => {
      state.used = J.defaultState().used;
      state.players.forEach((p) => { p.score = 0; p.usedJokers = []; });
      state.current = null;
      state.round = 0;
      state.turn = state.players.length ? state.players[0].id : null;
      state.finished = false;
      state.stats = {};
      state.personStats = {};
      state.bindings = {};
    });
  });
  $('newCode').addEventListener('click', () => {
    if (!confirm('Neuen Raumcode erzeugen? Spieler müssen den neuen Link öffnen.')) return;
    J.newRoomCode();
    location.reload();
  });
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'z' && document.activeElement.tagName !== 'INPUT') {
      e.preventDefault();
      undo();
    }
  });

  // Editor in anderem Tab → Fragen live übernehmen
  window.addEventListener('storage', (e) => {
    if (e.key === J.SET_KEY) {
      set = J.loadSet();
      render();
      broadcast();
    }
  });

  // ---------- Farbschema ----------
  function renderThemes() {
    const box = $('themes');
    const current = J.getTheme();
    box.innerHTML = '';
    J.THEMES.forEach((t) => {
      const b = document.createElement('button');
      b.className = 'theme-btn' + (t.id === current ? ' on' : '');
      b.dataset.id = t.id;
      b.innerHTML = `<span class="sw" style="background:linear-gradient(135deg, ${J.safeColor(t.sw[0])} 55%, ${J.safeColor(t.sw[1])} 55%)"></span>${J.escapeHtml(t.name)}`;
      b.addEventListener('click', () => {
        J.setTheme(t.id);
        renderThemes();
        broadcast();
      });
      box.appendChild(b);
    });
  }
  renderThemes();

  // ---------- Netzwerk (PeerJS oder Relay, siehe net.js) ----------
  const code = J.roomCode();
  // Verbindungshilfe: TURN-Zugang wandert im #-Teil des Links mit (wird nicht an Server übertragen)
  const turn = J.loadTurn();
  const joinUrl = J.joinUrl(location.href, code, turn);
  const peerOptions = () => ({ config: J.iceConfig(turn, window.JEOP_FORCE_RELAY) });
  $('code').textContent = code;
  $('link').textContent = joinUrl;
  // QR-Code zum Beitrittslink (offline erzeugt); Klick vergrößert ihn für Handy-Kameras
  if (window.JQR) {
    try { $('qr').innerHTML = JQR.svg(joinUrl); } catch (e) { $('qr').hidden = true; }
    $('qr').addEventListener('click', () => $('qr').classList.toggle('big'));
  }
  $('copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(joinUrl);
      $('copy').textContent = 'Kopiert ✓';
    } catch (e) {
      prompt('Link kopieren:', joinUrl);
    }
    setTimeout(() => ($('copy').textContent = 'Link kopieren'), 1500);
  });

  const conns = new Set();
  if (window.JMedia) JMedia.host({ $, conns: () => conns, onPlay: () => mediaStarted() });
  let peer;

  function setStatus(text, ok) {
    const el = $('peerStatus');
    el.textContent = text;
    el.className = 'status-inline ' + (ok ? 'ok' : 'bad');
  }

  function updateViewers() {
    $('viewers').textContent = `${conns.size} verbunden`;
    renderPlayers();
  }

  // Team-Modus: Namen der verbundenen Mitglieder je Team
  function teamMembers() {
    const m = new Map();
    conns.forEach((c) => {
      if (c.open && c.playerId) {
        if (!m.has(c.playerId)) m.set(c.playerId, []);
        m.get(c.playerId).push(c.memberName || 'Spieler');
      }
    });
    return m;
  }

  // Welche Spieler haben ein Gerät verbunden?
  function linkedPlayers() {
    const ids = new Set();
    conns.forEach((c) => { if (c.open && c.playerId) ids.add(c.playerId); });
    return ids;
  }

  // Jede Spieler-Nachricht ist unvertrauenswürdig: Form prüfen und Flut drosseln
  // (höchstens MSG_BURST Nachrichten pro Sekunde und Gerät; der Rest wird verworfen).
  const MSG_BURST = 40;
  const MAX_CONNS = 60;
  function onData(conn, msg) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.type !== 'string') return;
    const now = Date.now();
    if (!conn.rate || now - conn.rate.t > 1000) conn.rate = { t: now, n: 0 };
    if (++conn.rate.n > MSG_BURST) return;
    if (msg.type === 'hello') {
      const pid = typeof msg.playerId === 'string' && msg.playerId.length <= 64 ? msg.playerId : null;
      conn.deviceId = typeof msg.deviceId === 'string' && msg.deviceId.length <= 64 ? msg.deviceId : null;
      let ok = state.players.some((p) => p.id === pid) ? pid : null;
      conn.memberName = null;
      // Läuft das Spiel, bleibt jedes Gerät bei seinem Team/Spieler – sonst könnte man kurz
      // wechseln und die Joker des anderen Teams nutzen oder verbrennen. Lösen kann nur der Host.
      const bindings = state.bindings || (state.bindings = {});
      if (ok && gameStarted()) {
        const bound = conn.deviceId && bindings[conn.deviceId];
        if (!conn.deviceId || (bound && bound !== ok && state.players.some((p) => p.id === bound))) {
          conn.send({ type: 'taken', playerId: pid, reason: 'locked', bound: bound || null, boundName: bound ? nameOf(bound) : null });
          ok = bound || null; // abgelehnter Wechsel: Gerät bleibt bei seinem bisherigen Team/Spieler
        }
      }
      if (ok && isTeam()) {
        // Team-Modus: mehrere Geräte pro Team bis zur Teamgröße
        for (const c of conns) {
          if (c !== conn && c.open && conn.deviceId && c.deviceId === conn.deviceId && c.playerId) {
            c.playerId = null; // dasselbe Gerät hat sich neu verbunden
            c.close();
          }
        }
        const members = [...conns].filter((c) => c !== conn && c.open && c.playerId === ok).length;
        if (J.teamIsFull(members, state.teamSize)) {
          ok = null;
          conn.send({ type: 'taken', playerId: pid, reason: 'full' });
        } else {
          conn.memberName = J.cleanName(msg.name) || 'Spieler';
        }
      } else if (ok) {
        // Jeder Name darf nur von einem Gerät belegt sein. Dasselbe Gerät (z. B. nach
        // Verbindungsabbruch) darf übernehmen, ein fremdes nicht.
        for (const c of conns) {
          if (c === conn || !c.open || c.playerId !== ok) continue;
          if (conn.deviceId && c.deviceId === conn.deviceId) {
            c.playerId = null;
            c.close();
          } else {
            ok = null;
            conn.send({ type: 'taken', playerId: pid });
          }
        }
      }
      conn.playerId = ok;
      if (ok && conn.deviceId && bindings[conn.deviceId] !== ok) {
        bindings[conn.deviceId] = ok;
        J.saveState(state);
      }
      renderPlayers();
      broadcast(); // Belegung an alle schicken
      if (ok) { sendHint(ok); resendTeamState(conn); } // nach Verbindungsabbruch Tipp und Team-Stand erneut schicken
      if (window.JMedia) JMedia.hostJoined(conn); // Clip der offenen Frage nachreichen (auch an TV/Zuschauer)
      setTimeout(pingAll, 200);
    } else if (msg.type === 'buzz') {
      handleBuzz(conn, msg);
    } else if (msg.type === 'joker') {
      handleJoker(conn, msg);
    } else if (msg.type === 'estimate' || msg.type === 'order' || msg.type === 'choice') {
      handleSubmission(conn, msg);
    } else if (msg.type === 'react') {
      handleReaction(conn, msg);
    } else if (msg.type === 'draft') {
      handleDraft(conn, msg);
    } else if (msg.type === 'pong') {
      // Netzwerk-Rundreise messen (nur eigene, frische Pings zählen)
      const t = Number(msg.t);
      const rtt = performance.now() - t;
      if (conn.pingSent && conn.pingSent.has(t) && rtt >= 0 && rtt < 10000) {
        conn.pingSent.delete(t);
        conn.rtts = [...(conn.rtts || []), Math.round(rtt)].slice(-6);
      }
    }
  }

  // Team-Modus: Zwischenstand (Reihenfolge verschoben, Zahl getippt) live an die anderen Geräte
  // im Team, damit alle denselben Bildschirm haben – wie ein gemeinsames Gerät.
  const teamDrafts = new Map(); // `${pid}|${frage}` → letzte Nachricht
  const clueKeyOf = (cur) => `${cur.round}:${cur.cat}:${cur.row}`;
  function handleDraft(conn, msg) {
    const cur = state.current;
    const pid = conn.playerId;
    if (!isTeam() || !cur || cur.revealed || !pid || msg.kind !== cur.kind) return;
    const clue = set.rounds[cur.round].categories[cur.cat].clues[cur.row];
    let value;
    if (cur.kind === 'order' && J.isPerm(msg.value, J.orderItems(clue.a).length)) value = [...msg.value];
    else if (cur.kind === 'estimate' && typeof msg.value === 'string' && msg.value.length <= 30) value = msg.value;
    else return;
    const out = { type: 'teamDraft', key: clueKeyOf(cur), kind: cur.kind, value, by: conn.memberName || null };
    teamDrafts.set(pid + '|' + out.key, out);
    conns.forEach((c) => { if (c !== conn && c.open && c.playerId === pid) c.send(out); });
  }

  // Nach (Wieder-)Verbinden: aktuellen Team-Stand dieser Frage nachliefern
  function resendTeamState(conn) {
    const cur = state.current;
    const pid = conn.playerId;
    if (!isTeam() || !cur || cur.revealed || !pid || !J.isSpecialKind(cur.kind)) return;
    const key = clueKeyOf(cur);
    const draft = teamDrafts.get(pid + '|' + key);
    let value = null;
    if (cur.kind === 'estimate' && cur.est.guesses[pid] != null) value = cur.est.guesses[pid];
    else if (cur.kind === 'choice' && cur.mc.answers[pid] != null) value = cur.mc.perm.indexOf(cur.mc.answers[pid]);
    else if (cur.kind === 'order' && cur.ord.answers[pid]) value = cur.ord.answers[pid].map((orig) => cur.ord.perm.indexOf(orig));
    if (value != null) conn.send({ type: 'teamAnswer', key, kind: cur.kind, value, by: null });
    if (draft) conn.send(draft);
  }

  // Live-Reaktionen: prüfen, Spam sperren und an alle verteilen.
  // Die Sperre hängt am Spieler (bzw. Teammitglied), nicht an der Verbindung: neu verbinden hebt sie nicht auf.
  const reactGates = new Map();
  function handleReaction(conn, msg) {
    if (!J.REACTIONS.includes(msg.emoji) || state.reactionsOff) return;
    const key = conn.playerId ? conn.playerId + '|' + (conn.memberName || '') : conn;
    const res = J.reactGate(reactGates.get(key), Date.now());
    reactGates.set(key, res.gate);
    if (!res.ok) {
      if (conn.open) conn.send({ type: 'reactLock', ms: res.wait });
      return;
    }
    const name = conn.playerId
      ? (isTeam() && conn.memberName ? `${conn.memberName} (${nameOf(conn.playerId)})` : nameOf(conn.playerId))
      : '👀';
    const out = { type: 'react', emoji: msg.emoji, name };
    // Der Absender hat sein Emoji schon selbst angezeigt (ohne Umweg über den Host)
    conns.forEach((c) => { if (c.open && c !== conn) c.send(out); });
    J.showReaction(msg.emoji, name);
  }

  function message() {
    const data = J.publicState(set, state);
    if (data.current && data.current.pixel) {
      const cur = state.current;
      const px = pixelImg(set.rounds[cur.round].categories[cur.cat].clues[cur.row], data.current.pixel.step);
      data.current.img = px.src;
    }
    if (isTeam()) {
      const m = teamMembers();
      data.members = Object.fromEntries([...m]);
      data.full = state.players.filter((p) => J.teamIsFull((m.get(p.id) || []).length, state.teamSize)).map((p) => p.id);
      data.taken = [];
    } else {
      data.taken = [...linkedPlayers()];
    }
    data.v = J.APP_VERSION;
    return { type: 'state', data };
  }

  // Punkteverteilung: am Zug (oder niemand am Zug) → voller Wert, alle anderen → Anteil
  function isActive(id) { return !state.turn || id === state.turn; }
  function otherShare() { return J.cleanShare(state.otherShare); }
  function scoreFor(cur, id, extra = {}) {
    return J.judgePoints(cur.round, cur.row, { active: isActive(id), otherShare: otherShare(), ...extra });
  }

  // Hat das Spiel schon begonnen? (Feld offen/gespielt, Punkte vergeben, Runde 2 oder Ende)
  function gameStarted() {
    return !!state.current || state.round > 0 || !!state.finished
      || state.used.some((round) => round.some((col) => col.some(Boolean))) // used[Runde][Kategorie][Zeile]
      || state.players.some((p) => p.score !== 0 || (p.usedJokers || []).length);
  }

  // Host gibt einen Namen frei (z. B. wenn sich jemand verwählt hat)
  function releasePlayer(pid) {
    // Bindung lösen: das Gerät darf danach ein anderes Team/einen anderen Namen wählen
    const bindings = state.bindings || {};
    Object.keys(bindings).forEach((d) => { if (bindings[d] === pid) delete bindings[d]; });
    J.saveState(state);
    conns.forEach((c) => {
      if (c.playerId === pid) {
        c.playerId = null;
        c.memberName = null;
        if (c.open) c.send({ type: 'released' });
      }
    });
    renderPlayers();
    broadcast();
  }

  function broadcast() {
    const msg = message();
    conns.forEach((c) => { if (c.open) c.send(msg); });
  }

  // Spielleiter-Passwort: Formular zeigen, bis der Server den Raum vergibt
  let gateTries = 0;
  function showGameGate(peer, lockedFor) {
    const form = $('gameGate');
    form.hidden = false;
    $('gameGateError').textContent = lockedFor
      ? `Zu viele Versuche – bitte in ${lockedFor >= 120 ? Math.ceil(lockedFor / 60) + ' Minuten' : lockedFor + ' Sekunden'} erneut probieren.`
      : gateTries ? 'Falsches Passwort.' : '';
    $('gamePw').focus();
    form.onsubmit = (e) => {
      e.preventDefault();
      const pw = $('gamePw').value;
      if (!pw) return;
      gateTries++;
      J.net.setGamePassword(pw);
      $('gamePw').value = '';
      form.hidden = true;
      setStatus('prüfe…', false);
      peer.retry();
    };
  }

  // Pings an alle Geräte: Grundlage für die Prüfung der Buzzer-Zeiten
  function pingAll() {
    conns.forEach((c) => {
      if (!c.open) return;
      const t = performance.now();
      c.pingSent = c.pingSent || new Set();
      if (c.pingSent.size > 10) c.pingSent.clear();
      c.pingSent.add(t);
      c.send({ type: 'ping', t });
    });
  }
  setInterval(pingAll, window.JEOP_PING_MS || 4000);

  function startPeer() {
    if (!J.net.available()) {
      setStatus('PeerJS nicht geladen (offline?)', false);
      return;
    }
    peer = J.net.createPeer(J.peerId(code), peerOptions());
    peer.on('open', () => setStatus('online', true));
    peer.on('connection', (conn) => {
      // Selbsttest-Verbindung: nur bestätigen, nicht als Spieler zählen
      if (conn.metadata && conn.metadata.probe) {
        conn.on('open', () => setTimeout(() => conn.close(), 500));
        return;
      }
      // Schutz gegen Verbindungsfluten: mehr als MAX_CONNS gleichzeitige Geräte braucht kein Spiel
      if ([...conns].filter((c) => c.open).length >= MAX_CONNS) { try { conn.close(); } catch (e) {} return; }
      conn.on('open', () => {
        conns.add(conn);
        updateViewers();
        conn.send(message());
      });
      conn.on('data', (msg) => onData(conn, msg));
      const gone = () => {
        if (!conns.delete(conn)) return;
        updateViewers();
        if (conn.playerId) broadcast(); // Name wird wieder frei
      };
      conn.on('close', gone);
      conn.on('error', gone);
    });
    peer.on('disconnected', () => {
      setStatus('Verbindung zum Server verloren – neuer Versuch…', false);
      setTimeout(() => { if (!peer.destroyed && peer.disconnected) { try { peer.reconnect(); } catch (e) {} } }, 2000);
    });
    peer.on('error', (err) => {
      if (err.type === 'game-password') {
        // Raum eröffnen braucht das Spielleiter-Passwort (falsch oder noch nicht eingegeben)
        setStatus('Spielleiter-Passwort nötig', false);
        showGameGate(peer, err.lockedFor);
      } else if (err.type === 'unavailable-id') {
        // Alte Sitzung (z. B. nach Reload) hält die ID noch kurz fest.
        setStatus('Raumcode noch belegt – neuer Versuch…', false);
        peer.destroy();
        setTimeout(startPeer, 4000);
      } else if (err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error' || err.type === 'socket-closed') {
        setStatus('Netzwerkfehler – neuer Versuch…', false);
        setTimeout(selfCheck, 3000);
      } else {
        console.warn('Peer-Fehler', err);
      }
    });
  }

  // ---------- Selbsttest ----------
  // Handy-Browser frieren Hintergrund-Tabs ein. Dabei kann die Verbindung zum Vermittlungsserver
  // still abreißen, während die Seite weiter „online“ zeigt – neue Spieler finden den Raum dann
  // nicht mehr. Deshalb prüft der Host regelmäßig, ob er unter seinem Raumcode erreichbar ist,
  // und meldet sich sonst neu an (bestehende Spielerverbindungen bleiben dabei bestehen).
  let probeBusy = false;
  function reRegister() {
    if (!peer || peer.destroyed) return startPeer();
    setStatus('Verbindung wird erneuert…', false);
    try { if (!peer.disconnected) peer.disconnect(); } catch (e) {}
    setTimeout(() => { try { if (!peer.destroyed) peer.reconnect(); } catch (e) {} }, 500);
  }
  function selfCheck() {
    // Das Relay erkennt Abbrüche selbst (jede Abfrage geht zum Server), der Selbsttest gilt nur für WebRTC.
    if (J.net.mode !== 'peer' || !peer || peer.destroyed || probeBusy || typeof Peer === 'undefined') return;
    if (peer.disconnected) { reRegister(); return; }
    probeBusy = true;
    let done = false;
    const probe = new Peer(peerOptions());
    const finish = (reachable) => {
      if (done) return;
      done = true;
      probeBusy = false;
      try { probe.destroy(); } catch (e) {}
      if (!reachable) reRegister();
    };
    probe.on('open', () => {
      const c = probe.connect(J.peerId(code), { metadata: { probe: true } });
      c.on('open', () => finish(true));
    });
    probe.on('error', (err) => finish(err.type !== 'peer-unavailable'));
    setTimeout(() => finish(true), 15000); // keine Antwort: lieber nichts tun
  }
  setInterval(selfCheck, window.JEOP_SELFCHECK_MS || 20000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { setTimeout(selfCheck, 500); keepAwake(); }
  });
  window.addEventListener('online', () => setTimeout(selfCheck, 1000));

  // Bildschirm am Handy wach halten, solange das Host-Pult offen ist
  let wakeLock = null;
  async function keepAwake() {
    try {
      if ('wakeLock' in navigator && document.visibilityState === 'visible' && !wakeLock) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      }
    } catch (e) {}
  }
  keepAwake();
  document.addEventListener('click', keepAwake, { once: true });

  // ---------- Verbindungshilfe (TURN) ----------
  function renderTurnBox() {
    $('turnState').textContent = turn
      ? `✓ aktiv (${turn.urls.length} Adresse${turn.urls.length > 1 ? 'n' : ''}) – im Beitrittslink enthalten`
      : 'nicht eingerichtet';
    $('turnState').className = 'turn-state ' + (turn ? 'on' : '');
    if (turn) {
      $('turnUrls').value = turn.urls.join('\n');
      $('turnUser').value = turn.username;
      $('turnPass').value = turn.credential;
    }
  }
  $('turnSave').addEventListener('click', () => {
    const t = J.parseTurn({ urls: $('turnUrls').value, username: $('turnUser').value, credential: $('turnPass').value });
    if (!t) { alert('Bitte mindestens eine Adresse eintragen, die mit turn: oder turns: beginnt.'); return; }
    J.saveTurn(t);
    location.reload(); // Verbindung mit neuem Zugang neu aufbauen
  });
  $('turnClear').addEventListener('click', () => {
    if (!confirm('Verbindungshilfe entfernen?')) return;
    J.saveTurn(null);
    location.reload();
  });
  renderTurnBox();
  // Übers Relay (Vercel) wird keine Verbindungshilfe gebraucht
  J.net.ready.then((m) => { $('turnBox').hidden = m !== 'peer'; });

  window.addEventListener('beforeunload', () => { if (peer) peer.destroy(); });

  render();
  J.net.ready.then(startPeer);
})();
