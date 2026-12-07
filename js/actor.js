/* Scriptdesk — tools for actors: run lines (the app reads the other parts and waits for yours),
   sides for a shoot day (only those scenes, with an actor's lines marked) and a cue script. */
(function () {
  'use strict';
  const SD = (window.SD = window.SD || {});
  const U = () => SD.ui;
  const speechOK = () => 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
  const Recog = window.SpeechRecognition || window.webkitSpeechRecognition || null;
  const wordsOf = (t) => (String(t || '').toLowerCase().match(/[\p{L}\p{N}']+/gu) || []);
  const pref = () => { const s = U().project.settings; return (s.runLines = s.runLines && typeof s.runLines === 'object' ? s.runLines : { hint: 'hidden', action: false, mode: 'key', rate: 1 }); };

  // who speaks in these scenes, most lines first
  function speakersIn(d, scenes) {
    const n = new Map();
    for (const s of scenes) {
      let who = null;
      for (let i = s.start; i < s.end; i++) {
        const e = d.elements[i];
        if (e.type === 'character') who = SD.charName(e.text);
        else if (e.type === 'dialogue' && who) n.set(who, (n.get(who) || 0) + 1);
      }
    }
    return [...n.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
  }
  // the lines of some scenes, in order: { id, who, text, paren, type, sceneId }
  function linesOf(d, scenes, withAction) {
    const out = [];
    for (const s of scenes) {
      let who = null, paren = '';
      for (let i = s.start; i < s.end; i++) {
        const e = d.elements[i], t = (e.text || '').trim();
        if (e.type === 'character') { who = SD.charName(t); paren = ''; continue; }
        if (e.type === 'parenthetical') { paren = t; continue; }
        if (!t) continue;
        if (e.type === 'dialogue') { out.push({ id: e.id, who, text: t, paren, type: 'dialogue', sceneId: s.id, scene: s }); paren = ''; }
        else if (e.type === s.el.type) out.push({ id: e.id, who: null, text: t, type: 'heading', sceneId: s.id, scene: s });
        else if (withAction && !['transition'].includes(e.type)) out.push({ id: e.id, who: null, text: t, type: 'action', sceneId: s.id, scene: s });
      }
    }
    return out;
  }
  // "I don't know" → "I d___ k___"
  const firstLetters = (t) => t.replace(/([\p{L}\p{N}])([\p{L}\p{N}']*)/gu, (m, a, b) => a + (b ? '_'.repeat(Math.min(b.length, 6)) : ''));
  // how much of the line was said: words in order (LCS) against the line's words
  function accuracy(said, line) {
    const A = wordsOf(said), B = wordsOf(line);
    if (!B.length) return 1;
    const L = Array.from({ length: A.length + 1 }, () => new Uint16Array(B.length + 1));
    for (let i = 1; i <= A.length; i++) for (let j = 1; j <= B.length; j++) L[i][j] = A[i - 1] === B[j - 1] ? L[i - 1][j - 1] + 1 : Math.max(L[i - 1][j], L[i][j - 1]);
    return L[A.length][B.length] / B.length;
  }

  // =====================================================================
  // run lines
  // =====================================================================
  function runLines(d, opts = {}) {
    const { h, toast } = U();
    U().syncEditor();
    const all = SD.getScenes(d);
    if (!all.length) { toast('This script has no scenes yet.'); return; }
    const P = pref();
    const caret = U().state.caretIndex || 0;
    const atScene = Math.max(0, all.findIndex((s) => s.start <= caret && caret < s.end));
    const st = { me: opts.me || P.me || '', from: opts.from != null ? opts.from : atScene, to: opts.to != null ? opts.to : all.length - 1, only: opts.only || null, queue: [], at: 0, playing: false, token: null, rec: null, log: new Map(), peek: false, heard: '', done: false };
    const voices = speakersIn(d, all);
    if (!voices.includes(st.me)) st.me = speakersIn(d, all.slice(st.from, st.to + 1))[0] || voices[0] || '';

    const root = h('div', { class: 'rl', role: 'dialog', 'aria-label': 'Run lines' });
    const close = () => { stopAll(); root.remove(); document.removeEventListener('keydown', onKey, true); };
    const build = () => {
      const scenes = all.slice(st.from, st.to + 1);
      let q = linesOf(d, scenes, P.action);
      if (st.only) {
        // practise only some of my lines, each with the line before it as the cue
        const keep = new Set();
        q.forEach((x, i) => { if (st.only.has(x.id)) { keep.add(x.id); for (let k = i - 1; k >= 0; k--) { if (q[k].type === 'dialogue') { keep.add(q[k].id); break; } } } });
        q = q.filter((x) => keep.has(x.id));
      }
      st.queue = q; st.at = 0; st.done = false; st.log = new Map();
    };
    const mine = (x) => x && x.type === 'dialogue' && x.who === st.me;
    const stopAll = () => {
      st.token = null;
      if (speechOK()) speechSynthesis.cancel();
      if (st.rec) { try { st.rec.abort(); } catch (e) { /* already stopped */ } st.rec = null; }
      clearTimeout(st.timer);
    };

    // ---- what happens on each line ----
    const play = () => {
      stopAll();
      st.peek = false; st.heard = '';
      const x = st.queue[st.at];
      draw();
      if (!st.playing) return;
      if (!x) { st.playing = false; st.done = true; draw(); return; }
      const token = (st.token = {});
      if (mine(x)) {
        if (P.mode === 'listen' && Recog) listen(x, token);
        else if (P.mode === 'wait') st.timer = setTimeout(() => { if (st.token === token) next(); }, (1.2 + wordsOf(x.text).length / 2.5) * 1000 / (P.rate || 1));
        return;
      }
      if (!speechOK()) { st.timer = setTimeout(() => { if (st.token === token) next(); }, 900 + x.text.length * 45); return; }
      const parts = (x.text.match(/[^.!?…]+[.!?…]*["”’)]*\s*|.+$/g) || [x.text]);
      const v = U().tableVoice ? U().tableVoice(x.who) : { voice: null, pitch: 1 };
      let k = 0;
      const say = () => {
        if (st.token !== token) return;
        if (k >= parts.length) { st.timer = setTimeout(() => { if (st.token === token) next(); }, 250); return; }
        const u = new SpeechSynthesisUtterance(parts[k++]);
        if (v.voice) u.voice = v.voice;
        u.pitch = v.pitch || 1; u.rate = (P.rate || 1) * (U().readRate ? U().readRate() : 1);
        u.onend = say; u.onerror = say;
        speechSynthesis.speak(u);
      };
      say();
    };
    const next = () => { if (st.at < st.queue.length) st.at++; play(); };
    const back = () => { st.at = Math.max(0, st.at - 1); play(); };
    const saidIt = () => { const x = st.queue[st.at]; if (mine(x) && !st.log.has(x.id)) st.log.set(x.id, { peeked: st.peek, acc: null }); next(); };
    const listen = (x, token) => {
      const r = new Recog();
      r.lang = document.documentElement.lang || 'en-US';
      r.interimResults = true; r.continuous = true;
      let quiet = null;
      const finish = () => {
        if (st.token !== token) return;
        try { r.stop(); } catch (e) { /* */ }
        const acc = accuracy(st.heard, x.text);
        st.log.set(x.id, { peeked: st.peek, acc });
        draw(acc);
        st.timer = setTimeout(() => { if (st.token === token) next(); }, 900);
      };
      r.onresult = (e) => {
        st.heard = [...e.results].map((res) => res[0].transcript).join(' ');
        const out = root.querySelector('.rl-heard');
        if (out) out.textContent = st.heard;
        clearTimeout(quiet);
        quiet = setTimeout(finish, accuracy(st.heard, x.text) > 0.85 ? 500 : 1600);
      };
      r.onerror = (e) => { if (e.error === 'not-allowed') { P.mode = 'key'; toast('The microphone is not allowed, so press Space when you have said your line.'); draw(); } };
      r.onend = () => { if (st.token === token && !st.log.has(x.id) && P.mode === 'listen') { try { r.start(); } catch (e2) { /* */ } } };
      try { r.start(); st.rec = r; } catch (e) { /* */ }
    };

    // ---- drawing ----
    const sceneLabel = (s) => `${s.number}. ${(s.el.text || '').toUpperCase()}`;
    const draw = (acc) => {
      const x = st.queue[st.at];
      const prev = st.queue.slice(Math.max(0, st.at - 2), st.at);
      const P2 = pref();
      const head = h('div', { class: 'rl-head' },
        h('select', { class: 'select small', 'aria-label': 'Your character', onchange: (e) => { st.me = e.target.value; P.me = st.me; U().markDirty(); build(); st.playing = false; play(); } }, voices.map((n) => h('option', { value: n, selected: n === st.me }, n))),
        h('select', { class: 'select small', 'aria-label': 'From scene', onchange: (e) => { st.from = +e.target.value; if (st.to < st.from) st.to = st.from; st.only = null; build(); st.playing = false; play(); } }, all.map((s, i) => h('option', { value: i, selected: i === st.from }, 'From ' + sceneLabel(s).slice(0, 40)))),
        h('select', { class: 'select small', 'aria-label': 'To scene', onchange: (e) => { st.to = Math.max(st.from, +e.target.value); st.only = null; build(); st.playing = false; play(); } }, all.map((s, i) => i >= st.from ? h('option', { value: i, selected: i === st.to }, 'to ' + sceneLabel(s).slice(0, 40)) : null)),
        h('span', { class: 'rl-pos muted small' }, st.queue.length ? `${Math.min(st.at + 1, st.queue.length)} / ${st.queue.length}` : ''),
        h('button', { class: 'icon-btn rl-x', title: 'Close (Esc)', 'aria-label': 'Close', onclick: close }, '✕'));
      const opts2 = h('div', { class: 'rl-opts small' },
        h('label', {}, 'Your line: ', h('select', { class: 'select small', onchange: (e) => { P2.hint = e.target.value; U().markDirty(); draw(); } }, [['hidden', 'hidden'], ['letters', 'first letters'], ['full', 'shown']].map(([v, l]) => h('option', { value: v, selected: P2.hint === v }, l)))),
        h('label', {}, 'Go on when: ', h('select', { class: 'select small', onchange: (e) => { P2.mode = e.target.value; U().markDirty(); if (st.playing) play(); else draw(); } },
          [['key', 'I press Space'], ['wait', 'the line’s time has passed'], Recog ? ['listen', 'I have said it (microphone)'] : null].filter(Boolean).map(([v, l]) => h('option', { value: v, selected: P2.mode === v }, l)))),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!P2.action, onchange: (e) => { P2.action = e.target.checked; U().markDirty(); const id = x && x.id; build(); const k = st.queue.findIndex((y) => y.id === id); st.at = Math.max(0, k); draw(); } }), ' Read the action'),
        h('label', {}, 'Speed ', h('input', { type: 'range', min: 0.6, max: 1.6, step: 0.1, value: P2.rate || 1, onchange: (e) => { P2.rate = +e.target.value; U().markDirty(); } })));
      let card;
      if (st.done || !x) card = summary();
      else if (mine(x)) {
        const show = P2.hint === 'full' || st.peek;
        card = h('div', { class: 'rl-card me' + (acc != null ? (acc >= 0.8 ? ' good' : ' off') : '') },
          h('div', { class: 'rl-who' }, st.me + ' — your line', x.paren ? h('span', { class: 'rl-paren' }, ' ' + x.paren) : null),
          h('div', { class: 'rl-text' + (show ? '' : P2.hint === 'letters' ? ' letters' : ' hidden') }, show ? x.text : P2.hint === 'letters' ? firstLetters(x.text) : '• • •'),
          P2.mode === 'listen' && Recog && st.playing ? h('div', { class: 'rl-heard muted' }, st.heard || '🎙 Listening…') : null,
          acc != null ? h('div', { class: 'rl-acc' }, Math.round(acc * 100) + '% of the words' + (acc >= 0.8 ? ' ✓' : '')) : null,
          h('div', { class: 'rl-btns' },
            !show ? h('button', { class: 'btn', onclick: () => { st.peek = true; draw(); } }, '👀 Peek (P)') : null,
            h('button', { class: 'btn primary', onclick: () => { if (!st.playing) { st.playing = true; } saidIt(); } }, '✓ Said it (Space)')));
      } else {
        card = h('div', { class: 'rl-card' + (x.type !== 'dialogue' ? ' action' : '') },
          x.type === 'dialogue' ? h('div', { class: 'rl-who' }, x.who, x.paren ? h('span', { class: 'rl-paren' }, ' ' + x.paren) : null) : x.type === 'heading' ? h('div', { class: 'rl-who' }, 'Scene ' + x.scene.number) : null,
          h('div', { class: 'rl-text' }, x.text));
      }
      root.replaceChildren(head, opts2,
        h('div', { class: 'rl-stage' },
          h('div', { class: 'rl-prev' }, prev.map((y) => h('p', { class: y.who === st.me ? 'mine' : '' }, y.who ? h('b', {}, y.who + ': ') : null, y.who === st.me && P2.hint !== 'full' && !st.log.has(y.id) ? '…' : y.text))),
          card),
        h('div', { class: 'rl-bar' },
          h('button', { class: 'btn', title: 'Back a line (←)', onclick: back }, '⏮'),
          h('button', { class: 'btn primary rl-play', onclick: () => { if (st.done) { build(); st.playing = true; play(); return; } st.playing = !st.playing; if (st.playing) play(); else { stopAll(); draw(); } } }, st.done ? '↻ Again' : st.playing ? '⏸ Pause' : '▶ Start'),
          h('button', { class: 'btn', title: 'Skip a line (→)', onclick: () => { stopAll(); next(); } }, '⏭'),
          !speechOK() ? h('span', { class: 'muted small' }, 'This browser cannot read aloud: the other lines are shown for a moment each.') : null));
    };
    const summary = () => {
      const minesAll = st.queue.filter(mine);
      const rough = minesAll.filter((x) => { const l = st.log.get(x.id); return !l || l.peeked || (l.acc != null && l.acc < 0.8); });
      return h('div', { class: 'rl-card done' },
        h('div', { class: 'rl-who' }, 'Done'),
        h('p', {}, `${minesAll.length} of your lines · ${minesAll.filter((x) => (st.log.get(x.id) || {}).peeked).length} peeked` + ([...st.log.values()].some((l) => l.acc != null) ? ` · ${Math.round(100 * [...st.log.values()].filter((l) => l.acc != null).reduce((n, l) => n + l.acc, 0) / Math.max(1, [...st.log.values()].filter((l) => l.acc != null).length))}% of the words on average` : '')),
        rough.length ? [h('p', { class: 'small' }, 'Lines to practise:'), h('ul', { class: 'rl-rough' }, rough.slice(0, 12).map((x) => h('li', {}, x.text))),
          h('button', { class: 'btn primary', onclick: () => { st.only = new Set(rough.map((x) => x.id)); build(); st.playing = true; play(); } }, 'Practise these again (' + rough.length + ')')] : h('p', { class: 'pp-ok' }, 'Every line without peeking. 👏'));
    };
    const onKey = (e) => {
      if (e.target.closest && e.target.closest('select, input')) { if (e.key === 'Escape') close(); return; }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
      else if (e.key === ' ') { e.preventDefault(); e.stopPropagation(); const x = st.queue[st.at]; if (!st.playing) { st.playing = true; if (mine(x)) saidIt(); else play(); } else if (mine(x)) saidIt(); else { stopAll(); next(); } }
      else if (e.key === 'ArrowRight') { e.preventDefault(); stopAll(); next(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); back(); }
      else if (e.key.toLowerCase() === 'p') { st.peek = true; draw(); }
    };
    document.addEventListener('keydown', onKey, true);
    build();
    draw();
    document.body.append(root);
  }

  // =====================================================================
  // sides: only some scenes, on real pages, with one actor's lines marked
  // =====================================================================
  function sidesLayout(d, sceneIds, mark, header) {
    const all = SD.getScenes(d);
    const nums = SD.sceneNumbers(d);
    const keep = all.filter((s) => sceneIds.includes(s.id));
    const els = keep.flatMap((s) => d.elements.slice(s.start, s.end));
    const ids = keep.map((s) => s.id);
    const fake = { id: d.id, kind: 'script', scriptType: d.scriptType, titlePage: { enabled: false }, elements: els, production: { locked: true, numbers: Object.fromEntries(ids.map((id) => [id, nums.get(id)])), order: ids, revisions: [] } };
    const hl = new Set();
    if (mark) { let who = null; for (const e of els) { if (e.type === 'character') { who = SD.charName(e.text); if (who === mark) hl.add(e.id); } else if ((e.type === 'dialogue' || e.type === 'parenthetical') && who === mark) hl.add(e.id); else if (e.type !== 'dialogue' && e.type !== 'parenthetical') who = null; } }
    const L = SD.scriptLayout(fake, { size: U().project.settings.pageSize === 'a4' ? 'a4' : 'letter', sceneNumbers: true, revisionMarks: 'none', titlePage: false, highlight: hl });
    L.pages.forEach((p, i) => p.items.push({ x: 1, y: 0.5, text: `${header}${mark ? ' · ' + mark : ''} · ${i + 1}/${L.pages.length}`, fmt: [], style: { bold: true } }));
    return L;
  }
  async function sides(d, opts = {}) {
    const { h, modal, toast, download, safeName } = U();
    U().syncEditor();
    const all = SD.getScenes(d);
    const chosen = new Set(opts.sceneIds || (() => { const c = U().state.caretIndex || 0; const s = all.find((x) => x.start <= c && c < x.end); return s ? [s.id] : []; })());
    const header = h('input', { class: 'input', value: opts.header || 'SIDES' });
    const who = h('select', { class: 'select' });
    const each = h('input', { type: 'checkbox' });
    const fillWho = () => { const sp = speakersIn(d, all.filter((s) => chosen.has(s.id))); who.replaceChildren(h('option', { value: '' }, 'Nobody'), ...sp.map((n) => h('option', { value: n, selected: n === opts.mark }, n))); };
    const list = h('div', { class: 'sd-scenes' }, all.map((s) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: chosen.has(s.id), onchange: (e) => { if (e.target.checked) chosen.add(s.id); else chosen.delete(s.id); fillWho(); } }), ` ${SD.sceneNumbers(d).get(s.id)}. ${(s.el.text || '').toUpperCase()}`)));
    fillWho();
    const v = await modal({
      title: 'Sides',
      body: h('div', {}, h('p', { class: 'muted small' }, 'The pages an actor needs on the day: only these scenes, with their scene numbers, and their lines marked.'),
        h('label', { class: 'lbl' }, 'Scenes'), list,
        h('label', { class: 'lbl' }, 'Mark the lines of'), who,
        h('label', { class: 'check' }, each, ' One copy for every actor in these scenes, each with their own lines marked'),
        h('label', { class: 'lbl' }, 'Header on every page'), header),
      buttons: [{ label: 'Cancel', value: null }, { label: 'PDF', value: 'pdf' }, { label: 'Print', value: 'print', primary: true }],
    });
    if (!v) return;
    const ids = all.filter((s) => chosen.has(s.id)).map((s) => s.id);
    if (!ids.length) { toast('Pick at least one scene.'); return; }
    const marks = each.checked ? speakersIn(d, all.filter((s) => chosen.has(s.id))) : [who.value];
    const layouts = marks.map((m) => sidesLayout(d, ids, m, header.value.trim() || 'SIDES'));
    const L = Object.assign({}, layouts[0], { pages: layouts.flatMap((x) => x.pages) });
    const name = safeName((d.titlePage.title || d.name) + ' - sides' + (marks.length === 1 && marks[0] ? ' - ' + marks[0] : ''));
    if (v === 'pdf') { download(name + '.pdf', SD.layoutToPDF(L, { title: name })); return; }
    U().printNodes('print-pages', SD.layoutToHTML(L), { margin: '0', title: name });
  }

  // =====================================================================
  // cue script: every line of one character, with the cue before it
  // =====================================================================
  async function cueScript(d, name) {
    const { h, modal, printNodes } = U();
    U().syncEditor();
    const all = SD.getScenes(d);
    const sp = speakersIn(d, all);
    if (!name) {
      const sel = h('select', { class: 'select' }, sp.map((n) => h('option', { value: n }, n)));
      const ok = await modal({ title: 'Cue script', body: h('div', {}, h('p', { class: 'muted small' }, 'Every line of one character, each with the last words of the line before it — the way actors learn their cues.'), sel), buttons: [{ label: 'Cancel', value: false }, { label: 'Print', value: true, primary: true }] });
      if (!ok) return;
      name = sel.value;
    }
    const nums = SD.sceneNumbers(d);
    const blocks = [];
    for (const s of all) {
      const q = linesOf(d, [s], true);
      const rows = [];
      q.forEach((x, i) => {
        if (x.type !== 'dialogue' || x.who !== name) return;
        const cue = q.slice(0, i).reverse().find((y) => y.type !== 'heading');
        const cw = cue ? cue.text.split(/\s+/) : [];
        rows.push(h('div', { class: 'cs-row' },
          cue ? h('div', { class: 'cs-cue' }, h('b', {}, cue.who ? cue.who + ': ' : ''), (cw.length > 8 ? '… ' : '') + cw.slice(-8).join(' ')) : h('div', { class: 'cs-cue' }, '(you start the scene)'),
          h('div', { class: 'cs-line' }, x.paren ? h('i', {}, x.paren + ' ') : null, x.text)));
      });
      if (rows.length) blocks.push(h('section', { class: 'cs-scene' }, h('h2', {}, nums.get(s.id) + '. ' + (s.el.text || '').toUpperCase()), ...rows));
    }
    printNodes('print-cues', [h('h1', {}, `${name} — cue script`), h('p', { class: 'cs-sub' }, (d.titlePage.title || d.name) + ` · ${blocks.length} scenes`), ...blocks], { title: name + ' - cue script' });
  }

  function menu(anchor, d) {
    U().popupMenu(anchor, [
      { label: '🎭 Run lines…', run: () => runLines(d) },
      { label: '📄 Sides…', run: () => sides(d) },
      { label: '🗒 Cue script…', run: () => cueScript(d) },
    ]);
  }

  SD.actor = { runLines, sides, cueScript, menu, speakersIn, linesOf, accuracy };
})();
