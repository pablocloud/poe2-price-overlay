'use strict';
/* global UI */
// Campo de texto con lista de sugerencias, manejable con el teclado.
//   find(texto) -> [{value, nodes, group?}]   sugerencias (group: título de sección)
//   onPick(value)                             al elegir una
//   keep: deja el texto elegido en el campo (si no, se vacía para añadir otro)
//   strict: si se escribe algo y no se elige nada, vuelve el texto anterior
//   openEmpty: al entrar en el campo se ve la lista completa
(function () {
  const { el } = UI;
  let count = 0;

  window.combo = function combo({ placeholder, find, onPick, onClear, text = '', keep = false, strict = false, openEmpty = false, empty, label }) {
    const id = `combo${++count}`;
    let options = [];
    let at = -1;
    let shown = text;
    const input = el('input', {
      type: 'text', class: 'combo-input', placeholder, value: text, role: 'combobox', autocomplete: 'off', spellcheck: 'false',
      'aria-expanded': 'false', 'aria-controls': id, 'aria-autocomplete': 'list', 'aria-label': label || placeholder,
    });
    const list = el('div', { class: 'combo-list hidden', id, role: 'listbox' });
    const clear = onClear ? el('button', {
      type: 'button', class: `icon combo-clear ${text ? '' : 'hidden'}`, title: label || '', tabindex: '-1',
      onclick: () => { setText(''); onClear(); input.focus(); },
    }, window.ICONS.icon('close', 14)) : null;
    const node = el('div', { class: 'combo' }, input, clear, list);

    function setText(value) {
      shown = value;
      input.value = value;
      if (clear) clear.classList.toggle('hidden', !value);
    }
    const isOpen = () => !list.classList.contains('hidden');
    function close() {
      list.classList.add('hidden');
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
    }
    function mark(next) {
      const rows = list.querySelectorAll('.combo-option');
      if (rows[at]) { rows[at].classList.remove('active'); rows[at].setAttribute('aria-selected', 'false'); }
      at = next;
      if (!rows[at]) { input.removeAttribute('aria-activedescendant'); return; }
      rows[at].classList.add('active');
      rows[at].setAttribute('aria-selected', 'true');
      rows[at].scrollIntoView({ block: 'nearest' });
      input.setAttribute('aria-activedescendant', rows[at].id);
    }
    function pick(i) {
      const option = options[i];
      if (!option) return;
      close();
      setText(keep ? option.text ?? '' : '');
      onPick(option.value);
    }
    function open() {
      const query = input.value === shown && openEmpty ? '' : input.value;
      if (!query.trim() && !openEmpty) { close(); return; }
      options = find(query);
      const nodes = [];
      let group = null;
      options.forEach((o, i) => {
        if (o.group && o.group !== group) { group = o.group; nodes.push(el('div', { class: 'combo-group' }, group)); }
        nodes.push(el('div', {
          class: 'combo-option', role: 'option', id: `${id}-${i}`, 'aria-selected': 'false',
          // Con mousedown el campo no pierde el foco antes de elegir.
          onmousedown: (e) => { e.preventDefault(); if (e.button === 0) pick(i); },
          onmousemove: () => { if (at !== i) mark(i); },
        }, o.nodes));
      });
      list.replaceChildren(...(nodes.length ? nodes : [el('div', { class: 'combo-empty' }, empty)]));
      list.classList.remove('hidden');
      list.scrollTop = 0;
      input.setAttribute('aria-expanded', 'true');
      at = -1;
      mark(options.length ? 0 : -1);
    }

    input.addEventListener('input', open);
    input.addEventListener('focus', () => { if (keep) input.select(); if (openEmpty) open(); });
    input.addEventListener('click', () => { if (!isOpen()) open(); });
    input.addEventListener('blur', () => { close(); if (strict || !keep) input.value = strict ? shown : ''; });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!isOpen()) { open(); return; }
        if (options.length) mark((at + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length);
      } else if (e.key === 'Enter' && isOpen() && options[at]) {
        e.preventDefault(); // elegir, no buscar
        pick(at);
      } else if (e.key === 'Escape' && isOpen()) {
        e.stopPropagation();
        close();
      }
    });
    return { node, input, setText };
  };
}());
