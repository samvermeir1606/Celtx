/* Scriptdesk — feedback on a script: every reader's notes in one place, and coverage reports.
   Shown as the "Feedback" tab of a script. Comments live on the script lines (from you, or from a
   review copy a reader sent back); coverage reports live on the script document (d.coverage). */
(function () {
  'use strict';
  const SD = (window.SD = window.SD || {});
  const U = () => SD.ui;

  const GRADES = ['Excellent', 'Good', 'Fair', 'Poor'];
  const AREAS = [['concept', 'Concept / premise'], ['story', 'Story'], ['character', 'Characters'], ['dialogue', 'Dialogue'], ['structure', 'Structure'], ['pacing', 'Pacing'], ['originality', 'Originality'], ['market', 'Marketability']];
  const VERDICTS = ['Recommend', 'Consider', 'Pass'];
  SD.COVERAGE = { GRADES, AREAS, VERDICTS };
  const ME = 'You';
  const ui = { tab: 'notes', who: new Set(), done: false };

  const coverageOf = (d) => {
    d.coverage = Array.isArray(d.coverage) ? d.coverage : [];
    for (const c of d.coverage) {
      c.id = c.id || SD.uid(); c.by = c.by || ''; c.date = c.date || '';
      c.grades = c.grades && typeof c.grades === 'object' ? c.grades : {};
      for (const k of ['verdict', 'logline', 'synopsis', 'strengths', 'weaknesses', 'comments']) c[k] = c[k] || '';
    }
    return d.coverage;
  };
  // every comment with where it is: { el, c, i, scene, who }
  function notes(d) {
    const scenes = SD.getScenes(d);
    const out = [];
    let k = -1;
    d.elements.forEach((el, i) => {
      while (k + 1 < scenes.length && scenes[k + 1].start <= i) k++;
      for (const c of el.comments || []) out.push({ el, c, i, scene: scenes[k] || null, who: c.author || ME });
    });
    return out;
  }
  const sceneLabel = (s) => (s ? s.number + '. ' + (s.el.text || '').trim() : 'Before the first scene');
  const when = (iso) => { try { return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }); } catch (e) { return ''; } };
  const changed = () => { const u = U(); u.markDirty(); if (u.editorStale) u.editorStale(); u.renderView(); };

  SD.feedback = {
    openCount: (d) => notes(d).filter((n) => !n.c.done).length + coverageOf(d).length,
    toolbar(d) {
      const { h, download, safeName } = U();
      return [
        h('div', { class: 'tb-group' }, [['notes', 'Reader notes'], ['coverage', 'Coverage']].map(([k, l]) => h('button', { class: 'btn small' + (ui.tab === k ? ' primary' : ' ghost'), onclick: () => { ui.tab = k; U().renderView(); } }, l))),
        ui.tab === 'notes' ? h('div', { class: 'tb-group' },
          h('button', { class: 'btn ghost small', title: 'Make a copy to send to a reader', onclick: () => document.querySelector('[data-action="review-copy"]').click() }, '✉ Review copy…'),
          h('button', { class: 'btn ghost small', onclick: () => download(safeName(d.name + ' - reader notes') + '.csv', SD.pp.csv([['Scene', 'Reader', 'Words', 'Note', 'Date', 'Resolved'], ...shown(d).map((n) => [sceneLabel(n.scene), n.who, n.c.quote || '', n.c.text, (n.c.created || '').slice(0, 10), n.c.done ? 'yes' : ''])]), 'text/csv;charset=utf-8') }, 'CSV'),
          h('button', { class: 'btn ghost small', onclick: () => printNotes(d) }, 'Print'))
          : h('div', { class: 'tb-group' },
            h('button', { class: 'btn small', onclick: () => { coverageOf(d).push({ id: SD.uid(), by: ME, date: new Date().toISOString().slice(0, 10), grades: {}, verdict: '', logline: '', synopsis: '', strengths: '', weaknesses: '', comments: '' }); changed(); } }, '+ Coverage report'),
            coverageOf(d).length ? h('button', { class: 'btn ghost small', onclick: () => printCoverage(d, coverageOf(d)) }, 'Print all') : null),
      ];
    },
    render(root, d) { (ui.tab === 'coverage' ? renderCoverage : renderNotes)(root, d); },
  };
  const shown = (d) => notes(d).filter((n) => (ui.done || !n.c.done) && (!ui.who.size || ui.who.has(n.who)));

  // =====================================================================
  // reader notes
  // =====================================================================
  function renderNotes(root, d) {
    const { h } = U();
    const all = notes(d);
    const readers = [...new Set(all.map((n) => n.who))];
    const list = shown(d);
    const scenes = SD.getScenes(d);
    const byScene = new Map();
    for (const n of list) { const k = n.scene ? n.scene.id : ''; if (!byScene.has(k)) byScene.set(k, []); byScene.get(k).push(n); }
    const max = Math.max(1, ...[...byScene.values()].map((x) => x.length));
    const colour = (who) => { let x = 0; for (const ch of who) x = (x * 31 + ch.charCodeAt(0)) >>> 0; return who === ME ? 'var(--accent)' : `hsl(${x % 360} 55% 45%)`; };
    const heat = h('div', { class: 'fb-heat', title: 'Where the notes are: each bar is a scene, taller means more notes' },
      scenes.map((s) => { const xs = byScene.get(s.id) || []; const who = new Set(xs.map((n) => n.who)); return h('button', { class: 'fb-heat-bar' + (who.size > 1 ? ' many' : ''), style: `--v:${xs.length / max}`, title: `${sceneLabel(s)}: ${xs.length} note${xs.length === 1 ? '' : 's'}${who.size > 1 ? ' from ' + who.size + ' readers' : ''}`, onclick: () => { const el = document.querySelector(`[data-fbscene="${s.id}"]`); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }); }));
    const card = (n) => h('div', { class: 'fb-note' + (n.c.done ? ' done' : '') },
      h('div', { class: 'fb-note-head' },
        h('span', { class: 'fb-who', style: `--c:${colour(n.who)}` }, n.who),
        h('span', { class: 'muted small' }, when(n.c.created)),
        h('span', { class: 'push-right row-gap' },
          h('button', { class: 'btn ghost small', title: 'Show it in the script', onclick: () => U().goComment(d, n.el, n.c) }, 'In the script'),
          h('button', { class: 'btn ghost small', onclick: () => { n.c.done = !n.c.done; changed(); } }, n.c.done ? 'Reopen' : '✓ Resolve'))),
      n.c.quote ? h('blockquote', { class: 'cm-quote' }, n.c.quote) : h('div', { class: 'muted small fb-line' }, '“' + (n.el.text || '').slice(0, 120) + ((n.el.text || '').length > 120 ? '…' : '') + '”'),
      h('div', { class: 'fb-text' }, n.c.text));
    const open = all.filter((n) => !n.c.done).length;
    const agree = [...byScene].filter(([, xs]) => new Set(xs.map((n) => n.who)).size > 1).length;
    root.replaceChildren(SD.pp.page('fb',
      h('p', { class: 'muted' }, 'All notes on this script in one place: yours, and those your readers sent back from a review copy. Where several readers stopped at the same scene, something probably needs work.'),
      h('div', { class: 'fb-summary' },
        h('div', {}, h('b', {}, String(all.length)), h('span', {}, 'notes')),
        h('div', {}, h('b', {}, String(open)), h('span', {}, 'open')),
        h('div', {}, h('b', {}, String(readers.length)), h('span', {}, readers.length === 1 ? 'reader' : 'readers')),
        h('div', {}, h('b', {}, String(agree)), h('span', {}, agree === 1 ? 'scene where readers agree' : 'scenes where readers agree'))),
      scenes.length ? heat : null,
      h('div', { class: 'pp-bar' },
        readers.map((w) => h('button', { class: 'pp-chip' + (ui.who.has(w) ? ' on' : ''), style: `--c:${colour(w)}`, onclick: () => { ui.who.has(w) ? ui.who.delete(w) : ui.who.add(w); U().renderView(); } }, w + ' (' + all.filter((n) => n.who === w).length + ')')),
        h('label', { class: 'check small push-right' }, h('input', { type: 'checkbox', checked: ui.done, onchange: (e) => { ui.done = e.target.checked; U().renderView(); } }), ' Show resolved')),
      list.length ? [...byScene].map(([sid, xs]) => {
        const s = scenes.find((x) => x.id === sid);
        const who = new Set(xs.map((n) => n.who));
        return h('section', { class: 'pp-card' + (who.size > 1 ? ' fb-agree' : ''), dataset: { fbscene: sid } },
          h('div', { class: 'pp-card-head' }, h('h3', {}, sceneLabel(s)),
            who.size > 1 ? h('span', { class: 'fb-agree-tag' }, `${who.size} readers stopped here`) : null,
            s && s.el.synopsis ? h('span', { class: 'muted small' }, s.el.synopsis) : null,
            s ? h('button', { class: 'btn ghost small push-right', onclick: () => U().goToScene(d.id, s.id) }, 'Go to scene') : null),
          xs.map(card));
      }) : h('div', { class: 'pp-empty' }, h('p', {}, all.length ? 'No notes match.' : 'No notes yet. Comment in the script (select words, 💬 Comment), or send a review copy to readers (Export → Review copy) and drop the file they send back onto Scriptdesk.'))));
  }
  function printNotes(d) {
    const { h, printNodes, project } = U();
    const list = shown(d);
    const scenes = [...new Set(list.map((n) => n.scene))];
    printNodes('print-pp', [h('h1', {}, [project.title, d.name, 'reader notes'].filter(Boolean).join(' — ')),
      scenes.map((s) => [h('h3', {}, sceneLabel(s)), list.filter((n) => n.scene === s).map((n) => h('div', { class: 'fb-pnote' }, h('b', {}, n.who + ': '), n.c.quote ? h('i', {}, '“' + n.c.quote + '” — ') : null, n.c.text, n.c.done ? ' ✓' : ''))])], { title: d.name + ' - reader notes' });
  }

  // =====================================================================
  // coverage
  // =====================================================================
  function facts(d) {
    const p = U().project;
    const scenes = SD.getScenes(d);
    const pages = SD.paginate ? SD.paginate(d).count : scenes.pages || 0;
    const tp = d.titlePage || {};
    const sub = p.submission || {};
    return [['Title', (tp.title || p.title || d.name).replace(/\n/g, ' ')], ['Writer', (tp.author || '').replace(/\n/g, ', ')], ['Format', sub.format || (SD.SCRIPT_TYPES[d.scriptType] || {}).label || d.scriptType], ['Genre', sub.genre || ''], ['Pages', String(pages)], ['Scenes', String(scenes.length)], ['Speaking parts', String(new Set(scenes.flatMap((s) => SD.sceneCharacters(d, s))).size)], ['Logline', p.logline || '']].filter((x) => x[1]);
  }
  const score = (g) => ({ Excellent: 4, Good: 3, Fair: 2, Poor: 1 }[g] || 0);
  function renderCoverage(root, d) {
    const { h, markDirty } = U();
    const list = coverageOf(d);
    const bind = (tag, o, k, attrs) => SD.pp.bind(tag, o, k, attrs);
    const report = (c) => h('section', { class: 'pp-card cov' },
      h('div', { class: 'pp-card-head' },
        h('h3', {}, 'Coverage'),
        bind('input', c, 'by', { class: 'input cov-by', placeholder: 'Reader' }),
        bind('input', c, 'date', { type: 'date' }),
        h('span', { class: 'push-right row-gap' },
          h('button', { class: 'btn ghost small', onclick: () => printCoverage(d, [c]) }, 'Print'),
          h('button', { class: 'btn ghost small', title: 'Delete this report', onclick: () => { list.splice(list.indexOf(c), 1); changed(); } }, '✕'))),
      h('div', { class: 'cov-grid' },
        h('table', { class: 'cov-grades' }, h('thead', {}, h('tr', {}, h('th', {}), GRADES.map((g) => h('th', {}, g)))),
          h('tbody', {}, AREAS.map(([k, l]) => h('tr', {}, h('th', {}, l), GRADES.map((g) => h('td', {}, h('input', { type: 'radio', name: c.id + k, checked: c.grades[k] === g, 'aria-label': l + ': ' + g, onchange: () => { c.grades[k] = g; markDirty(); } }))))))),
        h('div', { class: 'cov-verdict' }, h('label', { class: 'lbl' }, 'Verdict'),
          h('div', { class: 'row-gap' }, VERDICTS.map((v) => h('button', { class: 'btn small cov-v cov-' + v.toLowerCase() + (c.verdict === v ? ' on' : ''), onclick: () => { c.verdict = c.verdict === v ? '' : v; changed(); } }, v))),
          h('label', { class: 'lbl' }, 'Logline (in the reader’s words)'), bind('textarea', c, 'logline', { rows: 2 }))),
      h('label', { class: 'lbl' }, 'Synopsis'), bind('textarea', c, 'synopsis', { rows: 4, placeholder: 'What happens, briefly' }),
      h('div', { class: 'cov-two' },
        h('div', {}, h('label', { class: 'lbl' }, 'What works'), bind('textarea', c, 'strengths', { rows: 4 })),
        h('div', {}, h('label', { class: 'lbl' }, 'What doesn’t yet'), bind('textarea', c, 'weaknesses', { rows: 4 }))),
      h('label', { class: 'lbl' }, 'Comments'), bind('textarea', c, 'comments', { rows: 5 }));
    const compare = list.length > 1 ? h('section', { class: 'pp-card' }, h('h3', {}, 'All readers side by side'),
      h('div', { class: 'cov-scroll' }, h('table', { class: 'report cov-compare' },
        h('thead', {}, h('tr', {}, h('th', {}), list.map((c) => h('th', {}, c.by || 'Reader')), h('th', {}, 'Average'))),
        h('tbody', {},
          AREAS.map(([k, l]) => { const s = list.map((c) => score(c.grades[k])).filter(Boolean); const avg = s.length ? s.reduce((a, b) => a + b, 0) / s.length : 0; return h('tr', { class: avg && avg < 2.5 ? 'warn-row' : '' }, h('th', {}, l), list.map((c) => h('td', { class: 'g-' + (c.grades[k] || '').toLowerCase() }, c.grades[k] || '—')), h('td', {}, avg ? GRADES[4 - Math.round(avg - 0.01)] : '—')); }),
          h('tr', {}, h('th', {}, 'Verdict'), list.map((c) => h('td', { class: 'cov-' + (c.verdict || '').toLowerCase() }, h('b', {}, c.verdict || '—'))), h('td', {}))))),
      h('p', { class: 'muted small' }, 'Rows in red: most readers find this weak.')) : null;
    root.replaceChildren(SD.pp.page('cov-page',
      h('p', { class: 'muted' }, 'Coverage is a reader’s report: grades, a verdict (recommend, consider, pass) and why. Write your own, or tick “Ask for a coverage report” when you make a review copy, and the reader’s report arrives with their comments.'),
      h('section', { class: 'pp-card' }, h('h3', {}, 'The script'), h('table', { class: 'cov-facts' }, facts(d).map(([k, v]) => h('tr', {}, h('th', {}, k), h('td', {}, v))))),
      compare,
      list.length ? list.map(report) : h('div', { class: 'pp-empty' }, h('p', {}, 'No coverage yet.'), h('button', { class: 'btn primary', onclick: () => { list.push({ id: SD.uid(), by: ME, date: new Date().toISOString().slice(0, 10), grades: {}, verdict: '', logline: '', synopsis: '', strengths: '', weaknesses: '', comments: '' }); changed(); } }, 'Write a coverage report'))));
  }
  function printCoverage(d, reports) {
    const { h, printNodes } = U();
    const f = facts(d);
    printNodes('print-pp print-cov', reports.map((c, i) => h('div', { class: 'pc-page' + (i ? ' pc-break' : '') },
      h('div', { class: 'pc-kicker' }, 'COVERAGE'),
      h('table', { class: 'pc-facts' }, f.map(([k, v]) => h('tr', {}, h('th', {}, k), h('td', {}, v))), h('tr', {}, h('th', {}, 'Reader'), h('td', {}, [c.by, c.date].filter(Boolean).join(', ')))),
      h('table', { class: 'pc-grades' }, h('thead', {}, h('tr', {}, h('th', {}), GRADES.map((g) => h('th', {}, g)))), h('tbody', {}, AREAS.map(([k, l]) => h('tr', {}, h('th', {}, l), GRADES.map((g) => h('td', {}, c.grades[k] === g ? '✕' : '')))))),
      h('div', { class: 'pc-verdict' }, VERDICTS.map((v) => h('span', { class: c.verdict === v ? 'on' : '' }, (c.verdict === v ? '☒ ' : '☐ ') + v))),
      c.logline ? [h('h4', {}, 'Logline'), h('p', {}, c.logline)] : null,
      c.synopsis ? [h('h4', {}, 'Synopsis'), h('p', {}, c.synopsis)] : null,
      c.strengths ? [h('h4', {}, 'What works'), h('p', {}, c.strengths)] : null,
      c.weaknesses ? [h('h4', {}, 'What doesn’t yet'), h('p', {}, c.weaknesses)] : null,
      c.comments ? [h('h4', {}, 'Comments'), h('p', {}, c.comments)] : null)), { title: d.name + ' - coverage' });
  }
  // a coverage report sent back with a review copy's comments
  SD.feedback.addCoverage = (d, cov, reviewer) => {
    if (!cov || typeof cov !== 'object') return false;
    const list = coverageOf(d);
    const id = String(cov.id || '');
    const was = list.find((x) => id && x.id === id);
    const clean = { id: id || SD.uid(), by: reviewer || 'Reader', date: String(cov.date || new Date().toISOString().slice(0, 10)).slice(0, 10), grades: {}, verdict: VERDICTS.includes(cov.verdict) ? cov.verdict : '' };
    for (const [k] of AREAS) if (GRADES.includes((cov.grades || {})[k])) clean.grades[k] = cov.grades[k];
    for (const k of ['logline', 'synopsis', 'strengths', 'weaknesses', 'comments']) clean[k] = String(cov[k] || '').slice(0, 20000);
    if (was) Object.assign(was, clean); else list.push(clean);
    return true;
  };
})();
