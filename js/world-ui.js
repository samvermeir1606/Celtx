/* Scriptdesk — the world editor: a page list, wiki pages with info boxes, a home page, a timeline, canon facts and a graph */
(function () {
  'use strict';
  const SD = (window.SD = window.SD || {});
  const W = SD.world;
  const v = { tab: 'home', pageId: null, q: '', closed: {} };
  const ui = () => SD.ui;
  const ago = (iso) => {
    if (!iso) return '';
    const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
    return s < 60 ? 'just now' : s < 3600 ? Math.round(s / 60) + ' min ago' : s < 86400 ? Math.round(s / 3600) + ' h ago' : s < 86400 * 30 ? Math.round(s / 86400) + ' days ago' : new Date(iso).toLocaleDateString();
  };
  const pageLabel = (p) => p.name || 'Untitled ' + SD.worldType(p.type).one.toLowerCase();
  const rerender = () => ui().renderView();

  const UI = (SD.worldUI = {});
  UI.open = (pageId) => {
    const st = ui().state;
    v.tab = pageId ? 'page' : 'home';
    v.pageId = pageId || null;
    if (st.docId !== '__world') ui().selectDoc('__world'); else rerender();
  };
  UI.tab = (t) => { v.tab = t; v.pageId = null; rerender(); };
  UI.newPage = async (type, name) => {
    const w = W.current();
    if (!w) return null;
    const t = SD.worldType(type);
    const n = name != null ? name : await ui().promptText('New ' + t.one.toLowerCase(), '');
    if (n == null) return null;
    const p = W.newPage(w, type, n.trim());
    UI.open(p.id);
    setTimeout(() => document.querySelector('.wd-name')?.focus(), 30);
    return p;
  };
  const typeMenu = (anchor, run) => ui().popupMenu(anchor, SD.WORLD_TYPES.map((t) => ({ label: t.icon + '  ' + t.one, run: () => run(t.id) })));

  // ---------- the view bar ----------
  UI.tabs = (box) => {
    const { h } = ui();
    const w = W.current();
    box.replaceChildren(h('div', { class: 'view-title' }, '🌍 ' + (w ? w.title : 'World')),
      ...(w ? [['home', 'Home'], ['timeline', 'Timeline'], ['canon', 'Canon'], ['graph', 'Graph']].map(([k, l]) => h('button', { class: 'tab' + (v.tab === k ? ' active' : ''), onclick: () => UI.tab(k) }, l)) : []));
  };
  UI.toolbar = () => {
    const { h, state } = ui();
    const w = W.current();
    if (!w) return [];
    return [
      h('button', { class: 'btn small', onclick: (e) => typeMenu(e.currentTarget, (t) => UI.newPage(t)) }, '+ New page'),
      h('div', { class: 'tb-group' },
        h('button', { class: 'btn ghost small', title: 'Download the world as a file', onclick: () => W.download(w) }, 'Save as file'),
        state.worldOpen ? h('button', { class: 'btn ghost small', onclick: () => UI.closeWorld() }, '↩ Back to “' + (ui().project.title || 'the project') + '”')
          : h('button', { class: 'btn ghost small', title: 'This project stops using the world. The world itself is kept.', onclick: () => UI.disconnect() }, 'Disconnect')),
    ];
  };
  UI.status = () => {
    const w = W.current();
    if (!w) return 'No world connected';
    return `World  ·  ${w.pages.length} pages  ·  ${w.canon.length} canon facts  ·  changed ${ago(w.modified)}  ·  kept in this browser${w.sync && w.sync.folder ? ' and on GitHub' : ''}`;
  };

  // ---------- open, connect, choose ----------
  UI.openWorld = (id) => {
    const st = ui().state;
    if (!st.worldOpen) st.worldBack = st.docId;
    st.worldOpen = id;
    v.tab = 'home'; v.pageId = null;
    document.body.classList.add('world-mode');
    ui().selectDoc('__world');
  };
  UI.closeWorld = () => {
    const st = ui().state;
    st.worldOpen = null;
    document.body.classList.remove('world-mode');
    ui().selectDoc(st.worldBack && st.worldBack !== '__world' ? st.worldBack : '__home');
  };
  UI.connect = (w) => {
    const p = ui().project;
    p.world = { id: w.id, title: w.title, folder: w.sync && w.sync.folder || null };
    ui().markDirty();
    ui().renderDocList();
    ui().toast('“' + p.title + '” now uses the world “' + w.title + '”.');
  };
  UI.disconnect = async () => {
    const p = ui().project;
    const ok = await ui().modal({ title: 'Disconnect the world?', body: `“${p.title}” will stop using “${p.world.title}”. The world stays on this device and on GitHub. Characters and places based on it keep their link, so connecting it again brings everything back.`, buttons: [{ label: 'Cancel', value: false }, { label: 'Disconnect', value: true, danger: true }] });
    if (!ok) return;
    delete p.world;
    ui().markDirty();
    ui().selectDoc('__home');
  };
  // pick a world: from this device, a file, GitHub, or a new one. mode: 'open' (on its own) or 'connect' (to the project)
  UI.chooser = async (mode) => {
    const { h, modal } = ui();
    const list = [...W.lib.values()].sort((a, b) => (b.modified || '').localeCompare(a.modified || ''));
    let picked = null;
    const body = h('div', { class: 'wd-choose' },
      h('p', { class: 'muted small' }, mode === 'connect' ? 'A world is shared by every project set in it: characters, places, history and rules. Connect one, and this project can link to its pages and base characters and locations on them.' : 'Open a world on its own to build it, without a script in the way.'),
      list.length ? list.map((w) => h('button', { class: 'btn wd-pick', onclick: (e) => { picked = w.id; e.target.closest('.modal').querySelector('.modal-actions .btn.primary').click(); } }, h('b', {}, '🌍 ' + w.title), h('span', { class: 'muted small' }, ` · ${w.pages.length} pages · changed ${ago(w.modified)}`)))
        : h('p', { class: 'muted' }, 'There are no worlds on this device yet.'),
      h('div', { class: 'row-gap' },
        h('button', { class: 'btn small', onclick: (e) => { picked = '__new'; e.target.closest('.modal').querySelector('.modal-actions .btn.primary').click(); } }, '+ New world'),
        h('button', { class: 'btn small', onclick: (e) => { picked = '__file'; e.target.closest('.modal').querySelector('.modal-actions .btn.primary').click(); } }, 'Open a .scriptworld file…'),
        SD.sync && SD.sync.creds() ? h('button', { class: 'btn small', onclick: (e) => { picked = '__github'; e.target.closest('.modal').querySelector('.modal-actions .btn.primary').click(); } }, '☁ From GitHub…') : null));
    const ok = await modal({ title: mode === 'connect' ? 'Connect a world' : 'Worlds', body, buttons: [{ label: 'Cancel', value: false }, { label: list.length ? 'Open the newest' : 'Create a world', value: true, primary: true }] });
    if (!ok) return;
    if (!picked) picked = list.length ? list[0].id : '__new';
    let w = null;
    if (picked === '__new') {
      const t = await ui().promptText('Name of the world', mode === 'connect' ? ui().project.title : '');
      if (!t || !t.trim()) return;
      w = W.create(t.trim());
    } else if (picked === '__file') {
      w = await UI.pickFile();
    } else if (picked === '__github') {
      w = await ui().pullWorldFromGitHub();
    } else w = W.lib.get(picked);
    if (!w) return;
    if (mode === 'connect') { UI.connect(w); UI.open(); } else UI.openWorld(w.id);
  };
  UI.pickFile = () => new Promise((res) => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.scriptworld,.json';
    inp.onchange = async () => { const f = inp.files[0]; if (!f) return res(null); try { res(UI.importText(await f.text())); } catch (e) { ui().toast(e.message); res(null); } };
    inp.click();
  });
  UI.importText = (text) => {
    let data;
    try { data = JSON.parse(text); } catch (e) { throw new Error('This file is not a Scriptdesk world.'); }
    if (!data || data.app !== 'scriptdesk-world' || !Array.isArray(data.pages)) throw new Error('This file is not a Scriptdesk world.');
    return W.absorb(data);
  };

  // ---------- the view ----------
  UI.render = (root) => {
    const { h, state, project } = ui();
    const w = W.current();
    if (!w) {
      const ref = project.world;
      root.append(h('div', { class: 'empty-state story-empty' },
        h('div', { class: 'empty-icon' }, '🌍'),
        ref ? h('h3', {}, 'The world “' + ref.title + '” is not on this device') : h('h3', {}, 'Build the world of your story'),
        h('p', { class: 'muted' }, ref ? 'Open it from its .scriptworld file, or get it from GitHub.' : 'A world is a wiki of everything that is true in your story world — people, places, history, factions, rules — shared by every script set in it. Characters and places in this project can be based on its pages, so you never write them twice.'),
        h('div', { class: 'row-gap center' },
          ref && ref.folder && SD.sync.creds() ? h('button', { class: 'btn primary', onclick: () => ui().pullWorldFromGitHub(ref.folder) }, '☁ Get it from GitHub') : null,
          h('button', { class: ref ? 'btn' : 'btn primary', onclick: () => UI.chooser('connect') }, ref ? 'Choose the world…' : 'Connect or create a world…'))));
      return;
    }
    if (v.pageId && !w.pages.some((p) => p.id === v.pageId)) { v.pageId = null; v.tab = 'home'; }
    const side = sideList(w);
    const main = h('div', { class: 'wd-main' });
    if (v.tab === 'page' && v.pageId) main.append(pageView(w, w.pages.find((p) => p.id === v.pageId), side));
    else if (v.tab === 'timeline') main.append(timelineView(w));
    else if (v.tab === 'canon') main.append(canonView(w));
    else if (v.tab === 'graph') { main.classList.add('wd-graph'); graphView(main, w); }
    else main.append(homeView(w));
    root.append(h('div', { class: 'wd' + (state.worldOpen ? ' alone' : '') }, side, main));
  };

  // the list of pages, by type
  function sideList(w) {
    const { h } = ui();
    const box = h('div', { class: 'wd-side' });
    const draw = () => {
      const q = v.q.trim().toLowerCase();
      box.replaceChildren(...[
        h('input', { class: 'input small', type: 'search', placeholder: 'Find a page…', value: v.q, oninput: (e) => { v.q = e.target.value; draw(); box.querySelector('input').focus(); } }),
        h('button', { class: 'btn small wd-new', onclick: (e) => typeMenu(e.currentTarget, (t) => UI.newPage(t)) }, '+ New page'),
        ...SD.WORLD_TYPES.map((t) => {
          const list = w.pages.filter((p) => p.type === t.id && (!q || pageLabel(p).toLowerCase().includes(q))).sort((a, b) => pageLabel(a).localeCompare(pageLabel(b)));
          if (!list.length && (q || t.id === 'lore')) return null;
          const open = !v.closed[t.id];
          return h('div', { class: 'wd-group' },
            h('div', { class: 'wd-ghead', style: `--chip:${t.color}`, onclick: () => { v.closed[t.id] = open; draw(); } },
              h('span', { class: 'folder-caret' }, open ? '▾' : '▸'), h('span', {}, t.icon + ' ' + t.label), h('span', { class: 'doc-count' }, list.length || ''),
              h('button', { class: 'icon-btn', title: 'New ' + t.one.toLowerCase(), 'aria-label': 'New ' + t.one.toLowerCase(), onclick: (e) => { e.stopPropagation(); UI.newPage(t.id); } }, '+')),
            open ? list.map((p) => h('button', { class: 'wd-item' + (v.tab === 'page' && v.pageId === p.id ? ' active' : ''), dataset: { page: p.id }, onclick: () => UI.open(p.id) }, pageLabel(p))) : null);
        })].filter(Boolean));
    };
    draw();
    box.redraw = draw;
    return box;
  }

  // ---------- one page ----------
  function pageView(w, p, side) {
    const { h, modal, project, state } = ui();
    const t = SD.worldType(p.type);
    const touched = () => W.touch(w, p);
    const fieldNode = (f) => {
      let control;
      if (f.type === 'pages') control = pagesControl(w, p, f, touched);
      else if (f.type === 'textarea') control = grow(h('textarea', { class: 'input', rows: 2, value: p.fields[f.key] || '', oninput: (e) => { p.fields[f.key] = e.target.value; touched(); } }));
      else control = h('input', { class: 'input', value: p.fields[f.key] || '', oninput: (e) => { p.fields[f.key] = e.target.value; touched(); } });
      return h('div', { class: 'ffield' + (f.wide ? ' wide' : '') }, h('label', { class: 'lbl' }, f.label), control, f.help ? h('div', { class: 'help-text' }, f.help) : null);
    };
    // the article
    const ed = h('div', { class: 'note-rich wd-text', contentEditable: 'true', spellcheck: true, 'data-placeholder': 'Write anything about ' + (p.name || 'this') + '. Type [[ to link to another page.' });
    ed.innerHTML = SD.sanitizeHtml(p.html);
    const ZWS = new RegExp(String.fromCharCode(0x200b), 'g');
    const save = () => { p.html = ed.innerHTML.replace(ZWS, ''); p.text = ed.innerText.replace(ZWS, '').trim(); ed.classList.toggle('is-empty', !p.text); touched(); };
    ed.classList.toggle('is-empty', !ed.textContent.trim());
    ui().attachRichText(ed, save);
    // used in this project
    const based = state.worldOpen ? [] : project.catalog.filter((c) => c.worldRef === p.id);
    const cat = Object.entries(SD.WORLD_PAGE_FOR).find(([, pt]) => pt === p.type);
    const facts = w.canon.filter((c) => c.pages.includes(p.id));
    const back = w.pages.filter((x) => x !== p && W.pageLinks(w, x).includes(p.id));
    const projBack = state.worldOpen ? [] : SD.backlinks(project, p);
    return h('div', { class: 'wd-page', style: `--chip:${t.color}` },
      h('div', { class: 'wd-head' },
        h('span', { class: 'wd-icon' }, t.icon),
        h('div', { class: 'wd-head-main' },
          h('select', { class: 'select small', title: 'Kind of page', onchange: (e) => { p.type = e.target.value; touched(); rerender(); } }, SD.WORLD_TYPES.map((x) => h('option', { value: x.id, selected: x.id === p.type }, x.one))),
          h('input', { class: 'item-name wd-name', value: p.name, placeholder: t.one + ' name', oninput: (e) => { p.name = e.target.value; touched(); const it = side.querySelector(`[data-page="${p.id}"]`); if (it) it.textContent = pageLabel(p); } })),
        h('div', { class: 'item-actions' },
          h('button', { class: 'btn small', title: 'See what this page is connected to', onclick: () => { w.graph.focus = p.id; w.graph.depth = 1; UI.tab('graph'); } }, '🧠 Graph'),
          h('button', { class: 'btn ghost small danger', onclick: async () => {
            const ok = await modal({ title: 'Delete “' + pageLabel(p) + '”?', body: 'The page and its canon links are removed. Characters and places in projects that were based on it keep their own details.', buttons: [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, danger: true, primary: true }] });
            if (!ok) return;
            w.pages.splice(w.pages.indexOf(p), 1);
            for (const c of w.canon) c.pages = c.pages.filter((id) => id !== p.id);
            for (const x of w.pages) for (const [k, val] of Object.entries(x.fields)) if (Array.isArray(val)) x.fields[k] = val.filter((id) => id !== p.id);
            W.touch(w); v.pageId = null; v.tab = 'home'; rerender();
          } }, 'Delete'))),
      !state.worldOpen && cat ? h('div', { class: 'wd-used' },
        based.length ? [h('span', { class: 'muted small' }, 'In “' + project.title + '”: '), ...based.map((c) => h('button', { class: 'chip link', onclick: () => ui().openCatalogItem(c.id) }, '🗂 ' + c.name))]
          : h('button', { class: 'btn ghost small', onclick: () => { const it = SD.newCatalogItem(cat[0], cat[0] === 'character' || cat[0] === 'location' ? p.name.toUpperCase() : p.name); it.worldRef = p.id; project.catalog.push(it); ui().markDirty(); ui().openCatalogItem(it.id); } }, `+ Use in “${project.title}”`)) : null,
      t.fields.length ? h('details', { class: 'fsection', open: true }, h('summary', {}, 'Info box'), h('div', { class: 'fgrid' }, t.fields.map(fieldNode))) : null,
      h('div', { class: 'fsection plain' }, h('label', { class: 'lbl' }, 'Article'), h('div', { class: 'note-page wd-article' }, ed)),
      h('details', { class: 'fsection', open: true }, h('summary', {}, 'Canon', facts.length ? h('span', { class: 'fcount' }, facts.length) : null),
        h('div', { class: 'fbody' },
          h('p', { class: 'muted small' }, 'Facts that must stay true in every story. When a scene or note links to this page, Scriptdesk reminds you of them.'),
          facts.map((c) => factRow(w, c, rerender)),
          h('button', { class: 'btn ghost small', onclick: () => { w.canon.push({ id: SD.uid(), text: '', pages: [p.id] }); W.touch(w); rerender(); setTimeout(() => { const all = document.querySelectorAll('.wd-fact textarea'); all[all.length - 1]?.focus(); }, 30); } }, '+ Add a canon fact'))),
      back.length || projBack.length ? h('details', { class: 'fsection', open: true }, h('summary', {}, 'Linked from', h('span', { class: 'fcount' }, back.length + projBack.length)),
        h('div', { class: 'fbody chips' },
          back.map((x) => h('button', { class: 'chip link', onclick: () => UI.open(x.id) }, SD.worldType(x.type).icon + ' ' + pageLabel(x))),
          projBack.map((b) => h('button', { class: 'chip link', onclick: () => (b.type === 'doc' ? ui().selectDoc(b.doc.id) : b.type === 'scene' ? ui().goToScene(b.doc.id, b.scene.id) : ui().openCatalogItem(b.item.id)) }, b.type === 'doc' ? '📝 ' + b.doc.name : b.type === 'scene' ? '🎬 Sc ' + b.scene.number : '🗂 ' + b.item.name)))) : null,
      h('p', { class: 'muted small' }, 'Changed ' + ago(p.modified || p.created)));
  }
  const grow = (ta) => { const fit = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight + 2, 600) + 'px'; }; ta.addEventListener('input', fit); setTimeout(fit, 0); return ta; };

  // a field that links to other pages
  function pagesControl(w, p, f, touched) {
    const { h } = ui();
    const wrap = h('div', { class: 'scene-links' });
    const draw = () => {
      const ids = Array.isArray(p.fields[f.key]) ? p.fields[f.key] : [];
      const sel = h('select', { class: 'select small', onchange: async (e) => {
        const val = e.target.value;
        e.target.value = '';
        let id = val;
        if (val.startsWith('__new:')) { const t = SD.worldType(val.slice(6)); const n = await ui().promptText('New ' + t.one.toLowerCase(), ''); if (!n || !n.trim()) return; id = W.newPage(w, t.id, n.trim()).id; }
        if (!id) return;
        p.fields[f.key] = [...new Set([...ids, id])];
        touched(); draw();
      } }, h('option', { value: '' }, '+ Add…'),
      w.pages.filter((x) => f.targets.includes(x.type) && x !== p && !ids.includes(x.id)).sort((a, b) => pageLabel(a).localeCompare(pageLabel(b))).map((x) => h('option', { value: x.id }, SD.worldType(x.type).icon + ' ' + pageLabel(x))),
      f.targets.map((tt) => h('option', { value: '__new:' + tt }, 'New ' + SD.worldType(tt).one.toLowerCase() + '…')));
      wrap.replaceChildren(...ids.map((id) => w.pages.find((x) => x.id === id)).filter(Boolean).map((x) => h('span', { class: 'chip', style: `--chip:${SD.worldType(x.type).color}` },
        h('button', { class: 'chip-name', onclick: () => UI.open(x.id) }, SD.worldType(x.type).icon + ' ' + pageLabel(x)),
        h('button', { class: 'chip-x', 'aria-label': 'Remove ' + pageLabel(x), onclick: () => { p.fields[f.key] = ids.filter((y) => y !== x.id); touched(); draw(); } }, '×'))), sel);
    };
    draw();
    return wrap;
  }

  // a canon fact
  function factRow(w, c, after) {
    const { h } = ui();
    const chips = h('div', { class: 'scene-links' });
    const draw = () => chips.replaceChildren(
      ...c.pages.map((id) => w.pages.find((x) => x.id === id)).filter(Boolean).map((x) => h('span', { class: 'chip', style: `--chip:${SD.worldType(x.type).color}` },
        h('button', { class: 'chip-name', onclick: () => UI.open(x.id) }, pageLabel(x)),
        h('button', { class: 'chip-x', 'aria-label': 'Remove', onclick: () => { c.pages = c.pages.filter((y) => y !== x.id); W.touch(w); draw(); } }, '×'))),
      h('select', { class: 'select small', onchange: (e) => { if (e.target.value) { c.pages.push(e.target.value); W.touch(w); draw(); } } }, h('option', { value: '' }, '+ About…'),
        w.pages.filter((x) => !c.pages.includes(x.id)).sort((a, b) => pageLabel(a).localeCompare(pageLabel(b))).map((x) => h('option', { value: x.id }, SD.worldType(x.type).icon + ' ' + pageLabel(x)))));
    draw();
    return h('div', { class: 'wd-fact' },
      h('span', { class: 'wd-fact-mark' }, '✦'),
      h('div', { class: 'wd-fact-main' }, grow(h('textarea', { class: 'input', rows: 1, value: c.text, placeholder: 'e.g. Magic always costs a memory.', oninput: (e) => { c.text = e.target.value; W.touch(w); } })), chips),
      h('button', { class: 'icon-btn', title: 'Delete', 'aria-label': 'Delete fact', onclick: () => { w.canon.splice(w.canon.indexOf(c), 1); W.touch(w); after(); } }, '×'));
  }

  // ---------- home ----------
  function homeView(w) {
    const { h, state, project } = ui();
    const recent = w.pages.slice().sort((a, b) => (b.modified || b.created || '').localeCompare(a.modified || a.created || '')).slice(0, 8);
    const wanted = W.wanted(w);
    return h('div', { class: 'wd-home' },
      h('input', { class: 'item-name wd-title', value: w.title, placeholder: 'Name of the world', oninput: (e) => { w.title = e.target.value; if (project.world && project.world.id === w.id) project.world.title = w.title; W.touch(w); } }),
      grow(h('textarea', { class: 'input wd-desc', rows: 2, value: w.description, placeholder: 'What kind of world is this, in a few lines? The tone, the era, what makes it different.', oninput: (e) => { w.description = e.target.value; W.touch(w); } })),
      h('div', { class: 'wd-types' }, SD.WORLD_TYPES.map((t) => {
        const n = w.pages.filter((p) => p.type === t.id).length;
        return h('div', { class: 'wd-type', style: `--chip:${t.color}` },
          h('div', { class: 'wd-type-top' }, h('span', { class: 'wd-icon' }, t.icon), h('b', {}, n)),
          h('div', { class: 'small' }, t.label),
          h('button', { class: 'btn ghost small', onclick: () => UI.newPage(t.id) }, '+ New'));
      })),
      h('div', { class: 'home-grid' },
        h('section', { class: 'chart-card' }, h('h3', {}, 'Recently changed'),
          recent.length ? h('ul', { class: 'wd-recent' }, recent.map((p) => h('li', {}, h('button', { class: 'linklike', onclick: () => UI.open(p.id) }, SD.worldType(p.type).icon + ' ' + pageLabel(p)), h('span', { class: 'muted small' }, ' · ' + ago(p.modified || p.created)))))
            : h('p', { class: 'muted' }, 'No pages yet. Start with a place, a people or a rule of your world.')),
        h('section', { class: 'chart-card' }, h('h3', {}, 'Wanted pages'),
          h('p', { class: 'muted small' }, 'Linked with [[ ]] but not written yet.'),
          wanted.length ? h('ul', { class: 'wd-recent' }, wanted.slice(0, 12).map((x) => h('li', {}, h('button', { class: 'linklike', onclick: (e) => typeMenu(e.currentTarget, (tt) => UI.newPage(tt, x.name)) }, '+ ' + x.name), h('span', { class: 'muted small' }, ' · from ' + x.from.map(pageLabel).slice(0, 2).join(', ')))))
            : h('p', { class: 'muted' }, 'Nothing missing.')),
        h('section', { class: 'chart-card' }, h('h3', {}, 'Where it lives'),
          h('p', { class: 'small' }, 'Kept in this browser' + (w.sync && w.sync.folder ? ', and on GitHub in ' + w.sync.folder : '') + '. Use ☁ to push it to GitHub, or “Save as file” for a .scriptworld file.'),
          !state.worldOpen ? h('p', { class: 'small' }, 'Connected to “' + project.title + '”.') : project.world && project.world.id === w.id ? h('p', { class: 'small' }, '“' + project.title + '” uses this world.') : null)));
  }

  // ---------- timeline ----------
  function timelineView(w) {
    const { h } = ui();
    const evs = w.pages.filter((p) => p.type === 'event');
    const num = (p) => { const n = parseFloat(String(p.fields.sortKey || '').replace(',', '.')); return isNaN(n) ? null : n; };
    const placed = evs.filter((p) => num(p) != null).sort((a, b) => num(a) - num(b));
    const loose = evs.filter((p) => num(p) == null);
    const names = (p, key) => (Array.isArray(p.fields[key]) ? p.fields[key] : []).map((id) => w.pages.find((x) => x.id === id)).filter(Boolean).map(pageLabel).join(', ');
    const row = (p) => h('li', { class: 'wd-ev' },
      h('div', { class: 'wd-ev-when' }, p.fields.date || (num(p) != null ? String(num(p)) : '—')),
      h('div', { class: 'wd-ev-dot' }),
      h('div', { class: 'wd-ev-main' }, h('button', { class: 'linklike', onclick: () => UI.open(p.id) }, h('b', {}, pageLabel(p))),
        [names(p, 'where') && '📍 ' + names(p, 'where'), names(p, 'who') && '👤 ' + names(p, 'who')].filter(Boolean).length ? h('div', { class: 'muted small' }, [names(p, 'where') && '📍 ' + names(p, 'where'), names(p, 'who') && '👤 ' + names(p, 'who')].filter(Boolean).join('   ')) : null,
        p.fields.consequence ? h('div', { class: 'small' }, p.fields.consequence) : null));
    return h('div', { class: 'wd-timeline' },
      h('div', { class: 'row-gap' }, h('button', { class: 'btn small', onclick: () => UI.newPage('event') }, '+ Event'), h('span', { class: 'muted small' }, 'Events are put in order by their “Number for the timeline” (a year, or any number).')),
      placed.length ? h('ol', { class: 'wd-evs' }, placed.map(row)) : h('p', { class: 'muted' }, evs.length ? 'Give your events a number to put them in order.' : 'No events yet. History gives characters something to remember, resent and repeat.'),
      loose.length ? [h('h3', {}, 'Not placed yet'), h('ol', { class: 'wd-evs loose' }, loose.map(row))] : null);
  }

  // ---------- canon ----------
  function canonView(w) {
    const { h } = ui();
    return h('div', { class: 'wd-canon' },
      h('p', { class: 'muted' }, 'The facts that must stay true in every story set in this world. Link each one to the pages it is about: when a scene or note links to one of those pages, Scriptdesk shows the fact.'),
      w.canon.map((c) => factRow(w, c, rerender)),
      h('button', { class: 'btn small', onclick: () => { w.canon.push({ id: SD.uid(), text: '', pages: [] }); W.touch(w); rerender(); setTimeout(() => { const all = document.querySelectorAll('.wd-fact textarea'); all[all.length - 1]?.focus(); }, 30); } }, '+ Add a canon fact'));
  }

  // ---------- graph ----------
  function graphView(main, w) {
    const g = w.graph;
    g.worldOnly = true;
    SD.KINDS.graph.normalize(g);
    Object.defineProperty(g, 'touch', { value: () => W.touch(w), enumerable: false, configurable: true });
    Object.defineProperty(g, 'id', { value: '__world:' + w.id, enumerable: false, configurable: true });
    SD.KINDS.graph.render(main, g);
  }
})();
