/* Scriptdesk — branching story (games, interactive fiction): scenes as nodes, choices as arrows,
   conditions and variables, a map, a gamebook-style script, a play mode, checks, and Twine / Ink export. */
(function () {
  'use strict';
  const SD = (window.SD = window.SD || {});
  SD.KINDS = SD.KINDS || {};
  const U = () => SD.ui;
  const NW = 210, NH = 92; // node card size on the map

  // ---------- a tiny, safe expression language for conditions and effects ----------
  // conditions: trust >= 2 and metNoor, not hasGun, money > 100 or name == "Noor"
  // effects:    trust += 1; metNoor = true; mood = "angry"
  function tokens(src) {
    const out = [];
    const re = /\s*(?:(\d+(?:\.\d+)?)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|(==|!=|>=|<=|\+=|-=|&&|\|\||[-+*/<>=!();,])|([A-Za-z_][\w]*))/y;
    let m;
    re.lastIndex = 0;
    while (re.lastIndex < src.length) {
      if (/^\s*$/.test(src.slice(re.lastIndex))) break;
      const at = re.lastIndex;
      m = re.exec(src);
      if (!m || m.index !== at) throw new Error('I don’t understand “' + src.slice(at).trim().slice(0, 12) + '”');
      if (m[1]) out.push({ t: 'num', v: +m[1] });
      else if (m[2]) out.push({ t: 'str', v: m[2].slice(1, -1).replace(/\\(.)/g, '$1') });
      else if (m[3]) out.push({ t: 'op', v: m[3] === '&&' ? 'and' : m[3] === '||' ? 'or' : m[3] });
      else { const w = m[4]; const lw = w.toLowerCase(); out.push(['and', 'or', 'not'].includes(lw) ? { t: 'op', v: lw } : lw === 'true' || lw === 'false' ? { t: 'bool', v: lw === 'true' } : { t: 'id', v: w }); }
    }
    return out;
  }
  function parseExpr(src) {
    const ts = tokens(src);
    let i = 0;
    const peek = () => ts[i], isOp = (v) => ts[i] && ts[i].t === 'op' && ts[i].v === v;
    const eat = (v) => { if (!isOp(v)) throw new Error('Expected “' + v + '”'); i++; };
    const bin = (next, ops) => () => { let a = next(); while (ts[i] && ts[i].t === 'op' && ops.includes(ts[i].v)) { const op = ts[i++].v; const b = next(); a = { op, a, b }; } return a; };
    const primary = () => {
      const t = peek();
      if (!t) throw new Error('Something is missing at the end');
      if (isOp('(')) { i++; const e = or(); eat(')'); return e; }
      if (isOp('not') || isOp('!')) { i++; return { op: 'not', a: primary() }; }
      if (isOp('-')) { i++; return { op: 'neg', a: primary() }; }
      i++;
      if (t.t === 'num' || t.t === 'str' || t.t === 'bool') return { v: t.v };
      if (t.t === 'id') return { id: t.v };
      throw new Error('Unexpected “' + t.v + '”');
    };
    const mul = bin(primary, ['*', '/']), add = bin(mul, ['+', '-']), cmp = bin(add, ['==', '!=', '>=', '<=', '>', '<', '=']), and = bin(cmp, ['and']), or = bin(and, ['or']);
    const e = or();
    if (i < ts.length) throw new Error('Unexpected “' + ts[i].v + '”');
    return e;
  }
  function evalExpr(e, vars) {
    if ('v' in e) return e.v;
    if (e.id) return Object.prototype.hasOwnProperty.call(vars, e.id) ? vars[e.id] : 0;
    const a = () => evalExpr(e.a, vars), b = () => evalExpr(e.b, vars);
    switch (e.op) {
      case 'not': return !a();
      case 'neg': return -a();
      case 'and': return !!(a() && b());
      case 'or': return !!(a() || b());
      case '==': case '=': return a() == b(); // eslint-disable-line eqeqeq
      case '!=': return a() != b(); // eslint-disable-line eqeqeq
      case '>=': return a() >= b(); case '<=': return a() <= b(); case '>': return a() > b(); case '<': return a() < b();
      case '+': return a() + b(); case '-': return a() - b(); case '*': return a() * b(); case '/': { const d = b(); return d ? a() / d : 0; }
      default: return 0;
    }
  }
  const idsIn = (e, out = new Set()) => { if (!e) return out; if (e.id) out.add(e.id); if (e.a) idsIn(e.a, out); if (e.b) idsIn(e.b, out); return out; };
  // "trust += 1; metNoor = true" -> [{ name, op, expr }]
  function parseEffects(src) {
    return String(src || '').split(/[;\n]/).map((x) => x.trim()).filter(Boolean).map((st) => {
      const m = st.match(/^([A-Za-z_][\w]*)\s*(\+=|-=|=|\+\+|--)\s*(.*)$/);
      if (!m) throw new Error('Write effects like “trust += 1” or “metNoor = true”');
      if (m[2] === '++' || m[2] === '--') return { name: m[1], op: m[2] === '++' ? '+=' : '-=', expr: { v: 1 } };
      if (!m[3].trim()) throw new Error('What should “' + m[1] + '” become?');
      return { name: m[1], op: m[2], expr: parseExpr(m[3]) };
    });
  }
  const tryParse = (fn, src) => { try { return { ok: fn(src) }; } catch (e) { return { err: e.message }; } };
  const test = (cond, vars) => { if (!String(cond || '').trim()) return true; const r = tryParse(parseExpr, cond); return r.ok ? !!evalExpr(r.ok, vars) : true; };
  const apply = (fx, vars) => { const r = tryParse(parseEffects, fx); if (!r.ok) return; for (const s of r.ok) { const v = evalExpr(s.expr, vars); vars[s.name] = s.op === '+=' ? (+vars[s.name] || 0) + v : s.op === '-=' ? (+vars[s.name] || 0) - v : v; } };
  const startVars = (d) => { const v = {}; for (const x of d.vars) { const r = tryParse(parseExpr, String(x.value == null || x.value === '' ? '0' : x.value)); v[x.name] = r.ok ? evalExpr(r.ok, {}) : x.value; } return v; };
  SD.branchExpr = { parseExpr, parseEffects, evalExpr, test, apply };

  // ---------- the model ----------
  const newNode = (props) => Object.assign({ id: SD.uid(), title: '', text: '', choices: [], x: 80, y: 80, set: '', ending: false, endName: '', endKind: '' }, props || {});
  const byId = (d, id) => d.nodes.find((n) => n.id === id) || null;
  const label = (d, n) => (n ? (n.title || 'Scene ' + (d.nodes.indexOf(n) + 1)) : '—');
  // the order to read: from the start, breadth first; unreachable scenes after
  function order(d) {
    const seen = new Set(), out = [];
    const q = d.start && byId(d, d.start) ? [d.start] : [];
    while (q.length) { const id = q.shift(); if (seen.has(id)) continue; seen.add(id); const n = byId(d, id); if (!n) continue; out.push(n); for (const c of n.choices) if (c.to && !seen.has(c.to)) q.push(c.to); }
    return { reachable: out, unreachable: d.nodes.filter((n) => !seen.has(n.id)) };
  }
  function analyze(d) {
    const { reachable, unreachable } = order(d);
    const issues = [];
    const num = new Map([...reachable, ...unreachable].map((n, i) => [n.id, i + 1]));
    if (!d.start || !byId(d, d.start)) issues.push({ kind: 'error', text: 'No start scene. Choose one: select a scene and press “Start here”.' });
    for (const n of unreachable) issues.push({ kind: 'warn', node: n, text: `${num.get(n.id)}. ${label(d, n)} can never be reached — no choice leads here.` });
    const declared = new Set(d.vars.map((v) => v.name)), read = new Set(), written = new Set();
    for (const n of d.nodes) {
      if (!n.ending && !n.choices.length) issues.push({ kind: 'warn', node: n, text: `${num.get(n.id)}. ${label(d, n)} is a dead end: no choices, and it is not marked as an ending.` });
      const fx = tryParse(parseEffects, n.set);
      if (fx.err) issues.push({ kind: 'error', node: n, text: `${num.get(n.id)}. ${label(d, n)}: “${n.set}” — ${fx.err}` }); else for (const s of fx.ok) { written.add(s.name); idsIn(s.expr, read); }
      for (const c of n.choices) {
        if (!c.to || !byId(d, c.to)) issues.push({ kind: 'error', node: n, text: `${num.get(n.id)}. ${label(d, n)}: the choice “${c.text || '…'}” leads nowhere.` });
        if (String(c.cond || '').trim()) { const r = tryParse(parseExpr, c.cond); if (r.err) issues.push({ kind: 'error', node: n, text: `${num.get(n.id)}. ${label(d, n)}: condition “${c.cond}” — ${r.err}` }); else idsIn(r.ok, read); }
        const cf = tryParse(parseEffects, c.set);
        if (cf.err) issues.push({ kind: 'error', node: n, text: `${num.get(n.id)}. ${label(d, n)}: effect “${c.set}” — ${cf.err}` }); else for (const s of cf.ok) { written.add(s.name); idsIn(s.expr, read); }
      }
    }
    for (const v of read) if (!declared.has(v) && !written.has(v)) issues.push({ kind: 'warn', text: `“${v}” is checked, but nothing ever sets it.` });
    for (const v of declared) if (!read.has(v)) issues.push({ kind: 'info', text: `“${v}” is never checked by a condition — does it matter?` });
    for (const v of written) if (!declared.has(v)) issues.push({ kind: 'info', text: `“${v}” is set but not in the list of variables (it starts at 0).` });
    // paths from the start to each ending (ignoring conditions), loops counted once
    const endings = d.nodes.filter((n) => n.ending);
    const paths = new Map(endings.map((n) => [n.id, 0]));
    let total = 0, shortest = Infinity, longest = 0, capped = false;
    const walk = (id, depth, onPath) => {
      if (total > 20000) { capped = true; return; }
      const n = byId(d, id);
      if (!n) return;
      if (n.ending) { paths.set(n.id, paths.get(n.id) + 1); total++; shortest = Math.min(shortest, depth); longest = Math.max(longest, depth); }
      for (const c of n.choices) if (c.to && !onPath.has(c.to)) { onPath.add(c.to); walk(c.to, depth + 1, onPath); onPath.delete(c.to); }
    };
    if (d.start && byId(d, d.start)) walk(d.start, 1, new Set([d.start]));
    for (const e of endings) if (!paths.get(e.id) && reachable.includes(e)) issues.push({ kind: 'info', node: e, text: `The ending “${e.endName || label(d, e)}” is only reachable through a loop.` });
    return { issues, num, endings, paths, total, capped, shortest: shortest === Infinity ? 0 : shortest, longest, reachable, unreachable, choices: d.nodes.reduce((s, n) => s + n.choices.length, 0) };
  }
  SD.branchAnalyze = analyze;

  // a scene's text, screenplay style: CHARACTER on its own line, then the line; (parenthetical); INT./EXT. headings
  function formatText(text) {
    const { h } = U();
    const out = [];
    const blocks = String(text || '').replace(/\r/g, '').split(/\n\s*\n/);
    for (const b of blocks) {
      const lines = b.split('\n').filter((l) => l.trim());
      if (!lines.length) continue;
      const first = lines[0].trim();
      if (/^(INT|EXT|INT\.\/EXT|I\/E)[ .]/i.test(first)) { out.push(h('div', { class: 'br-head' }, first.toUpperCase())); lines.shift(); if (lines.length) out.push(h('div', { class: 'br-action' }, lines.join('\n'))); continue; }
      const isCue = (l) => /^[^a-z]*[A-Z][^a-z]*$/.test(l.trim()) && l.trim().length < 40 && !/[.!?]$/.test(l.trim().replace(/\)$/, ''));
      if (lines.length > 1 && isCue(first)) {
        out.push(h('div', { class: 'br-char' }, first));
        for (const l of lines.slice(1)) out.push(h('div', { class: /^\(.*\)$/.test(l.trim()) ? 'br-paren' : 'br-dial' }, l.trim()));
        continue;
      }
      if (/^>.*<$/.test(first)) { out.push(h('div', { class: 'br-center' }, first.replace(/^>|<$/g, '').trim())); continue; }
      out.push(h('div', { class: 'br-action' }, lines.join('\n')));
    }
    return out;
  }

  // ---------- the document kind ----------
  const view = { sel: null, play: null, showLocked: false };
  const K = {
    icon: '🎮',
    label: 'Branching Story',
    tabs: [['map', 'Map'], ['script', 'Script'], ['play', 'Play'], ['checks', 'Checks']],
    create(project, name) {
      const a = newNode({ title: 'Opening', x: 60, y: 160, text: 'Describe what happens. Write dialogue like a screenplay:\n\nNOOR\n(quietly)\nAre you going to tell anyone?' });
      const b = newNode({ title: 'Tell the truth', x: 340, y: 60 }), c = newNode({ title: 'Lie', x: 340, y: 260 });
      a.choices = [{ id: SD.uid(), text: 'Tell her the truth', to: b.id, cond: '', set: 'trust += 1' }, { id: SD.uid(), text: 'Lie to her', to: c.id, cond: '', set: 'trust -= 1' }];
      b.ending = true; b.endName = 'Honest ending'; b.endKind = 'good';
      c.ending = true; c.endName = 'Alone again'; c.endKind = 'bad';
      return K.normalize({ id: SD.uid(), kind: 'branch', name, nodes: [a, b, c], start: a.id, vars: [{ id: SD.uid(), name: 'trust', value: '0' }] });
    },
    normalize(d) {
      d.nodes = (Array.isArray(d.nodes) ? d.nodes : []).map((n) => newNode(n));
      for (const n of d.nodes) n.choices = (Array.isArray(n.choices) ? n.choices : []).map((c) => Object.assign({ id: SD.uid(), text: '', to: '', cond: '', set: '' }, c));
      d.vars = Array.isArray(d.vars) ? d.vars : [];
      if (d.start && !byId(d, d.start)) d.start = d.nodes[0] ? d.nodes[0].id : null;
      return d;
    },
    hasContent: (d) => d.nodes.some((n) => n.text.trim() || n.choices.length),
    status(d) { const a = analyze(d); return `Branching story  ·  ${d.nodes.length} scenes  ·  ${a.choices} choices  ·  ${a.endings.length} endings  ·  ${a.capped ? '20,000+' : a.total.toLocaleString()} paths` + (a.issues.some((x) => x.kind !== 'info') ? '  ·  ⚠ ' + a.issues.filter((x) => x.kind !== 'info').length + ' to check' : ''); },
    navigator(d) {
      const a = analyze(d);
      return { label: 'Scenes', empty: 'No scenes yet.', items: [...a.reachable, ...a.unreachable].map((n) => ({ text: `${a.num.get(n.id)}. ${label(d, n)}`, len: n.id === d.start ? '▶' : n.ending ? '■' : n.choices.length + '→', current: view.sel === n.id, onclick: () => { view.sel = n.id; U().state.kindTab.branch = 'map'; U().renderView(); } })) };
    },
    toolbar(d) {
      const { h, popupMenu, download, safeName } = U();
      return [
        h('button', { class: 'btn small', onclick: () => { const n = addNode(d); view.sel = n.id; U().state.kindTab.branch = 'map'; changed(); } }, '+ Scene'),
        h('button', { class: 'btn small', title: 'Put the scenes in columns, from the start onwards', onclick: () => { tidy(d); changed(); } }, 'Tidy up'),
        h('div', { class: 'tb-group' },
          h('button', { class: 'btn ghost small', onclick: (e) => popupMenu(e.currentTarget, [
            { label: 'Twine (.twee, Harlowe)', run: () => download(safeName(d.name) + '.twee', toTwee(d), 'text/plain;charset=utf-8') },
            { label: 'Ink (.ink, for Unity & Unreal)', run: () => download(safeName(d.name) + '.ink', toInk(d), 'text/plain;charset=utf-8') },
            { label: 'JSON (for your own game code)', run: () => download(safeName(d.name) + '.json', JSON.stringify({ title: d.name, start: d.start, variables: d.vars.map((v) => ({ name: v.name, value: v.value })), scenes: d.nodes.map((n) => ({ id: n.id, title: n.title, text: n.text, cutscene: !!n.cutscene, onEnter: n.set, ending: n.ending ? { name: n.endName, kind: n.endKind } : null, choices: n.choices.map((c) => ({ text: c.text, to: c.to, condition: c.cond, effects: c.set })) })) }, null, 2), 'application/json') },
          ]) }, 'Export ▾'),
          h('button', { class: 'btn ghost small', onclick: () => K.print(d) }, 'Print')),
      ];
    },
    render(root, d) {
      const tab = U().tab('branch', 'map');
      if (view.sel && !byId(d, view.sel)) view.sel = null;
      if (tab === 'script') root.append(scriptView(d));
      else if (tab === 'play') root.append(playView(d));
      else if (tab === 'checks') root.append(checksView(d));
      else mapView(root, d);
    },
    print(d) {
      const { printNodes, project } = U();
      printNodes('print-branch', [scriptView(d, true)], { title: [project.title, d.name].filter(Boolean).join(' - ') });
    },
  };
  SD.KINDS.branch = K;
  const changed = () => { U().markDirty(); U().renderView(); };
  const soft = () => { U().markDirty(); U().renderStatusSoon(); U().renderNavigatorSoon(); };
  function addNode(d, props) {
    const sel = view.sel && byId(d, view.sel);
    const n = newNode(Object.assign({ x: sel ? sel.x + 280 : 60 + (d.nodes.length % 5) * 40, y: sel ? sel.y + (sel.choices.length * 110) : 60 + d.nodes.length * 30 }, props || {}));
    d.nodes.push(n);
    if (!d.start) d.start = n.id;
    return n;
  }
  // columns by distance from the start
  function tidy(d) {
    const depth = new Map();
    const q = d.start ? [[d.start, 0]] : [];
    while (q.length) { const [id, k] = q.shift(); if (depth.has(id)) continue; depth.set(id, k); const n = byId(d, id); if (n) for (const c of n.choices) if (c.to && !depth.has(c.to)) q.push([c.to, k + 1]); }
    const cols = new Map();
    for (const n of d.nodes) { const k = depth.has(n.id) ? depth.get(n.id) : Math.max(0, ...depth.values()) + 1; if (!cols.has(k)) cols.set(k, []); cols.get(k).push(n); }
    for (const [k, list] of cols) list.forEach((n, i) => { n.x = 40 + k * (NW + 90); n.y = 40 + i * (NH + 50); });
  }

  // ---------- map ----------
  function mapView(root, d) {
    const { h } = U();
    const a = analyze(d);
    const w = Math.max(1200, ...d.nodes.map((n) => n.x + NW + 200)), ht = Math.max(700, ...d.nodes.map((n) => n.y + NH + 200));
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'br-edges'); svg.setAttribute('width', w); svg.setAttribute('height', ht);
    svg.innerHTML = '<defs><marker id="br-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="currentColor"/></marker></defs>';
    const canvas = h('div', { class: 'br-canvas', style: `width:${w}px;height:${ht}px` }, svg);
    const drawEdges = () => {
      [...svg.querySelectorAll('g')].forEach((x) => x.remove());
      for (const n of d.nodes) n.choices.forEach((c, ci) => {
        const t = byId(d, c.to);
        if (!t) return;
        const x1 = n.x + NW, y1 = n.y + 24 + Math.min(ci, 4) * 14, x2 = t.x, y2 = t.y + NH / 2;
        const back = x2 < x1;
        const mid = back ? Math.max(x1, x2 + NW) + 60 : (x1 + x2) / 2;
        const path = back ? `M${x1},${y1} C${mid},${y1} ${mid},${y2 - 70} ${x2 + NW / 2},${y2 - 70} S${x2 - 50},${y2} ${x2},${y2}` : `M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}`;
        const g = document.createElementNS(NS, 'g');
        g.setAttribute('class', 'br-edge' + (c.cond ? ' cond' : '') + (view.sel && (view.sel === n.id || view.sel === t.id) ? ' lit' : ''));
        g.innerHTML = `<path d="${path}" marker-end="url(#br-arrow)"/>`;
        const lab = document.createElementNS(NS, 'text');
        lab.setAttribute('x', back ? mid : (x1 + x2) / 2); lab.setAttribute('y', back ? y2 - 76 : (y1 + y2) / 2 - 5); lab.setAttribute('text-anchor', 'middle');
        lab.textContent = (c.cond ? '🔒 ' : '') + (c.text || '').slice(0, 26) + ((c.text || '').length > 26 ? '…' : '');
        g.append(lab);
        svg.append(g);
      });
    };
    for (const n of d.nodes) {
      const bad = a.issues.some((x) => x.node === n && x.kind !== 'info');
      const card = h('div', { class: 'br-node' + (view.sel === n.id ? ' on' : '') + (n.ending ? ' end ' + (n.endKind || '') : '') + (n.id === d.start ? ' start' : '') + (bad ? ' bad' : ''), style: `left:${n.x}px;top:${n.y}px;width:${NW}px;height:${NH}px`, dataset: { node: n.id }, tabindex: 0 },
        h('div', { class: 'br-node-top' }, h('span', { class: 'br-no' }, a.num.get(n.id)), n.id === d.start ? h('span', { class: 'br-tag' }, '▶ start') : null, n.ending ? h('span', { class: 'br-tag' }, '■ ' + (n.endName || 'ending')) : null, n.cutscene ? h('span', { class: 'br-tag', title: 'Cutscene' }, '🎬') : null),
        h('div', { class: 'br-node-title' }, label(d, n)),
        h('div', { class: 'br-node-text' }, n.text.replace(/\s+/g, ' ').slice(0, 70)),
        h('div', { class: 'br-node-foot' }, n.choices.length ? n.choices.length + ' choice' + (n.choices.length === 1 ? '' : 's') : n.ending ? '' : '⚠ no choices'));
      canvas.append(card);
    }
    drawEdges();
    // drag scenes; click to select
    let drag = null;
    canvas.addEventListener('pointerdown', (e) => {
      const card = e.target.closest('.br-node');
      if (!card) { if (view.sel) { view.sel = null; changed(); } return; }
      const n = byId(d, card.dataset.node);
      drag = { n, card, sx: e.clientX, sy: e.clientY, x: n.x, y: n.y, moved: false };
      card.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      if (!drag.moved) return;
      drag.n.x = Math.max(0, Math.round((drag.x + dx) / 10) * 10); drag.n.y = Math.max(0, Math.round((drag.y + dy) / 10) * 10);
      drag.card.style.left = drag.n.x + 'px'; drag.card.style.top = drag.n.y + 'px';
      drawEdges();
    });
    canvas.addEventListener('pointerup', () => { if (!drag) return; const was = drag; drag = null; if (was.moved) { U().markDirty(); return; } view.sel = was.n.id; changed(); });
    root.append(h('div', { class: 'br' }, h('div', { class: 'br-map' }, canvas), h('aside', { class: 'story-panel br-panel' }, panel(d, a))));
  }

  // ---------- the side panel: the selected scene, or the story's variables ----------
  // the storyboard of a cutscene scene
  function cutsceneBox(d, n) {
    const { h } = U();
    const cs = SD.shots.cutsceneOf(U().project, d, n);
    if (!cs) return h('div', {}, h('p', { class: 'muted small' }, 'Storyboard it: Scriptdesk drafts the shots from the scene’s text — one per action and per speaker — in a storyboard for this game’s cutscenes.'),
      h('button', { class: 'btn small primary', onclick: () => { const r = SD.shots.makeCutscene(U().project, d, n); U().markDirty(); U().renderDocList(); U().openStoryboard(r.doc.id, r.seq.id); } }, '🎞️ Storyboard it'));
    const secs = cs.seq.shots.reduce((k, x) => k + (+x.duration || 3), 0);
    return h('div', {}, h('p', { class: 'small' }, `${cs.seq.shots.length} shot${cs.seq.shots.length === 1 ? '' : 's'} · about ${SD.formatSeconds(secs)} · in 🎞️ ${cs.doc.name}`),
      h('div', { class: 'row-gap' },
        h('button', { class: 'btn small', onclick: () => U().openStoryboard(cs.doc.id, cs.seq.id) }, 'Open storyboard'),
        cs.seq.shots.length ? h('button', { class: 'btn small', onclick: () => U().playStoryboard(cs.doc.id, cs.seq.id) }, '▶ Watch') : null));
  }
  // open a scene from elsewhere (a cutscene in a storyboard)
  SD.branchOpen = (docId, nodeId) => { view.sel = nodeId; U().state.kindTab.branch = 'map'; U().selectDoc(docId); };

  function panel(d, a) {
    const { h, modal } = U();
    const n = view.sel && byId(d, view.sel);
    const sec = (...k) => h('div', { class: 'ins-section' }, ...k);
    const hint = (fn, src) => { const r = String(src || '').trim() ? tryParse(fn, src) : {}; return r.err ? h('div', { class: 'br-err' }, '⚠ ' + r.err) : null; };
    if (!n) {
      return [
        sec(h('div', { class: 'ins-kicker' }, 'Branching story'),
          h('p', { class: 'small' }, `${d.nodes.length} scenes · ${a.choices} choices · ${a.endings.length} endings · ${a.capped ? 'more than 20,000' : a.total.toLocaleString()} ways through` + (a.total ? ` (${a.shortest}–${a.longest} scenes long)` : '') + '.'),
          h('p', { class: 'muted small' }, 'Click a scene to write it and give it choices. Drag scenes around; “Tidy up” puts them in columns from the start.')),
        sec(h('label', { class: 'lbl' }, 'Variables'),
          h('p', { class: 'muted small' }, 'Things the story remembers: trust, money, whether you saved someone. Choices can change them (trust += 1) and depend on them (trust >= 2).'),
          d.vars.map((v) => h('div', { class: 'br-var' },
            h('input', { class: 'input small', value: v.name, placeholder: 'name', oninput: (e) => { v.name = e.target.value.replace(/[^\w]/g, ''); soft(); } }),
            h('span', { class: 'muted' }, 'starts at'),
            h('input', { class: 'input small', value: v.value, placeholder: '0, true, "text"', oninput: (e) => { v.value = e.target.value; soft(); } }),
            h('button', { class: 'chip-x', 'aria-label': 'Remove variable', onclick: () => { d.vars.splice(d.vars.indexOf(v), 1); changed(); } }, '×'))),
          h('button', { class: 'btn ghost small', onclick: () => { d.vars.push({ id: SD.uid(), name: 'flag' + (d.vars.length + 1), value: 'false' }); changed(); } }, '+ Variable')),
      ];
    }
    const targetSel = (c) => h('select', { class: 'select small', onchange: (e) => {
      if (e.target.value === '__new') { const t = addNode(d, { title: c.text ? c.text.slice(0, 40) : '', x: n.x + NW + 90, y: n.y + n.choices.indexOf(c) * (NH + 30) }); c.to = t.id; changed(); return; }
      c.to = e.target.value; changed();
    } }, h('option', { value: '' }, '→ leads to…'), d.nodes.filter((x) => x !== n).map((x) => h('option', { value: x.id, selected: c.to === x.id }, `→ ${a.num.get(x.id)}. ${label(d, x)}`)), h('option', { value: '__new' }, '→ a new scene'));
    return [
      sec(h('div', { class: 'ins-kicker' }, `Scene ${a.num.get(n.id)}` + (n.id === d.start ? ' · the start' : '')),
        h('input', { class: 'input br-title', value: n.title, placeholder: 'Scene title', oninput: (e) => { n.title = e.target.value; soft(); const c = document.querySelector(`.br-node[data-node="${n.id}"] .br-node-title`); if (c) c.textContent = label(d, n); } }),
        h('textarea', { class: 'input br-text', rows: 9, value: n.text, spellcheck: true, placeholder: 'What happens.\n\nCHARACTER\n(how)\nWhat they say.', oninput: (e) => { n.text = e.target.value; soft(); } }),
        h('div', { class: 'help-text' }, 'Screenplay style: a NAME in capitals on its own line, then their line. INT./EXT. for a location. An empty line between blocks.'),
        h('label', { class: 'lbl' }, 'When the player arrives'), h('input', { class: 'input br-code', value: n.set, placeholder: 'e.g. visitedPier = true', oninput: (e) => { n.set = e.target.value; soft(); } }), hint(parseEffects, n.set)),
      sec(h('label', { class: 'lbl' }, 'Choices'),
        n.choices.map((c, i) => h('div', { class: 'br-choice' },
          h('div', { class: 'br-choice-top' }, h('span', { class: 'br-choice-no' }, String.fromCharCode(65 + i)),
            h('input', { class: 'input small', value: c.text, placeholder: 'What the player can do or say', oninput: (e) => { c.text = e.target.value; soft(); } }),
            h('button', { class: 'chip-x', title: 'Remove choice', 'aria-label': 'Remove choice', onclick: () => { n.choices.splice(i, 1); changed(); } }, '×')),
          targetSel(c),
          h('input', { class: 'input small br-code', value: c.cond, placeholder: 'only if… e.g. trust >= 2', oninput: (e) => { c.cond = e.target.value; soft(); } }), hint(parseExpr, c.cond),
          h('input', { class: 'input small br-code', value: c.set, placeholder: 'then… e.g. trust += 1', oninput: (e) => { c.set = e.target.value; soft(); } }), hint(parseEffects, c.set))),
        n.ending ? h('p', { class: 'muted small' }, 'This is an ending: the story stops here.') : h('button', { class: 'btn small', onclick: () => { n.choices.push({ id: SD.uid(), text: '', to: '', cond: '', set: '' }); changed(); } }, '+ Choice')),
      sec(h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: n.ending, onchange: (e) => { n.ending = e.target.checked; changed(); } }), ' This is an ending'),
        n.ending ? [h('input', { class: 'input small', value: n.endName, placeholder: 'Name of the ending', oninput: (e) => { n.endName = e.target.value; soft(); } }),
          h('select', { class: 'select small', onchange: (e) => { n.endKind = e.target.value; changed(); } }, [['', 'Kind of ending'], ['good', 'Good'], ['bad', 'Bad'], ['neutral', 'Bittersweet / neutral'], ['secret', 'Secret']].map(([v, l]) => h('option', { value: v, selected: n.endKind === v }, l)))] : null),
      sec(h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!n.cutscene, onchange: (e) => { n.cutscene = e.target.checked; changed(); } }), ' 🎬 This scene is a cutscene'),
        n.cutscene ? cutsceneBox(d, n) : h('p', { class: 'muted small' }, 'A cutscene plays like a little film. Plan it shot by shot in a storyboard.')),
      sec(h('div', { class: 'row-gap' },
        n.id === d.start ? null : h('button', { class: 'btn small', onclick: () => { d.start = n.id; changed(); } }, '▶ Start here'),
        h('button', { class: 'btn small', onclick: () => { view.play = { at: n.id, vars: startVars(d), trail: [] }; U().state.kindTab.branch = 'play'; U().renderView(); } }, 'Play from here'),
        h('button', { class: 'btn small', onclick: () => { const c = newNode(JSON.parse(JSON.stringify(n))); c.id = SD.uid(); c.title = (n.title || 'Scene') + ' (copy)'; c.x += 30; c.y += 30; c.choices.forEach((x) => { x.id = SD.uid(); }); d.nodes.push(c); view.sel = c.id; changed(); } }, 'Duplicate'),
        h('button', { class: 'btn small danger', onclick: async () => {
          const into = d.nodes.filter((x) => x.choices.some((c) => c.to === n.id)).length;
          if (into && !(await modal({ title: 'Delete this scene?', body: `${into} other scene${into === 1 ? ' leads' : 's lead'} here. Those choices will lead nowhere until you point them somewhere else.`, buttons: [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, danger: true, primary: true }] }))) return;
          d.nodes.splice(d.nodes.indexOf(n), 1);
          for (const x of d.nodes) for (const c of x.choices) if (c.to === n.id) c.to = '';
          if (d.start === n.id) d.start = d.nodes[0] ? d.nodes[0].id : null;
          view.sel = null; changed();
        } }, 'Delete'))),
    ];
  }

  // ---------- the script: every scene numbered, choices say where to go ----------
  function scriptView(d, forPrint) {
    const { h, project } = U();
    const a = analyze(d);
    const all = [...a.reachable, ...a.unreachable];
    return h('div', { class: 'br-script' + (forPrint ? ' print' : '') },
      h('h1', {}, d.name), forPrint ? h('p', { class: 'muted' }, project.title) : h('p', { class: 'muted small' }, 'The whole story in reading order, numbered like a gamebook. Each choice says which scene it leads to.'),
      d.vars.length ? h('p', { class: 'small br-vars' }, h('b', {}, 'Variables: '), d.vars.map((v) => `${v.name} = ${v.value || 0}`).join(' · ')) : null,
      all.map((n) => h('section', { class: 'br-sec' + (a.unreachable.includes(n) ? ' unreached' : ''), id: 'br-' + n.id },
        h('h2', {}, h('span', { class: 'br-no' }, a.num.get(n.id)), ' ', label(d, n), n.id === d.start ? h('span', { class: 'br-tag' }, ' ▶ start') : null, a.unreachable.includes(n) ? h('span', { class: 'br-tag warn' }, ' never reached') : null),
        n.set ? h('div', { class: 'br-fx' }, '⚙ ' + n.set) : null,
        h('div', { class: 'br-body' }, formatText(n.text)),
        n.choices.length ? h('ol', { class: 'br-choices' }, n.choices.map((c) => { const t = byId(d, c.to); return h('li', {},
          h('span', {}, c.text || '…'), ' ',
          forPrint || !t ? h('b', {}, '→ ' + (t ? a.num.get(t.id) : '?')) : h('a', { href: '#br-' + t.id, onclick: (e) => { e.preventDefault(); document.getElementById('br-' + t.id)?.scrollIntoView({ behavior: 'smooth' }); } }, '→ ' + a.num.get(t.id)),
          c.cond ? h('span', { class: 'br-cond' }, ' only if ' + c.cond) : null, c.set ? h('span', { class: 'br-cond' }, ' ⚙ ' + c.set) : null); })) : null,
        n.ending ? h('div', { class: 'br-end ' + (n.endKind || '') }, '■ THE END' + (n.endName ? ' — ' + n.endName : '')) : null)));
  }

  // ---------- play ----------
  function playView(d) {
    const { h } = U();
    if (!view.play || view.play.doc !== d.id || !byId(d, view.play.at)) view.play = { doc: d.id, at: d.start, vars: startVars(d), trail: [], arrived: false };
    const P = view.play;
    P.doc = d.id;
    const n = byId(d, P.at);
    if (!n) return h('div', { class: 'empty-state' }, h('p', {}, 'Choose a start scene first.'));
    if (!P.arrived) { apply(n.set, P.vars); P.arrived = true; }
    const go = (c) => { P.trail.push({ at: P.at, vars: JSON.parse(JSON.stringify(P.vars)), choice: c.text }); apply(c.set, P.vars); P.at = c.to; P.arrived = false; U().renderView(); document.querySelector('#other-view').scrollTop = 0; };
    const choices = n.choices.map((c) => ({ c, ok: test(c.cond, P.vars) && byId(d, c.to) }));
    return h('div', { class: 'br-play' },
      h('div', { class: 'br-play-main' },
        P.trail.length ? h('div', { class: 'br-trail muted small' }, P.trail.slice(-4).map((t) => label(d, byId(d, t.at)) + ' → “' + (t.choice || '…') + '”').join('   ·   ')) : null,
        h('h2', {}, label(d, n)),
        n.cutscene ? (() => { const cs = SD.shots.cutsceneOf(U().project, d, n); return cs && cs.seq.shots.length ? h('button', { class: 'btn br-watch', onclick: () => U().playStoryboard(cs.doc.id, cs.seq.id) }, '🎬 ▶ Watch the cutscene') : h('p', { class: 'muted small' }, '🎬 Cutscene — not storyboarded yet.'); })() : null,
        h('div', { class: 'br-body' }, formatText(n.text)),
        n.ending ? h('div', { class: 'br-end big ' + (n.endKind || '') }, 'THE END' + (n.endName ? ' — ' + n.endName : '')) : null,
        h('div', { class: 'br-play-choices' },
          choices.filter((x) => x.ok || view.showLocked).map((x) => h('button', { class: 'btn br-play-choice' + (x.ok ? '' : ' locked'), disabled: !x.ok, title: x.ok ? '' : 'Needs: ' + x.c.cond, onclick: () => go(x.c) }, (x.ok ? '' : '🔒 ') + (x.c.text || '…'))),
          !n.ending && !choices.some((x) => x.ok) ? h('p', { class: 'br-err' }, '⚠ Stuck: no choice is possible here' + (choices.length ? ' (the conditions are not met).' : '.')) : null)),
      h('aside', { class: 'br-play-side' },
        h('div', { class: 'row-gap' },
          h('button', { class: 'btn small', disabled: !P.trail.length, onclick: () => { const t = P.trail.pop(); P.at = t.at; P.vars = t.vars; P.arrived = true; U().renderView(); } }, '↶ Back'),
          h('button', { class: 'btn small', onclick: () => { view.play = null; U().renderView(); } }, '⟲ Restart')),
        h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: view.showLocked, onchange: (e) => { view.showLocked = e.target.checked; U().renderView(); } }), ' Show locked choices'),
        Object.keys(P.vars).length ? h('div', {}, h('div', { class: 'lbl' }, 'The story remembers'), h('dl', { class: 'br-vars-now' }, Object.entries(P.vars).map(([k, v]) => [h('dt', {}, k), h('dd', {}, JSON.stringify(v))]))) : null,
        h('p', { class: 'muted small' }, `${P.trail.length} choice${P.trail.length === 1 ? '' : 's'} made.`),
        h('button', { class: 'btn ghost small', onclick: () => { view.sel = n.id; U().state.kindTab.branch = 'map'; U().renderView(); } }, 'Edit this scene')));
  }

  // ---------- checks ----------
  function checksView(d) {
    const { h } = U();
    const a = analyze(d);
    const icon = { error: '✕', warn: '⚠', info: 'ⓘ' };
    return h('div', { class: 'br-checks' },
      h('div', { class: 'home-grid' },
        h('section', { class: 'chart-card' }, h('h3', {}, 'The story'),
          h('dl', { class: 'world-dl' }, [['Scenes', d.nodes.length], ['Choices', a.choices], ['Endings', a.endings.length], ['Ways through', a.capped ? 'more than 20,000' : a.total.toLocaleString()], ['Shortest way', a.total ? a.shortest + ' scenes' : '—'], ['Longest way', a.total ? a.longest + ' scenes' : '—'], ['Never reached', a.unreachable.length]].map(([k, v]) => [h('dt', {}, k), h('dd', {}, String(v))]))),
        h('section', { class: 'chart-card' }, h('h3', {}, 'Endings'),
          a.endings.length ? h('ul', { class: 'wd-recent' }, a.endings.map((e) => h('li', {}, h('span', { class: 'br-dot ' + (e.endKind || '') }), ' ', h('b', {}, e.endName || label(d, e)), h('span', { class: 'muted small' }, ` · ${a.paths.get(e.id) || 0} way${a.paths.get(e.id) === 1 ? '' : 's'} to get here`)))) : h('p', { class: 'muted' }, 'No endings yet. Mark a scene as an ending in its panel.'))),
      h('section', { class: 'chart-card' }, h('h3', {}, 'To check'),
        a.issues.length ? h('ul', { class: 'br-issues' }, a.issues.map((x) => h('li', { class: x.kind }, h('span', {}, icon[x.kind]), ' ', x.node ? h('button', { class: 'linklike', onclick: () => { view.sel = x.node.id; U().state.kindTab.branch = 'map'; U().renderView(); } }, x.text) : x.text)))
          : h('p', {}, '✓ Every scene can be reached, every choice leads somewhere, and every path ends.')));
  }

  // ---------- export ----------
  const uniqueNames = (d, clean) => { const used = new Set(), out = new Map(); for (const n of d.nodes) { let b = clean(label(d, n)) || 'scene', k = b, i = 2; while (used.has(k.toLowerCase())) k = b + (clean === identOf ? '_' : ' ') + i++; used.add(k.toLowerCase()); out.set(n.id, k); } return out; };
  const identOf = (s) => String(s).normalize('NFKD').replace(/[^\w ]+/g, '').trim().replace(/\s+/g, '_').toLowerCase().replace(/^(\d)/, '_$1');
  // our expressions, written in another language
  const exprTo = (e, v) => {
    if (!e) return '';
    if ('v' in e) return typeof e.v === 'string' ? JSON.stringify(e.v) : String(e.v);
    if (e.id) return v.id(e.id);
    if (e.op === 'not') return v.not + ' (' + exprTo(e.a, v) + ')';
    if (e.op === 'neg') return '-' + exprTo(e.a, v);
    const op = (v.ops && v.ops[e.op]) || (e.op === '=' ? '==' : e.op);
    return '(' + exprTo(e.a, v) + ' ' + op + ' ' + exprTo(e.b, v) + ')';
  };
  function toTwee(d) {
    const names = uniqueNames(d, (s) => s.replace(/[[\]{}|<>]/g, '').trim());
    const H = { id: (x) => '$' + x, not: 'not', ops: { '==': 'is', '=': 'is', '!=': 'is not' } };
    const cond = (src) => { const r = tryParse(parseExpr, src); return r.ok ? exprTo(r.ok, H) : null; };
    const fx = (src) => { const r = tryParse(parseEffects, src); return r.ok ? r.ok.map((s) => `(set: $${s.name} to ${s.op === '=' ? exprTo(s.expr, H) : '$' + s.name + (s.op === '+=' ? ' + ' : ' - ') + exprTo(s.expr, H)})`).join('') : ''; };
    const nl = String.fromCharCode(10);
    const ifid = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 3) | 8).toString(16).toUpperCase(); });
    const out = [':: StoryTitle', d.name, '', ':: StoryData', JSON.stringify({ ifid, format: 'Harlowe', 'format-version': '3.3.8', start: names.get(d.start) || '' }, null, 2), ''];
    if (d.vars.length) out.push(':: Startup [startup]', d.vars.map((v) => `(set: $${v.name} to ${v.value === '' ? 0 : v.value})`).join(''), '');
    for (const n of d.nodes) {
      out.push(`:: ${names.get(n.id)}${n.ending ? ' [ending]' : ''} {"position":"${Math.round(n.x)},${Math.round(n.y)}"}`);
      if (n.set) out.push(fx(n.set));
      out.push(n.text);
      for (const c of n.choices) {
        const t = names.get(c.to);
        if (!t) continue;
        const link = c.set ? `(link: ${JSON.stringify(c.text || t)})[${fx(c.set)}(go-to: ${JSON.stringify(t)})]` : `[[${(c.text || t).replace(/[[\]]/g, '')}->${t}]]`;
        const cd = c.cond && cond(c.cond);
        out.push(cd ? `(if: ${cd})[${link}]` : link);
      }
      if (n.ending) out.push('', "''THE END" + (n.endName ? ' — ' + n.endName : '') + "''");
      out.push('');
    }
    return out.join(nl);
  }
  function toInk(d) {
    const names = uniqueNames(d, identOf);
    const I = { id: (x) => x, not: 'not' };
    const nl = String.fromCharCode(10);
    const cond = (src) => { const r = tryParse(parseExpr, src); return r.ok ? exprTo(r.ok, I) : null; };
    const fx = (src, pad) => { const r = tryParse(parseEffects, src); return r.ok ? r.ok.map((s) => pad + '~ ' + s.name + ' ' + s.op + ' ' + exprTo(s.expr, I)) : []; };
    const out = [`// ${d.name} — written in Scriptdesk`];
    for (const v of d.vars) out.push(`VAR ${v.name} = ${v.value === '' ? 0 : v.value}`);
    out.push('', '-> ' + (names.get(d.start) || 'END'), '');
    for (const n of d.nodes) {
      out.push('=== ' + names.get(n.id) + ' ===');
      out.push(...fx(n.set, ''));
      for (const l of n.text.split(/\n/)) out.push(l.trim() ? l.replace(/^\s+/, '') : '');
      for (const c of n.choices) {
        const t = names.get(c.to);
        if (!t) continue;
        const cd = c.cond && cond(c.cond);
        out.push(`+ ${cd ? '{' + cd + '} ' : ''}[${(c.text || t).replace(/[[\]]/g, '')}]`, ...fx(c.set, '    '), '    -> ' + t);
      }
      if (n.ending || !n.choices.length) out.push(n.ending && n.endName ? 'THE END — ' + n.endName : '', '-> END');
      out.push('');
    }
    return out.join(nl);
  }
  SD.branchExport = { toTwee, toInk };
})();
