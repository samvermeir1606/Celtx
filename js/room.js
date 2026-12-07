/* Scriptdesk — the writers' room, as extra tabs of the series bible: breaking an episode on cards act by act,
   pitches with votes, who writes which episode and when it is due, notes of room meetings, and running
   threads (mysteries, set-ups, running gags) across the season. Data lives on the series document (d.room). */
(function () {
  'use strict';
  const SD = (window.SD = window.SD || {});
  const U = () => SD.ui;
  const ACTS = { drama: ['Teaser', 'Act One', 'Act Two', 'Act Three', 'Act Four', 'Tag'], comedy: ['Cold open', 'Act One', 'Act Two', 'Tag'], short: ['Beginning', 'Middle', 'End'] };
  const STAGES = [['story', 'Story area'], ['outline', 'Outline'], ['draft', 'First draft'], ['polish', 'Polish']];
  const KINDS = ['Mystery', 'Set-up & payoff', 'Relationship', 'Running gag', 'Secret', 'Theme'];
  const WCOL = ['#0d74ce', '#2f9e66', '#a8432c', '#8e44ad', '#d98a00', '#d6409f', '#12a594', '#6e6e78'];
  const ui = { drag: null, meeting: null };
  const ME_KEY = 'scriptdesk-room-me';
  const me = () => { try { return localStorage.getItem(ME_KEY) || ''; } catch (e) { return ''; } };
  const setMe = (v) => { try { localStorage.setItem(ME_KEY, v); } catch (e) { /* private mode */ } };
  const today = () => { const t = new Date(); return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0'); };
  const changed = () => { U().markDirty(); U().renderView(); };
  const soft = () => { U().markDirty(); U().renderStatusSoon(); };
  const grow = (ta) => { const fit = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight + 2, 360) + 'px'; }; ta.addEventListener('input', fit); setTimeout(fit, 0); return ta; };
  const epName = (d, e) => `${d.episodes.indexOf(e) + 1}. ${e.title || 'Untitled'}`;

  function normalize(d) {
    const r = (d.room = d.room && typeof d.room === 'object' ? d.room : {});
    r.pitches = Array.isArray(r.pitches) ? r.pitches : [];
    for (const p of r.pitches) { p.id = p.id || SD.uid(); p.votes = Array.isArray(p.votes) ? p.votes : []; p.text = p.text || ''; }
    r.writers = Array.isArray(r.writers) ? r.writers : [];
    r.writers.forEach((w, i) => { w.id = w.id || SD.uid(); w.name = w.name || ''; w.color = w.color || WCOL[i % WCOL.length]; });
    r.meetings = Array.isArray(r.meetings) ? r.meetings : [];
    for (const m of r.meetings) { m.id = m.id || SD.uid(); m.present = Array.isArray(m.present) ? m.present : []; m.todos = Array.isArray(m.todos) ? m.todos : []; for (const t of m.todos) t.id = t.id || SD.uid(); }
    r.threads = Array.isArray(r.threads) ? r.threads : [];
    for (const t of r.threads) { t.id = t.id || SD.uid(); t.beats = t.beats && typeof t.beats === 'object' ? t.beats : {}; t.kind = t.kind || KINDS[0]; }
    for (const e of d.episodes) {
      e.room = e.room && typeof e.room === 'object' ? e.room : {};
      e.room.acts = Array.isArray(e.room.acts) && e.room.acts.length ? e.room.acts : ACTS[/sitcom|comedy|22/i.test((d.bible && d.bible.format) || '') ? 'comedy' : 'drama'].slice();
      e.room.cards = Array.isArray(e.room.cards) ? e.room.cards : [];
      for (const c of e.room.cards) { c.id = c.id || SD.uid(); c.act = Math.max(0, Math.min(e.room.acts.length - 1, +c.act || 0)); }
      e.due = e.due && typeof e.due === 'object' ? e.due : {};
    }
    if (!r.epId || !d.episodes.some((e) => e.id === r.epId)) r.epId = (d.episodes[0] || {}).id || '';
    return r;
  }
  const writerOf = (d, id) => d.room.writers.find((w) => w.id === id) || null;

  // ---------------------------------------------------------------------
  // the room board: one episode broken into acts, cards per beat, pitches on the side
  // ---------------------------------------------------------------------
  function board(d) {
    const { h, popupMenu, promptText } = U();
    const R = d.room;
    const e = d.episodes.find((x) => x.id === R.epId);
    if (!e) return h('p', { class: 'muted' }, 'Add an episode first.');
    const E = e.room;
    const lineOf = (id) => d.lines.find((l) => l.id === id) || null;
    const cardEl = (c) => {
      const l = lineOf(c.line);
      const card = h('div', { class: 'rm-card', draggable: 'true', style: l ? `--chip:${l.color}` : '', dataset: { card: c.id },
        ondragstart: (ev) => { ui.drag = { type: 'card', id: c.id }; ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', c.id); card.classList.add('dragging'); },
        ondragend: () => card.classList.remove('dragging') },
        h('div', { class: 'rm-card-top' },
          h('select', { class: 'rm-line', title: 'Storyline', onchange: (ev) => { c.line = ev.target.value; changed(); } }, h('option', { value: '' }, '—'), d.lines.map((x, i) => h('option', { value: x.id, selected: x.id === c.line }, (x.name || String.fromCharCode(65 + i) + ' story').slice(0, 18)))),
          h('button', { class: 'icon-btn', 'aria-label': 'Card options', onclick: (ev) => popupMenu(ev.currentTarget, [
            ...E.acts.map((a, i) => (i === c.act ? null : { label: 'Move to ' + a, run: () => { c.act = i; changed(); } })),
            { label: 'Move up', run: () => move(E.cards, c, -1) }, { label: 'Move down', run: () => move(E.cards, c, 1) },
            { label: 'Back to the pitches', run: () => { E.cards = E.cards.filter((x) => x !== c); R.pitches.push({ id: SD.uid(), text: c.text, by: c.by || '', votes: [], from: e.id }); changed(); } },
            '-', { label: 'Delete card', danger: true, run: () => { E.cards = E.cards.filter((x) => x !== c); changed(); } }]) }, '⋯')),
        grow(h('textarea', { class: 'rm-text', rows: 2, value: c.text, placeholder: 'What happens', oninput: (ev) => { c.text = ev.target.value; soft(); } })),
        h('input', { class: 'rm-where', value: c.where || '', placeholder: 'Where (INT. FERRY – NIGHT)', oninput: (ev) => { c.where = ev.target.value; soft(); } }),
        c.by ? h('div', { class: 'rm-by muted' }, 'pitched by ' + c.by) : null);
      return card;
    };
    const dropZone = (el, onDrop) => {
      el.addEventListener('dragover', (ev) => { if (!ui.drag) return; ev.preventDefault(); el.classList.add('over'); });
      el.addEventListener('dragleave', () => el.classList.remove('over'));
      el.addEventListener('drop', (ev) => { ev.preventDefault(); el.classList.remove('over'); if (ui.drag) onDrop(ev); ui.drag = null; });
      return el;
    };
    const beforeCard = (ev, list) => { const t = ev.target.closest('.rm-card'); return t ? list.findIndex((x) => x.id === t.dataset.card) : -1; };
    const col = (a, i) => {
      const cards = E.cards.filter((c) => c.act === i);
      const body = h('div', { class: 'rm-col-body' }, cards.map(cardEl),
        h('button', { class: 'rm-add', onclick: () => { E.cards.push({ id: SD.uid(), act: i, text: '', line: (d.lines[0] || {}).id || '', by: me() }); changed(); setTimeout(() => { const all = document.querySelectorAll(`.rm-col[data-act="${i}"] .rm-text`); if (all.length) all[all.length - 1].focus(); }, 30); } }, '+ Card'));
      return dropZone(h('section', { class: 'rm-col', dataset: { act: i } },
        h('div', { class: 'rm-col-head' },
          h('input', { class: 'rm-act', value: a, oninput: (ev) => { E.acts[i] = ev.target.value; soft(); } }),
          h('span', { class: 'muted small' }, cards.length),
          h('button', { class: 'icon-btn', 'aria-label': 'Act options', onclick: (ev) => popupMenu(ev.currentTarget, [
            { label: 'Add an act after this one', run: () => { E.acts.splice(i + 1, 0, 'New act'); E.cards.forEach((c) => { if (c.act > i) c.act++; }); changed(); } },
            E.acts.length > 1 ? { label: 'Delete this act (cards go to the one before)', danger: true, run: () => { E.acts.splice(i, 1); E.cards.forEach((c) => { if (c.act >= i && c.act > 0) c.act--; }); changed(); } } : null]) }, '⋯')),
        body), (ev) => {
        if (ui.drag.type === 'card') {
          const c = E.cards.find((x) => x.id === ui.drag.id); if (!c) return;
          E.cards.splice(E.cards.indexOf(c), 1); c.act = i;
          const at = beforeCard(ev, E.cards); E.cards.splice(at < 0 ? E.cards.length : at, 0, c);
        } else if (ui.drag.type === 'pitch') {
          const p = R.pitches.find((x) => x.id === ui.drag.id); if (!p) return;
          R.pitches = R.pitches.filter((x) => x !== p);
          const c = { id: SD.uid(), act: i, text: p.text, line: (d.lines[0] || {}).id || '', by: p.by || '' };
          const at = beforeCard(ev, E.cards); E.cards.splice(at < 0 ? E.cards.length : at, 0, c);
        }
        changed();
      });
    };
    // pitches, most votes first
    const who = me();
    const pitches = R.pitches.slice().sort((a, b) => b.votes.length - a.votes.length);
    const pitchInp = h('textarea', { class: 'input small', rows: 2, placeholder: 'Pitch an idea… (Enter to add)', onkeydown: (ev) => { if (ev.key === 'Enter' && !ev.shiftKey && pitchInp.value.trim()) { ev.preventDefault(); R.pitches.push({ id: SD.uid(), text: pitchInp.value.trim(), by: who, votes: [] }); changed(); setTimeout(() => { const x = document.querySelector('.rm-pitches textarea.input'); if (x) x.focus(); }, 30); } } });
    const pitchCol = dropZone(h('aside', { class: 'rm-pitches' },
      h('div', { class: 'rm-col-head' }, h('b', {}, '💡 Pitches'), h('span', { class: 'muted small' }, R.pitches.length)),
      h('label', { class: 'small rm-me' }, 'You are ', h('input', { class: 'input small', value: who, placeholder: 'your name', onchange: (ev) => { setMe(ev.target.value.trim()); changed(); } })),
      pitchInp,
      pitches.map((p) => h('div', { class: 'rm-pitch', draggable: 'true', ondragstart: (ev) => { ui.drag = { type: 'pitch', id: p.id }; ev.dataTransfer.setData('text/plain', p.id); } },
        h('div', {}, p.text),
        h('div', { class: 'rm-pitch-foot' },
          h('button', { class: 'rm-vote' + (who && p.votes.includes(who) ? ' on' : ''), title: who ? (p.votes.length ? 'Votes: ' + p.votes.join(', ') : 'Vote for this') : 'Fill in your name to vote', onclick: () => { if (!who) { U().toast('Fill in your name first (You are …).'); return; } p.votes = p.votes.includes(who) ? p.votes.filter((x) => x !== who) : [...p.votes, who]; changed(); } }, '👍 ' + p.votes.length),
          p.by ? h('span', { class: 'muted small' }, p.by) : null,
          h('button', { class: 'btn ghost small push-right', title: 'Put it on the board of this episode', onclick: () => { R.pitches = R.pitches.filter((x) => x !== p); E.cards.push({ id: SD.uid(), act: 0, text: p.text, line: (d.lines[0] || {}).id || '', by: p.by || '' }); changed(); } }, '→ board'),
          h('button', { class: 'icon-btn', 'aria-label': 'Delete pitch', onclick: () => { R.pitches = R.pitches.filter((x) => x !== p); changed(); } }, '×'))))), (ev) => {
      if (ui.drag.type !== 'card') return;
      const c = E.cards.find((x) => x.id === ui.drag.id); if (!c) return;
      E.cards = E.cards.filter((x) => x !== c);
      R.pitches.push({ id: SD.uid(), text: c.text, by: c.by || '', votes: [] });
      changed();
    });
    // what the season board says this episode is about, and which storylines have no cards yet
    const cells = d.lines.filter((l) => String(e.cells[l.id] || '').trim());
    const missing = cells.filter((l) => !E.cards.some((c) => c.line === l.id));
    const counts = d.lines.map((l, i) => [l, i, E.cards.filter((c) => c.line === l.id).length]).filter((x) => x[2]);
    return h('div', { class: 'sr rm' },
      h('div', { class: 'rm-eps' }, d.episodes.map((x) => h('button', { class: 'pp-chip' + (x.id === e.id ? ' on' : ''), onclick: () => { R.epId = x.id; changed(); } }, epName(d, x) + (x.room && x.room.cards && x.room.cards.length ? ` · ${x.room.cards.length}` : '')))),
      cells.length ? h('div', { class: 'rm-season small' }, h('b', {}, 'On the season board: '), cells.map((l) => h('span', { class: 'rm-cell', style: `--chip:${l.color}` }, (l.name || 'Storyline') + ': ' + e.cells[l.id]))) : null,
      h('div', { class: 'row-gap small' },
        counts.length ? counts.map(([l, i, n]) => h('span', { class: 'rh-chip', style: `--c:${l.color}` }, `${l.name || String.fromCharCode(65 + i) + ' story'}: ${n}`)) : h('span', { class: 'muted' }, 'Break the episode: a card for every beat, in the act where it happens. Colour cards by storyline.'),
        missing.length ? h('span', { class: 'pp-warn' }, '↗ No cards yet for ' + missing.map((l) => l.name || 'a storyline').join(', ')) : null,
        h('span', { class: 'push-right row-gap' },
          h('select', { class: 'select small', title: 'Act structure', onchange: (ev) => { if (!ev.target.value) return; E.acts = ACTS[ev.target.value].slice(); E.cards.forEach((c) => { c.act = Math.min(c.act, E.acts.length - 1); }); changed(); } },
            h('option', { value: '' }, 'Structure…'), h('option', { value: 'drama' }, 'Drama: teaser, 4 acts, tag'), h('option', { value: 'comedy' }, 'Comedy: cold open, 2 acts, tag'), h('option', { value: 'short' }, 'Three parts')),
          h('button', { class: 'btn small', title: 'Make scene headings with these beats in the episode’s script', onclick: () => toScript(d, e) }, '🎬 Write up as a scene outline'),
          h('button', { class: 'btn ghost small', onclick: () => printBoard(d, e) }, 'Print'))),
      h('div', { class: 'rm-board' }, h('div', { class: 'rm-cols' }, E.acts.map(col)), pitchCol));
  }
  const move = (list, item, by) => { const i = list.indexOf(item), j = i + by; if (j < 0 || j >= list.length) return; list.splice(i, 1); list.splice(j, 0, item); changed(); };

  async function toScript(d, e) {
    const u = U();
    const E = e.room;
    if (!E.cards.length) { u.toast('Put some cards on the board first.'); return; }
    let s = e.scriptId && u.project.documents.find((x) => x.id === e.scriptId && x.kind === 'script');
    const hasScenes = s && SD.getScenes(s).length;
    if (hasScenes) {
      const ok = await u.modal({ title: 'Add the outline to the script?', body: `“${s.name}” already has scenes. The outline is added at the end, as scene headings with the beats as their synopsis.`, buttons: [{ label: 'Cancel', value: false }, { label: 'Add at the end', value: true, primary: true }] });
      if (!ok) return;
    }
    if (!s) {
      s = SD.newScript('teleplay', e.title || 'Episode ' + (d.episodes.indexOf(e) + 1));
      s.titlePage.title = e.title || s.name;
      s.elements = [];
      u.project.documents.push(s);
      e.scriptId = s.id;
      if (e.status === 'Idea') e.status = 'Outline';
    }
    u.syncEditor();
    const types = (SD.SCRIPT_TYPES[s.scriptType] || {}).elements || [];
    const st = (SD.SCRIPT_TYPES[s.scriptType] || {}).sceneType || 'scene';
    const els = [];
    E.acts.forEach((a, i) => {
      const cards = E.cards.filter((c) => c.act === i);
      if (!cards.length) return;
      if (types.includes('act')) els.push({ id: SD.uid(), type: 'act', text: a.toUpperCase() });
      for (const c of cards) {
        els.push({ id: SD.uid(), type: st, text: (c.where || 'INT. LOCATION - DAY').toUpperCase(), synopsis: c.text });
        els.push({ id: SD.uid(), type: 'action', text: '' });
      }
    });
    if (s.elements.length === 1 && !(s.elements[0].text || '').trim()) s.elements = [];
    s.elements.push(...els);
    u.markDirty(); u.renderDocList();
    u.toast(`${E.cards.length} scenes added to “${s.name}”, with the beats as synopses.`);
    u.selectDoc(s.id);
  }

  // ---------------------------------------------------------------------
  // writers & deadlines
  // ---------------------------------------------------------------------
  function assign(d) {
    const { h } = U();
    const R = d.room;
    const t = today();
    const late = [];
    const rows = d.episodes.map((e, i) => {
      const w = writerOf(d, e.writer);
      const cells = STAGES.map(([k]) => {
        const v = e.due[k] || '';
        const isLate = v && v < t && !e.done?.[k];
        if (isLate) late.push(`${epName(d, e)}: ${STAGES.find((x) => x[0] === k)[1].toLowerCase()} was due ${SD.pp.niceDate(v)}`);
        return h('td', { class: 'rm-due' + (isLate ? ' late' : e.done && e.done[k] ? ' done' : '') },
          h('input', { type: 'date', class: 'input small', value: v, onchange: (ev) => { e.due[k] = ev.target.value; changed(); } }),
          v ? h('label', { class: 'check small', title: 'Handed in' }, h('input', { type: 'checkbox', checked: !!(e.done && e.done[k]), onchange: (ev) => { e.done = Object.assign({}, e.done, { [k]: ev.target.checked }); changed(); } }), ' in') : null);
      });
      return h('tr', {},
        h('td', {}, h('b', {}, i + 1 + '. '), e.title || 'Untitled'),
        h('td', {}, h('select', { class: 'select small', style: w ? `border-left:4px solid ${w.color}` : '', onchange: (ev) => { e.writer = ev.target.value; changed(); } }, h('option', { value: '' }, '— nobody yet —'), R.writers.map((x) => h('option', { value: x.id, selected: x.id === e.writer }, x.name || 'Unnamed')))),
        h('td', { class: 'muted small' }, e.status),
        ...cells);
    });
    const load = R.writers.map((w) => [w, d.episodes.filter((e) => e.writer === w.id)]);
    return h('div', { class: 'sr rm-assign' },
      h('section', { class: 'pp-card' },
        h('h3', {}, 'Writers'),
        h('div', { class: 'row-gap' },
          R.writers.map((w) => h('span', { class: 'rh-chip', style: `--c:${w.color}` },
            h('input', { class: 'rm-wname', value: w.name, placeholder: 'Name', oninput: (ev) => { w.name = ev.target.value; soft(); } }),
            h('span', { class: 'muted small' }, ` ${d.episodes.filter((e) => e.writer === w.id).length} ep`),
            h('button', { class: 'chip-x', 'aria-label': 'Remove ' + w.name, onclick: () => { R.writers = R.writers.filter((x) => x !== w); d.episodes.forEach((e) => { if (e.writer === w.id) e.writer = ''; }); changed(); } }, '×'))),
          h('button', { class: 'btn small', onclick: () => { R.writers.push({ id: SD.uid(), name: me() && !R.writers.some((x) => x.name === me()) ? me() : '', color: WCOL[R.writers.length % WCOL.length] }); changed(); } }, '+ Writer'))),
      late.length ? h('div', { class: 'sec-check' }, h('b', {}, 'Late: '), late.join(' · ')) : null,
      h('div', { class: 'sr-scroll' }, h('table', { class: 'report rm-table' },
        h('thead', {}, h('tr', {}, ['Episode', 'Written by', 'Stage', ...STAGES.map((x) => x[1] + ' due')].map((x) => h('th', {}, x)))),
        h('tbody', {}, rows))),
      load.some(([, eps]) => eps.length > 1) ? h('p', { class: 'muted small' }, load.filter(([, eps]) => eps.length).map(([w, eps]) => `${w.name || 'Unnamed'}: ${eps.map((e) => d.episodes.indexOf(e) + 1).join(', ')}`).join(' · ')) : null,
      h('div', { class: 'row-gap' }, h('button', { class: 'btn ghost small', onclick: () => deadlinesIcs(d) }, '📅 Deadlines (.ics)')));
  }
  function deadlinesIcs(d) {
    const { download, safeName } = U();
    const esc = (s) => String(s).replace(/[\\;,]/g, (m) => '\\' + m).replace(/\n/g, '\\n');
    const ev = [];
    for (const e of d.episodes) for (const [k, l] of STAGES) {
      const v = e.due[k]; if (!v) continue;
      const w = writerOf(d, e.writer);
      ev.push('BEGIN:VEVENT', 'UID:' + e.id + '-' + k + '@scriptdesk', 'DTSTAMP:' + new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z', 'DTSTART;VALUE=DATE:' + v.replace(/-/g, ''), 'SUMMARY:' + esc(`${l} due — ${epName(d, e)}` + (w ? ` (${w.name})` : '')), 'END:VEVENT');
    }
    if (!ev.length) { U().toast('No deadlines set yet.'); return; }
    download(safeName(d.name + ' - deadlines') + '.ics', ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Scriptdesk//Writers room//EN', ...ev, 'END:VCALENDAR'].join('\r\n'), 'text/calendar');
  }

  // ---------------------------------------------------------------------
  // room notes: meetings, decisions, to-dos
  // ---------------------------------------------------------------------
  function meetings(d) {
    const { h, modal } = U();
    const R = d.room;
    const names = R.writers.map((w) => w.name).filter(Boolean);
    const open = R.meetings.flatMap((m) => m.todos.filter((t) => !t.done).map((t) => ({ t, m })));
    const list = R.meetings.slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    const todoRow = (m, t) => h('div', { class: 'rh-note' + (t.done ? ' done' : '') },
      h('input', { type: 'checkbox', checked: !!t.done, onchange: (ev) => { t.done = ev.target.checked; changed(); } }),
      h('select', { class: 'select small rh-for', onchange: (ev) => { t.who = ev.target.value; soft(); } }, h('option', { value: '' }, 'Whoever'), names.map((n) => h('option', { value: n, selected: n === t.who }, n))),
      h('input', { class: 'input small', value: t.text, oninput: (ev) => { t.text = ev.target.value; soft(); } }),
      h('button', { class: 'icon-btn', 'aria-label': 'Delete', onclick: () => { m.todos = m.todos.filter((x) => x !== t); changed(); } }, '×'));
    const field = (m, key, ph) => grow(h('textarea', { class: 'input', rows: 2, value: m[key] || '', placeholder: ph, oninput: (ev) => { m[key] = ev.target.value; soft(); } }));
    return h('div', { class: 'sr rm-meet' },
      h('div', { class: 'row-gap' },
        h('button', { class: 'btn small primary', onclick: () => { R.meetings.push({ id: SD.uid(), date: today(), present: [], agenda: '', notes: '', decisions: '', todos: [] }); changed(); } }, '+ Room meeting'),
        open.length ? h('span', { class: 'small' }, h('b', {}, `${open.length} open to-do${open.length === 1 ? '' : 's'}: `), open.slice(0, 5).map(({ t }) => (t.who ? t.who + ': ' : '') + t.text).join(' · ') + (open.length > 5 ? ' …' : '')) : null),
      list.length ? list.map((m) => h('section', { class: 'pp-card' },
        h('div', { class: 'pp-card-head' },
          h('input', { type: 'date', class: 'input small', value: m.date || '', onchange: (ev) => { m.date = ev.target.value; changed(); } }),
          h('span', { class: 'row-gap small' }, names.map((n) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: m.present.includes(n), onchange: (ev) => { m.present = ev.target.checked ? [...m.present, n] : m.present.filter((x) => x !== n); soft(); } }), ' ' + n))),
          h('button', { class: 'icon-btn push-right', 'aria-label': 'Delete meeting', onclick: async () => { if (await modal({ title: 'Delete this meeting?', body: 'Its notes and to-dos go with it.', buttons: [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, primary: true, danger: true }] })) { R.meetings = R.meetings.filter((x) => x !== m); changed(); } } }, '🗑')),
        h('div', { class: 'rm-meet-grid' },
          h('div', {}, h('label', { class: 'lbl' }, 'Agenda'), field(m, 'agenda', 'Break episode 3; fix the midpoint of the B story…')),
          h('div', {}, h('label', { class: 'lbl' }, 'Notes'), field(m, 'notes', 'What was said')),
          h('div', {}, h('label', { class: 'lbl' }, 'Decided'), field(m, 'decisions', 'What the room agreed — so nobody re-argues it next week'))),
        h('label', { class: 'lbl' }, 'To do'),
        m.todos.map((t) => todoRow(m, t)),
        h('input', { class: 'input small', placeholder: '+ A to-do (Enter)', onkeydown: (ev) => { if (ev.key === 'Enter' && ev.target.value.trim()) { m.todos.push({ id: SD.uid(), text: ev.target.value.trim(), who: '', done: false }); changed(); } } })))
        : h('p', { class: 'muted' }, 'Keep the notes of each room meeting here: who was there, what was decided, and who does what next.'));
  }

  // ---------------------------------------------------------------------
  // running threads across the season
  // ---------------------------------------------------------------------
  function threads(d) {
    const { h, popupMenu, promptText } = U();
    const R = d.room;
    const warn = [];
    for (const t of R.threads) {
      const on = d.episodes.map((e) => !!String(t.beats[e.id] || '').trim());
      const first = on.indexOf(true), last = on.lastIndexOf(true);
      if (first < 0) continue;
      if (!t.payoff && (t.kind === 'Mystery' || t.kind === 'Set-up & payoff' || t.kind === 'Secret')) warn.push(`“${t.name}” is never paid off this season — on purpose?`);
      let gap = 0;
      for (let i = first; i <= last; i++) { if (!on[i]) gap++; else { if (gap >= 3) warn.push(`“${t.name}” disappears for ${gap} episodes.`); gap = 0; } }
    }
    return h('div', { class: 'sr' },
      h('p', { class: 'muted small' }, 'Threads that run through the season: a mystery the audience follows, a set-up paid off later, a secret, a running gag. Write what each episode does with it; mark where it pays off.'),
      warn.length ? h('ul', { class: 'sec-check' }, warn.map((w) => h('li', {}, '↗ ' + w))) : null,
      h('div', { class: 'row-gap' }, h('button', { class: 'btn small', onclick: async () => { const n = await promptText('Name of the thread', ''); if (n && n.trim()) { R.threads.push({ id: SD.uid(), name: n.trim(), kind: KINDS[0], beats: {}, payoff: '' }); changed(); } } }, '+ Thread')),
      R.threads.length ? h('div', { class: 'sr-scroll' }, h('table', { class: 'sr-board sr-arcs' },
        h('thead', {}, h('tr', {}, h('th', { class: 'sr-corner' }, 'Thread'), d.episodes.map((e, i) => h('th', { class: 'sr-ep' }, h('span', { class: 'sr-ep-no' }, i + 1), ' ', e.title || '')))),
        h('tbody', {}, R.threads.map((t) => h('tr', {},
          h('th', { class: 'sr-line' }, h('div', { class: 'sr-line-top' },
            h('input', { class: 'sr-line-name', value: t.name, oninput: (ev) => { t.name = ev.target.value; soft(); } }),
            h('button', { class: 'icon-btn', 'aria-label': 'Thread options', onclick: (ev) => popupMenu(ev.currentTarget, [
              { label: 'Move up', run: () => move(R.threads, t, -1) }, { label: 'Move down', run: () => move(R.threads, t, 1) },
              '-', { label: 'Delete thread', danger: true, run: () => { R.threads = R.threads.filter((x) => x !== t); changed(); } }]) }, '⋯')),
            h('select', { class: 'select small', onchange: (ev) => { t.kind = ev.target.value; changed(); } }, KINDS.map((k) => h('option', { value: k, selected: k === t.kind }, k))),
            h('select', { class: 'select small', title: 'Where it pays off', onchange: (ev) => { t.payoff = ev.target.value; changed(); } }, h('option', { value: '' }, 'No payoff yet'), d.episodes.map((e, i) => h('option', { value: e.id, selected: e.id === t.payoff }, 'Pays off in ' + (i + 1))))),
          d.episodes.map((e) => h('td', { class: 'sr-cell' + (t.payoff === e.id ? ' payoff' : '') }, grow(h('textarea', { rows: 2, value: t.beats[e.id] || '', placeholder: t.payoff === e.id ? 'The payoff' : '…', oninput: (ev) => { if (ev.target.value) t.beats[e.id] = ev.target.value; else delete t.beats[e.id]; soft(); } }))))))))) : null);
  }

  function printBoard(d, e) {
    const { h, printNodes } = U();
    const lineOf = (id) => d.lines.find((l) => l.id === id) || null;
    printNodes('print-room', [h('h1', {}, epName(d, e) + ' — the board'),
      h('div', { class: 'prm-cols' }, e.room.acts.map((a, i) => h('div', { class: 'prm-col' }, h('h2', {}, a),
        e.room.cards.filter((c) => c.act === i).map((c) => { const l = lineOf(c.line); return h('div', { class: 'prm-card', style: l ? `border-left-color:${l.color}` : '' }, l ? h('b', {}, (l.name || String.fromCharCode(65 + d.lines.indexOf(l))) + ': ') : null, c.text, c.where ? h('div', { class: 'prm-where' }, c.where) : null); }))))],
    { title: d.name + ' - ' + (e.title || 'episode') + ' board', landscape: true });
  }

  SD.room = {
    TABS: [['room', 'Writers’ room'], ['assign', 'Writers & deadlines'], ['meetings', 'Room notes'], ['threads', 'Running threads']],
    normalize,
    render(tab, d) { normalize(d); return tab === 'assign' ? assign(d) : tab === 'meetings' ? meetings(d) : tab === 'threads' ? threads(d) : board(d); },
  };
})();
