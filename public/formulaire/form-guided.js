/* Mode « Saisie guidée » synchronisé en direct avec la feuille officielle A4.
   Chaque contrôle lit et écrit directement dans les champs, modales et états de app.js. */

const CATS = {
  conges: [
    ['ca', 'Congés annuels', 'range'],
    ['half', 'Demi-journées', 'half'],
    ['artt', 'ARTT', 'range'],
    ['cet', 'Compte épargne temps', 'range'],
    ['frac', 'Fractionnement', 'range'],
    ['gard', 'Garde d’enfant', 'range', 'gard'],
    ['exc', 'Jours exceptionnels', 'range', 'exc', 'motif'],
  ],
  recup: [
    ['rjour', 'Journées complètes', 'range'],
    ['rdemi', 'Demi-journées', 'half'],
    ['rheur', 'Récupérations en heures', 'dur'],
    ['rferi', 'Jours fériés', 'dur'],
  ],
  annul: [
    ['ca', 'Congés annuels', 'range'],
    ['half', 'Demi-journées', 'half'],
    ['artt', 'ARTT', 'range'],
    ['frac', 'Fractionnement', 'range'],
    ['gard', 'Garde d’enfant', 'range'],
    ['recu', 'Récupérations', 'dur'],
  ],
};

const SHEET_META = {
  conges:  { sub: 'CA, demi-journées, ARTT, CET, fractionnement…', ico: '<rect x="3" y="4" width="18" height="18" rx="3"/><path d="M16 2v4M8 2v4M3 10h18"/>' },
  recup:   { sub: 'Journées, demi-journées, heures, jours fériés', ico: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>' },
  echange: { sub: 'Échanger une journée avec un collègue',         ico: '<path d="M7 16 3 12l4-4M3 12h18M17 8l4 4-4 4"/>' },
  ferie:   { sub: 'Remplacement sur un jour férié travaillé',      ico: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9Z"/>' },
  annul:   { sub: 'Annuler des congés ou récupérations posés',     ico: '<circle cx="12" cy="12" r="9"/><path d="m15 9-6 6M9 9l6 6"/>' },
};
const ZOOMS = ['fit', '0.75', '0.9', '1', '1.15', '1.3'];

const ico = (body, sw = '1.8') =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const I_CAL = ico('<rect x="3" y="4" width="18" height="18" rx="3"/><path d="M16 2v4M8 2v4M3 10h18"/>');
const I_CLK = ico('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>');
const I_PEN = ico('<path d="M17 3a2.8 2.8 0 0 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>');
const I_CLIP = ico('<path d="m21.4 11.1-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.6 5.6l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5"/>');
const I_OK = ico('<path d="M20 6 9 17l-5-5"/>', '2.2');
const I_WARN = ico('<circle cx="12" cy="12" r="9"/><path d="M12 8v4M12 16h.01"/>', '2');

const h = (tag, cls, txt) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (txt !== undefined) el.textContent = txt;
  return el;
};

const mkBtn = (cls, txt, fn, attrs) => {
  const b = h('button', cls, txt);
  b.type = 'button';
  if (attrs) for (const k in attrs) b.setAttribute(k, attrs[k]);
  if (fn) b.addEventListener('click', fn);
  return b;
};

const mkField = (label, ctrl, id) => {
  const w = h('div', 'g-field');
  const l = h(id ? 'label' : 'span', 'g-label', label);
  if (id) l.setAttribute('for', id);
  w.append(l, ctrl);
  return w;
};

const mkInput = (id, name, val, ph, onInput, ac) => {
  const i = h('input', 'g-input');
  i.id = id;
  i.type = 'text';
  i.placeholder = ph;
  i.value = val;
  if (ac) i.autocomplete = ac;
  i.setAttribute('data-gfield', name);
  i.addEventListener('input', () => onInput(i.value));
  return i;
};

export function createGuidedController(api) {
  const $ = (id) => document.getElementById(id);
  const ws = $('workspace'), panel = $('guidedPanel'), statusBtn = $('guidedStatus');
  const sw = $('viewSwitch'), zWrap = $('paperZoomBar'), zLab = $('paperZoomLabel');
  const sheetBtn = $('sheetBtn'), sheetBtnIco = $('sheetBtnIco'), sheetBtnLabel = $('sheetBtnLabel'), sheetMenu = $('sheetMenu');
  if (!ws || !panel) return { refresh() {}, setMode() {}, syncTabs() {}, buildSheetTabs() {}, getMode: () => 'paper' };

  const openCats = {}, extraRows = {};
  let sheetList = [], lastSheet = '', lastStruct = '', lastSig = '', raf = 0, mMode = 'paper', dMode = 'split', zIdx = 0;
  const isDesk = () => window.innerWidth >= 1080;

  function applyMode(notify) {
    const desk = isDesk(), mode = desk ? dMode : mMode;
    ws.classList.toggle('mode-split', desk && mode === 'split');
    ws.classList.toggle('mode-guided', !desk && mode === 'guided');
    ws.classList.toggle('mode-paper', mode === 'paper');
    if (sw) {
      sw.querySelectorAll('button[data-view]').forEach((b) => {
        const v = b.dataset.view;
        const on = desk ? (v === 'guided' ? mode === 'split' : mode === 'paper') : v === mode;
        b.setAttribute('aria-pressed', String(on));
        b.classList.toggle('on', on);
        b.textContent = v === 'guided' ? (desk ? 'Côte à côte' : 'Saisie guidée') : (desk ? 'Feuille seule' : 'Feuille A4');
      });
    }
    if (zWrap) zWrap.hidden = !desk && mode === 'guided';
    if (notify) api.onViewChange(mode);
  }

  function setMode(mode, silent) {
    if (mode === 'paper') { mMode = 'paper'; dMode = 'paper'; }
    else { mMode = 'guided'; dMode = 'split'; }
    applyMode(!silent);
  }

  sw?.addEventListener('click', (e) => {
    const b = e.target?.closest('button[data-view]');
    if (!b) return;
    if (isDesk()) dMode = b.dataset.view === 'paper' ? 'paper' : 'split';
    else mMode = b.dataset.view === 'paper' ? 'paper' : 'guided';
    applyMode(true);
  });

  function setZoom(idx) {
    zIdx = Math.max(0, Math.min(ZOOMS.length - 1, idx));
    const v = ZOOMS[zIdx], z = $('zoom');
    if (z) {
      if (!z.querySelector(`option[value="${v}"]`)) z.appendChild(Object.assign(document.createElement('option'), { value: v, textContent: v }));
      z.value = v;
      z.dispatchEvent(new Event('change'));
    }
    if (zLab) zLab.textContent = v === 'fit' ? 'Ajusté' : `${Math.round(parseFloat(v) * 100)} %`;
  }

  zWrap?.addEventListener('click', (e) => {
    const a = e.target?.closest('button[data-zoom]')?.dataset.zoom;
    if (a === 'fit') setZoom(0);
    else if (a === 'in') setZoom(zIdx === 0 ? 3 : zIdx + 1);
    else if (a === 'out') setZoom(zIdx === 0 ? 1 : zIdx - 1);
  });

  window.addEventListener('resize', () => applyMode(false));

  function closeSheetMenu(focusBtn) {
    if (!sheetMenu || sheetMenu.hidden) return;
    sheetMenu.hidden = true;
    sheetBtn?.setAttribute('aria-expanded', 'false');
    if (focusBtn) sheetBtn?.focus();
  }

  function toggleSheetMenu() {
    if (!sheetMenu) return;
    const open = sheetMenu.hidden;
    sheetMenu.hidden = !open;
    sheetBtn?.setAttribute('aria-expanded', String(open));
    if (open) sheetMenu.querySelector('.sheet-opt.on')?.focus?.();
  }

  sheetBtn?.addEventListener('click', (e) => { e.stopPropagation(); toggleSheetMenu(); });
  document.addEventListener('click', (e) => {
    if (sheetMenu && !sheetMenu.hidden && !sheetMenu.contains(e.target) && !sheetBtn?.contains(e.target)) closeSheetMenu(false);
  });
  document.addEventListener('keydown', (e) => {
    if (!sheetMenu || sheetMenu.hidden) return;
    if (e.key === 'Escape') { e.preventDefault(); closeSheetMenu(true); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const opts = [...sheetMenu.querySelectorAll('.sheet-opt')];
      const cur = opts.indexOf(document.activeElement);
      const next = cur < 0 ? 0 : (cur + (e.key === 'ArrowDown' ? 1 : -1) + opts.length) % opts.length;
      e.preventDefault();
      opts[next]?.focus();
    }
  });

  function buildSheetTabs(sheets) {
    sheetList = sheets;
    if (sheetMenu) {
      sheetMenu.innerHTML = '';
      sheets.forEach((s, i) => {
        const m = SHEET_META[s.id] || { sub: '', ico: SHEET_META.conges.ico };
        const opt = mkBtn('sheet-opt', undefined, () => { closeSheetMenu(false); api.selectSheet(i); }, {
          role: 'option', 'data-sheet-idx': i, 'data-sheet': s.id, 'aria-selected': 'false',
        });
        const ic = h('span', 'sheet-opt-ico'); ic.innerHTML = ico(m.ico);
        const body = h('span', 'sheet-opt-body');
        body.append(h('strong', '', s.name), h('small', '', m.sub));
        const chk = h('span', 'sheet-opt-chk'); chk.innerHTML = I_OK;
        opt.append(ic, body, chk);
        sheetMenu.appendChild(opt);
      });
    }
  }

  function syncTabs(idx) {
    const s = sheetList[idx];
    if (s && sheetBtn) {
      sheetBtn.setAttribute('data-sheet', s.id);
      if (sheetBtnLabel) sheetBtnLabel.textContent = s.name;
      if (sheetBtnIco) sheetBtnIco.innerHTML = ico((SHEET_META[s.id] || SHEET_META.conges).ico);
    }
    sheetMenu?.querySelectorAll('.sheet-opt').forEach((b) => {
      const on = +b.dataset.sheetIdx === idx;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', String(on));
    });
  }

  const rowHas = (r, val) => !!(val(r.f) || (r.t && val(r.t)) || (r.de && val(r.de)) || (r.ar && val(r.ar)) || (r.m && val(r.m)));
  const rowsOf = (M, p) => (M.rows || []).filter((r) => r.f.startsWith(p));

  const chip = (svg, txt, has, fn, attrs) => {
    const b = mkBtn(`g-chip${has ? ' has' : ''}`, undefined, fn, attrs);
    b.innerHTML = `${svg}<span></span>`;
    b.querySelector('span').textContent = txt;
    return b;
  };
  const dateChip = (n, ph, st) => chip(I_CAL, st.val(n) || ph, !!st.val(n), () => api.openDate(n), { 'data-gdate': n });
  const timeChip = (d, a, ph, st) => {
    const vd = st.val(d), va = st.val(a), has = !!(vd || va);
    return chip(I_CLK, has ? `${vd || '…'} → ${va || '…'}` : ph, has, () => api.openTime(d), { 'data-gtime': d, 'data-gtime-end': a });
  };

  function structKey(st) {
    const M = st.M, cats = CATS[M.id];
    if (!cats) return `${M.id}|${st.pageCount}|${st.pageIndex}|${+st.feriePairOn}|${+st.swapped}`;
    const open = openCats[M.id] || new Set(), ex = extraRows[M.id] || {};
    return `${M.id}|${st.pageCount}|${st.pageIndex}|${cats.map(([k, , , att]) => {
      const rs = rowsOf(M, k), n = rs.filter((r) => rowHas(r, st.val)).length;
      return `${k}:${open.has(k) || n ? Math.min(rs.length, Math.max(1, n, ex[k] || 1)) : 0}:${n ? 1 : 0}:${st.attState(att)}`;
    }).join(',')}`;
  }

  function renderIdentity(st) {
    const M = st.M, card = h('section', 'g-card');
    card.appendChild(h('h2', 'g-card-title', 'Votre identité'));
    if (st.hasField('nom')) card.appendChild(mkField('Nom et prénom', mkInput('g-nom', 'nom', st.val('nom'), 'Ex. DUPONT Camille', (v) => api.setField('nom', v), 'name'), 'g-nom'));

    const split = h('div', 'g-row-split');
    const pills = h('div', 'g-pills');
    pills.setAttribute('role', 'group');
    pills.setAttribute('aria-label', 'Choix rapide du groupe');
    [1, 2, 3].forEach((g) => pills.appendChild(mkBtn(`g-pill${st.activeGroup === g ? ' on' : ''}`, `Gr. ${g}`, () => api.setGroup(g), { 'data-ggroup': g, 'aria-pressed': String(st.activeGroup === g) })));
    split.appendChild(mkField('Groupe de cycle', pills));
    if (st.hasField('date_sig')) split.appendChild(mkField(M.id === 'echange' || M.id === 'ferie' ? 'Date de la demande' : 'Date de signature', dateChip('date_sig', 'Date du jour', st)));
    card.appendChild(split);

    if (st.hasField('horaires')) {
      const v = st.val('horaires');
      card.appendChild(mkField('Vos horaires (facultatif)', chip(I_CLK, v || 'Choisir vos horaires', !!v, () => api.openTime('horaires'), { 'data-gfield-btn': 'horaires' })));
    }
    if ((M.checks || []).length) {
      const cp = h('div', 'g-pills');
      M.checks.forEach((c) => {
        const on = !!st.checkState[c.n];
        const lab = c.n === 'opt_conges' ? 'Congés' : c.n === 'opt_recup' ? 'Récupérations' : c.l;
        cp.appendChild(mkBtn(`g-pill${on ? ' on' : ''}`, lab, () => api.toggleCheck(c.n), { 'data-gcheck': c.n, 'aria-pressed': String(on) }));
      });
      card.appendChild(mkField('Objet de l’annulation', cp));
    }
    return card;
  }

  function renderPeriods(st) {
    const M = st.M, id = M.id, cats = CATS[id], card = h('section', 'g-card');
    card.appendChild(h('h2', 'g-card-title', id === 'annul' ? 'Périodes à annuler' : id === 'recup' ? 'Récupérations demandées' : 'Périodes demandées'));
    const open = (openCats[id] ||= new Set()), ex = (extraRows[id] ||= {});
    if (!cats.some(([k]) => rowsOf(M, k).some((r) => rowHas(r, st.val))) && !open.size) open.add(cats[0][0]);

    const inactive = [];
    cats.forEach(([key, label, kind, att, motif]) => {
      const rows = rowsOf(M, key), filled = rows.filter((r) => rowHas(r, st.val));
      if (!open.has(key) && !filled.length) { inactive.push([key, label]); return; }

      const wanted = Math.min(rows.length, Math.max(1, filled.length, ex[key] || 1));
      const box = h('div', 'g-cat'), head = h('div', 'g-cat-head');
      head.appendChild(h('h3', 'g-cat-title', label));
      if (att) head.appendChild(h('span', 'g-cat-note', 'Justificatif requis'));
      box.appendChild(head);

      const shown = [...filled];
      rows.forEach((r) => { if (shown.length < wanted && !shown.includes(r)) shown.push(r); });

      shown.forEach((r) => {
        const c = h('div', 'g-line-controls');
        if (kind === 'range') c.append(dateChip(r.f, 'Du…', st), h('span', 'g-arrow', '→'), dateChip(r.t, 'Au…', st));
        else c.append(dateChip(r.f, 'Date…', st), timeChip(r.de, r.ar, 'Horaires…', st));
        const sv = r.s ? st.val(r.s) : '', sb = h('span', `g-soit${sv ? ' on' : ''}`, sv);
        if (r.s) sb.setAttribute('data-gsoit', r.s);
        c.append(sb, mkBtn('g-clear', '×', () => {
          api.clearRow(r);
          if (shown.length === 1 && open.size > 1) open.delete(key);
          else if ((ex[key] || 1) > 1) ex[key]--;
          schedule();
        }, { title: 'Effacer cette ligne', 'aria-label': `Effacer ${label}` }));
        box.appendChild(c);
      });

      // Justificatif directement sous la date sélectionnée (Garde d'enfant & Jours exceptionnels)
      if (att && filled.length) {
        const f = st.files[att];
        const aw = h('div', `g-att-wrap${f ? ' ok' : ''}`);
        const ab = mkBtn(`g-att-btn${f ? ' ok' : ''}`, undefined, () => api.triggerAttach(att));
        ab.innerHTML = `${I_CLIP}<span></span>`;
        ab.querySelector('span').textContent = f
          ? `${f.name} (${f.size})`
          : 'Joindre le justificatif (photo ou PDF)';
        aw.appendChild(ab);
        if (f) {
          const acts = h('div', 'g-att-actions');
          acts.append(
            mkBtn('g-mini-btn', 'Remplacer', () => api.triggerAttach(att)),
            mkBtn('g-mini-btn danger', 'Retirer', () => api.removeAttach(att)),
          );
          aw.appendChild(acts);
        } else {
          aw.appendChild(h('span', 'g-att-hint', 'Ajouté automatiquement en page suivante du PDF.'));
        }
        box.appendChild(aw);
      }

      if (motif && st.hasField(motif)) {
        box.appendChild(mkField('Motif (jours exceptionnels)', mkInput('g-motif', motif, st.val(motif), 'Ex. Mariage, déménagement…', (v) => api.setField(motif, v)), 'g-motif'));
      }
      if (shown.length < rows.length) {
        box.appendChild(mkBtn('g-add-line', '+ Ajouter une période', () => { ex[key] = Math.min(rows.length, shown.length + 1); schedule(); }));
      }
      card.appendChild(box);
    });

    if (inactive.length) {
      const more = h('div', 'g-more'), chips = h('div', 'g-add-chips');
      more.appendChild(h('span', 'g-label', 'Ajouter un autre type'));
      inactive.forEach(([k, l]) => chips.appendChild(mkBtn('g-add-chip', `+ ${l}`, () => { open.add(k); ex[k] = 1; schedule(); })));
      more.appendChild(chips);
      card.appendChild(more);
    }
    return card;
  }

  function renderExchange(st) {
    const M = st.M, isF = M.id === 'ferie', isF2 = isF && st.feriePairOn && st.pageIndex === 1;
    const card = h('section', 'g-card');
    card.appendChild(h('h2', 'g-card-title', isF ? (isF2 ? 'Feuille 2 · Férié du collègue' : 'Remplacement de jour férié') : 'Détails de l’échange'));

    const me = h('div', 'g-cat');
    me.appendChild(h('h3', 'g-cat-title', isF2 ? 'Férié récupéré par le collègue' : 'Votre demande'));
    if (isF) {
      const r = h('div', 'g-line-controls');
      r.append(dateChip('rep_date', isF2 ? 'Jour férié du collègue…' : 'Jour férié travaillé…', st), timeChip('rep_de', 'rep_a', 'Horaires…', st));
      me.appendChild(r);
    } else {
      const r2 = h('div', 'g-line-controls');
      r2.append(dateChip('ech_date', 'Jour de repos…', st), timeChip('ech_de', 'ech_a', 'Horaires…', st));
      me.append(mkField('Je souhaite être en repos le', dateChip('rep_date', 'Jour travaillé…', st)), mkField('Et être planifié en échange le', r2));
    }
    card.appendChild(me);

    const col = h('div', 'g-cat');
    col.append(h('h3', 'g-cat-title', isF2 ? 'Remplacé par vous (2e ligne)' : 'Votre collègue'), mkField('Prénom et nom du collègue', mkInput('g-collegue', 'collegue', st.val('collegue'), 'Ex. MARTIN Agnès', (v) => api.setField('collegue', v)), 'g-collegue'));
    const mir = h('div', 'g-mirror'), m1 = h('div', 'g-line-controls');
    m1.append(dateChip('col_plan', 'Date…', st), timeChip('col_de', 'col_a', 'Horaires…', st));
    mir.appendChild(mkField(isF2 ? 'Vous êtes planifié le (repris automatiquement)' : 'Planifié le (repris automatiquement)', m1));
    if (!isF) mir.appendChild(mkField('En repos en échange le', dateChip('col_repos', 'Date…', st)));
    col.appendChild(mir);

    if (M.swap && !st.feriePairOn) {
      const op = h('div', 'g-pills');
      [['', 'Vous'], ['2', 'Le collègue']].forEach(([v, l]) => {
        const on = (st.swapped ? '2' : '') === v;
        op.appendChild(mkBtn(`g-pill${on ? ' on' : ''}`, l, () => api.setOrder(v), { 'aria-pressed': String(on) }));
      });
      col.appendChild(mkField('En première ligne sur la feuille', op));
    }
    card.appendChild(col);
    return card;
  }

  function renderSig(st) {
    const card = h('section', 'g-card');
    card.setAttribute('data-gsig-card', '1');
    card.appendChild(h('h2', 'g-card-title', st.M.sig2 ? 'Signatures' : 'Signature'));
    const slot = (title, has, cv, onOpen, onClear) => {
      const s = h('div', `g-sig-slot${has ? ' has' : ''}`), top = h('div', 'g-sig-head');
      top.append(h('span', 'g-label', title), h('span', `g-sig-badge${has ? ' ok' : ''}`, has ? 'Signé ✓' : 'À signer'));
      const box = mkBtn('g-sig-box', undefined, onOpen);
      if (has && cv?.width) {
        const img = document.createElement('img');
        img.alt = title;
        try { img.src = cv.toDataURL('image/png'); } catch {}
        box.appendChild(img);
      } else box.innerHTML = `${I_PEN}<span>Appuyer pour signer</span>`;
      s.append(top, box);
      if (has) {
        const a = h('div', 'g-sig-actions');
        a.append(mkBtn('g-mini-btn', 'Modifier', onOpen), mkBtn('g-mini-btn danger', 'Effacer', onClear));
        s.appendChild(a);
      }
      return s;
    };
    card.appendChild(slot('Votre signature', st.hasInk, st.sig, api.openSig, api.clearSig));
    if (st.M.sig2) card.appendChild(slot('Signature du collègue', st.hasInk2, st.sig2, api.openSig2, api.clearSig2));
    return card;
  }

  function renderObs(st) {
    const card = h('section', 'g-card g-card-obs');
    card.appendChild(h('h2', 'g-card-title', 'Observation (facultatif)'));
    const ta = h('textarea', 'g-textarea');
    ta.maxLength = 350; ta.rows = 2; ta.value = st.obsText;
    ta.placeholder = 'Précisez une information utile qui apparaîtra au bas du PDF.';
    ta.setAttribute('data-gobs', '1');
    ta.addEventListener('input', () => api.setObs(ta.value, false));
    ta.addEventListener('blur', () => { if (ta.value.trim()) api.setObs(ta.value, true); });
    const row = h('div', 'g-obs-row');
    const stEl = h('span', 'g-obs-state', st.obsShown && st.obsText.trim() ? 'Intégrée sur la feuille ✓' : 'S’ajoute au bas du document');
    stEl.setAttribute('data-gobs-state', '1');
    row.appendChild(stEl);
    if (st.obsText.trim()) row.appendChild(mkBtn('g-mini-btn', 'Effacer', () => { api.setObs('', false); schedule(); }));
    card.append(ta, row);
    return card;
  }

  function updateStatus() {
    if (!statusBtn) return;
    const c = api.statusCheck();
    statusBtn.classList.toggle('ready', c.ready);
    statusBtn.classList.toggle('pending', !c.ready);
    statusBtn.innerHTML = `${c.ready ? I_OK : I_WARN}<span></span>`;
    statusBtn.querySelector('span').textContent = c.ready ? (c.summary || 'Prêt à exporter') : `À compléter : ${c.missing.slice(0, 3).join(' · ')}`;
    statusBtn.title = c.ready ? 'Formulaire complet' : 'Aller au premier élément manquant';
  }

  statusBtn?.addEventListener('click', () => {
    const c = api.statusCheck();
    if (c.ready) { if (!isDesk() && mMode === 'guided') { mMode = 'paper'; applyMode(true); } return; }
    if (!isDesk() && mMode === 'paper') { mMode = 'guided'; applyMode(true); }
    const t = c.firstTarget;
    if (t === 'sig') api.openSig();
    else {
      const sel = t === 'groupe' ? '[data-ggroup="1"]' : t === 'row' ? '[data-gdate]' : `[data-gfield="${t}"]`;
      const el = panel.querySelector(sel);
      if (el) { el.focus?.(); el.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    }
  });

  function sync(st) {
    panel.querySelectorAll('[data-gfield]').forEach((el) => { if (document.activeElement !== el) el.value = st.val(el.dataset.gfield); });
    panel.querySelectorAll('[data-ggroup]').forEach((b) => { const on = +b.dataset.ggroup === st.activeGroup; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
    panel.querySelectorAll('[data-gcheck]').forEach((b) => { const on = !!st.checkState[b.dataset.gcheck]; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
    panel.querySelectorAll('[data-gdate]').forEach((b) => { const v = st.val(b.dataset.gdate); b.classList.toggle('has', !!v); b.querySelector('span').textContent = v || (b.dataset.gdate.endsWith('_to') ? 'Au…' : 'Choisir une date'); });
    panel.querySelectorAll('[data-gtime]').forEach((b) => { const d = st.val(b.dataset.gtime), a = st.val(b.dataset.gtimeEnd), on = !!(d || a); b.classList.toggle('has', on); b.querySelector('span').textContent = on ? `${d || '…'} → ${a || '…'}` : 'Horaires…'; });
    panel.querySelectorAll('[data-gfield-btn]').forEach((b) => { const v = st.val(b.dataset.gfieldBtn); b.classList.toggle('has', !!v); b.querySelector('span').textContent = v || 'Choisir vos horaires'; });
    panel.querySelectorAll('[data-gsoit]').forEach((s) => { const v = st.val(s.dataset.gsoit); s.textContent = v; s.classList.toggle('on', !!v); });
    const ta = panel.querySelector('[data-gobs]'); if (ta && document.activeElement !== ta) ta.value = st.obsText;
    const os = panel.querySelector('[data-gobs-state]'); if (os) os.textContent = st.obsShown && st.obsText.trim() ? 'Intégrée sur la feuille ✓' : 'S’ajoute au bas du document';
    const sk = `${+st.hasInk}|${+st.hasInk2}|${+!!st.M.sig2}|${st.sigRev}`;
    const sc = panel.querySelector('[data-gsig-card]');
    if (sc && sk !== lastSig) { lastSig = sk; sc.replaceWith(renderSig(st)); }
  }

  function render(st) {
    const M = st.M; if (!M) return;
    const isNew = M.id !== lastSheet; if (isNew) lastSheet = M.id;
    const sk = structKey(st);
    const inField = document.activeElement && panel.contains(document.activeElement) && document.activeElement.matches('input,textarea');
    if (!isNew && ((sk === lastStruct && panel.childElementCount) || inField)) { sync(st); updateStatus(); return; }
    lastStruct = sk;
    lastSig = `${+st.hasInk}|${+st.hasInk2}|${+!!M.sig2}|${st.sigRev}`;
    const f = document.createDocumentFragment();
    f.append(renderIdentity(st), CATS[M.id] ? renderPeriods(st) : renderExchange(st), renderSig(st), renderObs(st));
    panel.innerHTML = '';
    panel.appendChild(f);
    updateStatus();
  }

  function schedule() {
    if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; const st = api.getState(); if (st?.M) render(st); });
  }

  applyMode(false);
  return { buildSheetTabs, syncTabs, refresh: schedule, setMode, getMode: () => (isDesk() ? dMode : mMode) };
}
