/* Scriptdesk — production drafts: saved drafts of a script, comparing any two of them, and a changes memo
   for the departments. Scene numbers, locked pages and coloured revisions live in pdf.js / paginate.js;
   this file keeps the history: every saved draft is a copy of the script's lines (d.drafts). */
(function () {
  'use strict';
  const SD = (window.SD = window.SD || {});
  const U = () => SD.ui;

  const list = (d) => (d.drafts = Array.isArray(d.drafts) ? d.drafts : []);
  const copyEls = (els) => els.map((e) => { const o = { id: e.id, type: e.type, text: e.text || '' }; if (e.fmt && e.fmt.length) o.fmt = e.fmt.map((f) => f.slice ? f.slice() : Object.assign({}, f)); if (e.dual) o.dual = true; return o; });
  const words = (els) => els.reduce((n, e) => n + ((e.text || '').match(/[\p{L}\p{N}'’-]+/gu) || []).length, 0);
  const fakeDoc = (d, els) => ({ id: d.id, kind: 'script', scriptType: d.scriptType, elements: els, production: d.production, titlePage: d.titlePage });
  const pagesOf = (d, els) => { try { return SD.paginate(fakeDoc(d, els), {}).count; } catch (e) { return 0; } };
  const when = (iso) => { try { return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); } catch (e) { return ''; } };

  function save(d, name, extra = {}) {
    U().syncEditor();
    const rev = SD.currentRevision(d);
    const dr = Object.assign({ id: SD.uid(), name: name || 'Draft ' + (list(d).length + 1), date: new Date().toISOString(), color: rev ? rev.color : '', note: '', elements: copyEls(d.elements), pages: pagesOf(d, d.elements) }, extra);
    list(d).push(dr);
    U().markDirty();
    return dr;
  }
  // the draft before a revision starts, so the revision can always be compared with it
  function beforeRevision(d) {
    const pr = SD.production(d);
    const prev = pr.revisions[pr.revisions.length - 1];
    return save(d, prev ? prev.name + ' revision' : 'White draft (production)', { auto: true, color: prev ? prev.color : '' });
  }

  // ---------------------------------------------------------------------
  // comparing two versions of the lines
  // ---------------------------------------------------------------------
  function scenesIn(d, els) { return SD.getScenes(fakeDoc(d, els)).map((s) => ({ s, els: els.slice(s.start, s.end) })); }
  function compare(d, A, B) {
    const st = (SD.SCRIPT_TYPES[d.scriptType] || {}).sceneType || 'scene';
    const oldById = new Map(A.map((e) => [e.id, e])), newById = new Map(B.map((e) => [e.id, e]));
    const sa = scenesIn(d, A), sb = scenesIn(d, B);
    const oldScene = new Map(sa.map((x) => [x.s.id, x])), newScene = new Map(sb.map((x) => [x.s.id, x]));
    const nums = SD.sceneNumbers(fakeDoc(d, B));
    const project = U().project;
    const things = project.catalog.filter((it) => !['character', 'actor', 'crew', 'contact', 'extras'].includes(it.category) && (it.name || '').trim().length > 2);
    const mentions = (els) => { const t = els.map((e) => e.text || '').join('\n').toLowerCase(); return new Set(things.filter((it) => new RegExp('(^|[^\\p{L}])' + it.name.trim().toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^\\p{L}])', 'u').test(t)).map((it) => it.name.trim())); };
    const chars = (x) => new Set(x ? SD.sceneCharacters(fakeDoc(d, x.fullEls), x.s) : []);
    sa.forEach((x) => { x.fullEls = A; }); sb.forEach((x) => { x.fullEls = B; });
    const out = [];
    // order of the scenes both versions have, to spot moved scenes
    const commonOld = sa.filter((x) => newScene.has(x.s.id)).map((x) => x.s.id);
    const commonNew = sb.filter((x) => oldScene.has(x.s.id)).map((x) => x.s.id);
    const moved = new Set();
    { // a scene moved when the scene before it (of the common ones) is different
      const prevOld = new Map(commonOld.map((id, i) => [id, commonOld[i - 1] || null]));
      commonNew.forEach((id, i) => { if (prevOld.get(id) !== (commonNew[i - 1] || null) && commonOld.indexOf(id) !== i) moved.add(id); });
    }
    for (const x of sb) {
      const o = oldScene.get(x.s.id);
      const row = { id: x.s.id, no: nums.get(x.s.id) || x.s.number, heading: (x.s.el.text || '').toUpperCase(), now: x, before: o || null, moved: moved.has(x.s.id) };
      if (!o) { row.kind = 'added'; row.added = x.els.length; }
      else {
        let changed = 0, added = 0, removed = 0;
        for (const e of x.els) { const p = oldById.get(e.id); if (!p) added++; else if ((p.text || '') !== (e.text || '') || p.type !== e.type) changed++; }
        for (const e of o.els) if (!newById.has(e.id)) removed++;
        // a line that moved into or out of this scene from another counts as added / removed
        for (const e of o.els) if (newById.has(e.id) && !x.els.some((y) => y.id === e.id)) removed++;
        for (const e of x.els) if (oldById.has(e.id) && !o.els.some((y) => y.id === e.id)) added++;
        row.changed = changed; row.added = added; row.removed = removed;
        row.headingChanged = (o.s.el.text || '').trim().toUpperCase() !== (x.s.el.text || '').trim().toUpperCase();
        row.kind = changed || added || removed ? 'changed' : row.moved ? 'moved' : 'same';
      }
      const cb = chars(row.before), cn = chars(x);
      row.charsIn = [...cn].filter((c) => !cb.has(c)); row.charsOut = row.before ? [...cb].filter((c) => !cn.has(c)) : [];
      const mb = row.before ? mentions(row.before.els) : new Set(), mn = mentions(x.els);
      row.thingsIn = [...mn].filter((c) => !mb.has(c)); row.thingsOut = row.before ? [...mb].filter((c) => !mn.has(c)) : [];
      out.push(row);
    }
    const gone = sa.filter((x) => !newScene.has(x.s.id)).map((x) => ({ id: x.s.id, kind: 'removed', no: (SD.production(d).numbers || {})[x.s.id] || x.s.number, heading: (x.s.el.text || '').toUpperCase(), before: x, now: null }));
    // characters' lines
    const linesBy = (els) => { const m = new Map(); let who = null; for (const e of els) { if (e.type === 'character') who = SD.charName(e.text); else if (e.type === 'dialogue' && who) m.set(who, (m.get(who) || 0) + 1); else if (e.type === st) who = null; } return m; };
    const la = linesBy(A), lb = linesBy(B);
    const people = [...new Set([...la.keys(), ...lb.keys()])].map((n) => ({ name: n, before: la.get(n) || 0, now: lb.get(n) || 0 })).filter((p) => p.before !== p.now).sort((a, b) => Math.abs(b.now - b.before) - Math.abs(a.now - a.before));
    return { rows: out, gone, people, wordsA: words(A), wordsB: words(B), pagesA: pagesOf(d, A), pagesB: pagesOf(d, B), scenesA: sa.length, scenesB: sb.length };
  }

  // word-level differences between two lines
  function wordDiff(a, b) {
    const { h } = U();
    const A = String(a || '').split(/(\s+)/), B = String(b || '').split(/(\s+)/);
    if (A.length * B.length > 250000) return [h('del', {}, a), ' ', h('ins', {}, b)];
    const L = Array.from({ length: A.length + 1 }, () => new Uint16Array(B.length + 1));
    for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    const out = [];
    let i = 0, j = 0;
    const push = (tag, t) => { const last = out[out.length - 1]; if (last && last.tag === tag) last.t += t; else out.push({ tag, t }); };
    while (i < A.length && j < B.length) {
      if (A[i] === B[j]) { push('', A[i]); i++; j++; }
      else if (L[i + 1][j] >= L[i][j + 1]) { push('del', A[i]); i++; }
      else { push('ins', B[j]); j++; }
    }
    while (i < A.length) push('del', A[i++]);
    while (j < B.length) push('ins', B[j++]);
    return out.map((x) => (x.tag ? h(x.tag, {}, x.t) : x.t));
  }

  // one scene, the two versions side by side
  function sceneDiff(d, row) {
    const { h } = U();
    const oldEls = row.before ? row.before.els : [], newEls = row.now ? row.now.els : [];
    const oldIds = new Set(oldEls.map((e) => e.id)), newIds = new Set(newEls.map((e) => e.id));
    const rows = [];
    let k = 0;
    const flushOld = (untilId) => { while (k < oldEls.length && oldEls[k].id !== untilId) { if (!newIds.has(oldEls[k].id)) rows.push([oldEls[k], null]); k++; } };
    for (const e of newEls) {
      if (oldIds.has(e.id)) { flushOld(e.id); rows.push([oldEls[k], e]); k++; } else rows.push([null, e]);
    }
    flushOld(null);
    const cell = (e, other, side) => {
      if (!e) return h('div', { class: 'dc-cell empty' });
      const div = h('div', { class: 'dc-cell el', dataset: { type: e.type } });
      if (other && other.text !== e.text) div.append(...(side === 'new' ? wordDiff(other.text, e.text).filter((x) => typeof x === 'string' || x.tagName !== 'DEL') : wordDiff(e.text, other.text).filter((x) => typeof x === 'string' || x.tagName !== 'INS')));
      else div.textContent = e.text || ' ';
      return div;
    };
    return h('div', { class: 'dc-scene script-text', dataset: { scriptType: d.scriptType } },
      rows.map(([a, b]) => h('div', { class: 'dc-row' + (!a ? ' add' : !b ? ' del' : a.text !== b.text || a.type !== b.type ? ' chg' : '') },
        cell(a, b, 'old'), cell(b, a, 'new'))));
  }

  function rowSummary(r) {
    if (r.kind === 'added') return 'New scene';
    if (r.kind === 'removed') return 'Cut (prints as OMITTED once scene numbers are locked)';
    const bits = [];
    if (r.changed) bits.push(r.changed + ' changed');
    if (r.added) bits.push(r.added + ' new');
    if (r.removed) bits.push(r.removed + ' cut');
    let s = bits.length ? 'Lines: ' + bits.join(', ') : '';
    if (r.moved) s = (s ? s + ' · ' : '') + 'moved';
    return s;
  }
  function deptNotes(r) {
    const n = [];
    if (r.headingChanged) n.push('Place or time of day changed: check the schedule, locations and lighting.');
    if (r.charsIn.length) n.push('Now in it: ' + r.charsIn.join(', ') + ' (cast, costume, make-up).');
    if (r.charsOut.length) n.push('No longer speaks: ' + r.charsOut.join(', ') + '.');
    if (r.thingsIn.length) n.push('Now mentions: ' + r.thingsIn.join(', ') + '.');
    if (r.thingsOut.length) n.push('No longer mentions: ' + r.thingsOut.join(', ') + '.');
    return n;
  }

  // ---------------------------------------------------------------------
  // the drafts window
  // ---------------------------------------------------------------------
  const NOW = { id: '__now', name: 'Now (the script as it is)' };
  const versionOf = (d, id) => (id === NOW.id ? { name: 'Now', elements: d.elements, date: new Date().toISOString() } : list(d).find((x) => x.id === id));

  async function open(d, opts = {}) {
    const { h, modal } = U();
    U().syncEditor();
    const body = h('div', { class: 'drafts' });
    const ui = { a: opts.a || (list(d).length ? list(d)[list(d).length - 1].id : null), b: opts.b || NOW.id, scene: null };
    const draw = () => body.replaceChildren(...(ui.a ? [pickers(), comparison()] : [intro()]), history());
    const opt = (sel) => [...list(d).map((x) => h('option', { value: x.id, selected: x.id === sel }, x.name + ' · ' + when(x.date))), h('option', { value: NOW.id, selected: sel === NOW.id }, NOW.name)];
    const pickers = () => h('div', { class: 'dr-pick' },
      h('label', {}, 'Compare ', h('select', { class: 'select small', onchange: (e) => { ui.a = e.target.value; ui.scene = null; draw(); } }, opt(ui.a))),
      h('label', {}, ' with ', h('select', { class: 'select small', onchange: (e) => { ui.b = e.target.value; ui.scene = null; draw(); } }, opt(ui.b))),
      h('button', { class: 'btn small push-right', onclick: () => memo(d, ui.a, ui.b) }, '🧾 Changes memo'));
    const intro = () => h('div', { class: 'dr-intro' },
      h('p', {}, 'Save a draft whenever the script goes out — to a producer, to readers, to the crew. You can compare any two drafts, or a draft with the script as it is now, and print a memo of what changed for every department.'),
      h('p', { class: 'muted small' }, 'A draft is also saved on its own each time you start a coloured revision.'));
    const comparison = () => {
      const A = versionOf(d, ui.a), B = versionOf(d, ui.b);
      if (!A || !B) return h('p', { class: 'muted' }, 'Pick two drafts.');
      const C = compare(d, A.elements, B.elements);
      const touched = C.rows.filter((r) => r.kind !== 'same');
      const tile = (v, l) => h('div', { class: 'stat' }, h('div', { class: 'stat-v' }, v), h('div', { class: 'stat-l' }, l));
      const delta = (a, b) => (b - a > 0 ? '+' : '') + (b - a);
      const all = [...touched, ...C.gone];
      if (!ui.scene && all.length) ui.scene = all[0].id;
      const cur = all.find((r) => r.id === ui.scene);
      return h('div', { class: 'dr-cmp' },
        h('div', { class: 'health-tiles small' },
          tile(`${C.pagesA} → ${C.pagesB}`, 'Pages'), tile(`${C.scenesA} → ${C.scenesB}`, 'Scenes'), tile(delta(C.wordsA, C.wordsB), 'Words'),
          tile(C.rows.filter((r) => r.kind === 'changed').length, 'Scenes changed'), tile(C.rows.filter((r) => r.kind === 'added').length, 'New scenes'), tile(C.gone.length, 'Scenes cut')),
        C.people.length ? h('p', { class: 'small dr-people' }, h('b', {}, 'Lines: '), C.people.slice(0, 10).map((p) => `${p.name} ${p.before} → ${p.now}`).join(' · ')) : null,
        all.length ? h('div', { class: 'dr-split' },
          h('ul', { class: 'dr-list' }, all.map((r) => h('li', {},
            h('button', { class: 'dr-item ' + r.kind + (r.id === ui.scene ? ' on' : ''), onclick: () => { ui.scene = r.id; draw(); } },
              h('span', { class: 'dr-no' }, r.no), h('span', { class: 'dr-head' }, r.heading || 'Untitled'), h('span', { class: 'dr-sum muted small' }, rowSummary(r)))))),
          cur ? h('div', { class: 'dr-detail' },
            h('div', { class: 'dr-cols' }, h('b', {}, A.name), h('b', {}, B.name)),
            deptNotes(cur).length ? h('ul', { class: 'dr-dept' }, deptNotes(cur).map((t) => h('li', {}, t))) : null,
            sceneDiff(d, cur)) : null)
          : h('p', { class: 'muted' }, 'These two are the same.'));
    };
    const history = () => h('section', { class: 'dr-hist' },
      h('div', { class: 'row-gap' }, h('h3', {}, 'Saved drafts'),
        h('button', { class: 'btn small primary push-right', onclick: async () => { const n = await U().promptText('Name this draft', suggestName(d)); if (!n) return; const x = save(d, n.trim()); ui.a = x.id; ui.b = NOW.id; draw(); } }, '+ Save this draft')),
      list(d).length ? h('table', { class: 'report dr-table' },
        h('thead', {}, h('tr', {}, ['Draft', 'Saved', 'Pages', 'Note', ''].map((t) => h('th', {}, t)))),
        h('tbody', {}, list(d).slice().reverse().map((x) => h('tr', {},
          h('td', {}, x.color ? h('i', { class: 'dr-swatch', style: `background:${x.color}` }) : null, h('input', { class: 'input small', value: x.name, oninput: (e) => { x.name = e.target.value; U().markDirty(); } })),
          h('td', { class: 'muted small' }, when(x.date)), h('td', {}, x.pages || ''),
          h('td', {}, h('input', { class: 'input small', value: x.note || '', placeholder: 'Sent to…', oninput: (e) => { x.note = e.target.value; U().markDirty(); } })),
          h('td', { class: 'dr-actions' },
            h('button', { class: 'btn ghost small', onclick: () => { ui.a = x.id; ui.b = NOW.id; ui.scene = null; draw(); } }, 'Compare'),
            h('button', { class: 'btn ghost small', title: 'Open this draft as a separate script', onclick: () => openCopy(d, x) }, 'Open copy'),
            h('button', { class: 'icon-btn', title: 'Delete this draft', 'aria-label': 'Delete ' + x.name, onclick: async () => { if (!(await modal({ title: 'Delete “' + x.name + '”?', body: 'The saved copy of the lines goes away. The script itself does not change.', buttons: [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, primary: true, danger: true }] }))) return; d.drafts = list(d).filter((y) => y !== x); U().markDirty(); if (ui.a === x.id) ui.a = list(d).length ? list(d)[list(d).length - 1].id : null; if (ui.b === x.id) ui.b = NOW.id; draw(); } }, '🗑')))))) : h('p', { class: 'muted small' }, 'No drafts saved yet.'));
    draw();
    await modal({ title: 'Drafts — ' + d.name, body, wide: true, buttons: [{ label: 'Close', value: true, primary: true }] });
  }
  function suggestName(d) {
    const n = list(d).length;
    const rev = SD.currentRevision(d);
    if (rev) return rev.name + ' revision';
    return ['First draft', 'Second draft', 'Third draft'][n] || 'Draft ' + (n + 1);
  }
  function openCopy(d, x) {
    const u = U();
    const s = SD.newScript(d.scriptType, d.name + ' — ' + x.name);
    s.elements = x.elements.map((e) => Object.assign({}, e, { id: SD.uid() }));
    s.titlePage = Object.assign({}, d.titlePage, { draftDate: x.name + '\n' + when(x.date) });
    u.project.documents.push(s);
    u.markDirty(); u.renderDocList(); u.selectDoc(s.id);
    document.querySelector('.modal-backdrop') && document.querySelector('.modal-backdrop').remove();
  }

  // a memo for every department: which scenes changed and what that means for them
  function memo(d, aId, bId) {
    const { h, printNodes, project } = U();
    const A = versionOf(d, aId), B = versionOf(d, bId);
    const C = compare(d, A.elements, B.elements);
    const rows = [...C.rows.filter((r) => r.kind !== 'same'), ...C.gone];
    const rev = SD.currentRevision(d);
    printNodes('print-memo', [
      h('h1', {}, (d.titlePage.title || d.name) + ' — changes'),
      h('p', {}, `From “${A.name}” (${when(A.date)}) to “${B.name}”${bId === NOW.id ? '' : ' (' + when(B.date) + ')'}` + (rev ? ` · ${rev.name} revision` : '') + `. ${C.pagesA} → ${C.pagesB} pages, ${C.scenesA} → ${C.scenesB} scenes.`),
      rows.length ? h('table', { class: 'pm-table' },
        h('thead', {}, h('tr', {}, ['Sc.', 'Scene', 'What changed', 'For the departments'].map((t) => h('th', {}, t)))),
        h('tbody', {}, rows.map((r) => h('tr', {}, h('td', {}, r.no), h('td', {}, r.heading), h('td', {}, rowSummary(r)), h('td', {}, deptNotes(r).join(' ') || '—')))))
        : h('p', {}, 'Nothing changed.'),
      C.people.length ? [h('h2', {}, 'Lines per character'), h('p', {}, C.people.map((p) => `${p.name}: ${p.before} → ${p.now}`).join(' · '))] : null,
      h('p', { class: 'pm-foot' }, (project.title || '') + ' · printed ' + when(new Date().toISOString())),
    ], { title: (d.titlePage.title || d.name) + ' - changes' });
  }

  // ---------------------------------------------------------------------
  // locked pages
  // ---------------------------------------------------------------------
  async function lockPages(d, size) {
    const { modal, toast } = U();
    const pr = SD.production(d);
    if (pr.pagesLocked) {
      const ok = await modal({ title: 'Unlock the pages?', body: 'The pages flow freely again: A-pages disappear and every page after a change gets a new number. Only do this when you send out a complete new draft.', buttons: [{ label: 'Cancel', value: false }, { label: 'Unlock pages', value: true, primary: true }] });
      if (!ok) return false;
      pr.pagesLocked = false; pr.pageLocks = [];
      U().markDirty();
      toast('Pages are unlocked.');
      return true;
    }
    U().syncEditor();
    const n = SD.lockPages(d, size);
    U().markDirty();
    toast(`${n} pages locked. What you add now goes on A-pages (12A); a page that empties keeps its number.`);
    return true;
  }

  SD.drafts = { list, save, beforeRevision, open, memo, compare, lockPages };
})();
