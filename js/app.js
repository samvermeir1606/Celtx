/* Scriptdesk — application shell: project, views, files */
(function () {
  'use strict';
  const SD = window.SD;
  const $ = (s, r = document) => r.querySelector(s);

  // ---------- tiny DOM builder ----------
  function h(tag, props, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'style') e.style.cssText = v;
      else if (k === 'dataset') Object.assign(e.dataset, v);
      else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
      else if (k in e && k !== 'list' && k !== 'form') e[k] = v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat(Infinity)) {
      if (k == null || k === false) continue;
      e.append(k.nodeType ? k : document.createTextNode(String(k)));
    }
    return e;
  }
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

  // ---------- browser storage (per-browser conveniences only) ----------
  const KEYS = { autosave: 'scriptdesk.autosave.v1', theme: 'scriptdesk.theme', zoom: 'scriptdesk.zoom', inspector: 'scriptdesk.inspector' };
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } },
  };

  // The working copy of the open project lives in IndexedDB, which has room for
  // storyboard pictures (localStorage stops at about 5 MB). Falls back to localStorage.
  const idb = {
    open() {
      if (!idb.p) {
        idb.p = new Promise((res, rej) => {
          if (!window.indexedDB) { rej(new Error('no IndexedDB')); return; }
          const rq = indexedDB.open('scriptdesk', 1);
          rq.onupgradeneeded = () => rq.result.createObjectStore('kv');
          rq.onsuccess = () => res(rq.result);
          rq.onerror = () => rej(rq.error);
        });
        idb.p.catch(() => {});
      }
      return idb.p;
    },
    async run(mode, fn) {
      const db = await idb.open();
      return new Promise((res, rej) => {
        const tx = db.transaction('kv', mode);
        const rq = fn(tx.objectStore('kv'));
        tx.oncomplete = () => res(rq && rq.result);
        tx.onerror = tx.onabort = () => rej(tx.error);
      });
    },
    get: (k) => idb.run('readonly', (os) => os.get(k)),
    set: (k, v) => idb.run('readwrite', (os) => os.put(v, k)),
    del: (k) => idb.run('readwrite', (os) => os.delete(k)),
  };

  const state = {
    project: null,
    docId: null,
    view: 'script',
    fileHandle: null,
    fileName: null,
    dirty: false,
    sceneId: null,
    caretIndex: 0,
    reportTab: 'health',
    catalogFilter: 'all',
    editorStale: true,
    kindTab: {},
  };
  let editor;

  // Read the editor back into the model — only while it is on screen and current,
  // otherwise its (stale) DOM would overwrite edits made in other views.
  const syncEditor = () => {
    if (editor && editor.doc && !state.editorStale && !$('#editor-wrap').hidden) editor.sync();
  };

  const currentDoc = () => state.project.documents.find((d) => d.id === state.docId) || null;
  const isCatalog = () => state.docId === '__catalog';
  const isHome = () => state.docId === '__home';

  // =====================================================================
  // init
  // =====================================================================
  async function init() {
    applyTheme(store.get(KEYS.theme) || 'system');
    editor = new SD.ScriptEditor($('#editor'), {
      onChange: onEditorChange,
      onCaret,
      getSuggestions,
      onRender: () => { refreshHighlights(); updatePageViewSoon(); refreshSpellSoon(); },
      revision: () => { const r = editor && editor.doc && SD.currentRevision(editor.doc); return r ? r.id : null; },
    });
    bindChrome();
    editor.root.addEventListener('contextmenu', spellMenu);
    applyZoom(+store.get(KEYS.zoom) || 100);

    let restored = null;
    let saved = null;
    await SD.world.load();
    try { const box = await idb.get('scriptdesk.ideabox'); if (box && Array.isArray(box.ideas)) ideaBox = box; } catch (e) { /* no IndexedDB */ }
    setTimeout(() => syncIdeaBox(true), 2500);
    SD.world.onChange = () => { renderSyncState(); if (isWorld()) renderStatusSoon(); };
    try { saved = await idb.get(KEYS.autosave); } catch (e) { /* IndexedDB unavailable */ }
    if (!saved) { try { saved = JSON.parse(store.get(KEYS.autosave) || 'null'); } catch (e) { saved = null; } }
    if (saved && saved.project) {
      try {
        restored = SD.migrate(saved.project);
        state.fileName = saved.fileName || null;
        state.dirty = !!saved.dirty;
      } catch (e) { restored = null; }
    }
    if (restored) {
      setProject(restored, { keepDirty: true, keepFileName: true });
      toast('Picked up where you left off (kept in this browser).');
    } else {
      setProject(SD.newProject());
    }
    if (store.get(KEYS.inspector) === 'off') document.body.classList.add('inspector-off');
    setTimeout(checkGitHubSoon, 1500);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkGitHubSoon(); });
  }

  function setProject(p, opts = {}) {
    state.project = p;
    state.worldOpen = null;
    document.body.classList.remove('world-mode');
    setTimeout(ensureWorld, 300);
    state.fileHandle = opts.fileHandle || null;
    if (!opts.keepFileName) state.fileName = opts.fileName || null;
    if (!opts.keepDirty) state.dirty = false;
    const first = p.documents.find((d) => d.kind === 'script') || p.documents[0];
    // projects with more than a script open on their home page
    state.docId = p.documents.length > 2 ? '__home' : first ? first.id : '__catalog';
    state.view = 'script';
    state.sceneId = null;
    state.editorStale = true;
    editor.histories = {};
    editor.doc = null;
    applyProjectSettings();
    stopTableRead(true);
    if (!!p.settings.spell !== spell.on) { spell.on = !!p.settings.spell; editor.root.spellcheck = !spell.on; if (spell.on) loadDictionary().then(refreshSpell).catch(() => { spell.on = false; editor.root.spellcheck = true; }); else setHighlight('sd-spell', []); }
    closeFind(false);
    logToday();
    renderAll();
    renderGoalChip();
    autosave();
  }

  function renderAll() {
    $('#project-title').value = state.project.title;
    document.title = state.project.title + ' — Scriptdesk';
    renderDocList();
    renderView();
    renderSaveState();
  }

  // =====================================================================
  // dirty state, autosave
  // =====================================================================
  const autosave = debounce(async () => {
    if (!state.project) return;
    const copy = { project: state.project, fileName: state.fileName, dirty: state.dirty };
    let ok = false;
    try {
      await idb.set(KEYS.autosave, copy);
      ok = true;
      if (store.get(KEYS.autosave)) store.del(KEYS.autosave); // older copy from before IndexedDB
    } catch (e) {
      ok = store.set(KEYS.autosave, JSON.stringify(copy));
      // never leave an older copy behind that would come back on the next visit
      if (!ok) { store.del(KEYS.autosave); idb.del(KEYS.autosave).catch(() => {}); }
    }
    if (!ok && !autosave.warned) { autosave.warned = true; toast('This browser could not keep a working copy — remember to Save your project file.'); }
  }, 700);

  // what was edited, when: one entry per thing per editing session (10 minutes)
  function logActivity() {
    const p = state.project;
    if (!p) return;
    let what = null;
    const d = currentDoc();
    if (d) {
      what = { id: d.id, kind: 'doc', name: d.name };
      if (d.kind === 'script' && state.sceneId) {
        const sc = SD.getScenes(d).find((x) => x.id === state.sceneId);
        if (sc) what = { id: sc.id, kind: 'scene', doc: d.id, name: (sc.el.text || 'Untitled scene').toUpperCase() };
      }
    } else if (isCatalog() && state.catalogSel) {
      const c = catalogById(state.catalogSel);
      if (c) { what = { id: c.id, kind: 'item', name: c.name, cat: c.category }; c.modified = new Date().toISOString(); }
    } else if (isWorld()) return;
    if (!what) return;
    p.activity = Array.isArray(p.activity) ? p.activity : [];
    const now = new Date().toISOString();
    const last = p.activity.find((x) => x.id === what.id);
    if (last && Date.now() - new Date(last.t).getTime() < 10 * 60000) { last.t = now; last.n = (last.n || 1) + 1; last.name = what.name; p.activity.splice(p.activity.indexOf(last), 1); p.activity.unshift(last); return; }
    p.activity.unshift(Object.assign({ t: now, from: now, n: 1 }, what));
    if (p.activity.length > 3000) p.activity.length = 3000;
  }

  function markDirty() {
    trackWords();
    logActivity();
    const cd = state.project && currentDoc();
    if (cd) cd.modified = new Date().toISOString();
    state.dirty = true;
    state.project.modified = new Date().toISOString();
    renderSaveState();
    autosave();
    if (isCatalog()) renderStatusSoon();
  }

  function renderSaveState() { renderSyncState(); }

  // =====================================================================
  // editor callbacks
  // =====================================================================
  const refreshDerived = debounce(() => {
    renderNavigator();
    renderStatus();
    if (!$('#inspector').contains(document.activeElement)) renderInspector();
  }, 250);

  const runFindSoon = debounce(() => runFind(), 200);
  function onEditorChange() {
    markDirty();
    refreshDerived();
    if (finder.open) runFindSoon();
    updatePageViewSoon();
    refreshSpellSoon();
    if (document.body.classList.contains('focus-mode')) updateFocusCount();
  }

  function onCaret(info) {
    const d = currentDoc();
    if (!d || d.kind !== 'script') return;
    const sel = $('#element-select');
    if (sel && sel.value !== info.type) sel.value = info.type;
    state.caretIndex = info.index;
    typewriter();
    const st = SD.SCRIPT_TYPES[d.scriptType].sceneType;
    const blocks = editor.root.children;
    let sid = null;
    for (let i = info.index; i >= 0; i--) {
      const b = blocks[i];
      if (b && b.dataset.type === st) { sid = b.dataset.id; break; }
    }
    if (sid !== state.sceneId) {
      state.sceneId = sid;
      renderInspector();
      highlightNav();
    }
    renderStatusSoon();
  }
  const renderStatusSoon = debounce(() => renderStatus(), 120);

  function getSuggestions(doc, type, text) {
    const up = text.toUpperCase();
    const catalog = state.project.catalog;
    if (type === 'character') {
      const freq = new Map();
      for (const e of doc.elements) if (e.type === 'character') { const n = SD.charName(e.text); if (n) freq.set(n, (freq.get(n) || 0) + 1); }
      for (const c of catalog) if (c.category === 'character' && c.name.trim()) { const n = c.name.trim().toUpperCase(); if (!freq.has(n)) freq.set(n, 0); }
      // extension suggestions: "MARY (" -> (V.O.) etc.
      const ext = up.match(/^(.*?)\s*\(([^)]*)$/);
      if (ext) {
        return SD.CHARACTER_EXTENSIONS.filter((x) => x.startsWith('(' + ext[2])).map((x) => ({ label: x, value: ext[1].trim() + ' ' + x, complete: true }));
      }
      return [...freq.entries()]
        .filter(([n]) => n.startsWith(up.trim()) && n !== up.trim())
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([n]) => ({ label: n, value: n, complete: true }));
    }
    if (type === 'scene' && SD.SCRIPT_TYPES[doc.scriptType].sceneType === 'scene') {
      const m = up.match(/^(INT\.\/EXT\.|INT\/EXT\.?|I\/E\.|INT\.|EXT\.|EST\.)\s*/);
      if (!m) {
        return SD.SCENE_PREFIXES.filter((p) => p.startsWith(up) && p !== up).map((p) => ({ label: p.trim(), value: p, complete: false }));
      }
      const head = up.slice(0, m[0].length).replace(/\s*$/, ' ');
      const rest = up.slice(m[0].length);
      const dash = rest.lastIndexOf(' -');
      if (dash < 0) {
        const locs = new Map();
        for (const d of state.project.documents) {
          if (d.kind !== 'script') continue;
          for (const e of d.elements) if (e.type === 'scene') { const l = SD.parseSceneHeading(e.text).location; if (l) locs.set(l, (locs.get(l) || 0) + 1); }
        }
        for (const c of catalog) if (c.category === 'location' && c.name.trim()) { const l = c.name.trim().toUpperCase(); if (!locs.has(l)) locs.set(l, 0); }
        return [...locs.entries()]
          .filter(([l]) => l.startsWith(rest) && l !== rest)
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
          .map(([l]) => ({ label: l, value: head + l + ' - ', complete: false }));
      }
      const tod = rest.slice(dash + 2).trim();
      const base = up.slice(0, m[0].length + dash).replace(/\s*$/, '') + ' - ';
      return SD.TIMES_OF_DAY.filter((t) => t.startsWith(tod) && t !== tod).map((t) => ({ label: t, value: base + t, complete: true }));
    }
    if (type === 'act') {
      return SD.ACT_NAMES.filter((t) => t.startsWith(up.trim()) && t !== up.trim()).map((t) => ({ label: t, value: t, complete: true }));
    }
    if (type === 'transition') {
      return SD.TRANSITIONS.filter((t) => t.startsWith(up) && t !== up).map((t) => ({ label: t, value: t, complete: true }));
    }
    return [];
  }

  // =====================================================================
  // project tree (sidebar)
  // =====================================================================
  function docItem(d) {
    const K = SD.KINDS[d.kind];
    const icon = K ? K.icon : d.kind === 'note' ? '📝' : d.kind === 'storyline' ? '〰️' : d.kind === 'storyboard' ? '🎞️' : SD.SCRIPT_TYPES[d.scriptType].icon;
    const sub = K ? K.label : d.kind === 'note' ? 'Notes' : d.kind === 'storyline' ? 'Storyline' : d.kind === 'storyboard' ? 'Storyboard' : SD.SCRIPT_TYPES[d.scriptType].label;
    return h('li', {
      class: 'doc-item' + (d.id === state.docId ? ' active' : ''),
      title: sub + (d.modified ? ' — edited ' + ago(d.modified) : '') + ' — drag onto a folder to file it',
      draggable: 'true',
      dataset: { doc: d.id },
      onclick: () => selectDoc(d.id),
      ondblclick: () => renameDoc(d),
    },
    h('span', { class: 'doc-icon' }, icon),
    h('span', { class: 'doc-name' }, d.name),
    h('button', { class: 'icon-btn doc-more', title: 'More…', 'aria-label': 'Document options', onclick: (e) => { e.stopPropagation(); docMenu(e.currentTarget, d); } }, '⋯'));
  }

  function renderDocList() {
    const list = $('#doc-list');
    const p = state.project;
    const wobj = SD.world.current();
    // a world open on its own: only the world, and the way back
    if (state.worldOpen) {
      list.replaceChildren(
        h('li', { class: 'doc-item world-item active', onclick: () => SD.worldUI.open() }, h('span', { class: 'doc-icon' }, '🌍'), h('span', { class: 'doc-name' }, wobj ? wobj.title : 'World'), h('span', { class: 'doc-count' }, wobj ? wobj.pages.length : '')),
        h('li', { class: 'doc-item', onclick: () => SD.worldUI.closeWorld() }, h('span', { class: 'doc-icon' }, '↩'), h('span', { class: 'doc-name' }, 'Back to “' + (p.title || 'the project') + '”')));
      return;
    }
    p.folders = p.folders || [];
    const items = [h('li', { class: 'doc-item home-item' + (isHome() ? ' active' : ''), onclick: () => selectDoc('__home') }, h('span', { class: 'doc-icon' }, '🏠'), h('span', { class: 'doc-name' }, 'Home'))];
    items.push(...p.documents.filter((d) => !d.folder).map(docItem));
    for (const f of p.folders) {
      const kids = p.documents.filter((d) => d.folder === f.id);
      items.push(h('li', { class: 'folder-item' + (f.open ? ' open' : ''), dataset: { folder: f.id } },
        h('div', { class: 'doc-item folder-head', title: 'Click to open or close · drop documents here', onclick: () => { f.open = !f.open; markDirty(); renderDocList(); }, ondblclick: () => renameFolder(f) },
          h('span', { class: 'folder-caret' }, f.open ? '▾' : '▸'),
          h('span', { class: 'doc-icon' }, f.open ? '📂' : '📁'),
          h('span', { class: 'doc-name' }, f.name),
          h('span', { class: 'doc-count' }, kids.length || ''),
          h('button', { class: 'icon-btn doc-more', title: 'Folder options', 'aria-label': 'Folder options', onclick: (e) => { e.stopPropagation(); folderMenu(e.currentTarget, f); } }, '⋯')),
        f.open ? h('ul', { class: 'folder-docs' }, kids.length ? kids.map(docItem) : h('li', { class: 'side-empty' }, 'Empty — drag documents here.')) : null));
    }
    items.push(h('li', {
      class: 'doc-item catalog-item' + (isCatalog() ? ' active' : ''),
      onclick: () => selectDoc('__catalog'),
    }, h('span', { class: 'doc-icon' }, '🗂️'), h('span', { class: 'doc-name' }, 'Master Catalog'), h('span', { class: 'doc-count' }, state.project.catalog.length || '')));
    items.push(h('li', { class: 'doc-item ideas-item' + (isIdeas() ? ' active' : ''), onclick: () => selectDoc('__ideas') },
      h('span', { class: 'doc-icon' }, '💡'), h('span', { class: 'doc-name' }, 'Ideas'), h('span', { class: 'doc-count' }, (p.ideas || []).filter((x) => !x.used).length || '')));
    items.push(h('li', {
      class: 'doc-item world-item' + (isWorld() ? ' active' : '') + (p.world ? '' : ' faint'),
      title: p.world ? 'The world this project is set in' : 'Connect a world: characters, places, history and rules shared by every script set in it',
      onclick: () => (p.world ? SD.worldUI.open() : SD.worldUI.chooser('connect')),
    }, h('span', { class: 'doc-icon' }, '🌍'), h('span', { class: 'doc-name' }, p.world ? (wobj ? wobj.title : p.world.title) : 'World'), h('span', { class: 'doc-count' }, p.world ? (wobj ? wobj.pages.length || '' : '!') : '+')));
    list.replaceChildren(...items);
    if (!list.dataset.dnd) bindDocDrag(list);
  }

  // drag documents into and out of folders
  function bindDocDrag(list) {
    list.dataset.dnd = '1';
    let dragging = null;
    const clear = () => list.querySelectorAll('.drop-on').forEach((x) => x.classList.remove('drop-on'));
    list.addEventListener('dragstart', (e) => {
      const it = e.target.closest && e.target.closest('[data-doc]');
      if (!it) return;
      dragging = it.dataset.doc;
      e.dataTransfer.setData('text/x-scriptdesk-doc', dragging);
      e.dataTransfer.effectAllowed = 'move';
    });
    list.addEventListener('dragend', () => { dragging = null; clear(); });
    list.addEventListener('dragover', (e) => {
      if (!dragging) return;
      e.preventDefault();
      clear();
      const f = e.target.closest('[data-folder]');
      (f ? f.querySelector('.folder-head') : list).classList.add('drop-on');
    });
    list.addEventListener('drop', (e) => {
      if (!dragging) return;
      e.preventDefault();
      const d = state.project.documents.find((x) => x.id === dragging);
      const f = e.target.closest('[data-folder]');
      if (d) { if (f) d.folder = f.dataset.folder; else delete d.folder; markDirty(); }
      dragging = null;
      renderDocList();
    });
  }

  async function addFolder(withDoc) {
    const name = await promptText('New folder', 'Character notes');
    if (!name || !name.trim()) return null;
    const f = { id: SD.uid(), name: name.trim(), open: true };
    state.project.folders.push(f);
    if (withDoc) withDoc.folder = f.id;
    markDirty();
    renderDocList();
    return f;
  }

  async function renameFolder(f) {
    const name = await promptText('Rename folder', f.name);
    if (!name || !name.trim()) return;
    f.name = name.trim();
    markDirty();
    renderDocList();
  }

  function folderMenu(anchor, f) {
    popupMenu(anchor, [
      { label: 'New notes in this folder', run: () => { const d = SD.newNote(f.name + ' ' + (state.project.documents.filter((x) => x.folder === f.id).length + 1)); d.folder = f.id; state.project.documents.push(d); f.open = true; markDirty(); selectDoc(d.id); } },
      { label: 'Rename…', run: () => renameFolder(f) },
      '-',
      { label: 'Delete folder (keeps the documents)', danger: true, run: () => { state.project.documents.forEach((d) => { if (d.folder === f.id) delete d.folder; }); state.project.folders = state.project.folders.filter((x) => x !== f); markDirty(); renderDocList(); } },
    ]);
  }

  function selectDoc(id) {
    syncEditor();
    state.docId = id;
    state.sceneId = null;
    const d = currentDoc();
    if (d && d.kind === 'script' && !['script', 'title', 'outline', 'cards', 'arcs', 'reports', 'feedback'].includes(state.view)) state.view = 'script';
    if (d && d.kind === 'script') state.view = state.view || 'script';
    state.editorStale = true;
    document.body.classList.remove('show-sidebar');
    renderDocList();
    renderView();
  }

  function addDoc(kind) {
    let d;
    const count = (pred) => state.project.documents.filter(pred).length;
    if (SD.KINDS[kind]) {
      const K = SD.KINDS[kind];
      const n = count((x) => x.kind === kind);
      d = K.create(state.project, K.label + (n ? ' ' + (n + 1) : ''));
    } else if (kind === 'note') d = SD.newNote(count((x) => x.kind === 'note') ? 'Notes ' + (count((x) => x.kind === 'note') + 1) : 'Notes');
    else if (kind === 'storyline') {
      const n = count((x) => x.kind === 'storyline');
      d = SD.newStoryline('Storyline' + (n ? ' ' + (n + 1) : ''));
      const scripts = state.project.documents.filter((x) => x.kind === 'script' && SD.getScenes(x).length);
      if (scripts.length === 1) SD.syncStorylineFromScript(state.project, d, scripts[0]);
    } else if (kind === 'storyboard') {
      const n = count((x) => x.kind === 'storyboard');
      d = SD.newStoryboard('Storyboard' + (n ? ' ' + (n + 1) : ''));
      const scripts = state.project.documents.filter((x) => x.kind === 'script' && SD.getScenes(x).length);
      if (scripts.length === 1) SD.syncStoryboardFromScript(state.project, d, scripts[0]);
    } else {
      const n = count((x) => x.scriptType === kind);
      d = SD.newScript(kind, SD.SCRIPT_TYPES[kind].label + (n ? ' ' + (n + 1) : ''));
      d.titlePage.title = state.project.title !== 'Untitled Project' ? state.project.title : '';
    }
    const cur = currentDoc();
    if (cur && cur.folder) d.folder = cur.folder;
    state.project.documents.push(d);
    markDirty();
    state.view = 'script';
    selectDoc(d.id);
  }

  async function renameDoc(d) {
    const name = await promptText('Rename document', d.name);
    if (name == null || !name.trim()) return;
    d.name = name.trim();
    markDirty();
    renderDocList();
    renderView();
  }

  function moveDoc(d, dir) {
    const docs = state.project.documents;
    const i = docs.indexOf(d);
    // the neighbour in the same folder (or at the top level)
    let j = i + dir;
    while (j >= 0 && j < docs.length && (docs[j].folder || '') !== (d.folder || '')) j += dir;
    if (j < 0 || j >= docs.length) return;
    [docs[i], docs[j]] = [docs[j], docs[i]];
    markDirty();
    renderDocList();
  }

  async function deleteDoc(d) {
    const ok = await modal({
      title: 'Delete “' + d.name + '”?',
      body: 'This removes the document from the project. You can undo this only by re-opening a saved copy of the project file.',
      buttons: [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, primary: true, danger: true }],
    });
    if (!ok) return;
    const docs = state.project.documents;
    docs.splice(docs.indexOf(d), 1);
    delete editor.histories[d.id];
    if (editor.doc === d) editor.doc = null;
    markDirty();
    if (state.docId === d.id) selectDoc((docs.find((x) => x.kind === 'script') || docs[0] || { id: '__catalog' }).id);
    else renderDocList();
  }

  function duplicateDoc(d) {
    const copy = JSON.parse(JSON.stringify(d));
    copy.id = SD.uid();
    copy.name = d.name + ' (copy)';
    if (copy.elements) copy.elements.forEach((e) => { e.id = SD.uid(); });
    const docs = state.project.documents;
    docs.splice(docs.indexOf(d) + 1, 0, copy);
    markDirty();
    selectDoc(copy.id);
  }

  async function convertDoc(d) {
    const sel = h('select', { class: 'input' }, Object.entries(SD.SCRIPT_TYPES).map(([k, t]) => h('option', { value: k, selected: k === d.scriptType }, t.label)));
    const v = await modal({
      title: 'Change script type',
      body: h('div', {}, h('p', {}, 'Change the format of “' + d.name + '”. Elements that the new format does not have become Action.'), sel),
      buttons: [{ label: 'Cancel', value: null }, { label: 'Change', value: () => sel.value, primary: true }],
    });
    if (!v || v === d.scriptType) return;
    const t = SD.SCRIPT_TYPES[v];
    const oldScene = SD.SCRIPT_TYPES[d.scriptType].sceneType;
    d.elements.forEach((e) => {
      if (e.type === oldScene) e.type = t.sceneType;
      else if (!t.elements.includes(e.type)) e.type = 'action';
    });
    d.scriptType = v;
    delete editor.histories[d.id];
    editor.doc = null;
    state.editorStale = true;
    markDirty();
    renderDocList();
    renderView();
  }

  function docMenu(anchor, d) {
    const items = [
      { label: 'Rename…', run: () => renameDoc(d) },
      { label: 'Duplicate', run: () => duplicateDoc(d) },
      d.kind === 'script' ? { label: 'Change script type…', run: () => convertDoc(d) } : null,
      { label: 'Move up', run: () => moveDoc(d, -1) },
      { label: 'Move down', run: () => moveDoc(d, 1) },
      '-',
      ...state.project.folders.filter((f) => f.id !== d.folder).map((f) => ({ label: 'Move to 📁 ' + f.name, run: () => { d.folder = f.id; f.open = true; markDirty(); renderDocList(); } })),
      d.folder ? { label: 'Take out of the folder', run: () => { delete d.folder; markDirty(); renderDocList(); } } : null,
      { label: 'Move to a new folder…', run: () => addFolder(d) },
      '-',
      { label: 'Delete…', danger: true, run: () => deleteDoc(d) },
    ];
    popupMenu(anchor, items);
  }

  // ---------- scene navigator ----------
  function renderNavigator() {
    const list = $('#scene-list');
    const d = currentDoc();
    if (d && d.kind === 'storyline') {
      $('#scene-head-label').textContent = 'Moments';
      $('#scene-count').textContent = d.beats.length || '';
      const cur = storyBeatOf(d, storySel(d));
      list.replaceChildren(...(d.beats.length ? d.beats.map((b, i) => h('li', {
        class: 'scene-item' + (cur === b ? ' current' : ''),
        style: b.groups[0] && b.groups[0].color ? `--scene-color:${b.groups[0].color}` : '',
        onclick: () => { setStorySel(d, 'beat', b.id); state.storyRefresh && state.storyRefresh(); renderNavigator(); },
      }, h('span', { class: 'scene-num' }, b.sceneId ? (b.number || i + 1) : '◆'),
      h('span', { class: 'scene-text' }, b.label || (b.groups[0] && b.groups[0].label) || 'Moment ' + (i + 1)),
      h('span', { class: 'scene-len' }, b.events.length ? b.events.length + '★' : ''))) : [h('li', { class: 'side-empty' }, 'No moments yet.')]));
      return;
    }
    if (d && SD.KINDS[d.kind]) {
      const K = SD.KINDS[d.kind];
      const nav = K.navigator ? K.navigator(d) : null;
      $('#scene-head-label').textContent = nav ? nav.label : 'Scenes';
      $('#scene-count').textContent = nav && nav.items.length ? nav.items.length : '';
      list.replaceChildren(...(nav && nav.items.length ? nav.items.map((it) => h('li', {
        class: 'scene-item' + (it.current ? ' current' : ''),
        style: it.color ? `--scene-color:${it.color}` : '',
        title: it.title || '',
        onclick: it.onclick,
      }, h('span', { class: 'scene-num' }, it.num == null ? '' : it.num), h('span', { class: 'scene-text' }, it.text), h('span', { class: 'scene-len' }, it.len || ''))) : [h('li', { class: 'side-empty' }, nav ? nav.empty : 'Nothing to list here.')]));
      return;
    }
    if (d && d.kind === 'storyboard') {
      $('#scene-head-label').textContent = 'Sequences';
      $('#scene-count').textContent = d.sequences.length || '';
      const nums = SD.storyboardNumbers(state.project, d);
      const cur = state.sbSel && state.sbSel.doc === d.id ? state.sbSel.seq : null;
      list.replaceChildren(...(d.sequences.length ? d.sequences.map((s) => h('li', {
        class: 'scene-item' + (cur === s.id ? ' current' : ''),
        onclick: () => { state.sbSel = { doc: d.id, seq: s.id }; state.sbRefresh && state.sbRefresh(s.id); renderNavigator(); },
      }, h('span', { class: 'scene-num' }, nums.get(s.id)),
      h('span', { class: 'scene-text' }, s.title || h('em', {}, 'Untitled sequence')),
      h('span', { class: 'scene-len' }, s.shots.length || ''))) : [h('li', { class: 'side-empty' }, 'No sequences yet.')]));
      return;
    }
    if (!d || d.kind !== 'script') {
      $('#scene-head-label').textContent = 'Scenes';
      list.replaceChildren(h('li', { class: 'side-empty' }, isCatalog() || isHome() || isSubmit() || isWorld() || isActivity() || isIdeas() || isPitch() ? 'Pick a script to see its scenes.' : 'Notes have no scenes.'));
      $('#scene-count').textContent = '';
      return;
    }
    const scenes = SD.getScenes(d);
    bindSceneDrag();
    $('#scene-head-label').textContent = d.scriptType === 'comic' ? 'Pages' : 'Scenes';
    $('#scene-count').textContent = scenes.length || '';
    if (!scenes.length) {
      list.replaceChildren(h('li', { class: 'side-empty' }, d.scriptType === 'comic' ? 'Add a Page element to start.' : 'Type a scene heading (INT. / EXT.) to start a scene.'));
      return;
    }
    list.replaceChildren(...scenes.map((s) => {
      let label = s.el.text.trim().toUpperCase();
      if (d.scriptType === 'comic') label = 'PAGE ' + s.number + (label ? ' — ' + label : '');
      return h('li', {
        class: 'scene-item' + (s.id === state.sceneId ? ' current' : ''),
        dataset: { id: s.id },
        style: s.el.color ? `--scene-color:${s.el.color}` : '',
        title: (s.el.synopsis || label) + ' — drag to move the scene',
        draggable: 'true',
        onclick: () => goToScene(s.id),
      },
      h('span', { class: 'scene-num' }, s.number),
      h('span', { class: 'scene-text' }, label || h('em', {}, 'Untitled scene')),
      h('span', { class: 'scene-len' }, SD.eighths(s.lines)));
    }));
  }

  function highlightNav() {
    for (const li of document.querySelectorAll('#scene-list .scene-item')) {
      const on = li.dataset.id === state.sceneId;
      li.classList.toggle('current', on);
      if (on) li.scrollIntoView({ block: 'nearest' });
    }
  }

  function goToScene(id) {
    document.body.classList.remove('show-sidebar');
    if (state.view !== 'script') { state.view = 'script'; renderView(); }
    requestAnimationFrame(() => editor.goTo(id));
  }

  // =====================================================================
  // views
  // =====================================================================
  function renderView() {
    const d = currentDoc();
    if (reader.on && (!d || d.id !== reader.docId || state.view !== 'script')) stopTableRead(true);
    if (finder.open && (!d || d.kind !== 'script' || state.view !== 'script')) closeFind(false);
    if (document.body.classList.contains('focus-mode') && (!d || d.kind !== 'script' || state.view !== 'script')) toggleFocus(false);
    const showEditor = !!(d && d.kind === 'script' && state.view === 'script');
    $('#editor-wrap').hidden = !showEditor;
    $('#other-view').hidden = showEditor;
    document.body.classList.toggle('editor-mode', showEditor);
    renderTabs();
    renderToolbar();
    if (showEditor) {
      if (editor.doc !== d || state.editorStale) {
        editor.load(d);
        state.editorStale = false;
      }
    } else {
      const ov = $('#other-view');
      ov.replaceChildren();
      ov.scrollTop = 0;
      if (isCatalog()) renderCatalog(ov);
      else if (isHome()) renderHome(ov);
      else if (isSubmit()) renderSubmission(ov);
      else if (isWorld()) SD.worldUI.render(ov);
      else if (isActivity()) renderActivity(ov);
      else if (isIdeas()) renderIdeas(ov);
      else if (isPitch()) renderPitch(ov);
      else if (!d) ov.append(h('div', { class: 'empty-state' }, h('p', {}, 'This project has no documents. Use + in the sidebar to add one.')));
      else if (d.kind === 'note') renderNote(ov, d);
      else if (d.kind === 'storyline') renderStoryline(ov, d);
      else if (d.kind === 'storyboard') renderStoryboard(ov, d);
      else if (SD.KINDS[d.kind]) SD.KINDS[d.kind].render(ov, d);
      else if (state.view === 'title') renderTitleView(ov, d);
      else if (state.view === 'cards') renderCards(ov, d);
      else if (state.view === 'outline') renderOutline(ov, d);
      else if (state.view === 'arcs') renderArcs(ov, d);
      else if (state.view === 'reports') renderReports(ov, d);
      else if (state.view === 'feedback') SD.feedback.render(ov, d);
    }
    renderNavigator();
    renderInspector();
    renderStatus();
  }

  function setView(v) {
    syncEditor();
    state.view = v;
    renderView();
  }

  function renderTabs() {
    const tabs = $('#view-tabs');
    const d = currentDoc();
    if (isCatalog()) { tabs.replaceChildren(h('div', { class: 'view-title' }, '🗂️ Master Catalog')); return; }
    if (isHome()) { tabs.replaceChildren(h('div', { class: 'view-title' }, '🏠 ' + (state.project.title || 'Home'))); return; }
    if (isSubmit()) { tabs.replaceChildren(h('div', { class: 'view-title' }, '📨 Submission package')); return; }
    if (isWorld()) { SD.worldUI.tabs(tabs); return; }
    if (isPitch()) { tabs.replaceChildren(h('div', { class: 'view-title' }, '🎤 Pitch'), ...[['deck', 'Pitch deck'], ['look', 'Lookbook']].map(([k, l]) => h('button', { class: 'tab' + ((state.pitchTab || 'deck') === k ? ' active' : ''), onclick: () => { state.pitchTab = k; renderView(); } }, l))); return; }
    if (isIdeas()) { tabs.replaceChildren(h('div', { class: 'view-title' }, '💡 Ideas'), ...[['project', 'This project'], ['box', 'Idea box — any story']].map(([k, l]) => h('button', { class: 'tab' + ((state.ideasTab || 'project') === k ? ' active' : ''), onclick: () => { state.ideasTab = k; renderView(); if (k === 'box') syncIdeaBox(); } }, l))); return; }
    if (isActivity()) { tabs.replaceChildren(h('div', { class: 'view-title' }, '🕒 Activity'), ...[['log', 'When'], ['last', 'Last edited']].map(([k, l]) => h('button', { class: 'tab' + ((state.actTab || 'log') === k ? ' active' : ''), onclick: () => { state.actTab = k; renderView(); } }, l))); return; }
    if (!d) { tabs.replaceChildren(); return; }
    if (d.kind === 'note') { tabs.replaceChildren(h('div', { class: 'view-title' }, '📝 ' + d.name)); return; }
    if (SD.KINDS[d.kind]) {
      const K = SD.KINDS[d.kind];
      if (!K.tabs) { tabs.replaceChildren(h('div', { class: 'view-title' }, K.icon + ' ' + d.name)); return; }
      const cur = state.kindTab[d.kind] || K.tabs[0][0];
      tabs.replaceChildren(...K.tabs.map(([v, label]) => h('button', {
        class: 'tab' + (cur === v ? ' active' : ''),
        onclick: () => { state.kindTab[d.kind] = v; renderView(); },
      }, label)));
      return;
    }
    if (d.kind === 'storyline') {
      tabs.replaceChildren(...[['flow', 'Flow'], ['grid', 'Grid']].map(([v, label]) => h('button', {
        class: 'tab' + ((state.storyTab || 'flow') === v ? ' active' : ''),
        onclick: () => { state.storyTab = v; renderView(); },
      }, label)));
      return;
    }
    if (d.kind === 'storyboard') {
      tabs.replaceChildren(...[['board', 'Board'], ['list', 'Shot list'], ['setups', 'Shooting order'], ['lined', 'Lined script']].map(([v, label]) => h('button', {
        class: 'tab' + ((state.sbTab || 'board') === v ? ' active' : ''),
        onclick: () => { state.sbTab = v; renderView(); },
      }, label)));
      return;
    }
    const defs = [['script', 'Script'], ['title', 'Title Page'], ['outline', 'Outline'], ['cards', d.scriptType === 'comic' ? 'Page Cards' : 'Index Cards'], ['arcs', 'Arcs'], ['reports', 'Reports'], ['feedback', 'Feedback']];
    tabs.replaceChildren(...defs.map(([v, label]) => h('button', {
      class: 'tab' + (state.view === v ? ' active' : ''),
      onclick: () => setView(v),
    }, label)));
  }

  function renderToolbar() {
    const tb = $('#toolbar');
    const d = currentDoc();
    if (isWorld()) { tb.replaceChildren(...SD.worldUI.toolbar()); return; }
    if (isPitch()) { tb.replaceChildren(h('button', { class: 'btn primary small', title: 'Print, or choose “Save as PDF” — one landscape page per slide', onclick: () => printPitch() }, '🖨 Print / PDF')); return; }
    if (d && d.kind === 'storyline') {
      const refresh = () => state.storyRefresh && state.storyRefresh();
      tb.replaceChildren(
        h('button', { class: 'btn small', onclick: () => { const sel = storySel(d); const b = storyBeatOf(d, sel); storyAddBeat(d, b ? d.beats.indexOf(b) : undefined); refresh(); } }, '+ Moment'),
        h('button', { class: 'btn small', onclick: (e) => storyAddCharacterMenu(e.currentTarget, d, (row) => { setStorySel(d, 'row', row.id); refresh(); }) }, '+ Character'),
        h('button', { class: 'btn small', title: 'Pull scenes and who is in them from a script', onclick: (e) => storyBuildMenu(e.currentTarget, d, refresh) }, d.sourceId ? '⟳ Update from script' : 'Build from script…'),
        h('div', { class: 'tb-group' },
          h('button', { class: 'btn ghost small', title: 'Download as an SVG image', onclick: () => download(safeName(d.name) + '.svg', storylineSVGForExport(d), 'image/svg+xml') }, 'SVG'),
          h('button', { class: 'btn ghost small', title: 'Print or save as PDF', onclick: () => printStoryline(d) }, 'Print')));
      return;
    }
    if (d && d.kind === 'storyboard') { tb.replaceChildren(...storyboardToolbar(d)); return; }
    if (d && SD.KINDS[d.kind]) { tb.replaceChildren(...(SD.KINDS[d.kind].toolbar ? SD.KINDS[d.kind].toolbar(d) : [])); return; }
    if (d && d.kind === 'note') { tb.replaceChildren(...noteToolbar(d)); return; }
    if (d && d.kind === 'script' && state.view === 'feedback') { tb.replaceChildren(...SD.feedback.toolbar(d)); return; }
    if (!d || d.kind !== 'script' || state.view !== 'script') { tb.replaceChildren(); return; }
    const types = SD.SCRIPT_TYPES[d.scriptType];
    const sel = h('select', {
      id: 'element-select',
      class: 'select',
      title: 'Element type — Tab cycles, Ctrl+1…' + types.elements.length + ' jumps',
      onchange: (e) => editor.setType(e.target.value),
    }, types.elements.map((t, i) => h('option', { value: t }, `${SD.labelFor(d.scriptType, t)}   ⌃${i + 1}`)));
    const cur = editor.curBlock && editor.curBlock.dataset.type;
    if (cur) sel.value = cur;
    const s = state.project.settings;
    tb.replaceChildren(
      sel,
      h('button', { class: 'btn ghost small only-touch', title: 'Next element type (like Tab)', onmousedown: (e) => e.preventDefault(), onclick: () => { editor.focusEditor(); editor.handleTab(false); } }, '⇥'),
      h('div', { class: 'tb-group' },
        h('button', { class: 'icon-btn', title: 'Undo (Ctrl+Z)', 'aria-label': 'Undo', onclick: () => editor.undo() }, '↶'),
        h('button', { class: 'icon-btn', title: 'Redo (Ctrl+Y)', 'aria-label': 'Redo', onclick: () => editor.redo() }, '↷')),
      h('div', { class: 'tb-group' },
        ['b', 'i', 'u'].map((k) => h('button', { class: 'icon-btn fmt-' + k, title: { b: 'Bold (Ctrl+B)', i: 'Italic (Ctrl+I)', u: 'Underline (Ctrl+U)' }[k] + ' — select words first', 'aria-label': { b: 'Bold', i: 'Italic', u: 'Underline' }[k], onmousedown: (e) => e.preventDefault(), onclick: () => editor.format(k) }, k.toUpperCase()))),
      h('label', { class: 'tb-check', title: 'Show where every page starts' },
        h('input', { type: 'checkbox', checked: s.pageView !== false, onchange: (e) => { s.pageView = e.target.checked; markDirty(); updatePageView(); } }), 'Pages'),
      h('label', { class: 'tb-check', title: 'Show scene numbers' },
        h('input', { type: 'checkbox', checked: s.sceneNumbers, onchange: (e) => { s.sceneNumbers = e.target.checked; applyProjectSettings(); markDirty(); } }), '#'),
      h('select', { class: 'select', title: 'Zoom', onchange: (e) => applyZoom(+e.target.value) },
        [75, 90, 100, 110, 125, 150].map((z) => h('option', { value: z, selected: z === state.zoom }, z + '%'))),
      h('div', { class: 'tb-group' },
        h('button', { class: 'btn ghost small', title: 'Focus mode: only the page (Ctrl+Shift+Enter)', onclick: () => toggleFocus() }, '◎ Focus'),
        h('button', { class: 'btn ghost small' + (spell.on ? ' on' : ''), title: 'Spell check that knows your characters and places', onclick: () => toggleSpell() }, spell.on ? 'ABC ✓' : 'ABC'),
        (() => { const r = SD.currentRevision(d); const pr = SD.production(d); return h('button', { class: 'btn ghost small prod-btn', style: r ? `--rc:${r.color}` : '', title: 'Lock scene numbers and mark revisions', onclick: (e) => productionMenu(e.currentTarget, d) }, r ? '● ' + r.name : pr.locked ? '🔒 Locked' : 'Production ▾'); })(),
        h('button', { class: 'btn ghost small', title: 'Download a PDF with exact pages', onclick: () => exportPDF() }, 'PDF'),
        h('button', { class: 'btn ghost small', title: 'Find & replace (Ctrl+F, Ctrl+H)', onclick: () => openFind(false) }, '🔍 Find'),
        h('button', { class: 'btn ghost small', title: 'Comment on the selected words (Ctrl+Alt+M)', onmousedown: (e) => e.preventDefault(), onclick: addComment }, '💬 Comment'),
        commentCount(d) ? h('button', { class: 'btn ghost small', title: 'All comments in this script', onclick: () => showAllComments(d) }, commentCount(d) + ' open') : null,
        h('button', { class: 'btn ghost small', title: 'Dual dialogue: this speech happens at the same time as the one before (Ctrl+D)', onmousedown: (e) => e.preventDefault(), onclick: toggleDual }, '⇉ Dual'),
        h('button', { class: 'btn ghost small' + (reader.on ? ' primary' : ''), title: 'Table read: the script is read aloud from the cursor, one voice per character', onclick: () => (reader.on ? stopTableRead() : startTableRead()) }, reader.on ? '■ Stop reading' : '🔊 Table read'),
        h('button', { class: 'btn ghost small', title: 'For actors: run lines, sides, cue script', onclick: (e) => { syncEditor(); SD.actor.menu(e.currentTarget, d); } }, '🎭 Actors ▾')),
      h('button', { class: 'btn ghost small', title: 'Show or hide the scene panel', onclick: toggleInspector }, 'Scene panel'),
    );
  }

  function toggleInspector() {
    if (window.matchMedia('(max-width: 1100px)').matches) {
      document.body.classList.toggle('show-inspector');
      return;
    }
    const off = document.body.classList.toggle('inspector-off');
    store.set(KEYS.inspector, off ? 'off' : 'on');
  }

  // ---------- scene inspector ----------
  function renderInspector() {
    const ins = $('#inspector');
    const d = currentDoc();
    if (!d || d.kind !== 'script' || state.view !== 'script') { ins.replaceChildren(); return; }
    const scenes = SD.getScenes(d);
    const sc = scenes.find((s) => s.id === state.sceneId);
    if (!sc) {
      ins.replaceChildren(
        h('div', { class: 'ins-section' },
          h('div', { class: 'ins-kicker' }, 'Scene panel'),
          h('p', { class: 'muted' }, 'Put the cursor inside a scene to add a synopsis, a colour, notes and breakdown items (props, wardrobe…).')),
        quickHelp(d));
      return;
    }
    const e = sc.el;
    const chars = SD.sceneCharacters(d, sc);
    const items = (e.items || []).map((id) => state.project.catalog.find((c) => c.id === id)).filter(Boolean);
    const touched = () => { editor.refreshState(); markDirty(); };

    const nameInput = h('input', { class: 'input', placeholder: 'Item name', list: 'catalog-names' });
    const catSelect = h('select', { class: 'select' }, SD.CATEGORIES.filter((c) => c.breakdown && c.id !== 'character' && c.id !== 'location').concat(SD.CATEGORIES.filter((c) => c.id === 'character' || c.id === 'location'))
      .map((c) => h('option', { value: c.id }, c.one)));
    catSelect.value = state.lastBreakdownCat || 'prop';
    const datalist = h('datalist', { id: 'catalog-names' }, state.project.catalog.map((c) => h('option', { value: c.name })));
    const add = () => {
      state.lastBreakdownCat = catSelect.value;
      addBreakdownItem(e, catSelect.value, nameInput.value);
    };
    nameInput.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); add(); } });

    const grouped = new Map();
    for (const it of items) { if (!grouped.has(it.category)) grouped.set(it.category, []); grouped.get(it.category).push(it); }

    ins.replaceChildren(
      h('div', { class: 'ins-section' },
        h('div', { class: 'ins-kicker' }, `${d.scriptType === 'comic' ? 'Page' : 'Scene'} ${sc.number} · ${SD.eighths(sc.lines)} pg · p. ${sc.page}`),
        h('div', { class: 'ins-title' }, (d.scriptType === 'comic' ? 'PAGE ' + sc.number + ' ' : '') + (e.text.toUpperCase() || '') || 'Untitled scene')),
      sceneCommentsSection(d, sc),
      sceneTempSection(d, sc),
      scenePurposeSection(d, sc),
      sceneVersionsSection(d, sc),
      h('div', { class: 'ins-section' },
        h('label', { class: 'lbl' }, 'Synopsis'),
        h('textarea', { class: 'input', rows: 3, placeholder: 'What happens in this scene?', value: e.synopsis || '', oninput: (ev) => { e.synopsis = ev.target.value; touched(); } }),
        h('label', { class: 'lbl' }, 'Colour'),
        h('div', { class: 'swatches' }, SD.SCENE_COLORS.map((c) => h('button', {
          class: 'swatch' + ((e.color || '') === c ? ' on' : '') + (c ? '' : ' none'),
          style: c ? `background:${c}` : '',
          title: c ? 'Colour' : 'No colour',
          'aria-label': c ? 'Set colour ' + c : 'No colour',
          onclick: () => { if (c) e.color = c; else delete e.color; touched(); renderInspector(); renderNavigator(); },
        })))),
      h('div', { class: 'ins-section' },
        h('label', { class: 'lbl' }, 'Characters in scene'),
        chars.length ? h('div', { class: 'chips' }, chars.map((n) => {
          const item = SD.findCatalogItem(state.project, 'character', n);
          const actor = item && item.links.playedBy && state.project.catalog.find((c) => c.id === item.links.playedBy);
          return h('button', {
            class: 'chip link', style: `--chip:${SD.categoryById('character').color}`,
            title: item ? 'Open character profile' : 'Create a character profile',
            onclick: () => openCatalogItem(item ? item.id : null, { category: 'character', name: n }),
          }, n, actor ? h('span', { class: 'chip-sub' }, ' · ' + actor.name) : null);
        })) : h('p', { class: 'muted small' }, 'None yet — they appear automatically from Character elements.')),
      sceneContinuitySection(d, sc),
      h('div', { class: 'ins-section' },
        h('label', { class: 'lbl' }, 'Breakdown'),
        items.length
          ? h('div', { class: 'breakdown' }, [...grouped.entries()].map(([cat, list]) => h('div', { class: 'bd-group' },
            h('div', { class: 'bd-cat', style: `--chip:${SD.categoryById(cat).color}` }, SD.categoryById(cat).label),
            h('div', { class: 'chips' }, list.map((it) => h('span', { class: 'chip', style: `--chip:${SD.categoryById(cat).color}` },
              h('button', { class: 'chip-name', title: 'Open in catalog', onclick: () => openCatalogItem(it.id) }, it.name),
              h('button', { class: 'chip-x', title: 'Remove from scene', 'aria-label': 'Remove ' + it.name, onclick: () => { e.items = e.items.filter((x) => x !== it.id); touched(); renderInspector(); } }, '×')))))))
          : h('p', { class: 'muted small' }, 'Tag props, wardrobe, vehicles, effects… used in this scene.'),
        h('div', { class: 'bd-add' }, catSelect, nameInput, datalist,
          h('div', { class: 'bd-buttons' },
            h('button', { class: 'btn small', onclick: add }, 'Add'),
            h('button', {
              class: 'btn ghost small',
              title: 'Fill the name with the text selected in the script',
              onmousedown: (ev) => ev.preventDefault(),
              onclick: () => {
                const t = editor.lastSelectedText;
                if (!t) { toast('Select a word in the script first.'); return; }
                nameInput.value = t.replace(/\s+/g, ' ').slice(0, 60);
                nameInput.focus();
              },
            }, 'Use selection')))),
      h('div', { class: 'ins-section' },
        h('label', { class: 'lbl' }, 'Scene notes'),
        h('textarea', { class: 'input', rows: 4, placeholder: 'Ideas, research, production notes…', value: e.notes || '', oninput: (ev) => { e.notes = ev.target.value; touched(); } })),
    );
  }

  // ---------- scene versions: alternatives of a scene you can switch between ----------
  const cloneEls = (els, freshIds) => els.map((e) => Object.assign(JSON.parse(JSON.stringify(e)), freshIds ? { id: SD.uid() } : {}));
  const countWords = (els) => els.reduce((n, e) => n + ((e.text || '').match(/[\p{L}\p{N}'’-]+/gu) || []).length, 0);

  function sceneVersionsSection(d, sc) {
    const e = sc.el;
    const versions = (e.versions = Array.isArray(e.versions) ? e.versions : []);
    const curName = e.versionName || 'Version 1';
    const body = () => { syncEditor(); const s2 = SD.getScenes(d).find((x) => x.id === sc.id); return s2 ? d.elements.slice(s2.start + 1, s2.end) : []; };
    const touched = () => { editor.refreshState(); markDirty(); renderInspector(); };
    const save = async () => {
      const name = await promptText('Name this version', versions.length ? 'Version ' + (versions.length + 2) : 'Version 2');
      if (name == null) return;
      if (!e.versionName) e.versionName = 'Version 1';
      versions.push({ id: SD.uid(), name: name.trim() || 'Version ' + (versions.length + 2), created: new Date().toISOString(), elements: cloneEls(body(), true) });
      touched();
      toast('Saved a copy. Keep editing — you can switch back any time.');
    };
    const use = (v) => {
      syncEditor();
      const s2 = SD.getScenes(d).find((x) => x.id === sc.id);
      if (!s2) return;
      const open = editor.doc === d && !state.editorStale;
      if (open) editor.pushUndo(editor.snapshot());
      const current = d.elements.slice(s2.start + 1, s2.end);
      versions.splice(versions.indexOf(v), 1, { id: SD.uid(), name: curName, created: new Date().toISOString(), elements: cloneEls(current) });
      const taken = new Set(d.elements.filter((x, i) => i <= s2.start || i >= s2.end).map((x) => x.id));
      const incoming = cloneEls(v.elements).map((x) => (taken.has(x.id) ? Object.assign(x, { id: SD.uid() }) : x));
      d.elements.splice(s2.start + 1, s2.end - s2.start - 1, ...(incoming.length ? incoming : [{ id: SD.uid(), type: 'action', text: '' }]));
      e.versionName = v.name;
      if (open) { editor.render(); editor.lastState = editor.snapshot(); editor.goTo(sc.id); } else state.editorStale = true;
      state.sceneId = sc.id;
      markDirty();
      refreshDerived();
      renderInspector();
      toast(`Now using “${v.name}”. “${curName}” is kept as a version.`);
    };
    const compare = (v) => {
      const cur = body();
      const texts = (els) => new Set(els.map((x) => x.text.trim()).filter(Boolean));
      const a = texts(cur), b = texts(v.elements);
      const col = (title, els, other) => {
        const page = h('div', { class: 'script-text vc-page' });
        page.dataset.scriptType = d.scriptType;
        for (const x of els) {
          const div = h('div', { class: 'el' + (x.text.trim() && !other.has(x.text.trim()) ? ' vc-diff' : '') });
          div.dataset.type = x.type;
          if (x.text) SD.fillFormatted(div, x.text, x.fmt); else div.textContent = '\u00a0';
          page.append(div);
        }
        return h('div', { class: 'vc-col' }, h('div', { class: 'vc-head' }, h('strong', {}, title), h('span', { class: 'muted small' }, ` ${countWords(els)} words`)), page);
      };
      modal({ title: 'Compare versions of scene ' + sc.number, wide: true, body: h('div', {}, h('p', { class: 'muted small' }, 'Highlighted lines are only in that version.'), h('div', { class: 'vc' }, col(curName + ' (in use)', cur, b), col(v.name, v.elements, a))), buttons: [{ label: 'Close', value: true, primary: true }] });
    };
    return h('div', { class: 'ins-section' },
      h('div', { class: 'cm-head-row' }, h('label', { class: 'lbl' }, 'Versions of this scene'),
        h('button', { class: 'btn ghost small', title: 'Keep a copy of the scene as it is now, then try something different', onclick: save }, '+ Save a version')),
      versions.length
        ? [h('div', { class: 'ver-row on' }, h('span', { class: 'ver-name' }, '✓ ' + curName), h('span', { class: 'muted small' }, 'in use · ' + countWords(body()) + ' words')),
          ...versions.map((v) => h('div', { class: 'ver-row' },
            h('span', { class: 'ver-name' }, v.name),
            h('span', { class: 'muted small' }, countWords(v.elements) + ' words · ' + fmtDate(v.created)),
            h('span', { class: 'ver-btns' },
              h('button', { class: 'btn ghost small', onclick: () => compare(v) }, 'Compare'),
              h('button', { class: 'btn small', onclick: () => use(v) }, 'Use'),
              h('button', { class: 'icon-btn', title: 'More', 'aria-label': 'Version options', onclick: (ev) => popupMenu(ev.currentTarget, [
                { label: 'Rename…', run: async () => { const n2 = await promptText('Rename version', v.name); if (n2 && n2.trim()) { v.name = n2.trim(); touched(); } } },
                { label: 'Delete version', danger: true, run: () => { e.versions = versions.filter((x) => x !== v); if (!e.versions.length) { delete e.versions; delete e.versionName; } touched(); } },
              ]) }, '⋯'))))]
        : h('p', { class: 'muted small' }, 'Want to try the scene another way? Save a version first; you can switch between versions and compare them.'));
  }

  function quickHelp(d) {
    const t = SD.SCRIPT_TYPES[d.scriptType];
    return h('div', { class: 'ins-section' },
      h('div', { class: 'ins-kicker' }, 'Keys'),
      h('ul', { class: 'keys' },
        h('li', {}, h('kbd', {}, 'Enter'), ' next element'),
        h('li', {}, h('kbd', {}, 'Tab'), ' change element'),
        h('li', {}, h('kbd', {}, 'Shift+Tab'), ' previous element'),
        h('li', {}, h('kbd', {}, 'Ctrl+1…' + t.elements.length), ' pick element'),
        h('li', {}, h('kbd', {}, 'Enter'), ' on an empty line switches to ' + (d.scriptType === 'comic' ? 'Action' : 'Action / Scene Heading'))));
  }

  function addBreakdownItem(sceneEl, category, name) {
    name = (name || '').trim();
    if (!name) { toast('Type a name for the item first.'); return; }
    const cat = state.project.catalog;
    let item = cat.find((c) => c.category === category && c.name.trim().toUpperCase() === name.toUpperCase());
    if (!item) { item = SD.newCatalogItem(category, name); cat.push(item); }
    sceneEl.items = sceneEl.items || [];
    if (!sceneEl.items.includes(item.id)) sceneEl.items.push(item.id);
    editor.refreshState();
    markDirty();
    renderInspector();
    renderDocList();
    $('#inspector input[list]')?.focus();
  }

  // ---------- Title page ----------
  function titlePageNode(tp) {
    const lines = (s) => String(s || '').split('\n').map((l) => h('div', {}, l || ' '));
    return h('div', { class: 'title-page script-font' },
      h('div', { class: 'tp-center' },
        h('div', { class: 'tp-title' }, lines(tp.title || 'Untitled')),
        tp.credit ? h('div', { class: 'tp-credit' }, lines(tp.credit)) : null,
        tp.author ? h('div', { class: 'tp-author' }, lines(tp.author)) : null,
        tp.source ? h('div', { class: 'tp-source' }, lines(tp.source)) : null),
      tp.episode ? h('div', { class: 'tp-episode' }, lines(tp.episode)) : null,
      h('div', { class: 'tp-contact' }, lines(tp.contact)),
      h('div', { class: 'tp-draft' }, lines(tp.draftDate)));
  }

  function renderTitleView(root, d) {
    const tp = d.titlePage;
    const preview = h('div', { class: 'page title-preview' });
    const upd = () => preview.replaceChildren(titlePageNode(tp));
    upd();
    const field = (label, key, opts = {}) => h('label', { class: 'field' },
      h('span', { class: 'lbl' }, label),
      h(opts.multi ? 'textarea' : 'input', {
        class: 'input', value: tp[key] || '', rows: opts.rows || 3, placeholder: opts.ph || '',
        oninput: (e) => { tp[key] = e.target.value; markDirty(); upd(); },
      }));
    root.append(h('div', { class: 'title-view' },
      h('div', { class: 'form-card' },
        h('h2', {}, 'Title page'),
        h('p', { class: 'muted' }, 'Printed as the first page when you print or export.'),
        field('Title', 'title', { multi: true, rows: 2, ph: 'THE TITLE' }),
        SD.SCRIPT_TYPES[d.scriptType].tv ? field('Episode', 'episode', { multi: true, rows: 2, ph: 'Episode 101\n“Pilot”' }) : null,
        field('Credit', 'credit', { ph: 'Written by' }),
        field('Author(s)', 'author', { multi: true, rows: 2 }),
        field('Based on / source', 'source', { multi: true, rows: 2, ph: 'Based on the novel by…' }),
        field('Draft / date', 'draftDate', { ph: 'First Draft — ' + new Date().toLocaleDateString() }),
        field('Contact', 'contact', { multi: true, rows: 4, ph: 'Name\nemail@example.com\nPhone' }),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: tp.enabled !== false, onchange: (e) => { tp.enabled = e.target.checked; markDirty(); } }), ' Include title page when printing / exporting')),
      h('div', { class: 'preview-wrap' }, preview)));
  }

  // ---------- Index cards ----------
  function moveScene(d, from, to) {
    const scenes = SD.getScenes(d);
    if (from === to || !scenes[from]) return;
    const pre = d.elements.slice(0, scenes[0].start);
    const chunks = scenes.map((s) => d.elements.slice(s.start, s.end));
    const [c] = chunks.splice(from, 1);
    chunks.splice(to, 0, c);
    d.elements = pre.concat(...chunks);
  }

  function renderCards(root, d) {
    const scenes = SD.getScenes(d);
    const comic = d.scriptType === 'comic';
    const st = SD.SCRIPT_TYPES[d.scriptType].sceneType;
    const changed = () => { state.editorStale = true; markDirty(); renderNavigatorSoon(); };
    let dragFrom = null;
    const addScene = () => {
      d.elements.push({ id: SD.uid(), type: st, text: comic ? '' : 'INT. ' }, { id: SD.uid(), type: comic ? 'panel' : 'action', text: '' });
      changed();
      renderView();
    };
    const grid = h('div', { class: 'cards' }, scenes.map((s, i) => {
      const chars = SD.sceneCharacters(d, s);
      const card = h('div', {
        class: 'card', draggable: true, style: s.el.color ? `--scene-color:${s.el.color}` : '',
        ondragstart: (e) => { dragFrom = i; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); card.classList.add('dragging'); },
        ondragend: () => card.classList.remove('dragging'),
        ondragover: (e) => { if (dragFrom == null) return; e.preventDefault(); card.classList.add('drop-target'); },
        ondragleave: () => card.classList.remove('drop-target'),
        ondrop: (e) => { e.preventDefault(); card.classList.remove('drop-target'); if (dragFrom == null) return; moveScene(d, dragFrom, i); dragFrom = null; changed(); renderView(); },
      },
      h('div', { class: 'card-top' },
        h('span', { class: 'card-num' }, (comic ? 'Page ' : '') + s.number),
        h('span', { class: 'card-len' }, SD.eighths(s.lines) + ' pg'),
        s.el.temp != null ? h('span', { class: 'card-temp', style: `--t:${s.el.temp}`, title: 'Scene temperature (0 calm – 10 intense)' }, '🌡 ' + s.el.temp) : null,
        h('button', { class: 'icon-btn', title: 'Open in script', 'aria-label': 'Open in script', onclick: () => goToScene(s.id) }, '↗')),
      h('input', {
        class: 'card-heading', value: s.el.text, placeholder: comic ? 'Page notes' : 'SCENE HEADING', draggable: false,
        oninput: (e) => { s.el.text = e.target.value; changed(); },
      }),
      h('textarea', {
        class: 'card-syn', placeholder: 'Synopsis…', value: s.el.synopsis || '', rows: 4, draggable: false,
        oninput: (e) => { s.el.synopsis = e.target.value; changed(); },
      }),
      chars.length ? h('div', { class: 'card-chars' }, chars.join(' · ')) : null);
      // allow text selection inside fields without starting a drag
      card.querySelectorAll('input,textarea').forEach((f) => {
        f.addEventListener('mousedown', () => { card.draggable = false; });
        f.addEventListener('blur', () => { card.draggable = true; });
      });
      return card;
    }), h('button', { class: 'card add-card', onclick: addScene }, '+ Add ' + (comic ? 'page' : 'scene')));
    root.append(h('div', { class: 'view-pad' },
      h('div', { class: 'view-head' },
        h('h2', {}, comic ? 'Page cards' : 'Index cards'),
        h('p', { class: 'muted' }, `${scenes.length} ${comic ? 'pages' : 'scenes'} · drag cards to reorder ${comic ? 'pages' : 'scenes'} in the script.`)),
      grid));
  }
  const renderNavigatorSoon = debounce(() => renderNavigator(), 300);

  // ---------- Reports ----------
  function characterStats(d) {
    const stats = new Map();
    const scenes = SD.getScenes(d);
    const sceneOf = (i) => { let n = 0; for (const s of scenes) if (s.start <= i) n = s.number; return n; };
    let cur = null;
    d.elements.forEach((e, i) => {
      if (e.type === 'character') {
        const n = SD.charName(e.text);
        if (!n) { cur = null; return; }
        if (!stats.has(n)) stats.set(n, { name: n, speeches: 0, words: 0, scenes: new Set(), first: sceneOf(i) });
        cur = stats.get(n);
        cur.speeches++;
        cur.scenes.add(sceneOf(i));
      } else if (e.type === 'dialogue' && cur) {
        cur.words += (e.text.match(/\S+/g) || []).length;
      } else if (e.type !== 'parenthetical') cur = null;
    });
    return [...stats.values()].sort((a, b) => b.words - a.words);
  }

  function reportTable(headers, rows) {
    return h('table', { class: 'report' },
      h('thead', {}, h('tr', {}, headers.map((x) => h('th', {}, x)))),
      h('tbody', {}, rows.length ? rows.map((r) => h('tr', {}, r.map((c) => h('td', {}, c)))) : h('tr', {}, h('td', { colSpan: headers.length, class: 'muted' }, 'Nothing to show yet.'))));
  }

  function buildReport(d, tab) {
    const scenes = SD.getScenes(d);
    if (tab === 'health') return healthReport(d);
    if (tab === 'pacing') return pacingReport(d);
    if (tab === 'setups') return setupsReport(d);
    if (tab === 'continuity') return continuityReport(d);
    if (tab === 'scenes') {
      return reportTable(['#', 'Scene', 'Page', 'Length', 'Characters', 'Synopsis'], scenes.map((s) => [
        s.number, s.el.text.toUpperCase() || '—', s.page, SD.eighths(s.lines), SD.sceneCharacters(d, s).join(', '), s.el.synopsis || '',
      ]));
    }
    if (tab === 'characters') {
      return reportTable(['Character', 'Speeches', 'Words spoken', 'Scenes', 'First appears'], characterStats(d).map((c) => [
        c.name, c.speeches, c.words, c.scenes.size, c.first ? 'Scene ' + c.first : 'Before first scene',
      ]));
    }
    if (tab === 'locations') {
      const locs = new Map();
      for (const s of scenes) {
        const p = SD.parseSceneHeading(s.el.text);
        const key = p.location || '—';
        if (!locs.has(key)) locs.set(key, { name: key, settings: new Set(), times: new Set(), scenes: [], lines: 0 });
        const l = locs.get(key);
        if (p.setting) l.settings.add(p.setting);
        if (p.time) l.times.add(p.time);
        l.scenes.push(s.number);
        l.lines += s.lines;
      }
      return reportTable(['Location', 'Int / Ext', 'Times', 'Scenes', 'Total length'], [...locs.values()].sort((a, b) => b.scenes.length - a.scenes.length).map((l) => [
        l.name, [...l.settings].join(', '), [...l.times].join(', '), l.scenes.join(', '), SD.eighths(l.lines) + ' pg',
      ]));
    }
    // breakdown
    const wrap = h('div', { class: 'bd-report' });
    for (const s of scenes) {
      const items = (s.el.items || []).map((id) => state.project.catalog.find((c) => c.id === id)).filter(Boolean);
      const chars = SD.sceneCharacters(d, s);
      const groups = new Map();
      if (chars.length) groups.set('character', chars);
      for (const it of items) { if (!groups.has(it.category)) groups.set(it.category, []); if (!groups.get(it.category).includes(it.name)) groups.get(it.category).push(it.name); }
      wrap.append(h('section', { class: 'bd-sheet' },
        h('div', { class: 'bd-sheet-head' },
          h('strong', {}, `Scene ${s.number}`), ' ', s.el.text.toUpperCase() || '—',
          h('span', { class: 'muted' }, ` · ${SD.eighths(s.lines)} pg · page ${s.page}`)),
        s.el.synopsis ? h('p', { class: 'bd-syn' }, s.el.synopsis) : null,
        groups.size
          ? h('div', { class: 'bd-grid' }, [...groups.entries()].map(([cat, names]) => h('div', { class: 'bd-cell', style: `--chip:${SD.categoryById(cat).color}` },
            h('div', { class: 'bd-cat' }, SD.categoryById(cat).label), h('div', {}, names.join(', ')))))
          : h('p', { class: 'muted small' }, 'No breakdown items tagged.')));
    }
    if (!scenes.length) wrap.append(h('p', { class: 'muted' }, 'No scenes yet.'));
    return wrap;
  }

  function renderReports(root, d) {
    const tabs = [['health', 'Health'], ['pacing', 'Pacing'], ['setups', 'Setups & payoffs'], ['continuity', 'Continuity'], ['scenes', 'Scenes'], ['characters', 'Characters'], ['locations', 'Locations'], ['breakdown', 'Breakdown sheets']];
    const words = SD.wordCount(d);
    const est = SD.estimate(d);
    const scenes = SD.getScenes(d);
    root.append(h('div', { class: 'view-pad' },
      h('div', { class: 'view-head' },
        h('h2', {}, 'Reports'),
        h('div', { class: 'stats' },
          stat('Pages (est.)', est.pages), stat('Scenes', scenes.length), stat('Words', words.toLocaleString()), stat('Speaking characters', characterStats(d).length))),
      h('div', { class: 'subtabs' },
        tabs.map(([k, l]) => h('button', { class: 'tab' + (state.reportTab === k ? ' active' : ''), onclick: () => { state.reportTab = k; renderView(); } }, l)),
        state.reportTab === 'characters' ? h('button', { class: 'btn small push-right', onclick: () => voiceCheck() }, '🗣 Voice check') : null,
        h('button', { class: 'btn small push-right', onclick: () => printReport(d) }, 'Print / PDF')),
      buildReport(d, state.reportTab)));
  }
  const stat = (label, value) => h('div', { class: 'stat' }, h('div', { class: 'stat-v' }, value), h('div', { class: 'stat-l' }, label));

  // ---------- Storyline (character flow chart) ----------
  const storySel = (d) => (state.storySel && state.storySel.doc === d.id ? state.storySel : { doc: d.id });
  const setStorySel = (d, type, id) => { state.storySel = { doc: d.id, type, id }; };

  function storyBeatOf(d, sel) {
    if (sel.type === 'beat') return d.beats.find((b) => b.id === sel.id);
    if (sel.type === 'group') return d.beats.find((b) => b.groups.some((g) => g.id === sel.id));
    if (sel.type === 'event') return d.beats.find((b) => b.events.some((e) => e.id === sel.id));
    return null;
  }

  function storyAddCharacterMenu(anchor, d, done) {
    const p = state.project;
    const used = new Set(d.rows.map((r) => r.charId).filter(Boolean));
    const usedNames = new Set(d.rows.map((r) => SD.storyRowName(p, r).toUpperCase()));
    const chars = p.catalog.filter((c) => c.category === 'character' && !used.has(c.id) && !usedNames.has(c.name.toUpperCase()))
      .sort((a, b) => a.name.localeCompare(b.name));
    const add = (row) => { d.rows.push(row); markDirty(); done(row); };
    const items = chars.map((c) => ({ label: c.name || 'Unnamed', run: () => add({ id: SD.uid(), name: c.name, charId: c.id, color: SD.nextStoryColor(d) }) }));
    if (items.length) items.push('-');
    items.push({
      label: 'New character…', run: async () => {
        const name = await promptText('New character in this storyline', '');
        if (!name || !name.trim()) return;
        const c = SD.findCatalogItem(p, 'character', name);
        add({ id: SD.uid(), name: name.trim().toUpperCase(), charId: c ? c.id : null, color: SD.nextStoryColor(d) });
      },
    });
    popupMenu(anchor, items);
  }

  function storyBuildMenu(anchor, d, done) {
    const scripts = state.project.documents.filter((x) => x.kind === 'script');
    if (!scripts.length) { toast('There is no script in this project yet.'); return; }
    popupMenu(anchor, scripts.map((s) => ({
      label: (s.id === d.sourceId ? '✓ ' : '') + s.name + ' — ' + SD.getScenes(s).length + ' scenes',
      run: () => { const r = SD.syncStorylineFromScript(state.project, d, s); markDirty(); toast(`Synced with “${s.name}”: ${r.scenes} scenes${r.added ? `, ${r.added} new` : ''}.`); done(); },
    })));
  }

  // Put a character into one group of a moment (or take them out with gi = -1).
  function storySetMembership(beat, rowId, gi) {
    beat.groups.forEach((g, i) => {
      const had = g.members.includes(rowId);
      if (i === gi && !had) { g.members.push(rowId); if (g.fromScript) g.manual = [...new Set([...(g.manual || []), rowId])]; }
      if (i !== gi && had) { g.members = g.members.filter((x) => x !== rowId); if (g.manual) g.manual = g.manual.filter((x) => x !== rowId); }
    });
  }

  function renderStoryline(root, d) {
    const p = state.project;
    const canvas = h('div', { class: 'story-canvas' });
    const panel = h('aside', { class: 'story-panel' });
    root.append(h('div', { class: 'story' }, canvas, panel));
    const tab = state.storyTab || 'flow';

    const changed = () => { markDirty(); drawCanvas(); renderNavigatorSoon(); renderStatusSoon(); };
    const select = (type, id) => { setStorySel(d, type, id); drawCanvas(); drawPanel(); };
    const full = () => { drawCanvas(); drawPanel(); renderNavigatorSoon(); renderStatusSoon(); };
    state.storyRefresh = full;

    const drawCanvas = () => {
      const sel = storySel(d);
      if (!d.beats.length || !d.rows.length) {
        const scripts = p.documents.filter((x) => x.kind === 'script' && SD.getScenes(x).length);
        canvas.replaceChildren(h('div', { class: 'empty-state story-empty' },
          h('div', { class: 'empty-icon' }, '〰️'),
          h('h3', {}, 'Draw how your characters move through the story'),
          h('p', { class: 'muted' }, 'Each character is a line. Lines run together when characters share a moment and split when they go separate ways. Mark meetings, conflicts and turning points on the lines.'),
          h('div', { class: 'row-gap center' },
            scripts.length ? h('button', { class: 'btn primary', onclick: (e) => storyBuildMenu(e.currentTarget, d, full) }, 'Build from a script…') : null,
            h('button', { class: 'btn', onclick: (e) => storyAddCharacterMenu(e.currentTarget, d, (row) => { setStorySel(d, 'row', row.id); full(); }) }, '+ Add character'),
            h('button', { class: 'btn', onclick: () => { storyAddBeat(d); full(); } }, '+ Add moment')),
          h('p', { class: 'muted small' }, `${d.rows.length} characters · ${d.beats.length} moments`)));
        return;
      }
      if (tab === 'grid') { canvas.replaceChildren(storyGrid(d, sel, select, changed, full)); return; }
      const { svg } = SD.renderStorylineSVG(p, d, { selection: sel });
      const sx = canvas.scrollLeft, sy = canvas.scrollTop;
      canvas.innerHTML = svg;
      canvas.scrollLeft = sx; canvas.scrollTop = sy;
    };

    canvas.addEventListener('click', (e) => {
      if (tab !== 'flow') return;
      const t = e.target.closest('[data-event],[data-group],[data-row],[data-beat]');
      if (!t) { select(null, null); return; }
      if (t.dataset.event) select('event', t.dataset.event);
      else if (t.dataset.group) select('group', t.dataset.group);
      else if (t.dataset.row) select('row', t.dataset.row);
      else select('beat', t.dataset.beat);
    });

    const drawPanel = () => panel.replaceChildren(...storyPanel(d, storySel(d), { select, changed, full }));
    full();
  }

  function storyAddBeat(d, afterIdx) {
    const b = { id: SD.uid(), label: '', groups: [{ id: SD.uid(), label: '', members: [] }], events: [] };
    const i = afterIdx == null ? d.beats.length : afterIdx + 1;
    d.beats.splice(i, 0, b);
    markDirty();
    setStorySel(d, 'beat', b.id);
    return b;
  }

  function storyGrid(d, sel, select, changed, full) {
    const p = state.project;
    const head = h('tr', {}, h('th', { class: 'sg-corner' }, 'Character / moment'),
      d.beats.map((b, i) => h('th', { class: 'sg-beat' + (storyBeatOf(d, sel) === b ? ' on' : '') + (b.orphan ? ' orphan' : '') },
        h('button', { onclick: () => select('beat', b.id), title: b.label },
          h('span', { class: 'sg-num' }, b.sceneId ? 'Sc ' + (b.number || i + 1) : '◆ ' + (i + 1)),
          h('span', { class: 'sg-lbl' }, b.label || (b.groups[0] && b.groups[0].label) || 'Moment')))),
      h('th', { class: 'sg-add' }, h('button', { class: 'icon-btn', title: 'Add moment', 'aria-label': 'Add moment', onclick: () => { storyAddBeat(d); full(); } }, '+')));
    const rows = d.rows.map((r) => h('tr', { class: sel.type === 'row' && sel.id === r.id ? 'on' : '' },
      h('th', { class: 'sg-name' }, h('button', { onclick: () => select('row', r.id) }, h('span', { class: 'sg-dot', style: `background:${r.color}` }), SD.storyRowName(p, r))),
      d.beats.map((b) => {
        const gi = b.groups.findIndex((g) => g.members.includes(r.id));
        const evs = b.events.filter((e) => e.rows.includes(r.id));
        const g = b.groups[gi];
        return h('td', {},
          h('button', {
            class: 'sg-cell' + (gi >= 0 ? ' in' : ''),
            style: gi >= 0 ? `--c:${r.color}` : '',
            title: gi >= 0 ? (b.groups.length > 1 ? `In “${g.label || 'group ' + (gi + 1)}” — click to move` : 'Present — click to remove') : 'Not here — click to add',
            onclick: () => {
              if (!b.groups.length) b.groups.push({ id: SD.uid(), label: '', members: [] });
              const next = gi + 1 >= b.groups.length ? -1 : gi + 1;
              storySetMembership(b, r.id, next);
              changed();
              full();
            },
          }, gi >= 0 && b.groups.length > 1 ? String.fromCharCode(65 + gi) : '', evs.map((e) => h('span', { class: 'sg-ev', title: e.label }, (SD.STORY_EVENT_KINDS.find((k) => k.id === e.kind) || {}).icon || '●'))));
      })));
    return h('div', { class: 'story-grid-wrap' },
      h('table', { class: 'story-grid' }, h('thead', {}, head), h('tbody', {}, rows)),
      h('p', { class: 'muted small sg-help' }, 'Click a cell to put a character in a moment. When a moment has several groups (A, B…), clicking moves the character to the next group, then out.'));
  }

  function storyChips(d, selected, onToggle) {
    const p = state.project;
    return h('div', { class: 'chips toggle-chips' }, d.rows.map((r) => {
      const on = selected.includes(r.id);
      return h('button', { class: 'chip toggle' + (on ? ' on' : ''), style: `--chip:${r.color}`, 'aria-pressed': String(on), onclick: () => onToggle(r.id, !on) }, SD.storyRowName(p, r));
    }));
  }

  function storyPanel(d, sel, ui) {
    const p = state.project;
    const sec = (...kids) => h('div', { class: 'ins-section' }, ...kids);
    const s = d.settings;

    if (sel.type === 'row') {
      const r = d.rows.find((x) => x.id === sel.id);
      if (!r) { ui.select(null, null); return []; }
      const c = r.charId && p.catalog.find((x) => x.id === r.charId);
      const idx = d.rows.indexOf(r);
      const count = d.beats.filter((b) => b.groups.some((g) => g.members.includes(r.id))).length;
      const evCount = d.beats.reduce((n, b) => n + b.events.filter((e) => e.rows.includes(r.id)).length, 0);
      return [
        sec(h('div', { class: 'ins-kicker' }, 'Character line'),
          c ? h('div', { class: 'ins-title' }, c.name)
            : h('input', { class: 'input', value: r.name, placeholder: 'Name', oninput: (e) => { r.name = e.target.value; ui.changed(); } }),
          h('p', { class: 'muted small' }, `In ${count} of ${d.beats.length} moments · ${evCount} events`),
          h('div', { class: 'row-gap' },
            c ? h('button', { class: 'btn small', onclick: () => openCatalogItem(c.id) }, 'Open profile')
              : h('button', { class: 'btn small', onclick: () => { const it = SD.findCatalogItem(p, 'character', r.name) || SD.newCatalogItem('character', r.name.toUpperCase()); if (!p.catalog.includes(it)) p.catalog.push(it); r.charId = it.id; ui.changed(); ui.full(); renderDocList(); } }, 'Create catalog profile'))),
        sec(h('label', { class: 'lbl' }, 'Colour'),
          h('div', { class: 'swatches' }, SD.STORY_PALETTE.map((col) => h('button', { class: 'swatch' + (r.color === col ? ' on' : ''), style: `background:${col}`, 'aria-label': 'Colour ' + col, onclick: () => { r.color = col; ui.changed(); ui.full(); } })))),
        sec(h('label', { class: 'lbl' }, 'Order'),
          h('p', { class: 'muted small' }, 'Lines are sorted to avoid crossings; this order is the starting point.'),
          h('div', { class: 'row-gap' },
            h('button', { class: 'btn small', disabled: idx === 0, onclick: () => { d.rows.splice(idx, 1); d.rows.splice(idx - 1, 0, r); ui.changed(); ui.full(); } }, '↑ Up'),
            h('button', { class: 'btn small', disabled: idx === d.rows.length - 1, onclick: () => { d.rows.splice(idx, 1); d.rows.splice(idx + 1, 0, r); ui.changed(); ui.full(); } }, '↓ Down'),
            h('button', {
              class: 'btn small danger', onclick: () => {
                d.rows.splice(idx, 1);
                for (const b of d.beats) { b.groups.forEach((g) => { g.members = g.members.filter((x) => x !== r.id); }); b.events.forEach((e) => { e.rows = e.rows.filter((x) => x !== r.id); }); }
                ui.select(null, null); ui.changed();
              },
            }, 'Remove from storyline'))),
      ];
    }

    const beat = storyBeatOf(d, sel);
    if (beat) {
      const bi = d.beats.indexOf(beat);
      const script = beat.sceneId && p.documents.find((x) => x.id === d.sourceId);
      const groups = beat.groups.map((g, gi) => h('div', { class: 'sp-card' + (sel.type === 'group' && sel.id === g.id ? ' on' : ''), style: `--chip:${g.color || '#8b8d98'}` },
        h('div', { class: 'sp-card-head' },
          h('span', { class: 'sp-badge' }, beat.groups.length > 1 ? String.fromCharCode(65 + gi) : '●'),
          h('input', { class: 'lbl-input', value: g.label, placeholder: beat.groups.length > 1 ? 'Where / which group?' : 'Where are they? (optional)', oninput: (e) => { g.label = e.target.value; ui.changed(); } }),
          h('button', { class: 'icon-btn', title: 'Delete group', 'aria-label': 'Delete group', onclick: () => { beat.groups.splice(gi, 1); ui.changed(); ui.full(); } }, '×')),
        storyChips(d, g.members, (id, on) => { storySetMembership(beat, id, on ? gi : -1); ui.changed(); ui.full(); }),
        g.fromScript ? h('div', { class: 'help-text' }, 'From the script — characters with dialogue in the scene.') : null));
      const events = beat.events.map((e, ei) => h('div', { class: 'sp-card ev' + (sel.type === 'event' && sel.id === e.id ? ' on' : '') },
        h('div', { class: 'sp-card-head' },
          h('select', { class: 'select small', onchange: (ev) => { e.kind = ev.target.value; ui.changed(); } }, SD.STORY_EVENT_KINDS.map((k) => h('option', { value: k.id, selected: k.id === e.kind }, k.icon + ' ' + k.label))),
          h('button', { class: 'icon-btn', title: 'Delete event', 'aria-label': 'Delete event', onclick: () => { beat.events.splice(ei, 1); ui.changed(); ui.full(); } }, '×')),
        h('input', { class: 'input', value: e.label, placeholder: 'What happens? e.g. “Tom tells Mary the truth”', oninput: (ev) => { e.label = ev.target.value; ui.changed(); } }),
        h('div', { class: 'help-text' }, 'Who is affected?'),
        storyChips(d, e.rows, (id, on) => { e.rows = on ? [...e.rows, id] : e.rows.filter((x) => x !== id); ui.changed(); ui.full(); })));
      return [
        sec(h('div', { class: 'ins-kicker' }, beat.sceneId ? `Scene ${beat.number || bi + 1} · from “${script ? script.name : 'script'}”` : `Moment ${bi + 1}`),
          beat.orphan ? h('p', { class: 'warn small' }, 'This scene is no longer in the script.') : null,
          h('textarea', { class: 'input', rows: 2, value: beat.label, placeholder: 'Name this moment', oninput: (e) => { beat.label = e.target.value; if (beat.sceneId) beat.customLabel = true; ui.changed(); } }),
          h('div', { class: 'row-gap' },
            beat.sceneId && script && !beat.orphan ? h('button', { class: 'btn small', onclick: () => { state.docId = script.id; state.view = 'script'; renderDocList(); renderView(); requestAnimationFrame(() => editor.goTo(beat.sceneId)); } }, 'Go to scene') : null,
            h('button', { class: 'btn small', disabled: bi === 0, title: 'Move earlier', onclick: () => { d.beats.splice(bi, 1); d.beats.splice(bi - 1, 0, beat); ui.changed(); ui.full(); } }, '←'),
            h('button', { class: 'btn small', disabled: bi === d.beats.length - 1, title: 'Move later', onclick: () => { d.beats.splice(bi, 1); d.beats.splice(bi + 1, 0, beat); ui.changed(); ui.full(); } }, '→'),
            h('button', { class: 'btn small', title: 'Insert a new moment after this one', onclick: () => { storyAddBeat(d, bi); ui.full(); } }, '+ After'),
            h('button', { class: 'btn small danger', onclick: () => { d.beats.splice(bi, 1); ui.select(null, null); ui.changed(); } }, 'Delete'))),
        sec(h('label', { class: 'lbl' }, 'Who is together?'),
          h('p', { class: 'muted small' }, 'Characters in the same group are drawn as one bundle. Add a second group when characters are in different places at the same time.'),
          groups,
          h('button', { class: 'btn ghost small', onclick: () => { beat.groups.push({ id: SD.uid(), label: '', members: [] }); ui.changed(); ui.full(); } }, '+ Add a group')),
        sec(h('label', { class: 'lbl' }, 'Events'),
          h('p', { class: 'muted small' }, 'Meetings, fights, discoveries… marked on the lines of the characters they affect.'),
          events,
          h('button', { class: 'btn ghost small', onclick: () => { const ev = { id: SD.uid(), kind: 'meet', label: '', rows: [...new Set(beat.groups.flatMap((g) => g.members))] }; beat.events.push(ev); setStorySel(d, 'event', ev.id); ui.changed(); ui.full(); } }, '+ Add an event')),
      ];
    }

    // nothing selected: overview
    return [
      sec(h('div', { class: 'ins-kicker' }, 'Storyline'),
        h('p', { class: 'muted small' }, 'Click a line, a moment header, a group or an event to edit it. Use the Grid tab to quickly tick who is in each moment.')),
      sec(h('label', { class: 'lbl' }, `Characters (${d.rows.length})`),
        h('div', { class: 'story-rowlist' }, d.rows.map((r) => h('button', { class: 'story-rowbtn', onclick: () => ui.select('row', r.id) }, h('span', { class: 'sg-dot', style: `background:${r.color}` }), SD.storyRowName(p, r)))),
        h('button', { class: 'btn ghost small', onclick: (e) => storyAddCharacterMenu(e.currentTarget, d, (row) => { ui.select('row', row.id); ui.changed(); }) }, '+ Add character')),
      sec(h('label', { class: 'lbl' }, 'Script'),
        h('p', { class: 'muted small' }, d.sourceId ? `Linked to “${(p.documents.find((x) => x.id === d.sourceId) || {}).name || 'a deleted script'}”. Update to pull in new scenes and who is in them; your own moments, groups and events are kept.` : 'Build moments from the scenes of a script, or draw everything by hand.'),
        h('button', { class: 'btn small', onclick: (e) => storyBuildMenu(e.currentTarget, d, ui.full) }, d.sourceId ? 'Update from script…' : 'Build from a script…')),
      sec(h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: s.showAbsent, onchange: (e) => { s.showAbsent = e.target.checked; ui.changed(); } }), ' Show characters when they are off-screen (thin dashed line)'),
        h('label', { class: 'lbl' }, 'Moment width'),
        h('input', { type: 'range', min: 90, max: 280, step: 10, value: s.colWidth, oninput: (e) => { s.colWidth = +e.target.value; ui.changed(); } })),
    ];
  }

  function storylineSVGForExport(d) {
    const { svg } = SD.renderStorylineSVG(state.project, d, { forExport: true });
    return svg.replace(/^<svg([^>]*)>/, `<svg$1><style>${SD.STORY_SVG_STYLE}</style>`);
  }

  function printStoryline(d) {
    const root = $('#print-root');
    root.className = 'print-story';
    const wrapEl = h('div', { class: 'print-story-svg' });
    wrapEl.innerHTML = storylineSVGForExport(d);
    const svgEl = wrapEl.querySelector('svg');
    svgEl.removeAttribute('width'); svgEl.removeAttribute('height');
    root.replaceChildren(h('h1', {}, (state.project.title || '') + ' — ' + d.name), wrapEl);
    const pageStyle = $('#page-size-style');
    const before = pageStyle.textContent;
    pageStyle.textContent = `@page { size: ${state.project.settings.pageSize === 'a4' ? 'A4' : 'letter'} landscape; margin: 0.5in; }`;
    window.addEventListener('afterprint', () => { pageStyle.textContent = before; }, { once: true });
    window.print();
  }

  // ---------- Storyboard ----------
  const sbSel = (d) => (state.sbSel && state.sbSel.doc === d.id ? state.sbSel : { doc: d.id });
  const sbSource = (d) => state.project.documents.find((x) => x.id === d.sourceId && x.kind === 'script') || null;
  const sbMeta = (shot) => [shot.shotType, shot.move, shot.lens, shot.duration ? shot.duration + 's' : ''].filter(Boolean).join(' · ');
  function sbFind(d, shotId) {
    for (const seq of d.sequences) {
      const index = seq.shots.findIndex((x) => x.id === shotId);
      if (index >= 0) return { seq, shot: seq.shots[index], index };
    }
    return null;
  }
  const sbShotNo = (d, seq, index) => SD.storyboardNumbers(state.project, d).get(seq.id) + SD.shotLetters(index);
  const sbFrameKids = (shot, empty) => [
    shot.image ? h('img', { src: shot.image, alt: '' }) : null,
    shot.composed ? h('img', { class: 'sb-drawing sb-composed', src: shot.composed, alt: '' }) : null,
    shot.drawing ? h('img', { class: 'sb-drawing', src: shot.drawing, alt: '' }) : null,
    !shot.image && !shot.drawing && !shot.composed && empty ? h('span', { class: 'sb-frame-empty' }, empty) : null,
  ];
  // the people in a sequence: who speaks in its scene, or in its shots
  function sbNames(d, seq) {
    const script = sbSource(d);
    const out = script && seq.sceneId ? SD.shots.sceneSpeakers(script, seq.sceneId) : [];
    for (const x of seq.shots) for (const l of SD.shots.dialogueOf(x)) if (!out.includes(l.who)) out.push(l.who);
    if (seq.branch) {
      const bd = state.project.documents.find((x) => x.id === seq.branch.doc);
      const n = bd && bd.nodes.find((x) => x.id === seq.branch.node);
      if (n) for (const m of n.text.matchAll(/^([A-ZÀ-Þ][A-ZÀ-Þ0-9 .'’-]{1,30})\s*$/gm)) { const w = m[1].trim(); if (!/^(INT|EXT)\b/.test(w) && !out.includes(w)) out.push(w); }
    }
    return out;
  }
  // coverage templates for a sequence
  function sbCoverageMenu(anchor, d, seq, done) {
    const names = sbNames(d, seq);
    const script = sbSource(d);
    popupMenu(anchor, [
      { label: names.length ? 'People in this scene: ' + names.slice(0, 5).join(', ') : 'No speaking parts found — names are placeholders', disabled: true },
      '-',
      ...SD.shots.COVERAGE.map((t) => ({
        label: t.label + ' — ' + t.help,
        run: () => {
          const shots = SD.shots.coverageShots(t, names, script, seq.sceneId);
          seq.shots.push(...shots);
          state.sbSel = { doc: d.id, seq: seq.id, shot: shots[0].id };
          markDirty();
          toast(`Added ${shots.length} shots. Shots with the same setup number are filmed from the same camera position.`);
          done();
        },
      })),
    ]);
  }
  const sbCompose = (d, seq, shot, ui) => {
    const f = sbFind(d, shot.id);
    return SD.shots.compose(d, shot, { no: f ? sbShotNo(d, f.seq, f.index) : '', names: sbNames(d, seq), changed: () => ui.changed(), sync: (field) => ui.sync(shot, field) });
  };
  // all shots in order, with their numbers
  const sbFlat = (d, onlySeq) => { const nums = SD.storyboardNumbers(state.project, d); return d.sequences.filter((s) => !onlySeq || s.id === onlySeq).flatMap((seq) => seq.shots.map((shot, i) => ({ seq, shot, no: nums.get(seq.id) + SD.shotLetters(i) }))); };
  function sbViewfinder(d, fromShotId) {
    const list = sbFlat(d);
    if (!list.length) { toast('Add shots first: the viewfinder shows one shot at a time.'); return; }
    SD.shots.viewfinder({
      list, ratio: SD.FRAME_RATIOS[d.ratio], at: Math.max(0, list.findIndex((x) => x.shot.id === fromShotId)),
      save: (shot, url, lens, info) => { shot.image = url; if (!shot.lens) shot.lens = lens; shot.photo = info; markDirty(); if (state.sbRefresh) state.sbRefresh(); },
    });
  }
  function sbExportMenu(anchor, d) {
    const nums = SD.storyboardNumbers(state.project, d);
    const game = d.sequences.some((s) => s.branch);
    popupMenu(anchor, [
      { label: 'Print or PDF…', run: () => printStoryboard(d) },
      { label: 'Shot list (CSV spreadsheet)', run: () => download(safeName(d.name) + ' - shot list.csv', sbShotListCSV(d), 'text/csv;charset=utf-8') },
      { label: 'Animatic as a video…', run: () => SD.shots.exportVideo({ list: sbFlat(d), ratio: SD.FRAME_RATIOS[d.ratio], name: d.name, guide: d.guide }) },
      { label: '👥 Crew page — one file to send to the crew…', run: () => sbCrewPage(d) },
      { label: 'Subtitles of the dialogue (.srt / .vtt)…', run: () => SD.subtitles.open(d.id) },
      '-',
      { label: (game ? '🎮 ' : '') + 'Cutscene sheet for Unity / a game engine (JSON)…', run: async () => {
        const cImg = h('input', { type: 'checkbox' });
        const cGame = h('input', { type: 'checkbox', checked: game, disabled: !game });
        const ok = await modal({ title: 'Cutscene sheet', body: h('div', { class: 'print-opts' },
          h('p', { class: 'muted small' }, 'Every sequence becomes a cutscene: its shots with start times, lengths, shot size, focal length, angle, camera move and rig, and every line of dialogue with a voice-over ID. Whoever builds it in Unity Timeline / Cinemachine or Unreal Sequencer can follow it shot by shot.'),
          h('label', { class: 'check' }, cGame, ' Only sequences that are cutscenes of a branching story'),
          h('label', { class: 'check' }, cImg, ' Put the pictures in the file (bigger file)')),
          buttons: [{ label: 'Cancel', value: false }, { label: 'Voice lines (CSV)', value: 'vo' }, { label: 'Download JSON', value: true, primary: true }] });
        if (!ok) return;
        const sheet = SD.shots.cutsceneSheet(state.project, d, nums, { images: cImg.checked, onlyGame: cGame.checked });
        if (!sheet.cutscenes.length) { toast('There are no shots to export.'); return; }
        if (ok === 'vo') download(safeName(d.name) + ' - voice lines.csv', SD.shots.voiceLinesCSV(sheet), 'text/csv;charset=utf-8');
        else download(safeName(d.name) + ' - cutscenes.json', JSON.stringify(sheet, null, 2), 'application/json');
      } },
    ]);
  }
  // the storyboard and shot list as one web page the crew opens on their phone, without Scriptdesk
  async function sbCrewPage(d) {
    const shots = d.sequences.flatMap((s) => s.shots);
    if (!shots.length) { toast('Add shots first.'); return; }
    const bytes = shots.reduce((n, x) => n + (x.image || '').length + (x.composed || '').length + (x.drawing || '').length, 0) * 0.75;
    const mb = bytes / 1048576;
    const cImg = h('input', { type: 'checkbox', checked: mb < 40 });
    const cDone = h('input', { type: 'checkbox' });
    const probe = typeof File === 'function' ? new File(['x'], 'x.html', { type: 'text/html' }) : null;
    const canShare = !!(probe && navigator.canShare && navigator.canShare({ files: [probe] }));
    const ok = await modal({ title: 'Crew page', body: h('div', { class: 'print-opts' },
      h('p', { class: 'muted small' }, 'One web page with every shot: frames, shot size, lens, camera, setup, sound and notes. Send it to the crew (mail, chat, a shared drive). It opens in any browser, also on a phone, without Scriptdesk or GitHub. They can search, pick a shoot day and tick shots off; they can’t change the plan. When the plan changes, send a new one.'),
      h('label', { class: 'check' }, cImg, ` With the pictures${bytes > 2e5 ? ' (about ' + (mb < 1 ? Math.max(1, Math.round(mb * 10) / 10) : Math.round(mb)) + ' MB)' : ''}`),
      h('label', { class: 'check' }, cDone, ' Leave out shots that are in the can')),
      buttons: [{ label: 'Cancel', value: false }, canShare ? { label: 'Share…', value: 'share' } : null, { label: 'Download', value: true, primary: true }].filter(Boolean) });
    if (!ok) return;
    const html = SD.shots.crewPage(state.project, d, { nums: SD.storyboardNumbers(state.project, d), images: cImg.checked, skipDone: cDone.checked });
    const name = safeName([state.project.title, d.name, 'crew'].filter(Boolean).join(' - ')) + '.html';
    if (ok === 'share') {
      try { await navigator.share({ files: [new File([html], name, { type: 'text/html' })], title: d.name }); return; }
      catch (e) { if (e && e.name === 'AbortError') return; }
    }
    download(name, html, 'text/html;charset=utf-8');
  }
  const isImageFile = (f) => f && /^image\//.test(f.type);

  function storyboardToolbar(d) {
    const refresh = () => state.sbRefresh && state.sbRefresh();
    return [
      h('button', { class: 'btn small', onclick: () => { sbAddSequence(d); refresh(); } }, '+ Sequence'),
      h('button', { class: 'btn small', onclick: () => { sbAddShot(d); refresh(); } }, '+ Shot'),
      h('button', { class: 'btn small', title: 'Make a sequence for every scene of a script', onclick: (e) => sbBuildMenu(e.currentTarget, d, refresh) }, d.sourceId ? '⟳ Update from script' : 'Build from script…'),
      h('div', { class: 'tb-group' },
        h('button', { class: 'btn ghost small', title: 'Play the shots one after another, like an animatic — with voices or your guide track', onclick: () => sbPlay(d, sbSel(d).shot) }, '▶ Play'),
        h('button', { class: 'btn ghost small', title: 'Use your phone or webcam as a viewfinder: frame the shot on location and take its picture', onclick: () => sbViewfinder(d, sbSel(d).shot) }, '📷 Viewfinder'),
        h('button', { class: 'btn ghost small', title: 'On set: the day’s shots in shooting order, with takes and notes', onclick: () => SD.shots.onSet(d, { nums: SD.storyboardNumbers(state.project, d), changed: () => markDirty(), refresh: () => state.sbRefresh && state.sbRefresh() }) }, '🎬 On set'),
        h('button', { class: 'btn ghost small', title: 'Print, CSV, video, cutscene sheet', onclick: (e) => sbExportMenu(e.currentTarget, d) }, 'Export ▾')),
    ];
  }

  function sbBuildMenu(anchor, d, done) {
    const scripts = state.project.documents.filter((x) => x.kind === 'script');
    if (!scripts.length) { toast('There is no script in this project yet.'); return; }
    popupMenu(anchor, scripts.map((s) => ({
      label: (s.id === d.sourceId ? '✓ ' : '') + s.name + ' — ' + SD.getScenes(s).length + ' scenes',
      run: () => { const r = SD.syncStoryboardFromScript(state.project, d, s); markDirty(); toast(`Synced with “${s.name}”: ${r.scenes} scenes${r.added ? `, ${r.added} new` : ''}.`); done(); },
    })));
  }

  function sbAddSequence(d) {
    const sel = sbSel(d);
    const cur = d.sequences.findIndex((s) => s.id === sel.seq);
    const seq = { id: SD.uid(), title: '', shots: [] };
    d.sequences.splice(cur >= 0 ? cur + 1 : d.sequences.length, 0, seq);
    state.sbSel = { doc: d.id, seq: seq.id };
    markDirty();
    return seq;
  }

  // New shot after the selected one, or at the end of the selected / given sequence.
  function sbAddShot(d, seq, props) {
    const sel = sbSel(d);
    let at;
    if (!seq) {
      const f = sel.shot && sbFind(d, sel.shot);
      if (f) { seq = f.seq; at = f.index + 1; }
      else seq = d.sequences.find((s) => s.id === sel.seq) || d.sequences[d.sequences.length - 1];
    }
    if (!seq) seq = sbAddSequence(d);
    const shot = SD.newShot(props);
    seq.shots.splice(at == null ? seq.shots.length : at, 0, shot);
    state.sbSel = { doc: d.id, seq: seq.id, shot: shot.id, focus: true };
    markDirty();
    return shot;
  }

  function sbDraft(d, seq, done) {
    const script = sbSource(d);
    const shots = script && seq.sceneId ? SD.draftShotsForScene(script, seq.sceneId) : [];
    if (!shots.length) { toast('This scene has no action or dialogue to turn into shots yet.'); return; }
    seq.shots.push(...shots);
    markDirty();
    toast(`Drafted ${shots.length} shots from the scene. Change or delete them as you like.`);
    done();
  }

  async function sbImageFrom(fileOrBlob) {
    try { return await SD.imageToDataUrl(fileOrBlob, 1280); } catch (e) { toast('That picture could not be read.'); return null; }
  }

  function sbPickImage(shot, ui, field = 'image') {
    const inp = h('input', { type: 'file', accept: 'image/*' });
    inp.addEventListener('change', async () => {
      const f = inp.files[0];
      if (!f) return;
      const url = await sbImageFrom(f);
      if (url) { shot[field] = url; if (field === 'image') delete shot.photo; ui.changed(); ui.sync(shot, field); }
    });
    inp.click();
  }

  function renderStoryboard(root, d) {
    const canvas = h('div', { class: 'sb-canvas' });
    const panel = h('aside', { class: 'story-panel sb-panel' });
    const shell = h('div', { class: 'story sb' }, canvas, panel);
    root.append(shell);
    const tab = state.sbTab || 'board';

    const draw = () => {
      const top = canvas.scrollTop;
      canvas.replaceChildren(tab === 'list' ? sbList(d, ui) : tab === 'setups' ? sbSetups(d, ui) : tab === 'lined' ? SD.shots.linedView(d, { script: sbSource(d), nums: SD.storyboardNumbers(state.project, d), selShot: sbSel(d).shot, select: (seq, shot) => { state.sbSel = { doc: d.id, seq, shot }; ui.full(); }, changed: () => ui.changed(), full: () => ui.full() }) : sbBoard(d, ui));
      canvas.scrollTop = top;
    };
    const drawPanel = () => panel.replaceChildren(...sbPanel(d, ui));
    const ui = {
      // Selecting only moves the highlight, so a caption you are typing in keeps its focus.
      select(sel) {
        state.sbSel = Object.assign({ doc: d.id }, sel);
        for (const el of canvas.querySelectorAll('.on[data-card], .on[data-seqhead], tr.on')) el.classList.remove('on');
        if (sel.shot) canvas.querySelectorAll(`[data-card="${sel.shot}"]`).forEach((el) => el.classList.add('on'));
        else if (sel.seq) canvas.querySelectorAll(`[data-seqhead="${sel.seq}"]`).forEach((el) => el.classList.add('on'));
        drawPanel();
        renderNavigator();
      },
      changed() { markDirty(); renderStatusSoon(); renderNavigatorSoon(); },
      full() { draw(); drawPanel(); renderNavigator(); renderStatus(); applyFocus(); },
      // Copy a changed value into every other control that shows it.
      sync(shot, field) {
        for (const el of shell.querySelectorAll(`[data-shot="${shot.id}"][data-field="${field}"]`)) if (el !== document.activeElement) el.value = shot[field] == null ? '' : shot[field];
        for (const el of shell.querySelectorAll(`[data-shot="${shot.id}"][data-meta]`)) el.textContent = sbMeta(shot);
        if (field === 'duration') for (const el of shell.querySelectorAll('[data-total]')) el.textContent = SD.formatSeconds(SD.storyboardStats(d).seconds);
        if (field === 'image' || field === 'drawing' || field === 'diagram' || field === 'composed') {
          for (const el of shell.querySelectorAll(`[data-shot="${shot.id}"][data-frame]`)) el.replaceChildren(...sbFrameKids(shot, el.dataset.frame));
          drawPanel();
        }
      },
    };
    // after adding a shot, put the cursor in its caption
    const applyFocus = () => {
      const s = state.sbSel;
      if (!s || s.doc !== d.id || !s.focus) return;
      delete s.focus;
      const el = canvas.querySelector(`[data-card="${s.shot}"]`);
      if (el) { el.scrollIntoView({ block: 'nearest' }); const cap = el.querySelector('textarea'); if (cap) cap.focus({ preventScroll: true }); }
    };
    state.sbRefresh = (seqId) => {
      ui.full();
      if (seqId) { const el = canvas.querySelector(`[data-seqhead="${seqId}"]`); if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
    };

    // pictures dropped from your computer, and shots dragged to a new place
    let dragShot = null;
    const clearMarks = () => canvas.querySelectorAll('.drop-before, .drop-after, .drop-img, .drop-seq').forEach((el) => el.classList.remove('drop-before', 'drop-after', 'drop-img', 'drop-seq'));
    const dropSpot = (e) => {
      const card = e.target.closest('[data-card]');
      const strip = e.target.closest('[data-seq]');
      if (card) { const r = card.getBoundingClientRect(); return { card, strip, after: e.clientX > r.left + r.width / 2 }; }
      return strip ? { strip } : null;
    };
    canvas.addEventListener('dragstart', (e) => {
      const fr = e.target.closest && e.target.closest('[data-card] .sb-frame');
      if (!fr) return;
      dragShot = fr.closest('[data-card]').dataset.card;
      e.dataTransfer.setData('text/x-scriptdesk-shot', dragShot);
      e.dataTransfer.effectAllowed = 'move';
      fr.closest('[data-card]').classList.add('dragging');
    });
    canvas.addEventListener('dragend', () => { dragShot = null; clearMarks(); canvas.querySelectorAll('.dragging').forEach((el) => el.classList.remove('dragging')); });
    canvas.addEventListener('dragover', (e) => {
      const files = !dragShot && [...e.dataTransfer.types].includes('Files');
      if (!files && !dragShot) return;
      e.stopPropagation();
      const spot = dropSpot(e);
      clearMarks();
      if (!spot) { if (files) e.dataTransfer.dropEffect = 'none'; e.preventDefault(); return; }
      e.preventDefault();
      if (files) { (spot.card || spot.strip).classList.add(spot.card ? 'drop-img' : 'drop-seq'); e.dataTransfer.dropEffect = 'copy'; }
      else if (spot.card) spot.card.classList.add(spot.after ? 'drop-after' : 'drop-before');
      else spot.strip.classList.add('drop-seq');
    });
    canvas.addEventListener('drop', async (e) => {
      const spot = dropSpot(e);
      const moving = dragShot;
      dragShot = null;
      const files = moving ? [] : [...(e.dataTransfer.files || [])].filter(isImageFile);
      clearMarks();
      if (!files.length && !moving) { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); e.stopPropagation(); toast('Only pictures can be dropped on the storyboard.'); } return; }
      e.preventDefault();
      e.stopPropagation();
      if (!spot) return;
      const seq = d.sequences.find((s) => s.id === spot.strip.dataset.seq);
      if (!seq) return;
      let index = spot.card ? seq.shots.findIndex((x) => x.id === spot.card.dataset.card) + (spot.after ? 1 : 0) : seq.shots.length;
      if (moving) {
        const f = sbFind(d, moving);
        if (!f) return;
        f.seq.shots.splice(f.index, 1);
        if (f.seq === seq && f.index < index) index--;
        seq.shots.splice(index, 0, f.shot);
        state.sbSel = { doc: d.id, seq: seq.id, shot: f.shot.id };
        ui.changed(); ui.full();
        return;
      }
      // a picture dropped on a shot fills that shot; more pictures (or dropped on a gap) become new shots
      let first = files;
      if (spot.card) {
        const shot = seq.shots.find((x) => x.id === spot.card.dataset.card);
        const url = await sbImageFrom(files[0]);
        if (url) { shot.image = url; delete shot.photo; }
        first = files.slice(1);
        index = seq.shots.indexOf(shot) + 1;
        state.sbSel = { doc: d.id, seq: seq.id, shot: shot.id };
      }
      for (const f of first) {
        const url = await sbImageFrom(f);
        if (!url) continue;
        const shot = SD.newShot({ image: url, caption: '' });
        seq.shots.splice(index++, 0, shot);
        state.sbSel = { doc: d.id, seq: seq.id, shot: shot.id };
      }
      ui.changed(); ui.full();
    });

    ui.full();
  }

  // Paste a picture into the selected shot (bound once, works while a storyboard is open).
  document.addEventListener('paste', async (e) => {
    const d = currentDoc();
    if (!d || d.kind !== 'storyboard' || !state.sbRefresh) return;
    const items = [...(e.clipboardData ? e.clipboardData.items : [])];
    const item = items.find((it) => it.kind === 'file' && /^image\//.test(it.type));
    if (!item) return;
    // text pasted into a field stays text
    if (e.target.closest && e.target.closest('input, textarea, [contenteditable]') && items.some((it) => it.type === 'text/plain')) return;
    const sel = sbSel(d);
    e.preventDefault();
    const url = await sbImageFrom(item.getAsFile());
    if (!url) return;
    const f = sel.shot && sbFind(d, sel.shot);
    if (f) { f.shot.image = url; delete f.shot.photo; }
    else sbAddShot(d, null, { image: url });
    markDirty();
    state.sbRefresh();
    toast('Picture pasted.');
  });

  function sbField(tag, shot, field, ui, props = {}, kids = []) {
    const el = h(tag, Object.assign({}, props, {
      dataset: { shot: shot.id, field },
      oninput: (e) => {
        shot[field] = props.type === 'number' ? Math.max(0, Math.round((+e.target.value || 0) * 10) / 10) : e.target.value;
        ui.changed();
        ui.sync(shot, field);
      },
    }), kids);
    el.value = shot[field] == null ? '' : shot[field];
    return el;
  }
  const sbTypeSelect = (shot, ui, cls) => sbField('select', shot, 'shotType', ui, { class: cls, title: 'Shot type' },
    [h('option', { value: '' }, '— Shot type —'), SD.SHOT_TYPES.map((t) => h('option', { value: t.abbr }, `${t.abbr} · ${t.label}`))]);
  const sbMoveSelect = (shot, ui, cls) => sbField('select', shot, 'move', ui, { class: cls, title: 'Camera movement' },
    [h('option', { value: '' }, '— Camera —'), SD.CAMERA_MOVES.map((m) => h('option', { value: m }, m))]);
  const sbAngleSelect = (shot, ui, cls) => sbField('select', shot, 'angle', ui, { class: cls, title: 'Camera angle' },
    [h('option', { value: '' }, '— Angle —'), SD.CAMERA_ANGLES.map((m) => h('option', { value: m }, m))]);
  const sbGearSelect = (shot, ui, cls) => sbField('select', shot, 'gear', ui, { class: cls, title: 'Camera support' },
    [h('option', { value: '' }, '— Gear —'), SD.CAMERA_GEAR.map(([m, min]) => h('option', { value: m }, `${m} (~${min} min to set up)`))]);

  // the shooting order: shots grouped by camera setup, with the time it takes
  function sbSetups(d, ui) {
    const nums = SD.storyboardNumbers(state.project, d);
    const st = SD.storyboardShotSettings(d);
    const seqs = d.sequences.filter((s) => s.shots.length);
    if (!seqs.length) return h('div', { class: 'empty-state' }, h('p', {}, 'No shots yet. Add them on the Board or Shot list tab.'));
    let all = 0;
    const blocks = seqs.map((seq) => {
      const groups = SD.setupsOf(d, seq);
      const total = groups.reduce((n, g) => n + g.minutes, 0);
      all += total;
      return h('section', { class: 'chart-card sl-setups' },
        h('div', { class: 'sl-setups-head' },
          h('h3', {}, (seq.sceneId ? 'Scene ' : 'Sequence ') + nums.get(seq.id) + ' — ' + (seq.title || 'Untitled')),
          h('span', { class: 'muted small' }, `${groups.length} setup${groups.length === 1 ? '' : 's'} · ${seq.shots.length} shots · ≈ ${SD.formatMinutes(total)}`),
          h('button', { class: 'btn ghost small', title: 'Give shots with the same framing, lens, angle and gear the same setup number', onclick: () => { SD.autoSetups(seq); ui.changed(); ui.full(); } }, 'Number setups')),
        h('table', { class: 'report' }, h('thead', {}, h('tr', {}, ['Setup', 'Shots', 'Gear', 'Time'].map((x) => h('th', {}, x)))),
          h('tbody', {}, groups.map((g) => h('tr', {},
            h('td', { class: 'sl-setup-no' }, g.setup || h('span', { class: 'muted' }, '—')),
            h('td', {}, g.shots.map((x) => h('div', { class: 'sl-shotline' + (x.shot.done ? ' done' : '') },
              h('label', { class: 'check', title: 'Shot' }, h('input', { type: 'checkbox', checked: !!x.shot.done, onchange: (e) => { x.shot.done = e.target.checked; ui.changed(); e.target.closest('.sl-shotline').classList.toggle('done', x.shot.done); } }),
                h('b', {}, nums.get(seq.id) + SD.shotLetters(x.index))),
              ' ', [x.shot.shotType, x.shot.lens, x.shot.angle, x.shot.move].filter(Boolean).join(' · '), x.shot.caption ? h('span', { class: 'muted' }, ' — ' + x.shot.caption.slice(0, 80)) : null))),
            h('td', {}, g.gear || h('span', { class: 'muted' }, '—')),
            h('td', { class: 'num' }, SD.formatMinutes(g.minutes)))))));
    });
    const num = (key, label, help) => h('label', { title: help }, h('span', { class: 'lbl' }, label), h('input', { class: 'input small', type: 'number', min: 0, value: st[key], onchange: (e) => { d.shotSettings = Object.assign({}, d.shotSettings || {}, { [key]: Math.max(0, +e.target.value || 0) }); ui.changed(); ui.full(); } }));
    return h('div', { class: 'sl-wrap' },
      h('div', { class: 'sl-setup-bar' },
        h('p', { class: 'muted small' }, 'Shots that share a setup are filmed together, whatever their order in the edit. Moving the camera to a new setup takes the most time. The schedule uses these times.'),
        h('div', { class: 'row-gap' }, num('takes', 'Takes per shot', 'How many takes you usually need'), num('resetMin', 'Minutes between takes', 'Reset, notes, playback'), num('setupMin', 'Setup minutes (no gear set)', 'Moving lights and camera for a new setup')),
        h('p', {}, h('b', {}, 'All together: ≈ ' + SD.formatMinutes(all)))),
      blocks);
  }

  // The shot's camera setup: a live view of a setup in a sketch (or an old-style picture).
  function sbSetupSection(d, seq, shot, index, no, ui) {
    const sketches = state.project.documents.filter((x) => x.kind === 'sketch');
    const ref = shot.setupRef;
    const sk = ref && sketches.find((x) => x.id === ref.sketch);
    const st = sk && sk.setups.find((x) => x.id === ref.setup);
    const parts = [h('label', { class: 'lbl' }, 'Camera setup')];
    const prevRef = () => { for (let i = index - 1; i >= 0; i--) if (seq.shots[i].setupRef) return seq.shots[i].setupRef; return null; };
    const create = (sk2) => {
      const pr = prevRef();
      const copy = pr && pr.sketch === sk2.id && sk2.setups.some((x) => x.id === pr.setup) ? pr.setup : null;
      const st2 = SD.sketchSetups.create(sk2, 'Shot ' + no, copy);
      shot.setupRef = { sketch: sk2.id, setup: st2.id };
      markDirty();
      SD.sketchSetups.open(sk2.id, st2.id);
      toast(copy ? 'Copied the previous shot’s setup. Move the camera and actors for this shot.' : 'Place the camera and actors for shot ' + no + '. Walls and furniture you draw are shared by every setup.');
    };
    const newSetup = (anchor) => {
      const pr = prevRef();
      const ordered = sketches.slice().sort((a, b) => (pr && b.id === pr.sketch) - (pr && a.id === pr.sketch));
      popupMenu(anchor, [
        ...ordered.map((sk2) => ({ label: 'In 📐 ' + sk2.name, run: () => create(sk2) })),
        ordered.length ? '-' : null,
        { label: 'In a new sketch…', run: () => { const sk2 = SD.KINDS.sketch.create(state.project, (seq.title ? seq.title.slice(0, 40) : 'Set') + ' — plan'); state.project.documents.push(sk2); renderDocList(); create(sk2); } },
      ]);
    };
    const linkMenu = (anchor) => popupMenu(anchor, sketches.flatMap((sk2) => sk2.setups.map((st2) => ({ label: sk2.name + ' › ' + st2.name, run: () => { shot.setupRef = { sketch: sk2.id, setup: st2.id }; ui.changed(); ui.full(); } }))));
    if (sk && st) {
      const box = h('button', { class: 'sb-diagram live', title: 'Open this setup in the sketch', onclick: () => SD.sketchSetups.open(sk.id, st.id) });
      box.innerHTML = SD.sketchSVG(sk, { forExport: true, setup: st.id });
      const info = SD.shots.setupInfo(state.project, shot);
      const cross = SD.shots.lineCrossings(state.project, seq).get(shot.id);
      parts.push(box,
        h('p', { class: 'muted small' }, `“${st.name}” in 📐 ${sk.name}. Changes you make there show up here.`),
        info && info.size ? h('div', { class: 'sb-camnote' }, `The camera sees ${info.person.label || 'someone'} at ${info.metres} m with a ${info.focal}mm lens: about ${/^e/i.test(SD.shotTypeLabel(info.size)) ? 'an' : 'a'} `, h('b', {}, SD.shotTypeLabel(info.size).toLowerCase() + ' (' + info.size + ')'), '. ',
          shot.shotType !== info.size ? h('button', { class: 'btn ghost small', onclick: () => { shot.shotType = info.size; if (!shot.lens) shot.lens = info.focal + 'mm'; ui.changed(); ui.full(); } }, 'Use ' + info.size) : null)
          : info && info.cam ? h('p', { class: 'muted small' }, 'Nobody stands in front of the camera in this setup.') : null,
        cross ? h('p', { class: 'warn small' }, `⚠ The camera crossed the 180° line since shot ${sbShotNo(d, seq, cross.prevIndex)}: ${cross.a} and ${cross.b} swap sides on screen. Keep the camera on one side of the line between them, or show the move.`) : null,
        h('div', { class: 'row-gap' },
          h('button', { class: 'btn small', onclick: () => SD.sketchSetups.open(sk.id, st.id) }, 'Open setup'),
          sketches.some((x) => x.setups.length > 1) ? h('button', { class: 'btn ghost small', onclick: (e) => linkMenu(e.currentTarget) }, 'Use another…') : null,
          h('button', { class: 'btn ghost small', onclick: () => { delete shot.setupRef; ui.changed(); ui.full(); } }, 'Unlink')));
    } else {
      if (ref) parts.push(h('p', { class: 'warn small' }, 'The linked setup was deleted.'));
      if (shot.diagram) parts.push(h('div', { class: 'sb-diagram' }, h('img', { src: shot.diagram, alt: 'Camera setup' })));
      else parts.push(h('p', { class: 'muted small' }, 'Plan where the camera and actors stand. Draw the set once in a sketch; every shot gets its own setup on it.'));
      parts.push(h('div', { class: 'row-gap' },
        h('button', { class: 'btn small primary', onclick: (e) => newSetup(e.currentTarget) }, '+ New setup for this shot'),
        sketches.some((x) => x.setups.length) ? h('button', { class: 'btn small', onclick: (e) => linkMenu(e.currentTarget) }, 'Link a setup…') : null,
        h('button', { class: 'btn ghost small', onclick: () => sbPickImage(shot, ui, 'diagram') }, shot.diagram ? 'Change picture…' : 'Or use a picture…'),
        shot.diagram ? h('button', { class: 'btn ghost small', onclick: () => { shot.diagram = ''; ui.changed(); ui.sync(shot, 'diagram'); } }, 'Remove picture') : null));
    }
    return h('div', { class: 'ins-section' }, ...parts);
  }

  function sbBoard(d, ui) {
    const sel = sbSel(d);
    const nums = SD.storyboardNumbers(state.project, d);
    const script = sbSource(d);
    const board = h('div', { class: 'sb-board size-' + d.settings.size + (d.settings.details ? '' : ' no-details'), style: `--ratio:${SD.FRAME_RATIOS[d.ratio]}` });
    if (!d.sequences.length) {
      const scripts = state.project.documents.filter((x) => x.kind === 'script' && SD.getScenes(x).length);
      board.append(h('div', { class: 'empty-state story-empty' },
        h('div', { class: 'empty-icon' }, '🎞️'),
        h('h3', {}, 'Plan your shots'),
        h('p', { class: 'muted' }, 'A storyboard has a sequence for each scene, and a row of shots in each sequence. Give every shot a picture — a photo, a sketch you draw here, or anything you paste — and say what the camera does.'),
        h('div', { class: 'row-gap center' },
          scripts.length ? h('button', { class: 'btn primary', onclick: (e) => sbBuildMenu(e.currentTarget, d, ui.full) }, 'Build from a script…') : null,
          h('button', { class: 'btn', onclick: () => { sbAddSequence(d); ui.full(); } }, '+ Add sequence'))));
      return board;
    }
    d.sequences.forEach((seq) => {
      const secs = seq.shots.reduce((n, x) => n + (+x.duration || 0), 0);
      board.append(h('section', { class: 'sb-seq' },
        h('div', { class: 'sb-seq-head' + (!sel.shot && sel.seq === seq.id ? ' on' : '') + (seq.orphan ? ' orphan' : ''), dataset: { seqhead: seq.id } },
          h('button', { class: 'sb-seq-title', onclick: () => ui.select({ seq: seq.id }) },
            h('span', { class: 'sb-seq-num' }, (seq.sceneId ? 'Scene ' : 'Sequence ') + nums.get(seq.id)),
            h('span', { class: 'sb-seq-name' }, seq.title || 'Untitled sequence')),
          seq.orphan ? h('span', { class: 'warn small' }, 'scene deleted from the script') : null,
          h('span', { class: 'muted small' }, `${seq.shots.length} shot${seq.shots.length === 1 ? '' : 's'}` + (secs ? ' · ' + SD.formatSeconds(secs) : '')),
          h('span', { class: 'push-right row-gap' },
            !seq.shots.length && script && seq.sceneId && !seq.orphan ? h('button', { class: 'btn ghost small', title: 'One shot per action paragraph and speaker', onclick: () => sbDraft(d, seq, ui.full) }, 'Draft shots from the scene') : null,
            h('button', { class: 'btn ghost small', title: 'Add the usual shots for this kind of scene: master, over-the-shoulders, singles…', onclick: (e) => sbCoverageMenu(e.currentTarget, d, seq, ui.full) }, '+ Coverage'),
            h('button', { class: 'btn ghost small', onclick: () => { sbAddShot(d, seq); ui.full(); } }, '+ Shot'))),
        h('div', { class: 'sb-shots', dataset: { seq: seq.id } },
          seq.shots.map((shot, i) => sbCard(d, seq, shot, i, nums, sel, ui)),
          h('button', { class: 'sb-add', title: 'Add a shot (or drop pictures here)', onclick: () => { sbAddShot(d, seq); ui.full(); } }, h('span', {}, '+'), h('small', {}, 'Shot')))));
    });
    board.append(h('p', { class: 'muted small sb-help' }, 'Double-click a frame to add a picture, or drop pictures from your computer onto it. Paste (Ctrl+V) puts a copied picture in the selected shot. Drag a frame to move the shot.'));
    return board;
  }

  const sbCrossed = (seq) => SD.shots.lineCrossings(state.project, seq);
  function sbCard(d, seq, shot, i, nums, sel, ui) {
    const no = nums.get(seq.id) + SD.shotLetters(i);
    const pick = () => ui.select({ seq: seq.id, shot: shot.id });
    return h('div', { class: 'sb-card' + (sel.shot === shot.id ? ' on' : ''), dataset: { card: shot.id }, onmousedown: () => { if (sbSel(d).shot !== shot.id) pick(); } },
      h('div', { class: 'sb-frame', draggable: 'true', title: 'Double-click to add a picture · drag to move', dataset: { shot: shot.id, frame: 'Double-click, drop or paste a picture' }, ondblclick: () => sbPickImage(shot, ui) },
        sbFrameKids(shot, 'Double-click, drop or paste a picture')),
      h('div', { class: 'sb-card-head' },
        h('span', { class: 'sb-no' }, no),
        h('span', { class: 'sb-meta', dataset: { shot: shot.id, meta: '1' } }, sbMeta(shot)),
        (shot.takes || []).length ? h('span', { class: 'sb-takes', title: 'Takes filmed' + ((shot.takes || []).some((t) => t.mark === 'good') ? ', with a good take' : '') }, (shot.takes.some((t) => t.mark === 'good') ? '★' : '') + shot.takes.length + 'T') : null,
        sbCrossed(seq).has(shot.id) ? h('span', { class: 'sb-cross', title: 'The camera crossed the 180° line since the shot before' }, '⚠ 180°') : null,
        h('button', {
          class: 'icon-btn sb-more', title: 'More…', 'aria-label': 'Shot options',
          onclick: (e) => popupMenu(e.currentTarget, [
            { label: 'Picture…', run: () => sbPickImage(shot, ui) },
            { label: 'Take the picture with the viewfinder…', run: () => sbViewfinder(d, shot.id) },
            { label: 'Compose with figures…', run: () => sbCompose(d, seq, shot, ui) },
            { label: 'Draw…', run: () => sbDraw(d, shot, ui) },
            { label: 'Play from here', run: () => sbPlay(d, shot.id) },
            '-',
            { label: 'Insert shot after', run: () => { pick(); sbAddShot(d); ui.full(); } },
            { label: 'Duplicate', run: () => { const c = Object.assign(SD.newShot(), JSON.parse(JSON.stringify(shot)), { id: SD.uid() }); seq.shots.splice(seq.shots.indexOf(shot) + 1, 0, c); ui.changed(); ui.full(); } },
            { label: 'Delete shot', danger: true, run: () => { seq.shots.splice(seq.shots.indexOf(shot), 1); state.sbSel = { doc: d.id, seq: seq.id }; ui.changed(); ui.full(); } },
          ]),
        }, '⋯')),
      sbField('textarea', shot, 'caption', ui, { class: 'sb-cap', rows: 3, placeholder: 'What do we see?', spellcheck: true }));
  }

  function sbList(d, ui) {
    const sel = sbSel(d);
    const nums = SD.storyboardNumbers(state.project, d);
    if (!d.sequences.some((s) => s.shots.length)) return h('div', { class: 'empty-state' }, h('p', {}, 'No shots yet. Add them on the Board tab, or type them here after adding a sequence.'), h('button', { class: 'btn', onclick: () => { sbAddShot(d); ui.full(); } }, '+ Add shot'));
    const body = [];
    for (const seq of d.sequences) {
      body.push(h('tr', { class: 'sl-seq' }, h('th', { colspan: 13 }, h('button', { onclick: () => ui.select({ seq: seq.id }) }, (seq.sceneId ? 'Scene ' : 'Sequence ') + nums.get(seq.id) + ' — ' + (seq.title || 'Untitled')))));
      seq.shots.forEach((shot, i) => body.push(h('tr', { class: sel.shot === shot.id ? 'on' : '', dataset: { card: shot.id }, onfocusin: () => { if (sbSel(d).shot !== shot.id) ui.select({ seq: seq.id, shot: shot.id }); }, onclick: () => { if (sbSel(d).shot !== shot.id) ui.select({ seq: seq.id, shot: shot.id }); } },
        h('td', { class: 'sl-no' }, nums.get(seq.id) + SD.shotLetters(i)),
        h('td', { class: 'sl-pic' }, h('div', { class: 'sb-frame mini', dataset: { shot: shot.id, frame: '' }, ondblclick: () => sbPickImage(shot, ui) }, sbFrameKids(shot, ''))),
        h('td', {}, sbField('textarea', shot, 'caption', ui, { class: 'sl-in', rows: 2, placeholder: 'What do we see?' })),
        h('td', {}, sbTypeSelect(shot, ui, 'sl-in')),
        h('td', {}, sbMoveSelect(shot, ui, 'sl-in')),
        h('td', {}, sbAngleSelect(shot, ui, 'sl-in')),
        h('td', {}, sbField('input', shot, 'lens', ui, { class: 'sl-in', placeholder: '35mm', size: 5 })),
        h('td', {}, sbGearSelect(shot, ui, 'sl-in')),
        h('td', {}, sbField('input', shot, 'setup', ui, { class: 'sl-in sl-setup', placeholder: '1', size: 3, title: 'Camera setup: shots with the same number are filmed together' })),
        h('td', {}, sbField('input', shot, 'duration', ui, { class: 'sl-in num', type: 'number', min: 0, step: 0.5, placeholder: '0' })),
        h('td', {}, sbField('textarea', shot, 'audio', ui, { class: 'sl-in', rows: 2, placeholder: 'Sound / dialogue' })),
        h('td', {}, sbField('textarea', shot, 'notes', ui, { class: 'sl-in', rows: 2, placeholder: 'Notes' })),
        h('td', {}, h('input', { type: 'checkbox', title: 'Shot', checked: !!shot.done, onchange: (e) => { shot.done = e.target.checked; ui.changed(); } })))));
    }
    const st = SD.storyboardStats(d);
    return h('div', { class: 'sl-wrap' },
      h('table', { class: 'shot-list' },
        h('thead', {}, h('tr', {}, ['Shot', 'Picture', 'Description', 'Type', 'Camera', 'Angle', 'Lens', 'Gear', 'Setup', 'Sec', 'Sound', 'Notes', '✓'].map((c) => h('th', {}, c)))),
        h('tbody', {}, body),
        h('tfoot', {}, h('tr', {}, h('td', { colspan: 9 }, `${st.shots} shots`), h('td', { dataset: { total: '1' } }, SD.formatSeconds(st.seconds)), h('td', { colspan: 3 })))));
  }

  // a sequence that is the cutscene of a scene in a branching story
  function sbCutscenePanel(d, seq, ui) {
    const bd = state.project.documents.find((x) => x.id === seq.branch.doc);
    const n = bd && bd.nodes.find((x) => x.id === seq.branch.node);
    if (!n) return h('div', { class: 'ins-section' }, h('p', { class: 'warn small' }, 'The game scene this cutscene belonged to was deleted.'));
    const into = bd.nodes.filter((x) => x.choices.some((c) => c.to === n.id));
    return h('div', { class: 'ins-section sb-cutscene' },
      h('div', { class: 'lbl' }, '🎮 Cutscene in “' + bd.name + '”'),
      h('p', { class: 'small' }, h('b', {}, n.title || 'Untitled scene'), n.ending ? ' — an ending' + (n.endName ? ': ' + n.endName : '') : ''),
      into.length ? h('div', { class: 'small' }, h('span', { class: 'muted' }, 'The player gets here from:'), h('ul', {}, into.map((x) => { const c = x.choices.find((k) => k.to === n.id); return h('li', {}, (x.title || 'a scene') + ' → “' + (c.text || '…') + '”', c.cond ? h('code', { class: 'br-code' }, ' if ' + c.cond) : null); }))) : h('p', { class: 'muted small' }, n.id === bd.start ? 'This is where the game starts.' : 'No choice leads here yet.'),
      n.set ? h('p', { class: 'small' }, h('span', { class: 'muted' }, 'When it plays: '), h('code', {}, n.set)) : null,
      h('div', { class: 'row-gap' },
        h('button', { class: 'btn small', onclick: () => SD.branchOpen && SD.branchOpen(bd.id, n.id) }, 'Open the game scene'),
        h('button', { class: 'btn ghost small', title: 'Add shots drafted from the text of the game scene', onclick: () => { const add = SD.shots.draftFromText(n.text); seq.shots.push(...add); ui.changed(); ui.full(); toast('Drafted ' + add.length + ' shots from the scene.'); } }, 'Draft shots from its text')));
  }

  function sbPanel(d, ui) {
    const sec = (...kids) => h('div', { class: 'ins-section' }, ...kids);
    const sel = sbSel(d);
    const script = sbSource(d);
    const f = sel.shot && sbFind(d, sel.shot);
    if (f) {
      const { seq, shot, index } = f;
      const no = sbShotNo(d, seq, index);
      return [
        sec(h('div', { class: 'ins-kicker' }, `Shot ${no} · ${seq.title || 'Untitled sequence'}`),
          h('div', { class: 'sb-frame big', style: `--ratio:${SD.FRAME_RATIOS[d.ratio]}`, dataset: { shot: shot.id, frame: 'No picture yet' }, ondblclick: () => sbPickImage(shot, ui) }, sbFrameKids(shot, 'No picture yet')),
          h('div', { class: 'row-gap' },
            h('button', { class: 'btn small', onclick: () => sbPickImage(shot, ui) }, shot.image ? 'Change picture…' : 'Picture…'),
            h('button', { class: 'btn small', title: 'Take the picture with your phone or webcam, framed for this shot', onclick: () => sbViewfinder(d, shot.id) }, '📷'),
            h('button', { class: 'btn small', title: 'Place simple figures in the frame — no drawing needed', onclick: () => sbCompose(d, seq, shot, ui) }, shot.composed ? '🧍 Edit figures' : '🧍 Figures'),
            h('button', { class: 'btn small', onclick: () => sbDraw(d, shot, ui) }, shot.drawing ? '✏️ Edit drawing' : '✏️ Draw'),
            shot.image ? h('button', { class: 'btn ghost small', onclick: () => { shot.image = ''; delete shot.photo; ui.changed(); ui.sync(shot, 'image'); } }, 'Remove picture') : null,
            shot.drawing ? h('button', { class: 'btn ghost small', onclick: () => { shot.drawing = ''; ui.changed(); ui.sync(shot, 'drawing'); } }, 'Clear drawing') : null),
          shot.image && shot.photo ? h('div', { class: 'sb-photoinfo' }, '📷 ' + SD.shots.photoText(shot.photo), shot.photo.lat != null ? h('a', { href: SD.shots.mapLink(shot.photo), target: '_blank', rel: 'noopener', title: 'Where the picture was taken' }, ' 📍 map') : null) : null),
        sec(h('label', { class: 'lbl' }, 'What do we see?'),
          sbField('textarea', shot, 'caption', ui, { class: 'input', rows: 4, placeholder: 'Action in this shot' }),
          h('div', { class: 'sb-grid2' },
            h('div', {}, h('label', { class: 'lbl' }, 'Shot type'), sbTypeSelect(shot, ui, 'select')),
            h('div', {}, h('label', { class: 'lbl' }, 'Camera'), sbMoveSelect(shot, ui, 'select')),
            h('div', {}, h('label', { class: 'lbl' }, 'Lens'), sbField('input', shot, 'lens', ui, { class: 'input', placeholder: 'e.g. 35mm' })),
            h('div', {}, h('label', { class: 'lbl' }, 'Seconds'), sbField('input', shot, 'duration', ui, { class: 'input', type: 'number', min: 0, step: 0.5, placeholder: '0' })),
            h('div', {}, h('label', { class: 'lbl' }, 'Angle'), sbAngleSelect(shot, ui, 'select')),
            h('div', {}, h('label', { class: 'lbl' }, 'Gear'), sbGearSelect(shot, ui, 'select')),
            h('div', {}, h('label', { class: 'lbl', title: 'Shots with the same setup number are filmed together' }, 'Setup no.'), sbField('input', shot, 'setup', ui, { class: 'input', placeholder: 'e.g. 1' })),
            h('div', {}, h('label', { class: 'lbl' }, 'Shot'), h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!shot.done, onchange: (e) => { shot.done = e.target.checked; ui.changed(); } }), ' in the can')))),
        sec(h('label', { class: 'lbl' }, 'Sound & dialogue'),
          sbField('textarea', shot, 'audio', ui, { class: 'input', rows: 2, placeholder: 'Lines, music, effects' }),
          h('label', { class: 'lbl' }, 'Notes'),
          sbField('textarea', shot, 'notes', ui, { class: 'input', rows: 2, placeholder: 'Lighting, props, VFX…' })),
        (shot.takes || []).length ? sec(h('label', { class: 'lbl' }, 'Takes'),
          h('div', { class: 'sb-take-list' }, shot.takes.map((t) => h('span', { class: 'os-take small ' + (t.mark || ''), title: t.note || '' }, 'T' + t.n + (t.mark === 'good' ? ' ★' : t.mark === 'ng' ? ' ✗' : '')))),
          shot.takes.some((t) => t.note) ? h('ul', { class: 'small sb-take-notes' }, shot.takes.filter((t) => t.note).map((t) => h('li', {}, h('b', {}, 'T' + t.n + ' '), t.note))) : null) : null,
        sbSetupSection(d, seq, shot, index, no, ui),
        sec(h('div', { class: 'row-gap' },
          h('button', { class: 'btn small', disabled: index === 0, title: 'Move earlier', onclick: () => { seq.shots.splice(index, 1); seq.shots.splice(index - 1, 0, shot); ui.changed(); ui.full(); } }, '←'),
          h('button', { class: 'btn small', disabled: index === seq.shots.length - 1, title: 'Move later', onclick: () => { seq.shots.splice(index, 1); seq.shots.splice(index + 1, 0, shot); ui.changed(); ui.full(); } }, '→'),
          h('button', { class: 'btn small', onclick: () => sbPlay(d, shot.id) }, '▶ Play from here'),
          h('button', { class: 'btn small danger', onclick: () => { seq.shots.splice(index, 1); state.sbSel = { doc: d.id, seq: seq.id }; ui.changed(); ui.full(); } }, 'Delete'))),
      ];
    }
    const seq = sel.seq && d.sequences.find((s) => s.id === sel.seq);
    if (seq) {
      const si = d.sequences.indexOf(seq);
      const scene = script && seq.sceneId ? SD.getScenes(script).find((s) => s.id === seq.sceneId) : null;
      const secs = seq.shots.reduce((n, x) => n + (+x.duration || 0), 0);
      return [
        sec(h('div', { class: 'ins-kicker' }, seq.sceneId ? `Scene ${SD.storyboardNumbers(state.project, d).get(seq.id)}${script ? ' · from “' + script.name + '”' : ''}` : `Sequence ${si + 1}`),
          seq.orphan ? h('p', { class: 'warn small' }, 'This scene is no longer in the script. The shots are kept.') : null,
          h('textarea', { class: 'input', rows: 2, value: seq.title, placeholder: 'Name this sequence', oninput: (e) => { seq.title = e.target.value; if (seq.sceneId) seq.customTitle = true; ui.changed(); const t = document.querySelector(`[data-seqhead="${seq.id}"] .sb-seq-name`); if (t) t.textContent = seq.title || 'Untitled sequence'; } }),
          scene && scene.el.synopsis ? h('p', { class: 'muted small' }, scene.el.synopsis) : null,
          h('p', { class: 'muted small' }, `${seq.shots.length} shots` + (secs ? ` · ${SD.formatSeconds(secs)}` : '') + (scene ? ` · ${SD.eighths(scene.lines)} pages of script` : ''))),
        ...(seq.branch ? [sbCutscenePanel(d, seq, ui)] : []),
        sec(h('div', { class: 'row-gap' },
          h('button', { class: 'btn small', onclick: () => { sbAddShot(d, seq); ui.full(); } }, '+ Shot'),
          h('button', { class: 'btn small', title: 'Add the usual shots for this kind of scene', onclick: (e) => sbCoverageMenu(e.currentTarget, d, seq, ui.full) }, '+ Coverage…'),
          h('button', { class: 'btn small', onclick: () => sbPlay(d, null, seq.id) }, '▶ Play this'),
          scene ? h('button', { class: 'btn small', title: 'One shot per action paragraph and speaker', onclick: () => sbDraft(d, seq, ui.full) }, 'Draft shots from the scene') : null,
          scene ? h('button', { class: 'btn small', onclick: () => { state.docId = script.id; state.view = 'script'; renderDocList(); renderView(); requestAnimationFrame(() => editor.goTo(seq.sceneId)); } }, 'Go to scene') : null),
        h('div', { class: 'row-gap' },
          h('button', { class: 'btn small', disabled: si === 0, title: 'Move earlier', onclick: () => { d.sequences.splice(si, 1); d.sequences.splice(si - 1, 0, seq); ui.changed(); ui.full(); } }, '↑'),
          h('button', { class: 'btn small', disabled: si === d.sequences.length - 1, title: 'Move later', onclick: () => { d.sequences.splice(si, 1); d.sequences.splice(si + 1, 0, seq); ui.changed(); ui.full(); } }, '↓'),
          h('button', {
            class: 'btn small danger', onclick: async () => {
              if (seq.shots.length && !(await modal({ title: 'Delete this sequence?', body: `Its ${seq.shots.length} shots are deleted too.`, buttons: [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, primary: true, danger: true }] }))) return;
              d.sequences.splice(si, 1); state.sbSel = { doc: d.id }; ui.changed(); ui.full();
            },
          }, 'Delete sequence'))),
      ];
    }
    const st = SD.storyboardStats(d);
    const s = d.settings;
    return [
      sec(h('div', { class: 'ins-kicker' }, 'Storyboard'),
        h('p', { class: 'muted small' }, 'Click a shot to edit it. Each sequence follows one scene of your script; shots are numbered by scene (3A, 3B…).'),
        h('p', { class: 'muted small' }, `${st.sequences} sequences · ${st.shots} shots · ${st.pictures} with pictures` + (st.seconds ? ` · ${SD.formatSeconds(st.seconds)}` : ''))),
      sec(h('label', { class: 'lbl' }, 'Frame shape'),
        h('select', { class: 'select', onchange: (e) => { d.ratio = e.target.value; ui.changed(); ui.full(); } }, Object.keys(SD.FRAME_RATIOS).map((r) => h('option', { value: r, selected: r === d.ratio }, r + (r === '16:9' ? ' (HD video)' : r === '2.39:1' ? ' (cinemascope)' : r === '9:16' ? ' (phone, vertical)' : r === '4:3' ? ' (classic TV)' : '')))),
        h('label', { class: 'lbl' }, 'Card size'),
        h('div', { class: 'seg' }, [['s', 'Small'], ['m', 'Medium'], ['l', 'Large']].map(([k, l]) => h('button', { class: 'btn small' + (s.size === k ? ' primary' : ''), onclick: () => { s.size = k; ui.changed(); ui.full(); } }, l))),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: s.details, onchange: (e) => { s.details = e.target.checked; ui.changed(); ui.full(); } }), ' Show shot type and camera on the cards')),
      sec(h('label', { class: 'lbl' }, 'Script'),
        h('p', { class: 'muted small' }, d.sourceId ? `Linked to “${script ? script.name : 'a deleted script'}”. Update to add sequences for new scenes; your shots are kept.` : 'Make a sequence for each scene of a script, or add sequences by hand.'),
        h('button', { class: 'btn small', onclick: (e) => sbBuildMenu(e.currentTarget, d, ui.full) }, d.sourceId ? 'Update from script…' : 'Build from a script…')),
    ];
  }

  // ---------- drawing pad ----------
  async function sbDraw(d, shot, ui) {
    const ratio = SD.FRAME_RATIOS[d.ratio];
    const W = ratio >= 1 ? 1280 : Math.round(1280 * ratio), H = ratio >= 1 ? Math.round(1280 / ratio) : 1280;
    const cv = h('canvas', { width: W, height: H, class: 'sb-draw-canvas' });
    const ctx = cv.getContext('2d');
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (shot.drawing) await new Promise((res) => { const im = new Image(); im.onload = () => { ctx.drawImage(im, 0, 0, W, H); res(); }; im.onerror = res; im.src = shot.drawing; });
    const tool = { kind: 'pen', color: '#1b1b1b', size: 6 };
    const undo = [];
    const snap = () => { undo.push(ctx.getImageData(0, 0, W, H)); if (undo.length > 40) undo.shift(); };
    const bg = shot.image ? h('img', { src: shot.image, alt: '', class: 'sb-draw-bg' }) : null;
    const stage = h('div', { class: 'sb-draw-stage', style: `aspect-ratio:${W}/${H}; width:min(100%, calc(62vh * ${W / H}))` }, bg, cv);

    const toolBtns = {};
    const setTool = (k) => { tool.kind = k; for (const [kk, b] of Object.entries(toolBtns)) b.classList.toggle('primary', kk === k); };
    const colorBtns = [];
    const COLORS = ['#1b1b1b', '#8b8d98', '#ffffff', '#d64541', '#e8a33d', '#2f9e66', '#2f6fd6', '#8e44ad'];
    const bar = h('div', { class: 'sb-draw-bar' },
      ['pen', 'arrow', 'box', 'eraser'].map((k) => (toolBtns[k] = h('button', { class: 'btn small', onclick: () => setTool(k) }, { pen: '✏️ Pen', arrow: '➜ Arrow', box: '▭ Box', eraser: '⌫ Eraser' }[k]))),
      h('span', { class: 'sb-draw-colors' }, COLORS.map((c) => { const b = h('button', { class: 'swatch' + (c === tool.color ? ' on' : ''), style: `background:${c}`, 'aria-label': 'Colour ' + c, onclick: () => { tool.color = c; colorBtns.forEach((x) => x.classList.toggle('on', x === b)); if (tool.kind === 'eraser') setTool('pen'); } }); colorBtns.push(b); return b; })),
      h('label', { class: 'sb-draw-size', title: 'Line thickness' }, 'Size', h('input', { type: 'range', min: 1, max: 40, value: tool.size, oninput: (e) => { tool.size = +e.target.value; } })),
      h('button', { class: 'btn small', title: 'Undo (Ctrl+Z)', onclick: () => { if (undo.length) ctx.putImageData(undo.pop(), 0, 0); } }, '↶ Undo'),
      h('button', { class: 'btn small', onclick: () => { snap(); ctx.clearRect(0, 0, W, H); } }, 'Clear'),
      bg ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: true, onchange: (e) => { bg.hidden = !e.target.checked; } }), ' Show picture') : null);
    setTool('pen');

    const pt = (e) => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) * (W / r.width), y: (e.clientY - r.top) * (H / r.height) }; };
    const width = (e) => tool.size * (W / 640) * (e.pointerType === 'pen' && e.pressure > 0 ? 0.35 + e.pressure : 1);
    let down = null;
    const shape = (a, b) => {
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = tool.color; ctx.fillStyle = tool.color; ctx.lineWidth = tool.size * (W / 640);
      if (tool.kind === 'box') { ctx.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y)); return; }
      const ang = Math.atan2(b.y - a.y, b.x - a.x), head = Math.max(14, ctx.lineWidth * 3.2);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x - Math.cos(ang) * head * 0.6, b.y - Math.sin(ang) * head * 0.6); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(b.x, b.y);
      ctx.lineTo(b.x - head * Math.cos(ang - 0.45), b.y - head * Math.sin(ang - 0.45));
      ctx.lineTo(b.x - head * Math.cos(ang + 0.45), b.y - head * Math.sin(ang + 0.45));
      ctx.closePath(); ctx.fill();
    };
    cv.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      cv.setPointerCapture(e.pointerId);
      snap();
      const p = pt(e);
      down = { start: p, last: p, mid: p, base: tool.kind === 'arrow' || tool.kind === 'box' ? ctx.getImageData(0, 0, W, H) : null };
      if (!down.base) {
        ctx.globalCompositeOperation = tool.kind === 'eraser' ? 'destination-out' : 'source-over';
        ctx.fillStyle = tool.color;
        ctx.beginPath(); ctx.arc(p.x, p.y, width(e) / 2, 0, Math.PI * 2); ctx.fill();
      }
    });
    cv.addEventListener('pointermove', (e) => {
      if (!down) return;
      const p = pt(e);
      if (down.base) { ctx.putImageData(down.base, 0, 0); shape(down.start, p); return; }
      const mid = { x: (down.last.x + p.x) / 2, y: (down.last.y + p.y) / 2 };
      ctx.globalCompositeOperation = tool.kind === 'eraser' ? 'destination-out' : 'source-over';
      ctx.strokeStyle = tool.color;
      ctx.lineWidth = tool.kind === 'eraser' ? tool.size * 3 * (W / 640) : width(e);
      ctx.beginPath(); ctx.moveTo(down.mid.x, down.mid.y); ctx.quadraticCurveTo(down.last.x, down.last.y, mid.x, mid.y); ctx.stroke();
      down.last = p; down.mid = mid;
    });
    const up = () => { down = null; ctx.globalCompositeOperation = 'source-over'; };
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
    const onKey = (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && undo.length) { e.preventDefault(); ctx.putImageData(undo.pop(), 0, 0); } };
    document.addEventListener('keydown', onKey);

    const save = await modal({
      title: 'Draw shot ' + (() => { const f = sbFind(d, shot.id); return f ? sbShotNo(d, f.seq, f.index) : ''; })(),
      body: h('div', { class: 'sb-draw' }, bar, stage, h('p', { class: 'muted small' }, shot.image ? 'You draw on a layer over the picture. The picture itself is not changed.' : 'Tip: stick figures and arrows are enough. Arrows show where people or the camera move.')),
      wide: true,
      buttons: [{ label: 'Cancel', value: false }, { label: 'Save drawing', value: true, primary: true }],
    });
    document.removeEventListener('keydown', onKey);
    if (!save) return;
    const px = ctx.getImageData(0, 0, W, H).data;
    let blank = true;
    for (let i = 3; i < px.length; i += 16) if (px[i]) { blank = false; break; }
    shot.drawing = blank ? '' : cv.toDataURL('image/png');
    ui.changed();
    ui.sync(shot, 'drawing');
  }

  // ---------- play (animatic) ----------
  const ANIM_KEY = 'scriptdesk.animatic';
  function sbPlay(d, fromShotId, onlySeq) {
    const list = sbFlat(d, onlySeq);
    if (!list.length) { toast('Add some shots first.'); return; }
    let prefs = {};
    try { prefs = JSON.parse(localStorage.getItem(ANIM_KEY) || '{}'); } catch (e) { /* private mode */ }
    let at = Math.max(0, list.findIndex((x) => x.shot.id === fromShotId));
    let playing = false, timer = null, startedAt = 0, speaking = false, spoke = -1;
    let voices = prefs.voices !== false && !!window.speechSynthesis;
    let guideOn = prefs.guide !== false;
    let recording = null;
    let anim = null; // the moving figures of the current shot
    const ratio = SD.FRAME_RATIOS[d.ratio];
    const starts = SD.shots.timeline(list);
    const len = (x) => (+x.shot.duration || 3) * 1000;
    const savePrefs = () => { try { localStorage.setItem(ANIM_KEY, JSON.stringify({ voices, guide: guideOn })); } catch (e) { /* private mode */ } };
    const frame = h('div', { class: 'sb-play-frame', style: `--ratio:${SD.FRAME_RATIOS[d.ratio]}` });
    const info = h('div', { class: 'sb-play-info' });
    const counter = h('span', { class: 'sb-play-count' });
    const bar = h('div', { class: 'sb-play-progress' }, h('div', {}));
    const playBtn = h('button', { class: 'btn', onclick: () => toggle() }, '▶ Play');
    const audio = d.guide && d.guide.src ? new Audio(d.guide.src) : null;
    const guideIdx = () => (d.guide ? list.findIndex((x) => x.shot.id === d.guide.from) : -1);
    // the guide track runs from the shot where it was recorded
    const syncGuide = () => {
      if (!audio) return;
      const gi = guideIdx();
      const t = starts[at] + (performance.now() - startedAt) - (gi >= 0 ? starts[gi] : 0);
      if (!playing || !guideOn || recording || gi < 0 || t < 0 || t / 1000 > (audio.duration || Infinity)) { audio.pause(); return; }
      if (Math.abs(audio.currentTime - t / 1000) > 0.25) audio.currentTime = t / 1000;
      if (audio.paused) audio.play().catch(() => {});
    };
    let voAudio = null; // a recorded voice-over line playing
    const stopVo = () => { if (voAudio) { voAudio.onended = null; voAudio.pause(); voAudio = null; } };
    const speak = () => {
      if (!voices || recording || spoke === at) return;
      const shotNow = list[at].shot;
      const lines0 = SD.shots.dialogueOf(shotNow);
      const takes = lines0.map((l, k) => (SD.voiceTake ? SD.voiceTake(state.project, shotNow.id, k) : null));
      if (takes.some(Boolean)) {
        // recorded lines from a voice-over session; the browser reads the rest
        spoke = at; speaking = true; stopVo();
        if (window.speechSynthesis) speechSynthesis.cancel();
        const mine = at;
        const next = (k) => {
          if (mine !== at || !playing) { speaking = false; return; }
          if (k >= lines0.length) { speaking = false; voAudio = null; return; }
          if (takes[k]) { voAudio = new Audio(takes[k].src); voAudio.onended = () => next(k + 1); voAudio.onerror = () => next(k + 1); voAudio.play().catch(() => next(k + 1)); return; }
          if (!window.speechSynthesis) { next(k + 1); return; }
          const u = new SpeechSynthesisUtterance(lines0[k].line);
          const v = SD.shots.voiceFor(lines0[k].who, state.project.voices);
          if (v.voice) u.voice = v.voice;
          u.pitch = v.pitch; u.rate = v.rate;
          u.onend = () => next(k + 1); u.onerror = () => next(k + 1);
          speechSynthesis.speak(u);
        };
        next(0);
        return;
      }
      if (!window.speechSynthesis) return;
      spoke = at;
      speechSynthesis.cancel();
      const lines = lines0;
      if (!lines.length) return;
      speaking = true;
      lines.forEach((l, k) => {
        const u = new SpeechSynthesisUtterance(l.line);
        const v = SD.shots.voiceFor(l.who, state.project.voices);
        if (v.voice) u.voice = v.voice;
        u.pitch = v.pitch; u.rate = v.rate;
        if (k === lines.length - 1) { u.onend = () => { speaking = false; }; u.onerror = () => { speaking = false; }; }
        speechSynthesis.speak(u);
      });
    };
    const show = () => {
      const x = list[at];
      const kids = sbFrameKids(x.shot, null);
      anim = null;
      if (SD.shots.isAnimated(x.shot)) { anim = h('div', { class: 'sb-drawing sb-anim' }); anim.innerHTML = SD.shots.animFrameSVG(x.shot, ratio, 0); kids[1] = anim; }
      frame.replaceChildren(...kids.concat(!x.shot.image && !x.shot.drawing && !x.shot.composed ? h('div', { class: 'sb-play-text' }, x.shot.caption || '—') : null).filter(Boolean));
      info.replaceChildren(...[
        h('div', { class: 'sb-play-line' }, h('strong', {}, x.no), ' ', x.seq.title, x.shot.shotType || x.shot.move ? h('span', { class: 'sb-play-meta' }, sbMeta(x.shot)) : null),
        x.shot.image || x.shot.drawing || x.shot.composed ? h('div', { class: 'sb-play-cap' }, x.shot.caption) : null,
        x.shot.audio ? h('div', { class: 'sb-play-audio' }, '♪ ' + x.shot.audio) : null].filter(Boolean));
      counter.textContent = `${at + 1} / ${list.length}`;
      if (playing) speak();
    };
    const tick = () => {
      const t = (performance.now() - startedAt) / len(list[at]);
      bar.firstChild.style.width = Math.min(100, t * 100) + '%';
      if (anim) anim.innerHTML = SD.shots.animFrameSVG(list[at].shot, ratio, Math.min(1, t));
      if (t >= 1) {
        if (speaking && voices && !recording) return; // let the line finish
        if (at >= list.length - 1) { stop(); if (recording) recording.stop(); return; }
        at++; startedAt = performance.now(); show();
      }
      syncGuide();
    };
    const play = () => { if (at >= list.length - 1 && !recording) at = 0; playing = true; startedAt = performance.now(); spoke = -1; playBtn.textContent = '⏸ Pause'; show(); clearInterval(timer); timer = setInterval(tick, 40); syncGuide(); };
    const stop = () => { playing = false; clearInterval(timer); playBtn.textContent = '▶ Play'; if (window.speechSynthesis) speechSynthesis.cancel(); stopVo(); speaking = false; if (audio) audio.pause(); };
    const toggle = () => (playing ? stop() : play());
    const go = (k) => { at = Math.max(0, Math.min(list.length - 1, k)); startedAt = performance.now(); spoke = -1; bar.firstChild.style.width = '0%'; if (window.speechSynthesis) speechSynthesis.cancel(); stopVo(); speaking = false; show(); syncGuide(); };
    const close = () => { if (recording) recording.stop(); stop(); document.removeEventListener('keydown', onKey, true); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); overlay.remove(); };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
      else if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); go(at + 1); }
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); go(at - 1); }
      else if (e.key === ' ') { e.preventDefault(); toggle(); }
      else if (e.key === 'Home') { e.preventDefault(); go(0); }
    };
    // record a guide track: your voice (or anything) while the animatic plays
    const recBtn = h('button', { class: 'btn', title: 'Record sound while the animatic plays: read the lines, hum the music, make the noises', onclick: async () => {
      if (recording) { recording.stop(); return; }
      if (!navigator.mediaDevices || !window.MediaRecorder) { toast('This browser can’t record sound.'); return; }
      let stream;
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (e) { toast('The microphone could not be opened.'); return; }
      const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((t) => MediaRecorder.isTypeSupported(t)) || '';
      const rec = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 48000 } : undefined);
      const chunks = [];
      const fromIdx = at;
      rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        recording = null;
        recBtn.textContent = '🎙 Record';
        recBtn.classList.remove('rec');
        stop();
        const blob = new Blob(chunks, { type: (type || 'audio/webm').split(';')[0] });
        if (blob.size < 2000) return;
        const fr = new FileReader();
        fr.onload = () => {
          d.guide = { src: String(fr.result).replace(/^data:([^;,]+)(;[^,]*?)?;base64,/, 'data:$1;base64,'), from: list[fromIdx].shot.id, at: new Date().toISOString() };
          markDirty();
          toast('Guide track saved. It plays with the animatic from shot ' + list[fromIdx].no + '.');
          close();
          sbPlay(d, list[fromIdx].shot.id, onlySeq);
        };
        fr.readAsDataURL(blob);
      };
      recording = rec;
      recBtn.textContent = '⏹ Stop recording';
      recBtn.classList.add('rec');
      rec.start(250);
      go(at);
      play();
    } }, '🎙 Record');
    const overlay = h('div', { class: 'sb-play', role: 'dialog', 'aria-label': 'Play storyboard' },
      h('div', { class: 'sb-play-top' }, h('strong', {}, d.name), counter,
        h('span', { class: 'push-right row-gap' },
          h('button', { class: 'btn ghost', title: 'Save the animatic as a video file', onclick: () => { stop(); SD.shots.exportVideo({ list, ratio: SD.FRAME_RATIOS[d.ratio], name: d.name, guide: d.guide }); } }, '⬇ Video'),
          h('button', { class: 'btn ghost', title: 'Full screen', onclick: () => { if (document.fullscreenElement) document.exitFullscreen(); else overlay.requestFullscreen && overlay.requestFullscreen().catch(() => {}); } }, '⛶'),
          h('button', { class: 'btn ghost', title: 'Close (Esc)', onclick: close }, '✕'))),
      h('div', { class: 'sb-play-stage', onclick: () => go(at + 1) }, frame),
      info,
      bar,
      h('div', { class: 'sb-play-controls' },
        h('button', { class: 'btn', title: 'Previous (←)', onclick: () => go(at - 1) }, '⏮'),
        playBtn,
        h('button', { class: 'btn', title: 'Next (→)', onclick: () => go(at + 1) }, '⏭'),
        window.speechSynthesis ? h('label', { class: 'check', title: 'The browser reads the dialogue, a different voice for each character. A shot waits until its line is finished.' }, h('input', { type: 'checkbox', checked: voices, onchange: (e) => { voices = e.target.checked; savePrefs(); if (!voices) speechSynthesis.cancel(); } }), ' 🔊 Read the lines') : null,
        audio ? h('label', { class: 'check', title: 'Recorded ' + new Date(d.guide.at).toLocaleString() }, h('input', { type: 'checkbox', checked: guideOn, onchange: (e) => { guideOn = e.target.checked; savePrefs(); syncGuide(); } }), ' Guide track') : null,
        recBtn,
        audio ? h('button', { class: 'btn ghost small', title: 'Delete the guide track', onclick: () => { stop(); delete d.guide; markDirty(); close(); sbPlay(d, list[at].shot.id, onlySeq); } }, '🗑') : null,
        h('span', { class: 'muted small' }, 'Shots without a length show for 3 s · Space plays, arrows step, Esc closes')));
    document.body.append(overlay);
    document.addEventListener('keydown', onKey, true);
    show();
  }

  // ---------- export / print ----------
  function sbShotListCSV(d) {
    const nums = SD.storyboardNumbers(state.project, d);
    const q = (v) => { const s = String(v == null ? '' : v); return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const rows = [['Scene', 'Shot', 'Sequence', 'Shot type', 'Camera', 'Lens', 'Seconds', 'Description', 'Sound', 'Notes', 'Angle', 'Gear', 'Setup', 'Shot', 'Takes', 'Good takes']];
    for (const seq of d.sequences) seq.shots.forEach((x, i) => rows.push([nums.get(seq.id), nums.get(seq.id) + SD.shotLetters(i), seq.title, SD.shotTypeLabel(x.shotType) || x.shotType, x.move, x.lens, x.duration || '', x.caption, x.audio, x.notes, x.angle, x.gear, x.setup, x.done ? 'yes' : '', (x.takes || []).length || '', (x.takes || []).filter((t) => t.mark === 'good').map((t) => t.n).join(' ')]));
    return '﻿' + rows.map((r) => r.map(q).join(',')).join('\r\n');
  }

  async function printStoryboard(d) {
    const cols = h('select', { class: 'select' }, [[1, '1 across, notes beside it'], [2, '2 across'], [3, '3 across'], [4, '4 across']].map(([n, l]) => h('option', { value: n, selected: n === 3 }, l)));
    const perPage = h('select', { class: 'select' }, [[0, 'As many as fit'], [4, '4 per page'], [6, '6 per page'], [9, '9 per page'], [12, '12 per page']].map(([n, l]) => h('option', { value: n }, l)));
    const cBlank = h('input', { type: 'checkbox' });
    const cLines = h('input', { type: 'checkbox' });
    const what = h('select', { class: 'select' }, h('option', { value: 'board', selected: (state.sbTab || 'board') === 'board' }, 'Storyboard frames'), h('option', { value: 'list', selected: state.sbTab === 'list' }, 'Shot list (table)'));
    const cDetails = h('input', { type: 'checkbox', checked: true });
    const cSound = h('input', { type: 'checkbox', checked: true });
    const cBreak = h('input', { type: 'checkbox', checked: false });
    const body = h('div', { class: 'print-opts' },
      h('label', { class: 'lbl' }, 'Print'), what,
      h('label', { class: 'lbl' }, 'Layout'), cols,
      h('label', { class: 'lbl' }, 'Frames per page'), perPage,
      h('label', { class: 'check' }, cLines, ' Empty lines under each frame for notes'),
      h('label', { class: 'check' }, cBlank, ' Blank storyboard pages to draw on by hand'),
      h('label', { class: 'check' }, cDetails, ' Shot type, camera, lens and length'),
      h('label', { class: 'check' }, cSound, ' Sound and notes'),
      h('label', { class: 'check' }, cBreak, ' Start each sequence on a new page'));
    const ok = await modal({ title: 'Print storyboard', body, buttons: [{ label: 'Cancel', value: false }, { label: 'Print / PDF', value: true, primary: true }] });
    if (!ok) return;
    const nums = SD.storyboardNumbers(state.project, d);
    const root = $('#print-root');
    root.className = 'print-board cols-' + cols.value + (cBreak.checked ? ' seq-break' : '') + (cLines.checked ? ' with-lines' : '');
    root.style.setProperty('--ratio', SD.FRAME_RATIOS[d.ratio]);
    const kids = [h('h1', {}, [state.project.title, d.name].filter(Boolean).join(' — '))];
    const per = +perPage.value;
    // cards in page-sized groups, so each page holds the same number of frames
    const grids = (cards) => {
      if (!per) return [h('div', { class: 'pb-grid' }, cards)];
      const out = [];
      for (let i = 0; i < cards.length; i += per) out.push(h('div', { class: 'pb-grid pb-page' }, cards.slice(i, i + per)));
      return out;
    };
    const notes = () => (cLines.checked ? h('div', { class: 'pb-lines' }, [1, 2, 3].map(() => h('div', {}))) : null);
    if (cBlank.checked) {
      const n = per || (+cols.value === 1 ? 4 : +cols.value * 3);
      for (let pg = 0; pg < 3; pg++) kids.push(h('section', { class: 'pb-seq pb-blank' }, h('div', { class: 'pb-blank-head' }, 'Scene ______   Page ____'), h('div', { class: 'pb-grid pb-page' }, Array.from({ length: n }, () => h('div', { class: 'pb-card' }, h('div', { class: 'pb-frame' }), h('div', { class: 'pb-head' }, 'Shot ____   Size ____   Lens ____   Sec ____'), h('div', { class: 'pb-lines' }, [1, 2, 3].map(() => h('div', {}))))))));
    } else if (what.value === 'list') {
      kids.push(h('table', { class: 'pb-list' },
        h('thead', {}, h('tr', {}, ['Shot', '', 'Description', 'Type', 'Camera', 'Lens', 'Sec', cSound.checked ? 'Sound / notes' : null].filter((x) => x != null).map((c) => h('th', {}, c)))),
        h('tbody', {}, d.sequences.flatMap((seq) => [
          h('tr', { class: 'pb-seqrow' }, h('td', { colspan: 8 }, (seq.sceneId ? 'Scene ' : 'Sequence ') + nums.get(seq.id) + ' — ' + (seq.title || 'Untitled'))),
          ...seq.shots.map((x, i) => h('tr', {},
            h('td', { class: 'pb-no' }, nums.get(seq.id) + SD.shotLetters(i)),
            h('td', { class: 'pb-thumb' }, x.image || x.drawing ? h('div', { class: 'pb-frame' }, sbFrameKids(x, null)) : ''),
            h('td', {}, x.caption), h('td', {}, x.shotType), h('td', {}, x.move), h('td', {}, x.lens), h('td', {}, x.duration || ''),
            cSound.checked ? h('td', {}, [x.audio, x.notes].filter(Boolean).join(' — ')) : null)),
        ]))));
    } else {
      for (const seq of d.sequences) {
        if (!seq.shots.length) continue;
        kids.push(h('section', { class: 'pb-seq' },
          h('h2', {}, (seq.sceneId ? 'Scene ' : 'Sequence ') + nums.get(seq.id) + ' — ' + (seq.title || 'Untitled')),
          grids(seq.shots.map((x, i) => h('div', { class: 'pb-card' },
            h('div', { class: 'pb-frame' }, sbFrameKids(x, null)),
            h('div', { class: 'pb-text' },
              h('div', { class: 'pb-head' }, h('strong', {}, nums.get(seq.id) + SD.shotLetters(i)), cDetails.checked ? ' ' + sbMeta(x) : ''),
              x.caption ? h('div', { class: 'pb-cap' }, x.caption) : null,
              cSound.checked && x.audio ? h('div', { class: 'pb-small' }, '♪ ' + x.audio) : null,
              cSound.checked && x.notes ? h('div', { class: 'pb-small' }, x.notes) : null,
              notes()))))));
      }
    }
    root.replaceChildren(...kids);
    const decoded = Promise.all([...root.querySelectorAll('img')].map((im) => (im.decode ? im.decode().catch(() => {}) : null)));
    await Promise.race([decoded, new Promise((r) => setTimeout(r, 1500))]);
    const pageStyle = $('#page-size-style');
    const before = pageStyle.textContent;
    pageStyle.textContent = `@page { size: ${state.project.settings.pageSize === 'a4' ? 'A4' : 'letter'} landscape; margin: 0.45in; }`;
    const docTitle = document.title;
    document.title = safeName((state.project.title || 'Storyboard') + ' - ' + d.name);
    window.addEventListener('afterprint', () => { pageStyle.textContent = before; document.title = docTitle; }, { once: true });
    window.print();
  }

  // ---------- Notes (rich text) ----------
  function renderNote(root, d) {
    if (typeof d.html !== 'string') d.html = SD.textToHtml(d.text);
    // the Markdown source view
    if (state.noteMd) {
      const ta = h('textarea', { class: 'note-md', spellcheck: true, value: SD.htmlToMarkdown(d.html), placeholder: '# A heading\n\nWrite in **Markdown**: *italic*, ~~strike~~, `code`, [links](https://…), - lists, > quotes', oninput: (e) => {
        d.html = SD.sanitizeHtml(SD.markdownToHtml(e.target.value));
        d.text = SD.htmlToPlain(d.html);
        markDirty();
        renderStatusSoon();
      } });
      root.append(h('div', { class: 'note-wrap' }, noteAboutBar(d), h('div', { class: 'note-page md' }, ta), h('p', { class: 'muted small note-md-help' }, 'Markdown view. Switch back with “Formatted” in the toolbar — the note keeps its formatting either way.')));
      setTimeout(() => ta.focus(), 0);
      return;
    }
    const ed = h('div', { class: 'note-rich', contentEditable: 'true', spellcheck: true, 'data-placeholder': 'Ideas, outlines, research… Markdown works too: # heading, - list, **bold**' });
    ed.innerHTML = SD.sanitizeHtml(d.html);
    const ZWS = new RegExp(String.fromCharCode(0x200b), 'g');
    const save = () => {
      d.html = ed.innerHTML.replace(ZWS, '');
      d.text = ed.innerText.replace(ZWS, '').replace(/\n{3,}/g, '\n\n').trim();
      ed.classList.toggle('is-empty', !d.text);
      markDirty();
      renderStatusSoon();
    };
    ed.classList.toggle('is-empty', !ed.textContent.trim());
    ed.addEventListener('input', (e) => { if (e.inputType === 'insertText') { markdownShortcut(ed, e.data); if (e.data === ']') wrapLinkAtCaret(); } save(); linkSuggest(ed, save); });
    decorateLinks(ed);
    // Ctrl+click (Cmd+click) a [[link]] to follow it
    ed.addEventListener('click', (e) => { const wl = e.target.closest('.wl'); if (wl && (e.ctrlKey || e.metaKey)) { e.preventDefault(); followLink(wl.textContent); } });
    ed.addEventListener('keydown', (e) => { if (linkSuggest.box && linkSuggest.key(e)) { e.preventDefault(); e.stopPropagation(); } }, true);
    ed.addEventListener('blur', () => setTimeout(() => linkSuggest.close(), 150));
    ed.addEventListener('paste', (e) => {
      const html = e.clipboardData.getData('text/html');
      const text = e.clipboardData.getData('text/plain');
      if (!html && !text) return;
      e.preventDefault();
      // Markdown copied as plain text (from Obsidian, GitHub, a code editor…) arrives formatted
      const rich = html && /<(b|strong|i|em|u|h[1-6]|ul|ol|li|a|blockquote|table)[\s>]/i.test(html);
      const md = !rich && SD.looksLikeMarkdown(text);
      document.execCommand('insertHTML', false, md ? SD.sanitizeHtml(SD.markdownToHtml(text)) : html ? SD.sanitizeHtml(html) : SD.textToHtml(text) || SD.escapeHtml(text));
    });
    ed.addEventListener('keydown', (e) => {
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === 'Enter' && !mod && !e.shiftKey) {
        // "---" then Enter makes a divider; "```" then Enter starts a code block
        const blk = noteBlock(ed);
        const t = blk ? blk.textContent.trim() : '';
        if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) { e.preventDefault(); blk.textContent = ''; document.execCommand('insertHorizontalRule'); save(); return; }
        if (t === '```') { e.preventDefault(); blk.textContent = ''; document.execCommand('formatBlock', false, '<pre>'); save(); return; }
      }
      if (!mod) return;
      const k = e.key.toLowerCase();
      if (k === 'b' || k === 'i' || k === 'u') { e.preventDefault(); noteCmd({ b: 'bold', i: 'italic', u: 'underline' }[k]); }
    });
    root.append(h('div', { class: 'note-wrap' }, noteAboutBar(d), h('div', { class: 'note-page' }, ed), noteBacklinks(d)));
    setTimeout(() => ed.focus(), 0);
  }

  function attachRichText(ed, save) {
    ed.addEventListener('input', (e) => { if (e.inputType === 'insertText') { markdownShortcut(ed, e.data); if (e.data === ']') wrapLinkAtCaret(); } save(); linkSuggest(ed, save); });
    decorateLinks(ed);
    ed.addEventListener('click', (e) => { const wl = e.target.closest('.wl'); if (wl && (e.ctrlKey || e.metaKey)) { e.preventDefault(); followLink(wl.textContent); } });
    ed.addEventListener('keydown', (e) => { if (linkSuggest.box && linkSuggest.key(e)) { e.preventDefault(); e.stopPropagation(); } }, true);
    ed.addEventListener('keydown', (e) => { if (!(e.ctrlKey || e.metaKey)) return; const k = e.key.toLowerCase(); if (k === 'b' || k === 'i' || k === 'u') { e.preventDefault(); noteCmd({ b: 'bold', i: 'italic', u: 'underline' }[k]); } });
    ed.addEventListener('blur', () => setTimeout(() => linkSuggest.close(), 150));
    ed.addEventListener('paste', (e) => {
      const html = e.clipboardData.getData('text/html');
      const text = e.clipboardData.getData('text/plain');
      if (!html && !text) return;
      e.preventDefault();
      const rich = html && /<(b|strong|i|em|u|h[1-6]|ul|ol|li|a|blockquote|table)[\s>]/i.test(html);
      const md = !rich && SD.looksLikeMarkdown(text);
      document.execCommand('insertHTML', false, md ? SD.sanitizeHtml(SD.markdownToHtml(text)) : html ? SD.sanitizeHtml(html) : SD.textToHtml(text) || SD.escapeHtml(text));
    });
  }

  // ---------- pitch deck & lookbook ----------
  function pitchData() {
    const p = state.project;
    const pt = (p.pitch = p.pitch && typeof p.pitch === 'object' ? p.pitch : {});
    pt.hidden = pt.hidden && typeof pt.hidden === 'object' ? pt.hidden : {};
    return pt;
  }
  // every picture in the project, for covers and the lookbook
  function pitchImages() {
    const p = state.project, out = [];
    for (const d of p.documents) if (d.kind === 'moodboard') for (const c of d.cards || []) if (c.type === 'image' && c.src) out.push({ src: c.src, caption: c.caption || '', from: d.name });
    for (const c of p.catalog) for (const m of c.media || []) if (m.data) out.push({ src: m.data, caption: c.name, from: SD.categoryById(c.category).one });
    return out;
  }
  function pitchSlides(kind) {
    const p = state.project, pt = pitchData(), s = submission(), f = subFacts();
    const imgs = pitchImages();
    const cover = pt.cover && imgs.some((x) => x.src === pt.cover) ? pt.cover : (imgs[0] || {}).src;
    const slide = (id, title, cls, ...kids) => ({ id, title, node: h('div', { class: 'pslide ' + (cls || '') }, ...kids) });
    const minutes = f.pages ? Math.round(f.pages) : 0;
    const chars = subCharacters().slice(0, 4);
    const photoOf = (it) => (it && it.media && it.media[0] && it.media[0].data) || null;
    const textOf = (c) => { const fl = (c.item && c.item.fields) || {}; const wb = c.item && SD.world.baseOf(c.item); return [c.item && c.item.description, fl.contradiction, fl.want ? 'Wants: ' + fl.want : '', !c.item || !c.item.description ? (wb && wb.text) : ''].filter(Boolean).join(' — '); };
    const out = [];
    out.push(slide('cover', 'Cover', 'cover' + (cover ? ' with-img' : ''),
      cover ? h('img', { class: 'ps-bg', src: cover, alt: '' }) : null,
      h('div', { class: 'ps-cover-text' }, h('div', { class: 'ps-kicker' }, [f.fmt, s.genre].filter(Boolean).join(' · ')), h('div', { class: 'ps-title' }, f.title), pt.tagline ? h('div', { class: 'ps-tagline' }, pt.tagline) : null, f.author ? h('div', { class: 'ps-by' }, 'by ' + f.author) : null)));
    if (kind === 'deck') {
      out.push(slide('logline', 'Logline', 'quote', h('div', { class: 'ps-h' }, 'The story in one line'), h('div', { class: 'ps-big' }, p.logline || h('em', {}, 'Write a logline on the Home page or in the Submission package.')), s.comps ? h('div', { class: 'ps-sub' }, s.comps) : null));
      if (s.short || s.long) out.push(slide('story', 'Synopsis', '', h('div', { class: 'ps-h' }, 'The story'), h('div', { class: 'ps-body' }, s.short || s.long)));
      if (chars.length) out.push(slide('characters', 'Characters', '', h('div', { class: 'ps-h' }, 'The characters'), h('div', { class: 'ps-chars n' + chars.length }, chars.map((c) => h('div', { class: 'ps-char' },
        photoOf(c.item) ? h('img', { src: photoOf(c.item), alt: '' }) : h('div', { class: 'ps-initial' }, (c.name || '?')[0]),
        h('div', { class: 'ps-char-name' }, c.item && c.item.worldRef && SD.world.baseOf(c.item) ? SD.world.baseOf(c.item).name : SD.world.titleCase(c.name)),
        h('div', { class: 'ps-char-text' }, textOf(c).slice(0, 220)))))));
      const w = SD.world.current();
      if (w && (w.description || w.pages.length)) {
        const key = w.pages.filter((x) => ['place', 'culture', 'faction', 'rule'].includes(x.type)).slice(0, 4);
        out.push(slide('world', 'The world', '', h('div', { class: 'ps-h' }, 'The world: ' + w.title), w.description ? h('div', { class: 'ps-body' }, w.description) : null,
          key.length ? h('div', { class: 'ps-world' }, key.map((x) => h('div', {}, h('b', {}, SD.worldType(x.type).icon + ' ' + x.name), h('div', {}, (x.text || Object.values(x.fields).find((v) => typeof v === 'string' && v.length > 20) || '').slice(0, 140))))) : null));
      }
      if (imgs.length) out.push(slide('look', 'Look & feel', '', h('div', { class: 'ps-h' }, 'Look & feel'), h('div', { class: 'ps-grid n' + Math.min(6, imgs.length) }, imgs.slice(0, 6).map((x) => h('figure', {}, h('img', { src: x.src, alt: '' }), x.caption ? h('figcaption', {}, x.caption) : null)))));
      if (pt.whyNow || s.why) out.push(slide('why', 'Why this story', 'quote', h('div', { class: 'ps-h' }, 'Why this story, why now'), h('div', { class: 'ps-body' }, pt.whyNow || s.why)));
      const facts = [['Format', f.fmt], ['Genre', s.genre], ['Length', f.pages ? `${Math.round(f.pages)} pages · about ${minutes} minutes` : ''], ['Comparable titles', s.comps], ['Where it is now', pt.status], ['Budget', pt.budget]].filter(([, v]) => v);
      out.push(slide('facts', 'Facts', '', h('div', { class: 'ps-h' }, 'The project'), h('dl', { class: 'ps-facts' }, facts.map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]))));
      out.push(slide('contact', 'About & contact', 'quote', h('div', { class: 'ps-h' }, f.author || 'The writer'), s.bio ? h('div', { class: 'ps-body' }, s.bio) : null, f.contact ? h('div', { class: 'ps-contact' }, f.contact) : null));
    } else {
      // the lookbook: pictures first
      for (const d of p.documents.filter((x) => x.kind === 'moodboard')) {
        const pics = (d.cards || []).filter((c) => c.type === 'image' && c.src);
        const pal = (d.cards || []).filter((c) => c.type === 'palette');
        const words = (d.cards || []).filter((c) => c.type === 'text' && c.text).map((c) => c.text);
        if (!pics.length && !pal.length) continue;
        out.push(slide('mb:' + d.id, d.name, '', h('div', { class: 'ps-h' }, d.name), words.length ? h('div', { class: 'ps-sub' }, words[0]) : null,
          pics.length ? h('div', { class: 'ps-grid n' + Math.min(6, pics.length) }, pics.slice(0, 6).map((x) => h('figure', {}, h('img', { src: x.src, alt: '' }), x.caption ? h('figcaption', {}, x.caption) : null))) : null,
          pal.length ? h('div', { class: 'ps-pal' }, pal.slice(0, 2).flatMap((x) => x.colors.map((col) => h('i', { style: 'background:' + col })))) : null));
      }
      for (const c of chars.filter((x) => photoOf(x.item))) {
        const costumes = SD.costumesOf(p, c.item.id).map((x) => x.name);
        out.push(slide('ch:' + c.item.id, c.name, 'split', h('img', { class: 'ps-side', src: photoOf(c.item), alt: '' }),
          h('div', {}, h('div', { class: 'ps-h' }, SD.world.titleCase(c.name)), h('div', { class: 'ps-body' }, textOf(c)), costumes.length ? h('div', { class: 'ps-sub' }, 'Costumes: ' + costumes.join(', ')) : null)));
      }
      for (const l of p.catalog.filter((x) => x.category === 'location' && photoOf(x))) {
        const base = SD.world.baseOf(l), fl = Object.assign({}, base ? base.fields : {}, l.fields);
        out.push(slide('loc:' + l.id, l.name, 'split', h('img', { class: 'ps-side', src: photoOf(l), alt: '' }),
          h('div', {}, h('div', { class: 'ps-h' }, SD.world.titleCase(l.name)), h('div', { class: 'ps-body' }, [l.description, fl.meaning].filter(Boolean).join(' — ')), [fl.light, fl.sound].filter(Boolean).length ? h('div', { class: 'ps-sub' }, [fl.light && 'Light: ' + fl.light, fl.sound && 'Sound: ' + fl.sound].filter(Boolean).join('  ·  ')) : null)));
      }
      if (out.length === 1) out.push(slide('empty', 'Pictures', 'quote', h('div', { class: 'ps-body' }, 'Add pictures to a Mood Board, or photos to characters and locations in the catalog — the lookbook is built from them.')));
    }
    return out.filter((x) => !pt.hidden[kind + ':' + x.id]);
  }
  function renderPitch(root) {
    const kind = state.pitchTab || 'deck';
    const pt = pitchData(), s = submission();
    const all = (() => { const hid = pt.hidden; pt.hidden = {}; const a = pitchSlides(kind); pt.hidden = hid; return a; })();
    const redraw = debounce(() => { const sc = $('#other-view').scrollTop; renderView(); $('#other-view').scrollTop = sc; }, 600);
    const field = (label, val, set, ph, rows) => h('label', { class: 'ps-field' }, h('span', { class: 'lbl' }, label), rows ? h('textarea', { class: 'input', rows, value: val || '', placeholder: ph, oninput: (e) => { set(e.target.value); markDirty(); redraw(); } }) : h('input', { class: 'input', value: val || '', placeholder: ph, oninput: (e) => { set(e.target.value); markDirty(); redraw(); } }));
    const imgs = pitchImages();
    root.append(h('div', { class: 'pitch' },
      h('aside', { class: 'pitch-side' },
        h('p', { class: 'muted small' }, kind === 'deck' ? 'A short deck to send with the script, or to talk through in a meeting. Logline, synopsis, comps and your bio come from the Submission package.' : 'The look of the film: mood boards, characters and locations with their photos.'),
        field('Tagline', pt.tagline, (v) => { pt.tagline = v; }, 'One line on the poster'),
        kind === 'deck' ? [
          field('Logline', state.project.logline, (v) => { state.project.logline = v; }, 'The story in one sentence', 3),
          field('Comparable titles', s.comps, (v) => { s.comps = v; }, '“Aftersun meets Local Hero”'),
          field('Why this story, why now', pt.whyNow, (v) => { pt.whyNow = v; }, 'Why does it matter, and why are you the one to tell it?', 4),
          field('Where it is now', pt.status, (v) => { pt.status = v; }, 'e.g. Second draft, looking for a producer'),
          field('Budget', pt.budget, (v) => { pt.budget = v; }, 'e.g. Low budget, about €250,000'),
        ] : null,
        imgs.length ? h('div', {}, h('span', { class: 'lbl' }, 'Cover picture'), h('div', { class: 'pitch-covers' }, imgs.slice(0, 24).map((x) => h('button', { class: 'pitch-cover' + ((pt.cover || imgs[0].src) === x.src ? ' on' : ''), title: x.caption || x.from, onclick: () => { pt.cover = x.src; markDirty(); renderView(); } }, h('img', { src: x.src, alt: '' }))))) : null,
        h('div', {}, h('span', { class: 'lbl' }, 'Slides'), all.map((x) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !pt.hidden[kind + ':' + x.id], onchange: (e) => { if (e.target.checked) delete pt.hidden[kind + ':' + x.id]; else pt.hidden[kind + ':' + x.id] = true; markDirty(); renderView(); } }), ' ' + x.title)))),
      h('div', { class: 'pitch-slides' }, pitchSlides(kind).map((x, i) => h('div', { class: 'pslide-wrap' }, h('div', { class: 'pslide-no muted small' }, (i + 1) + ' · ' + x.title), x.node)))));
  }
  function printPitch() {
    const kind = state.pitchTab || 'deck';
    printNodes('print-pitch', pitchSlides(kind).map((x) => x.node), { landscape: true, title: safeName(subFacts().title + (kind === 'deck' ? ' - pitch deck' : ' - lookbook')) });
  }

  // ---------- ideas: for this project, and an idea box for any story ----------
  let ideaBox = { id: 'ideabox', title: 'Idea box', modified: null, ideas: [] };
  const firstWords = (t) => String(t || '').trim().split(/\s+/).slice(0, 8).join(' ').slice(0, 60) || 'Idea';
  const saveIdeaBox = () => { ideaBox.modified = new Date().toISOString(); idb.set('scriptdesk.ideabox', ideaBox).catch(() => toast('This browser could not keep the idea box.')); syncIdeaBoxSoon(); };
  const syncIdeaBoxSoon = debounce(() => syncIdeaBox(true), 4000);
  // the idea box keeps itself in step with GitHub (folder ideas/), quietly
  let ideaSyncing = false;
  async function syncIdeaBox(quiet) {
    if (ideaSyncing || !SD.sync.creds() || !navigator.onLine) return;
    ideaSyncing = true;
    try {
      const rec = SD.sync.record('ideas');
      const st = await SD.sync.check(ideaBox, 'ideas');
      if (st.remoteExists && (st.changed || !rec)) {
        const r = await SD.sync.pull('ideas', rec ? ideaBox : null, { ideas: true, resolve: async (l) => Object.fromEntries(l.map((x) => [x.id, 'mine'])) });
        if (r) {
          // a first sync on this device: keep the ideas written here too
          if (!rec) { const have = new Set(r.obj.ideas.map((x) => x.id)); r.obj.ideas.push(...ideaBox.ideas.filter((x) => !have.has(x.id))); }
          ideaBox = Object.assign({ id: 'ideabox', title: 'Idea box' }, r.obj, { ideas: r.obj.ideas || [] });
          idb.set('scriptdesk.ideabox', ideaBox).catch(() => {});
          if (!r.merged && rec) SD.sync.markSynced('ideas', ideaBox);
        }
      }
      const rec2 = SD.sync.record('ideas');
      if (!rec2 || rec2.modified !== ideaBox.modified) {
        const res = await SD.sync.push(ideaBox, 'ideas', { ideas: true, force: !st.remoteExists, resolve: async (l) => Object.fromEntries(l.map((x) => [x.id, 'mine'])) });
        if (res && res.merged) { ideaBox = Object.assign({ id: 'ideabox', title: 'Idea box' }, res.merged); idb.set('scriptdesk.ideabox', ideaBox).catch(() => {}); SD.sync.markSynced('ideas', ideaBox); }
      }
      if (isIdeas() && (state.ideasTab || 'project') === 'box' && !document.querySelector('.idea-card textarea:focus')) renderView();
    } catch (e) { if (!quiet) toast('Idea box: ' + e.message); } finally { ideaSyncing = false; }
  }

  async function captureIdea(preset) {
    let where = preset || (state.project && !isEmptyProject(state.project) ? 'project' : 'box');
    const ta = h('textarea', { class: 'input idea-input', rows: 6, placeholder: 'What if…' });
    const tags = h('input', { class: 'input', placeholder: 'Tags (optional): character, twist, setting…' });
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    let rec = null;
    const mic = SR ? h('button', { class: 'btn small idea-mic', type: 'button', onclick: () => {
      if (rec) { rec.stop(); return; }
      rec = new SR();
      rec.lang = navigator.language || 'en-US';
      rec.continuous = true; rec.interimResults = true;
      const before = ta.value ? ta.value.replace(/\s*$/, ' ') : '';
      let said = '';
      rec.onresult = (e) => { let fin = '', tmp = ''; for (let i = 0; i < e.results.length; i++) (e.results[i].isFinal ? (fin += e.results[i][0].transcript) : (tmp += e.results[i][0].transcript)); said = fin; ta.value = before + fin + tmp; };
      rec.onend = () => { rec = null; mic.classList.remove('on'); mic.textContent = '🎤 Dictate'; ta.value = before + said; };
      rec.onerror = (e) => { if (e.error === 'not-allowed') toast('The browser did not allow the microphone.'); };
      rec.start();
      mic.classList.add('on'); mic.textContent = '■ Stop';
    } }, '🎤 Dictate') : null;
    const seg = h('div', { class: 'seg' }, [['project', 'For “' + (state.project.title || 'this project') + '”'], ['box', 'For any story (idea box)']].map(([k, l]) => h('button', { type: 'button', class: 'seg-btn' + (where === k ? ' on' : ''), onclick: (e) => { where = k; seg.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('on', b === e.currentTarget)); } }, l)));
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); ta.closest('.modal').querySelector('.btn.primary').click(); } });
    const ok = await modal({ title: '💡 An idea', body: h('div', { class: 'idea-capture' }, ta, h('div', { class: 'row-gap' }, mic, h('span', { class: 'muted small' }, 'Ctrl+Enter saves')), tags, seg), buttons: [{ label: 'Cancel', value: false }, { label: 'Save idea', value: true, primary: true }] });
    if (rec) rec.stop();
    const text = ta.value.trim();
    if (!ok || !text) return;
    const idea = { id: SD.uid(), name: firstWords(text), text, tags: tags.value.trim(), at: new Date().toISOString() };
    if (where === 'project') { state.project.ideas = state.project.ideas || []; state.project.ideas.unshift(idea); markDirty(); renderDocList(); }
    else { idea.from = state.project.title; ideaBox.ideas.unshift(idea); saveIdeaBox(); }
    if (isIdeas()) renderView();
    toastAction(where === 'project' ? 'Idea saved in this project.' : 'Idea saved in the idea box.', 'Show', () => { state.ideasTab = where; selectDoc('__ideas'); });
  }

  function renderIdeas(root) {
    const box = (state.ideasTab || 'project') === 'box';
    const list = box ? ideaBox.ideas : (state.project.ideas = state.project.ideas || []);
    const changed = () => { if (box) saveIdeaBox(); else { markDirty(); renderDocList(); } };
    state.ideaShow = state.ideaShow || 'open';
    state.ideaQ = state.ideaQ || '';
    const q = state.ideaQ.trim().toLowerCase();
    const shown = list.filter((x) => (state.ideaShow === 'all' || (state.ideaShow === 'used' ? x.used : !x.used)) && (!q || (x.text + ' ' + (x.tags || '')).toLowerCase().includes(q)));
    const card = (x) => h('div', { class: 'idea-card' + (x.used ? ' used' : '') },
      autoGrow(h('textarea', { class: 'idea-text', rows: 2, value: x.text, oninput: (e) => { x.text = e.target.value; x.name = firstWords(x.text); changed(); } })),
      h('div', { class: 'idea-meta' },
        h('input', { class: 'idea-tags', value: x.tags || '', placeholder: '+ tags', oninput: (e) => { x.tags = e.target.value; changed(); } }),
        h('span', { class: 'muted small' }, ago(x.at) + (box && x.from ? ' · while working on “' + x.from + '”' : '') + (x.used ? ' · ✓ ' + (x.usedIn ? 'used in “' + x.usedIn + '”' : 'used') : '')),
        h('div', { class: 'idea-actions' },
          box ? h('button', { class: 'btn ghost small', title: 'Start a new project from this idea', onclick: async () => {
            if (!(await confirmDiscard('Start a new project from this idea?'))) return;
            const p = SD.newProject();
            p.title = firstWords(x.text).replace(/[.!?,;:]+$/, '');
            const n = SD.newNote('The idea'); n.html = SD.textToHtml(x.text); n.text = x.text;
            p.documents.push(n);
            p.ideas = [Object.assign({}, x, { id: SD.uid() })];
            x.used = true; x.usedIn = p.title; saveIdeaBox();
            setProject(p);
            toast('New project “' + p.title + '” — the idea is in its notes.');
          } }, '✦ New project') : null,
          box ? h('button', { class: 'btn ghost small', title: 'Copy it into the ideas of “' + state.project.title + '”', onclick: () => { state.project.ideas = state.project.ideas || []; state.project.ideas.unshift(Object.assign({}, x, { id: SD.uid(), used: false })); x.used = true; x.usedIn = state.project.title; markDirty(); saveIdeaBox(); renderView(); renderDocList(); toast('Copied into “' + state.project.title + '”.'); } }, '→ This project')
            : h('button', { class: 'btn ghost small', title: 'Make a note from this idea', onclick: () => { const n = SD.newNote(firstWords(x.text)); n.html = SD.textToHtml(x.text); n.text = x.text; state.project.documents.push(n); x.used = true; x.usedIn = 'a note'; markDirty(); renderDocList(); selectDoc(n.id); } }, '→ Note'),
          box ? null : h('button', { class: 'btn ghost small', title: 'Move it to the idea box, for another story', onclick: () => { ideaBox.ideas.unshift(Object.assign({}, x, { from: state.project.title })); list.splice(list.indexOf(x), 1); markDirty(); saveIdeaBox(); renderView(); renderDocList(); } }, '→ Idea box'),
          h('button', { class: 'btn ghost small', onclick: () => { x.used = !x.used; changed(); renderView(); } }, x.used ? 'Not used' : '✓ Used'),
          h('button', { class: 'icon-btn', title: 'Delete', 'aria-label': 'Delete idea', onclick: () => { list.splice(list.indexOf(x), 1); changed(); renderView(); } }, '×'))));
    root.append(h('div', { class: 'ideas' },
      h('p', { class: 'muted small' }, box ? 'Ideas for any story — kept outside your projects, on every device you sync. When you have time for something new, start here.' : 'Ideas for “' + state.project.title + '”: a scene, a line, a twist. Turn one into a note when you are ready for it.'),
      h('div', { class: 'row-gap' },
        h('button', { class: 'btn primary small', onclick: () => captureIdea(box ? 'box' : 'project') }, '💡 New idea'),
        h('input', { class: 'input small', type: 'search', placeholder: 'Search ideas and tags…', value: state.ideaQ, oninput: debounce((e) => { state.ideaQ = e.target.value; renderView(); setTimeout(() => { const i = document.querySelector('.ideas input[type=search]'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 0); }, 250) }),
        h('select', { class: 'select small', onchange: (e) => { state.ideaShow = e.target.value; renderView(); } }, [['open', 'Not used yet'], ['used', 'Used'], ['all', 'All']].map(([k, l]) => h('option', { value: k, selected: state.ideaShow === k }, l))),
        box && !SD.sync.creds() ? h('span', { class: 'muted small' }, 'Connect GitHub (☁) to have the idea box on all your devices.') : null),
      shown.length ? h('div', { class: 'idea-list' }, shown.map(card)) : h('p', { class: 'muted' }, list.length ? 'No ideas match.' : 'No ideas yet. Press 💡 at the top — on any page, on any device.')));
  }

  // ---------- activity: what was edited, when ----------
  function renderActivity(root) {
    const p = state.project;
    const log = Array.isArray(p.activity) ? p.activity : [];
    const docById = (id) => p.documents.find((d) => d.id === id);
    const icon = (x) => (x.kind === 'scene' ? '🎬' : x.kind === 'item' ? '🗂' : (() => { const d = docById(x.id); return d ? (SD.KINDS[d.kind] ? SD.KINDS[d.kind].icon : d.kind === 'note' ? '📝' : d.kind === 'script' ? SD.SCRIPT_TYPES[d.scriptType].icon : '📄') : '📄'; })());
    const exists = (x) => (x.kind === 'item' ? !!catalogById(x.id) : x.kind === 'scene' ? !!(docById(x.doc) && docById(x.doc).elements.some((e) => e.id === x.id)) : !!docById(x.id));
    const open = (x) => () => { if (x.kind === 'item') openCatalogItem(x.id); else if (x.kind === 'scene') SD.ui.goToScene(x.doc, x.id); else selectDoc(x.id); };
    const nameOf = (x) => (x.kind === 'item' ? (catalogById(x.id) || x).name : x.kind === 'scene' ? (() => { const d = docById(x.doc); const sc = d && SD.getScenes(d).find((s) => s.id === x.id); return sc ? `Sc ${sc.number} · ${(sc.el.text || 'Untitled').toUpperCase()}` : x.name; })() : (docById(x.id) || x).name);
    const where = (x) => (x.kind === 'scene' ? (docById(x.doc) || {}).name || '' : x.kind === 'item' ? SD.categoryById(x.cat || (catalogById(x.id) || {}).category).one : '');
    const time = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const dayOf = (iso) => { const d = new Date(iso); const today = new Date(); const y = new Date(); y.setDate(today.getDate() - 1); return d.toDateString() === today.toDateString() ? 'Today' : d.toDateString() === y.toDateString() ? 'Yesterday' : d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' }); };
    const row = (x, right) => h('button', { class: 'act-row' + (exists(x) ? '' : ' gone'), onclick: exists(x) ? open(x) : null, title: exists(x) ? 'Open' : 'This was deleted' },
      h('span', { class: 'act-icon' }, icon(x)), h('span', { class: 'act-name' }, nameOf(x)), h('span', { class: 'muted small act-where' }, where(x)), h('span', { class: 'muted small act-time' }, right));
    if ((state.actTab || 'log') === 'log') {
      const days = new Map();
      for (const x of log) { const k = dayOf(x.t); if (!days.has(k)) days.set(k, []); days.get(k).push(x); }
      root.append(h('div', { class: 'act' },
        h('p', { class: 'muted small' }, 'Everything you edited in this project, newest first — scripts, scenes, notes, boards and catalog pages. Edits a few minutes apart count as one session.'),
        log.length ? [...days.entries()].slice(0, 120).map(([day, xs]) => h('section', { class: 'act-day' }, h('h3', {}, day),
          xs.map((x) => row(x, (x.from && x.from.slice(0, 16) !== x.t.slice(0, 16) ? time(x.from) + '–' : '') + time(x.t) + (x.n > 1 ? ' · ' + x.n + ' edits' : '')))))
          : h('p', { class: 'muted' }, 'Nothing yet. From now on, every edit shows up here.')));
      return;
    }
    // everything, with the last time it was edited — oldest first finds what you have not touched in a while
    const last = new Map();
    for (const x of log) if (!last.has(x.id)) last.set(x.id, x);
    const all = [
      ...p.documents.map((d) => ({ id: d.id, kind: 'doc', name: d.name, t: (last.get(d.id) || {}).t || d.modified || null })),
      ...p.catalog.map((c) => ({ id: c.id, kind: 'item', name: c.name, cat: c.category, t: (last.get(c.id) || {}).t || c.modified || null })),
      ...p.documents.filter((d) => d.kind === 'script').flatMap((d) => SD.getScenes(d).map((sc) => ({ id: sc.id, kind: 'scene', doc: d.id, name: sc.el.text, t: (last.get(sc.id) || {}).t || null }))),
    ];
    state.actSort = state.actSort || 'old';
    state.actKind = state.actKind || 'all';
    const shown = all.filter((x) => state.actKind === 'all' || x.kind === state.actKind).sort((a, b) => (state.actSort === 'old' ? (a.t || '').localeCompare(b.t || '') : (b.t || '').localeCompare(a.t || '')));
    root.append(h('div', { class: 'act' },
      h('div', { class: 'row-gap' },
        h('select', { class: 'select small', onchange: (e) => { state.actKind = e.target.value; renderView(); } }, [['all', 'Everything'], ['doc', 'Documents'], ['scene', 'Scenes'], ['item', 'Catalog']].map(([k, l]) => h('option', { value: k, selected: state.actKind === k }, l))),
        h('select', { class: 'select small', onchange: (e) => { state.actSort = e.target.value; renderView(); } }, [['old', 'Longest ago first'], ['new', 'Most recent first']].map(([k, l]) => h('option', { value: k, selected: state.actSort === k }, l)))),
      h('div', { class: 'act-list' }, shown.map((x) => row(x, x.t ? ago(x.t) : 'not since tracking began')))));
  }

  // ---------- [[links]] in notes ----------
  const linkName = (t) => String(t || '').replace(/^\[\[|\]\]$/g, '').split('|')[0].trim();
  function followLink(text) {
    const name = linkName(text);
    const r = SD.resolveLink(state.project, name);
    if (!r) { SD.createLinked(name); return; }
    if (r.type === 'item') openCatalogItem(r.item.id); else if (r.type === 'world') SD.worldUI.open(r.page.id); else selectDoc(r.doc.id);
  }
  // show every [[link]] in a note as a link
  function decorateLinks(ed) {
    const walker = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
    const hits = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if (/\[\[[^\[\]]+\]\]/.test(n.data) && !n.parentNode.closest('.wl, a, code, pre')) hits.push(n);
    for (const n of hits) {
      const frag = document.createDocumentFragment();
      let last = 0;
      n.data.replace(/\[\[[^\[\]]{1,160}\]\]/g, (m, at) => { frag.append(n.data.slice(last, at)); const s = document.createElement('span'); s.className = 'wl'; s.textContent = m; s.title = 'Ctrl+click to open'; frag.append(s); last = at + m.length; return m; });
      frag.append(n.data.slice(last));
      n.replaceWith(frag);
    }
    for (const s of ed.querySelectorAll('.wl')) s.classList.toggle('missing', !SD.resolveLink(state.project, linkName(s.textContent)));
  }
  // the link just typed ("]]") becomes a link, and typing goes on after it
  function wrapLinkAtCaret() {
    const sel = getSelection();
    const node = sel.anchorNode, off = sel.anchorOffset;
    if (!node || node.nodeType !== 3 || node.parentNode.closest('.wl')) return;
    const m = node.data.slice(0, off).match(/\[\[[^\[\]]{1,160}\]\]$/);
    if (!m) return;
    const after = node.splitText(off);
    const mid = node.splitText(off - m[0].length);
    const s = document.createElement('span');
    s.className = 'wl' + (SD.resolveLink(state.project, linkName(m[0])) ? '' : ' missing');
    s.textContent = m[0];
    s.title = 'Ctrl+click to open';
    mid.replaceWith(s);
    const ZW = String.fromCharCode(0x200b);
    if (!after.data.startsWith(ZW)) after.insertData(0, ZW);
    sel.collapse(after, 1);
  }
  // typing "[[" suggests what to link to
  function linkSuggest(ed, save) {
    const sel = getSelection();
    const node = sel.anchorNode;
    if (!sel.isCollapsed || !node || node.nodeType !== 3 || node.parentNode.closest('.wl')) { linkSuggest.close(); return; }
    const off = sel.anchorOffset;
    const m = node.data.slice(0, off).match(/\[\[([^\[\]|]{0,40})$/);
    if (!m) { linkSuggest.close(); return; }
    const q = m[1].trim().toLowerCase();
    const all = SD.linkTargets(state.project);
    const list = all.filter((t) => !q || t.name.toLowerCase().includes(q)).sort((a, b) => (b.name.toLowerCase().startsWith(q) - a.name.toLowerCase().startsWith(q)) || a.name.length - b.name.length).slice(0, 8);
    if (!list.length) { linkSuggest.close(); return; }
    const pick = (t) => {
      const start = off - m[0].length;
      node.data = node.data.slice(0, start) + '[[' + t.name + ']]' + node.data.slice(off);
      const r = document.createRange(); r.setStart(node, start + t.name.length + 4); r.collapse(true); sel.removeAllRanges(); sel.addRange(r);
      wrapLinkAtCaret();
      linkSuggest.close();
      save();
    };
    let cur = 0;
    const box = linkSuggest.box || (linkSuggest.box = h('div', { class: 'autocomplete link-ac', role: 'listbox' }));
    const draw = () => box.replaceChildren(...list.map((t, i) => h('div', { class: 'ac-item' + (i === cur ? ' active' : ''), onmousedown: (e) => { e.preventDefault(); pick(t); } }, h('i', { class: 'gr-key', style: `background:${t.color}` }), h('span', {}, t.name), h('span', { class: 'ac-sub' }, t.sub))));
    draw();
    const rect = sel.getRangeAt(0).getBoundingClientRect();
    Object.assign(box.style, { left: Math.min(rect.left, innerWidth - 280) + 'px', top: rect.bottom + 4 + 'px' });
    if (!box.isConnected) document.body.append(box);
    linkSuggest.key = (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { cur = (cur + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length; draw(); return true; }
      if (e.key === 'Enter' || e.key === 'Tab') { pick(list[cur]); return true; }
      if (e.key === 'Escape') { linkSuggest.close(); return true; }
      return false;
    };
  }
  linkSuggest.close = () => { if (linkSuggest.box) { linkSuggest.box.remove(); linkSuggest.box = null; } };
  linkSuggest.key = () => false;

  // which notes, scenes and catalog pages link to this note
  function noteBacklinks(d) {
    const back = SD.backlinks(state.project, d);
    const links = SD.wikiLinks(d.text);
    const facts = SD.world.canonFor(links.map((n) => SD.world.pageByName(n)).filter(Boolean).map((x) => x.id));
    if (!back.length && !links.length) return h('p', { class: 'muted small note-links-help' }, 'Tip: type [[ to link to a character, place, note or anything in the catalog. Links show up in the Connections graph.');
    const chip = (label, go) => h('button', { class: 'chip link', onclick: go }, label);
    return h('div', { class: 'note-links' },
      back.length ? h('div', {}, h('span', { class: 'lbl' }, 'Linked from'), h('div', { class: 'chips' }, back.map((b) => (b.type === 'doc' ? chip('📝 ' + b.doc.name, () => selectDoc(b.doc.id)) : b.type === 'scene' ? chip('🎬 Sc ' + b.scene.number + ' ' + (b.scene.el.text || '').toUpperCase(), () => SD.ui.goToScene(b.doc.id, b.scene.id)) : chip(b.item.name, () => openCatalogItem(b.item.id)))))) : null,
      h('button', { class: 'btn ghost small', onclick: () => SD.showInGraph(d.id) }, '🧠 Show in the graph'),
      facts.length ? canonBox(facts) : null);
  }
  // canon facts of the world, as a reminder
  function canonBox(facts) {
    return h('div', { class: 'canon-box' }, h('div', { class: 'lbl' }, '✦ World canon'), h('ul', {}, facts.map((c) => h('li', {}, c.text))));
  }

  // the paragraph, heading or list item the cursor is in
  function noteBlock(ed) {
    const sel = getSelection();
    let n = sel.anchorNode;
    while (n && n !== ed && !(n.nodeType === 1 && /^(P|DIV|H[1-6]|LI|BLOCKQUOTE|PRE)$/.test(n.tagName))) n = n.parentNode;
    return n && n !== ed ? n : null;
  }

  // Markdown shortcuts while typing: "# " "- " "1. " "> " at the start of a line, **bold** *italic* ~~strike~~ `code` [link](url)
  function markdownShortcut(ed, typed) {
    const sel = getSelection();
    if (!sel.isCollapsed || !sel.anchorNode || sel.anchorNode.nodeType !== 3) return;
    const node = sel.anchorNode, off = sel.anchorOffset;
    const before = node.data.slice(0, off);
    const select = (a, b) => { const r = document.createRange(); r.setStart(node, a); r.setEnd(node, b); sel.removeAllRanges(); sel.addRange(r); };
    if (typed === ' ') {
      const blk = noteBlock(ed);
      const atStart = !blk || blk.textContent.replace(/\u00a0/g, ' ').trimStart().length === before.replace(/\u00a0/g, ' ').trimStart().length;
      const m = before.replace(/\u00a0/g, ' ').match(/^\s*(#{1,3}|[-*+]|1[.)]|>|\[ ?\]|\[x\])\s$/i);
      if (m && atStart && (!blk || blk.tagName !== 'LI' || m[1].startsWith('['))) {
        // a moment later, outside the typing event, so the browser's formatting commands run
        setTimeout(() => {
          if (!node.isConnected || !node.data.startsWith(before)) return;
          select(0, off);
          document.execCommand('delete');
          const mk = m[1].toLowerCase();
          if (mk.startsWith('#')) document.execCommand('formatBlock', false, '<h' + mk.length + '>');
          else if (mk === '>') document.execCommand('formatBlock', false, '<blockquote>');
          else if (/^1/.test(mk)) document.execCommand('insertOrderedList');
          else if (mk.startsWith('[')) document.execCommand('insertText', false, mk === '[x]' ? '☑ ' : '☐ ');
          else document.execCommand('insertUnorderedList');
          ed.dispatchEvent(new Event('input'));
        }, 0);
        return;
      }
    }
    const rules = [
      [/\*\*([^*\s][^*]*?)\*\*$/, 'b'], [/(?<![\w_])__([^_\s][^_]*?)__$/, 'b'],
      [/(?<![*\w])\*([^*\s][^*]*?)\*$/, 'i'], [/(?<![\w_])_([^_\s][^_]*?)_$/, 'i'],
      [/~~([^~]+?)~~$/, 's'], [/`([^`]+)`$/, 'code'],
      [/\[([^\]]+)\]\(((?:https?:\/\/|mailto:)[^)\s]+)\)$/, 'a'],
    ];
    for (const [re, tag] of rules) {
      const m = before.match(re);
      if (!m) continue;
      // swap the marked-up text for the formatted element, and keep typing in plain text after it
      const after = node.splitText(off);
      const mid = node.splitText(off - m[0].length);
      const el = document.createElement(tag);
      el.textContent = m[1];
      if (tag === 'a') el.setAttribute('href', m[2]);
      mid.replaceWith(el);
      // an invisible character after the element stops the browser from typing on inside it
      const ZW = String.fromCharCode(0x200b);
      if (!after.data.startsWith(ZW)) after.insertData(0, ZW);
      sel.collapse(after, 1);
      return;
    }
  }

  function exportNoteMd(d) {
    download(safeName(d.name) + '.md', SD.htmlToMarkdown(d.html || SD.textToHtml(d.text)), 'text/markdown;charset=utf-8');
  }

  // Which characters, locations… a note is about; their catalog pages list the note.
  function noteAboutBar(d) {
    d.about = d.about || [];
    const bar = h('div', { class: 'note-about' });
    const draw = () => {
      const items = d.about.map((id) => state.project.catalog.find((c) => c.id === id)).filter(Boolean);
      bar.replaceChildren(h('span', { class: 'muted small' }, 'About:'),
        ...items.map((c) => h('span', { class: 'chip', style: `--chip:${SD.categoryById(c.category).color}` },
          h('button', { class: 'chip-name', title: 'Open in the catalog', onclick: () => openCatalogItem(c.id) }, c.name || 'Unnamed'),
          h('button', { class: 'chip-x', 'aria-label': 'Remove ' + c.name, onclick: () => { d.about = d.about.filter((x) => x !== c.id); markDirty(); draw(); } }, '×'))),
        h('button', {
          class: 'btn ghost small', onclick: (e) => {
            const pick = state.project.catalog.filter((c) => !d.about.includes(c.id) && c.name.trim()).sort((a, b) => (a.category === 'character' ? 0 : 1) - (b.category === 'character' ? 0 : 1) || a.name.localeCompare(b.name)).slice(0, 60);
            if (!pick.length) { toast('Add characters or locations to the Master Catalog first.'); return; }
            popupMenu(e.currentTarget, pick.map((c) => ({ label: SD.categoryById(c.category).one + ': ' + c.name, run: () => { d.about.push(c.id); markDirty(); draw(); } })));
          },
        }, items.length ? '+ Link' : '+ Link to a character, location…'));
    };
    draw();
    return bar;
  }

  // A new note about a catalog item, filed in a folder such as “Character notes”.
  function newNoteAbout(c) {
    const p = state.project;
    const fname = SD.categoryById(c.category).one + ' notes';
    let f = p.folders.find((x) => x.name === fname);
    if (!f) { f = { id: SD.uid(), name: fname, open: true }; p.folders.push(f); }
    const d = SD.newNote((c.name || 'Untitled') + ' — notes');
    d.folder = f.id; d.about = [c.id];
    p.documents.push(d);
    f.open = true;
    markDirty();
    selectDoc(d.id);
  }

  function noteCmd(cmd, arg) {
    const ed = $('.note-rich');
    if (!ed) { if (state.noteMd) toast('Formatting buttons work in the formatted view; in Markdown, type **bold**, *italic*, # heading…'); return; }
    if (!ed.contains(document.getSelection().anchorNode)) ed.focus();
    document.execCommand(cmd, false, arg);
    ed.dispatchEvent(new Event('input'));
  }

  function noteToolbar(d) {
    const b = (label, title, run, cls = '') => h('button', { class: 'btn ghost small note-btn ' + cls, title, onmousedown: (e) => e.preventDefault(), onclick: run }, label);
    return [
      h('div', { class: 'tb-group' },
        b('H1', 'Big heading', () => noteCmd('formatBlock', '<h1>')),
        b('H2', 'Heading', () => noteCmd('formatBlock', '<h2>')),
        b('H3', 'Small heading', () => noteCmd('formatBlock', '<h3>')),
        b('¶', 'Normal text', () => noteCmd('formatBlock', '<p>'))),
      h('div', { class: 'tb-group' },
        b('B', 'Bold (Ctrl+B)', () => noteCmd('bold'), 'fb'),
        b('I', 'Italic (Ctrl+I)', () => noteCmd('italic'), 'fi'),
        b('U', 'Underline (Ctrl+U)', () => noteCmd('underline'), 'fu'),
        b('S', 'Strike through', () => noteCmd('strikeThrough'), 'fs')),
      h('div', { class: 'tb-group' },
        b('• List', 'Bulleted list', () => noteCmd('insertUnorderedList')),
        b('1. List', 'Numbered list', () => noteCmd('insertOrderedList')),
        b('❝ Quote', 'Quote', () => noteCmd('formatBlock', '<blockquote>')),
        b('―', 'Divider line', () => noteCmd('insertHorizontalRule')),
        b('✕ Format', 'Remove formatting from the selection', () => { noteCmd('removeFormat'); noteCmd('formatBlock', '<p>'); })),
      h('div', { class: 'tb-group' },
        h('button', { class: 'btn ghost small' + (state.noteMd ? ' on' : ''), title: state.noteMd ? 'Back to the formatted note' : 'Edit the note as Markdown', onclick: () => { state.noteMd = !state.noteMd; renderView(); } }, state.noteMd ? '¶ Formatted' : 'M↓ Markdown'),
        h('button', { class: 'btn ghost small', title: 'Download as a Markdown file (.md)', onclick: () => exportNoteMd(d) }, '.md'),
        h('button', { class: 'btn ghost small', title: 'Print or save as PDF', onclick: () => printNote(d) }, 'Print')),
    ];
  }

  function printNote(d) {
    const body = h('div', { class: 'note-print' });
    body.innerHTML = SD.sanitizeHtml(d.html || SD.textToHtml(d.text));
    printNodes('print-note', [h('h1', { class: 'note-print-title' }, d.name), body], { title: d.name, margin: '0.9in' });
  }

  // ---------- Master catalog ----------
  const catalogById = (id) => state.project.catalog.find((c) => c.id === id) || null;

  // Open the catalog on one item (or create it when missing).
  function openCatalogItem(id, create) {
    syncEditor();
    let item = id ? catalogById(id) : null;
    if (!item && create) {
      item = SD.findCatalogItem(state.project, create.category, create.name);
      if (!item) {
        item = SD.newCatalogItem(create.category, create.name);
        SD.world.autoLink(item);
        state.project.catalog.push(item);
        markDirty();
      }
    }
    if (!item) return;
    state.catalogSel = item.id;
    state.catalogFilter = 'all';
    state.catalogSearch = '';
    state.docId = '__catalog';
    document.body.classList.remove('show-sidebar', 'show-inspector');
    renderDocList();
    renderView();
  }

  function itemSubtitle(c) {
    const actorOf = (ch) => catalogById(ch.links.playedBy);
    if (c.category === 'character') { const a = actorOf(c); return [c.fields.function, a ? 'played by ' + a.name : ''].filter(Boolean).join(' · '); }
    if (c.category === 'actor') {
      const roles = state.project.catalog.filter((x) => x.category === 'character' && x.links.playedBy === c.id).map((x) => x.name);
      return roles.length ? 'plays ' + roles.join(', ') : 'no role yet';
    }
    const users = SD.linkIds(c, 'usedBy').map(catalogById).filter(Boolean).map((x) => x.name);
    if (users.length) return users.join(', ');
    return (c.description || '').split('\n')[0];
  }

  function avatarNode(c, cls = 'avatar') {
    const cat = SD.categoryById(c.category);
    if (c.media && c.media[0]) return h('img', { class: cls, src: c.media[0].data, alt: '' });
    return h('span', { class: cls + ' initial', style: `--chip:${cat.color}` }, (c.name.trim()[0] || '?').toUpperCase());
  }

  function renderCatalog(root) {
    const p = state.project;
    const wrap = h('div', { class: 'catalog' });
    const listPane = h('div', { class: 'cat-list-pane' });
    const detailPane = h('div', { class: 'cat-detail-pane' });
    wrap.append(listPane, detailPane);
    root.append(wrap);
    if (state.catalogSel && !catalogById(state.catalogSel)) state.catalogSel = null;

    const renderList = () => {
      const q = (state.catalogSearch || '').trim().toLowerCase();
      const filter = state.catalogFilter;
      const counts = {};
      p.catalog.forEach((c) => { counts[c.category] = (counts[c.category] || 0) + 1; });
      const match = (c) => (filter === 'all' || c.category === filter) &&
        (!q || [c.name, c.description, c.tags, ...Object.values(c.fields)].join(' ').toLowerCase().includes(q));
      const groups = SD.CATEGORIES.map((cat) => ({ cat, items: p.catalog.filter((c) => c.category === cat.id && match(c)).sort((a, b) => a.name.localeCompare(b.name)) }))
        .filter((g) => g.items.length);

      const search = h('input', {
        class: 'input', type: 'search', placeholder: 'Search names, tags, notes…', value: state.catalogSearch || '',
        oninput: (e) => { state.catalogSearch = e.target.value; renderListBody(); },
      });
      const filterSel = h('select', { class: 'select', onchange: (e) => { state.catalogFilter = e.target.value; renderList(); } },
        h('option', { value: 'all' }, `All categories (${p.catalog.length})`),
        SD.CATEGORIES.map((c) => h('option', { value: c.id, selected: c.id === filter }, `${c.label}${counts[c.id] ? ' (' + counts[c.id] + ')' : ''}`)));
      const body = h('div', { class: 'cat-list' });
      const renderListBody = () => {
        const q2 = (state.catalogSearch || '').trim().toLowerCase();
        const m2 = (c) => (state.catalogFilter === 'all' || c.category === state.catalogFilter) &&
          (!q2 || [c.name, c.description, c.tags, ...Object.values(c.fields)].join(' ').toLowerCase().includes(q2));
        const gs = SD.CATEGORIES.map((cat) => ({ cat, items: p.catalog.filter((c) => c.category === cat.id && m2(c)).sort((a, b) => a.name.localeCompare(b.name)) })).filter((g) => g.items.length);
        body.replaceChildren(...(gs.length ? gs.map(({ cat, items }) => h('div', { class: 'cat-group' },
          h('div', { class: 'cat-group-head', style: `--chip:${cat.color}` }, h('span', { class: 'dot' }), cat.label, h('span', { class: 'count' }, items.length)),
          items.map((c) => h('button', {
            class: 'cat-row-item' + (c.id === state.catalogSel ? ' active' : ''), dataset: { id: c.id },
            // only move the highlight, so the list keeps its scroll position
            onclick: () => { state.catalogSel = c.id; body.querySelectorAll('.cat-row-item.active').forEach((x) => x.classList.remove('active')); body.querySelector(`[data-id="${c.id}"]`)?.classList.add('active'); renderDetail(); },
          }, avatarNode(c), h('span', { class: 'cat-row-text' }, h('span', { class: 'cat-row-name' }, c.name || h('em', {}, 'Unnamed')), h('span', { class: 'cat-row-sub' }, itemSubtitle(c))))))) : [
          h('div', { class: 'empty-state small' }, p.catalog.length ? 'Nothing matches.' : 'Your catalog is empty. Add characters, actors, locations and props — or import them from your scripts.'),
        ]));
      };
      void groups;
      const oldList = listPane.querySelector('.cat-list');
      const keepScroll = oldList ? oldList.scrollTop : 0;
      renderListBody();
      listPane.replaceChildren(
        h('div', { class: 'cat-list-head' },
          h('div', { class: 'cat-list-title' }, h('h2', {}, 'Master Catalog'),
            h('button', { class: 'btn primary small', onclick: (e) => addMenu(e.currentTarget) }, '+ Add')),
          search, filterSel,
          h('button', { class: 'btn ghost small', onclick: scanScripts, title: 'Find character names and locations in your scripts' }, 'Import characters & locations from scripts')),
        body);
      body.scrollTop = keepScroll;
      renderList.body = renderListBody;
    };

    const addMenu = (anchor) => {
      const groupsOrder = [...new Set(SD.CATEGORIES.map((c) => c.group))];
      const items = [];
      groupsOrder.forEach((g, i) => {
        if (i) items.push('-');
        SD.CATEGORIES.filter((c) => c.group === g).forEach((c) => items.push({ label: c.one, run: () => addItem(c.id) }));
      });
      popupMenu(anchor, items);
    };
    const addItem = (category) => {
      const item = SD.newCatalogItem(category, '');
      p.catalog.push(item);
      state.catalogSel = item.id;
      if (state.catalogFilter !== 'all' && state.catalogFilter !== category) state.catalogFilter = category;
      markDirty();
      renderList();
      renderDetail();
      renderDocList();
      setTimeout(() => detailPane.querySelector('.item-name')?.focus(), 0);
    };

    const scanScripts = () => {
      let added = 0;
      for (const d of p.documents) {
        if (d.kind !== 'script') continue;
        for (const e of d.elements) {
          if (e.type === 'character') { const n = SD.charName(e.text); if (n && !SD.findCatalogItem(p, 'character', n)) { const it = SD.newCatalogItem('character', n); SD.world.autoLink(it); p.catalog.push(it); added++; } }
          if (e.type === 'scene' && d.scriptType !== 'comic') { const l = SD.parseSceneHeading(e.text).location; if (l && !SD.findCatalogItem(p, 'location', l)) { const it = SD.newCatalogItem('location', l); SD.world.autoLink(it); p.catalog.push(it); added++; } }
        }
      }
      if (added) markDirty();
      toast(added ? `Added ${added} new item${added > 1 ? 's' : ''} from your scripts.` : 'Everything in your scripts is already in the catalog.');
      renderList();
      renderDocList();
    };

    const renderDetail = () => {
      const c = catalogById(state.catalogSel);
      if (!c) {
        detailPane.replaceChildren(h('div', { class: 'empty-state' },
          h('div', { class: 'empty-icon' }, '🗂️'),
          h('p', {}, 'Pick an item on the left, or add a new one.'),
          h('p', { class: 'muted small' }, 'Tip: link a Character to an Actor with “Played by”, then print an Actor pack so the actor sees exactly who their character is.')));
        return;
      }
      detailPane.replaceChildren(itemDetail(c, {
        onRename: () => renderList.body(),
        onStructure: () => { renderList(); renderDetail(); renderDocList(); },
        onDelete: () => { state.catalogSel = null; renderList(); renderDetail(); renderDocList(); },
      }));
      detailPane.scrollTop = 0;
    };

    renderList();
    renderDetail();
  }

  function autoGrow(ta) {
    const fit = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight + 2, 600) + 'px'; };
    ta.addEventListener('input', fit);
    requestAnimationFrame(fit);
    return ta;
  }

  function itemDetail(c, cb) {
    const p = state.project;
    const cat = SD.categoryById(c.category);
    const changed = () => markDirty();

    // ----- one field -----
    const fieldNode = (f) => {
      const id = 'f-' + c.id + '-' + f.key;
      let control;
      if (f.type === 'link') control = linkControl(c, f, cb);
      else if (f.type === 'scenes') control = sceneLinksControl(c, f, changed);
      else if (f.type === 'shootdays') control = shootDaysControl(c, f, changed);
      else if (f.type === 'counts') control = countsControl(c, f, changed);
      else if (f.type === 'date') {
        const v = c.fields[f.key] || '';
        control = h('input', { class: 'input', id, type: !v || /^\d{4}-\d{2}-\d{2}$/.test(v) ? 'date' : 'text', value: v, onchange: (e) => { if (e.target.value) c.fields[f.key] = e.target.value; else delete c.fields[f.key]; changed(); } });
      }
      else if (f.type === 'select') {
        control = h('select', { class: 'select', id, onchange: (e) => { if (e.target.value) c.fields[f.key] = e.target.value; else delete c.fields[f.key]; changed(); cb.onRename(); } },
          h('option', { value: '' }, '—'), f.options.map((o) => h('option', { value: o, selected: c.fields[f.key] === o }, o)));
        if (c.fields[f.key] && !f.options.includes(c.fields[f.key])) control.append(h('option', { value: c.fields[f.key], selected: true }, c.fields[f.key]));
      } else if (f.type === 'textarea') {
        control = autoGrow(h('textarea', { class: 'input', id, rows: 2, value: c.fields[f.key] || '', oninput: (e) => { c.fields[f.key] = e.target.value; changed(); } }));
      } else {
        control = h('input', { class: 'input', id, type: f.type === 'email' ? 'email' : 'text', value: c.fields[f.key] || '', oninput: (e) => { c.fields[f.key] = e.target.value; changed(); } });
      }
      const extra = [];
      if (f.map) extra.push(h('a', { class: 'small-link', href: '#', onclick: (e) => { e.preventDefault(); const a = (c.fields[f.key] || c.name).trim(); if (a) window.open('https://www.openstreetmap.org/search?query=' + encodeURIComponent(a), '_blank', 'noopener'); } }, 'Open in map ↗'));
      if (f.type === 'url' && c.fields[f.key]) extra.push(h('a', { class: 'small-link', href: /^https?:/i.test(c.fields[f.key]) ? c.fields[f.key] : 'https://' + c.fields[f.key], target: '_blank', rel: 'noopener' }, 'Open link ↗'));
      // written down, but never on screen?
      if (f.shown && String(c.fields[f.key] || '').trim() && !SD.sceneRefs(c.fields[f.shown]).length) extra.push(h('div', { class: 'shown-hint', dataset: { for: f.shown } }, f.key === 'secret' ? '◌ Never revealed yet. If that is the point, fine — otherwise link the scene where it comes out.' : '◌ Not on screen yet — link the scene where we see it, just below.'));
      return h('div', { class: 'ffield' + (f.wide || f.type === 'link' && f.multi ? ' wide' : '') },
        h('label', { class: 'lbl', for: id }, f.label), control,
        f.help ? h('div', { class: 'help-text' }, f.help) : null, extra);
    };

    const filled = (sec) => sec.fields.filter((f) => (f.type === 'link' ? SD.linkIds(c, f.key).length : c.fields[f.key] && typeof c.fields[f.key] === 'object' ? Object.keys(c.fields[f.key]).length : String(c.fields[f.key] || '').trim())).length;
    const base = SD.world.baseOf(c);
    const sharedKeys = base ? SD.WORLD_SHARED[c.category] : null;
    const sections = SD.formFor(c.category).map((sec) => (sharedKeys ? Object.assign({}, sec, { fields: sec.fields.filter((f) => !sharedKeys.has(f.key)) }) : sec)).filter((sec) => sec.fields.length).map((sec, i) => {
      const n = filled(sec);
      const det = h('details', { class: 'fsection', open: i === 0 || n > 0 || state.openSections?.has(c.category + sec.title) },
        h('summary', {}, sec.title, n ? h('span', { class: 'fcount' }, n + '/' + sec.fields.length) : null),
        sec.check && sec.check(c) ? h('p', { class: 'sec-check' }, '↗ ' + sec.check(c)) : null,
        h('div', { class: 'fgrid' }, sec.fields.map(fieldNode)));
      det.addEventListener('toggle', () => {
        state.openSections = state.openSections || new Set();
        if (det.open) state.openSections.add(c.category + sec.title); else state.openSections.delete(c.category + sec.title);
      });
      return det;
    });

    // ----- reverse links ("Plays", "Wardrobe", …) -----
    const inverse = SD.inverseLinksTo(c.category).map(({ sourceCategory, field }) => {
      const sources = p.catalog.filter((x) => x.category === sourceCategory);
      const linked = sources.filter((x) => SD.linkIds(x, field.key).includes(c.id));
      if (!linked.length && !['Plays', 'Wardrobe', 'Props'].includes(field.inverse)) return null;
      const srcCat = SD.categoryById(sourceCategory);
      const addSel = h('select', {
        class: 'select small',
        onchange: (e) => {
          const v = e.target.value;
          if (!v) return;
          let src = v === '__new' ? null : catalogById(v);
          if (!src) { src = SD.newCatalogItem(sourceCategory, ''); p.catalog.push(src); }
          if (field.multi) src.links[field.key] = [...new Set([...SD.linkIds(src, field.key), c.id])];
          else src.links[field.key] = c.id;
          changed();
          if (v === '__new') { state.catalogSel = src.id; }
          cb.onStructure();
        },
      }, h('option', { value: '' }, `+ ${field.multi ? 'Add' : 'Assign'} ${srcCat.one.toLowerCase()}…`),
      sources.filter((x) => !linked.includes(x)).map((x) => h('option', { value: x.id }, (x.name || 'Unnamed') + (!field.multi && x.links[field.key] ? ' (currently ' + (catalogById(x.links[field.key])?.name || '?') + ')' : ''))),
      h('option', { value: '__new' }, `New ${srcCat.one.toLowerCase()}…`));
      return h('div', { class: 'ffield wide' },
        h('label', { class: 'lbl' }, field.inverse),
        h('div', { class: 'link-list' },
          linked.map((x) => linkChip(x, () => {
            if (field.multi) x.links[field.key] = SD.linkIds(x, field.key).filter((id) => id !== c.id);
            else delete x.links[field.key];
            changed(); cb.onStructure();
          })),
          addSel));
    }).filter(Boolean);

    // ----- where it appears -----
    const usage = (SD.catalogUsage(p).get(c.id) || []);
    const byDoc = new Map();
    for (const u of usage) { if (!byDoc.has(u.doc)) byDoc.set(u.doc, []); byDoc.get(u.doc).push(u.scene); }
    let stats = null;
    if (c.category === 'character') {
      const n = c.name.trim().toUpperCase();
      let speeches = 0, words = 0;
      for (const d of p.documents) if (d.kind === 'script') { const s = characterStats(d).find((x) => x.name === n); if (s) { speeches += s.speeches; words += s.words; } }
      if (speeches) stats = `${speeches} speeches · ${words.toLocaleString()} words of dialogue`;
    }
    const appears = h('details', { class: 'fsection', open: true },
      h('summary', {}, 'Appears in', usage.length ? h('span', { class: 'fcount' }, usage.length + ' scene' + (usage.length > 1 ? 's' : '')) : null),
      h('div', { class: 'fbody' },
        stats ? h('p', { class: 'muted small' }, stats) : null,
        usage.length ? [...byDoc.entries()].map(([d, scenes]) => h('div', { class: 'appears' },
          h('div', { class: 'appears-doc' }, d.name),
          scenes.map((s) => h('button', { class: 'appears-scene', onclick: () => { state.docId = d.id; state.view = 'script'; renderDocList(); renderView(); requestAnimationFrame(() => editor.goTo(s.id)); } },
            h('span', { class: 'scene-num' }, s.number), (s.el.text || '').toUpperCase() || 'Untitled scene'))))
          : h('p', { class: 'muted small' }, c.category === 'character' ? 'Not in any scene yet. Scenes are found from the character name in your scripts.' : c.category === 'location' ? 'Not in any scene heading yet.' : 'Not tagged in any scene yet. Tag it from the scene panel next to the script.')));
    const notesAbout = p.documents.filter((x) => x.kind === 'note' && (x.about || []).includes(c.id));
    appears.querySelector('.fbody').append(h('div', { class: 'appears' },
      h('div', { class: 'appears-doc' }, 'Notes'),
      notesAbout.map((nd) => h('button', { class: 'appears-scene', onclick: () => selectDoc(nd.id) }, h('span', { class: 'scene-num' }, '📝'), nd.name)),
      h('button', { class: 'btn ghost small', onclick: () => newNoteAbout(c) }, '+ New note about ' + (c.name || 'this'))));

    // ----- photos & media -----
    const fileIn = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: async (e) => {
      const files = [...e.target.files];
      e.target.value = '';
      for (const f of files) {
        try { c.media.push({ id: SD.uid(), name: f.name, data: await SD.imageToDataUrl(f) }); } catch (err) { toast('Could not read ' + f.name); }
      }
      changed(); cb.onStructure();
    } });
    const media = h('details', { class: 'fsection', open: true },
      h('summary', {}, 'Photos & media', c.media.length ? h('span', { class: 'fcount' }, c.media.length) : null),
      h('div', { class: 'fbody' },
        h('div', { class: 'gallery' },
          c.media.map((m, i) => h('div', { class: 'thumb' },
            h('img', { src: m.data, alt: m.name || '', onclick: () => modal({ title: m.name || c.name, wide: true, body: h('img', { class: 'big-img', src: m.data, alt: '' }), buttons: [{ label: 'Close', value: true, primary: true }] }) }),
            h('div', { class: 'thumb-actions' },
              i ? h('button', { class: 'icon-btn', title: 'Make main photo', 'aria-label': 'Make main photo', onclick: () => { c.media.splice(i, 1); c.media.unshift(m); changed(); cb.onStructure(); } }, '★') : h('span', { class: 'thumb-main' }, 'Main'),
              h('button', { class: 'icon-btn', title: 'Remove photo', 'aria-label': 'Remove photo', onclick: () => { c.media.splice(i, 1); changed(); cb.onStructure(); } }, '×')))),
          h('button', { class: 'thumb add', onclick: () => fileIn.click() }, '+ Add photo')),
        fileIn,
        h('p', { class: 'muted small' }, 'Photos are shrunk and stored inside the project file.')));

    // ----- custom fields -----
    const customList = h('div', { class: 'fgrid' });
    const renderCustom = () => customList.replaceChildren(...c.custom.map((cf, i) => h('div', { class: 'ffield wide custom-field' },
      h('div', { class: 'custom-head' },
        h('input', { class: 'lbl-input', value: cf.label, placeholder: 'Field name', oninput: (e) => { cf.label = e.target.value; changed(); } }),
        h('button', { class: 'icon-btn', title: 'Remove field', 'aria-label': 'Remove field', onclick: () => { c.custom.splice(i, 1); changed(); renderCustom(); } }, '×')),
      autoGrow(h('textarea', { class: 'input', rows: 1, value: cf.value, oninput: (e) => { cf.value = e.target.value; changed(); } })))));
    renderCustom();
    const custom = h('details', { class: 'fsection', open: c.custom.length > 0 },
      h('summary', {}, 'Your own fields', c.custom.length ? h('span', { class: 'fcount' }, c.custom.length) : null),
      h('div', { class: 'fbody' }, customList,
        h('button', { class: 'btn ghost small', onclick: () => { c.custom.push({ label: '', value: '' }); changed(); renderCustom(); customList.querySelector('.custom-field:last-child .lbl-input')?.focus(); } }, '+ Add a field')));

    // ----- header -----
    const avatar = h('button', { class: 'item-avatar', title: c.media.length ? 'Photos' : 'Add a photo', onclick: () => fileIn.click() }, avatarNode(c, 'avatar big'));
    const catSel = h('select', { class: 'select small', title: 'Category', onchange: (e) => { c.category = e.target.value; changed(); cb.onStructure(); } },
      SD.CATEGORIES.map((k) => h('option', { value: k.id, selected: k.id === c.category }, k.one)));
    const actions = [];
    if (c.category === 'character') actions.push(h('button', { class: 'btn small', onclick: () => printSheets('character', c) }, '🖨 Character sheet'));
    if (c.category === 'actor') actions.push(h('button', { class: 'btn small', onclick: () => printSheets('actor', c) }, '🖨 Actor pack'));
    actions.push(h('button', { class: 'btn small', title: 'See everything this is connected to', onclick: () => SD.showInGraph(c.id) }, '🧠 Graph'));
    actions.push(h('button', {
      class: 'btn ghost small danger', onclick: async () => {
        const ok = await modal({ title: 'Delete “' + (c.name || 'item') + '”?', body: 'It is also removed from scene breakdowns and from any links to other items.', buttons: [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, primary: true, danger: true }] });
        if (!ok) return;
        p.catalog.splice(p.catalog.indexOf(c), 1);
        SD.unlinkEverywhere(p, c.id);
        changed(); cb.onDelete();
      },
    }, 'Delete'));

    return h('div', { class: 'item-detail', style: `--chip:${cat.color}` },
      h('div', { class: 'item-head' },
        avatar,
        h('div', { class: 'item-head-main' },
          h('div', { class: 'item-kicker' }, h('span', { class: 'dot' }), catSel),
          h('input', { class: 'item-name', value: c.name, placeholder: cat.one + ' name', oninput: (e) => { c.name = e.target.value; changed(); cb.onRename(); } }),
          h('div', { class: 'item-actions' }, actions))),
      h('div', { class: 'fsection plain' },
        h('label', { class: 'lbl' }, 'Description'),
        autoGrow(h('textarea', { class: 'input', rows: 3, placeholder: c.category === 'character' ? 'Who is this person, in a few lines?' : 'Description…', value: c.description, oninput: (e) => { c.description = e.target.value; changed(); } })),
        h('label', { class: 'lbl' }, 'Tags'),
        h('input', { class: 'input', placeholder: 'Searchable keywords', value: c.tags, oninput: (e) => { c.tags = e.target.value; changed(); } })),
      inverse.length ? h('details', { class: 'fsection', open: true }, h('summary', {}, 'Linked'), h('div', { class: 'fgrid' }, inverse)) : null,
      worldBlock(c, base, cb),
      sections,
      costumePlotSection(c),
      statesSection(c),
      appears,
      everywhereSection(c),
      discoverSection(c),
      media,
      custom);
  }

  // a character or location based on a page of the world
  function worldBlock(c, base, cb) {
    const type = SD.WORLD_PAGE_FOR[c.category];
    const w = SD.world.current();
    if (!type || !state.project.world) return null;
    if (c.worldRef && !base) return h('div', { class: 'fsection plain world-block' }, h('p', { class: 'muted small' }, '🌍 Based on a page of the world “' + state.project.world.title + '”, which is not on this device. Open the World in the sidebar to get it.'));
    if (!w) return null;
    if (base) {
      const t = SD.worldType(base.type);
      const shared = t.fields.filter((f) => SD.WORLD_SHARED[c.category].has(f.key) && String(base.fields[f.key] || '').trim());
      return h('details', { class: 'fsection world-block', open: true },
        h('summary', {}, '🌍 From the world: ' + (base.name || 'Untitled'), h('span', { class: 'fcount' }, w.title)),
        h('div', { class: 'fbody' },
          h('p', { class: 'muted small' }, 'Who ' + (c.category === 'character' ? 'they are' : 'this place is') + ' in every story of “' + w.title + '”. Edit it in the world; this page holds what is special to this project.'),
          shared.length ? h('dl', { class: 'world-dl' }, shared.map((f) => [h('dt', {}, f.label), h('dd', {}, base.fields[f.key])])) : h('p', { class: 'muted small' }, 'The world page has no details yet.'),
          base.text ? h('p', { class: 'small world-excerpt' }, base.text.length > 280 ? base.text.slice(0, 280) + '…' : base.text) : null,
          (() => { const f = SD.world.canonFor([base.id]); return f.length ? canonBox(f) : null; })(),
          h('div', { class: 'row-gap' },
            h('button', { class: 'btn small', onclick: () => SD.worldUI.open(base.id) }, 'Edit in the world'),
            h('button', { class: 'btn ghost small', title: 'This project stops using the world page. The world keeps it.', onclick: () => { delete c.worldRef; markDirty(); cb.onStructure(); } }, 'Unlink'))));
    }
    const pagesOfType = w.pages.filter((x) => x.type === type);
    return h('div', { class: 'fsection plain world-block offer' },
      h('p', { class: 'small' }, '🌍 Will ' + (c.name || 'this') + ' appear in other stories of “' + w.title + '”? Move the details that stay the same — ' + (c.category === 'character' ? 'looks, personality, past' : 'meaning, power, the senses') + ' — to the world, and write them only once.'),
      h('div', { class: 'row-gap' },
        h('button', { class: 'btn small', onclick: async () => {
          const ok = await modal({ title: 'Move “' + c.name + '” to the world?', body: 'The details that stay the same in every story move to a page in “' + w.title + '”. What is special to this project — wants, stakes, costumes, scenes, the actor — stays here.', buttons: [{ label: 'Cancel', value: false }, { label: 'Move to the world', value: true, primary: true }] });
          if (!ok) return;
          SD.world.moveToWorld(c); markDirty(); cb.onStructure(); toast('“' + c.name + '” is now in the world.');
        } }, 'Move to the world'),
        pagesOfType.length ? h('select', { class: 'select small', onchange: (e) => { if (!e.target.value) return; c.worldRef = e.target.value; markDirty(); cb.onStructure(); } }, h('option', { value: '' }, 'Or base on a page…'), pagesOfType.map((x) => h('option', { value: x.id }, x.name || 'Untitled'))) : null));
  }

  function linkChip(x, onRemove) {
    const cat = SD.categoryById(x.category);
    return h('span', { class: 'chip link-chip', style: `--chip:${cat.color}` },
      h('button', { class: 'chip-name', title: 'Open', onclick: () => openCatalogItem(x.id) }, avatarNode(x, 'avatar tiny'), x.name || 'Unnamed'),
      onRemove ? h('button', { class: 'chip-x', title: 'Remove link', 'aria-label': 'Remove link to ' + x.name, onclick: onRemove }, '×') : null);
  }

  // A "link" field: pick one (or several) items of the target category.
  function linkControl(c, f, cb) {
    const p = state.project;
    const target = SD.categoryById(f.target);
    const ids = SD.linkIds(c, f.key);
    const linked = ids.map(catalogById).filter(Boolean);
    const sel = h('select', {
      class: 'select small',
      onchange: (e) => {
        const v = e.target.value;
        if (!v) return;
        let t = v === '__new' ? null : catalogById(v);
        if (!t) { t = SD.newCatalogItem(f.target, ''); p.catalog.push(t); }
        if (f.multi) c.links[f.key] = [...new Set([...ids, t.id])];
        else c.links[f.key] = t.id;
        markDirty();
        if (v === '__new') state.catalogSel = t.id;
        cb.onStructure();
      },
    }, h('option', { value: '' }, linked.length && !f.multi ? 'Change…' : `+ Choose ${target.one.toLowerCase()}…`),
    p.catalog.filter((x) => x.category === f.target && !ids.includes(x.id)).sort((a, b) => a.name.localeCompare(b.name)).map((x) => h('option', { value: x.id }, x.name || 'Unnamed')),
    h('option', { value: '__new' }, `New ${target.one.toLowerCase()}…`));
    return h('div', { class: 'link-list' },
      linked.map((x) => linkChip(x, () => {
        if (f.multi) c.links[f.key] = ids.filter((id) => id !== x.id);
        else delete c.links[f.key];
        markDirty(); cb.onStructure();
      })),
      sel);
  }

  // ---------- Character sheets & actor packs (printable) ----------
  function sheetFields(c) {
    const out = [];
    for (const sec of SD.formFor(c.category)) {
      const rows = [];
      for (const f of sec.fields) {
        if (f.type === 'link') {
          const names = SD.linkIds(c, f.key).map(catalogById).filter(Boolean).map((x) => x.name);
          if (names.length) rows.push([f.label, names.join(', ')]);
        } else if (f.type === 'scenes') {
          const scs = SD.sceneRefs(c.fields[f.key]).map((id) => SD.findScene(state.project, id)).filter(Boolean);
          if (scs.length) rows.push([f.label, scs.map((x) => 'Scene ' + x.scene.number).join(', ')]);
        } else if (f.type === 'counts') {
          const parts = Object.entries(c.fields[f.key] || {}).map(([id, n]) => { const l = SD.findScene(state.project, id); return l ? `scene ${l.scene.number}: ${n}` : null; }).filter(Boolean);
          if (parts.length) rows.push([f.label, parts.join(', ')]);
        } else if (f.type === 'shootdays') {
          const days = state.project.documents.filter((x) => x.kind === 'schedule').flatMap((x) => x.days.map((day, i) => ({ day, i }))).filter((x) => (c.fields[f.key] || []).includes(x.day.id));
          if (days.length) rows.push([f.label, days.map((x) => 'Day ' + (x.i + 1) + (x.day.date ? ' (' + x.day.date + ')' : '')).join(', ')]);
        } else if (typeof c.fields[f.key] !== 'object' && String(c.fields[f.key] || '').trim()) rows.push([f.label, c.fields[f.key]]);
      }
      if (rows.length) out.push([sec.title, rows]);
    }
    if (c.category === 'character') {
      const cos = SD.costumesOf(state.project, c.id).map((w, i) => [`${i + 1}. ${w.name}`, SD.sceneRefs(w.fields.wornScenes).map((id) => SD.findScene(state.project, id)).filter(Boolean).map((x) => 'scene ' + x.scene.number).join(', ') || 'no scenes yet']);
      if (cos.length) out.push(['Costumes', cos]);
    }
    const sts = SD.itemStates(c).map((st, k) => { const l = st.from ? SD.findScene(state.project, st.from) : null; return [`${k + 1}. ${st.label || 'State'}`, (l ? 'from scene ' + l.scene.number : 'from the start') + (st.note ? ' — ' + st.note : '')]; });
    if (sts.length) out.push(['Changes through the story', sts]);
    const wb = SD.world.baseOf(c);
    if (wb) { const rows = SD.worldType(wb.type).fields.filter((f) => typeof wb.fields[f.key] === 'string' && wb.fields[f.key].trim()).map((f) => [f.label, wb.fields[f.key]]); if (wb.text) rows.push(['About', wb.text]); if (rows.length) out.unshift(['From the world', rows]); }
    const asked = (c.interview || []).filter((x) => (x.a || '').trim()).map((x) => [x.q, x.a]);
    if (asked.length) out.push(['Interview', asked]);
    const custom = c.custom.filter((x) => (x.value || '').trim()).map((x) => [x.label || 'Note', x.value]);
    if (custom.length) out.push(['More', custom]);
    return out;
  }

  function characterScenes(name) {
    const n = name.trim().toUpperCase();
    const res = [];
    for (const d of state.project.documents) {
      if (d.kind !== 'script') continue;
      for (const s of SD.getScenes(d)) if (SD.sceneCharacters(d, s).includes(n)) res.push({ doc: d, scene: s });
    }
    return res;
  }

  function sheetNode(c, opts) {
    const p = state.project;
    const cat = SD.categoryById(c.category);
    const kv = (rows) => h('dl', { class: 'sheet-kv' }, rows.map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]));
    const parts = [];
    const sub = [];
    if (c.category === 'character') {
      if (c.fields.fullName) sub.push(c.fields.fullName);
      const actor = catalogById(c.links.playedBy);
      if (actor) sub.push('played by ' + actor.name);
    }
    parts.push(h('header', { class: 'sheet-head' },
      c.media[0] ? h('img', { class: 'sheet-photo', src: c.media[0].data, alt: '' }) : null,
      h('div', {},
        h('div', { class: 'sheet-kicker' }, cat.one + ' · ' + (p.title || '')),
        h('h1', {}, c.name || 'Unnamed'),
        sub.length ? h('div', { class: 'sheet-sub' }, sub.join(' — ')) : null)));
    if (c.description) parts.push(h('p', { class: 'sheet-desc' }, c.description));
    for (const [title, rows] of sheetFields(c)) {
      if (opts.private === false && /contact|wardrobe sizes|availability/i.test(title)) continue;
      parts.push(h('section', { class: 'sheet-sec' }, h('h2', {}, title), kv(rows)));
    }
    if (c.category === 'character' && opts.scenes) {
      const sc = characterScenes(c.name);
      if (sc.length) {
        parts.push(h('section', { class: 'sheet-sec' }, h('h2', {}, `Scenes (${sc.length})`),
          h('table', { class: 'sheet-scenes' }, sc.map(({ doc, scene }) => h('tr', {},
            h('td', {}, scene.number), h('td', { class: 'mono' }, (scene.el.text || '').toUpperCase()), h('td', {}, SD.eighths(scene.lines) + ' pg'),
            h('td', {}, scene.el.synopsis || ''), p.documents.filter((x) => x.kind === 'script').length > 1 ? h('td', { class: 'muted' }, doc.name) : null)))));
      }
      const wardrobe = p.catalog.filter((x) => x.category !== 'character' && SD.linkIds(x, 'usedBy').includes(c.id));
      if (wardrobe.length) {
        parts.push(h('section', { class: 'sheet-sec' }, h('h2', {}, 'Wardrobe, props & more'),
          kv(wardrobe.map((x) => [SD.categoryById(x.category).one, x.name + (x.description ? ' — ' + x.description : '')]))));
      }
    }
    return h('article', { class: 'sheet' }, parts);
  }

  function sidesNode(c) {
    const n = c.name.trim().toUpperCase();
    const out = [];
    for (const { doc, scene } of characterScenes(c.name)) {
      const body = h('div', { class: scriptTextClasses() });
      body.dataset.scriptType = doc.scriptType;
      let mine = false;
      for (let i = scene.start; i < scene.end; i++) {
        const e = doc.elements[i];
        if (e.type === 'character') mine = SD.charName(e.text) === n;
        else if (!['dialogue', 'parenthetical'].includes(e.type)) mine = false;
        const div = h('div', { class: 'el' + (mine ? ' mine' : '') + (e.text ? '' : ' is-empty') }, e.text || ' ');
        div.dataset.type = e.type;
        body.append(div);
      }
      out.push(h('section', { class: 'sides' }, h('div', { class: 'sides-label' }, `${doc.name} — scene ${scene.number}`), body));
    }
    return out;
  }

  async function printSheets(kind, item) {
    syncEditor();
    const chars = kind === 'actor'
      ? state.project.catalog.filter((x) => x.category === 'character' && x.links.playedBy === item.id)
      : [item];
    const cScenes = h('input', { type: 'checkbox', checked: true });
    const cSides = h('input', { type: 'checkbox', checked: kind === 'actor' });
    const cPrivate = h('input', { type: 'checkbox', checked: false });
    const body = h('div', {},
      h('p', {}, kind === 'actor'
        ? (chars.length ? `A pack for ${item.name || 'this actor'} with the profile of ${chars.map((x) => x.name).join(', ')}.` : 'This actor has no role yet. Link a character with “Played by” first — the pack will only contain the actor page.')
        : `A printable profile of ${item.name || 'this character'}.`),
      h('label', { class: 'check' }, cScenes, ' List the scenes the character is in'),
      h('label', { class: 'check' }, cSides, ' Include sides — the full text of those scenes, with the character\'s lines marked'),
      kind === 'actor' ? h('label', { class: 'check' }, cPrivate, ' Include the actor\'s own contact, sizes and availability') : null);
    const ok = await modal({ title: kind === 'actor' ? 'Print actor pack' : 'Print character sheet', body, buttons: [{ label: 'Cancel', value: false }, { label: 'Print / PDF', value: true, primary: true }] });
    if (!ok) return;
    const root = $('#print-root');
    root.className = 'print-sheets';
    root.replaceChildren();
    if (kind === 'actor') root.append(sheetNode(item, { private: cPrivate.checked }));
    for (const ch of chars) {
      root.append(sheetNode(ch, { scenes: cScenes.checked }));
      if (cSides.checked) {
        const sides = sidesNode(ch);
        if (sides.length) root.append(h('div', { class: 'sides-wrap' }, h('h2', { class: 'sides-title' }, 'Sides — ' + ch.name), sides));
      }
    }
    document.title = safeName((item.name || 'Sheet') + (kind === 'actor' ? ' - actor pack' : ' - character sheet'));
    window.print();
  }

  // =====================================================================
  // status bar
  // =====================================================================
  function renderStatus() {
    const bar = $('#status-left');
    const d = currentDoc();
    if (isSubmit()) { bar.textContent = 'Submission package  ·  saved with the project'; return; }
    if (isWorld()) { bar.textContent = SD.worldUI.status(); return; }
    if (isPitch()) { bar.textContent = 'Pitch  ·  built from your project — logline, synopsis, characters, mood boards and the world  ·  Print / Save as PDF for a landscape deck'; return; }
    if (isIdeas()) { bar.textContent = (state.ideasTab || 'project') === 'box' ? `Idea box  ·  ${ideaBox.ideas.length} ideas for any story  ·  kept in this browser${SD.sync.creds() ? ' and on GitHub (ideas/)' : ''}` : `Ideas  ·  ${(state.project.ideas || []).length} ideas for this project`; return; }
    if (isActivity()) { bar.textContent = 'Activity  ·  what you edited, and when  ·  saved with the project'; return; }
    if (isHome()) { bar.textContent = `${state.project.documents.length} documents  ·  ${state.project.catalog.length} catalog items  ·  Ctrl+Shift+F searches everything`; return; }
    if (!d || isCatalog()) { bar.textContent = isCatalog() ? `${state.project.catalog.length} catalog items` : ''; return; }
    if (d.kind === 'note') { bar.textContent = `Notes · ${((d.text || '').match(/\S+/g) || []).length.toLocaleString()} words`; return; }
    if (d.kind === 'storyline') {
      const evs = d.beats.reduce((n, b) => n + b.events.length, 0);
      bar.textContent = `Storyline  ·  ${d.rows.length} characters  ·  ${d.beats.length} moments  ·  ${evs} events`;
      return;
    }
    if (SD.KINDS[d.kind]) { bar.textContent = SD.KINDS[d.kind].status ? SD.KINDS[d.kind].status(d) : SD.KINDS[d.kind].label; return; }
    if (d.kind === 'storyboard') {
      const st = SD.storyboardStats(d);
      bar.textContent = `Storyboard  ·  ${st.sequences} sequences  ·  ${st.shots} shots  ·  ${st.pictures} with pictures` + (st.seconds ? `  ·  running time ${SD.formatSeconds(st.seconds)}` : '');
      return;
    }
    const est = SD.estimate(d);
    const scenes = d.elements.filter((e) => e.type === SD.SCRIPT_TYPES[d.scriptType].sceneType).length;
    const parts = [SD.SCRIPT_TYPES[d.scriptType].label];
    if (state.view === 'script') {
      const cur = editor.curBlock;
      if (cur) parts.push(SD.labelFor(d.scriptType, cur.dataset.type));
      const pg = SD.paginate(d, { size: pageSize() });
      let pno = 1;
      for (let i = Math.min(state.caretIndex, d.elements.length - 1); i >= 0; i--) { const v = pg.pageOf.get(d.elements[i].id); if (v) { pno = v; break; } }
      parts.push(`Page ${pno} of ${pg.count}`);
      const rev = SD.currentRevision(d);
      if (rev) parts.push(rev.name + ' revision');
      else if (SD.production(d).locked) parts.push('scene numbers locked');
    } else parts.push(`${SD.paginate(d, { size: pageSize() }).count} pages`);
    void est;
    parts.push(`${scenes} ${d.scriptType === 'comic' ? 'pages' : 'scenes'}`, `${SD.wordCount(d).toLocaleString()} words`);
    bar.textContent = parts.join('  ·  ');
  }

  // =====================================================================
  // files
  // =====================================================================
  const safeName = (s) => String(s || 'Untitled').replace(/[\\/:*?"<>|]+/g, '').trim() || 'Untitled';

  function download(name, data, type) {
    const blob = data instanceof Blob ? data : new Blob([data], { type });
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  async function writeHandle(handle, data) {
    const w = await handle.createWritable();
    await w.write(data);
    await w.close();
  }

  async function saveProject(saveAs = false) {
    syncEditor();
    // the file carries a copy of its world, so it opens anywhere
    const wcopy = state.project.world && SD.world.lib.get(state.project.world.id);
    const data = JSON.stringify(wcopy ? Object.assign({}, state.project, { worldCopy: wcopy }) : state.project, null, 1);
    const suggested = state.fileName && /\.(scriptdesk|json)$/i.test(state.fileName) ? state.fileName : safeName(state.project.title) + SD.FILE_EXT;
    try {
      if (!saveAs && state.fileHandle) {
        await writeHandle(state.fileHandle, data);
      } else if (window.showSaveFilePicker) {
        const hnd = await window.showSaveFilePicker({ suggestedName: suggested, types: [{ description: 'Scriptdesk project', accept: { 'application/json': [SD.FILE_EXT, '.json'] } }] });
        await writeHandle(hnd, data);
        state.fileHandle = hnd;
        state.fileName = hnd.name;
      } else {
        download(suggested, data, 'application/json');
        state.fileName = suggested;
      }
      state.dirty = false;
      renderSaveState();
      autosave();
      toast('Saved ' + state.fileName);
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      console.error(e);
      // e.g. picker blocked — fall back to a plain download
      download(suggested, data, 'application/json');
      state.fileName = suggested;
      state.dirty = false;
      renderSaveState();
      autosave();
    }
  }

  // a project with nothing written in it yet
  function isEmptyProject(p) {
    if (p.catalog.length) return false;
    return p.documents.every((d) => (d.kind === 'script' ? !d.elements.some((e) => String(e.text || '').trim())
      : d.kind === 'note' ? !String(d.text || '').trim()
        : !(SD.KINDS[d.kind] && SD.KINDS[d.kind].hasContent && SD.KINDS[d.kind].hasContent(d))));
  }
  // GitHub has exactly this version
  function safeOnGitHub() {
    const f = state.project.sync && state.project.sync.folder;
    const r = f && SD.sync.creds() ? SD.sync.record(f) : null;
    return !!r && r.modified === state.project.modified;
  }
  async function confirmDiscard(what) {
    syncEditor();
    if (!state.dirty || isEmptyProject(state.project) || safeOnGitHub()) return true;
    const gh = !!(syncFolder() && SD.sync.creds() && SD.sync.record(syncFolder()));
    const v = await modal({
      title: gh ? 'Push your changes first?' : 'Save changes first?',
      body: gh ? `“${state.project.title}” has changes that are not on GitHub yet. ${what}` : `“${state.project.title}” has changes that aren't saved to a project file. ${what}`,
      buttons: [{ label: 'Cancel', value: null }, { label: 'Discard changes', value: 'discard', danger: true }, { label: gh ? 'Push first' : 'Save first', value: 'save', primary: true }],
    });
    if (!v) return false;
    if (v === 'save') { if (gh) { await syncPush(); return safeOnGitHub(); } await saveProject(); return !state.dirty; }
    return true;
  }

  async function newProject() {
    if (!(await confirmDiscard('Start a new project anyway?'))) return;
    setProject(SD.newProject());
    toast('New project created.');
  }

  const OPEN_EXTS = ['.scriptworld', '.scriptdesk', '.json', '.celtx', '.fountain', '.spmd', '.txt', '.fdx'];

  async function openDialog() {
    if (window.showOpenFilePicker) {
      try {
        const [hnd] = await window.showOpenFilePicker({
          types: [{ description: 'Projects & scripts', accept: { 'application/octet-stream': OPEN_EXTS } }],
        });
        await openFile(await hnd.getFile(), hnd);
      } catch (e) {
        if (e && e.name === 'AbortError') return;
        if (e && e.name === 'SecurityError') { $('#file-input').click(); return; }
        console.error(e);
        toast('Could not open: ' + e.message);
      }
    } else {
      $('#file-input').click();
    }
  }

  async function openFile(file, handle) {
    const name = file.name;
    const ext = (name.match(/\.[^.]+$/) || [''])[0].toLowerCase();
    const base = name.replace(/\.[^.]+$/, '');
    try {
      if (ext === '.celtx') {
        toast('Reading Celtx project…');
        const res = await SD.Celtx.import(file);
        await importDocs(res.documents, res.title, res.catalog);
      } else if (['.md', '.markdown', '.mdown'].includes(ext)) {
        const note = SD.newNote(base);
        note.html = SD.sanitizeHtml(SD.markdownToHtml(await file.text()));
        note.text = SD.htmlToPlain(note.html);
        await importDocs([note], base);
      } else if (['.fountain', '.spmd', '.txt'].includes(ext)) {
        const parsed = SD.Fountain.parse(await file.text());
        const d = SD.newScript(parsed.elements.some((e) => e.type === 'act') ? 'teleplay' : 'screenplay', base);
        d.elements = parsed.elements;
        Object.assign(d.titlePage, parsed.titlePage);
        await importDocs([d], parsed.titlePage.title || base);
      } else if (ext === '.fdx') {
        const parsed = SD.FDX.parse(await file.text());
        const d = SD.newScript(parsed.elements.some((e) => e.type === 'act') ? 'teleplay' : 'screenplay', base);
        d.elements = parsed.elements;
        Object.assign(d.titlePage, parsed.titlePage);
        await importDocs([d], parsed.titlePage.title || base);
      } else {
        let data;
        try { data = JSON.parse(await file.text()); } catch (e) { throw new Error('This file is not a Scriptdesk project.'); }
        if (data && data.app === 'scriptdesk-review-comments') { await importReview(data, name); return; }
        if (data && data.app === 'scriptdesk-world') { const w = SD.worldUI.importText(JSON.stringify(data)); SD.worldUI.openWorld(w.id); toast('Opened the world “' + w.title + '”.'); return; }
        if (data && data.worldCopy) { SD.world.absorb(data.worldCopy); delete data.worldCopy; }
        const p = SD.migrate(data);
        if (!(await confirmDiscard('Open “' + name + '” anyway?'))) return;
        setProject(p, { fileHandle: handle || null, fileName: name });
        toast('Opened ' + name);
      }
    } catch (e) {
      console.error(e);
      modal({ title: 'Could not open file', body: e.message || String(e) });
    }
  }

  function projectHasContent() {
    const p = state.project;
    return p.catalog.length > 0 || p.documents.some((d) => (d.kind === 'note' ? d.text.trim() : d.kind === 'storyline' ? d.beats.length : d.kind === 'storyboard' ? d.sequences.length : SD.KINDS[d.kind] ? SD.KINDS[d.kind].hasContent(d) : d.elements.some((e) => e.text.trim())));
  }

  async function importDocs(docs, title, catalog = []) {
    let mode = 'new';
    if (projectHasContent()) {
      mode = await modal({
        title: 'Import ' + (docs.length !== 1 ? docs.length + ' documents' : '“' + docs[0].name + '”') + (catalog.length ? ' and ' + catalog.length + ' catalog items' : ''),
        body: 'Add to the project you have open, or start a new project with it?',
        buttons: [{ label: 'Cancel', value: null }, { label: 'New project', value: 'new' }, { label: 'Add to this project', value: 'add', primary: true }],
      });
      if (!mode) return;
    }
    if (mode === 'new') {
      if (projectHasContent() && !(await confirmDiscard('Start a new project anyway?'))) return;
      const p = SD.newProject();
      p.title = title || 'Imported Project';
      p.documents = docs.length ? docs : p.documents;
      p.catalog = catalog;
      setProject(p);
      state.dirty = true;
      renderSaveState();
      autosave();
    } else {
      state.project.documents.push(...docs);
      // merge catalog: reuse an existing item with the same category and name
      const remap = new Map();
      for (const c of catalog) {
        const same = SD.findCatalogItem(state.project, c.category, c.name);
        if (same) remap.set(c.id, same.id); else state.project.catalog.push(c);
      }
      if (remap.size) {
        const fix = (id) => remap.get(id) || id;
        for (const c of catalog) for (const k of Object.keys(c.links)) c.links[k] = Array.isArray(c.links[k]) ? c.links[k].map(fix) : fix(c.links[k]);
        for (const d of docs) if (d.elements) for (const e of d.elements) if (e.items) e.items = e.items.map(fix);
      }
      markDirty();
      if (docs.length) selectDoc(docs[0].id); else selectDoc('__catalog');
    }
    toast(`Imported ${docs.length} document${docs.length !== 1 ? 's' : ''}` + (catalog.length ? ` and ${catalog.length} catalog items.` : '.'));
  }

  function scriptForExport() {
    const d = currentDoc();
    if (d && d.kind === 'script') return d;
    const s = state.project.documents.find((x) => x.kind === 'script');
    if (!s) toast('There is no script in this project to export.');
    return s;
  }

  function exportAs(kind) {
    syncEditor();
    const d = scriptForExport();
    if (!d) return;
    const name = safeName(d.titlePage.title || d.name);
    if (kind === 'fountain') download(name + '.fountain', SD.Fountain.export(d), 'text/plain;charset=utf-8');
    if (kind === 'fdx') download(name + '.fdx', SD.FDX.export(d), 'application/xml');
    if (kind === 'txt') download(name + '.txt', SD.toPlainText(d), 'text/plain;charset=utf-8');
  }

  // ---------- printing ----------
  function printScript() {
    syncEditor();
    const cur = currentDoc();
    if (cur && cur.kind === 'storyboard') { printStoryboard(cur); return; }
    if (cur && cur.kind === 'storyline') { printStoryline(cur); return; }
    if (cur && SD.KINDS[cur.kind]) { if (SD.KINDS[cur.kind].print) SD.KINDS[cur.kind].print(cur); else toast('This document has nothing to print.'); return; }
    if (cur && cur.kind === 'note') { printNote(cur); return; }
    const d = scriptForExport();
    if (!d) return;
    const L = SD.scriptLayout(d, { size: pageSize(), sceneNumbers: !!state.project.settings.sceneNumbers, revisionMarks: SD.production(d).marks || 'current' });
    const root = $('#print-root');
    root.className = 'print-pages';
    root.removeAttribute('style');
    root.replaceChildren(...SD.layoutToHTML(L));
    const pageStyle = $('#page-size-style');
    const before = pageStyle.textContent;
    pageStyle.textContent = `@page { size: ${L.size === 'a4' ? 'A4' : 'letter'}; margin: 0; }`;
    const docTitle = document.title;
    document.title = safeName(d.titlePage.title || d.name);
    window.addEventListener('afterprint', () => { pageStyle.textContent = before; document.title = docTitle; }, { once: true });
    window.print();
  }

  function printReport(d) {
    const root = $('#print-root');
    root.className = 'print-report';
    root.replaceChildren(h('h1', {}, `${d.titlePage.title || d.name} — ${({ health: 'Health', pacing: 'Pacing', setups: 'Setups & payoffs', continuity: 'Continuity', scenes: 'Scene report', characters: 'Character report', locations: 'Location report', breakdown: 'Breakdown sheets' })[state.reportTab]}`), buildReport(d, state.reportTab));
    window.print();
  }

  window.addEventListener('afterprint', () => {
    $('#print-root').replaceChildren();
    document.title = state.project.title + ' — Scriptdesk';
  });

  // =====================================================================
  // settings, theme, zoom
  // =====================================================================
  function scriptTextClasses() {
    const s = state.project.settings;
    return 'script-text' + (s.sceneNumbers ? ' scene-numbers' : '') + (s.boldScenes ? ' bold-scenes' : '');
  }

  function applyProjectSettings() {
    const s = state.project.settings;
    const ed = $('#editor');
    ed.classList.toggle('scene-numbers', !!s.sceneNumbers);
    ed.classList.toggle('bold-scenes', !!s.boldScenes);
    $('#page-size-style').textContent = `@page { size: ${s.pageSize === 'a4' ? 'A4' : 'letter'}; }`;
    document.body.dataset.pageSize = s.pageSize;
  }

  function applyTheme(v) {
    if (v === 'light' || v === 'dark') document.documentElement.dataset.theme = v;
    else delete document.documentElement.dataset.theme;
    state.theme = v;
  }

  function applyZoom(z) {
    state.zoom = z;
    document.documentElement.style.setProperty('--zoom', z / 100);
    store.set(KEYS.zoom, String(z));
    editor && editor.closeAC();
  }

  function openSettings() {
    const s = state.project.settings;
    const radio = (name, value, label, checked, on) => h('label', { class: 'radio' }, h('input', { type: 'radio', name, value, checked, onchange: on }), label);
    const body = h('div', { class: 'settings' },
      h('h3', {}, 'Appearance (this browser)'),
      h('div', { class: 'radio-row' },
        ['system', 'light', 'dark'].map((t) => radio('theme', t, t[0].toUpperCase() + t.slice(1), state.theme === t, () => { applyTheme(t); store.set(KEYS.theme, t); }))),
      h('h3', {}, 'Page (saved in project)'),
      h('div', { class: 'radio-row' },
        radio('page', 'letter', 'US Letter', s.pageSize !== 'a4', () => { s.pageSize = 'letter'; applyProjectSettings(); markDirty(); }),
        radio('page', 'a4', 'A4', s.pageSize === 'a4', () => { s.pageSize = 'a4'; applyProjectSettings(); markDirty(); })),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: s.sceneNumbers, onchange: (e) => { s.sceneNumbers = e.target.checked; applyProjectSettings(); renderToolbar(); markDirty(); } }), ' Show scene numbers'),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: s.boldScenes, onchange: (e) => { s.boldScenes = e.target.checked; applyProjectSettings(); markDirty(); } }), ' Bold scene headings'),
      h('h3', {}, 'Browser copy'),
      h('p', { class: 'muted small' }, 'Your open project is also kept in this browser so a refresh does not lose work. That copy is not a backup — save the project file.'),
      h('button', {
        class: 'btn danger small',
        onclick: () => { store.del(KEYS.autosave); idb.del(KEYS.autosave).catch(() => {}); toast('Browser copy cleared. It will be saved again on your next change.'); },
      }, 'Clear browser copy'));
    modal({ title: 'Settings', body, buttons: [{ label: 'Done', value: true, primary: true }] });
  }

  function openHelp() {
    const row = (k, v) => h('tr', {}, h('td', {}, h('kbd', {}, k)), h('td', {}, v));
    modal({
      title: 'How it works',
      wide: true,
      body: h('div', { class: 'help' },
        h('p', {}, 'Scriptdesk keeps everything in one project file. Nothing is uploaded anywhere: use ', h('strong', {}, 'Open'), ' to load a file from your computer and ', h('strong', {}, 'Save'), ' to write it back. Your current work is also kept in this browser between visits.'),
        h('h3', {}, 'Writing'),
        h('table', { class: 'keys-table' },
          row('Enter', 'New element (Scene → Action, Character → Dialogue, Dialogue → Character…)'),
          row('Enter on empty line', 'Switch to Action; on an empty Action, switch to Scene Heading'),
          row('Tab', 'Change the element type (Action → Character → Transition…)'),
          row('Shift+Tab', 'Cycle backwards through element types'),
          row('Ctrl+1 … 8', 'Pick an element type directly'),
          row('Shift+Enter', 'New element of the same type'),
          row('↑ ↓ then Enter/Tab', 'Pick an autocomplete suggestion (names, locations, times, transitions)'),
          row('Ctrl+Z / Ctrl+Y', 'Undo / redo'),
          row('Ctrl+S', 'Save project file'),
          row('Ctrl+O', 'Open a project or import a script'),
          row('Ctrl+F', 'Find in the script (Ctrl+H: find & replace)'),
          row('Ctrl+Alt+M', 'Comment on the selected words'),
          row('Ctrl+K', 'Every command, view, scene and document'),
          row('Ctrl+Shift+Enter', 'Focus mode (Esc leaves)'),
          row('Ctrl+D', 'Dual dialogue for the speech the cursor is in'),
          row('Ctrl+Shift+F', 'Search the whole project'),
          row('Ctrl+click', 'On a character name or scene heading: open its catalog page'),
          row('Ctrl+P', 'Print / save as PDF')),
        h('h3', {}, 'Shortcuts while typing'),
        h('ul', {},
          h('li', {}, 'Typing ', h('code', {}, 'int. '), ' or ', h('code', {}, 'ext. '), ' in an Action line turns it into a Scene Heading.'),
          h('li', {}, 'Typing ', h('code', {}, '('), ' at the start of Dialogue turns it into a Parenthetical.'),
          h('li', {}, 'Typing ', h('code', {}, '('), ' after a character name suggests (V.O.), (O.S.), (CONT\'D).')),
        h('h3', {}, 'Files'),
        h('ul', {},
          h('li', {}, h('strong', {}, '.scriptdesk'), ' — the project file (all scripts, notes, catalog).'),
          h('li', {}, h('strong', {}, '.celtx'), ' — old Celtx desktop projects can be imported.'),
          h('li', {}, h('strong', {}, '.fountain / .fdx / .txt'), ' — import and export to Fountain, Final Draft and plain text.'),
          h('li', {}, 'Print / PDF uses your browser\'s print dialog: choose “Save as PDF”. Turn off “Headers and footers” in that dialog for a clean page.'))),
      buttons: [{ label: 'Got it', value: true, primary: true }],
    });
  }

  // =====================================================================
  // modal, prompt, popup menus, toast
  // =====================================================================
  function modal({ title, body, buttons = [{ label: 'OK', value: true, primary: true }], wide }) {
    return new Promise((resolve) => {
      const prevFocus = document.activeElement;
      const close = (v) => {
        wrap.remove();
        document.removeEventListener('keydown', onKey, true);
        if (prevFocus && prevFocus.focus) prevFocus.focus({ preventScroll: true });
        resolve(v);
      };
      const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(null); } };
      const wrap = h('div', { class: 'modal-backdrop', onmousedown: (e) => { if (e.target === wrap) close(null); } },
        h('div', { class: 'modal' + (wide ? ' wide' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
          h('h2', {}, title),
          h('div', { class: 'modal-body' }, typeof body === 'string' ? h('p', {}, body) : body),
          h('div', { class: 'modal-actions' }, buttons.map((b) => h('button', {
            class: 'btn' + (b.primary ? ' primary' : '') + (b.danger ? ' danger' : ''),
            onclick: () => close(typeof b.value === 'function' ? b.value() : b.value),
          }, b.label)))));
      $('#modal-root').append(wrap);
      document.addEventListener('keydown', onKey, true);
      setTimeout(() => {
        const inp = wrap.querySelector('.modal-body input:not([type=checkbox]):not([type=radio]), .modal-body select');
        if (inp) { inp.focus(); inp.select && inp.select(); } else wrap.querySelector('.btn.primary')?.focus();
      }, 0);
    });
  }

  function promptText(title, value) {
    const inp = h('input', { class: 'input', value: value || '' });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.target.closest('.modal').querySelector('.btn.primary').click(); } });
    return modal({ title, body: inp, buttons: [{ label: 'Cancel', value: null }, { label: 'OK', value: () => inp.value, primary: true }] });
  }

  function popupMenu(anchor, items) {
    closeMenus();
    const menu = h('div', { class: 'dropdown-menu floating open', role: 'menu' }, items.filter(Boolean).map((it) => it === '-'
      ? h('div', { class: 'menu-sep' })
      : it.disabled ? h('div', { class: 'menu-note' }, it.label)
        : h('button', { class: 'menu-item' + (it.danger ? ' danger' : ''), role: 'menuitem', onclick: () => { menu.remove(); it.run(); } }, it.label)));
    // keyboard: arrows move, Enter picks, Esc closes
    menu.addEventListener('keydown', (e) => {
      const btns = [...menu.querySelectorAll('.menu-item')];
      const i = btns.indexOf(document.activeElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); btns[(i + (e.key === 'ArrowDown' ? 1 : -1) + btns.length) % btns.length].focus(); }
      else if (e.key === 'Escape') { e.preventDefault(); menu.remove(); if (anchor && anchor.focus) anchor.focus(); }
      else if (e.key === 'Home') { e.preventDefault(); btns[0].focus(); }
      else if (e.key === 'End') { e.preventDefault(); btns[btns.length - 1].focus(); }
    });
    // Open after the current click has finished bubbling, so the global
    // "click outside closes menus" handler doesn't close it straight away.
    setTimeout(() => {
      document.body.append(menu);
      const r = anchor.getBoundingClientRect();
      menu.style.top = Math.max(8, Math.min(r.bottom + 4, window.innerHeight - menu.offsetHeight - 8)) + 'px';
      menu.style.left = Math.max(8, Math.min(r.left, window.innerWidth - menu.offsetWidth - 8)) + 'px';
      menu.style.maxHeight = (window.innerHeight - 16) + 'px';
      menu.style.overflowY = 'auto';
      const first = menu.querySelector('.menu-item');
      if (first && (anchor === document.activeElement || anchor.contains(document.activeElement) || document.activeElement === document.body)) first.focus({ preventScroll: true });
    }, 0);
  }

  // the top bar scrolls sideways on a phone and the sidebar clips what overflows it, which would cut off their menus: pin them to the screen instead
  function placeTopMenu(wrap, btn) {
    const m = wrap.querySelector(':scope > .dropdown-menu');
    if (!m || !wrap.closest('.topbar, .sidebar')) return;
    const r = btn.getBoundingClientRect(), vw = window.innerWidth;
    m.classList.add('pinned');
    const w = Math.min(m.offsetWidth, vw - 16);
    const left = m.classList.contains('align-right') ? r.right - w : r.left;
    m.style.left = Math.max(8, Math.min(left, vw - w - 8)) + 'px';
    m.style.top = (r.bottom + 4) + 'px';
    m.style.maxWidth = (vw - 16) + 'px';
    m.style.maxHeight = (window.innerHeight - r.bottom - 16) + 'px';
  }

  function closeMenus() {
    document.querySelectorAll('.dropdown-menu.floating').forEach((m) => m.remove());
    document.querySelectorAll('.dropdown.open').forEach((d) => { d.classList.remove('open'); const m = d.querySelector(':scope > .dropdown-menu'); if (m) m.classList.remove('pinned'), m.style.cssText = ''; });
  }

  function toast(msg) {
    const t = h('div', { class: 'toast', role: 'status' }, msg);
    $('#toasts').append(t);
    setTimeout(() => t.classList.add('out'), 3200);
    setTimeout(() => t.remove(), 3700);
  }

  // =====================================================================
  // wiring
  // =====================================================================
  function bindChrome() {
    const actions = {
      new: newProject,
      open: openDialog,
      save: () => primarySave(),
      saveas: () => saveProject(true),
      print: printScript,
      'export-fountain': () => exportAs('fountain'),
      'export-fdx': () => exportAs('fdx'),
      'export-txt': () => exportAs('txt'),
      settings: openSettings,
      help: openHelp,
      goals: openGoals,
      search: () => openSearch(),
      'review-copy': makeReviewCopy,
      'export-pdf': () => exportPDF(),
      submission: () => selectDoc('__submit'),
      pitch: () => { state.pitchTab = 'deck'; selectDoc('__pitch'); },
      subtitles: () => { const d = currentDoc(); SD.subtitles.open(d && (d.kind === 'script' || d.kind === 'storyboard') ? d.id : null); },
      palette: () => openPalette(),
      'add-folder': () => addFolder(),
      example: (a) => openExample(a.dataset.file, a.dataset.name),
      install: () => installApp(),
      'add-screenplay': () => addDoc('screenplay'),
      'add-stageplay': () => addDoc('stageplay'),
      'add-audioplay': () => addDoc('audioplay'),
      'add-comic': () => addDoc('comic'),
      'add-av': () => addDoc('av'),
      'add-teleplay': () => addDoc('teleplay'),
      'add-sitcom': () => addDoc('sitcom'),
      'add-note': () => addDoc('note'),
      'add-storyline': () => addDoc('storyline'),
      'add-storyboard': () => addDoc('storyboard'),
      ...Object.fromEntries(Object.keys(SD.KINDS).map((k) => ['add-' + k, () => addDoc(k)])),
      'toggle-sidebar': () => document.body.classList.toggle('show-sidebar'),
      sync: (a) => syncMenu(a),
      'sync-open': () => openFromGitHub(),
      idea: () => captureIdea(),
      worlds: () => SD.worldUI.chooser('open'),
    };
    actionsRun = (k) => { const f = actions[k]; if (f) f(); };
    addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.altKey && e.key.toLowerCase() === 'i') { e.preventDefault(); captureIdea(); } });
    // Ctrl (Cmd) held: [[links]] in notes look clickable
    const ctrlDown = (e) => document.body.classList.toggle('ctrl-down', e.ctrlKey || e.metaKey);
    addEventListener('keydown', ctrlDown); addEventListener('keyup', ctrlDown); addEventListener('blur', () => document.body.classList.remove('ctrl-down'));
    document.addEventListener('click', (e) => {
      const a = e.target.closest('[data-action]');
      if (a) {
        closeMenus();
        const run = actions[a.dataset.action];
        if (run) run(a);
        else {
          // Happens when the browser mixes a new page with old cached scripts.
          console.warn('Scriptdesk: no handler for action', a.dataset.action);
          toast('This button needs the latest version of Scriptdesk — press Ctrl+F5 to reload.');
        }
        return;
      }
      const dd = e.target.closest('[data-dropdown]');
      if (dd) {
        const wrap = dd.closest('.dropdown');
        const was = wrap.classList.contains('open');
        closeMenus();
        if (!was) { wrap.classList.add('open'); placeTopMenu(wrap, dd); }
        return;
      }
      if (!e.target.closest('.dropdown-menu')) closeMenus();
      if (!e.target.closest('.sidebar, [data-action="toggle-sidebar"]')) document.body.classList.remove('show-sidebar');
    });

    document.querySelector('.topbar').addEventListener('scroll', () => closeMenus(), { passive: true });
    document.querySelector('.sidebar').addEventListener('scroll', (e) => { if (!e.target.closest || !e.target.closest('.dropdown-menu')) closeMenus(); }, { passive: true, capture: true });
    let menuW = window.innerWidth;
    window.addEventListener('resize', () => { if (window.innerWidth !== menuW && document.querySelector('.dropdown-menu.pinned')) closeMenus(); menuW = window.innerWidth; });
    $('#project-title').addEventListener('input', (e) => {
      state.project.title = e.target.value;
      document.title = (e.target.value || 'Untitled') + ' — Scriptdesk';
      markDirty();
    });
    $('#project-title').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });

    $('#file-input').addEventListener('change', async (e) => {
      const f = e.target.files[0];
      e.target.value = '';
      if (f) await openFile(f, null);
    });

    document.addEventListener('keydown', (e) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) {
        if (e.key === 'Escape') { closeMenus(); if (document.body.classList.contains('focus-mode') && !document.querySelector('.modal-backdrop')) toggleFocus(false); }
        return;
      }
      const k = e.key.toLowerCase();
      const inScript = currentDoc() && currentDoc().kind === 'script';
      if (k === 'k' && !e.shiftKey && !e.altKey) { e.preventDefault(); openPalette(); return; }
      if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); toggleFocus(); return; }
      if (k === 'f' && inScript && !e.shiftKey) { e.preventDefault(); openFind(false); return; }
      if (k === 'h' && inScript) { e.preventDefault(); openFind(true); return; }
      if (k === 'm' && e.altKey && inScript) { e.preventDefault(); addComment(); return; }
      if (k === 'd' && inScript && state.view === 'script' && !e.shiftKey) { e.preventDefault(); toggleDual(); return; }
      if (k === 'f' && e.shiftKey) { e.preventDefault(); openSearch(); return; }
      if (k === 's') { e.preventDefault(); if (e.shiftKey) saveProject(true); else primarySave(); }
      else if (k === 'o') { e.preventDefault(); openDialog(); }
      else if (k === 'p') { e.preventDefault(); printScript(); }
    });

    // drop a file anywhere to open / import it
    window.addEventListener('dragover', (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { e.preventDefault(); document.body.classList.add('file-drag'); } });
    window.addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('file-drag'); });
    window.addEventListener('drop', (e) => {
      document.body.classList.remove('file-drag');
      if (e.dataTransfer && e.dataTransfer.files.length) { e.preventDefault(); openFile(e.dataTransfer.files[0], null); }
    });

    window.addEventListener('beforeunload', (e) => {
      if (!workIsSafe()) { e.preventDefault(); e.returnValue = ''; }
    });
  }

  // =====================================================================
  // highlights (CSS Custom Highlight API — no extra markup in the editor)
  // =====================================================================
  const HL = typeof CSS !== 'undefined' && CSS.highlights && typeof Highlight !== 'undefined';
  function setHighlight(name, ranges) {
    if (!HL) return;
    if (ranges.length) CSS.highlights.set(name, new Highlight(...ranges)); else CSS.highlights.delete(name);
  }
  const blockById = (id) => editor.root.querySelector(`[data-id="${CSS.escape(id)}"]`);
  const refreshHighlights = debounce(() => {
    const showing = editor.doc && !$('#editor-wrap').hidden;
    // comments
    const cr = [];
    if (showing) {
      for (const e of editor.doc.elements) {
        for (const c of e.comments || []) {
          if (c.done || !c.quote) continue;
          const b = blockById(e.id);
          if (!b) continue;
          const pos = commentPos(e, c);
          const r = pos && editor.rangeIn(b, pos[0], pos[1]);
          if (r) cr.push(r);
        }
      }
    }
    setHighlight('sd-comment', cr);
    // find
    const fr = [], cur = [];
    if (showing && finder.open) {
      finder.matches.forEach((m, i) => {
        if (m.docId !== editor.doc.id) return;
        const b = blockById(m.elId);
        const r = b && editor.rangeIn(b, m.start, m.end);
        if (r) (i === finder.index ? cur : fr).push(r);
      });
    }
    setHighlight('sd-find', fr);
    setHighlight('sd-find-cur', cur);
  }, 50);

  // =====================================================================
  // comments — attached to a script line, optionally to words in it
  // =====================================================================
  function commentPos(e, c) {
    if (!c.quote) return null;
    if (e.text.slice(c.start, c.end) === c.quote) return [c.start, c.end];
    const i = e.text.indexOf(c.quote);
    return i >= 0 ? [i, i + c.quote.length] : null;
  }
  const commentCount = (d) => d.elements.reduce((n, e) => n + (e.comments || []).filter((c) => !c.done).length, 0);
  const fmtDate = (iso) => { try { return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }); } catch (e) { return ''; } };

  async function addComment() {
    const d = currentDoc();
    if (!d || d.kind !== 'script') { toast('Open a script to add a comment.'); return; }
    if (state.view !== 'script') setView('script');
    const info = editor.selectionInfo();
    if (!info) { toast('Click in the script where the comment belongs.'); return; }
    editor.sync();
    const el = d.elements.find((e) => e.id === info.block.dataset.id);
    if (!el) return;
    const ta = h('textarea', { class: 'input', rows: 4, placeholder: 'Your comment (Ctrl+Enter to add)' });
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); ta.closest('.modal').querySelector('.btn.primary').click(); } });
    setTimeout(() => ta.focus(), 30);
    const v = await modal({
      title: 'Add a comment',
      body: h('div', {}, info.text ? h('blockquote', { class: 'cm-quote' }, info.text) : h('p', { class: 'muted small' }, 'On the line “' + (el.text.slice(0, 90) || 'empty line') + (el.text.length > 90 ? '…' : '') + '”. Select words first to comment on them.'), ta),
      buttons: [{ label: 'Cancel', value: null }, { label: 'Add comment', value: () => ta.value, primary: true }],
    });
    if (!v || !v.trim()) return;
    editor.pushUndo(editor.snapshot());
    (el.comments = el.comments || []).push({ id: SD.uid(), text: v.trim(), quote: info.text, start: info.start, end: info.end, created: new Date().toISOString(), done: false });
    commentsChanged();
  }

  function commentsChanged() {
    editor.refreshMarks();
    editor.refreshState();
    markDirty();
    renderInspector();
    renderToolbar();
  }

  function goComment(d, el, c) {
    if (state.docId !== d.id) { syncEditor(); state.docId = d.id; state.editorStale = true; renderDocList(); }
    if (state.view !== 'script') state.view = 'script';
    renderView();
    const pos = commentPos(el, c);
    requestAnimationFrame(() => editor.selectRange(el.id, pos ? pos[0] : 0, pos ? pos[1] : 0));
    setTimeout(() => { if (!editor.root.contains(getSelection().anchorNode)) editor.selectRange(el.id, pos ? pos[0] : 0, pos ? pos[1] : 0); }, 80);
  }

  function commentCard(d, el, c, opts = {}) {
    return h('div', { class: 'cm-card' + (c.done ? ' done' : '') + (opts.on ? ' on' : '') },
      h('button', { class: 'cm-where', title: 'Show in the script', onclick: () => { if (opts.close) opts.close(); goComment(d, el, c); } },
        c.quote ? '“' + c.quote.slice(0, 80) + (c.quote.length > 80 ? '…' : '') + '”' : (el.text.slice(0, 60) || '(empty line)') + (el.text.length > 60 ? '…' : '')),
      h('textarea', { class: 'input cm-text', rows: 2, value: c.text, oninput: (e) => { c.text = e.target.value; editor.refreshState(); markDirty(); } }),
      h('div', { class: 'cm-foot' },
        h('span', { class: 'muted small' }, (c.author ? c.author + ' · ' : '') + fmtDate(c.created) + (c.done ? ' · resolved' : '')),
        h('span', { class: 'push-right' },
          h('button', { class: 'btn ghost small', onclick: () => { c.done = !c.done; commentsChanged(); if (opts.refresh) opts.refresh(); } }, c.done ? 'Reopen' : '✓ Resolve'),
          h('button', { class: 'btn ghost small danger', onclick: () => { editor.pushUndo(editor.snapshot()); el.comments = el.comments.filter((x) => x !== c); if (!el.comments.length) delete el.comments; commentsChanged(); if (opts.refresh) opts.refresh(); } }, 'Delete'))));
  }

  // Comments of one scene, for the scene panel.
  function sceneCommentsSection(d, sc) {
    syncEditor();
    const curId = editor.curBlock && editor.curBlock.dataset.id;
    const items = [];
    for (let i = sc.start; i < sc.end; i++) for (const c of d.elements[i].comments || []) items.push([d.elements[i], c]);
    const open = items.filter(([, c]) => !c.done);
    return h('div', { class: 'ins-section' },
      h('div', { class: 'cm-head-row' }, h('label', { class: 'lbl' }, `Comments${open.length ? ' (' + open.length + ')' : ''}`),
        h('button', { class: 'btn ghost small', title: 'Comment on the selected words or the current line (Ctrl+Alt+M)', onmousedown: (e) => e.preventDefault(), onclick: addComment }, '+ Comment')),
      open.length ? open.map(([el, c]) => commentCard(d, el, c, { on: el.id === curId })) : h('p', { class: 'muted small' }, 'Select words in the script and add a comment, for notes to yourself or from a reader.'),
      items.length > open.length ? h('p', { class: 'muted small' }, `${items.length - open.length} resolved — see 💬 in the toolbar.`) : null);
  }

  async function showAllComments(d) {
    syncEditor();
    let showDone = false;
    const list = h('div', { class: 'cm-list' });
    let closeModal = null;
    const draw = () => {
      const scenes = SD.getScenes(d);
      const sceneAt = (i) => { let s = null; for (const x of scenes) if (x.start <= i) s = x; return s; };
      const rows = [];
      d.elements.forEach((el, i) => (el.comments || []).forEach((c) => { if (showDone || !c.done) rows.push([el, c, sceneAt(i)]); }));
      list.replaceChildren(...(rows.length ? rows.map(([el, c, sc]) => h('div', {},
        h('div', { class: 'cm-scene' }, sc ? `Scene ${sc.number} · ${sc.el.text.toUpperCase().slice(0, 50)}` : 'Before the first scene'),
        commentCard(d, el, c, { close: () => closeModal && closeModal(), refresh: draw }))) : [h('p', { class: 'muted' }, showDone ? 'No comments in this script.' : 'No open comments. Select words in the script and press 💬 Comment.')]));
    };
    draw();
    const p = modal({
      title: 'Comments in “' + d.name + '”', wide: true,
      body: h('div', {}, h('label', { class: 'check' }, h('input', { type: 'checkbox', onchange: (e) => { showDone = e.target.checked; draw(); } }), ' Show resolved comments'), list),
      buttons: [{ label: 'Close', value: true, primary: true }],
    });
    closeModal = () => { const b = document.querySelector('.modal-backdrop:last-child .modal-actions .btn'); if (b) b.click(); };
    await p;
  }

  // =====================================================================
  // find & replace
  // =====================================================================
  const finder = { open: false, q: '', rep: '', caseSensitive: false, word: false, scope: 'doc', matches: [], index: -1, el: null };

  function buildFindBar() {
    const q = h('input', {
      class: 'input fb-q', placeholder: 'Find', 'aria-label': 'Find',
      oninput: (e) => { finder.q = e.target.value; finder.index = -1; runFind(); },
      onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); stepFind(e.shiftKey ? -1 : 1); } else if (e.key === 'Escape') { e.preventDefault(); closeFind(true); } },
    });
    const r = h('input', {
      class: 'input fb-r', placeholder: 'Replace with', 'aria-label': 'Replace with',
      oninput: (e) => { finder.rep = e.target.value; },
      onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); replaceOne(); } else if (e.key === 'Escape') { e.preventDefault(); closeFind(true); } },
    });
    const opt = (label, key, title) => h('button', { class: 'btn ghost small fb-opt', title, 'aria-pressed': 'false', onclick: (e) => { finder[key] = !finder[key]; e.currentTarget.classList.toggle('on', finder[key]); e.currentTarget.setAttribute('aria-pressed', String(finder[key])); finder.index = -1; runFind(); } }, label);
    finder.count = h('span', { class: 'fb-count' });
    finder.qEl = q; finder.rEl = r;
    finder.el = h('div', { class: 'find-bar', role: 'search', hidden: true },
      h('div', { class: 'fb-row' },
        h('button', { class: 'icon-btn fb-toggle', title: 'Show / hide replace', 'aria-label': 'Show replace', onclick: () => finder.el.classList.toggle('with-replace') }, '⇅'),
        q, finder.count,
        opt('Aa', 'caseSensitive', 'Match case'), opt('W', 'word', 'Whole words only'),
        h('select', { class: 'select small fb-scope', title: 'Where to search', onchange: (e) => { finder.scope = e.target.value; finder.index = -1; runFind(); } },
          h('option', { value: 'doc' }, 'This script'), h('option', { value: 'all' }, 'All scripts')),
        h('button', { class: 'icon-btn', title: 'Previous (Shift+Enter)', 'aria-label': 'Previous match', onclick: () => stepFind(-1) }, '↑'),
        h('button', { class: 'icon-btn', title: 'Next (Enter)', 'aria-label': 'Next match', onclick: () => stepFind(1) }, '↓'),
        h('button', { class: 'icon-btn', title: 'Close (Esc)', 'aria-label': 'Close find', onclick: () => closeFind(true) }, '✕')),
      h('div', { class: 'fb-row fb-rep' }, r,
        h('button', { class: 'btn small', onclick: replaceOne }, 'Replace'),
        h('button', { class: 'btn small', onclick: replaceAll }, 'Replace all'),
        h('button', { class: 'btn ghost small', title: 'Rename a character in cues, dialogue, action, the catalog and the storyline', onclick: () => renameCharacter() }, 'Rename character…')));
    $('.workspace').append(finder.el);
  }

  function openFind(withReplace) {
    const d = currentDoc();
    if (!d || d.kind !== 'script') { toast('Open a script to search it.'); return; }
    if (state.view !== 'script') setView('script');
    if (!finder.el) buildFindBar();
    const sel = editor.selectionInfo();
    if (sel && sel.text && sel.text.length < 80) { finder.q = sel.text; finder.qEl.value = sel.text; }
    finder.el.hidden = false;
    finder.open = true;
    if (withReplace) finder.el.classList.add('with-replace');
    finder.index = -1;
    runFind();
    finder.qEl.focus();
    finder.qEl.select();
  }

  function closeFind(selectCurrent) {
    if (!finder.el) return;
    const m = finder.matches[finder.index];
    finder.el.hidden = true;
    finder.open = false;
    refreshHighlights();
    if (selectCurrent && m && editor.doc && m.docId === editor.doc.id) editor.selectRange(m.elId, m.start, m.end);
  }

  function findRegex(q) {
    if (!q) return null;
    let src = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (finder.word) src = '(?<![\\p{L}\\p{N}_])' + src + '(?![\\p{L}\\p{N}_])';
    return new RegExp(src, 'gu' + (finder.caseSensitive ? '' : 'i'));
  }

  function runFind() {
    if (!finder.open) return;
    syncEditor();
    const re = findRegex(finder.q);
    const cur = currentDoc();
    const docs = finder.scope === 'all' ? state.project.documents.filter((x) => x.kind === 'script') : cur && cur.kind === 'script' ? [cur] : [];
    finder.matches = [];
    if (re) {
      for (const doc of docs) {
        doc.elements.forEach((el, i) => {
          re.lastIndex = 0;
          let m;
          while ((m = re.exec(el.text))) {
            if (!m[0].length) { re.lastIndex++; continue; }
            finder.matches.push({ docId: doc.id, elId: el.id, elIndex: i, start: m.index, end: m.index + m[0].length });
          }
        });
      }
    }
    if (finder.index < 0 || finder.index >= finder.matches.length) {
      const k = finder.matches.findIndex((m) => cur && m.docId === cur.id && m.elIndex >= state.caretIndex);
      finder.index = finder.matches.length ? Math.max(0, k) : -1;
    }
    updateFindUI();
    refreshHighlights();
  }

  function updateFindUI() {
    const n = finder.matches.length;
    finder.count.textContent = !finder.q ? '' : n ? `${finder.index + 1} of ${n}` : 'No matches';
    finder.count.classList.toggle('none', !!finder.q && !n);
  }

  function stepFind(dir) {
    const n = finder.matches.length;
    if (!n) return;
    finder.index = (finder.index + dir + n) % n;
    showMatch();
  }

  function showMatch() {
    const m = finder.matches[finder.index];
    if (!m) return;
    if (state.docId !== m.docId) {
      syncEditor();
      state.docId = m.docId; state.view = 'script'; state.editorStale = true;
      renderDocList(); renderView();
    }
    const b = blockById(m.elId);
    if (b) b.scrollIntoView({ block: 'center' });
    updateFindUI();
    refreshHighlights();
  }

  // Replace a list of matches (from any script), with undo for the open one.
  function applyReplacements(list, textFor) {
    syncEditor();
    const byDoc = new Map();
    for (const m of list) { if (!byDoc.has(m.docId)) byDoc.set(m.docId, []); byDoc.get(m.docId).push(m); }
    for (const [docId, ms] of byDoc) {
      const doc = state.project.documents.find((x) => x.id === docId);
      if (!doc) continue;
      const open = editor.doc === doc && !state.editorStale;
      if (open) editor.pushUndo(editor.snapshot());
      const els = new Map(doc.elements.map((e) => [e.id, e]));
      ms.sort((a, b) => (a.elId === b.elId ? b.start - a.start : 0));
      for (const m of ms) {
        const e = els.get(m.elId);
        if (!e) continue;
        const old = e.text.slice(m.start, m.end);
        SD.editText(e, m.start, m.end, textFor(old));
      }
      if (open) { editor.render(); editor.lastState = editor.snapshot(); }
      else if (editor.doc === doc) state.editorStale = true;
    }
    markDirty();
    refreshDerived();
  }

  function replaceOne() {
    const m = finder.matches[finder.index];
    if (!m) return;
    applyReplacements([m], () => finder.rep);
    runFind();
    if (finder.matches.length) showMatch();
  }

  function replaceAll() {
    const n = finder.matches.length;
    if (!n) return;
    applyReplacements(finder.matches.slice(), () => finder.rep);
    finder.index = -1;
    runFind();
    toast(`Replaced ${n} match${n === 1 ? '' : 'es'}. Undo (Ctrl+Z) works in the open script.`);
  }

  // Rename a character in cues, mentions, the catalog and the storyline.
  async function renameCharacter(fromName) {
    syncEditor();
    const p = state.project;
    const names = new Set();
    for (const d of p.documents) if (d.kind === 'script') for (const e of d.elements) if (e.type === 'character') { const n = SD.charName(e.text); if (n) names.add(n); }
    for (const c of p.catalog) if (c.category === 'character' && c.name.trim()) names.add(c.name.trim().toUpperCase());
    if (!names.size) { toast('There are no characters yet.'); return; }
    const from = h('select', { class: 'select' }, [...names].sort().map((n) => h('option', { value: n, selected: n === fromName }, n)));
    const to = h('input', { class: 'input', placeholder: 'New name' });
    const cb = (label, on = true) => { const i = h('input', { type: 'checkbox', checked: on }); return [i, h('label', { class: 'check' }, i, ' ' + label)]; };
    const [cCues, lCues] = cb('Character cues (the name above dialogue)');
    const [cText, lText] = cb('Mentions in action, dialogue and scene headings (whole word, keeps CAPITALS / Capitals)');
    const [cCat, lCat] = cb('The character’s catalog profile');
    const [cMore, lMore] = cb('Storyline lines, storyboard captions and beat board cards');
    const preview = h('p', { class: 'muted small' });
    const plan = (dry) => renameCharacterRun(from.value, to.value.trim(), { cues: cCues.checked, text: cText.checked, catalog: cCat.checked, more: cMore.checked }, dry);
    const upd = () => { const n = to.value.trim() ? plan(true) : null; preview.textContent = n ? `${n.cues} cues · ${n.text} mentions · ${n.catalog} catalog profile · ${n.more} in other documents` : 'Type the new name.'; };
    [from, to, cCues, cText, cCat, cMore].forEach((x) => x.addEventListener('input', upd));
    [cCues, cText, cCat, cMore].forEach((x) => x.addEventListener('change', upd));
    upd();
    const ok = await modal({
      title: 'Rename a character everywhere',
      body: h('div', {}, h('label', { class: 'lbl' }, 'Character'), from, h('label', { class: 'lbl' }, 'New name'), to, lCues, lText, lCat, lMore, preview),
      buttons: [{ label: 'Cancel', value: false }, { label: 'Rename', value: true, primary: true }],
    });
    if (!ok || !to.value.trim()) return;
    const n = plan(false);
    runFind();
    renderView();
    toast(`Renamed: ${n.cues} cues, ${n.text} mentions${n.catalog ? ', the catalog profile' : ''}${n.more ? ', ' + n.more + ' elsewhere' : ''}.`);
  }

  function renameCharacterRun(fromU, toName, opt, dry) {
    const p = state.project;
    const toU = toName.toUpperCase();
    const title = toName.replace(/\S+/g, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase());
    const re = new RegExp('(?<![\\p{L}\\p{N}_])' + fromU.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\p{L}\\p{N}_])', 'giu');
    const cased = (m) => (m === m.toUpperCase() ? toU : m[0] === m[0].toUpperCase() ? title : toName.toLowerCase());
    const n = { cues: 0, text: 0, catalog: 0, more: 0 };
    const replaceIn = (s, count) => s.replace(re, (m) => { n[count]++; return cased(m); });
    const list = [];
    for (const d of p.documents) {
      if (d.kind !== 'script') continue;
      d.elements.forEach((e) => {
        if (e.type === 'character') {
          if (opt.cues && SD.charName(e.text) === fromU) {
            const i = e.text.toUpperCase().indexOf(fromU);
            n.cues++;
            list.push({ docId: d.id, elId: e.id, start: i, end: i + fromU.length, to: toU });
          }
        } else if (opt.text) {
          re.lastIndex = 0;
          let m;
          while ((m = re.exec(e.text))) { n.text++; list.push({ docId: d.id, elId: e.id, start: m.index, end: m.index + m[0].length, to: cased(m[0]) }); }
        }
      });
    }
    if (opt.catalog) for (const c of p.catalog) if (c.category === 'character' && c.name.trim().toUpperCase() === fromU) { n.catalog++; if (!dry) c.name = c.name === c.name.toUpperCase() ? toU : title; }
    if (opt.more) {
      for (const d of p.documents) {
        if (d.kind === 'storyline') for (const r of d.rows) if (!r.charId && (r.name || '').toUpperCase() === fromU) { n.more++; if (!dry) r.name = toU; }
        if (d.kind === 'storyboard') for (const sq of d.sequences) for (const x of sq.shots) for (const k of ['caption', 'audio', 'notes']) { const before = n.more; const v = replaceIn(x[k] || '', 'more'); if (!dry && n.more !== before) x[k] = v; }
        if (d.kind === 'beatboard') for (const b of d.beats) for (const c of b.cards) if (c.text) { const before = n.more; const v = replaceIn(c.text, 'more'); if (!dry && n.more !== before) c.text = v; }
      }
    }
    if (!dry && list.length) {
      syncEditor();
      for (const [docId, ms] of groupBy(list, (m) => m.docId)) {
        const doc = p.documents.find((x) => x.id === docId);
        const open = editor.doc === doc && !state.editorStale;
        if (open) editor.pushUndo(editor.snapshot());
        const els = new Map(doc.elements.map((e) => [e.id, e]));
        ms.sort((a, b) => b.start - a.start);
        for (const m of ms) SD.editText(els.get(m.elId), m.start, m.end, m.to);
        if (open) { editor.render(); editor.lastState = editor.snapshot(); }
        else if (editor.doc === doc) state.editorStale = true;
      }
    }
    if (!dry) markDirty();
    return n;
  }
  const groupBy = (arr, key) => { const m = new Map(); for (const x of arr) { const k = key(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return m; };

  // =====================================================================
  // table read (speech synthesis)
  // =====================================================================
  const reader = { on: false, paused: false, docId: null, queue: [], at: 0, speaker: null, bar: null };
  const speechOK = () => 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
  const readSettings = () => {
    const s = state.project.settings;
    const t = (s.tableRead = s.tableRead && typeof s.tableRead === 'object' ? s.tableRead : {});
    for (const [k, v] of Object.entries({ voices: {}, narrator: '', rate: 1, headings: true, action: true, parens: false, names: false })) if (t[k] == null) t[k] = v;
    return t;
  };
  const voiceList = () => (speechOK() ? speechSynthesis.getVoices() : []);
  const hashOf = (s) => { let x = 7; for (const c of s) x = (x * 31 + c.charCodeAt(0)) >>> 0; return x; };

  // a voice and a pitch for each character, so they sound different even with few voices
  function voiceFor(name) {
    const rs = readSettings();
    const all = voiceList();
    const lang = (document.documentElement.lang || 'en').slice(0, 2);
    const pool = all.filter((v) => v.lang && v.lang.toLowerCase().startsWith(lang));
    const list = pool.length ? pool : all;
    const chosen = name ? rs.voices[name] : rs.narrator;
    let v = all.find((x) => x.voiceURI === chosen) || null;
    if (!v && list.length) v = name ? list[(hashOf(name) % Math.max(1, list.length - 1)) + (list.length > 1 ? 1 : 0)] || list[0] : list[0];
    const pitch = name ? 0.8 + (hashOf(name + '#') % 9) * 0.06 : 1;
    return { voice: v, pitch };
  }

  function spokenScene(t) {
    return t.replace(/^\s*INT\.\/EXT\.?\s*/i, 'Interior, exterior. ').replace(/^\s*I\/E\.?\s*/i, 'Interior, exterior. ').replace(/^\s*INT\.?\s+/i, 'Interior. ').replace(/^\s*EXT\.?\s+/i, 'Exterior. ').replace(/^\s*EST\.?\s+/i, 'Establishing. ').replace(/\s+-\s+/g, '. ');
  }

  function buildReadQueue(d, fromIndex) {
    const rs = readSettings();
    const q = [];
    let speaker = null;
    for (let i = 0; i < d.elements.length; i++) {
      const e = d.elements[i];
      const t = (e.text || '').trim();
      if (e.type === 'character') { speaker = SD.charName(t) || speaker; if (i >= fromIndex && rs.names && t) q.push({ id: e.id, text: speaker, who: null }); continue; }
      if (i < fromIndex || !t) continue;
      if (e.type === 'dialogue') q.push({ id: e.id, text: t, who: speaker });
      else if (e.type === 'parenthetical') { if (rs.parens) q.push({ id: e.id, text: t.replace(/[()]/g, ''), who: null }); }
      else if (e.type === 'scene' || e.type === 'page') { if (rs.headings) q.push({ id: e.id, text: e.type === 'scene' ? spokenScene(t) : t, who: null }); speaker = null; }
      else if (rs.action) q.push({ id: e.id, text: t, who: null });
    }
    return q;
  }

  // Chrome stops long utterances, so speak in sentence-sized pieces.
  const chunks = (t) => (t.match(/[^.!?…]+[.!?…]*["”’)]*\s*|.+$/g) || [t]).reduce((out, s) => { if (out.length && (out[out.length - 1] + s).length < 180) out[out.length - 1] += s; else out.push(s); return out; }, []);

  function startTableRead() {
    const d = currentDoc();
    if (!d || d.kind !== 'script') { toast('Open a script for a table read.'); return; }
    if (!speechOK()) { toast('This browser cannot read aloud. Try Chrome, Edge or Safari.'); return; }
    if (state.view !== 'script') setView('script');
    syncEditor();
    stopTableRead(true);
    const from = Math.max(0, Math.min(state.caretIndex || 0, d.elements.length - 1));
    reader.queue = buildReadQueue(d, from);
    if (!reader.queue.length) { toast('Nothing to read from here. Put the cursor earlier in the script.'); return; }
    // which scene each line belongs to, so the read can time whole scenes
    reader.sceneOf = new Map();
    let cur = null;
    const st = SD.SCRIPT_TYPES[d.scriptType].sceneType;
    d.elements.forEach((e, i) => { if (e.type === st) cur = { id: e.id, start: i }; if (cur) reader.sceneOf.set(e.id, cur); });
    reader.lastOf = new Map();
    reader.queue.forEach((q, i) => { const sc = reader.sceneOf.get(q.id); if (sc) reader.lastOf.set(sc.id, i); });
    reader.ms = new Map();
    reader.from = from;
    Object.assign(reader, { on: true, paused: false, docId: d.id, at: 0 });
    showReadBar();
    speakCurrent();
  }

  function speakCurrent() {
    if (!reader.on) return;
    speechSynthesis.cancel();
    const item = reader.queue[reader.at];
    if (!item) { stopTableRead(); toast('Table read finished.'); return; }
    editor.root.querySelectorAll('.el.reading').forEach((b) => b.classList.remove('reading'));
    const b = blockById(item.id);
    if (b) { b.classList.add('reading'); b.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
    updateReadBar(item);
    const { voice, pitch } = voiceFor(item.who);
    const parts = chunks(item.text);
    const token = (reader.token = {});
    let k = 0;
    const t0 = performance.now();
    const next = () => {
      if (reader.token !== token || !reader.on) return;
      if (k >= parts.length) { timeRead(item, performance.now() - t0); reader.at++; speakCurrent(); return; }
      const u = new SpeechSynthesisUtterance(parts[k++]);
      if (voice) { u.voice = voice; u.lang = voice.lang; }
      u.pitch = pitch;
      u.rate = readSettings().rate || 1;
      u.onend = next;
      u.onerror = (e) => { if (e.error !== 'interrupted' && e.error !== 'canceled') next(); };
      speechSynthesis.speak(u);
    };
    next();
  }

  function stopTableRead(silent) {
    reader.on = false;
    reader.token = null;
    if (speechOK()) speechSynthesis.cancel();
    editor.root.querySelectorAll('.el.reading').forEach((b) => b.classList.remove('reading'));
    if (reader.bar) reader.bar.hidden = true;
    if (!silent) renderToolbar();
  }

  function pauseTableRead() {
    if (!reader.on) return;
    if (reader.paused) { reader.paused = false; speakCurrent(); }
    else { reader.paused = true; reader.token = null; speechSynthesis.cancel(); }
    updateReadBar(reader.queue[reader.at]);
  }

  function showReadBar() {
    if (!reader.bar) {
      reader.who = h('strong', { class: 'rb-who' });
      reader.pos = h('span', { class: 'rb-pos muted small' });
      reader.pauseBtn = h('button', { class: 'btn small', onclick: pauseTableRead }, '⏸ Pause');
      reader.bar = h('div', { class: 'read-bar', role: 'region', 'aria-label': 'Table read' },
        h('span', { class: 'rb-icon' }, '🔊'), reader.who, reader.pos,
        h('span', { class: 'push-right row-gap' },
          h('button', { class: 'btn small', title: 'Previous line', onclick: () => { reader.at = Math.max(0, reader.at - 1); reader.paused = false; speakCurrent(); } }, '⏮'),
          reader.pauseBtn,
          h('button', { class: 'btn small', title: 'Next line', onclick: () => { reader.at++; reader.paused = false; speakCurrent(); } }, '⏭'),
          h('select', { class: 'select small', title: 'Speed', onchange: (e) => { readSettings().rate = +e.target.value; markDirty(); } }, [0.8, 1, 1.15, 1.3, 1.5].map((r) => h('option', { value: r, selected: r === (readSettings().rate || 1) }, r + '×'))),
          h('button', { class: 'btn ghost small', onclick: () => tableReadVoices() }, 'Voices…'),
          h('button', { class: 'btn small', title: 'Stop', onclick: () => stopTableRead() }, '■ Stop')));
      $('.workspace').append(reader.bar);
    }
    reader.bar.hidden = false;
  }

  function updateReadBar(item) {
    if (!reader.bar || !item) return;
    reader.who.textContent = item.who || 'Narrator';
    reader.pos.textContent = `${reader.at + 1} / ${reader.queue.length}`;
    reader.pauseBtn.textContent = reader.paused ? '▶ Resume' : '⏸ Pause';
  }

  async function tableReadVoices() {
    const rs = readSettings();
    const d = state.project.documents.find((x) => x.id === (reader.docId || state.docId));
    const voices = voiceList();
    if (!voices.length) { toast('No voices are available yet. Try again in a moment.'); return; }
    const names = d && d.kind === 'script' ? characterStats(d).map((c) => c.name) : [];
    const sel = (cur, name) => {
      const auto = voiceFor(name).voice;
      return h('select', { class: 'select small', dataset: { name: name || '' } },
        h('option', { value: '' }, 'Automatic' + (auto ? ' (' + auto.name + ')' : '')),
        voices.map((v) => h('option', { value: v.voiceURI, selected: v.voiceURI === cur }, `${v.name} — ${v.lang}`)));
    };
    const test = (name, s) => h('button', { class: 'btn ghost small', onclick: () => { const u = new SpeechSynthesisUtterance(name ? 'This is ' + name.toLowerCase() + '.' : 'I read the scene headings and the action.'); const v = voices.find((x) => x.voiceURI === s.value) || voiceFor(name).voice; if (v) u.voice = v; u.pitch = voiceFor(name).pitch; speechSynthesis.cancel(); speechSynthesis.speak(u); } }, '▶');
    const nSel = sel(rs.narrator, null);
    const rows = names.map((n) => { const s = sel(rs.voices[n], n); return h('div', { class: 'tr-row' }, h('span', { class: 'tr-name' }, n), s, test(n, s)); });
    const box = (k, label) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: rs[k], dataset: { k } }), ' ' + label);
    const opts = h('div', {}, box('headings', 'Read scene headings'), box('action', 'Read action'), box('parens', 'Read parentheticals'), box('names', 'Say the character name before each speech'));
    const ok = await modal({
      title: 'Table read voices', wide: true,
      body: h('div', { class: 'tr-voices' },
        h('div', { class: 'tr-row' }, h('span', { class: 'tr-name' }, 'Narrator'), nSel, test(null, nSel)),
        rows.length ? rows : h('p', { class: 'muted small' }, 'Characters appear here once the script has dialogue.'),
        opts,
        h('p', { class: 'muted small' }, 'Which voices you get depends on your browser and computer. Characters sharing a voice get a different pitch.')),
      buttons: [{ label: 'Cancel', value: false }, { label: 'Save', value: true, primary: true }],
    });
    if (!ok) return;
    rs.narrator = nSel.value;
    for (const r of rows) { const s = r.querySelector('select'); if (s.value) rs.voices[s.dataset.name] = s.value; else delete rs.voices[s.dataset.name]; }
    opts.querySelectorAll('input[data-k]').forEach((i) => { rs[i.dataset.k] = i.checked; });
    markDirty();
    if (reader.on) { const d2 = state.project.documents.find((x) => x.id === reader.docId); const id = reader.queue[reader.at] && reader.queue[reader.at].id; reader.queue = buildReadQueue(d2, Math.max(0, d2.elements.findIndex((e) => e.id === id))); reader.at = 0; }
  }
  if (speechOK()) speechSynthesis.getVoices(); // starts loading the voice list

  // =====================================================================
  // script health
  // =====================================================================
  const NARR = new Set(['action', 'shot', 'general', 'panel', 'caption', 'sfx', 'sound', 'music', 'audio', 'transition']);
  const wordsIn = (t) => ((t || '').match(/[\p{L}\p{N}'’-]+/gu) || []).length;

  function healthData(d) {
    const scenes = SD.getScenes(d);
    const est = scenes.estimate || SD.estimate(d);
    const per = scenes.map((s) => {
      let dw = 0, aw = 0, speeches = 0;
      const who = new Map();
      let speaker = null;
      for (let i = s.start + 1; i < s.end; i++) {
        const e = d.elements[i];
        if (e.type === 'character') speaker = SD.charName(e.text);
        else if (e.type === 'dialogue') { const w = wordsIn(e.text); dw += w; speeches++; if (speaker) who.set(speaker, (who.get(speaker) || 0) + w); }
        else if (NARR.has(e.type)) aw += wordsIn(e.text);
      }
      return { scene: s, dw, aw, speeches, who };
    });
    // where in the script each speech is (0…1), for the character heatmap
    const segs = 10;
    const chars = new Map();
    let speaker = null;
    d.elements.forEach((e, i) => {
      if (e.type === 'character') speaker = SD.charName(e.text);
      else if (e.type === 'dialogue' && speaker) {
        const pos = Math.min(segs - 1, Math.floor((est.lineAt[i] / Math.max(1, est.totalLines)) * segs));
        if (!chars.has(speaker)) chars.set(speaker, { name: speaker, words: 0, lines: 0, segs: new Array(segs).fill(0), longest: 0, longestText: '' });
        const c = chars.get(speaker);
        const w = wordsIn(e.text);
        c.words += w; c.lines++; c.segs[pos] += w;
        if (w > c.longest) { c.longest = w; c.longestText = e.text; }
      }
    });
    return { scenes, per, est, chars: [...chars.values()].sort((a, b) => b.words - a.words), segs };
  }

  let tipEl = null;
  function chartTip(e, html) {
    if (!tipEl) { tipEl = h('div', { class: 'chart-tip', role: 'tooltip' }); document.body.append(tipEl); }
    if (!html) { tipEl.hidden = true; return; }
    tipEl.hidden = false;
    tipEl.innerHTML = html;
    const x = Math.min(window.innerWidth - tipEl.offsetWidth - 10, e.clientX + 14);
    const y = Math.max(8, e.clientY - tipEl.offsetHeight - 12);
    tipEl.style.left = x + 'px'; tipEl.style.top = y + 'px';
  }
  const esc = SD.escapeHtml;
  const hoverable = (el, html) => { el.addEventListener('mousemove', (e) => chartTip(e, html)); el.addEventListener('mouseleave', (e) => chartTip(e, null)); return el; };

  function healthReport(d) {
    const H = healthData(d);
    const wrap = h('div', { class: 'health viz-root' });
    if (!H.scenes.length) { wrap.append(h('p', { class: 'muted' }, 'Add scenes to see how the script is shaped.')); return wrap; }
    const lens = H.per.map((x) => x.scene.lines / SD.LINES_PER_PAGE);
    const avg = lens.reduce((a, b) => a + b, 0) / lens.length;
    const totDW = H.per.reduce((n, x) => n + x.dw, 0), totAW = H.per.reduce((n, x) => n + x.aw, 0);
    const silent = H.per.filter((x) => !x.speeches).length;
    const longest = H.per.reduce((a, b) => (b.scene.lines > a.scene.lines ? b : a));
    const tile = (v, l, sub) => h('div', { class: 'stat' }, h('div', { class: 'stat-v' }, v), h('div', { class: 'stat-l' }, l), sub ? h('div', { class: 'stat-sub' }, sub) : null);
    wrap.append(h('div', { class: 'health-tiles' },
      tile(SD.eighths(avg * SD.LINES_PER_PAGE), 'Average scene (pages)', 'Most screenplays: 1–3 pages'),
      tile('Sc ' + longest.scene.number, 'Longest scene', SD.eighths(longest.scene.lines) + ' pages'),
      tile(Math.round((totDW / Math.max(1, totDW + totAW)) * 100) + '%', 'Of the words are dialogue', totAW + totDW ? `${totDW.toLocaleString()} dialogue · ${totAW.toLocaleString()} action` : ''),
      tile(silent, 'Scenes without dialogue'),
      tile(H.chars.length, 'Speaking characters', H.chars.filter((c) => c.lines === 1).length + ' with a single line')));

    // 1. scene lengths
    const maxLen = Math.max(...lens, 1);
    const nSc = H.scenes.length, L = 36;
    const bw = nSc <= 12 ? 40 : nSc <= 40 ? 20 : 12;
    const W = L + nSc * bw + 70, CH = 150;
    const svg1 = svgEl('svg', { viewBox: `0 0 ${W} ${CH + 20}`, width: W, height: CH + 20, class: 'hchart', role: 'img', 'aria-label': 'Length of each scene in pages' });
    const y = (v) => CH - (v / maxLen) * (CH - 10);
    [0.5, 1, 2, 3, 5].filter((v) => v < maxLen).forEach((v) => { svg1.append(svgEl('line', { x1: L, x2: W - 70, y1: y(v), y2: y(v), class: 'hgrid' }), svgEl('text', { x: 2, y: y(v) - 3, class: 'haxis' }, v + ' pg')); });
    H.per.forEach((x, i) => {
      const v = lens[i];
      const r = svgEl('path', { d: barPath(L + i * bw + 1, y(v), Math.max(2, bw - 2), CH - y(v)), class: 'hbar s1' });
      const hit = svgEl('rect', { x: L + i * bw, y: 0, width: bw, height: CH, class: 'hhit' });
      const g = svgEl('g', {}, r, hit);
      hoverable(g, `<b>Scene ${x.scene.number}</b><br>${esc(x.scene.el.text.toUpperCase() || 'Untitled')}<br>${SD.eighths(x.scene.lines)} pages · page ${x.scene.page}`);
      g.addEventListener('click', () => goToScene(x.scene.id));
      svg1.append(g);
    });
    svg1.append(svgEl('line', { x1: L, x2: W - 70, y1: y(avg), y2: y(avg), class: 'havg' }), svgEl('text', { x: W - 66, y: y(avg) + 3, class: 'haxis' }, 'average ' + SD.eighths(avg * SD.LINES_PER_PAGE)));
    svg1.append(svgEl('line', { x1: L, x2: W - 70, y1: CH, y2: CH, class: 'hbase' }));
    svg1.append(svgEl('text', { x: L, y: CH + 15, class: 'haxis' }, 'Scene 1'), svgEl('text', { x: W - 70, y: CH + 15, class: 'haxis end' }, 'Scene ' + H.scenes.length));
    wrap.append(chartCard('Scene lengths', 'Pages per scene, in script order. Click a bar to jump to the scene. Long runs of long scenes can feel slow; a sudden run of short ones speeds things up.', svg1));

    // 2. dialogue vs action per scene (100% stacked)
    const svg2 = svgEl('svg', { viewBox: `0 0 ${W} ${CH + 20}`, width: W, height: CH + 20, class: 'hchart', role: 'img', 'aria-label': 'Share of dialogue and action words per scene' });
    H.per.forEach((x, i) => {
      const t = x.dw + x.aw;
      const g = svgEl('g', {});
      if (!t) g.append(svgEl('rect', { x: L + i * bw + 1, y: CH - 2, width: Math.max(2, bw - 2), height: 2, class: 'hempty' }));
      else {
        const hd = (x.dw / t) * CH, ha = CH - hd;
        if (ha > 0) g.append(svgEl('rect', { x: L + i * bw + 1, y: 0, width: Math.max(2, bw - 2), height: Math.max(0, ha - (hd > 0 ? 1 : 0)), class: 'hbar s2', rx: 2 }));
        if (hd > 0) g.append(svgEl('rect', { x: L + i * bw + 1, y: CH - hd + (ha > 0 ? 1 : 0), width: Math.max(2, bw - 2), height: Math.max(0, hd - (ha > 0 ? 1 : 0)), class: 'hbar s1', rx: 2 }));
      }
      g.append(svgEl('rect', { x: L + i * bw, y: 0, width: bw, height: CH, class: 'hhit' }));
      hoverable(g, `<b>Scene ${x.scene.number}</b><br><span class="tip-key s1"></span>Dialogue ${x.dw} words<br><span class="tip-key s2"></span>Action ${x.aw} words`);
      g.addEventListener('click', () => goToScene(x.scene.id));
      svg2.append(g);
    });
    svg2.append(svgEl('line', { x1: L, x2: W - 70, y1: CH / 2, y2: CH / 2, class: 'hgrid' }), svgEl('text', { x: 2, y: CH / 2 - 3, class: 'haxis' }, '50%'));
    wrap.append(chartCard('Dialogue and action', 'Share of words in each scene.', svg2,
      h('div', { class: 'legend' }, h('span', {}, h('i', { class: 'key s1' }), 'Dialogue'), h('span', {}, h('i', { class: 'key s2' }), 'Action'))));

    wrap.append(...tensionAndTime(d, H));
    wrap.append(valueChart(d, H));
    wrap.append(whoWantsWhat(d));

    // 3. who speaks where (heatmap)
    const top = H.chars.slice(0, 12);
    if (top.length) {
      const maxCell = Math.max(1, ...top.flatMap((c) => c.segs));
      const grid = h('div', { class: 'heat', style: `--segs:${H.segs}` },
        h('div', { class: 'heat-corner' }),
        Array.from({ length: H.segs }, (_, i) => h('div', { class: 'heat-col' }, i === 0 ? 'Start' : i === H.segs - 1 ? 'End' : i === H.segs / 2 ? 'Middle' : '')),
        top.map((c) => [
          h('div', { class: 'heat-name', title: c.name }, c.name),
          c.segs.map((w, i) => hoverable(h('div', { class: 'heat-cell', style: `--a:${w ? 0.12 + 0.88 * (w / maxCell) : 0}` }), `<b>${esc(c.name)}</b><br>${w} words spoken in the ${ordinal(i + 1)} tenth of the script`)),
        ]));
      wrap.append(chartCard('Who speaks where', `Words spoken by the ${top.length} biggest speaking parts, across ten equal stretches of the script. Darker means more. Gaps show where a character disappears.`, grid,
        h('div', { class: 'legend' }, h('span', {}, 'Fewer words'), h('i', { class: 'ramp' }), h('span', {}, 'More words'))));

      // 4. share of dialogue
      const total = top.reduce((n, c) => n + c.words, 0) || 1;
      const bars = h('div', { class: 'share' }, top.map((c) => hoverable(h('div', { class: 'share-row' },
        h('span', { class: 'share-name' }, c.name),
        h('span', { class: 'share-track' }, h('span', { class: 'share-bar', style: `width:${(c.words / top[0].words) * 100}%` })),
        h('span', { class: 'share-v' }, Math.round((c.words / total) * 100) + '%')), `<b>${esc(c.name)}</b><br>${c.words} words in ${c.lines} speeches<br>Longest speech: ${c.longest} words`)));
      wrap.append(chartCard('Share of the dialogue', 'Of all words spoken by these characters.', bars));
    }

    // 5. lists to check
    const speeches = [];
    let sp = null;
    d.elements.forEach((e) => { if (e.type === 'character') sp = SD.charName(e.text); else if (e.type === 'dialogue') speeches.push({ who: sp, w: wordsIn(e.text), text: e.text, id: e.id }); });
    const longSp = speeches.sort((a, b) => b.w - a.w).slice(0, 5).filter((x) => x.w > 0);
    wrap.append(h('div', { class: 'health-lists' },
      h('section', { class: 'chart-card' }, h('h3', {}, 'Longest speeches'),
        longSp.length ? h('ol', {}, longSp.map((x) => h('li', {}, h('button', { class: 'linklike', onclick: () => { state.view = 'script'; renderView(); requestAnimationFrame(() => editor.goTo(x.id)); } }, x.who || '—'), ` · ${x.w} words — “${x.text.slice(0, 70)}${x.text.length > 70 ? '…' : ''}”`))) : h('p', { class: 'muted small' }, 'No dialogue yet.')),
      h('section', { class: 'chart-card' }, h('h3', {}, 'Worth a look'),
        h('ul', {},
          H.per.filter((x) => x.scene.lines / SD.LINES_PER_PAGE > 4).map((x) => h('li', {}, `Scene ${x.scene.number} is ${SD.eighths(x.scene.lines)} pages long.`)),
          H.chars.filter((c) => c.lines === 1).slice(0, 8).map((c) => h('li', {}, `${c.name} speaks only once — could the line go to someone else?`)),
          H.chars.slice(0, 6).filter((c) => c.segs.slice(3, 7).every((w) => !w) && c.segs.some((w) => w)).map((c) => h('li', {}, `${c.name} is silent through the middle of the script.`)),
          h('li', { class: 'muted' }, 'Page counts are estimates (55 lines a page).')))));
    return wrap;
  }
  const ordinal = (n) => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th');
  const SVGNS = 'http://www.w3.org/2000/svg';
  function svgEl(tag, attrs, ...kids) {
    const e = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v);
    for (const k of kids) e.append(k);
    return e;
  }
  // bar with 4px rounded top, square at the baseline
  function barPath(x, y, w, hgt) {
    const r = Math.min(4, w / 2, hgt);
    return `M${x},${y + hgt}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + hgt}Z`;
  }
  const chartCard = (title, sub, chart, legend) => h('section', { class: 'chart-card' }, h('h3', {}, title), h('p', { class: 'muted small' }, sub), legend || null, h('div', { class: 'chart-scroll' }, chart));

  // =====================================================================
  // writing goals & sprint timer
  // =====================================================================
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  function projectWords() {
    let n = 0;
    for (const d of state.project.documents) {
      if (d.kind === 'script') n += SD.wordCount(d);
      else if (d.kind === 'note') n += wordsIn(d.text);
    }
    return n;
  }
  function goals() {
    const p = state.project;
    p.writingLog = p.writingLog && typeof p.writingLog === 'object' ? p.writingLog : {};
    const g = (p.settings.goals = p.settings.goals && typeof p.settings.goals === 'object' ? p.settings.goals : {});
    for (const [k, v] of Object.entries({ daily: 0, pages: 0, work: 25, rest: 5, breaks: false })) if (g[k] == null) g[k] = v;
    return g;
  }
  function logToday() {
    goals();
    const log = state.project.writingLog;
    const k = today();
    if (!log[k]) log[k] = { base: projectWords(), words: 0, minutes: 0 };
    return log[k];
  }
  const trackWords = debounce(() => {
    if (!state.project) return;
    const e = logToday();
    e.words = Math.max(0, projectWords() - e.base);
    renderGoalChip();
  }, 1500);

  const timer = { running: false, mode: 'work', endsAt: 0, left: 0, minutes: 25, handle: null, startedWords: 0, workMs: 0, tickAt: 0 };
  function chime() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      [660, 880].forEach((f, i) => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.value = f; o.connect(g); g.connect(ctx.destination);
        const t = ctx.currentTime + i * 0.25;
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.2, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
        o.start(t); o.stop(t + 0.55);
      });
    } catch (e) { /* no sound */ }
  }
  function startTimer(min, mode = 'work') {
    clearInterval(timer.handle);
    Object.assign(timer, { running: true, mode, minutes: min, endsAt: Date.now() + min * 60000, tickAt: Date.now() });
    if (mode === 'work') timer.startedWords = projectWords();
    timer.handle = setInterval(tickTimer, 500);
    tickTimer();
  }
  function stopTimer(done) {
    if (timer.running && timer.mode === 'work') addWorkTime();
    clearInterval(timer.handle);
    timer.running = false;
    if (!done) toast('Timer stopped.');
    renderGoalChip();
  }
  function addWorkTime() {
    const ms = Date.now() - timer.tickAt;
    timer.tickAt = Date.now();
    const e = logToday();
    e.minutes = Math.round(((e.minutes || 0) + ms / 60000) * 10) / 10;
    markDirty();
  }
  function tickTimer() {
    const left = timer.endsAt - Date.now();
    if (left <= 0) {
      const g = goals();
      if (timer.mode === 'work') {
        addWorkTime();
        const w = projectWords() - timer.startedWords;
        chime();
        if (g.breaks) { toast(`Sprint done: ${Math.max(0, w)} words. Take a ${g.rest}-minute break.`); startTimer(g.rest, 'rest'); }
        else { toast(`Time is up! ${Math.max(0, w)} words in this sprint.`); stopTimer(true); }
      } else { chime(); toast('Break over — back to writing.'); startTimer(g.work, 'work'); }
      return;
    }
    timer.left = left;
    renderGoalChip();
  }
  function renderGoalChip() {
    const chip = $('#goal-chip');
    if (!chip || !state.project) return;
    const g = goals();
    const e = state.project.writingLog[today()];
    const words = e ? e.words : 0;
    const parts = [];
    if (timer.running) { const s = Math.ceil(timer.left / 1000); parts.push((timer.mode === 'rest' ? '☕ ' : '⏱ ') + Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0')); }
    if (g.daily) parts.push(`${words}/${g.daily}`);
    chip.textContent = parts.length ? parts.join(' · ') : '⏱';
    chip.classList.toggle('active', timer.running);
    chip.classList.toggle('met', !!g.daily && words >= g.daily);
    chip.style.setProperty('--goal', g.daily ? Math.min(100, (words / g.daily) * 100) + '%' : '0%');
    chip.title = timer.running ? (timer.mode === 'rest' ? 'Break' : 'Writing sprint') + ' running — click for goals and timer' : 'Writing goals and sprint timer';
  }

  async function openGoals() {
    const g = goals();
    const e = logToday();
    e.words = Math.max(0, projectWords() - e.base);
    const scripts = state.project.documents.filter((d) => d.kind === 'script');
    const pages = scripts.reduce((n, d) => n + SD.estimate(d).pages, 0);
    const num = (val, onset, props = {}) => h('input', Object.assign({ class: 'input', type: 'number', min: 0, value: val || '', oninput: (ev) => { onset(Math.max(0, +ev.target.value || 0)); markDirty(); renderGoalChip(); } }, props));
    // last 14 days
    const days = [];
    for (let i = 13; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); const k = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); days.push([d, state.project.writingLog[k]]); }
    const max = Math.max(g.daily || 0, ...days.map(([, x]) => (x ? x.words : 0)), 1);
    let streak = 0;
    for (let i = days.length - 1; i >= 0; i--) { const x = days[i][1]; if (x && x.words > 0) streak++; else if (i !== days.length - 1) break; }
    const hist = h('div', { class: 'goal-hist', role: 'img', 'aria-label': 'Words written per day, last 14 days' }, days.map(([d, x]) => hoverable(h('div', { class: 'gh-col' },
      h('div', { class: 'gh-bar' + (g.daily && x && x.words >= g.daily ? ' met' : ''), style: `height:${((x ? x.words : 0) / max) * 100}%` }),
      h('div', { class: 'gh-day' }, d.toLocaleDateString(undefined, { weekday: 'narrow' }))), `<b>${d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}</b><br>${x ? x.words : 0} words${x && x.minutes ? ' · ' + Math.round(x.minutes) + ' min in sprints' : ''}`)));
    if (g.daily) hist.style.setProperty('--goal-y', (100 - (g.daily / max) * 100) + '%');
    const timerBox = h('div', { class: 'goal-timer' });
    const drawTimer = () => timerBox.replaceChildren(
      timer.running
        ? h('div', { class: 'row-gap' }, h('span', { class: 'goal-big' }, $('#goal-chip').textContent.split(' · ')[0]), h('button', { class: 'btn', onclick: () => { stopTimer(); drawTimer(); } }, '■ Stop'))
        : h('div', { class: 'row-gap' }, [10, 15, 25, 45, 60].map((m) => h('button', { class: 'btn small', onclick: () => { startTimer(m); drawTimer(); toast(`Writing sprint: ${m} minutes. Go!`); } }, m + ' min')),
          h('button', { class: 'btn small', onclick: async () => { const v = await promptText('Sprint length in minutes', '30'); if (+v > 0) { startTimer(+v); drawTimer(); } } }, 'Other…')));
    drawTimer();
    await modal({
      title: 'Writing goals & timer', wide: true,
      body: h('div', { class: 'goals' },
        h('div', { class: 'health-tiles' },
          h('div', { class: 'stat' }, h('div', { class: 'stat-v' }, e.words.toLocaleString()), h('div', { class: 'stat-l' }, 'Words written today'), g.daily ? h('div', { class: 'stat-sub' }, e.words >= g.daily ? 'Goal reached 🎉' : `${g.daily - e.words} to go`) : null),
          h('div', { class: 'stat' }, h('div', { class: 'stat-v' }, streak), h('div', { class: 'stat-l' }, 'Day streak')),
          h('div', { class: 'stat' }, h('div', { class: 'stat-v' }, pages + (g.pages ? ' / ' + g.pages : '')), h('div', { class: 'stat-l' }, 'Script pages (est.)'), g.pages ? h('div', { class: 'stat-sub' }, Math.min(100, Math.round((pages / g.pages) * 100)) + '% of the target') : null)),
        h('h3', {}, 'Last 14 days'), hist,
        h('h3', {}, 'Goals'),
        h('div', { class: 'sb-grid2' },
          h('label', {}, h('span', { class: 'lbl' }, 'Words per day'), num(g.daily, (v) => { g.daily = v; }, { placeholder: 'e.g. 500' })),
          h('label', {}, h('span', { class: 'lbl' }, 'Target length (pages)'), num(g.pages, (v) => { g.pages = v; }, { placeholder: 'e.g. 100' }))),
        h('h3', {}, 'Sprint timer'),
        timerBox,
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: g.breaks, onchange: (ev) => { g.breaks = ev.target.checked; markDirty(); } }), ' Scheduled breaks: after each sprint, a break, then the next sprint starts by itself'),
        h('div', { class: 'sb-grid2' },
          h('label', {}, h('span', { class: 'lbl' }, 'Sprint (minutes)'), num(g.work, (v) => { g.work = v || 25; })),
          h('label', {}, h('span', { class: 'lbl' }, 'Break (minutes)'), num(g.rest, (v) => { g.rest = v || 5; }))),
        h('p', { class: 'muted small' }, 'Words written = how much the project grew today (scripts and notes). The history is saved in the project file.')),
      buttons: [{ label: 'Close', value: true, primary: true }],
    });
  }

  // =====================================================================
  // review copy: a single HTML file a reader comments on; their comments come back as a file
  // =====================================================================
  async function makeReviewCopy() {
    syncEditor();
    const scripts = state.project.documents.filter((x) => x.kind === 'script');
    if (!scripts.length) { toast('There is no script to send.'); return; }
    const cur = currentDoc();
    const which = h('select', { class: 'select' }, scripts.map((d) => h('option', { value: d.id, selected: cur && cur.id === d.id }, d.name)));
    const msg = h('textarea', { class: 'input', rows: 3, placeholder: 'A note for the reader, e.g. “Does the ending land? Is Act 2 too long?”' });
    const askCov = h('input', { type: 'checkbox' });
    const ok = await modal({
      title: 'Review copy',
      body: h('div', {},
        h('p', {}, 'Makes one HTML file you can send to a reader. They open it in any browser — no account, no install — select words, write comments, and send you back a small comments file. Drop that file onto Scriptdesk to add their comments to your script.'),
        h('label', { class: 'lbl' }, 'Script'), which,
        h('label', { class: 'lbl' }, 'Message for the reader'), msg,
        h('label', { class: 'check' }, askCov, ' Ask for a coverage report too (grades, a verdict, what works and what doesn’t)')),
      buttons: [{ label: 'Cancel', value: false }, { label: 'Download review copy', value: true, primary: true }],
    });
    if (!ok) return;
    const d = scripts.find((x) => x.id === which.value);
    let css = '';
    try { css = await (await fetch('css/script.css')).text(); } catch (e) { /* the copy still works with the fallback font */ }
    const data = {
      app: 'scriptdesk-review', version: 1, docId: d.id, docName: d.name, project: state.project.title, scriptType: d.scriptType,
      created: new Date().toISOString(), message: msg.value.trim(), sceneNumbers: !!state.project.settings.sceneNumbers,
      coverage: askCov.checked ? { areas: SD.COVERAGE.AREAS, grades: SD.COVERAGE.GRADES, verdicts: SD.COVERAGE.VERDICTS } : null,
      titlePage: d.titlePage, elements: d.elements.map((e) => Object.assign({ id: e.id, type: e.type, text: e.text }, e.fmt ? { fmt: e.fmt } : null, e.dual ? { dual: true } : null)),
    };
    download(safeName((d.titlePage.title || d.name) + ' - review copy') + '.html', SD.reviewCopyHTML(data, css), 'text/html;charset=utf-8');
    toast('Review copy downloaded. Send it to your reader.');
  }

  async function importReview(data, fileName) {
    const docs = state.project.documents.filter((x) => x.kind === 'script');
    const d = docs.find((x) => x.id === data.docId) || docs.find((x) => x.name === data.docName);
    if (!d) { modal({ title: 'Which script?', body: `These comments are for “${data.docName}”, which is not in the project you have open. Open that project first, then drop the comments file again.` }); return; }
    syncEditor();
    const known = new Set(d.elements.flatMap((e) => (e.comments || []).map((c) => c.id)));
    let added = 0, moved = 0;
    for (const c of data.comments || []) {
      if (!c || !c.text || known.has(c.id)) continue;
      let el = d.elements.find((e) => e.id === c.elId);
      let note = '';
      if (!el) { el = d.elements[0]; moved++; note = ' (on a line that has since been deleted)'; }
      if (editor.doc === d && !state.editorStale && !added) editor.pushUndo(editor.snapshot());
      (el.comments = el.comments || []).push({ id: c.id || SD.uid(), text: String(c.text) + note, quote: note ? '' : c.quote || '', start: +c.start || 0, end: +c.end || 0, created: c.created || new Date().toISOString(), done: false, author: data.reviewer || 'Reader' });
      added++;
    }
    const cov = data.coverage && SD.feedback.addCoverage(d, data.coverage, data.reviewer);
    if (editor.doc === d) { state.editorStale = true; }
    markDirty();
    state.docId = d.id; state.view = 'feedback';
    renderDocList(); renderView();
    toast(added || cov ? (added ? `Added ${added} comment${added === 1 ? '' : 's'}` : 'Added') + (cov ? (added ? ' and a coverage report' : ' a coverage report') : '') + ` from ${data.reviewer || 'your reader'} to “${d.name}”.` + (moved ? ` ${moved} were on lines you deleted; they are on the first line.` : '') : 'These comments were already added.');
  }

  // =====================================================================
  // dual dialogue
  // =====================================================================
  function toggleDual() {
    const d = currentDoc();
    if (!d || d.kind !== 'script' || state.view !== 'script') return;
    const info = editor.selectionInfo();
    if (!info) { toast('Put the cursor in the second speech.'); return; }
    editor.sync();
    let i = d.elements.findIndex((e) => e.id === info.block.dataset.id);
    while (i > 0 && SD.SPEECH_TYPES.has(d.elements[i].type)) i--;
    const cue = d.elements[i];
    if (!cue || cue.type !== 'character') { toast('Put the cursor in a speech (its character name or dialogue).'); return; }
    if (!cue.dual && !SD.canBeDual(d.elements, i)) { toast('Dual dialogue needs another speech right before this one.'); return; }
    editor.pushUndo(editor.snapshot());
    if (cue.dual) delete cue.dual; else cue.dual = true;
    editor.refreshMarks();
    editor.refreshState();
    markDirty();
    renderStatusSoon();
    toast(cue.dual ? 'Dual dialogue: printed side by side with the speech before.' : 'No longer dual dialogue.');
  }

  // =====================================================================
  // scene temperature, read time and screen time
  // =====================================================================
  const TEMP_WORDS = ['Still', 'Calm', 'Quiet', 'Easy', 'Uneasy', 'Rising', 'Tense', 'Charged', 'Gripping', 'Explosive', 'Peak'];
  const fmtTime = (sec) => { sec = Math.round(sec || 0); return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'); };
  const estSeconds = (sc) => (sc.lines / SD.LINES_PER_PAGE) * 60;
  // best guess of how long a scene plays: stopwatch, else table read, else one page a minute
  const sceneSeconds = (sc) => (sc.el.timing && sc.el.timing.manual) || (sc.el.timing && sc.el.timing.read) || estSeconds(sc);
  const runtimeOf = (d) => SD.getScenes(d).reduce((n, sc) => n + sceneSeconds(sc), 0);

  function timeRead(item, ms) {
    const sc = reader.sceneOf && reader.sceneOf.get(item.id);
    if (!sc) return;
    reader.ms.set(sc.id, (reader.ms.get(sc.id) || 0) + ms);
    // a scene counts once every line of it was read, from its start
    if (reader.lastOf.get(sc.id) !== reader.at || reader.from > sc.start) return;
    const d = state.project.documents.find((x) => x.id === reader.docId);
    const el = d && d.elements.find((e) => e.id === sc.id);
    if (!el) return;
    el.timing = Object.assign({}, el.timing, { read: Math.round((reader.ms.get(sc.id) / 1000) * (readSettings().rate || 1)) });
    editor.refreshState();
    markDirty();
    if (state.sceneId === sc.id) renderInspector();
  }

  const stopwatch = { sceneId: null, started: 0, handle: null };
  function sceneTempSection(d, sc) {
    const e = sc.el;
    const touched = () => { editor.refreshState(); markDirty(); };
    const t = e.timing || {};
    const label = h('span', { class: 'temp-word' }, e.temp == null ? 'not set' : `${e.temp} · ${TEMP_WORDS[e.temp]}`);
    const swOut = h('span', { class: 'sw-out' }, stopwatch.sceneId === sc.id ? fmtTime((Date.now() - stopwatch.started) / 1000) : '');
    const swBtn = h('button', {
      class: 'btn small' + (stopwatch.sceneId === sc.id ? ' primary' : ''), onclick: () => {
        if (stopwatch.sceneId === sc.id) {
          clearInterval(stopwatch.handle);
          e.timing = Object.assign({}, e.timing, { manual: Math.round((Date.now() - stopwatch.started) / 1000) });
          stopwatch.sceneId = null;
          touched(); renderInspector();
          toast('Timed scene ' + sc.number + ': ' + fmtTime(e.timing.manual));
        } else {
          clearInterval(stopwatch.handle);
          stopwatch.sceneId = sc.id; stopwatch.started = Date.now();
          stopwatch.handle = setInterval(() => { const o = $('#inspector .sw-out'); if (o && stopwatch.sceneId) o.textContent = fmtTime((Date.now() - stopwatch.started) / 1000); }, 500);
          renderInspector();
        }
      },
    }, stopwatch.sceneId === sc.id ? '■ Stop' : '⏱ Time it');
    return h('div', { class: 'ins-section' },
      h('label', { class: 'lbl' }, 'Temperature'),
      h('div', { class: 'temp-row' },
        h('span', { class: 'muted small' }, 'calm'),
        h('input', { type: 'range', min: 0, max: 10, step: 1, value: e.temp == null ? 5 : e.temp, class: 'temp-range' + (e.temp == null ? ' unset' : ''), style: `--t:${e.temp == null ? 5 : e.temp}`, 'aria-label': 'Scene temperature', oninput: (ev) => { e.temp = +ev.target.value; ev.target.classList.remove('unset'); ev.target.style.setProperty('--t', e.temp); label.textContent = `${e.temp} · ${TEMP_WORDS[e.temp]}`; touched(); } }),
        h('span', { class: 'muted small' }, 'intense')),
      h('div', { class: 'temp-foot' }, label, e.temp != null ? h('button', { class: 'linklike small', onclick: () => { delete e.temp; touched(); renderInspector(); } }, 'clear') : null),
      h('label', { class: 'lbl' }, 'Screen time'),
      h('div', { class: 'time-grid' },
        h('span', {}, 'Estimate'), h('strong', {}, fmtTime(estSeconds(sc))), h('span', { class: 'muted small' }, '1 page ≈ 1 minute'),
        h('span', {}, 'Table read'), h('strong', {}, t.read ? fmtTime(t.read) : '—'), h('span', { class: 'muted small' }, t.read ? 'from 🔊 Table read' : 'read the whole scene aloud'),
        h('span', {}, 'Stopwatch'), h('strong', {}, t.manual ? fmtTime(t.manual) : '—'), h('span', {}, swBtn, ' ', swOut, t.manual && stopwatch.sceneId !== sc.id ? h('button', { class: 'linklike small', onclick: () => { delete e.timing.manual; touched(); renderInspector(); } }, 'clear') : null)),
      h('p', { class: 'muted small' }, 'Time a rehearsal or read it yourself with the stopwatch. The best timing is used for the running time in Reports → Health.'));
  }

  // charts for the health report: the tension curve and the timings
  function tensionAndTime(d, H) {
    const out = [];
    const temps = H.per.filter((x) => x.scene.el.temp != null);
    const n = H.scenes.length, L = 36, bw = n <= 12 ? 40 : n <= 40 ? 20 : 12, W = L + n * bw + 20, CH = 140;
    const x = (i) => L + i * bw + bw / 2, y = (t) => CH - (t / 10) * (CH - 14);
    if (temps.length >= 2) {
      const svg = svgEl('svg', { viewBox: `0 0 ${W} ${CH + 20}`, width: W, height: CH + 20, class: 'hchart', role: 'img', 'aria-label': 'Scene temperature across the script' });
      [0, 5, 10].forEach((v) => svg.append(svgEl('line', { x1: L, x2: W - 20, y1: y(v), y2: y(v), class: 'hgrid' }), svgEl('text', { x: 2, y: y(v) + 3, class: 'haxis' }, v === 0 ? 'calm' : v === 10 ? 'intense' : '5')));
      const pts = temps.map((t) => [x(H.per.indexOf(t)), y(t.scene.el.temp)]);
      svg.append(svgEl('path', { d: `M${pts[0][0]},${CH} ` + pts.map((p) => `L${p[0]},${p[1]}`).join(' ') + ` L${pts[pts.length - 1][0]},${CH} Z`, class: 'harea s1' }));
      svg.append(svgEl('polyline', { points: pts.map((p) => p.join(',')).join(' '), class: 'hline s1' }));
      temps.forEach((t, k) => {
        const g = svgEl('g', {}, svgEl('circle', { cx: pts[k][0], cy: pts[k][1], r: 5, class: 'hdot s1' }), svgEl('rect', { x: pts[k][0] - bw / 2, y: 0, width: bw, height: CH, class: 'hhit' }));
        hoverable(g, `<b>Scene ${t.scene.number}</b><br>${esc(t.scene.el.text.toUpperCase())}<br>Temperature ${t.scene.el.temp} · ${TEMP_WORDS[t.scene.el.temp]}`);
        g.addEventListener('click', () => goToScene(t.scene.id));
        svg.append(g);
      });
      out.push(chartCard('Tension curve', 'The temperature you gave each scene (scene panel → Temperature). Most stories climb with dips to breathe; a long flat stretch can feel slow.', svg));
    } else out.push(h('section', { class: 'chart-card' }, h('h3', {}, 'Tension curve'), h('p', { class: 'muted small' }, 'Give scenes a temperature (calm to intense) in the scene panel next to the script, and their curve appears here.')));
    // timing
    const measured = H.per.filter((p) => p.scene.el.timing && (p.scene.el.timing.read || p.scene.el.timing.manual));
    const total = H.scenes.reduce((n2, sc) => n2 + sceneSeconds(sc), 0);
    const est = H.scenes.reduce((n2, sc) => n2 + estSeconds(sc), 0);
    const card = h('section', { class: 'chart-card' }, h('h3', {}, 'Running time'),
      h('p', { class: 'muted small' }, `About ${fmtTime(total)} (minutes:seconds)` + (measured.length ? ` — ${measured.length} of ${n} scenes timed, the others estimated. The page estimate alone says ${fmtTime(est)}.` : ` — estimated at one page a minute. Time scenes with 🔊 Table read or the stopwatch in the scene panel to make it real.`)));
    if (measured.length) {
      const mx = Math.max(...H.scenes.map((sc) => Math.max(estSeconds(sc), (sc.el.timing && (sc.el.timing.manual || sc.el.timing.read)) || 0)), 1);
      const yy = (v) => CH - (v / mx) * (CH - 10);
      const svg = svgEl('svg', { viewBox: `0 0 ${W} ${CH + 20}`, width: W, height: CH + 20, class: 'hchart', role: 'img', 'aria-label': 'Estimated and measured time per scene' });
      H.per.forEach((p, i) => {
        const sc = p.scene, m = sc.el.timing && (sc.el.timing.manual || sc.el.timing.read), e2 = estSeconds(sc), half = Math.max(2, bw / 2 - 2);
        const g = svgEl('g', {}, svgEl('path', { d: barPath(L + i * bw + 1, yy(e2), half, CH - yy(e2)), class: 'hbar s1' }));
        if (m) g.append(svgEl('path', { d: barPath(L + i * bw + 3 + half, yy(m), half, CH - yy(m)), class: 'hbar s2' }));
        g.append(svgEl('rect', { x: L + i * bw, y: 0, width: bw, height: CH, class: 'hhit' }));
        hoverable(g, `<b>Scene ${sc.number}</b><br><span class="tip-key s1"></span>Estimate ${fmtTime(e2)}<br><span class="tip-key s2"></span>${m ? (sc.el.timing.manual ? 'Stopwatch ' : 'Table read ') + fmtTime(m) : 'Not timed yet'}`);
        g.addEventListener('click', () => goToScene(sc.id));
        svg.append(g);
      });
      svg.append(svgEl('line', { x1: L, x2: W - 20, y1: CH, y2: CH, class: 'hbase' }));
      card.append(h('div', { class: 'legend' }, h('span', {}, h('i', { class: 'key s1' }), 'Estimate (pages)'), h('span', {}, h('i', { class: 'key s2' }), 'Measured (read or stopwatch)')), h('div', { class: 'chart-scroll' }, svg));
    }
    out.push(card);
    return out;
  }

  // =====================================================================
  // pacing: how the story moves — screen time, talk against action, energy, slow stretches, acts
  // =====================================================================
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const placeOf = (sc) => (sc.el.text || '').toUpperCase().replace(/\s*[-–—]+\s*[^-–—]*$/, '').trim();
  function pacingData(d) {
    const H = healthData(d);
    if (!H.scenes.length) return null;
    const rows = H.per.map((p) => {
      const sc = p.scene, secs = Math.max(1, sceneSeconds(sc));
      const words = p.dw + p.aw;
      const talk = words ? p.dw / words : 0;
      const perSpeech = p.speeches ? p.dw / p.speeches : 0;
      // density: short scenes, quick back-and-forth and short speeches play fast
      const quick = clamp01(1 - (secs - 30) / 210);
      const exchange = clamp01((p.speeches / (secs / 60)) / 10);
      const brief = p.speeches ? clamp01(1 - (perSpeech - 8) / 32) : 0.5;
      const density = (0.45 * quick + 0.3 * exchange + 0.25 * brief) * 10;
      const temp = sc.el.temp;
      const energy = temp != null ? 0.65 * temp + 0.35 * density : density;
      let notes = 0;
      for (let i = sc.start; i < sc.end; i++) notes += ((d.elements[i] && d.elements[i].comments) || []).filter((c) => !c.done).length;
      return { sc, secs, words, talk, density, temp, energy, notes, speakers: [...p.who.keys()].sort().join('|'), place: placeOf(sc), start: 0 };
    });
    let t = 0;
    rows.forEach((r) => { r.start = t; t += r.secs; });
    const total = t;
    // smoothed energy (1-2-1) for the curve
    rows.forEach((r, i) => { const a = rows[i - 1] || r, b = rows[i + 1] || r; r.smooth = (a.energy + 2 * r.energy + b.energy) / 4; });
    const avgE = rows.reduce((n, r) => n + r.energy * r.secs, 0) / total;

    // acts: ACT lines in the script, else the breaks set here, else a guess at 25 % and 75 %
    const scenes = H.scenes;
    let acts, actSource;
    const actEls = d.elements.map((e, i) => (e.type === 'act' ? i : -1)).filter((i) => i >= 0);
    if (actEls.length) {
      const starts = actEls.map((i) => scenes.findIndex((s) => s.start > i)).filter((k) => k > 0);
      const cuts = [0, ...new Set(starts)].sort((a, b) => a - b);
      const nameAt = (k, j) => { const i = actEls.filter((x) => x < scenes[k].start).pop(); return (i != null && d.elements[i].text.trim()) || 'Act ' + (j + 1); };
      acts = cuts.map((k, j) => ({ from: k, to: (cuts[j + 1] || rows.length) - 1, name: nameAt(k, j) }));
      actSource = 'script';
    } else {
      d.pacing = d.pacing || {};
      const at = (frac) => { const k = rows.findIndex((r) => r.start + r.secs / 2 >= total * frac); return Math.max(1, k < 0 ? rows.length - 1 : k); };
      let a2 = scenes.findIndex((s) => s.id === d.pacing.act2), a3 = scenes.findIndex((s) => s.id === d.pacing.act3);
      actSource = a2 > 0 && a3 > a2 ? 'set' : 'guess';
      if (actSource === 'guess') { a2 = at(0.25); a3 = Math.max(a2 + 1, at(0.75)); }
      acts = rows.length < 3 ? [{ from: 0, to: rows.length - 1, name: 'Whole script' }]
        : [{ from: 0, to: a2 - 1, name: 'Act 1' }, { from: a2, to: Math.min(a3, rows.length) - 1, name: 'Act 2' }, { from: Math.min(a3, rows.length - 1), to: rows.length - 1, name: 'Act 3' }].filter((a) => a.to >= a.from);
    }
    for (const a of acts) {
      const rs = rows.slice(a.from, a.to + 1);
      a.secs = rs.reduce((n, r) => n + r.secs, 0);
      a.scenes = rs.length;
      a.talk = rs.reduce((n, r) => n + r.talk * r.words, 0) / Math.max(1, rs.reduce((n, r) => n + r.words, 0));
      a.energy = rs.reduce((n, r) => n + r.energy * r.secs, 0) / Math.max(1, a.secs);
      a.start = rs.length ? rs[0].start : 0;
    }

    // beats from beat boards linked to this script
    const beats = [];
    for (const bb of state.project.documents.filter((x) => x.kind === 'beatboard' && x.sourceId === d.id)) {
      for (const b of bb.beats || []) {
        const ks = (b.cards || []).map((c) => rows.findIndex((r) => r.sc.id === c.sceneId)).filter((k) => k >= 0);
        if (ks.length) beats.push({ title: b.title || 'Beat', k: Math.min(...ks), ks, pct: b.pct });
      }
    }
    beats.sort((a, b) => a.k - b.k);

    // where it may slow down
    const flags = [];
    const runs = (test, min) => {
      const out = []; let from = -1;
      rows.forEach((r, i) => {
        if (test(r, i)) { if (from < 0) from = i; } else { if (from >= 0 && i - from >= min) out.push([from, i - 1]); from = -1; }
      });
      if (from >= 0 && rows.length - from >= min) out.push([from, rows.length - 1]);
      return out;
    };
    const span = ([a, b]) => rows.slice(a, b + 1).reduce((n, r) => n + r.secs, 0);
    const label = ([a, b]) => `Scenes ${rows[a].sc.number}–${rows[b].sc.number}`;
    const low = Math.min(avgE - 1, 4.5);
    for (const r of runs((x) => x.energy < low, 3)) flags.push({ kind: 'slow', range: r, icon: '🐢', text: `${label(r)}: ${r[1] - r[0] + 1} low-energy scenes in a row (${fmtTime(span(r))}).` });
    for (const r of runs((x) => x.words > 20 && x.talk >= 0.8, 3)) flags.push({ kind: 'talk', range: r, icon: '💬', text: `${label(r)}: mostly talk, ${r[1] - r[0] + 1} scenes in a row with little action.` });
    for (const r of runs((x) => x.secs >= 180, 3)) flags.push({ kind: 'long', range: r, icon: '⏳', text: `${label(r)}: ${r[1] - r[0] + 1} long scenes in a row (over 3 minutes each).` });
    for (const r of runs((x, i) => i > 0 && x.place && x.place === rows[i - 1].place, 2)) flags.push({ kind: 'same', range: [r[0] - 1, r[1]], icon: '🔁', text: `${label([r[0] - 1, r[1]])}: ${r[1] - r[0] + 2} scenes in a row at ${rows[r[0]].place.toLowerCase()}.` });
    for (const r of runs((x, i) => i > 0 && x.speakers && x.speakers.includes('|') && x.speakers === rows[i - 1].speakers, 2)) flags.push({ kind: 'same', range: [r[0] - 1, r[1]], icon: '🔁', text: `${label([r[0] - 1, r[1]])}: the same people talk in ${r[1] - r[0] + 2} scenes in a row (${rows[r[0]].speakers.split('|').join(', ')}).` });
    if (acts.length === 3 && actSource !== 'script') {
      const [a1, a2, a3] = acts.map((a) => a.secs / total);
      if (a1 > 0.33) flags.push({ kind: 'act', range: [acts[0].from, acts[0].to], icon: '📐', text: `Act 1 takes ${Math.round(a1 * 100)}% of the running time; a quarter is usual, so the story may take long to start.` });
      if (a2 > 0.6) flags.push({ kind: 'act', range: [acts[1].from, acts[1].to], icon: '📐', text: `Act 2 takes ${Math.round(a2 * 100)}%; around half is usual — look for a stretch to cut or a midpoint to lift it.` });
      if (a3 < 0.12 && rows.length > 6) flags.push({ kind: 'act', range: [acts[2].from, acts[2].to], icon: '📐', text: `Act 3 is only ${Math.round(a3 * 100)}% of the running time; the ending may feel rushed.` });
    }
    // big beats that do not land on a peak
    const sortedE = rows.map((r) => r.energy).sort((a, b) => b - a);
    const top = sortedE[Math.max(0, Math.floor(rows.length * 0.3) - 1)];
    for (const b of beats.filter((x) => /midpoint|climax|finale|ordeal|all is lost|resurrection|crisis/i.test(x.title))) {
      const best = Math.max(...b.ks.map((k) => rows[k].energy));
      if (rows.length >= 6 && best < top) flags.push({ kind: 'beat', range: [b.k, b.k], icon: '🎯', text: `“${b.title}” (scene ${rows[b.k].sc.number}) is not one of the most intense moments — does it hit hard enough?` });
    }
    // reader notes that pile up in a slow stretch
    const allNotes = rows.reduce((n, r) => n + r.notes, 0);
    for (const f of flags.filter((x) => x.kind === 'slow' || x.kind === 'talk')) {
      const n = rows.slice(f.range[0], f.range[1] + 1).reduce((m, r) => m + r.notes, 0);
      const share = span(f.range) / total;
      if (n >= 2 && n / Math.max(1, allNotes) > share * 1.5) f.notes = n;
    }
    return { H, rows, total, avgE, acts, actSource, beats, flags };
  }

  function pacingReport(d) {
    const P = pacingData(d);
    const wrap = h('div', { class: 'health viz-root pacing' });
    if (!P) { wrap.append(h('p', { class: 'muted' }, 'Add scenes to see how the story moves.')); return wrap; }
    const { rows, total, avgE, acts, beats, flags } = P;
    const timed = rows.filter((r) => r.sc.el.timing && (r.sc.el.timing.manual || r.sc.el.timing.read)).length;
    const withTemp = rows.filter((r) => r.temp != null).length;
    const talkAll = rows.reduce((n, r) => n + r.talk * r.words, 0) / Math.max(1, rows.reduce((n, r) => n + r.words, 0));
    const tile = (v, l, sub) => h('div', { class: 'stat' }, h('div', { class: 'stat-v' }, v), h('div', { class: 'stat-l' }, l), sub ? h('div', { class: 'stat-sub' }, sub) : null);
    wrap.append(h('div', { class: 'health-tiles' },
      tile(fmtTime(total), 'Running time', timed ? `${timed} of ${rows.length} scenes timed` : 'estimated, a page a minute'),
      tile(fmtTime(total / rows.length), 'Average scene'),
      tile(Math.round(talkAll * 100) + '%', 'Talk', Math.round((1 - talkAll) * 100) + '% action'),
      tile(avgE.toFixed(1), 'Average energy', withTemp ? `${withTemp} scenes with a temperature` : 'from length and dialogue only'),
      tile(flags.length || '✓', flags.length === 1 ? 'Thing to look at' : 'Things to look at', flags.length ? '' : 'Nothing stands out')));

    // the big chart: x is screen time
    const W = Math.max(720, Math.min(2000, rows.length * 18)), L = 40, R = 16, TOP = beats.length ? 34 : 10, CH = 150, STRIP = 30;
    const yS = TOP + CH + 8, yN = yS + STRIP + 12, Ht = yN + 26;
    const x = (t) => L + (t / total) * (W - L - R);
    const y = (e) => TOP + CH - (Math.max(0, Math.min(10, e)) / 10) * (CH - 6);
    const svg = svgEl('svg', { viewBox: `0 0 ${W} ${Ht}`, width: W, height: Ht, class: 'hchart pace-chart', role: 'img', 'aria-label': 'Energy, screen time and dialogue of each scene' });
    // slow stretches behind everything
    for (const f of flags.filter((z) => z.kind === 'slow' || z.kind === 'talk' || z.kind === 'long')) {
      const a = rows[f.range[0]], b = rows[f.range[1]];
      svg.append(svgEl('rect', { x: x(a.start), y: TOP, width: Math.max(2, x(b.start + b.secs) - x(a.start)), height: CH + 8 + STRIP, class: 'pace-sag ' + f.kind }));
    }
    [0, 5, 10].forEach((v) => svg.append(svgEl('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: 'hgrid' }), svgEl('text', { x: 2, y: y(v) + 3, class: 'haxis' }, v === 0 ? 'calm' : v === 10 ? 'intense' : '5')));
    svg.append(svgEl('line', { x1: L, x2: W - R, y1: y(avgE), y2: y(avgE), class: 'havg' }));
    // energy curve
    const pts = rows.map((r) => [x(r.start + r.secs / 2), y(r.smooth)]);
    if (pts.length > 1) {
      svg.append(svgEl('path', { d: `M${pts[0][0]},${y(0)} ` + pts.map((p) => `L${p[0]},${p[1]}`).join(' ') + ` L${pts[pts.length - 1][0]},${y(0)} Z`, class: 'harea s1' }));
      svg.append(svgEl('polyline', { points: pts.map((p) => p.join(',')).join(' '), class: 'hline s1' }));
    }
    rows.forEach((r) => { if (r.temp != null) svg.append(svgEl('circle', { cx: x(r.start + r.secs / 2), cy: y(r.energy), r: 3, class: 'hdot s1' })); });
    // act breaks
    acts.forEach((a, j) => {
      if (j) svg.append(svgEl('line', { x1: x(a.start), x2: x(a.start), y1: TOP - 4, y2: yS + STRIP + 4, class: 'pace-act' }));
      svg.append(svgEl('text', { x: x(a.start) + 4, y: TOP + 10, class: 'haxis pace-actlabel' }, a.name));
    });
    // beats along the top
    beats.forEach((b, j) => {
      const bx = x(rows[b.k].start);
      svg.append(svgEl('line', { x1: bx, x2: bx, y1: j % 2 ? 16 : 6, y2: TOP + CH, class: 'pace-beat' }));
      const g = svgEl('g', {}, svgEl('circle', { cx: bx, cy: j % 2 ? 16 : 6, r: 3.5, class: 'pace-beatdot' }), svgEl('text', { x: bx + 6, y: (j % 2 ? 16 : 6) + 3.5, class: 'haxis pace-beatlabel' }, b.title));
      hoverable(g, `<b>${esc(b.title)}</b><br>Scene ${rows[b.k].sc.number} · at ${fmtTime(rows[b.k].start)} (${Math.round((rows[b.k].start / total) * 100)}%)` + (b.pct != null && b.pct !== '' ? `<br>Usually around ${b.pct}%` : ''));
      svg.append(g);
    });
    // scene strip: width is screen time, split into talk and action; reader notes underneath
    rows.forEach((r) => {
      const x0 = x(r.start), w = Math.max(1, x(r.start + r.secs) - x0), tw = w * r.talk;
      const g = svgEl('g', {},
        svgEl('rect', { x: x0 + 0.5, y: yS, width: Math.max(0.5, w - 1), height: STRIP, class: 'pace-act-part' }),
        tw >= 0.5 ? svgEl('rect', { x: x0 + 0.5, y: yS, width: Math.max(0.5, Math.min(tw, w - 1)), height: STRIP, class: 'pace-talk' }) : '');
      if (r.notes) g.append(svgEl('circle', { cx: x0 + w / 2, cy: yN, r: Math.min(7, 2.5 + r.notes), class: 'pace-note' }));
      g.append(svgEl('rect', { x: x0, y: TOP, width: w, height: yN + 8 - TOP, class: 'hhit' }));
      hoverable(g, `<b>Scene ${r.sc.number}</b><br>${esc((r.sc.el.text || 'Untitled').toUpperCase())}<br>${fmtTime(r.secs)} · ${Math.round(r.talk * 100)}% talk<br>Energy ${r.energy.toFixed(1)}` + (r.temp != null ? ` (temperature ${r.temp} · ${TEMP_WORDS[r.temp]})` : '') + (r.notes ? `<br>${r.notes} open note${r.notes === 1 ? '' : 's'}` : ''));
      g.addEventListener('click', () => goToScene(r.sc.id));
      svg.append(g);
    });
    // time axis
    const step = total > 5400 ? 900 : total > 1800 ? 600 : total > 600 ? 300 : total > 180 ? 60 : 30;
    for (let t = 0; t <= total; t += step) svg.append(svgEl('text', { x: x(t), y: Ht - 2, class: 'haxis mid' }, Math.round(t / 60) + (t ? '' : ' min')));
    wrap.append(chartCard('How the story moves',
      'Left to right is screen time, so a long scene takes up more room. The line is the energy of each scene; the strip below is each scene split into talk (blue) and action (orange); dots are open reader notes. Shaded stretches may feel slow. Click a scene to go to it.',
      svg,
      h('div', { class: 'legend' },
        h('span', {}, h('i', { class: 'key s1' }), 'Energy / talk'), h('span', {}, h('i', { class: 'key s2' }), 'Action'),
        h('span', {}, h('i', { class: 'key pace-k-sag' }), 'May feel slow'),
        beats.length ? h('span', {}, h('i', { class: 'key pace-k-beat' }), 'Beats from the beat board') : null,
        h('span', {}, h('i', { class: 'key pace-k-note' }), 'Reader notes'))));

    // what to look at
    wrap.append(h('section', { class: 'chart-card' }, h('h3', {}, 'Where it may slow down'),
      flags.length
        ? h('ul', { class: 'pace-flags' }, flags.map((f) => h('li', {},
          h('button', { class: 'linklike', onclick: () => goToScene(rows[f.range[0]].sc.id) }, f.icon + ' ' + f.text),
          f.notes ? h('span', { class: 'pace-noted' }, ` Readers left ${f.notes} notes here too.`) : null)))
        : h('p', { class: 'muted small' }, 'Nothing stands out: no long runs of slow, talky or similar scenes.'),
      h('p', { class: 'muted small' }, 'These are hints, not rules: a slow stretch can be exactly what the story needs after a peak.')));

    // acts side by side
    const ideal = acts.length === 3 ? [25, 50, 25] : null;
    const scenesAll = P.H.scenes;
    const actSel = (key, from) => h('select', {
      class: 'small', onchange: (e) => {
        d.pacing = d.pacing || {};
        d.pacing.act2 = d.pacing.act2 || scenesAll[acts[1].from].id; d.pacing.act3 = d.pacing.act3 || scenesAll[acts[2].from].id;
        d.pacing[key] = e.target.value;
        const i2 = scenesAll.findIndex((s) => s.id === d.pacing.act2), i3 = scenesAll.findIndex((s) => s.id === d.pacing.act3);
        if (i3 <= i2) { toast('Act 3 has to start after act 2.'); if (key === 'act2') d.pacing.act3 = (scenesAll[i2 + 1] || scenesAll[i2]).id; else d.pacing.act2 = scenesAll[Math.max(1, i3 - 1)].id; }
        markDirty(); renderView();
      },
    }, scenesAll.slice(1).map((s) => h('option', { value: s.id, selected: s.id === scenesAll[from].id }, `Scene ${s.number}. ${(s.el.text || '').toUpperCase().slice(0, 40)}`)));
    wrap.append(h('section', { class: 'chart-card' }, h('h3', {}, 'The acts side by side'),
      h('p', { class: 'muted small' }, P.actSource === 'script' ? 'From the ACT lines in the script.' : P.actSource === 'set' ? 'Act breaks as you set them below.' : 'There are no ACT lines in the script, so the breaks are guessed at a quarter and three quarters of the running time. Set them below.'),
      h('div', { class: 'pace-acts' }, acts.map((a) => h('div', { class: 'pace-actbar', style: `flex:${Math.max(0.02, a.secs / total)}`, title: `${a.name}: ${fmtTime(a.secs)}` }, h('span', {}, a.name)))),
      h('table', { class: 'report' },
        h('thead', {}, h('tr', {}, ['', 'Scenes', 'Screen time', 'Share', ideal ? 'Usual' : null, 'Average scene', 'Talk', 'Energy'].filter((v) => v !== null).map((t) => h('th', {}, t)))),
        h('tbody', {}, acts.map((a, j) => h('tr', {},
          h('td', {}, h('strong', {}, a.name)), h('td', {}, a.scenes), h('td', {}, fmtTime(a.secs)), h('td', {}, Math.round((a.secs / total) * 100) + '%'),
          ideal ? h('td', { class: 'muted' }, '~' + ideal[j] + '%') : null,
          h('td', {}, fmtTime(a.secs / Math.max(1, a.scenes))), h('td', {}, Math.round(a.talk * 100) + '%'), h('td', {}, a.energy.toFixed(1)))))),
      P.actSource !== 'script' && acts.length === 3 ? h('div', { class: 'pace-actset' },
        h('label', {}, 'Act 2 starts at ', actSel('act2', acts[1].from)),
        h('label', {}, 'Act 3 starts at ', actSel('act3', acts[2].from)),
        P.actSource === 'set' ? h('button', { class: 'linklike small', onclick: () => { delete d.pacing.act2; delete d.pacing.act3; markDirty(); renderView(); } }, 'guess again') : null) : null));

    wrap.append(h('p', { class: 'muted small' }, 'Energy mixes the temperature you gave a scene (scene panel → Temperature) with how quickly it plays: short scenes, quick back-and-forth and short speeches feel faster. Screen time comes from the stopwatch or the table read, otherwise a page a minute. Scenes without a temperature get only the second part, so set temperatures to make the line yours.'));
    return wrap;
  }

  // =====================================================================
  // voice check: one character's lines in a row, and their habits
  // =====================================================================
  const STOP = new Set('the a an and or but if then so to of in on at for with from by as is are was were be been am i you he she it we they me him her us them my your his its our their this that these those there here what who do does did not no yes just oh well um uh hey ok okay can will would could should have has had get got go going gonna know like all up out about into over than too very really now one'.split(' '));
  function linesOf(name) {
    const out = [];
    for (const d of state.project.documents) {
      if (d.kind !== 'script') continue;
      const scenes = SD.getScenes(d);
      let sp = null, paren = '';
      d.elements.forEach((e, i) => {
        if (e.type === 'character') { sp = SD.charName(e.text); paren = ''; }
        else if (e.type === 'parenthetical') paren = e.text;
        else if (e.type === 'dialogue' && sp === name && e.text.trim()) { let sc = null; for (const x of scenes) if (x.start <= i) sc = x; out.push({ d, e, sc, paren, text: e.text }); }
        else if (!SD.SPEECH_TYPES.has(e.type)) sp = null;
      });
    }
    return out;
  }
  function voiceStats(lines) {
    const words = lines.flatMap((l) => (l.text.toLowerCase().match(/[\p{L}\p{N}'’]+/gu) || []));
    const freq = new Map();
    for (const w of words) if (!STOP.has(w) && w.length > 2) freq.set(w, (freq.get(w) || 0) + 1);
    const grams = new Map();
    for (const l of lines) {
      const ws = l.text.toLowerCase().match(/[\p{L}\p{N}'’]+/gu) || [];
      for (let n = 2; n <= 3; n++) for (let i = 0; i + n <= ws.length; i++) { const g = ws.slice(i, i + n).join(' '); if (ws.slice(i, i + n).every((w) => STOP.has(w))) continue; grams.set(g, (grams.get(g) || 0) + 1); }
    }
    const count = (re) => lines.filter((l) => re.test(l.text.trim())).length;
    return {
      lines: lines.length, words: words.length, avg: lines.length ? words.length / lines.length : 0,
      unique: new Set(words).size, longest: lines.reduce((a, b) => (b.text.length > (a ? a.text.length : 0) ? b : a), null),
      questions: count(/\?["”’)]*$/), exclaims: count(/!["”’)]*$/), trails: count(/(\.\.\.|…|—|--)["”’)]*$/),
      top: [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12), phrases: [...grams.entries()].filter((x) => x[1] > 1).sort((a, b) => b[1] - a[1]).slice(0, 8), freq,
    };
  }
  async function voiceCheck(name, other) {
    syncEditor();
    const names = [...new Set(state.project.documents.filter((d) => d.kind === 'script').flatMap((d) => characterStats(d).filter((c) => c.speeches).map((c) => c.name)))];
    if (!names.length) { toast('No one speaks yet.'); return; }
    name = name && names.includes(name) ? name : names[0];
    const body = h('div', { class: 'vcx' });
    const selA = h('select', { class: 'select' }, names.map((n) => h('option', { value: n, selected: n === name }, n)));
    const selB = h('select', { class: 'select' }, h('option', { value: '' }, '— compare with… —'), names.map((n) => h('option', { value: n, selected: n === other }, n)));
    const filter = h('input', { class: 'input', placeholder: 'Find in their lines…' });
    const column = (n, otherFreq) => {
      const lines = linesOf(n);
      const st = voiceStats(lines);
      const pct = (v) => (st.lines ? Math.round((v / st.lines) * 100) + '%' : '—');
      // words this character uses much more than everyone else
      const all = new Map();
      for (const nn of names) if (nn !== n) for (const [w, c] of voiceStats(linesOf(nn)).freq) all.set(w, (all.get(w) || 0) + c);
      const own = [...st.freq.entries()].filter(([w, c]) => c >= 2 && (all.get(w) || 0) <= c / 3).sort((a, b) => b[1] - a[1]).slice(0, 8);
      const q = filter.value.trim().toLowerCase();
      const shown = q ? lines.filter((l) => l.text.toLowerCase().includes(q)) : lines;
      return h('div', { class: 'vc-colx' },
        h('h3', {}, n),
        h('div', { class: 'health-tiles small' },
          h('div', { class: 'stat' }, h('div', { class: 'stat-v' }, st.lines), h('div', { class: 'stat-l' }, 'speeches')),
          h('div', { class: 'stat' }, h('div', { class: 'stat-v' }, st.avg.toFixed(1)), h('div', { class: 'stat-l' }, 'words a speech')),
          h('div', { class: 'stat' }, h('div', { class: 'stat-v' }, st.words ? Math.round((st.unique / st.words) * 100) + '%' : '—'), h('div', { class: 'stat-l' }, 'different words'))),
        h('p', { class: 'small' }, `Questions ${pct(st.questions)} · exclamations ${pct(st.exclaims)} · trails off ${pct(st.trails)}`),
        st.top.length ? h('p', { class: 'small' }, h('strong', {}, 'Favourite words: '), st.top.map(([w, c]) => `${w} (${c})`).join(', ')) : null,
        st.phrases.length ? h('p', { class: 'small' }, h('strong', {}, 'Repeats: '), st.phrases.map(([g, c]) => `“${g}” ×${c}`).join(', ')) : null,
        own.length ? h('p', { class: 'small' }, h('strong', {}, 'Words only they use: '), own.map(([w]) => w).join(', ')) : null,
        h('ol', { class: 'vc-lines' }, shown.map((l) => h('li', {},
          h('button', { class: 'linklike vc-where', title: 'Go to this line', onclick: () => { const b = document.querySelector('.modal-backdrop:last-child .modal-actions .btn'); if (b) b.click(); state.docId = l.d.id; state.view = 'script'; state.editorStale = true; renderDocList(); renderView(); setTimeout(() => editor.goTo(l.e.id), 30); } }, l.sc ? 'Sc ' + l.sc.number : '—'),
          l.paren ? h('em', { class: 'muted' }, ' ' + l.paren + ' ') : ' ', l.text))));
    };
    const draw = () => body.replaceChildren(
      h('div', { class: 'row-gap' }, selA, selB, filter),
      h('p', { class: 'muted small' }, 'Read the lines in one go: does the character sound like the same person all the way through, and different from the others?'),
      h('div', { class: 'vc-cols' + (selB.value ? ' two' : '') }, column(selA.value), selB.value ? column(selB.value) : null));
    [selA, selB].forEach((x) => x.addEventListener('change', draw));
    filter.addEventListener('input', debounce(draw, 200));
    draw();
    await modal({ title: 'Voice check', wide: true, body, buttons: [{ label: 'Close', value: true, primary: true }] });
  }

  // =====================================================================
  // links everywhere: everything about a catalog item, across the project
  // =====================================================================
  function everywhereSection(c) {
    const p = state.project;
    const upper = (c.name || '').trim().toUpperCase();
    const wordRe = upper ? new RegExp('(?<![\\p{L}\\p{N}_])' + upper.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\p{L}\\p{N}_])', 'iu') : null;
    const rows = [];
    const row = (icon, text, go) => rows.push(h('button', { class: 'appears-scene ew-row', onclick: go }, h('span', { class: 'scene-num' }, icon), text));
    const open = (d, after) => () => { selectDoc(d.id); if (after) setTimeout(after, 60); };
    for (const b of SD.backlinks(p, c)) {
      if (b.type === 'doc') row('🔗', `Linked in the note “${b.doc.name}”`, open(b.doc));
      else if (b.type === 'scene') row('🔗', `Linked in the synopsis of scene ${b.scene.number} (${b.doc.name})`, () => SD.ui.goToScene(b.doc.id, b.scene.id));
      else row('🔗', `Linked from ${b.item.name}`, () => openCatalogItem(b.item.id));
    }
    for (const d of p.documents) {
      if (d.kind === 'relations' && SD.KINDS.relations) {
        const keys = [c.id, 'name:' + upper];
        const mine = d.links.filter((l) => keys.includes(l.a) || keys.includes(l.b));
        for (const l of mine) {
          const otherKey = keys.includes(l.a) ? l.b : l.a;
          const o = p.catalog.find((x) => x.id === otherKey);
          const kind = (SD.REL_KINDS.find((k) => k.id === l.kind) || {});
          const wants = keys.includes(l.a) ? l.wantsAB : l.wantsBA;
          row(kind.icon || '🕸️', `${kind.label || 'Relationship'} with ${o ? o.name : otherKey.replace(/^name:/, '')}${l.label ? ' — ' + l.label : ''}${wants ? ' · wants: ' + wants : ''} (${d.name})`, open(d));
        }
      }
      if (d.kind === 'moodboard' && (d.about || []).includes(c.id)) row('🎨', `Mood board “${d.name}” (${d.cards.length} cards)`, open(d));
      if (d.kind === 'storyline' && d.rows.some((r) => r.charId === c.id || (r.name || '').toUpperCase() === upper)) row('〰️', `A line in the storyline “${d.name}”`, open(d));
      if (d.kind === 'storyboard' && wordRe) {
        const nums = SD.storyboardNumbers(p, d);
        const hits = [];
        for (const sq of d.sequences) sq.shots.forEach((x, i) => { if (wordRe.test([x.caption, x.audio, x.notes].join(' '))) hits.push({ no: nums.get(sq.id) + SD.shotLetters(i), sq, x }); });
        if (hits.length) row('🎞️', `In storyboard shots ${hits.slice(0, 8).map((x) => x.no).join(', ')}${hits.length > 8 ? '…' : ''}`, () => { state.sbSel = { doc: d.id, seq: hits[0].sq.id, shot: hits[0].x.id }; selectDoc(d.id); });
      }
      if (d.kind === 'beatboard' && wordRe) { const n = d.beats.reduce((k, b) => k + b.cards.filter((x) => x.text && wordRe.test(x.text)).length, 0); if (n) row('🧭', `${n} note card${n === 1 ? '' : 's'} on “${d.name}”`, open(d)); }
      if (d.kind === 'schedule' && SD.KINDS.schedule) {
        const script = p.documents.find((x) => x.id === d.sourceId);
        if (!script) continue;
        const scenes = SD.getScenes(script);
        const inScene = (sc) => (c.category === 'character' ? SD.sceneCharacters(script, sc).includes(upper) : c.category === 'location' ? SD.locationMatches(SD.parseSceneHeading(sc.el.text).location, c.name) || (sc.el.items || []).includes(c.id) : (sc.el.items || []).includes(c.id));
        const ids = new Set(scenes.filter(inScene).map((sc) => sc.id));
        const days = d.days.map((x, i) => (x.scenes.some((id) => ids.has(id)) ? 'Day ' + (i + 1) + (x.date ? ' (' + x.date + ')' : '') : null)).filter(Boolean);
        if (days.length) row('📅', `Shoots on ${days.join(', ')}`, open(d));
      }
      if (d.kind === 'locmap' && c.category === 'location') row('🗺️', c.fields.lat ? `On the map “${d.name}”` : `Not on the map “${d.name}” yet — place it there`, open(d));
      if (d.kind === 'budget' && SD.KINDS.budget) {
        const target = c.category === 'character' ? p.catalog.find((x) => x.id === (c.links || {}).playedBy) : c;
        if (target) { const pr = SD.itemPrice(target); row('💶', pr.set ? `Budget: ${pr.price} ${pr.unit}${target !== c ? ' (' + target.name + ')' : ''}` : `No price yet in the budget${target !== c ? ' for ' + target.name : ''}`, open(d)); }
      }
    }
    if (c.category === 'character') {
      for (const d of p.documents) {
        if (d.kind !== 'script') continue;
        const n = d.elements.reduce((k, e) => k + (e.comments || []).filter((x) => !x.done && wordRe && wordRe.test(x.text + ' ' + (x.quote || ''))).length, 0);
        if (n) row('💬', `${n} open comment${n === 1 ? '' : 's'} mention them in “${d.name}”`, () => showAllComments(d));
      }
    }
    return h('details', { class: 'fsection', open: true },
      h('summary', {}, 'Everywhere', rows.length ? h('span', { class: 'fcount' }, rows.length) : null),
      h('div', { class: 'fbody' },
        c.category === 'character' ? h('div', { class: 'row-gap' }, h('button', { class: 'btn small', onclick: () => voiceCheck(upper) }, '🗣 Voice check'), h('button', { class: 'btn small', onclick: () => openSearch(c.name) }, '🔍 Find everywhere')) : h('div', { class: 'row-gap' }, h('button', { class: 'btn small', onclick: () => openSearch(c.name) }, '🔍 Find everywhere')),
        rows.length ? rows : h('p', { class: 'muted small' }, 'Relationships, mood boards, storyboard shots, shoot days, the budget and the map appear here once they mention this.')));
  }

  // Ctrl+click a character cue or a scene heading to open its catalog page
  document.addEventListener('click', (e) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    const b = e.target.closest && e.target.closest('#editor .el');
    if (!b) return;
    const text = b.textContent.trim();
    if (b.dataset.type === 'character') {
      const n = SD.charName(text);
      if (!n) return;
      e.preventDefault();
      const it = SD.findCatalogItem(state.project, 'character', n);
      openCatalogItem(it ? it.id : null, { category: 'character', name: n });
    } else if (b.dataset.type === 'scene') {
      const loc = SD.parseSceneHeading(text).location;
      if (!loc) return;
      e.preventDefault();
      const it = state.project.catalog.find((c) => c.category === 'location' && SD.locationMatches(loc, c.name));
      openCatalogItem(it ? it.id : null, { category: 'location', name: loc });
    }
  });

  // =====================================================================
  // search the whole project
  // =====================================================================
  function searchProject(q) {
    const p = state.project;
    const needle = q.trim().toLowerCase();
    if (needle.length < 2) return [];
    const out = [];
    const hit = (t) => t && String(t).toLowerCase().includes(needle);
    const add = (group, icon, title, text, go) => out.push({ group, icon, title, text: String(text || ''), go });
    syncEditor();
    for (const d of p.documents) {
      if (d.kind === 'script') {
        const scenes = SD.getScenes(d);
        d.elements.forEach((e, i) => {
          let sc = null; for (const x of scenes) if (x.start <= i) sc = x;
          const where = `${d.name}${sc ? ' · scene ' + sc.number : ''}`;
          const goEl = (start) => () => { state.docId = d.id; state.view = 'script'; state.editorStale = true; renderDocList(); renderView(); setTimeout(() => { const k = e.text.toLowerCase().indexOf(needle); editor.selectRange(e.id, start != null ? start : Math.max(0, k), start != null ? start : Math.max(0, k) + (k >= 0 ? needle.length : 0)); }, 40); };
          if (hit(e.text)) add('Scripts', SD.SCRIPT_TYPES[d.scriptType].icon, where, e.text, goEl());
          if (hit(e.synopsis)) add('Scripts', '📇', where + ' · synopsis', e.synopsis, goEl(0));
          if (hit(e.notes)) add('Scripts', '🗒️', where + ' · scene notes', e.notes, goEl(0));
          for (const c of e.comments || []) if (hit(c.text) || hit(c.quote)) add('Comments', '💬', where + (c.author ? ' · ' + c.author : ''), c.text, () => goComment(d, e, c));
          for (const v of e.versions || []) for (const x of v.elements) if (hit(x.text)) add('Scripts', '🗂️', where + ' · version “' + v.name + '”', x.text, goEl(0));
        });
      } else if (d.kind === 'note') {
        if (hit(d.name) || hit(d.text)) add('Notes', '📝', d.name, d.text, () => selectDoc(d.id));
      } else if (d.kind === 'storyboard') {
        const nums = SD.storyboardNumbers(p, d);
        for (const sq of d.sequences) sq.shots.forEach((x, i) => { const t = [x.caption, x.audio, x.notes].filter(Boolean).join(' · '); if (hit(t)) add('Storyboard', '🎞️', `${d.name} · shot ${nums.get(sq.id)}${SD.shotLetters(i)}`, t, () => { state.sbSel = { doc: d.id, seq: sq.id, shot: x.id }; selectDoc(d.id); }); });
      } else if (d.kind === 'beatboard') {
        for (const b of d.beats) { if (hit(b.title) || hit(b.hint)) add('Beat boards', '🧭', d.name + ' · beat', b.title + ' — ' + b.hint, () => selectDoc(d.id)); for (const c of b.cards) if (hit(c.text)) add('Beat boards', '🧭', d.name + ' · ' + b.title, c.text, () => selectDoc(d.id)); }
      } else if (d.kind === 'timeline') {
        for (const e of d.events) if (hit(e.text)) add('Timeline', '⏳', d.name + ' · backstory', e.text, () => selectDoc(d.id));
        for (const [id, w] of Object.entries(d.when)) if (hit(w)) add('Timeline', '⏳', d.name + ' · when', w, () => selectDoc(d.id));
      } else if (d.kind === 'moodboard') {
        for (const c of d.cards) if (hit(c.text) || hit(c.caption) || hit(c.url)) add('Mood boards', '🎨', d.name, c.text || c.caption || c.url, () => selectDoc(d.id));
      } else if (d.kind === 'schedule') {
        d.days.forEach((x, i) => { if (hit(x.notes)) add('Schedule', '📅', `${d.name} · day ${i + 1}`, x.notes, () => selectDoc(d.id)); });
        for (const e of d.events) if (hit(e.title) || hit(e.notes)) add('Schedule', '📅', `${d.name} · ${e.date}`, e.title + (e.notes ? ' — ' + e.notes : ''), () => { state.kindTab.schedule = 'calendar'; selectDoc(d.id); });
      } else if (d.kind === 'relations') {
        for (const l of d.links) { const t = [l.label, ...l.changes.map((c) => c.label)].filter(Boolean).join(' · '); if (hit(t)) add('Relationships', '🕸️', d.name, t, () => { selectDoc(d.id); }); }
      } else if (d.kind === 'budget') {
        for (const m of d.manual) if (hit(m.label)) add('Budget', '💶', d.name, m.label, () => selectDoc(d.id));
      }
      if (hit(d.name) && d.kind !== 'note') add('Documents', '📄', d.name, (SD.KINDS[d.kind] || {}).label || d.kind, () => selectDoc(d.id));
    }
    for (const c of p.catalog) {
      const fields = Object.values(c.fields || {}).filter((v) => typeof v === 'string');
      const t = [c.name, c.description, c.tags, ...fields, ...(c.custom || []).map((x) => x.value), ...(c.interview || []).map((x) => x.a)].filter(Boolean).join(' · ');
      if (hit(t)) add('Catalog', '🗂️', SD.categoryById(c.category).one + ': ' + c.name, hit(c.name) ? c.description || '' : t, () => openCatalogItem(c.id));
    }
    return out;
  }

  async function openSearch(initial) {
    const input = h('input', { class: 'input search-in', placeholder: 'Search scripts, notes, catalog, comments, storyboard, schedule…', value: initial || '' });
    const list = h('div', { class: 'search-results' });
    let results = [], sel = 0, closeIt = null;
    const mark = (text) => {
      const t = text.replace(/\s+/g, ' ');
      const q = input.value.trim().toLowerCase();
      const i = t.toLowerCase().indexOf(q);
      if (i < 0) return t.slice(0, 140);
      const a = Math.max(0, i - 50);
      return [a ? '…' : '', t.slice(a, i), h('mark', {}, t.slice(i, i + q.length)), t.slice(i + q.length, i + q.length + 90), t.length > i + q.length + 90 ? '…' : ''];
    };
    const draw = () => {
      results = searchProject(input.value);
      sel = Math.min(sel, Math.max(0, results.length - 1));
      const groups = new Map();
      results.slice(0, 300).forEach((r, i) => { if (!groups.has(r.group)) groups.set(r.group, []); groups.get(r.group).push([r, i]); });
      list.replaceChildren(...(input.value.trim().length < 2 ? [h('p', { class: 'muted small' }, 'Type at least two letters.')] : results.length ? [...groups.entries()].map(([g, rs]) => h('div', { class: 'sr-group' },
        h('div', { class: 'sr-head' }, g, h('span', { class: 'muted' }, ' ' + rs.length)),
        rs.map(([r, i]) => h('button', { class: 'sr-item' + (i === sel ? ' on' : ''), dataset: { i }, onclick: () => go(i) }, h('span', { class: 'sr-icon' }, r.icon), h('span', { class: 'sr-body' }, h('span', { class: 'sr-title' }, r.title), h('span', { class: 'sr-text' }, mark(r.text))))))) : [h('p', { class: 'muted' }, 'Nothing found.')]));
      if (results.length > 300) list.append(h('p', { class: 'muted small' }, `Showing the first 300 of ${results.length}.`));
    };
    const go = (i) => { const r = results[i]; if (!r) return; if (closeIt) closeIt(); setTimeout(() => r.go(), 20); };
    input.addEventListener('input', debounce(() => { sel = 0; draw(); }, 150));
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, Math.min(results.length - 1, sel + (e.key === 'ArrowDown' ? 1 : -1))); list.querySelectorAll('.sr-item').forEach((b) => b.classList.toggle('on', +b.dataset.i === sel)); const on = list.querySelector('.sr-item.on'); if (on) on.scrollIntoView({ block: 'nearest' }); }
      if (e.key === 'Enter') { e.preventDefault(); go(sel); }
    });
    draw();
    const pr = modal({ title: 'Search everything', wide: true, body: h('div', { class: 'search-box' }, input, list), buttons: [{ label: 'Close', value: true }] });
    closeIt = () => { const b = document.querySelector('.modal-backdrop:last-child .modal-actions .btn'); if (b) b.click(); };
    setTimeout(() => { input.focus(); input.select(); }, 30);
    await pr;
  }

  // =====================================================================
  // project home
  // =====================================================================
  function renderHome(root) {
    const p = state.project;
    syncEditor();
    const scripts = p.documents.filter((d) => d.kind === 'script');
    const main = scripts.slice().sort((a, b) => b.elements.length - a.elements.length)[0] || null;
    const g = goals();
    const today = logToday();
    const pages = scripts.reduce((n, d) => n + SD.estimate(d).pages, 0);
    const words = scripts.reduce((n, d) => n + SD.wordCount(d), 0);
    const tile = (v, l, sub, onclick) => h(onclick ? 'button' : 'div', { class: 'stat' + (onclick ? ' click' : ''), onclick }, h('div', { class: 'stat-v' }, v), h('div', { class: 'stat-l' }, l), sub ? h('div', { class: 'stat-sub' }, sub) : null);
    const sec = (title, ...kids) => h('section', { class: 'chart-card home-sec' }, h('h3', {}, title), ...kids);

    // what needs attention
    const todo = [];
    const need = (icon, text, go) => todo.push(h('button', { class: 'home-todo', onclick: go }, h('span', {}, icon), h('span', {}, text)));
    if (main) {
      const scs = SD.getScenes(main);
      const noSyn = scs.filter((s) => !s.el.synopsis).length;
      if (noSyn) need('📇', `${noSyn} scene${noSyn === 1 ? '' : 's'} in “${main.name}” without a synopsis`, () => { state.docId = main.id; state.view = 'cards'; renderDocList(); renderView(); });
      for (const g of storyGaps(main).slice(0, 6)) need(g.icon, g.text, g.go);
      const flatScenes = scs.filter((s) => nothingChanges(s.el)).length;
      if (flatScenes) need('↔', `${flatScenes} scene${flatScenes === 1 ? '' : 's'} where nothing changes`, () => { state.docId = main.id; state.view = 'outline'; renderDocList(); renderView(); });
      const noTemp = scs.filter((s) => s.el.temp == null).length;
      if (noTemp && noTemp < scs.length) need('🌡', `${noTemp} scene${noTemp === 1 ? '' : 's'} without a temperature`, () => selectDoc(main.id));
    }
    for (const d of scripts) { const n = commentCount(d); if (n) need('💬', `${n} open comment${n === 1 ? '' : 's'} in “${d.name}”`, () => showAllComments(d)); }
    const actors = p.catalog.filter((c) => c.category === 'actor');
    if (actors.length && main) {
      const cast = new Set(p.catalog.filter((c) => c.category === 'character' && c.links && c.links.playedBy).map((c) => c.name.trim().toUpperCase()));
      const uncast = characterStats(main).filter((c) => c.speeches && !cast.has(c.name));
      if (uncast.length) need('🎭', `${uncast.length} speaking part${uncast.length === 1 ? '' : 's'} not cast: ${uncast.slice(0, 5).map((c) => c.name).join(', ')}`, () => selectDoc('__catalog'));
    }
    for (const d of p.documents) {
      if (d.kind === 'beatboard') { const n = d.beats.filter((b) => !b.cards.length).length; if (n) need('🧭', `${n} empty beat${n === 1 ? '' : 's'} on “${d.name}”`, () => selectDoc(d.id)); }
      if (d.kind === 'schedule') { const src = p.documents.find((x) => x.id === d.sourceId); if (src) { const all = SD.getScenes(src).length; const done = new Set(d.days.flatMap((x) => x.scenes)).size; if (all > done) need('📅', `${all - done} scene${all - done === 1 ? '' : 's'} not scheduled in “${d.name}”`, () => selectDoc(d.id)); } }
      if (d.kind === 'budget' && SD.KINDS.budget) { const st = SD.KINDS.budget.status(d); const m = st.match(/(\d+) items without a price/); if (m && +m[1]) need('💶', `${m[1]} item${+m[1] === 1 ? '' : 's'} without a price in “${d.name}”`, () => selectDoc(d.id)); }
      if (d.kind === 'locmap') { const n = p.catalog.filter((c) => c.category === 'location' && !c.fields.lat).length; if (n) need('🗺️', `${n} location${n === 1 ? '' : 's'} not on the map`, () => selectDoc(d.id)); }
    }

    const recent = p.documents.filter((d) => d.modified).sort((a, b) => b.modified.localeCompare(a.modified)).slice(0, 6);
    const icon = (d) => (SD.KINDS[d.kind] ? SD.KINDS[d.kind].icon : d.kind === 'note' ? '📝' : d.kind === 'storyline' ? '〰️' : d.kind === 'storyboard' ? '🎞️' : SD.SCRIPT_TYPES[d.scriptType].icon);
    const ago = (iso) => { const m = (Date.now() - new Date(iso).getTime()) / 60000; return m < 1 ? 'just now' : m < 60 ? Math.round(m) + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : new Date(iso).toLocaleDateString(); };
    const cast = main ? characterStats(main).filter((c) => c.speeches).slice(0, 10) : [];
    const searchIn = h('input', { class: 'input home-search', placeholder: '🔍  Search the whole project…', onkeydown: (e) => { if (e.key === 'Enter') openSearch(e.target.value); } });

    let curve = null;
    if (main) {
      const all = SD.getScenes(main);
      const temps = all.filter((s) => s.el.temp != null);
      if (temps.length >= 2) {
        const W = 600, CH = 90;
        const x = (i) => 10 + (i / Math.max(1, all.length - 1)) * (W - 20), y = (t) => CH - (t / 10) * (CH - 10);
        const pts = temps.map((s) => `${x(all.indexOf(s))},${y(s.el.temp)}`).join(' ');
        curve = svgEl('svg', { viewBox: `0 0 ${W} ${CH}`, class: 'home-curve', role: 'img', 'aria-label': 'Tension curve' }, svgEl('polyline', { points: pts, class: 'hline s1' }), ...temps.map((s) => svgEl('circle', { cx: x(all.indexOf(s)), cy: y(s.el.temp), r: 4, class: 'hdot s1' })));
      }
    }

    root.append(h('div', { class: 'view-pad home viz-root' },
      h('div', { class: 'home-top' },
        h('div', { class: 'home-title' },
          h('h1', {}, p.title || 'Untitled project'),
          h('textarea', { class: 'home-logline', rows: 2, value: p.logline || '', placeholder: 'Your logline: who wants what, what stands in the way, and what is at stake — in one or two sentences.', oninput: (e) => { p.logline = e.target.value; markDirty(); } })),
        h('div', { class: 'home-actions' }, searchIn, h('button', { class: 'btn', onclick: () => selectDoc('__submit') }, '📨 Submission package'))),
      h('div', { class: 'health-tiles' },
        tile(pages, 'Script pages (est.)', g.pages ? Math.min(100, Math.round((pages / g.pages) * 100)) + '% of ' + g.pages : null),
        tile(words.toLocaleString(), 'Words in scripts'),
        main ? tile(fmtTime(runtimeOf(main)), 'Running time', 'of “' + main.name + '”', () => { state.docId = main.id; state.view = 'reports'; state.reportTab = 'health'; renderDocList(); renderView(); }) : null,
        tile((today.words || 0).toLocaleString() + (g.daily ? ' / ' + g.daily : ''), 'Words today', g.daily && today.words >= g.daily ? 'Goal reached 🎉' : 'goal & sprint timer: ⏱', openGoals),
        tile(p.catalog.length, 'Catalog items', null, () => selectDoc('__catalog'))),
      h('div', { class: 'home-grid' },
        sec('Needs attention', todo.length ? h('div', { class: 'home-todos' }, todo) : h('p', { class: 'muted small' }, 'Nothing waiting. 🎉')),
        sec(h('span', {}, 'Recently changed ', h('button', { class: 'linklike small', onclick: () => selectDoc('__activity') }, 'All activity →')), recent.length ? h('div', { class: 'home-list' }, recent.map((d) => h('button', { class: 'home-doc', onclick: () => selectDoc(d.id) }, h('span', {}, icon(d)), h('span', { class: 'home-doc-name' }, d.name), h('span', { class: 'muted small' }, ago(d.modified))))) : h('p', { class: 'muted small' }, 'Documents you change show up here.')),
        sec('Cast', cast.length ? h('div', { class: 'home-list' }, cast.map((c) => { const it = SD.findCatalogItem(p, 'character', c.name); const actor = it && it.links && it.links.playedBy && p.catalog.find((x) => x.id === it.links.playedBy); return h('div', { class: 'home-cast' }, h('button', { class: 'linklike', onclick: () => openCatalogItem(it ? it.id : null, { category: 'character', name: c.name }) }, c.name), h('span', { class: 'muted small' }, `${c.speeches} speeches${actor ? ' · ' + actor.name : ''}`), h('button', { class: 'btn ghost small', title: 'Voice check', onclick: () => voiceCheck(c.name) }, '🗣')); })) : h('p', { class: 'muted small' }, 'Characters appear once your script has dialogue.')),
        sec('Tension', curve ? [curve, h('p', { class: 'muted small' }, `“${main.name}”: the temperature of each scene, start to end.`)] : h('p', { class: 'muted small' }, 'Give scenes a temperature in the scene panel to see the shape of the story here.')),
        sec('Documents', h('div', { class: 'home-list' }, p.documents.map((d) => h('button', { class: 'home-doc', onclick: () => selectDoc(d.id) }, h('span', {}, icon(d)), h('span', { class: 'home-doc-name' }, d.name), h('span', { class: 'muted small' }, d.kind === 'script' ? SD.SCRIPT_TYPES[d.scriptType].label : (SD.KINDS[d.kind] || {}).label || (d.kind === 'note' ? 'Notes' : d.kind === 'storyline' ? 'Storyline' : 'Storyboard')))))))));
  }

  // =====================================================================
  // page view: where every page starts, revision asterisks, locked scene numbers
  // =====================================================================
  const pv = { layer: null };
  const pageSize = () => (state.project.settings.pageSize === 'a4' ? 'a4' : 'letter');
  function updatePageView() {
    const d = editor.doc;
    const page = $('.editor-page');
    if (!page) return;
    if (!pv.layer || !page.contains(pv.layer)) { pv.layer = h('div', { class: 'pv-layer', 'aria-hidden': 'true' }); page.append(pv.layer); }
    const s = state.project.settings;
    if (!d || $('#editor-wrap').hidden) { pv.layer.replaceChildren(); return; }
    const pr = SD.production(d);
    editor.root.classList.toggle('locked', !!pr.locked);
    // scene numbers for locked scripts (12, 12A…)
    if (pr.locked || s.sceneNumbers) {
      const nums = SD.sceneNumbers(d);
      for (const b of editor.root.querySelectorAll('.el[data-type="scene"]')) { const n = nums.get(b.dataset.id); if (n) b.dataset.sceneno = n; else delete b.dataset.sceneno; }
    }
    const items = [];
    const top = (b) => { let y = 0, n = b; while (n && n !== page) { y += n.offsetTop; n = n.offsetParent; } return y; };
    if (s.pageView !== false) {
      const pg = SD.paginate(d, { size: pageSize() });
      let pno = 1;
      for (const br of pg.breaks) {
        pno++;
        const b = blockById(br.elId);
        if (!b) continue;
        const gap = br.frac ? 0 : parseFloat(getComputedStyle(b).marginTop) / 2;
        const y = top(b) + br.frac * b.offsetHeight - gap;
        const pgx = pg.pages[pno - 1] || {}, lab = pgx.label || pno;
        items.push(h('div', { class: 'pv-break' + (pgx.added ? ' added' : ''), style: `top:${y}px`, title: pgx.added ? 'An added page: the pages are locked' : '' }, h('span', { class: 'pv-no' }, lab + '.'), br.frac ? h('span', { class: 'pv-note' }, 'page ' + lab + ' starts inside this') : null));
      }
    }
    const rev = SD.currentRevision(d);
    const marks = pr.marks || 'current';
    if (marks !== 'none') {
      for (const e of d.elements) {
        if (!e.rev || (marks === 'current' && (!rev || e.rev !== rev.id))) continue;
        const b = blockById(e.id);
        if (b) items.push(h('div', { class: 'pv-rev', style: `top:${top(b)}px;--rc:${(pr.revisions.find((r) => r.id === e.rev) || {}).color || '#888'}`, title: 'Changed in the ' + ((pr.revisions.find((r) => r.id === e.rev) || {}).name || '') + ' revision' }, '*'));
      }
    }
    pv.layer.replaceChildren(...items);
  }
  const updatePageViewSoon = debounce(updatePageView, 250);
  window.addEventListener('resize', updatePageViewSoon);

  // =====================================================================
  // production: lock scene numbers, revisions in colours
  // =====================================================================
  function productionMenu(anchor, d) {
    const pr = SD.production(d);
    const rev = SD.currentRevision(d);
    const touched = () => { editor.refreshState(); markDirty(); renderToolbar(); renderStatus(); updatePageView(); renderNavigator(); };
    popupMenu(anchor, [
      pr.locked
        ? { label: '🔓 Unlock scene numbers…', run: async () => { const ok = await modal({ title: 'Unlock the scene numbers?', body: 'Scenes will be numbered 1, 2, 3… again, and OMITTED scenes disappear. Only do this before the script goes to production.', buttons: [{ label: 'Cancel', value: false }, { label: 'Unlock', value: true, primary: true }] }); if (!ok) return; pr.locked = false; pr.numbers = {}; pr.order = []; touched(); } }
        : { label: '🔒 Lock scene numbers', run: () => { syncEditor(); const nums = SD.sceneNumbers(Object.assign({}, d, { production: {} })); pr.locked = true; pr.lockedAt = new Date().toISOString(); pr.numbers = Object.fromEntries(nums); pr.order = [...nums.keys()]; state.project.settings.sceneNumbers = true; applyProjectSettings(); touched(); toast('Scene numbers are locked. New scenes get numbers like 12A; deleted scenes print as OMITTED.'); } },
      '-',
      { label: rev ? `● ${rev.name} revision is on — start the next…` : '🖍 Start a revision…', run: () => startRevision(d) },
      rev ? { label: '○ Stop marking changes', run: () => { pr.current = null; touched(); toast('Changes are no longer marked. The marks stay.'); } } : null,
      { label: `Show marks: ${({ current: 'this revision', all: 'all revisions', none: 'none' })[pr.marks || 'current']} (change)`, run: () => { pr.marks = { current: 'all', all: 'none', none: 'current' }[pr.marks || 'current']; touched(); } },
      pr.revisions.length ? { label: 'Clear all revision marks…', danger: true, run: async () => { if (!(await modal({ title: 'Clear every revision mark?', body: 'The asterisks go away; the text stays as it is.', buttons: [{ label: 'Cancel', value: false }, { label: 'Clear', value: true, primary: true, danger: true }] }))) return; d.elements.forEach((e) => delete e.rev); touched(); } } : null,
      { label: pr.pagesLocked ? '🔓 Unlock the pages…' : '📄 Lock the pages (A-pages from now on)', run: async () => { if (await SD.drafts.lockPages(d, pageSize())) touched(); } },
      '-',
      { label: '📚 Drafts & compare…' + (SD.drafts.list(d).length ? ` (${SD.drafts.list(d).length})` : ''), run: () => SD.drafts.open(d) },
      { label: '💾 Save this draft…', run: async () => { const n = await promptText('Name this draft', rev ? rev.name + ' revision' : 'Draft ' + (SD.drafts.list(d).length + 1)); if (n && n.trim()) { SD.drafts.save(d, n.trim()); toast('Draft saved. Compare it later in Drafts & compare.'); } } },
      SD.drafts.list(d).length ? { label: '🧾 Changes memo since the last draft…', run: () => SD.drafts.memo(d, SD.drafts.list(d)[SD.drafts.list(d).length - 1].id, '__now') } : null,
      '-',
      { label: '📄 PDF of the revised pages only…', run: () => exportPDF({ onlyRevised: true }) },
    ]);
  }

  async function startRevision(d) {
    const pr = SD.production(d);
    const next = SD.REVISION_COLORS[pr.revisions.length % SD.REVISION_COLORS.length];
    const name = h('select', { class: 'select' }, SD.REVISION_COLORS.map(([n]) => h('option', { value: n, selected: n === next[0] }, n + ' revision')));
    const date = h('input', { class: 'input', value: new Date().toLocaleDateString(undefined, { day: '2-digit', month: '2-digit', year: '2-digit' }) });
    const lockNums = h('input', { type: 'checkbox', checked: true }), lockPgs = h('input', { type: 'checkbox', checked: true });
    const ok = await modal({
      title: 'Start a revision',
      body: h('div', {}, h('p', { class: 'muted small' }, 'Every line you change from now on gets an asterisk in the margin, and the pages it is on carry the revision name and date at the top — the way production revisions are sent out. Locking the scene numbers first is usual.'),
        h('label', { class: 'lbl' }, 'Colour'), name, h('label', { class: 'lbl' }, 'Date in the page header'), date,
        !pr.locked ? h('label', { class: 'check' }, lockNums, ' Lock the scene numbers too') : null,
        !pr.pagesLocked ? h('label', { class: 'check' }, lockPgs, ' Lock the pages too (changes go on A-pages)') : null,
        h('p', { class: 'muted small' }, 'The script as it is now is saved as a draft first, so you can compare it later (Production → Drafts & compare).')),
      buttons: [{ label: 'Cancel', value: false }, { label: 'Start revision', value: true, primary: true }],
    });
    if (!ok) return;
    syncEditor();
    SD.drafts.beforeRevision(d);
    if (!pr.pagesLocked && lockPgs.checked) SD.lockPages(d, pageSize());
    if (!pr.locked && lockNums.checked) {
      const nums = SD.sceneNumbers(Object.assign({}, d, { production: {} }));
      pr.locked = true; pr.numbers = Object.fromEntries(nums); pr.order = [...nums.keys()];
      state.project.settings.sceneNumbers = true; applyProjectSettings();
    }
    const color = (SD.REVISION_COLORS.find(([n]) => n === name.value) || next)[1];
    const r = { id: SD.uid(), name: name.value, color, date: date.value, started: new Date().toISOString() };
    pr.revisions.push(r);
    pr.current = r.id;
    editor.refreshState();
    markDirty();
    renderToolbar(); renderStatus(); updatePageView();
    toast(`${r.name} revision started. Changed lines are marked with *.`);
  }

  // =====================================================================
  // PDF and printing from the page engine
  // =====================================================================
  async function exportPDF(preset = {}) {
    syncEditor();
    const d = scriptForExport();
    if (!d) return;
    const pr = SD.production(d);
    const s = state.project.settings;
    const cTitle = h('input', { type: 'checkbox', checked: d.titlePage.enabled !== false && !preset.onlyRevised });
    const cNums = h('input', { type: 'checkbox', checked: !!(s.sceneNumbers || pr.locked) });
    const marks = h('select', { class: 'select' }, [['current', 'Asterisks for this revision'], ['all', 'Asterisks for every revision'], ['none', 'No revision marks']].map(([v, l]) => h('option', { value: v, selected: v === (pr.marks || 'current') }, l)));
    const only = h('input', { type: 'checkbox', checked: !!preset.onlyRevised });
    const size = h('select', { class: 'select' }, h('option', { value: 'letter', selected: pageSize() === 'letter' }, 'US Letter'), h('option', { value: 'a4', selected: pageSize() === 'a4' }, 'A4'));
    const layoutNow = () => SD.scriptLayout(d, { size: size.value, sceneNumbers: cNums.checked, revisionMarks: marks.value, titlePage: cTitle.checked, onlyRevised: only.checked });
    const info = h('p', { class: 'muted small' });
    const upd = () => { const L = layoutNow(); info.textContent = `${L.count} pages of script` + (only.checked ? ` · ${L.pages.length} revised page${L.pages.length === 1 ? '' : 's'} in the file` : ''); };
    [cTitle, cNums, marks, only, size].forEach((x) => x.addEventListener('change', upd));
    upd();
    const ok = await modal({
      title: 'Download PDF',
      body: h('div', {}, h('p', {}, 'Exact pages in 12pt Courier: the same in every browser and on every computer. (MORE) and (CONT’D) are added where speeches cross a page.'),
        h('label', { class: 'lbl' }, 'Paper'), size,
        h('label', { class: 'check' }, cTitle, ' Title page'),
        h('label', { class: 'check' }, cNums, ' Scene numbers in both margins'),
        pr.revisions.length ? [h('label', { class: 'lbl' }, 'Revisions'), marks, h('label', { class: 'check' }, only, ' Only the pages that changed in this revision')] : null,
        info),
      buttons: [{ label: 'Cancel', value: false }, { label: 'Download PDF', value: true, primary: true }],
    });
    if (!ok) return;
    const L = layoutNow();
    if (!L.pages.length) { toast('No pages changed in this revision.'); return; }
    const rev = SD.currentRevision(d);
    const name = safeName((d.titlePage.title || d.name) + (only.checked && rev ? ' - ' + rev.name + ' revision pages' : ''));
    download(name + '.pdf', SD.layoutToPDF(L, { title: d.titlePage.title || d.name, author: d.titlePage.author }));
  }

  // =====================================================================
  // focus mode: only the page, the current line in the middle
  // =====================================================================
  function toggleFocus(on) {
    const want = on == null ? !document.body.classList.contains('focus-mode') : on;
    const d = currentDoc();
    if (want && (!d || d.kind !== 'script')) { toast('Open a script to write in focus mode.'); return; }
    if (want && state.view !== 'script') setView('script');
    document.body.classList.toggle('focus-mode', want);
    document.body.classList.toggle('focus-dark', want && !!state.project.settings.focusDark);
    if (want) {
      if (!$('#focus-bar')) document.body.append(h('div', { id: 'focus-bar', class: 'focus-bar' },
        h('span', { class: 'focus-count' }),
        h('button', { class: 'btn ghost small', title: 'Dark page', onclick: () => { state.project.settings.focusDark = !state.project.settings.focusDark; document.body.classList.toggle('focus-dark', state.project.settings.focusDark); markDirty(); } }, '◐'),
        h('button', { class: 'btn ghost small', title: 'Leave focus mode (Esc)', onclick: () => toggleFocus(false) }, '✕ Leave focus')));
      updateFocusCount();
      editor.focusEditor();
      typewriter();
    } else { const b = $('#focus-bar'); if (b) b.remove(); }
  }
  function updateFocusCount() {
    const el = $('#focus-bar .focus-count');
    const d = currentDoc();
    if (!el || !d || d.kind !== 'script') return;
    const e = state.project.writingLog && state.project.writingLog[today()];
    el.textContent = `${SD.wordCount(d).toLocaleString()} words` + (e && e.words ? ` · +${e.words} today` : '');
  }
  // keep the line you are on at the same height on screen
  function typewriter() {
    if (!document.body.classList.contains('focus-mode') || !editor.curBlock) return;
    const host = $('#editor-wrap');
    const r = editor.curBlock.getBoundingClientRect(), hr = host.getBoundingClientRect();
    const want = hr.top + hr.height * 0.42;
    const delta = r.top - want;
    if (Math.abs(delta) > 4) host.scrollTop += delta;
  }

  // =====================================================================
  // keyboard first: Ctrl+K command palette
  // =====================================================================
  function paletteCommands() {
    const d = currentDoc();
    const inScript = d && d.kind === 'script';
    const cmds = [];
    const c = (group, label, run, keys) => cmds.push({ group, label, run, keys: keys || '' });
    c('File', 'New blank project', () => actionsRun('new'));
    c('File', 'Open a file…', () => actionsRun('open'), 'Ctrl+O');
    c('File', 'Save — push to GitHub, or save the project file', () => actionsRun('save'), 'Ctrl+S');
    c('File', 'Export the project file (.scriptdesk)…', () => actionsRun('saveas'), 'Ctrl+Shift+S');
    c('Sync', 'Push to GitHub', () => syncPush());
    c('Sync', 'Get the latest from GitHub', () => syncPull());
    c('Sync', 'Open a project from GitHub…', () => openFromGitHub());
    c('File', 'Open a project from GitHub…', () => openFromGitHub());
    c('Sync', 'GitHub sync settings…', () => connectGitHub());
    c('File', 'Download PDF (exact pages)…', () => exportPDF(), '');
    c('File', 'Print / Save as PDF…', () => printScript(), 'Ctrl+P');
    c('File', 'Export Fountain', () => actionsRun('export-fountain'));
    c('File', 'Export Final Draft (.fdx)', () => actionsRun('export-fdx'));
    c('File', 'Review copy for a reader…', () => actionsRun('review-copy'));
    c('File', 'Subtitles (.srt / .vtt)…', () => actionsRun('subtitles'));
    c('Go', 'Reader notes & coverage (Feedback)', () => { const d = currentDoc() && currentDoc().kind === 'script' ? currentDoc() : state.project.documents.find((x) => x.kind === 'script'); if (!d) { toast('Add a script first.'); return; } syncEditor(); state.docId = d.id; state.view = 'feedback'; state.editorStale = true; renderDocList(); renderView(); });
    c('File', 'Submission package (script, one-sheet, synopsis, bios, query letter)', () => selectDoc('__submit'));
    c('Go', 'Home', () => selectDoc('__home'));
    c('Go', 'Master Catalog', () => selectDoc('__catalog'));
    c('Go', 'Search everything…', () => openSearch(), 'Ctrl+Shift+F');
    c('Go', 'Activity — what I edited, and when', () => selectDoc('__activity'));
    c('File', 'Pitch deck…', () => { state.pitchTab = 'deck'; selectDoc('__pitch'); });
    c('File', 'Lookbook…', () => { state.pitchTab = 'look'; selectDoc('__pitch'); });
    c('Add', 'Capture an idea…', () => captureIdea(), 'Ctrl+Alt+I');
    c('Go', 'Ideas for this project', () => { state.ideasTab = 'project'; selectDoc('__ideas'); });
    c('Go', 'Idea box — ideas for any story', () => { state.ideasTab = 'box'; selectDoc('__ideas'); syncIdeaBox(); });
    c('Go', 'World', () => (state.project.world ? SD.worldUI.open() : SD.worldUI.chooser('connect')));
    c('File', 'Worlds… (open one on its own)', () => SD.worldUI.chooser('open'));
    c('Go', 'Connections graph', () => { const g = state.project.documents.find((x) => x.kind === 'graph'); if (g) selectDoc(g.id); else addDoc('graph'); });
    c('Tools', 'Writing goals & sprint timer', () => openGoals());
    c('Tools', 'Settings', () => actionsRun('settings'));
    c('Tools', 'Help & shortcuts', () => actionsRun('help'));
    c('Tools', 'Voice check…', () => voiceCheck());
    c('Add', 'New folder', () => addFolder());
    for (const [k, l] of [['screenplay', 'Screenplay'], ['teleplay', 'TV Drama'], ['sitcom', 'Sitcom'], ['stageplay', 'Stage Play'], ['audioplay', 'Audio Play'], ['comic', 'Comic Book'], ['av', 'AV Script'], ['note', 'Notes'], ['storyline', 'Storyline'], ['storyboard', 'Storyboard'], ...Object.entries(SD.KINDS).map(([kk, K]) => [kk, K.label])]) c('Add', 'New ' + l, () => addDoc(k));
    if (inScript) {
      c('Script', 'Focus mode', () => toggleFocus(), 'Ctrl+Shift+Enter');
      c('Script', (state.project.settings.pageView === false ? 'Show' : 'Hide') + ' page breaks (page view)', () => { state.project.settings.pageView = state.project.settings.pageView === false; markDirty(); updatePageView(); renderToolbar(); });
      c('Script', 'Find & replace', () => openFind(true), 'Ctrl+H');
      c('Script', 'Comment on the selection', () => addComment(), 'Ctrl+Alt+M');
      c('Script', 'Dual dialogue on/off', () => toggleDual(), 'Ctrl+D');
      c('Script', 'Table read', () => startTableRead());
      c('Script', 'Run lines (for actors)', () => SD.actor.runLines(d));
      c('Script', 'Sides…', () => SD.actor.sides(d));
      c('Script', 'Cue script…', () => SD.actor.cueScript(d));
      c('Script', (spell.on ? 'Turn off' : 'Turn on') + ' spell check', () => toggleSpell());
      c('Script', 'Rename a character everywhere…', () => renameCharacter());
      c('Script', 'Lock scene numbers / revisions…', () => productionMenu($('#toolbar') || document.body, d));
      c('Script', 'Start a revision…', () => startRevision(d));
      c('Script', 'Drafts & compare…', () => SD.drafts.open(d));
      c('Script', 'Save this draft…', () => { const n = 'Draft ' + (SD.drafts.list(d).length + 1); SD.drafts.save(d, n); toast('Saved as “' + n + '”.'); });
      for (const [v, l] of [['script', 'Script'], ['title', 'Title page'], ['outline', 'Outline'], ['cards', 'Index cards'], ['arcs', 'Character arcs'], ['reports', 'Reports']]) c('View', l, () => setView(v));
      for (const t of SD.SCRIPT_TYPES[d.scriptType].elements) c('Element', 'Turn into ' + SD.labelFor(d.scriptType, t), () => { setView('script'); editor.setType(t); });
      for (const s of SD.getScenes(d)) c('Scene', `${s.number}. ${(s.el.text || 'Untitled').toUpperCase()}`, () => goToScene(s.id));
    }
    for (const x of state.project.documents) c('Document', x.name, () => selectDoc(x.id));
    for (const it of state.project.catalog) c('Catalog', SD.categoryById(it.category).one + ': ' + (it.name || 'Unnamed'), () => openCatalogItem(it.id));
    return cmds;
  }
  let actionsRun = () => {};
  const fuzzy = (q, text) => {
    q = q.toLowerCase(); text = text.toLowerCase();
    if (!q) return 1;
    const i = text.indexOf(q);
    if (i >= 0) return 1000 - i - text.length * 0.01;
    let ti = 0, score = 0;
    for (const ch of q) { const k = text.indexOf(ch, ti); if (k < 0) return 0; score += k === ti ? 3 : 1; ti = k + 1; }
    return score;
  };
  async function openPalette() {
    const all = paletteCommands();
    const input = h('input', { class: 'input pal-in', placeholder: 'Type a command, a scene, a document, a character…' });
    const list = h('div', { class: 'pal-list', role: 'listbox' });
    let shown = [], sel = 0, closeIt = null;
    const draw = () => {
      const q = input.value.trim();
      shown = all.map((x) => ({ x, s: Math.max(fuzzy(q, x.label), fuzzy(q, x.group + ' ' + x.label) * 0.8) })).filter((y) => y.s > 0).sort((a, b) => b.s - a.s).slice(0, 60).map((y) => y.x);
      sel = Math.min(sel, Math.max(0, shown.length - 1));
      list.replaceChildren(...(shown.length ? shown.map((x, i) => h('button', { class: 'pal-item' + (i === sel ? ' on' : ''), role: 'option', onclick: () => run(i) }, h('span', { class: 'pal-group' }, x.group), h('span', { class: 'pal-label' }, x.label), x.keys ? h('kbd', {}, x.keys) : null)) : [h('p', { class: 'muted small' }, q ? 'Nothing matches. Enter searches the whole project.' : '')]));
    };
    const run = (i) => {
      const x = shown[i];
      const q = input.value;
      if (closeIt) closeIt();
      setTimeout(() => (x ? x.run() : q.trim() && openSearch(q)), 20);
    };
    input.addEventListener('input', () => { sel = 0; draw(); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, Math.min(shown.length - 1, sel + (e.key === 'ArrowDown' ? 1 : -1))); list.querySelectorAll('.pal-item').forEach((b, i) => b.classList.toggle('on', i === sel)); const on = list.querySelector('.pal-item.on'); if (on) on.scrollIntoView({ block: 'nearest' }); }
      if (e.key === 'Enter') { e.preventDefault(); run(sel); }
    });
    draw();
    const p = modal({ title: 'Commands', body: h('div', { class: 'pal' }, input, list, h('p', { class: 'muted small pal-help' }, '↑ ↓ to choose · Enter to run · Esc to close')), buttons: [] });
    closeIt = () => { const bd = document.querySelector('.modal-backdrop:last-child'); if (bd) bd.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); };
    setTimeout(() => input.focus(), 20);
    await p;
  }

  // =====================================================================
  // outline: acts and scenes, reorder by dragging, purpose of each scene
  // =====================================================================
  // The script as units: what comes before the first scene, act breaks, and scenes with their body.
  function sceneUnits(d) {
    const st = SD.SCRIPT_TYPES[d.scriptType].sceneType;
    const units = [];
    let cur = { kind: 'pre', id: '__pre', els: [] };
    units.push(cur);
    for (const e of d.elements) {
      if (e.type === st) { cur = { kind: 'scene', id: e.id, els: [e] }; units.push(cur); }
      else if (e.type === 'act') { cur = { kind: 'act', id: e.id, els: [e] }; units.push(cur); }
      else cur.els.push(e);
    }
    return units;
  }
  function moveUnit(d, fromId, toId, after) {
    syncEditor();
    const units = sceneUnits(d);
    const from = units.findIndex((u) => u.id === fromId);
    if (from < 1 || fromId === toId) return false;
    const [u] = units.splice(from, 1);
    let to = units.findIndex((x) => x.id === toId);
    if (to < 0) return false;
    if (after) to++;
    units.splice(Math.max(1, to), 0, u);
    d.elements = units.flatMap((x) => x.els);
    state.editorStale = true;
    markDirty();
    return true;
  }

  const POLARITY = [['+', '＋ better'], ['-', '－ worse'], ['±', '± mixed'], ['', 'no change']];
  const purposeOf = (e) => (e.purpose = e.purpose && typeof e.purpose === 'object' ? e.purpose : {});
  const hasPurpose = (e) => e.purpose && Object.values(e.purpose).some((v) => v);
  const nothingChanges = (e) => hasPurpose(e) && !e.purpose.polarity && !(e.purpose.from && e.purpose.to && e.purpose.from.trim().toLowerCase() !== e.purpose.to.trim().toLowerCase());

  function purposeCard(d, sc, onchange) {
    const e = sc.el;
    const p = purposeOf(e);
    const chars = SD.sceneCharacters(d, sc);
    const set = (k, v) => { if (v) p[k] = v; else delete p[k]; editor.refreshState(); markDirty(); if (onchange) onchange(); };
    const field = (k, label, ph) => h('label', { class: 'pc-field' }, h('span', { class: 'lbl' }, label), h('textarea', { class: 'input', rows: 2, value: p[k] || '', placeholder: ph, oninput: (ev) => set(k, ev.target.value) }));
    return h('div', { class: 'purpose-card' },
      h('div', { class: 'pc-row' },
        h('label', { class: 'pc-field' }, h('span', { class: 'lbl' }, 'Whose scene?'), h('select', { class: 'select', onchange: (ev) => set('pov', ev.target.value) }, h('option', { value: '' }, '—'), [...new Set([...chars, p.pov].filter(Boolean))].map((n) => h('option', { value: n, selected: n === p.pov }, n)))),
        h('div', { class: 'pc-field' }, h('span', { class: 'lbl' }, 'Things get…'), h('div', { class: 'seg' }, POLARITY.map(([v, l]) => h('button', { class: 'btn small' + ((p.polarity || '') === v ? ' primary' : ''), onclick: (ev) => { set('polarity', v); ev.currentTarget.parentElement.querySelectorAll('.btn').forEach((b) => b.classList.remove('primary')); ev.currentTarget.classList.add('primary'); } }, l))))),
      field('want', 'What do they want here?', 'e.g. get Noor off the boat'),
      field('obstacle', 'What is in the way?', 'e.g. the fog, the engine, her own pride'),
      field('turn', 'What happens that changes things?', 'e.g. she lets Noor steer'),
      h('div', { class: 'pc-row' }, field('from', 'At the start it is…', 'e.g. strangers'), field('to', '…and at the end', 'e.g. allies')),
      nothingChanges(e) ? h('p', { class: 'warn small' }, 'Nothing changes in this scene yet. Every scene should turn something — if nothing turns, ask whether the scene is needed.') : null);
  }

  function renderOutline(root, d) {
    const units = sceneUnits(d);
    const scenes = SD.getScenes(d);
    const byId = new Map(scenes.map((s) => [s.id, s]));
    state.olOpen = state.olOpen || new Set();
    state.olClosedActs = state.olClosedActs || new Set();
    const redraw = () => { const sc = root.scrollTop; renderView(); const ov = $('#other-view'); if (ov) ov.scrollTop = sc; };
    let actOpen = true;
    const rows = [];
    for (const u of units) {
      if (u.kind === 'pre') continue;
      if (u.kind === 'act') {
        const closed = state.olClosedActs.has(u.id);
        actOpen = !closed;
        if (/^\s*END OF/i.test(u.els[0].text || '')) { rows.push(h('div', { class: 'ol-actend', draggable: 'true', dataset: { unit: u.id } }, (u.els[0].text || '').toUpperCase())); actOpen = true; continue; }
        rows.push(h('div', { class: 'ol-act', draggable: 'true', dataset: { unit: u.id } },
          h('button', { class: 'icon-btn', 'aria-label': closed ? 'Open act' : 'Close act', onclick: () => { if (closed) state.olClosedActs.delete(u.id); else state.olClosedActs.add(u.id); redraw(); } }, closed ? '▸' : '▾'),
          h('strong', {}, (u.els[0].text || 'ACT').toUpperCase())));
        continue;
      }
      if (!actOpen) continue;
      const s = byId.get(u.id);
      if (!s) continue;
      const open = state.olOpen.has(s.id);
      const p = s.el.purpose || {};
      const summary = [p.want ? 'wants ' + p.want : '', p.turn ? '→ ' + p.turn : '', p.from || p.to ? `(${p.from || '?'} → ${p.to || '?'})` : ''].filter(Boolean).join('  ');
      rows.push(h('div', { class: 'ol-scene' + (open ? ' open' : '') + (nothingChanges(s.el) ? ' flat' : ''), draggable: 'true', dataset: { unit: s.id }, style: s.el.color ? `--c:${s.el.color}` : '' },
        h('div', { class: 'ol-head' },
          h('span', { class: 'ol-grip', title: 'Drag to move the scene' }, '⋮⋮'),
          h('span', { class: 'ol-num' }, s.number),
          h('button', { class: 'ol-title', title: 'Open in the script', onclick: () => goToScene(s.id) }, (s.el.text || 'Untitled scene').toUpperCase()),
          p.polarity ? h('span', { class: 'ol-pol pol-' + (p.polarity === '+' ? 'up' : p.polarity === '-' ? 'down' : 'mix'), title: 'Things get ' + (p.polarity === '+' ? 'better' : p.polarity === '-' ? 'worse' : 'mixed') }, p.polarity === '-' ? '−' : p.polarity) : null,
          s.el.temp != null ? h('span', { class: 'card-temp', style: `--t:${s.el.temp}` }, '🌡 ' + s.el.temp) : null,
          h('span', { class: 'ol-len muted small' }, SD.eighths(s.lines) + ' pg · p. ' + s.page),
          h('button', { class: 'btn ghost small', onclick: () => { if (open) state.olOpen.delete(s.id); else state.olOpen.add(s.id); redraw(); } }, open ? 'Close' : 'Purpose')),
        h('textarea', { class: 'ol-syn', rows: 1, value: s.el.synopsis || '', placeholder: 'Synopsis — what happens in this scene?', oninput: (e) => { s.el.synopsis = e.target.value; editor.refreshState(); markDirty(); } }),
        !open && summary ? h('div', { class: 'ol-summary muted small' }, summary) : null,
        open ? purposeCard(d, s, () => {}) : null));
    }
    const list = h('div', { class: 'ol-list' }, rows.length ? rows : h('p', { class: 'muted' }, 'No scenes yet.'));
    // drag scenes and acts to reorder
    let drag = null;
    list.addEventListener('dragstart', (e) => { const r = e.target.closest && e.target.closest('[data-unit]'); if (!r || e.target.closest('textarea, input, select')) return; drag = r.dataset.unit; e.dataTransfer.setData('text/x-scriptdesk-unit', drag); e.dataTransfer.effectAllowed = 'move'; r.classList.add('dragging'); });
    list.addEventListener('dragend', () => { drag = null; list.querySelectorAll('.dragging, .drop-before, .drop-after').forEach((x) => x.classList.remove('dragging', 'drop-before', 'drop-after')); });
    const spot = (e) => { const r = e.target.closest('[data-unit]'); if (!r) return null; const b = r.getBoundingClientRect(); return { r, after: e.clientY > b.top + b.height / 2 }; };
    list.addEventListener('dragover', (e) => { if (!drag) return; e.preventDefault(); list.querySelectorAll('.drop-before, .drop-after').forEach((x) => x.classList.remove('drop-before', 'drop-after')); const sp = spot(e); if (sp && sp.r.dataset.unit !== drag) sp.r.classList.add(sp.after ? 'drop-after' : 'drop-before'); });
    list.addEventListener('drop', (e) => { if (!drag) return; e.preventDefault(); const sp = spot(e); const id = drag; drag = null; if (sp && moveUnit(d, id, sp.r.dataset.unit, sp.after)) redraw(); });
    const flat = scenes.filter((s) => nothingChanges(s.el)).length;
    const withP = scenes.filter((s) => hasPurpose(s.el)).length;
    root.append(h('div', { class: 'view-pad outline' },
      h('div', { class: 'view-head' }, h('h2', {}, 'Outline'),
        h('div', { class: 'row-gap' },
          h('button', { class: 'btn small', onclick: () => { scenes.forEach((s) => state.olOpen.add(s.id)); redraw(); } }, 'Open all purposes'),
          h('button', { class: 'btn small', onclick: () => { state.olOpen.clear(); state.olClosedActs.clear(); redraw(); } }, 'Close all'))),
      h('p', { class: 'muted small' }, `Drag scenes (and act breaks) to reorder the script. ${withP} of ${scenes.length} scenes have a purpose` + (flat ? ` · ${flat} where nothing changes yet` : '') + '.'),
      list));
  }

  // drag scenes in the sidebar list to reorder them
  function bindSceneDrag() {
    const list = $('#scene-list');
    if (list.dataset.dnd) return;
    list.dataset.dnd = '1';
    let drag = null;
    list.addEventListener('dragstart', (e) => { const li = e.target.closest && e.target.closest('.scene-item[data-id]'); const d = currentDoc(); if (!li || !d || d.kind !== 'script') return; drag = li.dataset.id; e.dataTransfer.setData('text/x-scriptdesk-scene', drag); e.dataTransfer.effectAllowed = 'move'; });
    list.addEventListener('dragend', () => { drag = null; list.querySelectorAll('.drop-before, .drop-after').forEach((x) => x.classList.remove('drop-before', 'drop-after')); });
    list.addEventListener('dragover', (e) => { if (!drag) return; e.preventDefault(); list.querySelectorAll('.drop-before, .drop-after').forEach((x) => x.classList.remove('drop-before', 'drop-after')); const li = e.target.closest('.scene-item[data-id]'); if (li && li.dataset.id !== drag) { const b = li.getBoundingClientRect(); li.classList.add(e.clientY > b.top + b.height / 2 ? 'drop-after' : 'drop-before'); } });
    list.addEventListener('drop', (e) => {
      if (!drag) return;
      e.preventDefault();
      const li = e.target.closest('.scene-item[data-id]');
      const d = currentDoc();
      const id = drag; drag = null;
      if (!li || !d) return;
      const b = li.getBoundingClientRect();
      if (moveUnit(d, id, li.dataset.id, e.clientY > b.top + b.height / 2)) { renderView(); toast('Scene moved.'); }
    });
  }

  // =====================================================================
  // character arcs: where each character stands, scene by scene
  // =====================================================================
  const ARC_COLORS = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'];
  const allArcs = () => state.project.catalog.filter((c) => c.category === 'character' && Array.isArray(c.arcs)).flatMap((c) => c.arcs.map((a) => ({ c, a })));

  async function addArc(d, presetName) {
    const names = [...new Set([...characterStats(d).map((c) => c.name), ...state.project.catalog.filter((c) => c.category === 'character' && c.name.trim()).map((c) => c.name.trim().toUpperCase())])];
    if (!names.length) { toast('Add characters first: write some dialogue or add them to the catalog.'); return; }
    const who = h('select', { class: 'select' }, names.map((n) => h('option', { value: n, selected: n === presetName }, n)));
    const label = h('input', { class: 'input', placeholder: 'What changes? e.g. Trust, Courage, Hope' });
    const low = h('input', { class: 'input', placeholder: 'At 0, e.g. closed off' });
    const high = h('input', { class: 'input', placeholder: 'At 10, e.g. open' });
    const ok = await modal({
      title: 'Track a character arc',
      body: h('div', {}, h('p', { class: 'muted small' }, 'An arc is one thing that changes in a character over the story. Then give each scene a value from 0 to 10.'),
        h('label', { class: 'lbl' }, 'Character'), who, h('label', { class: 'lbl' }, 'What changes'), label,
        h('div', { class: 'sb-grid2' }, h('label', {}, h('span', { class: 'lbl' }, 'Low end'), low), h('label', {}, h('span', { class: 'lbl' }, 'High end'), high))),
      buttons: [{ label: 'Cancel', value: false }, { label: 'Add arc', value: true, primary: true }],
    });
    if (!ok) return;
    let c = SD.findCatalogItem(state.project, 'character', who.value);
    if (!c) { c = SD.newCatalogItem('character', who.value); state.project.catalog.push(c); renderDocList(); }
    c.arcs = Array.isArray(c.arcs) ? c.arcs : [];
    c.arcs.push({ id: SD.uid(), label: label.value.trim() || 'Arc', low: low.value.trim(), high: high.value.trim(), points: {} });
    markDirty();
    renderView();
  }

  function arcChart(scenes, arcs, withTension) {
    const n = scenes.length, L = 36, bw = n <= 12 ? 48 : n <= 40 ? 24 : 14, W = L + n * bw + 20, CH = 180;
    const x = (i) => L + i * bw + bw / 2, y = (v) => CH - (v / 10) * (CH - 16);
    const svg = svgEl('svg', { viewBox: `0 0 ${W} ${CH + 22}`, width: W, height: CH + 22, class: 'hchart', role: 'img', 'aria-label': 'Character arcs across the script' });
    [0, 5, 10].forEach((v) => svg.append(svgEl('line', { x1: L, x2: W - 20, y1: y(v), y2: y(v), class: 'hgrid' }), svgEl('text', { x: 2, y: y(v) + 3, class: 'haxis' }, String(v))));
    scenes.forEach((s, i) => { if (n <= 40 || i % 5 === 0) svg.append(svgEl('text', { x: x(i), y: CH + 16, class: 'haxis mid' }, String(s.number))); });
    if (withTension) {
      const t = scenes.map((s, i) => [i, s.el.temp]).filter(([, v]) => v != null);
      if (t.length > 1) svg.append(svgEl('polyline', { points: t.map(([i, v]) => `${x(i)},${y(v)}`).join(' '), class: 'hline tension' }));
    }
    arcs.forEach(({ c, a }, k) => {
      const col = ARC_COLORS[k % ARC_COLORS.length];
      const pts = scenes.map((s, i) => [i, a.points[s.id]]).filter(([, v]) => v != null && v !== '');
      if (pts.length > 1) svg.append(svgEl('polyline', { points: pts.map(([i, v]) => `${x(i)},${y(v)}`).join(' '), fill: 'none', stroke: col, 'stroke-width': 2.5 }));
      pts.forEach(([i, v]) => {
        const g = svgEl('g', {}, svgEl('circle', { cx: x(i), cy: y(v), r: 5, fill: 'var(--paper)', stroke: col, 'stroke-width': 2.5 }), svgEl('rect', { x: x(i) - 8, y: y(v) - 8, width: 16, height: 16, class: 'hhit' }));
        hoverable(g, `<b>${esc(c.name)} · ${esc(a.label)}</b><br>Scene ${scenes[i].number}: ${v}${a.low || a.high ? ` (0 ${esc(a.low || '')} — 10 ${esc(a.high || '')})` : ''}`);
        svg.append(g);
      });
      if (pts.length) { const [i, v] = pts[pts.length - 1]; svg.append(svgEl('text', { x: Math.min(W - 4, x(i) + 8), y: y(v) + 4, class: 'arc-end', fill: col }, c.name)); }
    });
    return svg;
  }

  function renderArcs(root, d) {
    const scenes = SD.getScenes(d);
    const arcs = allArcs();
    state.arcTension = state.arcTension == null ? true : state.arcTension;
    const redraw = () => { const sc = root.scrollTop; renderView(); const ov = $('#other-view'); if (ov) ov.scrollTop = sc; };
    const later = debounce(redraw, 500);
    const present = (c, s) => SD.sceneCharacters(d, s).includes(c.name.trim().toUpperCase());
    const head = h('tr', {}, h('th', { class: 'arc-name' }, 'Arc'), scenes.map((s) => h('th', { title: (s.el.text || '').toUpperCase() }, s.number)));
    const rows = arcs.map(({ c, a }, k) => h('tr', {},
      h('th', { class: 'arc-name' },
        h('span', { class: 'arc-key', style: `background:${ARC_COLORS[k % ARC_COLORS.length]}` }),
        h('button', { class: 'linklike', onclick: () => openCatalogItem(c.id) }, c.name), ' · ', a.label,
        h('div', { class: 'muted small' }, a.low || a.high ? `0 = ${a.low || '…'} · 10 = ${a.high || '…'}` : ''),
        h('button', { class: 'icon-btn', 'aria-label': 'Arc options', onclick: (e) => popupMenu(e.currentTarget, [
          { label: 'Rename…', run: async () => { const v = await promptText('What changes?', a.label); if (v && v.trim()) { a.label = v.trim(); markDirty(); redraw(); } } },
          { label: 'Delete arc', danger: true, run: () => { c.arcs = c.arcs.filter((x) => x !== a); markDirty(); redraw(); } },
        ]) }, '⋯')),
      scenes.map((s) => h('td', { class: present(c, s) ? 'here' : '' }, h('input', {
        class: 'arc-in', type: 'number', min: 0, max: 10, step: 1, value: a.points[s.id] == null ? '' : a.points[s.id], title: present(c, s) ? c.name + ' is in this scene' : c.name + ' is not in this scene',
        oninput: (e) => { const v = e.target.value; if (v === '') delete a.points[s.id]; else a.points[s.id] = Math.max(0, Math.min(10, Math.round(+v))); markDirty(); later(); },
      })))));
    root.append(h('div', { class: 'view-pad arcs viz-root' },
      h('div', { class: 'view-head' }, h('h2', {}, 'Character arcs'),
        h('div', { class: 'row-gap' },
          h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: state.arcTension, onchange: (e) => { state.arcTension = e.target.checked; redraw(); } }), ' Show the tension curve'),
          h('button', { class: 'btn primary small', onclick: () => addArc(d) }, '+ Track an arc'))),
      arcs.length
        ? [h('section', { class: 'chart-card' }, h('div', { class: 'legend' }, arcs.map(({ c, a }, k) => h('span', {}, h('i', { class: 'key', style: `background:${ARC_COLORS[k % ARC_COLORS.length]}` }), `${c.name} · ${a.label}`)), state.arcTension ? h('span', {}, h('i', { class: 'key tension' }), 'Tension') : null), h('div', { class: 'chart-scroll' }, arcChart(scenes, arcs, state.arcTension))),
          h('section', { class: 'chart-card' }, h('p', { class: 'muted small' }, 'Type a value from 0 to 10 for each scene. Shaded cells are scenes the character is in; empty cells are skipped.'), h('div', { class: 'chart-scroll' }, h('table', { class: 'arc-grid' }, h('thead', {}, head), h('tbody', {}, rows))))]
        : h('div', { class: 'empty-state' }, h('div', { class: 'empty-icon' }, '📈'), h('h3', {}, 'Watch your characters change'), h('p', { class: 'muted' }, 'Pick something that changes in a character — trust, courage, hope, how much they hide — and give each scene a value from 0 to 10. The lines show whether the change is gradual, sudden, or missing.'), h('button', { class: 'btn primary', onclick: () => addArc(d) }, '+ Track an arc'))));
  }

  // scene panel: purpose and the arcs of the characters in this scene
  function scenePurposeSection(d, sc) {
    const open = state.panelPurpose !== false;
    const arcs = allArcs().filter(({ c }) => SD.sceneCharacters(d, sc).includes(c.name.trim().toUpperCase()));
    return h('div', { class: 'ins-section' },
      h('div', { class: 'cm-head-row' }, h('label', { class: 'lbl' }, 'Purpose of the scene'), h('button', { class: 'btn ghost small', onclick: () => { state.panelPurpose = !open; renderInspector(); } }, open ? 'Hide' : 'Show')),
      open ? purposeCard(d, sc, null) : null,
      arcs.length ? [h('label', { class: 'lbl' }, 'Arcs in this scene'), arcs.map(({ c, a }) => h('div', { class: 'arc-slider' },
        h('span', { class: 'small' }, `${c.name} · ${a.label}`),
        h('input', { type: 'range', min: 0, max: 10, value: a.points[sc.id] == null ? 5 : a.points[sc.id], class: a.points[sc.id] == null ? 'unset' : '', oninput: (e) => { a.points[sc.id] = +e.target.value; e.target.classList.remove('unset'); e.target.nextSibling.textContent = e.target.value; markDirty(); } }),
        h('span', { class: 'small arc-v' }, a.points[sc.id] == null ? '–' : a.points[sc.id])))] : null);
  }

  // health: how things change, scene by scene
  function valueChart(d, H) {
    const withP = H.per.filter((p) => hasPurpose(p.scene.el));
    if (!withP.length) return h('section', { class: 'chart-card' }, h('h3', {}, 'Does every scene turn?'), h('p', { class: 'muted small' }, 'Fill in the purpose of your scenes (scene panel or the Outline tab): what the character wants, what is in the way, and whether things end better or worse. Scenes where nothing changes are listed here.'));
    const n = H.scenes.length, L = 36, bw = n <= 12 ? 40 : n <= 40 ? 20 : 12, W = L + n * bw + 20, CH = 120, mid = CH / 2;
    const svg = svgEl('svg', { viewBox: `0 0 ${W} ${CH + 10}`, width: W, height: CH + 10, class: 'hchart', role: 'img', 'aria-label': 'Whether each scene ends better or worse' });
    svg.append(svgEl('line', { x1: L, x2: W - 20, y1: mid, y2: mid, class: 'hbase' }), svgEl('text', { x: 2, y: 14, class: 'haxis' }, 'better'), svgEl('text', { x: 2, y: CH - 4, class: 'haxis' }, 'worse'));
    H.per.forEach((p, i) => {
      const pol = p.scene.el.purpose && p.scene.el.purpose.polarity;
      const x0 = L + i * bw + 2, w = Math.max(2, bw - 4);
      const g = svgEl('g', {});
      if (pol === '+') g.append(svgEl('path', { d: barPath(x0, mid - 40, w, 40), class: 'hbar s1' }));
      else if (pol === '-') g.append(svgEl('rect', { x: x0, y: mid, width: w, height: 40, rx: 3, class: 'hbar s2' }));
      else if (pol === '±') g.append(svgEl('rect', { x: x0, y: mid - 20, width: w, height: 40, rx: 3, class: 'hbar mix' }));
      else if (hasPurpose(p.scene.el)) g.append(svgEl('rect', { x: x0, y: mid - 2, width: w, height: 4, class: 'hempty' }));
      g.append(svgEl('rect', { x: L + i * bw, y: 0, width: bw, height: CH, class: 'hhit' }));
      const pp = p.scene.el.purpose || {};
      hoverable(g, `<b>Scene ${p.scene.number}</b><br>${pol === '+' ? 'Ends better' : pol === '-' ? 'Ends worse' : pol === '±' ? 'Mixed' : hasPurpose(p.scene.el) ? 'Nothing changes' : 'No purpose yet'}${pp.from || pp.to ? '<br>' + esc(pp.from || '?') + ' → ' + esc(pp.to || '?') : ''}`);
      g.addEventListener('click', () => goToScene(p.scene.id));
      svg.append(g);
    });
    const flat = H.per.filter((p) => nothingChanges(p.scene.el));
    return h('section', { class: 'chart-card' }, h('h3', {}, 'Does every scene turn?'),
      h('p', { class: 'muted small' }, 'Up: the scene ends better for its character than it began. Down: worse. Good stories swing between the two.'),
      h('div', { class: 'legend' }, h('span', {}, h('i', { class: 'key s1' }), 'better'), h('span', {}, h('i', { class: 'key s2' }), 'worse'), h('span', {}, h('i', { class: 'key mix' }), 'mixed')),
      h('div', { class: 'chart-scroll' }, svg),
      flat.length ? h('p', { class: 'warn small' }, `Nothing changes in scene ${flat.map((p) => p.scene.number).join(', ')}.`) : null);
  }

  // =====================================================================
  // script-aware spell check (US English dictionary, loaded when you switch it on)
  // =====================================================================
  const spell = { on: false, typo: null, loading: null, cache: new Map(), names: new Set() };
  const TYPO = 'https://cdn.jsdelivr.net/npm/typo-js@1.2.4/';
  function loadScript(src) {
    return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('offline')); document.head.append(s); });
  }
  function loadDictionary() {
    if (spell.loading) return spell.loading;
    spell.loading = (async () => {
      if (!window.Typo) await loadScript(TYPO + 'typo.js');
      const [aff, dic] = await Promise.all(['en_US.aff', 'en_US.dic'].map((f) => fetch(TYPO + 'dictionaries/en_US/' + f).then((r) => { if (!r.ok) throw new Error('missing'); return r.text(); })));
      spell.typo = new window.Typo('en_US', aff, dic);
    })();
    spell.loading.catch(() => { spell.loading = null; });
    return spell.loading;
  }
  // names the dictionary doesn't know but your project does
  function projectNameWords() {
    const p = state.project;
    const set = new Set((p.dictionary || []).map((w) => w.toLowerCase()));
    const addWords = (t) => (String(t || '').match(/[\p{L}'’]+/gu) || []).forEach((w) => set.add(w.toLowerCase().replace(/’/g, "'")));
    for (const c of p.catalog) addWords(c.name);
    for (const d of p.documents) if (d.kind === 'script') for (const e of d.elements) {
      if (e.type === 'character') addWords(SD.charName(e.text));
      if (e.type === 'scene') addWords(SD.parseSceneHeading(e.text).location);
    }
    addWords(p.title);
    return set;
  }
  const spellOk = (raw) => {
    const w = raw.replace(/’/g, "'").replace(/^'+|'+$/g, '');
    if (w.length < 2 || /\d/.test(w)) return true;
    const low = w.toLowerCase();
    if (spell.names.has(low) || spell.names.has(low.replace(/'s$/, ''))) return true;
    if (spell.cache.has(w)) return spell.cache.get(w);
    const t = spell.typo;
    const ok = t.check(w) || t.check(low) || t.check(low[0].toUpperCase() + low.slice(1)) || (w.endsWith("'s") && t.check(w.slice(0, -2)));
    spell.cache.set(w, ok);
    return ok;
  };
  function refreshSpell() {
    if (!spell.on || !spell.typo || !editor.doc || $('#editor-wrap').hidden) { setHighlight('sd-spell', []); return; }
    spell.names = projectNameWords();
    const ranges = [];
    for (const b of editor.blocks()) {
      const text = editor.blockText(b);
      const re = /[\p{L}'’]+/gu;
      let m;
      while ((m = re.exec(text))) if (!spellOk(m[0])) { const r = editor.rangeIn(b, m.index, m.index + m[0].length); if (r) ranges.push(r); }
    }
    setHighlight('sd-spell', ranges);
  }
  const refreshSpellSoon = debounce(refreshSpell, 400);
  async function toggleSpell(force) {
    const want = force == null ? !spell.on : force;
    state.project.settings.spell = want;
    spell.on = want;
    editor.root.spellcheck = !want;
    renderToolbar();
    if (!want) { setHighlight('sd-spell', []); return; }
    if (!spell.typo) {
      toast('Loading the dictionary…');
      try { await loadDictionary(); } catch (e) { spell.on = false; state.project.settings.spell = false; editor.root.spellcheck = true; renderToolbar(); toast('The dictionary needs an internet connection the first time. Your browser’s own spell check is on instead.'); return; }
    }
    refreshSpell();
    toast('Spell check is on. Character names, places and catalog names are not flagged; right-click a word for suggestions.');
  }
  // Suggestions: swapped letters first (the most common typo), then the dictionary's, in the word's own capitals.
  function spellSuggest(w) {
    const cased = (x) => (w === w.toUpperCase() ? x.toUpperCase() : w[0] === w[0].toUpperCase() ? x[0].toUpperCase() + x.slice(1).toLowerCase() : x.toLowerCase());
    const out = [];
    const add = (x) => { if (!/^[\p{L}'’-]+$/u.test(x)) return; const c = cased(x); if (!out.some((y) => y.toLowerCase() === c.toLowerCase()) && c.toLowerCase() !== w.toLowerCase()) out.push(c); };
    const low = w.toLowerCase();
    for (let i = 0; i < low.length - 1; i++) { const t = low.slice(0, i) + low[i + 1] + low[i] + low.slice(i + 2); if (spell.typo.check(t)) add(t); }
    for (const x of spell.typo.suggest(w, 8)) if (x === x.toLowerCase() || x === x[0].toUpperCase() + x.slice(1).toLowerCase() || w === w.toUpperCase()) add(x);
    return out.slice(0, 6);
  }

  // right-click a flagged word: suggestions, add to the project dictionary
  function spellMenu(e) {
    if (!spell.on || !spell.typo) return;
    const pos = document.caretRangeFromPoint ? document.caretRangeFromPoint(e.clientX, e.clientY) : (() => { const p = document.caretPositionFromPoint && document.caretPositionFromPoint(e.clientX, e.clientY); if (!p) return null; const r = document.createRange(); r.setStart(p.offsetNode, p.offset); return r; })();
    if (!pos) return;
    const b = editor.blockOf(pos.startContainer);
    if (!b) return;
    const text = editor.blockText(b);
    const at = editor.offsetIn(b, pos.startContainer, pos.startOffset);
    const re = /[\p{L}'’]+/gu;
    let m, word = null;
    while ((m = re.exec(text))) if (m.index <= at && at <= m.index + m[0].length) { word = { w: m[0], s: m.index, e: m.index + m[0].length }; break; }
    if (!word || spellOk(word.w)) return;
    e.preventDefault();
    const anchor = h('div', { style: `position:fixed;left:${e.clientX}px;top:${e.clientY}px;width:1px;height:1px` });
    document.body.append(anchor);
    const sugg = spellSuggest(word.w);
    const replace = (t) => { const r = editor.rangeIn(b, word.s, word.e); if (!r) return; editor.root.focus(); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); document.execCommand('insertText', false, t); };
    popupMenu(anchor, [
      ...(sugg.length ? sugg.map((sg) => ({ label: sg, run: () => replace(sg) })) : [{ label: 'No suggestions', run: () => {} }]),
      '-',
      { label: `Add “${word.w}” to the project dictionary`, run: () => { const p = state.project; p.dictionary = [...new Set([...(p.dictionary || []), word.w])]; markDirty(); refreshSpell(); } },
    ]);
    setTimeout(() => anchor.remove(), 500);
  }

  // =====================================================================
  // submission package: script, sample pages, one-sheet, synopsis, character bios, query letter
  // =====================================================================
  const isSubmit = () => state.docId === '__submit';
  const isWorld = () => state.docId === '__world';
  const isActivity = () => state.docId === '__activity';
  const isIdeas = () => state.docId === '__ideas';
  const isPitch = () => state.docId === '__pitch';
  const SUB_FORMATS = { screenplay: 'feature film', teleplay: 'TV pilot', sitcom: 'half-hour comedy pilot', stageplay: 'stage play', audioplay: 'audio drama', comic: 'comic book', av: 'video script' };
  function submission() {
    const p = state.project;
    const s = (p.submission = p.submission && typeof p.submission === 'object' ? p.submission : {});
    for (const [k, v] of Object.entries({ format: '', genre: '', comps: '', short: '', long: '', bio: '', recipient: '', company: '', why: '', letter: '', letterEdited: false, scriptId: '', samplePages: 10, chars: null, parts: null })) if (s[k] == null) s[k] = v;
    s.parts = Object.assign({ script: true, sample: true, onesheet: true, synopsis: true, bios: true, letter: true }, s.parts || {});
    return s;
  }
  function subScript() {
    const s = submission();
    const scripts = state.project.documents.filter((d) => d.kind === 'script');
    return scripts.find((d) => d.id === s.scriptId) || scripts.slice().sort((a, b) => b.elements.length - a.elements.length)[0] || null;
  }
  const subFacts = () => {
    const d = subScript();
    const s = submission();
    const tp = (d && d.titlePage) || {};
    const pages = d ? SD.paginate(d, { size: pageSize() }).count : 0;
    const fmt = s.format || (d ? (d.scriptType === 'screenplay' && pages < 50 ? 'short film' : SUB_FORMATS[d.scriptType] || 'script') : 'script');
    return { d, s, tp, pages, fmt, title: (tp.title || state.project.title || 'Untitled').replace(/\n/g, ' '), author: (tp.author || '').replace(/\n/g, ', '), contact: tp.contact || '' };
  };
  const wordCountOf = (t) => ((t || '').match(/[\p{L}\p{N}'’-]+/gu) || []).length;

  // the main characters: the biggest speaking parts, unless you picked them
  function subCharacters() {
    const { d, s } = subFacts();
    if (!d) return [];
    const stats = characterStats(d).filter((c) => c.speeches);
    const names = Array.isArray(s.chars) ? s.chars : stats.slice(0, 5).map((c) => c.name);
    return names.map((n) => ({ name: n, item: SD.findCatalogItem(state.project, 'character', n), stat: stats.find((c) => c.name === n) }));
  }

  function draftLetter() {
    const f = subFacts();
    const s = f.s;
    const pp = [];
    pp.push(`Dear ${s.recipient || '[name]'},`);
    if (s.why.trim()) pp.push(s.why.trim());
    pp.push(`I am writing to share ${f.title.toUpperCase()}, a ${f.pages}-page ${f.fmt}${s.genre ? ' (' + s.genre.trim() + ')' : ''}.`);
    if (state.project.logline) pp.push(state.project.logline.trim());
    if (s.comps.trim()) pp.push(`It sits alongside ${s.comps.trim().replace(/\.$/, '')}.`);
    if (s.bio.trim()) pp.push(s.bio.trim());
    pp.push(`${s.parts.script ? 'The script is attached' : s.parts.sample ? `The first ${s.samplePages} pages are attached` : 'I would be glad to send the script'}${s.parts.onesheet || s.parts.synopsis ? ', with a one-page summary' : ''}. Thank you for your time — I would be happy to send anything else you need.`);
    pp.push('Kind regards,\n' + (f.author || '[your name]'));
    return pp.join('\n\n');
  }

  function draftLongSynopsis() {
    const { d } = subFacts();
    if (!d) return '';
    const units = sceneUnits(d);
    const scenes = new Map(SD.getScenes(d).map((s) => [s.id, s]));
    const paras = [];
    let cur = [];
    const flush = () => { if (cur.length) { paras.push(cur.join(' ')); cur = []; } };
    for (const u of units) {
      if (u.kind === 'act') { flush(); continue; }
      if (u.kind !== 'scene') continue;
      const s = scenes.get(u.id);
      const syn = s && (s.el.synopsis || '').trim();
      if (syn) cur.push(/[.!?]$/.test(syn) ? syn : syn + '.');
      if (cur.length >= 4) flush();
    }
    flush();
    return paras.join('\n\n');
  }

  // ---------- the documents ----------
  function subDocs() {
    const f = subFacts();
    const s = f.s;
    const out = [];
    const contactBlocks = () => [{ kind: 'label', text: 'CONTACT' }, ...(f.contact ? [{ kind: 'meta', text: f.contact }] : [{ kind: 'meta', text: f.author || '' }])];
    const footer = `${f.title}${f.author ? ' — ' + f.author : ''}`;
    const base = safeName(f.title);
    if (s.parts.script && f.d) out.push({ key: 'script', name: `${base} - Script.pdf`, label: 'Script', make: () => SD.layoutToPDF(SD.scriptLayout(f.d, { size: pageSize(), sceneNumbers: false, revisionMarks: 'none', titlePage: true }), { title: f.title, author: f.author }) });
    if (s.parts.sample && f.d) out.push({ key: 'sample', name: `${base} - First ${s.samplePages} pages.pdf`, label: `Sample: first ${s.samplePages} pages`, make: () => { const L = SD.scriptLayout(f.d, { size: pageSize(), sceneNumbers: false, revisionMarks: 'none', titlePage: true }); L.pages = L.pages.filter((p) => p.title || p.no <= s.samplePages); return SD.layoutToPDF(L, { title: f.title, author: f.author }); } });
    if (s.parts.onesheet) out.push({ key: 'onesheet', name: `${base} - One-sheet.pdf`, label: 'One-sheet', make: () => SD.proseToPDF([
      { kind: 'title', text: f.title.toUpperCase() },
      { kind: 'subtitle', text: `A ${f.fmt}${f.author ? ' by ' + f.author : ''}` },
      { kind: 'label', text: 'LOGLINE' }, { kind: 'quote', text: state.project.logline || '—' },
      { kind: 'label', text: 'AT A GLANCE' },
      { kind: 'meta', text: [s.genre && 'Genre: ' + s.genre, f.pages && `Length: ${f.pages} pages`, f.d && SD.getScenes(f.d).length + ' scenes'].filter(Boolean).join('   ·   ') },
      ...(s.comps ? [{ kind: 'meta', text: 'Comparable titles: ' + s.comps }] : []),
      { kind: 'label', text: 'SYNOPSIS' }, { kind: 'p', text: s.short || '—' },
      ...(subCharacters().length ? [{ kind: 'label', text: 'MAIN CHARACTERS' }, { kind: 'p', text: subCharacters().map((c) => c.name + (c.item && c.item.description ? ' — ' + c.item.description.split(/(?<=[.!?])\s/)[0] : '')).join('\n') }] : []),
      ...contactBlocks(),
    ], { size: pageSize(), title: f.title + ' — one-sheet', author: f.author }) });
    if (s.parts.synopsis) out.push({ key: 'synopsis', name: `${base} - Synopsis.pdf`, label: 'Synopsis', make: () => SD.proseToPDF([
      { kind: 'title', text: f.title.toUpperCase() },
      { kind: 'subtitle', text: `Synopsis${f.author ? ' — ' + f.author : ''}` },
      ...String(s.long || s.short || '—').split(/\n{2,}/).map((t) => ({ kind: 'p', text: t.replace(/\n/g, ' ') })),
    ], { size: pageSize(), footer, title: f.title + ' — synopsis', author: f.author }) });
    if (s.parts.bios) out.push({ key: 'bios', name: `${base} - Characters.pdf`, label: 'Character bios', make: () => {
      const blocks = [{ kind: 'title', text: f.title.toUpperCase() }, { kind: 'subtitle', text: 'Characters' }];
      for (const c of subCharacters()) {
        const fl = (c.item && c.item.fields) || {};
        blocks.push({ kind: 'h', text: c.name + ([fl.age, fl.occupation].filter(Boolean).length ? ' — ' + [fl.age, fl.occupation].filter(Boolean).join(', ') : '') });
        if (c.item && c.item.description) blocks.push({ kind: 'p', text: c.item.description });
        const stakes = fl.stakesEnd || fl.stakesMid || fl.stakesStart;
        const extra = [['want', 'Wants'], ['need', 'Needs'], ['contradiction', 'Contradiction'], ['personality', 'Personality']].filter(([k]) => fl[k]).map(([k, l]) => `${l}: ${fl[k]}`).concat(stakes ? ['At stake: ' + stakes] : []);
        if (extra.length) blocks.push({ kind: 'meta', text: extra.join('\n') });
        if (!c.item || (!c.item.description && !extra.length)) blocks.push({ kind: 'meta', text: 'No description yet — add one in the Master Catalog.' });
      }
      return SD.proseToPDF(blocks, { size: pageSize(), footer, title: f.title + ' — characters', author: f.author });
    } });
    if (s.parts.letter) out.push({ key: 'letter', name: `${base} - Query letter.pdf`, label: 'Query letter', make: () => SD.proseToPDF([
      ...(f.contact ? [{ kind: 'meta', text: (f.author ? f.author + '\n' : '') + f.contact, style: { align: 'right', size: 10 } }, { kind: 'space', h: 14 }] : []),
      { kind: 'meta', text: new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }), style: { size: 10 } },
      ...(s.recipient || s.company ? [{ kind: 'meta', text: [s.recipient, s.company].filter(Boolean).join('\n'), style: { size: 10 } }] : []),
      { kind: 'space', h: 18 },
      ...String(s.letterEdited ? s.letter : draftLetter()).split(/\n{2,}/).map((t) => ({ kind: 'p', text: t })),
    ], { size: pageSize(), title: f.title + ' — query letter', author: f.author }) });
    return out;
  }

  function previewDoc(doc) {
    let blob;
    try { blob = doc.make(); } catch (e) { console.error(e); toast('Could not make ' + doc.label + '.'); return; }
    const url = URL.createObjectURL(blob);
    const w = window.open(url, '_blank');
    if (!w) download(doc.name, blob);
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  async function downloadPackage() {
    syncEditor();
    const docs = subDocs();
    if (!docs.length) { toast('Pick at least one part of the package.'); return; }
    const f = subFacts();
    const files = [];
    for (const doc of docs) { try { files.push([doc.name, doc.make()]); } catch (e) { console.error(e); toast('Could not make ' + doc.label + '.'); return; } }
    try {
      const JSZip = await SD.loadJSZip();
      const zip = new JSZip();
      for (const [n, b] of files) zip.file(n, b);
      download(safeName(f.title) + ' - Submission package.zip', await zip.generateAsync({ type: 'blob' }));
      toast(`Downloaded ${files.length} files in one ZIP.`);
    } catch (e) {
      // no zip library (offline the first time): download the files one by one
      for (const [n, b] of files) { download(n, b); await new Promise((r) => setTimeout(r, 400)); }
      toast(`Downloaded ${files.length} files.`);
    }
  }

  function renderSubmission(root) {
    const p = state.project;
    const s = submission();
    const f = subFacts();
    const changed = () => markDirty();
    const redraw = () => { const sc = $('#other-view').scrollTop; renderView(); $('#other-view').scrollTop = sc; };
    const counter = (t, target) => { const n = wordCountOf(t); return h('span', { class: 'sub-count' + (target && n > target ? ' over' : '') }, `${n} word${n === 1 ? '' : 's'}${target ? ' / about ' + target : ''}`); };
    const area = (val, set, rows, ph, target) => {
      let cnt = counter(val, target);
      const ta = h('textarea', { class: 'input', rows, value: val || '', placeholder: ph, oninput: (e) => { set(e.target.value); const n = counter(e.target.value, target); cnt.replaceWith(n); cnt = n; changed(); refreshLetter(); } });
      return h('div', { class: 'sub-field' }, ta, h('div', { class: 'sub-foot' }, cnt));
    };
    const line = (val, set, ph) => h('input', { class: 'input', value: val || '', placeholder: ph, oninput: (e) => { set(e.target.value); changed(); refreshLetter(); } });
    const letterBox = h('textarea', { class: 'input sub-letter', rows: 16, value: s.letterEdited ? s.letter : draftLetter(), oninput: (e) => { s.letter = e.target.value; s.letterEdited = true; changed(); letterNote.hidden = false; } });
    const letterNote = h('p', { class: 'muted small', hidden: !s.letterEdited }, 'You edited the letter, so it no longer follows the fields above. ', h('button', { class: 'linklike', onclick: () => { s.letterEdited = false; s.letter = ''; letterBox.value = draftLetter(); letterNote.hidden = true; changed(); } }, 'Rebuild it from the fields'));
    const refreshLetter = () => { if (!s.letterEdited) letterBox.value = draftLetter(); };
    const tp = f.tp;

    // what is missing
    const checks = [
      [!!f.d, 'A script to send', () => {}],
      [!!(tp.title && tp.author), 'Title page with title and your name', () => { if (f.d) { state.docId = f.d.id; state.view = 'title'; renderDocList(); renderView(); } }],
      [!!tp.contact, 'Contact details on the title page', () => { if (f.d) { state.docId = f.d.id; state.view = 'title'; renderDocList(); renderView(); } }],
      [!!p.logline, 'A logline', () => $('.sub-logline')?.focus()],
      [!!s.short, 'A short synopsis', () => $('.sub-short textarea')?.focus()],
      [!f.d || commentCount(f.d) === 0, 'No open comments left in the script', () => f.d && showAllComments(f.d)],
      [!f.d || !SD.currentRevision(f.d), 'Not in the middle of a production revision (marks are left out anyway)', () => {}],
    ];
    const sec = (title, sub, ...kids) => h('section', { class: 'chart-card sub-sec' }, h('h3', {}, title), sub ? h('p', { class: 'muted small' }, sub) : null, ...kids);
    const scripts = p.documents.filter((d) => d.kind === 'script');
    const stats = f.d ? characterStats(f.d).filter((c) => c.speeches) : [];
    const chosen = new Set(subCharacters().map((c) => c.name));
    const docs = subDocs();

    root.append(h('div', { class: 'view-pad sub' },
      h('div', { class: 'view-head' }, h('h2', {}, 'Submission package'),
        h('button', { class: 'btn primary', onclick: downloadPackage }, `⬇ Download package (${docs.length} file${docs.length === 1 ? '' : 's'})`)),
      h('p', { class: 'muted' }, 'Everything an agent, producer, contest or fund asks for, made from your project. Fill in what is missing, preview each part, then download one ZIP.'),
      h('div', { class: 'sub-grid' },
        h('div', { class: 'sub-main' },
          sec('The project', null,
            h('div', { class: 'sb-grid2' },
              h('label', {}, h('span', { class: 'lbl' }, 'Script'), h('select', { class: 'select', onchange: (e) => { s.scriptId = e.target.value; s.chars = null; changed(); redraw(); } }, scripts.map((d) => h('option', { value: d.id, selected: f.d && d.id === f.d.id }, d.name)))),
              h('label', {}, h('span', { class: 'lbl' }, 'What it is'), line(s.format, (v) => { s.format = v; }, f.fmt))),
            h('div', { class: 'sb-grid2' },
              h('label', {}, h('span', { class: 'lbl' }, 'Genre'), line(s.genre, (v) => { s.genre = v; }, 'e.g. family drama')),
              h('label', {}, h('span', { class: 'lbl' }, 'Comparable titles ("comps")'), line(s.comps, (v) => { s.comps = v; }, 'e.g. Aftersun meets Local Hero')))),
          sec('Logline', 'One or two sentences: who wants what, what stands in the way, what is at stake. It is the same logline as on Home.',
            h('div', { class: 'sub-field' }, h('textarea', { class: 'input sub-logline', rows: 3, value: p.logline || '', placeholder: 'On the last day before…', oninput: (e) => { p.logline = e.target.value; changed(); refreshLetter(); } }))),
          sec('Short synopsis', 'For the one-sheet: the story in one paragraph, including the ending.', h('div', { class: 'sub-short' }, area(s.short, (v) => { s.short = v; }, 6, 'Who, where, what goes wrong, and how it ends.', 150))),
          sec('Synopsis', 'One to two pages, start to finish. Draft it from your scene synopses, then make it read like a story.',
            area(s.long, (v) => { s.long = v; }, 12, 'The full story in prose, with the ending.', 900),
            h('button', { class: 'btn small', onclick: () => { const t = draftLongSynopsis(); if (!t) { toast('Your scenes have no synopses yet — add them in Outline or the scene panel.'); return; } if (s.long && !confirm('Replace the synopsis with a draft made from your scene synopses?')) return; s.long = t; changed(); redraw(); } }, 'Draft from scene synopses')),
          sec('Characters', 'The bios come from the Master Catalog: description, age, occupation, wants and needs.',
            stats.length ? h('div', { class: 'sub-chars' }, stats.slice(0, 14).map((c) => h('label', { class: 'check' },
              h('input', { type: 'checkbox', checked: chosen.has(c.name), onchange: (e) => { const cur = new Set(subCharacters().map((x) => x.name)); if (e.target.checked) cur.add(c.name); else cur.delete(c.name); s.chars = stats.map((x) => x.name).filter((n) => cur.has(n)); changed(); redraw(); } }),
              ' ', c.name, h('span', { class: 'muted small' }, ` · ${c.speeches} speeches`),
              (() => { const it = SD.findCatalogItem(p, 'character', c.name); return it && it.description ? null : h('button', { class: 'linklike small', onclick: (ev) => { ev.preventDefault(); openCatalogItem(it ? it.id : null, { category: 'character', name: c.name }); } }, ' add a description'); })()))) : h('p', { class: 'muted small' }, 'The script has no dialogue yet.')),
          sec('Query letter', 'Built from the fields on this page. Personalise it for each person you send it to.',
            h('div', { class: 'sb-grid2' },
              h('label', {}, h('span', { class: 'lbl' }, 'To (name)'), line(s.recipient, (v) => { s.recipient = v; }, 'e.g. Ms. Janssens')),
              h('label', {}, h('span', { class: 'lbl' }, 'Company / contest / fund'), line(s.company, (v) => { s.company = v; }, 'e.g. North Sea Pictures'))),
            h('label', { class: 'lbl' }, 'Why them? (optional, first paragraph)'), area(s.why, (v) => { s.why = v; }, 2, 'e.g. I loved your work on…'),
            h('label', { class: 'lbl' }, 'About you'), area(s.bio, (v) => { s.bio = v; }, 3, 'Two or three sentences: what you have written, made or won, and why you are the one to tell this story.', 80),
            h('label', { class: 'lbl' }, 'The letter'), letterBox, letterNote)),
        h('aside', { class: 'sub-side' },
          sec('In the package', null,
            h('div', { class: 'sub-parts' }, [['script', 'Full script (PDF)'], ['sample', 'Sample pages (PDF)'], ['onesheet', 'One-sheet (PDF)'], ['synopsis', 'Synopsis (PDF)'], ['bios', 'Character bios (PDF)'], ['letter', 'Query letter (PDF)']].map(([k, l]) => h('div', { class: 'sub-part' },
              h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: s.parts[k], onchange: (e) => { s.parts[k] = e.target.checked; changed(); redraw(); } }), ' ' + l),
              k === 'sample' ? h('select', { class: 'select small', title: 'How many pages', onchange: (e) => { s.samplePages = +e.target.value; changed(); redraw(); } }, [5, 10, 15, 20, 30].map((n) => h('option', { value: n, selected: n === s.samplePages }, n + ' pages'))) : null,
              s.parts[k] ? h('button', { class: 'btn ghost small', onclick: () => { const doc = subDocs().find((x) => x.key === k); if (doc) previewDoc(doc); } }, 'Preview') : null))),
            h('button', { class: 'btn primary sub-dl', onclick: downloadPackage }, '⬇ Download package')),
          sec('Before you send', null, h('ul', { class: 'sub-checks' }, checks.map(([ok, label, go]) => h('li', { class: ok ? 'ok' : 'todo' }, h('span', {}, ok ? '✓' : '○'), ok ? label : h('button', { class: 'linklike', onclick: go }, label))))),
          sec('Facts', null, h('p', { class: 'small' }, `${f.title} — ${f.pages} pages${f.d ? ' · ' + SD.getScenes(f.d).length + ' scenes' : ''} · ${wordCountOf(p.logline)} word logline`))))));
  }

  // =====================================================================
  // story fields: scene links, the Discover interview, setups & payoffs, gaps
  // =====================================================================
  // replaceChildren() would print null and arrays as text
  const fill = (el, ...kids) => { el.replaceChildren(...kids.flat(Infinity).filter((k) => k != null && k !== false && k !== '')); };
  const sceneLabel = (loc) => `Sc ${loc.scene.number} · ${(loc.scene.el.text || 'Untitled').toUpperCase().slice(0, 34)}`;

  function pickScene(anchor, c, done) {
    const p = state.project;
    const scripts = p.documents.filter((d) => d.kind === 'script');
    const upper = (c.name || '').trim().toUpperCase();
    const items = [];
    for (const d of scripts) {
      const scenes = SD.getScenes(d);
      const inIt = (s) => (c.category === 'character' ? SD.sceneCharacters(d, s).includes(upper) : c.category === 'location' ? SD.locationMatches(SD.parseSceneHeading(s.el.text).location, c.name) : (s.el.items || []).includes(c.id));
      // scenes the character / place / item is in come first, marked with ●
      const sorted = [...scenes.filter(inIt), ...scenes.filter((s) => !inIt(s))];
      for (const s of sorted) items.push({ label: `${inIt(s) ? '● ' : '   '}${scripts.length > 1 ? d.name + ' · ' : ''}${s.number}. ${(s.el.text || 'Untitled').toUpperCase()}`, run: () => done(s.id) });
    }
    if (!items.length) { toast('There are no scenes yet.'); return; }
    popupMenu(anchor, items);
  }

  function sceneLinksControl(c, f, changed) {
    const wrap = h('div', { class: 'scene-links' });
    const draw = () => {
      const ids = SD.sceneRefs(c.fields[f.key]);
      if (ids.length) wrap.closest('.fsection')?.querySelector(`.shown-hint[data-for="${f.key}"]`)?.remove();
      wrap.replaceChildren(
        ...ids.map((id) => {
          const loc = SD.findScene(state.project, id);
          return h('span', { class: 'chip scene-chip' + (loc ? '' : ' gone') },
            h('button', { class: 'chip-name', title: loc ? 'Open the scene' : 'This scene was deleted', onclick: () => loc && SD.ui.goToScene(loc.doc.id, id) }, loc ? sceneLabel(loc) : 'deleted scene'),
            h('button', { class: 'chip-x', 'aria-label': 'Remove scene', onclick: () => { const left = ids.filter((x) => x !== id); if (left.length) c.fields[f.key] = left; else delete c.fields[f.key]; if (f.tag) SD.tagScene(state.project, c.id, id, false); changed(); draw(); } }, '×'));
        }),
        h('button', { class: 'btn ghost small', onclick: (e) => pickScene(e.currentTarget, c, (id) => { const cur = SD.sceneRefs(c.fields[f.key]); if (!cur.includes(id)) c.fields[f.key] = [...cur, id]; if (f.tag) SD.tagScene(state.project, c.id, id, true); changed(); draw(); }) }, '+ Scene'));
    };
    draw();
    return wrap;
  }

  // ---------- Discover: one question at a time ----------
  function discoverSection(c) {
    const kind = SD.discoverKind(c.category);
    const bank = SD.DISCOVER[kind] || [];
    c.interview = Array.isArray(c.interview) ? c.interview : [];
    state.discSkip = state.discSkip || new Set();
    state.discCat = state.discCat || 'All';
    const cats = ['All', ...new Set(bank.map((x) => x.cat))];
    const body = h('div', { class: 'fbody disc' });
    let current = null;
    const count = h('span', { class: 'fcount' });
    const pick = () => {
      const asked = new Set(c.interview.map((x) => x.q));
      const pool = bank.filter((x) => (state.discCat === 'All' || x.cat === state.discCat) && !asked.has(x.q) && !state.discSkip.has(c.id + x.q));
      return pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
    };
    const draw = () => {
      const card = current
        ? h('div', { class: 'disc-card' },
          h('div', { class: 'disc-cat' }, current.cat),
          h('div', { class: 'disc-q' }, current.q),
          (() => { const ta = h('textarea', { class: 'input', rows: 3, placeholder: 'Answer as freely as you like — this is for you.' }); setTimeout(() => ta.focus(), 20); ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); ta.closest('.disc-card').querySelector('.btn.primary').click(); } }); return ta; })(),
          h('div', { class: 'row-gap' },
            h('button', { class: 'btn primary small', onclick: (e) => { const a = e.target.closest('.disc-card').querySelector('textarea').value.trim(); if (a) { c.interview.push({ id: SD.uid(), q: current.q, cat: current.cat, a, at: new Date().toISOString() }); markDirty(); } current = pick(); draw(); } }, 'Save & next'),
            h('button', { class: 'btn small', onclick: () => { state.discSkip.add(c.id + current.q); current = pick(); draw(); } }, 'Skip'),
            h('button', { class: 'btn ghost small', onclick: () => { current = null; draw(); } }, 'Stop')))
        : null;
      count.textContent = c.interview.length ? c.interview.length + ' answered' : '';
      fill(body, 
        h('p', { class: 'muted small' }, kind === 'character' ? 'Questions to get to know them better. Some will not matter; one might change the story.' : kind === 'location' ? 'Questions to find out what this place means.' : 'Questions about why this thing is in the story.'),
        h('div', { class: 'row-gap' },
          h('button', { class: 'btn small', onclick: () => { current = pick(); if (!current) toast('You have answered (or skipped) every question here. Try another group, or write your own.'); draw(); } }, '🎲 Ask me something'),
          h('select', { class: 'select small', title: 'Kind of question', onchange: (e) => { state.discCat = e.target.value; if (current) current = pick(); draw(); } }, cats.map((x) => h('option', { value: x, selected: x === state.discCat }, x === 'All' ? 'Any kind of question' : x))),
          h('button', { class: 'btn ghost small', onclick: async () => { const q = await promptText('Your own question', ''); if (q && q.trim()) { current = { q: q.trim(), cat: 'Your question' }; draw(); } } }, '+ My own question')),
        card,
        c.interview.length ? h('div', { class: 'disc-list' }, c.interview.slice().reverse().map((x) => h('div', { class: 'disc-item' },
          h('div', { class: 'disc-iq' }, x.q, h('button', { class: 'chip-x', title: 'Delete', 'aria-label': 'Delete answer', onclick: () => { c.interview = c.interview.filter((y) => y !== x); markDirty(); draw(); } }, '×')),
          autoGrow(h('textarea', { class: 'input', rows: 1, value: x.a, oninput: (e) => { x.a = e.target.value; markDirty(); } }))))) : null);
    };
    draw();
    return h('details', { class: 'fsection', open: true },
      h('summary', {}, 'Discover', count),
      body);
  }

  // ---------- what the story writes down but never shows ----------
  function storyGaps(d) {
    const p = state.project;
    const out = [];
    if (!d) return out;
    const stats = characterStats(d).filter((c) => c.speeches);
    const items = p.catalog;
    const open = (it) => () => openCatalogItem(it.id);
    const main = stats.slice(0, 6).map((s) => SD.findCatalogItem(p, 'character', s.name)).filter(Boolean);
    const lead = items.find((c) => c.category === 'character' && c.fields.function === 'Protagonist') || main[0];
    if (lead && !lead.fields.stakesStart && !lead.fields.stakesMid && !lead.fields.stakesEnd) out.push({ icon: '⚖', text: `${lead.name} (the lead) has no stakes yet — what could they lose?`, go: open(lead) });
    for (const c of items.filter((x) => x.category === 'character')) {
      const f = c.fields;
      const norm = (t) => String(t || '').toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').trim();
      if (f.want && f.need && norm(f.want) === norm(f.need)) out.push({ icon: '=', text: `${c.name}: want and need are the same. The need is usually something they do not know they need.`, go: open(c) });
      for (const [k, sk, label] of [['need', 'needScenes', 'need is never shown'], ['wound', 'woundScenes', 'wound is never shown'], ['line', 'lineScenes', 'line is never crossed']]) if (String(f[k] || '').trim() && !SD.sceneRefs(f[sk]).length) out.push({ icon: '◌', text: `${c.name}: the ${label} on screen`, go: open(c) });
    }
    // two characters chasing the same thing
    const wants = items.filter((x) => x.category === 'character' && x.fields.want).map((c) => ({ c, words: new Set(String(c.fields.want).toLowerCase().match(/[\p{L}]{4,}/gu) || []) }));
    for (let i = 0; i < wants.length; i++) for (let j = i + 1; j < wants.length; j++) {
      const a = wants[i].words, b = wants[j].words;
      const both = [...a].filter((w) => b.has(w)).length;
      if (a.size && b.size && both / Math.min(a.size, b.size) >= 0.6) out.push({ icon: '≈', text: `${wants[i].c.name} and ${wants[j].c.name} want nearly the same thing — rivals, or one character too many?`, go: open(wants[i].c) });
    }
    for (const it of items.filter((x) => SD.itemStates(x).length)) if (SD.stateProblems(p, it).some((t) => /backwards|deleted/.test(t))) out.push({ icon: '↺', text: `${it.name}: its continuity goes backwards`, go: open(it) });
    for (const c of main) {
      if (!SD.costumesOf(p, c.id).length) continue;
      const bare = characterScenes(c.name).filter((u) => u.doc === d && !SD.wornIn(p, c.id, u.scene.id).length).length;
      if (bare) out.push({ icon: '👗', text: `${c.name} has no costume set in ${bare} scene${bare === 1 ? '' : 's'}`, go: open(c) });
    }
    const unpaid = items.filter((it) => SD.sceneRefs(it.fields.setupScenes).length && !SD.sceneRefs(it.fields.payoffScenes).length);
    if (unpaid.length) out.push({ icon: '🔫', text: `${unpaid.length} thing${unpaid.length === 1 ? ' is' : 's are'} planted but never paid off: ${unpaid.slice(0, 3).map((x) => x.name).join(', ')}`, go: () => { state.docId = d.id; state.view = 'reports'; state.reportTab = 'setups'; renderDocList(); renderView(); } });
    return out;
  }

  // ---------- reports ----------
  function setupsReport(d) {
    const p = state.project;
    const scenes = SD.getScenes(d);
    const pos = new Map(scenes.map((s, i) => [s.id, i]));
    const label = (id) => { const loc = SD.findScene(p, id); return loc ? (loc.doc === d ? 'Sc ' + loc.scene.number : loc.doc.name + ' sc ' + loc.scene.number) : 'deleted'; };
    const planted = p.catalog.filter((it) => SD.sceneRefs(it.fields.setupScenes).length || SD.sceneRefs(it.fields.payoffScenes).length);
    const rows = planted.map((it) => {
      const set = SD.sceneRefs(it.fields.setupScenes), pay = SD.sceneRefs(it.fields.payoffScenes);
      const first = (ids) => Math.min(...ids.map((id) => (pos.has(id) ? pos.get(id) : Infinity)));
      let status = '✓ planted and paid off';
      if (!pay.length) status = '⚠ planted, never paid off';
      else if (!set.length) status = '⚠ pays off without a setup';
      else if (first(pay) < first(set)) status = '⚠ pays off before it is planted';
      return { it, set, pay, status, ok: status.startsWith('✓') };
    }).sort((a, b) => Number(a.ok) - Number(b.ok));
    const chars = p.catalog.filter((c) => c.category === 'character' && ['need', 'wound', 'secret', 'line'].some((k) => String(c.fields[k] || '').trim()));
    const thread = (c, k, sk) => (String(c.fields[k] || '').trim() ? (SD.sceneRefs(c.fields[sk]).length ? '✓ ' + SD.sceneRefs(c.fields[sk]).map(label).join(', ') : '◌ not on screen') : '—');
    return h('div', { class: 'setups' },
      h('section', { class: 'chart-card' }, h('h3', {}, 'Setups & payoffs'),
        h('p', { class: 'muted small' }, 'Every prop, costume or sound that matters later should be planted first. Link the scenes on an item’s catalog page, under “In the story”.'),
        rows.length ? h('table', { class: 'report' }, h('thead', {}, h('tr', {}, ['Item', 'Planted in', 'Pays off in', ''].map((x) => h('th', {}, x)))),
          h('tbody', {}, rows.map((r) => h('tr', { class: r.ok ? '' : 'warn-row' },
            h('td', {}, h('button', { class: 'linklike', onclick: () => openCatalogItem(r.it.id) }, r.it.name), h('span', { class: 'muted small' }, ' · ' + SD.categoryById(r.it.category).one)),
            h('td', {}, r.set.map(label).join(', ') || '—'), h('td', {}, r.pay.map(label).join(', ') || '—'), h('td', {}, r.status)))))
          : h('p', { class: 'muted' }, 'Nothing is planted yet. Open a prop in the Master Catalog and link the scene where it first appears and the scene where it matters.')),
      h('section', { class: 'chart-card' }, h('h3', {}, 'Character threads'),
        h('p', { class: 'muted small' }, 'What you wrote about each character, and whether the script shows it.'),
        chars.length ? h('table', { class: 'report' }, h('thead', {}, h('tr', {}, ['Character', 'Need — learned in', 'Wound — seen in', 'Secret — revealed in', 'Line — crossed in'].map((x) => h('th', {}, x)))),
          h('tbody', {}, chars.map((c) => h('tr', {}, h('td', {}, h('button', { class: 'linklike', onclick: () => openCatalogItem(c.id) }, c.name)),
            h('td', {}, thread(c, 'need', 'needScenes')), h('td', {}, thread(c, 'wound', 'woundScenes')), h('td', {}, thread(c, 'secret', 'secretScenes')), h('td', {}, thread(c, 'line', 'lineScenes'))))))
          : h('p', { class: 'muted' }, 'Fill in a character’s need, wound, secret or line in the Master Catalog (Story core, Wound, Secrets) to follow them here.')));
  }

  function whoWantsWhat(d) {
    const p = state.project;
    const cast = characterStats(d).filter((c) => c.speeches).slice(0, 8).map((s) => SD.findCatalogItem(p, 'character', s.name) || { name: s.name, fields: {}, missing: true });
    const any = cast.some((c) => c.fields.want || c.fields.need || c.fields.stakesStart || c.fields.stakesEnd);
    const gaps = storyGaps(d);
    return h('section', { class: 'chart-card' }, h('h3', {}, 'Who wants what'),
      h('p', { class: 'muted small' }, 'The main characters side by side. Strong casts want different, colliding things — and each has something to lose.'),
      any ? h('div', { class: 'chart-scroll' }, h('table', { class: 'report wants' }, h('thead', {}, h('tr', {}, ['Character', 'Wants', 'Needs', 'Could lose (climax)', 'Contradiction'].map((x) => h('th', {}, x)))),
        h('tbody', {}, cast.map((c) => h('tr', {},
          h('td', {}, h('button', { class: 'linklike', onclick: () => openCatalogItem(c.missing ? null : c.id, { category: 'character', name: c.name }) }, c.name)),
          h('td', {}, c.fields.want || h('span', { class: 'muted' }, '—')), h('td', {}, c.fields.need || h('span', { class: 'muted' }, '—')),
          h('td', {}, c.fields.stakesEnd || c.fields.stakesMid || c.fields.stakesStart || h('span', { class: 'muted' }, '—')),
          h('td', {}, c.fields.contradiction || h('span', { class: 'muted' }, '—')))))))
        : h('p', { class: 'muted' }, 'Open a character in the Master Catalog and fill in “Story core” and “Stakes” to compare them here.'),
      gaps.length ? h('ul', { class: 'gap-list' }, gaps.map((g) => h('li', {}, h('span', {}, g.icon), ' ', h('button', { class: 'linklike', onclick: g.go }, g.text)))) : null);
  }

  // =====================================================================
  // costumes, continuity states, shoot days and per-scene counts
  // =====================================================================
  const sceneShort = (loc) => `Sc ${loc.scene.number} · ${(loc.scene.el.text || 'Untitled').toUpperCase().slice(0, 30)}`;

  // which costumes does a character wear in a scene? A popup to change it.
  function costumeMenu(anchor, ch, sceneId, done) {
    const p = state.project;
    const costumes = SD.costumesOf(p, ch.id);
    const worn = new Set(SD.wornIn(p, ch.id, sceneId).map((w) => w.id));
    const scenes = characterScenes(ch.name);
    const k = scenes.findIndex((x) => x.scene.id === sceneId);
    const here = scenes[k];
    const prev = k > 0 && scenes[k - 1].doc === here.doc ? scenes[k - 1] : null;
    const items = costumes.map((w) => ({ label: (worn.has(w.id) ? '✓ ' : '   ') + (w.name || 'Unnamed costume'), run: () => { SD.setWorn(p, w, sceneId, !worn.has(w.id)); markDirty(); done(); } }));
    if (costumes.length) items.push('-');
    if (prev) items.push({ label: 'Same as the scene before (sc ' + prev.scene.number + ')', run: () => { const was = new Set(SD.wornIn(p, ch.id, prev.scene.id).map((w) => w.id)); for (const w of costumes) SD.setWorn(p, w, sceneId, was.has(w.id)); markDirty(); done(); } });
    if (here && worn.size) items.push({ label: 'Wear this from here to the end', run: () => { for (const x of scenes.slice(k + 1).filter((x) => x.doc === here.doc)) for (const w of costumes) SD.setWorn(p, w, x.scene.id, worn.has(w.id)); markDirty(); done(); } });
    items.push({
      label: 'New costume…', run: async () => {
        const name = await promptText('New costume', `${ch.name} — costume ${costumes.length + 1}`);
        if (!name || !name.trim()) return;
        const w = SD.newCatalogItem('wardrobe', name.trim());
        w.links.usedBy = [ch.id];
        p.catalog.push(w);
        SD.setWorn(p, w, sceneId, true);
        markDirty(); renderDocList(); done();
      },
    });
    popupMenu(anchor, items);
  }

  const costumeChip = (w, n, onRemove) => h('span', { class: 'chip costume-chip', style: `--chip:${SD.categoryById('wardrobe').color}` },
    h('button', { class: 'chip-name', title: 'Open the costume', onclick: () => openCatalogItem(w.id) }, n ? h('b', { class: 'costume-n' }, n) : null, w.name || 'Unnamed'),
    onRemove ? h('button', { class: 'chip-x', 'aria-label': 'Take off ' + w.name, title: 'Not worn in this scene', onclick: onRemove }, '×') : null);

  // the character's costume plot: every scene they are in, and what they wear
  function costumePlotSection(c) {
    if (c.category !== 'character') return null;
    const p = state.project;
    const body = h('div', { class: 'fbody' });
    const count = h('span', { class: 'fcount' });
    const draw = () => {
      const scenes = characterScenes(c.name);
      const costumes = SD.costumesOf(p, c.id);
      const num = new Map(costumes.map((w, i) => [w.id, i + 1]));
      let changes = 0, missing = 0, prev = null, prevDoc = null;
      const rows = scenes.map((u) => {
        const worn = SD.wornIn(p, c.id, u.scene.id);
        const key = worn.map((w) => w.id).sort().join();
        if (!key && costumes.length) missing++;
        if (key && prev !== null && prevDoc === u.doc && key !== prev) changes++;
        if (key) { prev = key; prevDoc = u.doc; }
        return h('tr', { class: key || !costumes.length ? '' : 'warn-row' },
          h('td', { class: 'scene-num' }, u.scene.number),
          h('td', {}, h('button', { class: 'linklike', onclick: () => SD.ui.goToScene(u.doc.id, u.scene.id) }, (u.scene.el.text || 'Untitled').toUpperCase())),
          h('td', {}, h('div', { class: 'scene-links' },
            worn.map((w) => costumeChip(w, num.get(w.id), () => { SD.setWorn(p, w, u.scene.id, false); markDirty(); draw(); })),
            h('button', { class: 'btn ghost small', onclick: (e) => costumeMenu(e.currentTarget, c, u.scene.id, draw) }, worn.length ? '+' : '+ Costume'))));
      });
      count.textContent = costumes.length ? `${costumes.length} costume${costumes.length === 1 ? '' : 's'}${changes ? ' · ' + changes + ' change' + (changes === 1 ? '' : 's') : ''}` : '';
      fill(body, 
        h('p', { class: 'muted small' }, 'What they wear in each scene. A character can have as many costumes as you like, and wear several at once (a coat over a uniform). Every costume is a Wardrobe item in the catalog, tagged in the scenes it is worn in.'),
        costumes.length ? h('div', { class: 'scene-links costume-list' }, costumes.map((w) => costumeChip(w, num.get(w.id)))) : null,
        missing && costumes.length ? h('p', { class: 'sec-check' }, `↗ No costume set in ${missing} scene${missing === 1 ? '' : 's'}.`) : null,
        scenes.length ? h('table', { class: 'report costume-plot' }, h('tbody', {}, rows))
          : h('p', { class: 'muted small' }, (c.name || 'This character') + ' is not in any scene yet.'),
        h('div', { class: 'row-gap' }, h('button', {
          class: 'btn ghost small', onclick: async () => {
            const name = await promptText('New costume', `${c.name} — costume ${costumes.length + 1}`);
            if (!name || !name.trim()) return;
            const w = SD.newCatalogItem('wardrobe', name.trim());
            w.links.usedBy = [c.id];
            p.catalog.push(w);
            markDirty(); renderDocList(); draw();
          },
        }, '+ New costume')));
    };
    draw();
    return h('details', { class: 'fsection', open: SD.costumesOf(p, c.id).length > 0 }, h('summary', {}, 'Costumes', count), body);
  }

  // how a thing changes through the story: clean -> muddy (sc 4) -> torn (sc 9)
  function statesSection(c) {
    if (!SD.STATE_CATEGORIES.has(c.category)) return null;
    c.states = SD.itemStates(c);
    const p = state.project;
    const body = h('div', { class: 'fbody' });
    const count = h('span', { class: 'fcount' });
    const draw = () => {
      const problems = SD.stateProblems(p, c);
      count.textContent = c.states.length ? c.states.length + ' state' + (c.states.length === 1 ? '' : 's') : '';
      fill(body, 
        h('p', { class: 'muted small' }, 'List how it looks, in story order, and the scene each look starts in — e.g. new, muddy (sc 4), torn (sc 9). The scene panel then shows the state in every scene, and Reports → Continuity warns when it goes backwards.'),
        problems.map((t) => h('p', { class: 'sec-check' }, '↗ ' + t)),
        h('div', { class: 'state-list' }, c.states.map((st, k) => {
          const loc = st.from ? SD.findScene(p, st.from) : null;
          return h('div', { class: 'state-row' },
            h('span', { class: 'state-n' }, k + 1),
            h('div', { class: 'state-main' },
              h('input', { class: 'input', value: st.label || '', placeholder: k ? 'e.g. muddy, torn, healed' : 'e.g. new, clean, fresh cut', oninput: (e) => { st.label = e.target.value; markDirty(); } }),
              h('input', { class: 'input small-input', value: st.note || '', placeholder: 'Details for the crew (which sleeve, how much blood…)', oninput: (e) => { st.note = e.target.value; markDirty(); } })),
            h('div', { class: 'state-scene' },
              h('button', { class: 'btn small' + (loc ? '' : ' ghost'), title: 'The scene this starts in', onclick: (e) => pickScene(e.currentTarget, c, (id) => { st.from = id; markDirty(); draw(); }) }, loc ? 'from ' + sceneShort(loc) : st.from ? 'deleted scene' : k ? 'Starts in…' : 'from the start'),
              st.from ? h('button', { class: 'chip-x', title: 'From the start', 'aria-label': 'Clear the scene', onclick: () => { delete st.from; markDirty(); draw(); } }, '×') : null),
            h('div', { class: 'state-tools' },
              k ? h('button', { class: 'icon-btn', title: 'Move up', 'aria-label': 'Move up', onclick: () => { c.states.splice(k, 1); c.states.splice(k - 1, 0, st); markDirty(); draw(); } }, '↑') : null,
              h('button', { class: 'icon-btn', title: 'Remove', 'aria-label': 'Remove state', onclick: () => { c.states.splice(k, 1); markDirty(); draw(); } }, '×')));
        })),
        h('button', { class: 'btn ghost small', onclick: () => { c.states.push({ id: SD.uid(), label: '' }); markDirty(); draw(); body.querySelector('.state-row:last-child input')?.focus(); } }, '+ Add a state'));
    };
    draw();
    return h('details', { class: 'fsection', open: c.states.length > 0 || state.openSections?.has(c.category + 'states') }, h('summary', {}, 'Changes through the story', count), body);
  }

  // shoot days from the schedule
  function shootDaysControl(c, f, changed) {
    const p = state.project;
    const wrap = h('div', { class: 'scene-links' });
    const scheds = p.documents.filter((d) => d.kind === 'schedule');
    const find = (id) => { for (const d of scheds) { const i = d.days.findIndex((x) => x.id === id); if (i >= 0) return { d, i, day: d.days[i] }; } return null; };
    const label = (x) => `${scheds.length > 1 ? x.d.name + ' · ' : ''}Day ${x.i + 1}${x.day.date ? ' · ' + x.day.date : ''}`;
    const draw = () => {
      const ids = Array.isArray(c.fields[f.key]) ? c.fields[f.key] : [];
      if (!scheds.some((d) => d.days.length)) { wrap.replaceChildren(h('span', { class: 'muted small' }, 'Make a shooting schedule with shoot days first.')); return; }
      wrap.replaceChildren(
        ...ids.map((id) => { const x = find(id); return h('span', { class: 'chip scene-chip' + (x ? '' : ' gone') }, h('span', { class: 'chip-name' }, x ? label(x) : 'deleted day'), h('button', { class: 'chip-x', 'aria-label': 'Remove day', onclick: () => { const left = ids.filter((y) => y !== id); if (left.length) c.fields[f.key] = left; else delete c.fields[f.key]; changed(); draw(); } }, '×')); }),
        h('button', {
          class: 'btn ghost small', onclick: (e) => popupMenu(e.currentTarget, [
            ...scheds.flatMap((d) => d.days.map((day, i) => ({ label: (ids.includes(day.id) ? '✓ ' : '   ') + label({ d, i, day }), run: () => { c.fields[f.key] = ids.includes(day.id) ? ids.filter((y) => y !== day.id) : [...ids, day.id]; if (!c.fields[f.key].length) delete c.fields[f.key]; if (c.fields.booking !== 'Only some days') c.fields.booking = 'Only some days'; changed(); draw(); } }))),
          ]),
        }, '+ Day'));
    };
    draw();
    return wrap;
  }

  // a number per scene (extras)
  function countsControl(c, f, changed) {
    const p = state.project;
    const wrap = h('div', { class: 'counts' });
    const draw = () => {
      const usage = SD.catalogUsage(p).get(c.id) || [];
      const o = c.fields[f.key] && typeof c.fields[f.key] === 'object' ? c.fields[f.key] : {};
      fill(wrap, 
        usage.length ? h('table', { class: 'report counts-table' }, h('tbody', {}, usage.map((u) => h('tr', {},
          h('td', { class: 'scene-num' }, u.scene.number),
          h('td', {}, h('button', { class: 'linklike', onclick: () => SD.ui.goToScene(u.doc.id, u.scene.id) }, (u.scene.el.text || 'Untitled').toUpperCase())),
          h('td', {}, h('input', { class: 'input count-input', type: 'number', min: 0, value: o[u.scene.id] != null ? o[u.scene.id] : '', placeholder: c.fields.quantity || '1', oninput: (e) => { const v = e.target.value; const next = Object.assign({}, c.fields[f.key] || {}); if (v === '') delete next[u.scene.id]; else next[u.scene.id] = Math.max(0, parseInt(v, 10) || 0); if (Object.keys(next).length) c.fields[f.key] = next; else delete c.fields[f.key]; changed(); } })),
          h('td', {}, h('button', { class: 'chip-x', title: 'Not in this scene', 'aria-label': 'Remove from scene', onclick: () => { SD.tagScene(p, c.id, u.scene.id, false); if (c.fields[f.key]) { delete c.fields[f.key][u.scene.id]; if (!Object.keys(c.fields[f.key]).length) delete c.fields[f.key]; } changed(); draw(); } }, '×'))))))
          : h('p', { class: 'muted small' }, 'Not in any scene yet.'),
        h('button', { class: 'btn ghost small', onclick: (e) => pickScene(e.currentTarget, c, (id) => { SD.tagScene(p, c.id, id, true); changed(); draw(); }) }, '+ Scene'));
    };
    draw();
    return wrap;
  }

  // ---------- the scene panel: costumes and the state of everything ----------
  function sceneContinuitySection(d, sc) {
    const p = state.project;
    const names = SD.sceneCharacters(d, sc);
    const chars = names.map((n) => SD.findCatalogItem(p, 'character', n)).filter(Boolean);
    const box = h('div', { class: 'ins-section' });
    const draw = () => {
      const wornAll = chars.flatMap((ch) => SD.wornIn(p, ch.id, sc.id));
      const ids = [...new Set([...(sc.el.items || []), ...wornAll.map((w) => w.id)])];
      const stated = ids.map(catalogById).filter((it) => it && SD.itemStates(it).length).map((it) => ({ it, at: SD.stateAt(p, it, sc.id) })).filter((x) => x.at);
      fill(box, 
        h('label', { class: 'lbl' }, 'Costumes & continuity'),
        chars.length ? h('div', { class: 'cont-list' }, chars.map((ch) => {
          const worn = SD.wornIn(p, ch.id, sc.id);
          return h('div', { class: 'cont-row' },
            h('span', { class: 'cont-who' }, ch.name),
            h('div', { class: 'scene-links' },
              worn.map((w) => costumeChip(w, null, () => { SD.setWorn(p, w, sc.id, false); markDirty(); draw(); })),
              h('button', { class: 'btn ghost small', title: 'What ' + ch.name + ' wears in this scene', onclick: (e) => costumeMenu(e.currentTarget, ch, sc.id, () => { draw(); }) }, worn.length ? '+' : '+ Costume')));
        })) : null,
        stated.length ? h('ul', { class: 'state-now' }, stated.map(({ it, at }) => h('li', {},
          h('button', { class: 'linklike', onclick: () => openCatalogItem(it.id) }, it.name), ': ',
          h('b', {}, at.state.label || 'state ' + (at.index + 1)),
          at.state.note ? h('span', { class: 'muted' }, ' — ' + at.state.note) : null))) : null,
        !chars.length && !stated.length ? h('p', { class: 'muted small' }, 'Costumes appear here once characters speak in this scene.') : null,
        (() => {
          const loc = p.catalog.find((x) => x.category === 'location' && SD.locationMatches && SD.locationMatches(SD.parseSceneHeading(sc.el.text).location, x.name));
          const ids = [...chars.map((x) => x.worldRef), loc && loc.worldRef, ...SD.wikiLinks((sc.el.synopsis || '') + ' ' + (sc.el.notes || '')).map((n) => { const pg = SD.world.pageByName(n); return pg && pg.id; })].filter(Boolean);
          const facts = ids.length ? SD.world.canonFor(ids) : [];
          return facts.length ? canonBox(facts) : null;
        })());
    };
    draw();
    return box;
  }

  // ---------- Reports → Continuity ----------
  function continuityReport(d) {
    const p = state.project;
    const scenes = SD.getScenes(d);
    const chars = p.catalog.filter((c) => c.category === 'character' && SD.costumesOf(p, c.id).length);
    const plot = chars.length ? h('div', { class: 'chart-scroll' }, h('table', { class: 'report costume-matrix' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Character'), scenes.map((s) => h('th', { title: (s.el.text || '').toUpperCase() }, s.number)))),
      h('tbody', {}, chars.map((c) => {
        const num = new Map(SD.costumesOf(p, c.id).map((w, i) => [w.id, i + 1]));
        const upper = c.name.trim().toUpperCase();
        return h('tr', {}, h('td', {}, h('button', { class: 'linklike', onclick: () => openCatalogItem(c.id) }, c.name)),
          scenes.map((s) => {
            const inIt = SD.sceneCharacters(d, s).includes(upper) || (s.el.items || []).includes(c.id);
            const worn = SD.wornIn(p, c.id, s.id);
            if (!inIt && !worn.length) return h('td', {});
            return h('td', { class: worn.length ? 'cm-on' : 'cm-missing', title: worn.map((w) => w.name).join(' + ') || 'No costume set' }, worn.length ? worn.map((w) => num.get(w.id)).join('+') : '?');
          }));
      }))),
    h('div', { class: 'cm-legend' }, chars.map((c) => h('div', {}, h('b', {}, c.name + ': '), SD.costumesOf(p, c.id).map((w, i) => `${i + 1} = ${w.name}`).join(' · ')))))
      : h('p', { class: 'muted' }, 'No costumes yet. Open a character in the Master Catalog and plan their costumes under “Costumes”, or use the scene panel next to the script.');
    const items = p.catalog.filter((it) => SD.itemStates(it).length);
    const chain = (it) => SD.itemStates(it).map((st, k) => { const loc = st.from ? SD.findScene(p, st.from) : null; return `${st.label || 'state ' + (k + 1)} (${loc ? 'sc ' + loc.scene.number : st.from ? 'deleted scene' : 'start'})`; }).join(' → ');
    return h('div', { class: 'setups' },
      h('section', { class: 'chart-card' }, h('h3', {}, 'Costume plot'), h('p', { class: 'muted small' }, 'Which costume each character wears in each scene. ? means they are in the scene but no costume is set.'), plot),
      h('section', { class: 'chart-card' }, h('h3', {}, 'Changes through the story'),
        h('p', { class: 'muted small' }, 'Costumes, wounds, props and vehicles that change, and the scene each change starts in.'),
        items.length ? h('table', { class: 'report' }, h('thead', {}, h('tr', {}, ['Item', 'States', ''].map((x) => h('th', {}, x)))),
          h('tbody', {}, items.map((it) => { const probs = SD.stateProblems(p, it); return h('tr', { class: probs.length ? 'warn-row' : '' },
            h('td', {}, h('button', { class: 'linklike', onclick: () => openCatalogItem(it.id) }, it.name), h('span', { class: 'muted small' }, ' · ' + SD.categoryById(it.category).one)),
            h('td', {}, chain(it)), h('td', {}, probs.length ? '⚠ ' + probs.join(' ') : '✓')); })))
          : h('p', { class: 'muted' }, 'Nothing changes yet. Open a costume, makeup look or prop and add its states under “Changes through the story”.')));
  }

  // =====================================================================
  // GitHub sync: push this project to a private repo, pull it on another device
  // =====================================================================
  const syncFolder = () => (state.project.sync && state.project.sync.folder) || null;
  const ago = (iso) => {
    if (!iso) return '';
    const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
    return s < 60 ? 'just now' : s < 3600 ? Math.round(s / 60) + ' min ago' : s < 86400 ? Math.round(s / 3600) + ' h ago' : new Date(iso).toLocaleDateString();
  };
  // what the ☁ button is about: the world when it is on screen, otherwise the project
  const syncTarget = () => {
    const w = isWorld() && SD.world.current();
    return w ? { obj: w, folder: w.sync && w.sync.folder, world: true, name: 'world' } : { obj: state.project, folder: syncFolder(), world: false, name: 'project' };
  };
  // where the work is: on GitHub, in a project file, or only in this browser
  function whereIs() {
    const c = SD.sync.creds(), t = syncTarget(), folder = t.folder;
    const rec = c && folder ? SD.sync.record(folder) : null;
    return { c, t, folder, rec, linked: !!rec, onGitHub: !!rec && rec.modified === t.obj.modified };
  }
  // can the page be closed without losing anything that is not somewhere else too?
  function workIsSafe() {
    const w = whereIs();
    if (w.t.world) return true; // a world lives in this browser's library
    return w.linked ? w.onGitHub : !state.dirty || isEmptyProject(state.project);
  }
  // the main button: Push for a project on GitHub, Save for one that is not
  function primarySave() {
    const w = whereIs();
    if (w.t.world) return w.c ? syncWorldPush() : SD.world.download(SD.world.current());
    return w.linked ? syncPush() : saveProject(false);
  }

  function renderSyncState() {
    const b = $('#sync-btn');
    if (!b || !state.project) return;
    const { c, t, folder, rec, linked, onGitHub } = whereIs();
    const ahead = linked && !onGitHub;
    b.classList.toggle('ahead', !!ahead);
    b.classList.toggle('synced', !!rec && !ahead);
    // on GitHub, ☁ is the main button and Save goes into Export
    b.classList.toggle('primary', !!ahead);
    b.classList.toggle('ghost', !ahead);
    const saveBtn = $('.menu [data-action="save"]');
    if (saveBtn) saveBtn.hidden = linked || t.world;
    const el = $('#save-state');
    if (el) {
      const st = t.world
        ? (linked ? (onGitHub ? ['ok', 'World on GitHub', 'This world is the same as on GitHub.'] : ['dirty', 'World not on GitHub yet', 'The world is kept in this browser. Push it (☁) to have it on your other devices.']) : ['local', 'World in this browser', 'This world is kept in this browser. Push it to GitHub (☁) or download it to keep it safe.'])
        : linked
          ? (onGitHub ? ['ok', 'On GitHub', `Everything is on GitHub (${c.repo}/${folder}). You can close the page.`] : ['dirty', 'Not on GitHub yet', 'Your changes are kept in this browser. Push them (☁ or Ctrl+S) to have them on GitHub and your other devices.'])
          : state.fileName
            ? (state.dirty ? ['dirty', 'Unsaved changes', `${state.fileName}\nYour changes are kept in this browser. Save (Ctrl+S) to write them to the file.`] : ['ok', 'Saved', state.fileName])
            : isEmptyProject(state.project) ? ['local', 'In this browser', 'Kept in this browser. Save it to a file or push it to GitHub (☁) to keep it safe.']
              : ['dirty', 'Only in this browser', 'Your work is kept in this browser only. Save it to a file, or push it to GitHub (☁), to keep it safe.'];
      el.replaceChildren(h('span', { class: 'save-dot ' + st[0] }), h('span', { class: 'save-text' }, st[1]));
      el.title = st[2];
    }
    b.querySelector('.sync-label').textContent = !c || !folder ? 'Sync' : !rec ? 'Push' : ahead ? 'Push' : 'Synced';
    b.title = !c ? 'Keep your projects and worlds in a private GitHub repository and open them on your other devices'
      : !folder ? 'Push this ' + t.name + ' to GitHub (' + c.repo + ')'
        : !rec ? `Not on GitHub yet: push it to ${c.repo}/${folder}`
          : ahead ? `Changes on this device that are not on GitHub yet. Last synced ${ago(rec.at)}.` : `Same as GitHub (${c.repo}/${folder}), synced ${ago(rec.at)}.`;
  }

  function syncMenu(anchor) {
    const c = SD.sync.creds();
    if (!c) { connectGitHub().then((ok) => { if (ok && (isEmptyProject(state.project) || !syncFolder())) openFromGitHub(); }); return; }
    if (syncTarget().world) {
      const w = SD.world.current(), wf = w.sync && w.sync.folder;
      popupMenu(anchor, [
        { label: '⬆  Push the world' + (wf ? ' to GitHub' : ' to GitHub…'), run: () => syncWorldPush() },
        wf ? { label: '⬇  Get the latest world from GitHub', run: () => syncWorldPull(wf) } : null,
        '-',
        { label: 'Open from GitHub…', run: () => openFromGitHub() },
        { label: 'Sync settings…', run: () => connectGitHub() },
      ].filter(Boolean));
      return;
    }
    const folder = syncFolder();
    const empty = isEmptyProject(state.project);
    popupMenu(anchor, [
      empty ? { label: '📂  Open a project from GitHub…', run: () => openFromGitHub() } : null,
      empty ? '-' : null,
      { label: '⬆  Push ' + (folder ? 'to GitHub' : 'this project to GitHub…'), run: () => syncPush() },
      folder ? { label: '⬇  Get the latest from GitHub', run: () => syncPull() } : null,
      '-',
      empty ? null : { label: 'Open a project from GitHub…', run: () => openFromGitHub() },
      { label: 'Sync settings…', run: () => connectGitHub() },
    ].filter(Boolean));
  }

  async function connectGitHub() {
    const c = SD.sync.creds() || {};
    const repo = h('input', { class: 'input', value: c.repo || '', placeholder: 'your-name/my-scripts', autocomplete: 'off', spellcheck: false });
    const branch = h('input', { class: 'input', value: c.branch || 'main', autocomplete: 'off', spellcheck: false });
    const token = h('input', { class: 'input', type: 'password', value: c.token || '', placeholder: 'github_pat_…', autocomplete: 'off', spellcheck: false });
    const folder = h('input', { class: 'input', value: syncFolder() || '', placeholder: isEmptyProject(state.project) ? 'set when you push a project' : SD.sync.slug(state.project.title), autocomplete: 'off', spellcheck: false });
    const msg = h('p', { class: 'small sync-msg' });
    const test = async () => {
      msg.textContent = 'Checking…'; msg.className = 'small sync-msg';
      try {
        const r = await SD.sync.test({ repo: repo.value.trim(), token: token.value.trim() });
        msg.textContent = '✓ Connected to ' + r.full_name + (r.private ? ' (private)' : ' — careful: this repository is PUBLIC, anyone can read your scripts.');
        msg.className = 'small sync-msg ' + (r.private ? 'ok' : 'bad');
        return true;
      } catch (e) { msg.textContent = '✕ ' + e.message; msg.className = 'small sync-msg bad'; return false; }
    };
    const body = h('div', { class: 'sync-dialog' },
      h('p', { class: 'muted small' }, 'Your project is kept as a folder in a private GitHub repository. Push when you finish on one device; on the other, get the latest and carry on. Every push is a commit, so GitHub also keeps the full history of your drafts.'),
      h('details', { class: 'sync-how' }, h('summary', {}, 'How to set it up (once, about 3 minutes)'),
        h('ol', { class: 'small' },
          h('li', {}, 'On github.com, create a new repository and choose ', h('b', {}, 'Private'), '. One repository can hold all your projects, one folder each.'),
          h('li', {}, 'Make a token: ', h('a', { href: 'https://github.com/settings/personal-access-tokens/new', target: '_blank', rel: 'noopener' }, 'Settings → Developer settings → Fine-grained tokens → Generate new token ↗'), '.'),
          h('li', {}, 'Repository access: ', h('b', {}, 'Only select repositories'), ' → pick the new repository. Permissions → Repository permissions → ', h('b', {}, 'Contents: Read and write'), '. Pick an expiry date you are happy with.'),
          h('li', {}, 'Copy the token and paste it below yourself, on every device you write on.'))),
      h('label', { class: 'lbl' }, 'Repository (owner/name)'), repo,
      h('div', { class: 'sync-row' }, h('div', {}, h('label', { class: 'lbl' }, 'Branch'), branch), h('div', {}, h('label', { class: 'lbl' }, 'Folder for this project'), folder)),
      h('label', { class: 'lbl' }, 'Token'), token,
      h('p', { class: 'muted small' }, 'Only want to open your projects on this device? Fill in the repository and token and press Save — nothing is pushed until you choose Push.'),
      h('p', { class: 'muted small' }, 'The token is kept only in this browser on this device. It is sent only to api.github.com, never to anyone else, and it is not saved in the project.'),
      h('div', { class: 'row-gap' }, h('button', { class: 'btn small', onclick: test }, 'Test connection')),
      msg);
    const v = await modal({ title: 'Sync with GitHub', body, buttons: [c.token ? { label: 'Disconnect this device', value: 'off', danger: true } : null, { label: 'Cancel', value: null }, { label: 'Save', value: 'save', primary: true }].filter(Boolean) });
    if (v === 'off') { SD.sync.setCreds(null); renderSyncState(); toast('This device is disconnected from GitHub. The repository is untouched.'); return false; }
    if (v !== 'save') return false;
    const r = repo.value.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/, '').replace(/\/$/, '');
    if (!/^[\w.-]+\/[\w.-]+$/.test(r) || !token.value.trim()) { toast('Fill in the repository (owner/name) and a token.'); return false; }
    SD.sync.setCreds({ repo: r, branch: branch.value.trim() || 'main', token: token.value.trim() });
    const f = folder.value.trim() ? SD.sync.slug(folder.value) : null;
    if (f && f !== syncFolder()) { state.project.sync = { folder: f }; autosave(); }
    renderSyncState();
    toast('Connected to ' + r + '.');
    return true;
  }

  let syncBusy = false;
  async function withSync(label, fn) {
    if (syncBusy) { toast('Already syncing…'); return; }
    syncBusy = true;
    const b = $('#sync-btn');
    b.classList.add('busy');
    const lab = b.querySelector('.sync-label');
    lab.textContent = label;
    SD.sync.onProgress = (n, total) => { if (total > 3) lab.textContent = `${label} ${n}/${total}`; };
    try { return await fn(); } catch (e) {
      console.error(e);
      modal({ title: 'GitHub sync', body: e.message || String(e), buttons: [{ label: 'Sync settings…', value: 'set' }, { label: 'OK', value: true, primary: true }] }).then((v) => { if (v === 'set') connectGitHub(); });
    } finally { syncBusy = false; SD.sync.onProgress = null; b.classList.remove('busy'); renderSyncState(); }
  }

  async function syncPush(force) {
    if (!SD.sync.creds() && !(await connectGitHub())) return;
    if (!force && isEmptyProject(state.project)) {
      const v = await modal({ title: 'This project is empty', body: 'There is nothing in it to push yet. Did you mean to open one of your projects from GitHub?', buttons: [{ label: 'Cancel', value: null }, { label: 'Push it anyway', value: 'push' }, { label: 'Open from GitHub…', value: 'open', primary: true }] });
      if (v === 'open') return openFromGitHub();
      if (v !== 'push') return;
    }
    if (!syncFolder()) {
      const name = await promptText('Folder name on GitHub for “' + state.project.title + '”', SD.sync.slug(state.project.title));
      if (!name || !name.trim()) return;
      state.project.sync = { folder: SD.sync.slug(name) };
      autosave();
    }
    syncEditor();
    const folder = syncFolder();
    const res = await withSync('Pushing', () => SD.sync.push(state.project, folder, { force, resolve: resolveConflicts }));
    if (!res) return;
    if (res.conflict) {
      const v = await modal({
        title: res.conflict === 'exists' ? `“${folder}” is already on GitHub` : 'GitHub has a newer version',
        body: res.conflict === 'exists'
          ? `There is already a project in the folder “${folder}”, saved from another device. Get it to continue from there, or replace it with the version on this device (the old one stays in the repository history).`
          : `The project was pushed from another device${res.date ? ' (' + new Date(res.date).toLocaleString() + ')' : ''} since this device last synced. Get the latest to continue from there — that replaces the changes on this device — or replace the version on GitHub with this one (the other version stays in the repository history).`,
        buttons: [{ label: 'Cancel', value: null }, { label: 'Replace on GitHub', value: 'force', danger: true }, { label: 'Get the latest', value: 'pull', primary: true }],
      });
      if (v === 'force') return syncPush(true);
      if (v === 'pull') return syncPull(true);
      return;
    }
    if (res.merged) { applySynced(res.merged, folder, true); toast(`Merged with the changes from your other device and pushed — ${res.changed || 0} file${res.changed === 1 ? '' : 's'} changed.`); return; }
    toast(res.upToDate ? 'GitHub already has this version.' : `Pushed to GitHub — ${res.changed} file${res.changed === 1 ? '' : 's'} changed${res.removed ? ', ' + res.removed + ' removed' : ''}.`);
  }

  // the same document or catalog item changed on both devices: which one to keep?
  async function resolveConflicts(list) {
    const choice = {};
    const kindOf = (cf) => (cf.key === 'documents' ? 'Document' : cf.key === 'catalog' ? SD.categoryById(cf.local.category).one : cf.key === 'pages' ? 'World page' : 'Item');
    const rows = list.map((cf) => {
      choice[cf.id] = 'both';
      return h('div', { class: 'merge-row' },
        h('div', {}, h('b', {}, cf.local.name || 'Untitled'), h('span', { class: 'muted small' }, ' · ' + kindOf(cf))),
        h('select', { class: 'select small', onchange: (e) => { choice[cf.id] = e.target.value; } },
          [['both', 'Keep both (the other one as a copy)'], ['mine', 'Keep this device’s version'], ['theirs', 'Keep the other device’s version']].map(([v, l]) => h('option', { value: v }, l))));
    });
    const ok = await modal({ title: 'Changed on both devices', body: h('div', { class: 'merge-list' }, h('p', { class: 'muted small' }, 'Everything else was merged on its own. These were changed both here and on your other device since the last sync — choose which to keep. “Keep both” adds the other version as a copy, so nothing is lost.'), rows), buttons: [{ label: 'Cancel', value: false }, { label: 'Merge', value: true, primary: true }] });
    return ok ? choice : null;
  }
  // put a merged or pulled version in place, staying where you were
  function applySynced(obj, folder, synced) {
    const keep = { docId: state.docId, view: state.view, sel: state.catalogSel };
    const proj = SD.migrate(obj);
    proj.sync = { folder };
    const handle = state.fileHandle, name = state.fileName;
    setProject(proj, { fileHandle: handle, fileName: name });
    if (keep.docId && (keep.docId.startsWith('__') || proj.documents.some((d) => d.id === keep.docId))) { state.docId = keep.docId; state.view = keep.view; state.catalogSel = keep.sel; state.editorStale = true; renderDocList(); renderView(); }
    if (handle) { state.dirty = true; renderSaveState(); }
    if (synced) SD.sync.markSynced(folder, state.project);
    renderSyncState();
  }

  async function syncPull(sure) {
    const folder = syncFolder();
    if (!folder) { openFromGitHub(); return; }
    syncEditor();
    if (!sure) {
      const st = await withSync('Checking', () => SD.sync.check(state.project, folder));
      if (!st) return;
      if (!st.remoteExists) { toast('This project is not on GitHub yet — push it first.'); return; }
      if (!st.never && !st.changed) { toast('You already have the latest version.'); return; }
      const rec = SD.sync.record(folder);
      if (st.localChanges && !st.never && !(rec && rec.files)) {
        const v = await modal({ title: 'Replace the changes on this device?', body: 'This device has changes that are not on GitHub, and GitHub has a newer version from another device. Getting the latest replaces the changes here.', buttons: [{ label: 'Cancel', value: null }, { label: 'Push mine instead…', value: 'push' }, { label: 'Get the latest', value: 'pull', danger: true }] });
        if (v === 'push') return syncPush();
        if (v !== 'pull') return;
      }
    }
    const r = await withSync('Getting', () => SD.sync.pull(folder, state.project, { resolve: resolveConflicts }));
    if (!r) return;
    applySynced(r.obj, folder, !r.merged);
    toast(r.merged ? 'Merged the latest from GitHub with your changes here. Push to share them.' : 'Got the latest version from GitHub.');
  }

  function loadSynced(p, folder, keepFile) {
    const proj = SD.migrate(p);
    proj.sync = { folder };
    const handle = keepFile ? state.fileHandle : null, name = keepFile ? state.fileName : null;
    setProject(proj, { fileHandle: handle, fileName: name });
    if (handle) { state.dirty = true; renderSaveState(); }
    SD.sync.markSynced(folder, state.project);
    renderSyncState();
  }

  async function openFromGitHub() {
    if (!SD.sync.creds() && !(await connectGitHub())) return;
    const all = await withSync('Looking', () => SD.sync.listAll());
    if (!all) return;
    if (!all.projects.length && !all.worlds.length) { modal({ title: 'Open from GitHub', body: 'There is nothing from Scriptdesk in ' + SD.sync.creds().repo + ' yet. Open a project on the device that has it and press ☁ → Push.', buttons: [{ label: 'OK', value: true, primary: true }] }); return; }
    let chosen = null;
    const pick = (f) => (e) => { chosen = f; e.target.closest('.modal').querySelector('.modal-actions .btn.primary').click(); };
    const folder = await modal({ title: 'Open from GitHub', body: h('div', { class: 'sync-list' }, h('p', { class: 'muted small' }, SD.sync.creds().repo),
      all.projects.length ? h('div', { class: 'lbl' }, 'Projects') : null, all.projects.map((f) => h('button', { class: 'btn sync-pick', onclick: pick(f) }, '📁 ' + f)),
      all.worlds.length ? h('div', { class: 'lbl' }, 'Worlds') : null, all.worlds.map((f) => h('button', { class: 'btn sync-pick', onclick: pick(f) }, '🌍 ' + f.replace(/^worlds\//, '')))),
    buttons: [{ label: 'Cancel', value: null }, { label: 'Open', value: () => chosen || all.projects[0] || all.worlds[0], primary: true }] });
    if (!folder) return;
    if (folder.startsWith('worlds/')) { const w = await pullWorldFromGitHub(folder); if (w) SD.worldUI.openWorld(w.id); return; }
    if (!(await confirmDiscard(`Open “${folder}” from GitHub anyway?`))) return;
    const r = await withSync('Getting', () => SD.sync.pull(folder, null));
    if (!r) return;
    loadSynced(r.obj, folder, false);
    toast('Opened “' + state.project.title + '” from GitHub.');
  }

  // ---------- worlds on GitHub ----------
  async function syncWorldPush(force) {
    const w = SD.world.current();
    if (!w) return;
    if (!SD.sync.creds() && !(await connectGitHub())) return;
    if (!w.sync || !w.sync.folder) {
      const name = await promptText('Folder name on GitHub for the world “' + w.title + '”', SD.sync.slug(w.title));
      if (!name || !name.trim()) return;
      w.sync = { folder: 'worlds/' + SD.sync.slug(name) };
      SD.world.touch(w);
      if (state.project.world && state.project.world.id === w.id) { state.project.world.folder = w.sync.folder; markDirty(); }
    }
    const res = await withSync('Pushing', () => SD.sync.push(w, w.sync.folder, { force, world: true, resolve: resolveConflicts }));
    if (!res) return;
    if (res.merged) { const m = SD.world.normalize(res.merged); m.sync = w.sync; SD.world.lib.set(m.id, m); SD.world.persist(); SD.sync.markSynced(w.sync.folder, m); renderView(); renderSyncState(); toast('Merged the world with the changes from your other device and pushed.'); return; }
    if (res.conflict) {
      const v = await modal({ title: 'GitHub has a newer version of the world', body: 'The world “' + w.title + '” was pushed from another device since this device last synced. Get the latest — that replaces the world on this device — or replace the version on GitHub (the other stays in the repository history).', buttons: [{ label: 'Cancel', value: null }, { label: 'Replace on GitHub', value: 'force', danger: true }, { label: 'Get the latest', value: 'pull', primary: true }] });
      if (v === 'force') return syncWorldPush(true);
      if (v === 'pull') return syncWorldPull(w.sync.folder);
      return;
    }
    toast(res.upToDate ? 'GitHub already has this version of the world.' : `Pushed the world — ${res.changed} file${res.changed === 1 ? '' : 's'} changed.`);
  }
  async function syncWorldPull(folder) {
    const w = await pullWorldFromGitHub(folder);
    if (w) toast('Got the latest version of “' + w.title + '”.');
  }
  // get a world from GitHub into this device; without a folder, choose one
  async function pullWorldFromGitHub(folder) {
    if (!SD.sync.creds() && !(await connectGitHub())) return null;
    if (!folder) {
      const all = await withSync('Looking', () => SD.sync.listAll());
      if (!all) return null;
      if (!all.worlds.length) { toast('There are no worlds on GitHub yet. Push one from the device that has it.'); return null; }
      let chosen = null;
      folder = await modal({ title: 'A world from GitHub', body: h('div', { class: 'sync-list' }, all.worlds.map((f) => h('button', { class: 'btn sync-pick', onclick: (e) => { chosen = f; e.target.closest('.modal').querySelector('.modal-actions .btn.primary').click(); } }, '🌍 ' + f.replace(/^worlds\//, '')))), buttons: [{ label: 'Cancel', value: null }, { label: 'Open', value: () => chosen || all.worlds[0], primary: true }] });
      if (!folder) return null;
    }
    const local = [...SD.world.lib.values()].find((x) => x.sync && x.sync.folder === folder) || null;
    const got = await withSync('Getting', () => SD.sync.pull(folder, local, { world: true, resolve: resolveConflicts }));
    if (!got) return null;
    const w = SD.world.normalize(got.obj);
    w.sync = { folder };
    SD.world.lib.set(w.id, w);
    SD.world.persist();
    if (!got.merged) SD.sync.markSynced(folder, w);
    renderDocList(); renderView(); renderSyncState();
    return w;
  }
  // a project whose world is not on this device yet: get it from GitHub
  async function ensureWorld() {
    const ref = state.project && state.project.world;
    if (!ref || SD.world.lib.has(ref.id)) return;
    if (ref.folder && SD.sync.creds() && navigator.onLine) { const w = await pullWorldFromGitHub(ref.folder); if (w) toast('Got the world “' + w.title + '” from GitHub.'); }
  }

  // when the app opens or comes back to the front: is there something newer on GitHub?
  let lastCheck = 0;
  async function checkGitHubSoon() {
    const folder = state.project && (syncFolder() || (SD.world.current() && SD.world.current().sync && SD.world.current().sync.folder));
    if (!folder || !SD.sync.creds() || syncBusy || !navigator.onLine || Date.now() - lastCheck < 60000) return;
    lastCheck = Date.now();
    try {
      const st = syncFolder() ? await SD.sync.check(state.project, syncFolder()) : null;
      if (st && st.changed) toastAction(`A newer version of “${state.project.title}” is on GitHub.`, 'Get it', () => syncPull());
      const w = SD.world.current();
      if (w && w.sync && w.sync.folder) {
        const sw = await SD.sync.check(w, w.sync.folder);
        if (sw && sw.changed) toastAction(`A newer version of the world “${w.title}” is on GitHub.`, 'Get it', () => syncWorldPull(w.sync.folder));
      }
    } catch (e) { /* offline or no access: stay quiet */ }
  }

  // Print any nodes through #print-root.
  async function printNodes(className, nodes, opts = {}) {
    const root = $('#print-root');
    root.className = className;
    root.removeAttribute('style');
    root.replaceChildren(...[nodes].flat(Infinity).filter((n) => n != null && n !== false));
    const decoded = Promise.all([...root.querySelectorAll('img')].map((im) => (im.decode ? im.decode().catch(() => {}) : null)));
    await Promise.race([decoded, new Promise((r) => setTimeout(r, 1500))]);
    const pageStyle = $('#page-size-style');
    const before = pageStyle.textContent;
    const size = state.project.settings.pageSize === 'a4' ? 'A4' : 'letter';
    pageStyle.textContent = `@page { size: ${size}${opts.landscape ? ' landscape' : ''}; margin: ${opts.margin || '0.6in'}; }`;
    const docTitle = document.title;
    if (opts.title) document.title = safeName(opts.title);
    window.addEventListener('afterprint', () => { pageStyle.textContent = before; document.title = docTitle; }, { once: true });
    window.print();
  }

  // What the plug-in document kinds may use.
  SD.ui = {
    h, $, modal, promptText, popupMenu, toast, download, safeName, debounce, printNodes,
    get state() { return state; },
    get project() { return state.project; },
    markDirty: () => markDirty(),
    currentDoc: () => currentDoc(),
    renderView: () => renderView(),
    renderNavigator: () => renderNavigator(),
    renderNavigatorSoon: () => renderNavigatorSoon(),
    renderStatus: () => renderStatus(),
    renderStatusSoon: () => renderStatusSoon(),
    renderDocList: () => renderDocList(),
    openCatalogItem: (id, create) => openCatalogItem(id, create),
    selectDoc: (id) => selectDoc(id),
    characterStats: (d) => characterStats(d),
    idb,
    attachRichText: (ed, save) => attachRichText(ed, save),
    pullWorldFromGitHub: (folder) => pullWorldFromGitHub(folder),
    renderAll: () => renderAll(),
    goToScene: (docId, sceneId) => { syncEditor(); state.docId = docId; state.view = 'script'; state.editorStale = true; renderDocList(); renderView(); requestAnimationFrame(() => editor.goTo(sceneId)); setTimeout(() => editor.goTo(sceneId), 60); },
    syncEditor: () => syncEditor(),
    playStoryboard: (docId, seqId) => { const d = state.project.documents.find((x) => x.id === docId); if (d) sbPlay(d, null, seqId); },
    openStoryboard: (docId, seqId) => { state.sbSel = { doc: docId, seq: seqId }; state.sbTab = 'board'; selectDoc(docId); setTimeout(() => state.sbRefresh && state.sbRefresh(seqId), 30); },
    tab: (kind, fallback) => state.kindTab[kind] || fallback,
    goComment: (d, el, c) => goComment(d, el, c),
    editorStale: () => { state.editorStale = true; },
    tableVoice: (name) => voiceFor(name),
    readRate: () => readSettings().rate || 1,
  };

  async function openExample(path, name) {
    try {
      const res = await fetch(path);
      if (!res.ok) throw new Error(res.status);
      const file = new File([await res.blob()], (name || path.split('/').pop()));
      await openFile(file, null);
      state.fileName = null;
      renderSaveState();
    } catch (e) {
      modal({ title: 'Could not load the example', body: 'The example file could not be loaded. If you opened index.html straight from your computer, the examples only work on the website or a local server.' });
    }
  }

  function toastAction(msg, label, fn) {
    const t = h('div', { class: 'toast with-action', role: 'status' }, h('span', {}, msg), h('button', { class: 'btn small', onclick: () => { t.remove(); fn(); } }, label));
    $('#toasts').append(t);
    setTimeout(() => t.classList.add('out'), 12000);
    setTimeout(() => t.remove(), 12500);
  }

  let installEvent = null;
  async function installApp() {
    if (!installEvent) { modal({ title: 'Install Scriptdesk', body: 'In Chrome or Edge, use the install icon at the right of the address bar. In Safari on iPhone or iPad, tap Share and then “Add to Home Screen”. On a Mac in Safari, use File → Add to Dock.' }); return; }
    installEvent.prompt();
    await installEvent.userChoice.catch(() => {});
    installEvent = null;
    $('#install-btn').hidden = true;
  }

  function setupOffline() {
    window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; const b = $('#install-btn'); if (b) b.hidden = false; });
    window.addEventListener('appinstalled', () => { const b = $('#install-btn'); if (b) b.hidden = true; toast('Scriptdesk is installed. It works without an internet connection.'); });
    if (!('serviceWorker' in navigator) || !/^https?:$/.test(location.protocol)) return;
    // while developing on this computer the offline copy would hide your changes; add ?sw=1 to test it
    if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) && !/[?&]sw=1/.test(location.search)) {
      navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach((r) => r.unregister())).catch(() => {});
      return;
    }
    navigator.serviceWorker.register('sw.js').then((reg) => {
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        if (!nw) return;
        nw.addEventListener('statechange', () => {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) toastAction('A new version of Scriptdesk is ready.', 'Reload', () => { if (state.dirty) autosave(); setTimeout(() => location.reload(), 300); });
        });
      });
    }).catch(() => {});
    // files opened with the installed app (double-click a .scriptdesk file)
    if ('launchQueue' in window) {
      window.launchQueue.setConsumer(async (params) => {
        for (const handle of params.files || []) { const f = await handle.getFile(); await openFile(f, handle); break; }
      });
    }
  }

  document.addEventListener('DOMContentLoaded', () => { init(); setupOffline(); });
})();
