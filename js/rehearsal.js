/* Scriptdesk — rehearsal notes: rehearsal sessions with the scenes worked on, notes for each actor and
   department, and blocking: a floor plan per scene where you place the actors, step by step, line by line. */
(function () {
  'use strict';
  const SD = (window.SD = window.SD || {});
  SD.KINDS = SD.KINDS || {};
  const U = () => SD.ui;
  const P = () => SD.pp;
  const DEPTS = ['Everyone', 'Director', 'Camera', 'Lighting', 'Sound', 'Art & props', 'Costume', 'Hair & make-up', 'Stunts', 'Script supervisor'];
  const PIECES = [['Table', 16, 10], ['Chair', 5, 5], ['Sofa', 18, 7], ['Bed', 14, 20], ['Door', 9, 2], ['Window', 12, 2], ['Wall', 30, 1.5], ['Counter', 22, 6], ['Car', 18, 9], ['Stairs', 10, 14], ['Tree', 7, 7], ['Mark', 3, 3]];
  const W = 100, H = 66;
  const COLORS = ['#a8432c', '#0d74ce', '#2f9e66', '#8e44ad', '#d98a00', '#d6409f', '#12a594', '#6e6e78'];
  const hash = (s) => { let x = 7; for (const c of String(s)) x = (x * 31 + c.charCodeAt(0)) >>> 0; return x; };
  const colorOf = (name) => COLORS[hash(name) % COLORS.length];
  const initials = (n) => String(n).split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  const ui = { session: null, who: '', open: true, scene: null, step: 0, sel: null };

  const scriptOf = (d) => P().script(U().project, d.scriptId);
  const scenesOf = (d) => { const s = scriptOf(d); return s ? SD.getScenes(s) : []; };
  const sceneById = (d, id) => scenesOf(d).find((s) => s.id === id) || null;
  const sceneName = (d, s) => { const sc = scriptOf(d); const n = sc ? SD.sceneNumbers(sc).get(s.id) : s.number; return n + '. ' + (s.el.text || '').toUpperCase(); };
  const castIn = (d, ids) => { const sc = scriptOf(d); if (!sc) return []; const out = new Set(); for (const id of ids) { const s = sceneById(d, id); if (s) SD.sceneCharacters(sc, s).forEach((n) => out.add(n)); } return [...out]; };
  const changed = () => { U().markDirty(); U().renderView(); };
  const soft = () => { U().markDirty(); U().renderStatusSoon(); };
  const today = () => { const t = new Date(); return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0'); };
  const niceDay = (iso) => (P().niceDate(iso) || 'No date');
  const allNotes = (d) => d.sessions.flatMap((s) => s.notes.map((n) => ({ n, s })));

  const K = {
    icon: '🪑',
    label: 'Rehearsal Notes',
    tabs: [['sessions', 'Sessions'], ['notes', 'Notes by person'], ['blocking', 'Blocking']],
    create(project, name) {
      const sc = P().script(project);
      return K.normalize({ id: SD.uid(), kind: 'rehearsal', name, scriptId: sc ? sc.id : '', sessions: [], blocking: {} });
    },
    normalize(d) {
      d.sessions = Array.isArray(d.sessions) ? d.sessions : [];
      for (const s of d.sessions) {
        s.id = s.id || SD.uid(); s.date = s.date || ''; s.time = s.time || ''; s.place = s.place || ''; s.goals = s.goals || '';
        s.sceneIds = Array.isArray(s.sceneIds) ? s.sceneIds : [];
        s.notes = Array.isArray(s.notes) ? s.notes : [];
        for (const n of s.notes) { n.id = n.id || SD.uid(); n.for = n.for || 'Everyone'; n.text = n.text || ''; n.done = !!n.done; }
      }
      d.blocking = d.blocking && typeof d.blocking === 'object' ? d.blocking : {};
      for (const b of Object.values(d.blocking)) {
        b.set = Array.isArray(b.set) ? b.set : [];
        b.steps = Array.isArray(b.steps) && b.steps.length ? b.steps : [{ id: SD.uid(), label: 'Start', lineId: '', pos: {} }];
        for (const st of b.steps) { st.id = st.id || SD.uid(); st.pos = st.pos && typeof st.pos === 'object' ? st.pos : {}; }
      }
      d.scriptId = d.scriptId || '';
      return d;
    },
    hasContent: (d) => d.sessions.length > 0 || Object.keys(d.blocking).length > 0,
    status(d) {
      const ns = allNotes(d);
      return `Rehearsal notes  ·  ${d.sessions.length} session${d.sessions.length === 1 ? '' : 's'}  ·  ${ns.filter((x) => !x.n.done).length} open notes of ${ns.length}  ·  ${Object.keys(d.blocking).length} scenes blocked`;
    },
    navigator(d) {
      const tab = U().tab('rehearsal', 'sessions');
      if (tab === 'blocking') return { label: 'Scenes', empty: 'Link a script.', items: scenesOf(d).map((s) => ({ num: s.number, text: (s.el.text || '').toUpperCase(), len: d.blocking[s.id] ? '✓' : '', onclick: () => { ui.scene = s.id; ui.step = 0; U().renderView(); } })) };
      return { label: 'Sessions', empty: 'No sessions yet.', items: d.sessions.slice().sort((a, b) => (b.date || '').localeCompare(a.date || '')).map((s) => ({ text: niceDay(s.date), len: String(s.notes.filter((n) => !n.done).length || ''), onclick: () => { U().state.kindTab.rehearsal = 'sessions'; ui.session = s.id; U().renderView(); setTimeout(() => { const el = document.querySelector(`[data-session="${s.id}"]`); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 30); } })) };
    },
    toolbar(d) {
      const { h, project } = U();
      const tab = U().tab('rehearsal', 'sessions');
      return [
        h('select', { class: 'select small', title: 'The script you rehearse', onchange: (e) => { d.scriptId = e.target.value; changed(); } }, P().scripts(project).map((s) => h('option', { value: s.id, selected: s.id === (scriptOf(d) || {}).id }, '🎬 ' + s.name))),
        tab === 'sessions' ? h('button', { class: 'btn small primary', onclick: () => addSession(d) }, '+ Session') : null,
        tab === 'notes' ? h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: !ui.open, onchange: (e) => { ui.open = !e.target.checked; U().renderView(); } }), ' Show done notes') : null,
        h('div', { class: 'tb-group' }, h('button', { class: 'btn ghost small', onclick: () => K.print(d) }, tab === 'blocking' ? 'Print blocking' : tab === 'notes' ? 'Print notes' : 'Print')),
      ].filter(Boolean);
    },
    render(root, d) {
      const tab = U().tab('rehearsal', 'sessions');
      if (!scriptOf(d)) { root.append(P().page('', U().h('div', { class: 'pp-empty' }, 'Add a script first: rehearsals work on its scenes.'))); return; }
      root.append(tab === 'notes' ? byPerson(d) : tab === 'blocking' ? blocking(d) : sessions(d));
    },
    print(d) {
      const tab = U().tab('rehearsal', 'sessions');
      if (tab === 'blocking') return printBlocking(d, ui.scene || Object.keys(d.blocking)[0]);
      if (tab === 'notes') return printByPerson(d);
      const s = d.sessions.find((x) => x.id === ui.session) || d.sessions.slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''))[0];
      if (s) printSession(d, s); else U().toast('No session to print yet.');
    },
  };
  SD.KINDS.rehearsal = K;

  function addSession(d) {
    const last = d.sessions.slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''))[0];
    const s = { id: SD.uid(), date: today(), time: last ? last.time : '10:00', place: last ? last.place : '', goals: '', sceneIds: [], notes: [] };
    d.sessions.push(s);
    ui.session = s.id;
    changed();
  }

  // ---------------------------------------------------------------------
  // sessions
  // ---------------------------------------------------------------------
  function sessions(d) {
    const { h } = U();
    if (!d.sessions.length) return P().page('', h('div', { class: 'pp-empty' }, h('p', {}, 'A session is one rehearsal: the day, the scenes you work on, and the notes you give.'), h('button', { class: 'btn primary', onclick: () => addSession(d) }, '+ First session')));
    const list = d.sessions.slice().sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.time || '').localeCompare(a.time || ''));
    return P().page('rh', ...list.map((s) => sessionCard(d, s)));
  }
  function sessionCard(d, s) {
    const { h, popupMenu, modal } = U();
    const script = scriptOf(d);
    const scenes = scenesOf(d);
    const called = castIn(d, s.sceneIds);
    const project = U().project;
    const whoOpts = (sceneId) => [...(sceneId ? castIn(d, [sceneId]) : called), ...DEPTS];
    const noteRow = (n) => h('div', { class: 'rh-note' + (n.done ? ' done' : '') },
      h('input', { type: 'checkbox', checked: n.done, title: 'Done', onchange: (e) => { n.done = e.target.checked; changed(); } }),
      h('select', { class: 'select small rh-for', style: `--c:${DEPTS.includes(n.for) ? '#6e6e78' : colorOf(n.for)}`, onchange: (e) => { n.for = e.target.value; changed(); } }, [...new Set([n.for, ...whoOpts(n.sceneId)])].map((w) => h('option', { value: w, selected: w === n.for }, w))),
      h('textarea', { class: 'input rh-text', rows: 1, value: n.text, oninput: (e) => { n.text = e.target.value; e.target.style.height = 'auto'; e.target.style.height = e.target.scrollHeight + 'px'; soft(); } }),
      h('button', { class: 'icon-btn', title: 'Delete note', 'aria-label': 'Delete note', onclick: () => { s.notes = s.notes.filter((x) => x !== n); changed(); } }, '×'));
    const quick = (sceneId) => {
      const sel = h('select', { class: 'select small rh-for' }, whoOpts(sceneId).map((w) => h('option', { value: w }, w)));
      const inp = h('input', { class: 'input small', placeholder: 'A note… (Enter to add)', onkeydown: (e) => { if (e.key === 'Enter' && inp.value.trim()) { s.notes.push({ id: SD.uid(), sceneId, for: sel.value, text: inp.value.trim(), done: false }); changed(); setTimeout(() => { const again = document.querySelector(`[data-quick="${s.id}|${sceneId}"] input`); if (again) again.focus(); }, 30); } } });
      return h('div', { class: 'rh-quick', dataset: { quick: s.id + '|' + sceneId } }, sel, inp);
    };
    const sceneBlock = (id) => {
      const sc = sceneById(d, id);
      const notes = s.notes.filter((n) => n.sceneId === id);
      const idx = scenes.indexOf(sc);
      return h('div', { class: 'rh-scene' },
        h('div', { class: 'rh-scene-head' },
          h('b', {}, sc ? sceneName(d, sc) : 'A scene that is no longer in the script'),
          sc ? h('span', { class: 'muted small' }, ' ' + castIn(d, [id]).join(', ')) : null,
          h('span', { class: 'push-right row-gap' },
            sc ? h('button', { class: 'btn ghost small', title: 'Run lines for this scene', onclick: () => SD.actor.runLines(script, { from: idx, to: idx }) }, '🎭 Run lines') : null,
            sc ? h('button', { class: 'btn ghost small', onclick: () => { ui.scene = id; ui.step = 0; U().state.kindTab.rehearsal = 'blocking'; U().renderView(); } }, d.blocking[id] ? '✓ Blocking' : '+ Blocking') : null,
            sc ? h('button', { class: 'btn ghost small', onclick: () => U().goToScene(script.id, id) }, 'Script') : null,
            h('button', { class: 'icon-btn', title: 'Take this scene off the session', 'aria-label': 'Remove scene', onclick: () => { s.sceneIds = s.sceneIds.filter((x) => x !== id); changed(); } }, '×'))),
        notes.map(noteRow), quick(id));
    };
    const general = s.notes.filter((n) => !n.sceneId || !s.sceneIds.includes(n.sceneId));
    return h('section', { class: 'pp-card rh-session' + (ui.session === s.id ? ' on' : ''), dataset: { session: s.id }, onclick: () => { ui.session = s.id; } },
      h('div', { class: 'pp-card-head' },
        h('input', { type: 'date', class: 'input small', value: s.date, onchange: (e) => { s.date = e.target.value; changed(); } }),
        h('input', { type: 'time', class: 'input small', value: s.time, onchange: (e) => { s.time = e.target.value; soft(); } }),
        P().bind('input', s, 'place', { class: 'input small rh-place', placeholder: 'Where' }),
        h('span', { class: 'push-right row-gap' },
          h('button', { class: 'btn ghost small', onclick: () => printSession(d, s) }, 'Print'),
          h('button', { class: 'icon-btn', 'aria-label': 'Session options', onclick: (e) => popupMenu(e.currentTarget, [
            { label: '✉ Email the notes to the actors…', run: () => mailNotes(d, s) },
            { label: '+ A session after this one with the same scenes', run: () => { const n = { id: SD.uid(), date: '', time: s.time, place: s.place, goals: '', sceneIds: s.sceneIds.slice(), notes: s.notes.filter((x) => !x.done).map((x) => Object.assign({}, x, { id: SD.uid() })) }; d.sessions.push(n); ui.session = n.id; changed(); } },
            '-', { label: 'Delete session', danger: true, run: async () => { if (!(await modal({ title: 'Delete this session?', body: 'Its notes go with it.', buttons: [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, primary: true, danger: true }] }))) return; d.sessions = d.sessions.filter((x) => x !== s); changed(); } }]) }, '⋯'))),
      P().bind('textarea', s, 'goals', { rows: 1, class: 'input rh-goals', placeholder: 'What this rehearsal is for (blocking act 2, the kitchen fight, finding Elsa’s anger…)' }),
      h('div', { class: 'rh-called small' }, h('b', {}, 'Called: '), called.length ? called.map((n) => { const a = P().actorOf(project, n); return h('span', { class: 'rh-chip', style: `--c:${colorOf(n)}` }, n + (a ? ' (' + a.name + ')' : '')); }) : h('span', { class: 'muted' }, 'add scenes to see who is needed')),
      s.sceneIds.map(sceneBlock),
      h('div', { class: 'row-gap' },
        h('select', { class: 'select small', onchange: (e) => { if (e.target.value && !s.sceneIds.includes(e.target.value)) { s.sceneIds.push(e.target.value); changed(); } } },
          h('option', { value: '' }, '+ Add a scene…'), scenes.filter((x) => !s.sceneIds.includes(x.id)).map((x) => h('option', { value: x.id }, sceneName(d, x).slice(0, 60))))),
      h('div', { class: 'rh-scene' }, h('div', { class: 'rh-scene-head' }, h('b', {}, 'General notes')), general.map(noteRow), quick('')));
  }

  function mailNotes(d, s) {
    const { h, modal, project } = U();
    const by = new Map();
    for (const n of s.notes.filter((x) => !x.done && !DEPTS.includes(x.for))) { if (!by.has(n.for)) by.set(n.for, []); by.get(n.for).push(n); }
    const rows = [...by.entries()].map(([who, ns]) => {
      const a = P().actorOf(project, who);
      const mail = P().email(a);
      const body = `Notes from rehearsal ${niceDay(s.date)}:\n\n` + ns.map((n) => { const sc = n.sceneId && sceneById(d, n.sceneId); return '- ' + (sc ? `Sc ${sc.number}: ` : '') + n.text; }).join('\n');
      return h('div', { class: 'merge-row' }, h('div', {}, h('b', {}, who), a ? ' · ' + a.name : '', h('span', { class: 'muted small' }, ` · ${ns.length} note${ns.length === 1 ? '' : 's'}`)),
        mail ? h('a', { class: 'btn small', href: 'mailto:' + encodeURIComponent(mail) + '?subject=' + encodeURIComponent('Rehearsal notes ' + niceDay(s.date)) + '&body=' + encodeURIComponent(body) }, '✉ Email') : h('span', { class: 'muted small' }, 'no email in the catalog'));
    });
    modal({ title: 'Email the notes', body: h('div', {}, h('p', { class: 'muted small' }, 'Each actor gets only their own open notes. The email opens in your mail program for you to check and send.'), rows.length ? rows : h('p', {}, 'No open notes for actors in this session.')), buttons: [{ label: 'Close', value: true, primary: true }] });
  }

  // ---------------------------------------------------------------------
  // notes by person
  // ---------------------------------------------------------------------
  function byPerson(d) {
    const { h } = U();
    const notes = allNotes(d).filter((x) => !ui.open || !x.n.done);
    const by = new Map();
    for (const x of notes) { if (!by.has(x.n.for)) by.set(x.n.for, []); by.get(x.n.for).push(x); }
    const order = [...by.keys()].sort((a, b) => (DEPTS.includes(a) - DEPTS.includes(b)) || a.localeCompare(b));
    if (!order.length) return P().page('', h('div', { class: 'pp-empty' }, ui.open ? 'No open notes. 🎉' : 'No notes yet.'));
    return P().page('rh',
      h('div', { class: 'pp-bar' }, order.map((w) => h('button', { class: 'pp-chip' + (ui.who === w ? ' on' : ''), style: `--c:${DEPTS.includes(w) ? '#6e6e78' : colorOf(w)}`, onclick: () => { ui.who = ui.who === w ? '' : w; U().renderView(); } }, `${w} · ${by.get(w).length}`))),
      ...order.filter((w) => !ui.who || ui.who === w).map((w) => h('section', { class: 'pp-card' },
        h('h3', {}, w, (() => { const a = !DEPTS.includes(w) && P().actorOf(U().project, w); return a ? h('span', { class: 'muted small' }, ' · ' + a.name) : null; })()),
        by.get(w).sort((a, b) => (a.s.date || '').localeCompare(b.s.date || '')).map(({ n, s }) => {
          const sc = n.sceneId && sceneById(d, n.sceneId);
          return h('label', { class: 'rh-note' + (n.done ? ' done' : '') }, h('input', { type: 'checkbox', checked: n.done, onchange: (e) => { n.done = e.target.checked; changed(); } }),
            h('span', { class: 'muted small rh-when' }, niceDay(s.date) + (sc ? ' · Sc ' + sc.number : '')), h('span', {}, n.text));
        }))));
  }

  // ---------------------------------------------------------------------
  // blocking: a floor plan per scene, actors placed step by step
  // ---------------------------------------------------------------------
  const blockOf = (d, id, create) => {
    if (!d.blocking[id] && create) d.blocking[id] = { set: [], steps: [{ id: SD.uid(), label: 'Start', lineId: '', pos: {} }] };
    return d.blocking[id] || null;
  };
  // where someone stands at a step: the last step that placed them, else a default along the front
  function posAt(b, k, name, names) {
    for (let i = Math.min(k, b.steps.length - 1); i >= 0; i--) if (b.steps[i].pos[name]) return b.steps[i].pos[name];
    const j = names.indexOf(name);
    return { x: Math.round(((j + 1) * W) / (names.length + 1)), y: H - 8 };
  }
  const sceneLines = (d, sc) => { const script = scriptOf(d); return sc ? SD.actor.linesOf(script, [sc], false).filter((x) => x.type === 'dialogue') : []; };

  function stageSvg(d, b, names, k, opts = {}) {
    const { h } = U();
    const NS = 'http://www.w3.org/2000/svg';
    const el = (tag, a, ...kids) => { const e = document.createElementNS(NS, tag); for (const [x, v] of Object.entries(a || {})) e.setAttribute(x, v); kids.forEach((c) => e.append(c)); return e; };
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'bk-stage' + (opts.small ? ' small' : ''), role: 'img', 'aria-label': 'Floor plan' });
    svg.append(el('rect', { x: 0, y: 0, width: W, height: H, class: 'bk-floor' }));
    if (!opts.small) svg.append(el('text', { x: W / 2, y: H - 1.2, class: 'bk-front' }, 'audience / camera side'));
    for (const p of b.set) {
      const g = el('g', { class: 'bk-piece' + (ui.sel === p.id ? ' sel' : ''), transform: `translate(${p.x},${p.y}) rotate(${p.r || 0})`, 'data-piece': p.id });
      g.append(el('rect', { x: -p.w / 2, y: -p.h / 2, width: p.w, height: p.h, rx: p.label === 'Tree' || p.label === 'Mark' ? Math.min(p.w, p.h) / 2 : 0.8 }));
      g.append(el('text', { x: 0, y: 1, class: 'bk-plabel' }, p.label));
      svg.append(g);
    }
    // movement from the step before
    if (k > 0) for (const n of names) {
      const a = posAt(b, k - 1, n, names), c = posAt(b, k, n, names);
      const len = Math.hypot(c.x - a.x, c.y - a.y);
      if (len > 5) svg.append(el('line', { x1: a.x, y1: a.y, x2: c.x - ((c.x - a.x) / len) * 4.5, y2: c.y - ((c.y - a.y) / len) * 4.5, class: 'bk-move', stroke: colorOf(n), 'marker-end': 'url(#bk-arrow)' }));
    }
    const defs = el('defs', {}, el('marker', { id: 'bk-arrow', viewBox: '0 0 6 6', refX: 5, refY: 3, markerWidth: 4, markerHeight: 4, orient: 'auto-start-reverse' }, el('path', { d: 'M0,0 L6,3 L0,6 z', fill: '#555' })));
    svg.prepend(defs);
    for (const n of names) {
      const p = posAt(b, k, n, names);
      const g = el('g', { class: 'bk-actor', transform: `translate(${p.x},${p.y})`, 'data-actor': n });
      g.append(el('circle', { r: 3.2, fill: colorOf(n) }), el('text', { y: 1.1, class: 'bk-init' }, initials(n)), el('text', { y: 6.4, class: 'bk-name' }, n.length > 12 ? n.slice(0, 11) + '…' : n));
      svg.append(g);
    }
    return svg;
  }

  function blocking(d) {
    const { h, popupMenu, promptText } = U();
    const scenes = scenesOf(d);
    if (!ui.scene || !scenes.some((s) => s.id === ui.scene)) ui.scene = (scenes.find((s) => d.blocking[s.id]) || scenes[0] || {}).id;
    const sc = sceneById(d, ui.scene);
    if (!sc) return P().page('', h('div', { class: 'pp-empty' }, 'This script has no scenes yet.'));
    const b = blockOf(d, sc.id, false);
    const picker = h('select', { class: 'select small', onchange: (e) => { ui.scene = e.target.value; ui.step = 0; ui.sel = null; U().renderView(); } }, scenes.map((s) => h('option', { value: s.id, selected: s.id === sc.id }, (d.blocking[s.id] ? '✓ ' : '') + sceneName(d, s).slice(0, 60))));
    if (!b) return P().page('bk', h('div', { class: 'pp-bar' }, picker), h('div', { class: 'pp-empty' }, h('p', {}, 'Draw the set from above, then place the actors and move them, step by step, on the lines where they move.'), h('button', { class: 'btn primary', onclick: () => { blockOf(d, sc.id, true); changed(); } }, '+ Block this scene')));
    const names = castIn(d, [sc.id]);
    for (const n of Object.keys(b.steps.reduce((o, st) => Object.assign(o, st.pos), {}))) if (!names.includes(n)) names.push(n);
    ui.step = Math.min(ui.step, b.steps.length - 1);
    const k = ui.step, step = b.steps[k];
    const lines = sceneLines(d, sc);
    const svg = stageSvg(d, b, names, k);
    // dragging actors and set pieces
    svg.addEventListener('pointerdown', (e) => {
      const g = e.target.closest('[data-actor], [data-piece]');
      if (!g) { if (ui.sel) { ui.sel = null; U().renderView(); } return; }
      e.preventDefault();
      const pt = svg.createSVGPoint();
      const at = (ev) => { pt.x = ev.clientX; pt.y = ev.clientY; const p = pt.matrixTransform(svg.getScreenCTM().inverse()); return { x: Math.max(0, Math.min(W, Math.round(p.x * 2) / 2)), y: Math.max(0, Math.min(H, Math.round(p.y * 2) / 2)) }; };
      const piece = g.dataset.piece && b.set.find((p) => p.id === g.dataset.piece);
      if (piece) { ui.sel = piece.id; svg.querySelectorAll('.bk-piece').forEach((x) => x.classList.toggle('sel', x === g)); }
      const start = at(e), orig = piece ? { x: piece.x, y: piece.y } : posAt(b, k, g.dataset.actor, names);
      let moved = false;
      const move = (ev) => {
        const p = at(ev);
        const nx = Math.round((orig.x + p.x - start.x) * 2) / 2, ny = Math.round((orig.y + p.y - start.y) * 2) / 2;
        moved = true;
        g.setAttribute('transform', `translate(${nx},${ny})` + (piece ? ` rotate(${piece.r || 0})` : ''));
        g.dataset.nx = nx; g.dataset.ny = ny;
      };
      const up = () => {
        window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
        if (!moved) { if (piece) U().renderView(); return; }
        const nx = +g.dataset.nx, ny = +g.dataset.ny;
        if (piece) { piece.x = nx; piece.y = ny; } else step.pos[g.dataset.actor] = { x: nx, y: ny };
        changed();
      };
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
    });
    const selPiece = b.set.find((p) => p.id === ui.sel);
    const lineOf = (id) => lines.find((x) => x.id === id);
    const play = () => {
      let i = 0;
      const tick = () => { if (i >= b.steps.length || !document.body.contains(svg)) return; ui.step = i++; U().renderView(); setTimeout(tick, 1100); };
      tick();
    };
    return P().page('bk',
      h('div', { class: 'pp-bar' }, picker,
        h('button', { class: 'btn small', onclick: (e) => popupMenu(e.currentTarget, PIECES.map(([l, w, hh]) => ({ label: l, run: () => { const p = { id: SD.uid(), label: l, x: W / 2, y: H / 2, w, h: hh, r: 0 }; b.set.push(p); ui.sel = p.id; changed(); } }))) }, '+ Set piece ▾'),
        selPiece ? h('span', { class: 'row-gap bk-selbar' },
          h('b', { class: 'small' }, selPiece.label),
          h('button', { class: 'btn ghost small', title: 'Turn 45°', onclick: () => { selPiece.r = ((selPiece.r || 0) + 45) % 360; changed(); } }, '⟳'),
          h('button', { class: 'btn ghost small', title: 'Bigger', onclick: () => { selPiece.w *= 1.2; selPiece.h *= 1.2; changed(); } }, '＋'),
          h('button', { class: 'btn ghost small', title: 'Smaller', onclick: () => { selPiece.w /= 1.2; selPiece.h /= 1.2; changed(); } }, '－'),
          h('button', { class: 'btn ghost small', onclick: async () => { const n = await promptText('Name', selPiece.label); if (n) { selPiece.label = n.trim(); changed(); } } }, 'Rename'),
          h('button', { class: 'btn ghost small', onclick: () => { b.set = b.set.filter((p) => p !== selPiece); ui.sel = null; changed(); } }, 'Delete')) : null,
        h('span', { class: 'push-right row-gap' },
          h('button', { class: 'btn small', onclick: play }, '▶ Play'),
          h('button', { class: 'btn ghost small', onclick: () => printBlocking(d, sc.id) }, 'Print'))),
      h('div', { class: 'bk-wrap' },
        h('div', { class: 'bk-canvas' }, svg, h('p', { class: 'muted small' }, 'Drag the actors to where they are at this step; arrows show how they moved from the step before. Drag set pieces to build the room.')),
        h('div', { class: 'bk-steps' },
          b.steps.map((st, i) => h('div', { class: 'bk-step' + (i === k ? ' on' : ''), onclick: (e) => { if (e.target.closest('input, select, button')) return; ui.step = i; U().renderView(); } },
            h('span', { class: 'bk-no' }, i + 1),
            h('div', { class: 'bk-step-body' },
              h('input', { class: 'input small', value: st.label, placeholder: 'What happens (crosses to the window…)', onfocus: () => { if (ui.step !== i) { ui.step = i; U().renderView(); } }, oninput: (e) => { st.label = e.target.value; soft(); } }),
              h('select', { class: 'select small', onchange: (e) => { st.lineId = e.target.value; soft(); } }, h('option', { value: '' }, '— on no particular line —'), lines.map((x) => h('option', { value: x.id, selected: x.id === st.lineId }, `${x.who}: ${x.text.slice(0, 50)}`)))),
            i > 0 ? h('button', { class: 'icon-btn', 'aria-label': 'Delete step', onclick: () => { b.steps.splice(i, 1); ui.step = Math.max(0, i - 1); changed(); } }, '×') : null)),
          h('button', { class: 'btn small', onclick: () => { b.steps.splice(k + 1, 0, { id: SD.uid(), label: '', lineId: '', pos: {} }); ui.step = k + 1; changed(); } }, '+ Step after this one'),
          step.lineId && lineOf(step.lineId) ? h('p', { class: 'bk-line small' }, h('b', {}, lineOf(step.lineId).who + ': '), lineOf(step.lineId).text) : null,
          h('button', { class: 'linklike small', onclick: async () => { if (await U().modal({ title: 'Remove the blocking of this scene?', body: 'The floor plan and all its steps go away.', buttons: [{ label: 'Cancel', value: false }, { label: 'Remove', value: true, primary: true, danger: true }] })) { delete d.blocking[sc.id]; changed(); } } }, 'Remove blocking'))));
  }

  // ---------------------------------------------------------------------
  // printing
  // ---------------------------------------------------------------------
  function printBlocking(d, sceneId) {
    const { h, printNodes, toast } = U();
    const sc = sceneById(d, sceneId), b = sc && d.blocking[sc.id];
    if (!b) { toast('No blocking for this scene yet.'); return; }
    const names = castIn(d, [sc.id]);
    const lines = sceneLines(d, sc);
    printNodes('print-blocking', [h('h1', {}, 'Blocking — ' + sceneName(d, sc)),
      h('div', { class: 'pbk-grid' }, b.steps.map((st, i) => {
        const ln = lines.find((x) => x.id === st.lineId);
        return h('div', { class: 'pbk-step' }, stageSvg(d, b, names, i, { small: true }), h('p', {}, h('b', {}, (i + 1) + '. '), st.label || ''), ln ? h('p', { class: 'pbk-line' }, `${ln.who}: “${ln.text.slice(0, 90)}”`) : null);
      }))], { title: d.name + ' - blocking ' + sc.number });
  }
  function noteList(d, notes, withWho) {
    const { h } = U();
    return h('ul', { class: 'prh-notes' }, notes.map(({ n, s }) => { const sc = n.sceneId && sceneById(d, n.sceneId); return h('li', {}, n.done ? '✓ ' : '☐ ', withWho ? h('b', {}, n.for + ': ') : null, sc ? h('span', { class: 'prh-sc' }, 'Sc ' + sc.number + ' — ') : null, n.text, s && !withWho ? h('span', { class: 'prh-sc' }, ' (' + niceDay(s.date) + ')') : null); }));
  }
  function printSession(d, s) {
    const { h, printNodes } = U();
    const by = new Map();
    for (const n of s.notes) { if (!by.has(n.for)) by.set(n.for, []); by.get(n.for).push({ n, s }); }
    printNodes('print-rehearsal', [
      h('h1', {}, 'Rehearsal — ' + niceDay(s.date) + (s.time ? ' · ' + s.time : '')),
      h('p', {}, [s.place, s.sceneIds.map((id) => { const sc = sceneById(d, id); return sc ? 'Sc ' + sc.number : ''; }).filter(Boolean).join(', '), castIn(d, s.sceneIds).join(', ')].filter(Boolean).join(' · ')),
      s.goals ? h('p', { class: 'prh-goals' }, s.goals) : null,
      ...[...by.entries()].map(([w, ns]) => [h('h2', {}, w), noteList(d, ns, false)]),
    ].flat(), { title: d.name + ' - ' + (s.date || 'session') });
  }
  function printByPerson(d) {
    const { h, printNodes } = U();
    const by = new Map();
    for (const x of allNotes(d).filter((y) => !ui.open || !y.n.done)) { if (!by.has(x.n.for)) by.set(x.n.for, []); by.get(x.n.for).push(x); }
    printNodes('print-rehearsal', [...by.entries()].filter(([w]) => !ui.who || ui.who === w).map(([w, ns]) => h('section', { class: 'prh-person' }, h('h1', {}, 'Notes for ' + w), noteList(d, ns, false))), { title: d.name + ' - notes' });
  }
})();
