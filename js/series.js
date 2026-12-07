/* Scriptdesk — series bible: a season of episodes, the storylines that run through them,
   each character's arc across the season, and the bible itself (engine, format, tone, future seasons). */
(function () {
  'use strict';
  const SD = (window.SD = window.SD || {});
  SD.KINDS = SD.KINDS || {};
  const COLORS = ['#a8432c', '#0d74ce', '#2f9e66', '#8e44ad', '#d98a00', '#d6409f', '#12a594', '#6e6e78'];
  const STATUS = ['Idea', 'Outline', 'First draft', 'Rewrite', 'Locked', 'Shot'];
  const U = () => SD.ui;
  const scriptOf = (ep) => (ep.scriptId ? U().project.documents.find((d) => d.id === ep.scriptId && d.kind === 'script') : null);

  const K = {
    icon: '📺',
    label: 'Series Bible',
    tabs: [['board', 'Season board'], ['arcs', 'Character arcs'], ['episodes', 'Episodes'], ['room', 'Writers’ room'], ['assign', 'Writers & deadlines'], ['meetings', 'Room notes'], ['threads', 'Running threads'], ['bible', 'The bible']],
    create(project, name) {
      const d = K.normalize({ id: SD.uid(), kind: 'series', name });
      // start from the scripts already in the project
      const scripts = project.documents.filter((x) => x.kind === 'script');
      d.episodes = scripts.length ? scripts.map((s, i) => newEp(i, s.titlePage && s.titlePage.title ? s.titlePage.title.replace(/\n/g, ' ') : s.name, s.id)) : [newEp(0, 'Pilot'), newEp(1, ''), newEp(2, '')];
      d.lines = [newLine(0, 'A story'), newLine(1, 'B story'), newLine(2, 'C story')];
      return d;
    },
    normalize(d) {
      d.episodes = Array.isArray(d.episodes) ? d.episodes : [];
      for (const e of d.episodes) { e.id = e.id || SD.uid(); e.cells = e.cells && typeof e.cells === 'object' ? e.cells : {}; e.status = e.status || 'Idea'; }
      d.lines = Array.isArray(d.lines) ? d.lines : [];
      for (const l of d.lines) { l.id = l.id || SD.uid(); l.color = l.color || COLORS[0]; }
      d.arcs = Array.isArray(d.arcs) ? d.arcs : [];
      for (const a of d.arcs) { a.id = a.id || SD.uid(); a.beats = a.beats && typeof a.beats === 'object' ? a.beats : {}; }
      d.bible = d.bible && typeof d.bible === 'object' ? d.bible : {};
      d.season = d.season || 1;
      if (SD.room) SD.room.normalize(d);
      return d;
    },
    hasContent: (d) => d.episodes.some((e) => e.title || e.logline || Object.values(e.cells).some(Boolean)) || d.arcs.length > 0,
    status(d) {
      const written = d.episodes.filter((e) => scriptOf(e)).length;
      return `Series bible  ·  season ${d.season}  ·  ${d.episodes.length} episodes (${written} with a script)  ·  ${d.lines.length} storylines  ·  ${d.arcs.length} character arcs`;
    },
    navigator(d) {
      return { label: 'Episodes', empty: 'No episodes yet.', items: d.episodes.map((e, i) => ({ text: `${i + 1}. ${e.title || 'Untitled'}`, len: e.status, onclick: () => { const s = scriptOf(e); if (s) U().selectDoc(s.id); else { U().state.kindTab.series = 'episodes'; U().renderView(); } } })) };
    },
    toolbar(d) {
      const { h } = U();
      return [
        h('button', { class: 'btn small', onclick: () => { d.episodes.push(newEp(d.episodes.length, '')); changed(); } }, '+ Episode'),
        h('button', { class: 'btn small', onclick: () => { d.lines.push(newLine(d.lines.length, '')); changed(); } }, '+ Storyline'),
        h('label', { class: 'small', title: 'Which season this board is about' }, 'Season ', h('input', { class: 'input small sr-season', type: 'number', min: 1, value: d.season, onchange: (e) => { d.season = Math.max(1, +e.target.value || 1); changed(); } })),
        h('div', { class: 'tb-group' }, h('button', { class: 'btn ghost small', onclick: () => K.print(d) }, 'Print bible')),
      ];
    },
    render(root, d) {
      const tab = U().tab('series', 'board');
      root.append(['room', 'assign', 'meetings', 'threads'].includes(tab) ? SD.room.render(tab, d) : tab === 'arcs' ? arcs(d) : tab === 'episodes' ? episodes(d) : tab === 'bible' ? bible(d) : board(d));
    },
    print(d) {
      const { h, printNodes, project } = U();
      const b = d.bible;
      const sec = (t, v) => (v ? [h('h2', {}, t), ...String(v).split(/\n{2,}/).map((p) => h('p', {}, p))] : null);
      const w = SD.world && SD.world.current();
      printNodes('print-series', [
        h('h1', {}, (b.title || project.title || d.name) + ' — series bible'),
        b.logline ? h('p', { class: 'ps-logline' }, h('i', {}, b.logline)) : null,
        sec('Format', b.format), sec('Tone', b.tone), sec('The engine — what makes every episode', b.engine),
        w ? [h('h2', {}, 'The world: ' + w.title), w.description ? h('p', {}, w.description) : null] : null,
        d.arcs.length ? [h('h2', {}, 'Characters'), ...d.arcs.map((a) => h('div', { class: 'psr-arc' }, h('h3', {}, a.name), a.who ? h('p', {}, a.who) : null, (a.from || a.to) ? h('p', {}, h('b', {}, 'Season ' + d.season + ': '), [a.from, a.to].filter(Boolean).join(' → ')) : null))] : null,
        h('h2', {}, 'Season ' + d.season),
        ...d.episodes.map((e, i) => h('div', { class: 'psr-ep' }, h('h3', {}, `${i + 1}. ${e.title || 'Untitled'}`), e.logline ? h('p', {}, e.logline) : null,
          h('ul', {}, d.lines.filter((l) => e.cells[l.id]).map((l) => h('li', {}, h('b', {}, (l.name || 'Storyline') + ': '), e.cells[l.id]))))),
        sec('Future seasons', b.future), sec('Why this show, why now', b.why),
      ].flat(Infinity).filter(Boolean), { title: (b.title || project.title || d.name) + ' - series bible' });
    },
  };
  SD.KINDS.series = K;
  function newEp(i, title, scriptId) { return { id: SD.uid(), title: title || '', logline: '', status: scriptId ? 'First draft' : 'Idea', scriptId: scriptId || null, cells: {} }; }
  function newLine(i, name) { return { id: SD.uid(), name: name || '', color: COLORS[i % COLORS.length] }; }
  const changed = () => { U().markDirty(); U().renderView(); };
  const soft = () => { U().markDirty(); U().renderStatusSoon(); };
  const grow = (ta) => { const fit = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight + 2, 400) + 'px'; }; ta.addEventListener('input', fit); setTimeout(fit, 0); return ta; };
  const moveIn = (list, item, by) => { const i = list.indexOf(item), j = i + by; if (j < 0 || j >= list.length) return; list.splice(i, 1); list.splice(j, 0, item); changed(); };

  // ---------- the season board: episodes across, storylines down ----------
  function board(d) {
    const { h, popupMenu } = U();
    // a storyline that disappears for two or more episodes in a row
    const gaps = new Set();
    for (const l of d.lines) {
      const on = d.episodes.map((e) => !!String(e.cells[l.id] || '').trim());
      const first = on.indexOf(true), last = on.lastIndexOf(true);
      for (let i = first + 1; i < last; i++) if (!on[i] && (!on[i - 1] || !on[i + 1])) { gaps.add(l.id + '|' + d.episodes[i].id); if (!on[i - 1]) gaps.add(l.id + '|' + d.episodes[i - 1].id); }
    }
    const noA = d.lines[0] ? d.episodes.filter((e) => !String(e.cells[d.lines[0].id] || '').trim() && Object.values(e.cells).some((v) => String(v || '').trim())) : [];
    const epHead = (e, i) => h('th', { class: 'sr-ep' },
      h('div', { class: 'sr-ep-top' }, h('span', { class: 'sr-ep-no' }, i + 1),
        h('button', { class: 'icon-btn', title: 'Episode options', 'aria-label': 'Episode options', onclick: (ev) => popupMenu(ev.currentTarget, [
          scriptOf(e) ? { label: 'Open the script', run: () => U().selectDoc(e.scriptId) } : { label: 'Write the script…', run: () => writeScript(d, e) },
          { label: 'Move left', run: () => moveIn(d.episodes, e, -1) }, { label: 'Move right', run: () => moveIn(d.episodes, e, 1) },
          '-', { label: 'Delete episode', danger: true, run: () => { d.episodes.splice(d.episodes.indexOf(e), 1); changed(); } }]) }, '⋯')),
      h('input', { class: 'sr-title', value: e.title, placeholder: i === 0 ? 'Pilot' : 'Episode title', oninput: (ev) => { e.title = ev.target.value; soft(); } }),
      scriptOf(e) ? h('button', { class: 'linklike small', onclick: () => U().selectDoc(e.scriptId) }, '🎬 ' + scriptOf(e).name) : h('span', { class: 'muted small' }, e.status));
    return h('div', { class: 'sr' },
      h('p', { class: 'muted small' }, 'Every storyline, episode by episode. Write what each storyline does in each episode — a few words is enough. Gaps show where a storyline disappears for a while.'),
      noA.length ? h('p', { class: 'sec-check' }, '↗ No A story in ' + noA.map((e) => 'episode ' + (d.episodes.indexOf(e) + 1)).join(', ') + '. Every episode usually needs one main storyline.') : null,
      h('div', { class: 'sr-scroll' }, h('table', { class: 'sr-board' },
        h('thead', {}, h('tr', {}, h('th', { class: 'sr-corner' }, 'Storyline'), d.episodes.map(epHead))),
        h('tbody', {}, d.lines.map((l, li) => h('tr', {},
          h('th', { class: 'sr-line', style: `--chip:${l.color}` },
            h('div', { class: 'sr-line-top' }, h('span', { class: 'sr-key' }, String.fromCharCode(65 + li)),
              h('input', { class: 'sr-line-name', value: l.name, placeholder: 'Storyline', oninput: (ev) => { l.name = ev.target.value; soft(); } }),
              h('button', { class: 'icon-btn', 'aria-label': 'Storyline options', onclick: (ev) => popupMenu(ev.currentTarget, [
                ...COLORS.map((c) => ({ label: (l.color === c ? '● ' : '○ ') + 'Colour', run: () => { l.color = c; changed(); }, color: c })),
                '-', { label: 'Move up', run: () => moveIn(d.lines, l, -1) }, { label: 'Move down', run: () => moveIn(d.lines, l, 1) },
                { label: 'Delete storyline', danger: true, run: () => { d.lines.splice(d.lines.indexOf(l), 1); changed(); } }]) }, '⋯'))),
          d.episodes.map((e) => h('td', { class: 'sr-cell' + (gaps.has(l.id + '|' + e.id) ? ' gap' : ''), style: `--chip:${l.color}` },
            grow(h('textarea', { rows: 2, value: e.cells[l.id] || '', placeholder: '…', oninput: (ev) => { if (ev.target.value) e.cells[l.id] = ev.target.value; else delete e.cells[l.id]; soft(); } }))))))))));
  }

  // ---------- character arcs across the season ----------
  function arcs(d) {
    const { h, project } = U();
    const known = new Set(d.arcs.map((a) => a.name.trim().toUpperCase()));
    const cands = project.catalog.filter((c) => c.category === 'character' && !known.has(c.name.trim().toUpperCase()));
    return h('div', { class: 'sr' },
      h('p', { class: 'muted small' }, 'Where each main character starts the season, where they end up, and the step they take in each episode.'),
      h('div', { class: 'row-gap' },
        h('select', { class: 'select small', onchange: (e) => { if (!e.target.value) return; const c = project.catalog.find((x) => x.id === e.target.value); d.arcs.push({ id: SD.uid(), name: c ? c.name : e.target.value, charId: c ? c.id : null, who: '', from: '', to: '', beats: {} }); changed(); } },
          h('option', { value: '' }, '+ Add a character…'), cands.map((c) => h('option', { value: c.id }, c.name))),
        h('button', { class: 'btn ghost small', onclick: async () => { const n = await U().promptText('Character name', ''); if (n && n.trim()) { d.arcs.push({ id: SD.uid(), name: n.trim(), who: '', from: '', to: '', beats: {} }); changed(); } } }, '+ Someone new')),
      d.arcs.length ? h('div', { class: 'sr-scroll' }, h('table', { class: 'sr-board sr-arcs' },
        h('thead', {}, h('tr', {}, h('th', { class: 'sr-corner' }, 'Character'), h('th', {}, 'Starts the season'), d.episodes.map((e, i) => h('th', { class: 'sr-ep' }, h('span', { class: 'sr-ep-no' }, i + 1), ' ', e.title || '')), h('th', {}, 'Ends the season'))),
        h('tbody', {}, d.arcs.map((a) => h('tr', {},
          h('th', { class: 'sr-line' }, h('div', { class: 'sr-line-top' },
            a.charId ? h('button', { class: 'linklike', onclick: () => U().openCatalogItem(a.charId) }, h('b', {}, a.name)) : h('b', {}, a.name),
            h('button', { class: 'chip-x', title: 'Remove', 'aria-label': 'Remove ' + a.name, onclick: () => { d.arcs.splice(d.arcs.indexOf(a), 1); changed(); } }, '×')),
            grow(h('textarea', { class: 'sr-who', rows: 2, value: a.who || '', placeholder: 'Who they are, in a line', oninput: (ev) => { a.who = ev.target.value; soft(); } }))),
          h('td', { class: 'sr-cell end' }, grow(h('textarea', { rows: 2, value: a.from || '', placeholder: 'e.g. refuses the bridge', oninput: (ev) => { a.from = ev.target.value; soft(); } }))),
          d.episodes.map((e) => h('td', { class: 'sr-cell' }, grow(h('textarea', { rows: 2, value: a.beats[e.id] || '', placeholder: '…', oninput: (ev) => { if (ev.target.value) a.beats[e.id] = ev.target.value; else delete a.beats[e.id]; soft(); } })))),
          h('td', { class: 'sr-cell end' }, grow(h('textarea', { rows: 2, value: a.to || '', placeholder: 'e.g. rides it', oninput: (ev) => { a.to = ev.target.value; soft(); } })))))))) : h('p', { class: 'muted' }, 'No characters yet. Add the main characters of the show.'));
  }

  // ---------- episodes ----------
  function episodes(d) {
    const { h, project } = U();
    const scripts = project.documents.filter((x) => x.kind === 'script');
    return h('div', { class: 'sr sr-eps' },
      d.episodes.map((e, i) => {
        const s = scriptOf(e);
        let info = null;
        if (s) {
          const st = (SD.ui.characterStats ? SD.ui.characterStats(s) : []).filter((c) => c.speeches).slice(0, 6).map((c) => c.name);
          const pages = SD.paginate ? SD.paginate(s, {}).count : 0;
          info = h('div', { class: 'muted small' }, `${SD.getScenes(s).length} scenes · ${pages} pages` + (st.length ? ' · ' + st.join(', ') : ''));
        }
        return h('section', { class: 'chart-card sr-epcard' },
          h('div', { class: 'sr-ep-row' }, h('span', { class: 'sr-ep-no big' }, i + 1),
            h('input', { class: 'item-name sr-ep-title', value: e.title, placeholder: i === 0 ? 'Pilot' : 'Episode title', oninput: (ev) => { e.title = ev.target.value; soft(); } }),
            h('select', { class: 'select small', onchange: (ev) => { e.status = ev.target.value; soft(); } }, STATUS.map((x) => h('option', { value: x, selected: e.status === x }, x)))),
          grow(h('textarea', { class: 'input', rows: 2, value: e.logline || '', placeholder: 'What happens in this episode, in a sentence or two', oninput: (ev) => { e.logline = ev.target.value; soft(); } })),
          h('div', { class: 'row-gap' },
            h('select', { class: 'select small', onchange: (ev) => { e.scriptId = ev.target.value || null; changed(); } }, h('option', { value: '' }, '— No script yet —'), scripts.map((x) => h('option', { value: x.id, selected: x.id === e.scriptId }, '🎬 ' + x.name))),
            s ? h('button', { class: 'btn small', onclick: () => U().selectDoc(s.id) }, 'Open script') : h('button', { class: 'btn small', onclick: () => writeScript(d, e) }, '+ Write it'),
            d.bible.pilot === e.id || (i === 0 && !d.bible.pilot) ? h('span', { class: 'chip' }, 'Pilot') : null),
          info,
          d.lines.some((l) => e.cells[l.id]) ? h('ul', { class: 'sr-ep-lines' }, d.lines.filter((l) => e.cells[l.id]).map((l) => h('li', { style: `--chip:${l.color}` }, h('b', {}, (l.name || 'Storyline') + ': '), e.cells[l.id]))) : null);
      }),
      h('button', { class: 'btn small', onclick: () => { d.episodes.push(newEp(d.episodes.length, '')); changed(); } }, '+ Episode'));
  }
  function writeScript(d, e) {
    const p = U().project;
    const s = SD.newScript('teleplay', e.title || 'Episode ' + (d.episodes.indexOf(e) + 1));
    s.titlePage.title = e.title || s.name;
    p.documents.push(s);
    e.scriptId = s.id;
    if (e.status === 'Idea') e.status = 'First draft';
    U().markDirty(); U().renderDocList(); U().selectDoc(s.id);
  }

  // ---------- the bible ----------
  function bible(d) {
    const { h, project } = U();
    const b = d.bible;
    const w = SD.world && SD.world.current();
    const field = (key, label, help, rows) => h('div', { class: 'ffield wide' }, h('label', { class: 'lbl' }, label),
      rows ? grow(h('textarea', { class: 'input', rows, value: b[key] || '', oninput: (e) => { b[key] = e.target.value; soft(); } })) : h('input', { class: 'input', value: b[key] || '', oninput: (e) => { b[key] = e.target.value; soft(); } }),
      help ? h('div', { class: 'help-text' }, help) : null);
    return h('div', { class: 'sr sr-bible' },
      h('p', { class: 'muted small' }, 'The document you pitch a series with. Together with the season board and the arcs, “Print bible” makes the whole thing.'),
      h('div', { class: 'fgrid' },
        field('title', 'Title of the show', null),
        field('logline', 'The show in one or two sentences', null, 2),
        field('engine', 'The engine — what makes a new episode every week', 'A hospital gets new patients; a ferry gets new passengers; a detective gets new cases. What brings new trouble to your characters, again and again?', 3),
        field('format', 'Format', 'e.g. 8 × 45 minutes, single camera drama; or 22 × 22 minutes, multi-camera sitcom.', 2),
        field('tone', 'Tone & style', 'Funny, sad, both? What does it look and sound like? Comparable shows.', 3),
        h('div', { class: 'ffield wide' }, h('label', { class: 'lbl' }, 'Pilot'), h('select', { class: 'select', onchange: (e) => { b.pilot = e.target.value; soft(); } }, d.episodes.map((e, i) => h('option', { value: e.id, selected: (b.pilot || (d.episodes[0] || {}).id) === e.id }, `${i + 1}. ${e.title || 'Untitled'}`)))),
        field('future', 'Future seasons', 'Where could the show go after this season? One paragraph per season.', 4),
        field('why', 'Why this show, why now', null, 3)),
      w ? h('p', { class: 'small' }, '🌍 Set in the world “' + w.title + '”, which is printed with the bible. ', h('button', { class: 'linklike', onclick: () => SD.worldUI.open() }, 'Open the world')) : h('p', { class: 'muted small' }, 'Tip: connect a world (🌍 in the sidebar) — the characters, places and history every episode shares.'));
  }
})();
