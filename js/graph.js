/* Scriptdesk — [[links]] and the connections graph: everything in the project as dots, and how they are linked */
(function () {
  'use strict';
  const SD = (window.SD = window.SD || {});
  SD.KINDS = SD.KINDS || {};

  // ---------- [[links]] ----------
  // "[[Elsa]]", "[[The ferry|her ferry]]" -> ["Elsa", "The ferry"]
  SD.wikiLinks = (text) => {
    const out = [];
    const re = /\[\[([^\[\]|]{1,80})(?:\|[^\[\]]{0,80})?\]\]/g;
    let m;
    while ((m = re.exec(String(text || '')))) out.push(m[1].trim());
    return out;
  };
  const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
  // a link name -> { type: 'item'|'doc', item|doc } or null
  SD.resolveLink = (project, name) => {
    const n = norm(name);
    if (!n) return null;
    const it = project.catalog.find((c) => norm(c.name) === n) || project.catalog.find((c) => norm(c.fields && c.fields.fullName) === n);
    if (it) return { type: 'item', item: it };
    const d = project.documents.find((x) => norm(x.name) === n);
    if (d) return { type: 'doc', doc: d };
    const wp = SD.world && SD.world.pageByName(name);
    if (wp) return { type: 'world', page: wp };
    return null;
  };
  // everything that can be linked to, for the [[ autocomplete
  SD.linkTargets = (project) => [
    ...project.catalog.filter((c) => c.name).map((c) => ({ name: c.name, sub: SD.categoryById(c.category).one, color: SD.categoryById(c.category).color })),
    ...project.documents.map((d) => ({ name: d.name, sub: d.kind === 'script' ? 'Script' : d.kind === 'note' ? 'Note' : (SD.KINDS[d.kind] && SD.KINDS[d.kind].label) || 'Document', color: d.kind === 'note' ? NOTE : d.kind === 'script' ? SCRIPT : DOC })),
    ...((SD.world && SD.world.current() && SD.world.current().pages) || []).filter((p) => p.name).map((p) => ({ name: p.name, sub: 'World · ' + SD.worldType(p.type).one, color: SD.worldType(p.type).color })),
  ];
  // the text of every catalog item, for links written in descriptions and fields
  const itemText = (c) => [c.description, ...Object.values(c.fields || {}).filter((v) => typeof v === 'string'), ...(c.custom || []).map((x) => x.value), ...(c.interview || []).map((x) => x.a)].join(' ');
  // every place that links to a target: [{ from: {type, item|doc|scene}, text }]
  SD.backlinks = (project, target) => {
    const names = new Set([norm(target.name), target.fields && norm(target.fields.fullName)].filter(Boolean));
    const hit = (t) => SD.wikiLinks(t).some((n) => names.has(norm(n)));
    const out = [];
    for (const d of project.documents) {
      if (d.kind === 'note' && hit(d.text)) out.push({ type: 'doc', doc: d });
      if (d.kind === 'script') for (const s of SD.getScenes(d)) if (hit(s.el.synopsis) || hit(s.el.notes)) out.push({ type: 'scene', doc: d, scene: s });
    }
    for (const c of project.catalog) if (c !== target && hit(itemText(c))) out.push({ type: 'item', item: c });
    return out;
  };

  // ---------- the graph model ----------
  const NOTE = '#c7963b', SCRIPT = '#a8432c', DOC = '#7d8590', SCENE = '#9aa5b1', GHOST = '#a8a29e';
  const GROUPS = () => [
    ...SD.CATEGORIES.map((c) => ({ id: c.id, label: c.label, color: c.color })),
    { id: 'script', label: 'Scripts', color: SCRIPT },
    { id: 'scene', label: 'Scenes', color: SCENE },
    { id: 'note', label: 'Notes', color: NOTE },
    { id: 'doc', label: 'Boards, maps & other documents', color: DOC },
    { id: 'ghost', label: 'Links to nothing yet', color: GHOST },
    ...(SD.WORLD_TYPES || []).map((t) => ({ id: 'w-' + t.id, label: 'World: ' + t.label, color: t.color })),
  ];
  const DEFAULT_SHOW = { scene: false, actor: false, crew: false, doc: false };

  function build(project, d) {
    const nodes = new Map(), edges = new Map();
    const show = Object.assign({}, DEFAULT_SHOW, d.show || {});
    const opt = Object.assign({ together: true, appears: true, relations: true }, d.opts || {});
    const node = (id, label, group, ref) => { if (!nodes.has(id)) nodes.set(id, { id, label, group, ref, deg: 0 }); return nodes.get(id); };
    const edge = (a, b, type, extra) => {
      if (!a || !b || a === b) return;
      const k = a < b ? a + '|' + b : b + '|' + a;
      const e = edges.get(k);
      if (e) { e.w++; if (!e.types.includes(type)) e.types.push(type); if (extra && extra.color) e.color = extra.color; return; }
      edges.set(k, Object.assign({ a, b, types: [type], w: 1 }, extra || {}));
    };
    const charByName = new Map(project.catalog.filter((c) => c.category === 'character').map((c) => [c.name.trim().toUpperCase(), c]));
    const charNode = (name) => { const c = charByName.get(name); return c ? c.id : node('char:' + name, name, 'character', { type: 'newchar', name }).id; };
    const target = (name) => {
      const r = SD.resolveLink(project, name);
      if (r && r.type === 'item') return r.item.id;
      if (r && r.type === 'doc') return r.doc.id;
      if (r && r.type === 'world' && nodes.has(r.page.id)) return r.page.id;
      return node('ghost:' + norm(name), name, 'ghost', { type: 'ghost', name }).id;
    };

    const world = SD.world && SD.world.current();
    if (world && opt.world !== false) {
      for (const pg of world.pages) node(pg.id, pg.name || 'Untitled', 'w-' + pg.type, { type: 'wpage', page: pg });
      for (const pg of world.pages) for (const id of SD.world.pageLinks(world, pg)) edge(pg.id, id, 'link');
    }
    if (d.worldOnly) project = { catalog: [], documents: [] };
    for (const c of project.catalog) node(c.id, c.name || 'Unnamed', c.category, { type: 'item', item: c });
    for (const c of project.catalog) if (c.worldRef && nodes.has(c.worldRef)) edge(c.id, c.worldRef, 'world');
    for (const doc of project.documents) {
      const g = doc.kind === 'script' ? 'script' : doc.kind === 'note' ? 'note' : 'doc';
      node(doc.id, doc.name || 'Untitled', g, { type: 'doc', doc });
    }
    // links between catalog items (played by, worn by, plays the location…)
    for (const c of project.catalog) for (const v of Object.values(c.links || {})) for (const id of Array.isArray(v) ? v : [v]) if (nodes.has(id)) edge(c.id, id, 'link');
    // documents that are about something (notes, mood boards)
    for (const doc of project.documents) for (const id of doc.about || []) if (nodes.has(id)) edge(doc.id, id, 'about');
    // [[links]] in notes, catalog text and scene synopses
    for (const doc of project.documents) if (doc.kind === 'note') for (const n of SD.wikiLinks(doc.text)) edge(doc.id, target(n), 'mention');
    for (const c of project.catalog) for (const n of SD.wikiLinks(itemText(c))) edge(c.id, target(n), 'mention');
    // the scripts: who and what is in each scene
    for (const doc of project.documents.filter((x) => x.kind === 'script')) {
      for (const s of SD.getScenes(doc)) {
        const at = show.scene ? node(s.id, `${s.number}. ${(s.el.text || 'Untitled').toUpperCase()}`, 'scene', { type: 'scene', doc, scene: s }).id : doc.id;
        if (show.scene) edge(doc.id, at, 'appears');
        const chars = SD.sceneCharacters(doc, s).map(charNode);
        if (opt.appears || show.scene) {
          for (const id of chars) edge(at, id, 'appears');
          const loc = SD.parseSceneHeading(s.el.text).location;
          const l = loc && project.catalog.find((c) => c.category === 'location' && SD.locationMatches && SD.locationMatches(loc, c.name));
          if (l) edge(at, l.id, 'appears');
          for (const id of s.el.items || []) if (nodes.has(id)) edge(at, id, 'appears');
        }
        if (opt.together) for (let i = 0; i < chars.length; i++) for (let j = i + 1; j < chars.length; j++) edge(chars[i], chars[j], 'together');
        for (const n of SD.wikiLinks((s.el.synopsis || '') + ' ' + (s.el.notes || ''))) edge(at, target(n), 'mention');
      }
    }
    // relationship maps
    if (opt.relations) for (const doc of project.documents.filter((x) => x.kind === 'relations')) for (const l of doc.links || []) {
      const id = (k) => (String(k).startsWith('name:') ? charNode(String(k).slice(5).toUpperCase()) : nodes.has(k) ? k : null);
      const kind = (SD.REL_KINDS || []).find((k) => k.id === l.kind);
      edge(id(l.a), id(l.b), 'relation', { color: kind && kind.color, label: l.label });
    }
    // what to show
    const visible = (n) => show[n.group] !== false;
    let list = [...nodes.values()].filter(visible);
    const ids = new Set(list.map((n) => n.id));
    let es = [...edges.values()].filter((e) => ids.has(e.a) && ids.has(e.b));
    for (const e of es) { nodes.get(e.a).deg++; nodes.get(e.b).deg++; }
    if (d.hideLonely) { list = list.filter((n) => n.deg > 0); }
    // a local graph: only what is within N steps of the focus
    if (d.focus && nodes.has(d.focus) && d.depth > 0) {
      const adj = new Map();
      for (const e of es) { (adj.get(e.a) || adj.set(e.a, []).get(e.a)).push(e.b); (adj.get(e.b) || adj.set(e.b, []).get(e.b)).push(e.a); }
      const keep = new Set([d.focus]);
      let ring = [d.focus];
      for (let k = 0; k < d.depth; k++) { const next = []; for (const id of ring) for (const o of adj.get(id) || []) if (!keep.has(o)) { keep.add(o); next.push(o); } ring = next; }
      list = list.filter((n) => keep.has(n.id));
    }
    const final = new Set(list.map((n) => n.id));
    es = es.filter((e) => final.has(e.a) && final.has(e.b));
    return { nodes: list, edges: es, all: nodes };
  }

  // ---------- layout: a small force simulation ----------
  const W = 1200, H = 800;
  function layout(g, pos, steps, pinned) {
    const n = g.nodes;
    const P = new Map();
    n.forEach((x, i) => {
      const p = pos[x.id];
      const ang = i * 2.399963, r = 30 + 14 * Math.sqrt(i);
      P.set(x.id, p ? { x: p.x, y: p.y, vx: 0, vy: 0 } : { x: W / 2 + Math.cos(ang) * r, y: H / 2 + Math.sin(ang) * r, vx: 0, vy: 0 });
    });
    const arr = n.map((x) => P.get(x.id));
    const k = Math.max(34, Math.min(80, Math.sqrt((W * H) / Math.max(1, n.length)) * 0.42));
    for (let s = 0; s < steps; s++) {
      const t = 1 - s / steps;
      for (let i = 0; i < arr.length; i++) {
        const a = arr[i];
        for (let j = i + 1; j < arr.length; j++) {
          const b = arr[j];
          let dx = a.x - b.x, dy = a.y - b.y;
          let d2 = dx * dx + dy * dy;
          if (d2 < 0.01) { dx = Math.random() - 0.5; dy = Math.random() - 0.5; d2 = 0.5; }
          if (d2 > 250000) continue;
          const f = (k * k) / d2 * 0.6;
          a.vx += dx * f; a.vy += dy * f; b.vx -= dx * f; b.vy -= dy * f;
        }
      }
      for (const e of g.edges) {
        const a = P.get(e.a), b = P.get(e.b);
        const dx = b.x - a.x, dy = b.y - a.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const f = ((dist - k) / dist) * 0.06 * Math.min(3, 1 + Math.log(e.w));
        a.vx += dx * f; a.vy += dy * f; b.vx -= dx * f; b.vy -= dy * f;
      }
      for (const x of n) {
        const p = P.get(x.id);
        if (pinned && pinned.has(x.id)) { p.vx = p.vy = 0; continue; }
        p.vx += (W / 2 - p.x) * 0.012; p.vy += (H / 2 - p.y) * 0.012;
        const sp = Math.sqrt(p.vx * p.vx + p.vy * p.vy), max = 30 * t + 2;
        if (sp > max) { p.vx *= max / sp; p.vy *= max / sp; }
        p.x += p.vx; p.y += p.vy;
        p.vx *= 0.55; p.vy *= 0.55;
      }
    }
    for (const x of n) { const p = P.get(x.id); pos[x.id] = { x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 }; }
  }

  // ---------- the document kind ----------
  const view = { sel: null, hover: null, vb: null, search: '' };
  const K = {
    icon: '🧠',
    label: 'Connections Graph',
    create(project, name) { return K.normalize({ id: SD.uid(), kind: 'graph', name }); },
    normalize(d) {
      d.pos = d.pos && typeof d.pos === 'object' ? d.pos : {};
      d.show = d.show && typeof d.show === 'object' ? d.show : {};
      d.opts = d.opts && typeof d.opts === 'object' ? d.opts : {};
      d.depth = +d.depth || 0;
      return d;
    },
    hasContent: () => true,
    status(d) { const g = build(SD.ui.project, d); return `Connections  ·  ${g.nodes.length} dots  ·  ${g.edges.length} links` + (d.focus && d.depth ? '  ·  local graph' : ''); },
    navigator(d) {
      const g = build(SD.ui.project, d);
      return { label: 'Most connected', empty: 'Nothing is linked yet.', items: g.nodes.slice().sort((a, b) => b.deg - a.deg).slice(0, 40).map((n) => ({ text: n.label, len: String(n.deg), current: view.sel === n.id, onclick: () => { view.sel = n.id; SD.ui.renderView(); } })) };
    },
    toolbar(d) {
      const { h } = SD.ui;
      const s = h('input', { class: 'input small gr-search', type: 'search', placeholder: 'Find a dot…', value: view.search, oninput: (e) => { view.search = e.target.value; highlight(); } });
      s.addEventListener('keydown', (e) => { if (e.key === 'Enter') { const g = build(SD.ui.project, d); const hit = g.nodes.find((n) => n.label.toLowerCase().includes(view.search.toLowerCase())); if (hit) { view.sel = hit.id; SD.ui.renderView(); } } });
      return [
        s,
        h('select', { class: 'select small', title: 'Show everything, or only what is near the selected dot', onchange: (e) => { d.depth = +e.target.value; if (d.depth && !d.focus) d.focus = view.sel; (d.touch || SD.ui.markDirty)(); SD.ui.renderView(); } },
          [[0, 'Whole project'], [1, 'Local: 1 step'], [2, 'Local: 2 steps'], [3, 'Local: 3 steps']].map(([v, l]) => h('option', { value: v, selected: d.depth === v }, l))),
        h('button', { class: 'btn small', title: 'Let the dots find their places again', onclick: () => { d.pos = {}; (d.touch || SD.ui.markDirty)(); SD.ui.renderView(); } }, 'Re-arrange'),
        h('button', { class: 'btn ghost small', onclick: () => { view.vb = null; SD.ui.renderView(); } }, 'Fit'),
      ];
    },
    render(root, d) { render(root, d); },
  };
  SD.KINDS.graph = K;
  // open the project's graph focused on one thing (from a catalog page)
  SD.showInGraph = (id) => {
    const { project } = SD.ui;
    let d = project.documents.find((x) => x.kind === 'graph');
    if (!d) { d = K.create(project, 'Connections'); project.documents.push(d); }
    d.focus = id; d.depth = d.depth || 2; view.sel = id;
    SD.ui.markDirty();
    SD.ui.selectDoc(d.id);
  };

  let highlight = () => {};
  function render(root, d) {
    const U = SD.ui, { h, project } = U;
    const wld = SD.world && SD.world.current();
    if (d.focus && d.depth && !project.catalog.some((c) => c.id === d.focus) && !project.documents.some((x) => x.id === d.focus) && !(wld && wld.pages.some((x) => x.id === d.focus))) { d.focus = null; d.depth = 0; }
    const g = build(project, d);
    const fresh = g.nodes.filter((n) => !d.pos[n.id]).length;
    if (fresh) layout(g, d.pos, fresh > g.nodes.length / 2 ? 320 : 120, new Set(g.nodes.filter((n) => d.pos[n.id]).map((n) => n.id)));
    const groups = GROUPS();
    const colorOf = (n) => (groups.find((x) => x.id === n.group) || {}).color || DOC;
    const rOf = (n) => 4 + Math.min(16, Math.sqrt(n.deg) * 2.6);
    const NS = 'http://www.w3.org/2000/svg';
    const el = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v); return e; };
    // the view box: fit everything the first time
    const fit = () => {
      if (!g.nodes.length) return { x: 0, y: 0, w: W, h: H };
      const xs = g.nodes.map((n) => d.pos[n.id].x), ys = g.nodes.map((n) => d.pos[n.id].y);
      const x0 = Math.min(...xs) - 60, x1 = Math.max(...xs) + 60, y0 = Math.min(...ys) - 40, y1 = Math.max(...ys) + 40;
      let w = Math.max(300, x1 - x0), hh = Math.max(200, y1 - y0);
      const box = root.getBoundingClientRect(), ar = box.width && box.height ? box.width / box.height : 1.5;
      if (w / hh < ar) { const nw = hh * ar; return { x: x0 - (nw - w) / 2, y: y0, w: nw, h: hh }; }
      const nh = w / ar; return { x: x0, y: y0 - (nh - hh) / 2, w, h: nh };
    };
    if (!view.vb || view.doc !== d.id) { view.vb = fit(); view.doc = d.id; }
    const svg = el('svg', { class: 'gr-svg', viewBox: `${view.vb.x} ${view.vb.y} ${view.vb.w} ${view.vb.h}`, role: 'img', 'aria-label': 'Connections graph' });
    const gl = el('g', { class: 'gr-links' }), gn = el('g', { class: 'gr-nodes' });
    svg.append(gl, gn);
    const lineOf = new Map(), dotOf = new Map();
    for (const e of g.edges) {
      const a = d.pos[e.a], b = d.pos[e.b];
      const ln = el('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: 'gr-link ' + e.types.map((t) => 'gt-' + t).join(' '), 'stroke-width': Math.min(4, 0.8 + Math.log(e.w + 1) * 0.6) });
      if (e.color) ln.style.stroke = e.color;
      gl.append(ln);
      lineOf.set(e, ln);
    }
    const adj = new Map();
    for (const e of g.edges) { (adj.get(e.a) || adj.set(e.a, new Set()).get(e.a)).add(e.b); (adj.get(e.b) || adj.set(e.b, new Set()).get(e.b)).add(e.a); }
    const many = g.nodes.length > 70;
    for (const n of g.nodes) {
      const p = d.pos[n.id];
      const gr = el('g', { class: 'gr-node' + (n.group === 'ghost' ? ' ghost' : '') + (n.deg >= 4 || !many ? ' big' : ''), transform: `translate(${p.x},${p.y})`, 'data-id': n.id, tabindex: 0 });
      const c = el('circle', { r: rOf(n) });
      c.style.fill = n.group === 'ghost' ? 'var(--panel)' : colorOf(n);
      if (n.group === 'ghost') c.style.stroke = GHOST;
      const t = el('text', { y: rOf(n), dy: '1.15em', 'text-anchor': 'middle' });
      t.textContent = n.label.length > 28 ? n.label.slice(0, 26) + '…' : n.label;
      const tip = el('title'); tip.textContent = `${n.label} — ${(groups.find((x) => x.id === n.group) || {}).label || ''} · ${n.deg} link${n.deg === 1 ? '' : 's'}`;
      gr.append(c, t, tip);
      gn.append(gr);
      dotOf.set(n.id, gr);
    }
    // what is lit up: the hovered or selected dot and its neighbours, or search hits
    highlight = () => {
      const focus = view.hover || view.sel;
      const q = view.search.trim().toLowerCase();
      const near = focus ? new Set([focus, ...(adj.get(focus) || [])]) : null;
      for (const n of g.nodes) {
        const dot = dotOf.get(n.id);
        const hit = q && n.label.toLowerCase().includes(q);
        dot.classList.toggle('dim', (near && !near.has(n.id)) || (!!q && !hit));
        dot.classList.toggle('on', n.id === view.sel);
        dot.classList.toggle('hit', !!hit);
        dot.classList.toggle('near', !!near && near.has(n.id) && n.id !== focus);
      }
      for (const [e, ln] of lineOf) { const lit = focus && (e.a === focus || e.b === focus); ln.classList.toggle('lit', !!lit); ln.classList.toggle('dim', !!focus && !lit); }
    };

    // panning, zooming, dragging dots
    const toSvg = (ev) => { const r = svg.getBoundingClientRect(); return { x: view.vb.x + ((ev.clientX - r.left) / r.width) * view.vb.w, y: view.vb.y + ((ev.clientY - r.top) / r.height) * view.vb.h }; };
    const scaleText = () => { const px = svg.clientWidth || 900; const k = view.vb.w / px; svg.style.setProperty('--gr-fs', (11.5 * Math.max(0.35, k)).toFixed(2) + 'px'); svg.classList.toggle('zoomed', k < 1.1); };
    const setVB = () => { svg.setAttribute('viewBox', `${view.vb.x} ${view.vb.y} ${view.vb.w} ${view.vb.h}`); scaleText(); };
    const moveDot = (id) => {
      const p = d.pos[id];
      dotOf.get(id).setAttribute('transform', `translate(${p.x},${p.y})`);
      for (const [e, ln] of lineOf) { if (e.a === id) { ln.setAttribute('x1', p.x); ln.setAttribute('y1', p.y); } if (e.b === id) { ln.setAttribute('x2', p.x); ln.setAttribute('y2', p.y); } }
    };
    let drag = null;
    svg.addEventListener('pointerdown', (ev) => {
      const dot = ev.target.closest('.gr-node');
      const at = toSvg(ev);
      drag = dot ? { id: dot.dataset.id, ox: at.x - d.pos[dot.dataset.id].x, oy: at.y - d.pos[dot.dataset.id].y, moved: false } : { pan: true, sx: ev.clientX, sy: ev.clientY, vb: { ...view.vb }, moved: false };
      svg.setPointerCapture(ev.pointerId);
    });
    svg.addEventListener('pointermove', (ev) => {
      if (!drag) {
        const dot = ev.target.closest('.gr-node');
        const id = dot ? dot.dataset.id : null;
        if (id !== view.hover) { view.hover = id; highlight(); }
        return;
      }
      if (drag.pan) {
        const r = svg.getBoundingClientRect();
        const dx = ((ev.clientX - drag.sx) / r.width) * drag.vb.w, dy = ((ev.clientY - drag.sy) / r.height) * drag.vb.h;
        if (Math.abs(ev.clientX - drag.sx) + Math.abs(ev.clientY - drag.sy) > 3) drag.moved = true;
        view.vb.x = drag.vb.x - dx; view.vb.y = drag.vb.y - dy; setVB();
      } else {
        const at = toSvg(ev);
        d.pos[drag.id] = { x: at.x - drag.ox, y: at.y - drag.oy };
        drag.moved = true;
        moveDot(drag.id);
      }
    });
    svg.addEventListener('pointerup', () => {
      if (!drag) return;
      const was = drag;
      drag = null;
      if (was.pan) { if (!was.moved && view.sel) { view.sel = null; highlight(); drawInfo(); } return; }
      if (was.moved) { (d.touch || U.markDirty)(); return; }
      view.sel = was.id;
      highlight(); drawInfo(); U.renderNavigatorSoon();
    });
    svg.addEventListener('dblclick', (ev) => { const dot = ev.target.closest('.gr-node'); if (dot) openNode(g.all.get(dot.dataset.id)); });
    svg.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      const at = toSvg(ev);
      const f = Math.exp(ev.deltaY * 0.0012);
      const w = Math.max(120, Math.min(8000, view.vb.w * f)), hh = (w / view.vb.w) * view.vb.h;
      view.vb = { x: at.x - ((at.x - view.vb.x) * w) / view.vb.w, y: at.y - ((at.y - view.vb.y) * hh) / view.vb.h, w, h: hh };
      setVB();
    }, { passive: false });
    svg.addEventListener('keydown', (ev) => { const dot = ev.target.closest && ev.target.closest('.gr-node'); if (dot && ev.key === 'Enter') openNode(g.all.get(dot.dataset.id)); });

    // filters
    const present = new Set([...g.all.values()].map((n) => n.group));
    const show = Object.assign({}, DEFAULT_SHOW, d.show);
    const opts = Object.assign({ together: true, appears: true, relations: true }, d.opts);
    const check = (label, on, fn, color) => h('label', { class: 'check gr-check' }, h('input', { type: 'checkbox', checked: on, onchange: (e) => { fn(e.target.checked); (d.touch || U.markDirty)(); U.renderView(); } }), color ? h('i', { class: 'gr-key', style: `background:${color}` }) : null, label);
    const filters = h('details', { class: 'gr-filters', open: !!view.filtersOpen, ontoggle: (e) => { view.filtersOpen = e.target.open; } },
      h('summary', {}, 'Filters'),
      h('div', { class: 'gr-fgroup' }, h('div', { class: 'lbl' }, 'Show'),
        groups.filter((x) => present.has(x.id) || (x.id === 'scene' && !d.worldOnly)).map((x) => check(x.label, show[x.id] !== false, (v) => { d.show[x.id] = v; }, x.color))),
      h('div', { class: 'gr-fgroup' }, h('div', { class: 'lbl' }, 'Links'),
        d.worldOnly ? null : check('Who and what is in the scripts', opts.appears, (v) => { d.opts.appears = v; }),
        d.worldOnly ? null : check('Characters who share a scene', opts.together, (v) => { d.opts.together = v; }),
        d.worldOnly ? null : check('Relationship maps', opts.relations, (v) => { d.opts.relations = v; }),
        d.worldOnly || !(SD.world && SD.world.current()) ? null : check('The world', opts.world !== false, (v) => { d.opts.world = v; }),
        check('Hide dots without links', !!d.hideLonely, (v) => { d.hideLonely = v; })),
      h('p', { class: 'muted small' }, 'Lines come from catalog links (played by, worn by…), what notes are about, [[links]] you write in notes, descriptions and scene synopses, the scripts, and relationship maps.'));

    // the selected dot
    const info = h('div', { class: 'gr-info' });
    const drawInfo = () => {
      const n = view.sel && g.all.get(view.sel);
      if (!n) { info.hidden = true; return; }
      info.hidden = false;
      const near = [...(adj.get(n.id) || [])].map((id) => g.all.get(id)).filter(Boolean).sort((a, b) => b.deg - a.deg);
      const grp = groups.find((x) => x.id === n.group) || {};
      info.replaceChildren(
        h('div', { class: 'gr-info-head' }, h('i', { class: 'gr-key', style: `background:${grp.color}` }), h('div', {}, h('b', {}, n.label), h('div', { class: 'muted small' }, (n.group === 'ghost' ? 'Linked with [[ ]] but does not exist yet' : grp.label) + ' · ' + near.length + ' link' + (near.length === 1 ? '' : 's'))),
          h('button', { class: 'icon-btn', 'aria-label': 'Close', onclick: () => { view.sel = null; highlight(); drawInfo(); } }, '×')),
        h('div', { class: 'row-gap' },
          h('button', { class: 'btn primary small', onclick: () => openNode(n) }, n.group === 'ghost' ? 'Create it…' : n.ref && n.ref.type === 'newchar' ? 'Make a profile' : 'Open'),
          d.focus === n.id && d.depth ? h('button', { class: 'btn small', onclick: () => { d.depth = 0; (d.touch || U.markDirty)(); U.renderView(); } }, 'Show everything') : h('button', { class: 'btn small', onclick: () => { d.focus = n.id; d.depth = 1; (d.touch || U.markDirty)(); U.renderView(); } }, 'Only what is near')),
        near.length ? h('ul', { class: 'gr-near' }, near.slice(0, 30).map((m) => h('li', {}, h('button', { class: 'linklike', onclick: () => { view.sel = m.id; highlight(); drawInfo(); } }, h('i', { class: 'gr-key', style: `background:${(groups.find((x) => x.id === m.group) || {}).color}` }), m.label)))) : null);
    };
    const legend = h('div', { class: 'gr-help muted small' }, 'Drag to move · scroll to zoom · click a dot to see its links · double-click to open');
    root.append(h('div', { class: 'gr-wrap' }, svg, filters, info, legend, g.nodes.length ? null : h('div', { class: 'gr-empty' }, h('p', {}, 'Nothing to show with these filters.'))));
    highlight(); drawInfo();
    setTimeout(scaleText, 0);
    if (window.ResizeObserver) new ResizeObserver(scaleText).observe(svg);
  }

  async function openNode(n) {
    const U = SD.ui;
    if (!n || !n.ref) return;
    const r = n.ref;
    if (r.type === 'item') U.openCatalogItem(r.item.id);
    else if (r.type === 'doc') U.selectDoc(r.doc.id);
    else if (r.type === 'scene') U.goToScene(r.doc.id, r.scene.id);
    else if (r.type === 'newchar') U.openCatalogItem(null, { category: 'character', name: r.name });
    else if (r.type === 'ghost') SD.createLinked(r.name);
    else if (r.type === 'wpage') SD.worldUI.open(r.page.id);
  }
  // a [[link]] to something that does not exist yet: make it
  SD.createLinked = async (name) => {
    const U = SD.ui, { h } = U;
    const inWorld = U.state.docId === '__world';
    const world = SD.world && SD.world.current();
    const wk = world ? SD.WORLD_TYPES.map((t) => ['w:' + t.id, '🌍 World: ' + t.one]) : [];
    const kinds = inWorld ? wk : [['note', '📝 A note'], ['character', 'Character'], ['location', 'Location'], ...SD.CATEGORIES.filter((c) => !['character', 'location', 'actor', 'crew'].includes(c.id)).map((c) => [c.id, c.one]), ...wk];
    let pick = kinds[0][0];
    const sel = h('select', { class: 'select', onchange: (e) => { pick = e.target.value; } }, kinds.map(([v, l]) => h('option', { value: v }, l)));
    const ok = await U.modal({ title: `Create “${name}”`, body: h('div', {}, h('p', { class: 'muted small' }, 'Nothing is called this yet. What should it be?'), sel), buttons: [{ label: 'Cancel', value: false }, { label: 'Create', value: true, primary: true }] });
    if (!ok) return;
    if (pick.startsWith('w:')) { SD.worldUI.newPage(pick.slice(2), name); return; }
    if (pick === 'note') {
      const d = SD.newNote(name);
      U.project.documents.push(d);
      (d.touch || U.markDirty)(); U.renderDocList(); U.selectDoc(d.id);
    } else U.openCatalogItem(null, { category: pick, name });
  };
})();
