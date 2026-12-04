// Startseite: Raumcode eingeben und zur Spielerseite wechseln
(function () {
  const form = document.getElementById('joinForm');
  const input = document.getElementById('code');
  const hint = document.getElementById('joinHint');
  // Nur Zeichen, die in Raumcodes vorkommen; immer groß (auch beim Einfügen aus dem Chat)
  const clean = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  input.addEventListener('input', () => {
    const v = clean(input.value);
    if (v !== input.value) input.value = v;
    hint.textContent = '';
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const code = clean(input.value);
    if (code.length < 4) {
      hint.textContent = 'Der Raumcode hat sechs Zeichen – er steht im Host-Pult und auf dem TV.';
      input.focus();
      return;
    }
    location.href = 'player.html?room=' + encodeURIComponent(code);
  });
})();
