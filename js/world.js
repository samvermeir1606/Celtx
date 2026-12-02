/* Scriptdesk — worlds: a wiki of everything that is true in a story world, shared by every project set in it.
   A world lives on its own (in this browser, as a .scriptworld file, and in worlds/<folder>/ on GitHub).
   A project connects one world; its catalog characters and locations can be "based on" a world page. */
(function () {
  'use strict';
  const SD = (window.SD = window.SD || {});

  // ---------- page types and their info boxes ----------
  const pages = (key, label, types, extra) => Object.assign({ key, label, type: 'pages', targets: types, wide: true }, extra || {});
  SD.WORLD_TYPES = [
    { id: 'character', label: 'Characters', one: 'Character', icon: '👤', color: '#e5484d', fields: [
      { key: 'fullName', label: 'Full name' }, { key: 'age', label: 'Age / born' }, { key: 'gender', label: 'Gender' }, { key: 'ethnicity', label: 'Origin' },
      pages('from', 'From (place)', ['place']), pages('belongsTo', 'Belongs to (people, faction)', ['culture', 'faction']),
      { key: 'height', label: 'Height' }, { key: 'build', label: 'Build' }, { key: 'hair', label: 'Hair' }, { key: 'eyes', label: 'Eyes' },
      { key: 'distFeatures', label: 'Distinguishing features', type: 'textarea', wide: true }, { key: 'look', label: 'Appearance & style', type: 'textarea', wide: true },
      { key: 'traits', label: 'Key traits', wide: true }, { key: 'personality', label: 'Personality', type: 'textarea', wide: true },
      { key: 'likes', label: 'Likes', type: 'textarea' }, { key: 'dislikes', label: 'Dislikes', type: 'textarea' }, { key: 'habits', label: 'Habits & mannerisms', type: 'textarea', wide: true },
      { key: 'voice', label: 'Voice & way of speaking', type: 'textarea', wide: true },
      { key: 'background', label: 'Background', type: 'textarea', wide: true }, { key: 'family', label: 'Family', type: 'textarea', wide: true }, { key: 'education', label: 'Education', type: 'textarea', wide: true },
      { key: 'wound', label: 'The wound — what happened to them', type: 'textarea', wide: true },
    ] },
    { id: 'place', label: 'Places', one: 'Place', icon: '📍', color: '#0090ff', fields: [
      { key: 'placeKind', label: 'Kind of place', help: 'City, island, house, ship, planet…' }, pages('partOf', 'Part of', ['place']),
      { key: 'population', label: 'Who lives here' }, pages('ruledBy', 'Ruled by', ['character', 'faction', 'culture']),
      { key: 'climate', label: 'Climate & landscape', type: 'textarea', wide: true }, { key: 'history', label: 'History', type: 'textarea', wide: true },
      { key: 'meaning', label: 'What it means to the people here', type: 'textarea', wide: true }, { key: 'placePower', label: 'Who has power here? Who is only a guest?', type: 'textarea', wide: true },
      { key: 'onlyHere', label: 'What can only happen here?', type: 'textarea', wide: true }, { key: 'placeSecret', label: 'The secret of the place', type: 'textarea', wide: true },
      { key: 'sound', label: 'Sound', type: 'textarea' }, { key: 'smell', label: 'Smell', type: 'textarea' }, { key: 'light', label: 'Light', type: 'textarea' }, { key: 'temperature', label: 'Temperature & air', type: 'textarea' },
    ] },
    { id: 'culture', label: 'Peoples & cultures', one: 'People / culture', icon: '🏺', color: '#ad7f58', fields: [
      pages('homeland', 'Homeland', ['place']), pages('speaks', 'Language', ['language']),
      { key: 'values', label: 'What they value', type: 'textarea', wide: true }, { key: 'beliefs', label: 'Beliefs & religion', type: 'textarea', wide: true },
      { key: 'customs', label: 'Customs, rituals & feasts', type: 'textarea', wide: true }, { key: 'taboos', label: 'Taboos', type: 'textarea', wide: true },
      { key: 'dress', label: 'Dress', type: 'textarea' }, { key: 'food', label: 'Food', type: 'textarea' }, { key: 'names', label: 'How they name people', type: 'textarea', wide: true },
    ] },
    { id: 'faction', label: 'Factions & groups', one: 'Faction / group', icon: '⚑', color: '#8e4ec6', fields: [
      pages('leader', 'Led by', ['character']), pages('base', 'Based in', ['place']),
      { key: 'goal', label: 'What they want', type: 'textarea', wide: true }, { key: 'methods', label: 'How they get it', type: 'textarea', wide: true },
      pages('allies', 'Allies', ['faction', 'culture', 'character']), pages('enemies', 'Enemies', ['faction', 'culture', 'character']),
      { key: 'symbol', label: 'Symbol, colours, motto', type: 'textarea', wide: true }, { key: 'size', label: 'Size & resources' },
    ] },
    { id: 'event', label: 'Events & history', one: 'Event', icon: '⏳', color: '#d98a00', fields: [
      { key: 'date', label: 'When', help: 'Write it the way your world does: “The year of the long winter”, “1953”, “Day 3”.' },
      { key: 'sortKey', label: 'Number for the timeline', help: 'Puts events in order on the timeline: a year (1953, -200) or any number.' },
      pages('where', 'Where', ['place']), pages('who', 'Who was there', ['character', 'faction', 'culture']),
      { key: 'cause', label: 'What caused it', type: 'textarea', wide: true }, { key: 'consequence', label: 'What it changed', type: 'textarea', wide: true },
      { key: 'remembered', label: 'How people remember it (and what they get wrong)', type: 'textarea', wide: true },
    ] },
    { id: 'rule', label: 'Rules: magic, technology, law', one: 'Rule', icon: '✦', color: '#0d74ce', fields: [
      { key: 'ruleKind', label: 'Kind', help: 'Magic, technology, law, physics, religion…' },
      { key: 'allows', label: 'What it makes possible', type: 'textarea', wide: true }, { key: 'costs', label: 'What it costs', type: 'textarea', wide: true, help: 'Rules with a price make better stories.' },
      { key: 'limits', label: 'What it can never do', type: 'textarea', wide: true }, pages('usedBy', 'Who can use it', ['character', 'faction', 'culture']),
      { key: 'knownBy', label: 'Who knows how it really works', type: 'textarea', wide: true },
    ] },
    { id: 'language', label: 'Languages', one: 'Language', icon: '🗣', color: '#46a758', fields: [
      pages('spokenBy', 'Spoken by', ['culture', 'faction', 'character']), { key: 'sounds', label: 'How it sounds', type: 'textarea', wide: true },
      { key: 'phrases', label: 'Words & phrases', type: 'textarea', wide: true, help: 'One per line: word — meaning.' }, { key: 'naming', label: 'Names in this language', type: 'textarea', wide: true },
    ] },
    { id: 'creature', label: 'Creatures', one: 'Creature', icon: '🐾', color: '#12a594', fields: [
      pages('habitat', 'Lives in', ['place']), { key: 'size', label: 'Size' }, { key: 'behaviour', label: 'Behaviour', type: 'textarea', wide: true },
      { key: 'danger', label: 'How dangerous', type: 'textarea', wide: true }, { key: 'legends', label: 'What people believe about it', type: 'textarea', wide: true },
    ] },
    { id: 'object', label: 'Objects & artefacts', one: 'Object', icon: '🗝', color: '#978365', fields: [
      pages('madeBy', 'Made by', ['character', 'culture', 'faction']), pages('ownedBy', 'Owned by', ['character', 'faction']), pages('whereNow', 'Where it is now', ['place']),
      { key: 'power', label: 'What it does or means', type: 'textarea', wide: true }, { key: 'objHistory', label: 'Its history', type: 'textarea', wide: true },
    ] },
    { id: 'lore', label: 'Other lore', one: 'Page', icon: '📜', color: '#7d8590', fields: [] },
  ];
  SD.worldType = (id) => SD.WORLD_TYPES.find((t) => t.id === id) || SD.WORLD_TYPES[SD.WORLD_TYPES.length - 1];
  // project catalog fields that come from the world once an item is based on a world page
  SD.WORLD_SHARED = {
    character: new Set(['fullName', 'age', 'gender', 'ethnicity', 'height', 'build', 'hair', 'eyes', 'distFeatures', 'look', 'traits', 'personality', 'likes', 'dislikes', 'habits', 'voice', 'background', 'family', 'education', 'wound']),
    location: new Set(['meaning', 'placePower', 'onlyHere', 'placeSecret', 'sound', 'smell', 'light', 'temperature']),
  };
  SD.WORLD_PAGE_FOR = { character: 'character', location: 'place' };

  // ---------- the library of worlds on this device ----------
  const W = (SD.world = {});
  W.lib = new Map();
  // read the worlds kept in this browser (app.js calls this once at start)
  W.load = async () => {
    try { const all = await SD.ui.idb.get('scriptdesk.worlds'); if (all) for (const w of Object.values(all)) W.lib.set(w.id, W.normalize(w)); } catch (e) { /* no IndexedDB */ }
  };
  let saveT = null;
  W.persist = () => { clearTimeout(saveT); saveT = setTimeout(() => { SD.ui.idb.set('scriptdesk.worlds', Object.fromEntries(W.lib)).catch(() => SD.ui.toast('This browser could not keep the world — download it as a file.')); }, 500); };
  W.normalize = (w) => {
    w.app = 'scriptdesk-world'; w.version = 1;
    w.id = w.id || SD.uid();
    w.title = w.title || 'Untitled world';
    w.description = w.description || '';
    w.pages = Array.isArray(w.pages) ? w.pages : [];
    for (const p of w.pages) { p.id = p.id || SD.uid(); p.type = p.type || 'lore'; p.name = p.name || ''; p.fields = p.fields && typeof p.fields === 'object' ? p.fields : {}; p.html = p.html || ''; p.text = p.text || ''; }
    w.canon = Array.isArray(w.canon) ? w.canon : [];
    for (const c of w.canon) { c.id = c.id || SD.uid(); c.pages = Array.isArray(c.pages) ? c.pages : []; }
    w.graph = w.graph && typeof w.graph === 'object' ? w.graph : {};
    w.created = w.created || new Date().toISOString();
    w.modified = w.modified || w.created;
    return w;
  };
  W.create = (title) => { const w = W.normalize({ title }); W.lib.set(w.id, w); W.persist(); return w; };
  W.touch = (w, page) => { const now = new Date().toISOString(); w.modified = now; if (page) page.modified = now; W.persist(); if (W.onChange) W.onChange(w); };
  W.newPage = (w, type, name) => { const p = { id: SD.uid(), type, name: name || '', fields: {}, html: '', text: '', created: new Date().toISOString() }; w.pages.push(p); W.touch(w, p); return p; };
  // keep the newest copy of a world (from a file, a project or GitHub)
  W.absorb = (incoming) => {
    const w = W.normalize(incoming);
    const have = W.lib.get(w.id);
    if (!have || (w.modified || '') > (have.modified || '')) { W.lib.set(w.id, w); W.persist(); return w; }
    return have;
  };
  // the world in use: the one open on its own, or the project's
  W.current = () => {
    const ui = SD.ui;
    if (!ui || !ui.state) return null;
    if (ui.state.worldOpen) return W.lib.get(ui.state.worldOpen) || null;
    const ref = ui.project && ui.project.world;
    return ref ? W.lib.get(ref.id) || null : null;
  };
  W.page = (id) => { const w = W.current(); return w ? w.pages.find((p) => p.id === id) || null : null; };
  W.pageByName = (name, type) => {
    const w = W.current();
    const n = String(name || '').trim().toLowerCase();
    if (!w || !n) return null;
    return w.pages.find((p) => (!type || p.type === type) && (p.name.trim().toLowerCase() === n || String(p.fields.fullName || '').trim().toLowerCase() === n)) || null;
  };
  W.canonFor = (ids) => { const w = W.current(); const set = new Set(ids); return w ? w.canon.filter((c) => c.text && c.pages.some((id) => set.has(id))) : []; };
  // page links written in a page's fields and text
  W.pageLinks = (w, p) => {
    const out = new Set();
    const t = SD.worldType(p.type);
    for (const f of t.fields) if (f.type === 'pages') for (const id of Array.isArray(p.fields[f.key]) ? p.fields[f.key] : []) out.add(id);
    for (const n of SD.wikiLinks ? SD.wikiLinks(p.text + ' ' + Object.values(p.fields).filter((v) => typeof v === 'string').join(' ')) : []) {
      const q = w.pages.find((x) => x.name.trim().toLowerCase() === n.trim().toLowerCase());
      if (q) out.add(q.id);
    }
    out.delete(p.id);
    return [...out];
  };
  W.wanted = (w) => {
    const names = new Map();
    for (const p of w.pages) for (const n of SD.wikiLinks(p.text)) {
      const k = n.trim().toLowerCase();
      if (!w.pages.some((x) => x.name.trim().toLowerCase() === k) && !(SD.ui.project && SD.resolveLink(SD.ui.project, n))) names.set(k, { name: n, from: (names.get(k) || { from: [] }).from.concat(p) });
    }
    return [...names.values()];
  };
  const fileOf = (w) => JSON.stringify(w, null, 1);
  W.download = (w) => SD.ui.download(SD.ui.safeName(w.title) + '.scriptworld', fileOf(w), 'application/json');
  W.titleCase = (s) => (/^[^a-z]*$/.test(s) ? s.toLowerCase().replace(/(^|[\s'’-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()) : s);

  // ---------- connecting a project and its catalog ----------
  // a catalog character or location "based on" a world page
  W.baseOf = (item) => (item && item.worldRef ? W.page(item.worldRef) : null);
  W.moveToWorld = (item) => {
    const w = W.current();
    const type = SD.WORLD_PAGE_FOR[item.category];
    if (!w || !type) return null;
    let page = W.pageByName(item.name, type);
    if (!page) page = W.newPage(w, type, W.titleCase(item.name));
    for (const k of SD.WORLD_SHARED[item.category]) {
      const v = item.fields[k];
      if (typeof v === 'string' && v.trim()) { if (!String(page.fields[k] || '').trim()) page.fields[k] = v; delete item.fields[k]; }
    }
    if (item.description && !page.text) { page.html = '<p>' + SD.escapeHtml(item.description) + '</p>'; page.text = item.description; }
    item.worldRef = page.id;
    W.touch(w, page);
    return page;
  };
  // a new catalog item whose name is already in the world gets linked straight away
  W.autoLink = (item) => {
    const type = SD.WORLD_PAGE_FOR[item.category];
    if (!type || item.worldRef) return;
    const p = W.pageByName(item.name, type);
    if (p) item.worldRef = p.id;
  };
})();
