/* Scriptdesk — sound: the music cue sheet, the sound list, the voice-over session and subtitles.
   Music and sound are catalog items you tag in scenes; the dialogue comes from the script or the storyboard. */
(function () {
  'use strict';
  const SD = (window.SD = window.SD || {});
  SD.KINDS = SD.KINDS || {};
  const U = () => SD.ui;
  const P = () => SD.pp;

  const sceneLabel = (s) => (s ? s.number + '. ' + (s.el.text || '').trim() : '');
  const catOf = (project, id) => project.catalog.find((it) => it.id === id) || null;

  // =====================================================================
  // SOUND & MUSIC: cue sheet + sound list
  // =====================================================================
  const USAGE = [['BI', 'BI — background, instrumental'], ['BV', 'BV — background, with vocals'], ['VI', 'VI — on screen, instrumental'], ['VV', 'VV — on screen, with vocals'], ['MT', 'MT — main title'], ['ET', 'ET — end titles'], ['Source', 'Source — from a radio, TV…']];
  const RIGHTS = ['Original score', 'To clear', 'Cleared', 'Licensed', 'Public domain'];
  const STYPES = ['Ambience', 'Effect', 'Foley', 'Music', 'Voice'];
  const SOURCES = ['Record on set', 'Record wild', 'Foley', 'Library', 'Design'];
  const SSTAT = ['To do', 'Got it', 'Not needed'];
  const sound = {
    icon: '🎵',
    label: 'Sound & music',
    tabs: [['cues', 'Music cue sheet'], ['sounds', 'Sound list']],
    create(project, name) {
      const d = sound.normalize({ id: SD.uid(), kind: 'sound', name, cues: [], sounds: {}, extra: [] });
      cuesFromScript(project, d);
      return d;
    },
    normalize(d) {
      d.cues = Array.isArray(d.cues) ? d.cues : [];
      d.sounds = d.sounds && typeof d.sounds === 'object' ? d.sounds : {};
      d.extra = Array.isArray(d.extra) ? d.extra : [];
      d.scriptId = d.scriptId || '';
      d.reel = +d.reel || 1;
      d.show = d.show || 'all';
      for (const c of d.cues) { c.id = c.id || SD.uid(); for (const k of ['no', 'title', 'itemId', 'sceneId', 'composer', 'publisher', 'usage', 'rights', 'notes']) c[k] = c[k] || ''; c.start = +c.start || 0; c.length = +c.length || 0; }
      for (const x of d.extra) { x.id = x.id || SD.uid(); x.sceneId = x.sceneId || ''; x.text = x.text || ''; }
      return d;
    },
    hasContent: (d) => d.cues.length > 0 || d.extra.length > 0 || Object.keys(d.sounds).length > 0,
    status(d) {
      const rows = soundRows(U().project, d);
      const todo = rows.filter((r) => st(d, r).status === 'To do').length;
      const len = d.cues.reduce((n, c) => n + c.length, 0);
      return `Sound & music  ·  ${d.cues.length} music cues (${SD.formatSeconds(len)})  ·  ${rows.length} sounds, ${todo} still to get`;
    },
    navigator(d) {
      if (U().tab('sound', 'cues') === 'cues') return { label: 'Cues', empty: 'No music cues yet.', items: d.cues.map((c) => ({ text: (c.no ? c.no + ' ' : '') + (c.title || 'Untitled'), len: SD.formatSeconds(c.length) })) };
      const script = P().script(U().project, d.scriptId);
      return { label: 'Scenes', empty: 'No scenes.', items: script ? SD.getScenes(script).map((s) => ({ text: sceneLabel(s), onclick: () => { const el = document.querySelector(`[data-scene="${s.id}"]`); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } })) : [] };
    },
    toolbar(d) {
      const { h, markDirty, renderView, toast, download, safeName, project } = U();
      const scripts = P().scripts(project);
      const pick = scripts.length > 1 ? P().select(d, 'scriptId', [['', 'The main script'], ...scripts.map((x) => [x.id, x.name])], () => renderView()) : null;
      if (U().tab('sound', 'cues') === 'cues') return [pick,
        h('button', { class: 'btn small', title: 'A cue for each music item tagged in a scene, and each music line in the script', onclick: () => { const n = cuesFromScript(project, d); markDirty(); renderView(); toast(n ? `Added ${n} cue${n === 1 ? '' : 's'}.` : 'No new music found in the script. Tag music in a scene, or write a MUSIC line.'); } }, '⟳ Cues from the script'),
        h('button', { class: 'btn small', onclick: () => { d.cues.push(sound.normalize({ cues: [{ usage: 'BI' }] }).cues[0]); renumber(d); markDirty(); renderView(); } }, '+ Cue'),
        h('div', { class: 'tb-group' },
          h('button', { class: 'btn ghost small', onclick: () => download(safeName(d.name) + ' - music cue sheet.csv', P().csv([['Cue', 'Title', 'Composer', 'Publisher', 'Use', 'Starts', 'Length', 'Scene', 'Rights', 'Notes'], ...d.cues.map((c) => [c.no, c.title, c.composer, c.publisher, c.usage, P().tc(c.start), P().tc(c.length), sceneLabel(sceneOf(project, d, c.sceneId)), c.rights, c.notes])]), 'text/csv;charset=utf-8') }, 'CSV'),
          h('button', { class: 'btn ghost small', onclick: () => sound.print(d) }, 'Print'))];
      return [pick,
        h('button', { class: 'btn small', onclick: () => { const script = P().script(project, d.scriptId); const s = script && SD.getScenes(script)[0]; d.extra.push({ id: SD.uid(), sceneId: s ? s.id : '', text: '' }); markDirty(); renderView(); } }, '+ Sound'),
        h('div', { class: 'tb-group' },
          h('button', { class: 'btn ghost small', onclick: () => download(safeName(d.name) + ' - sound list.csv', P().csv([['Scene', 'Sound', 'Type', 'How to get it', 'Status', 'Note', 'Found in'], ...soundRows(project, d).map((r) => { const s = st(d, r); return [sceneLabel(r.scene), r.text, s.type, s.source, s.status, s.note, r.from]; })]), 'text/csv;charset=utf-8') }, 'CSV'),
          h('button', { class: 'btn ghost small', onclick: () => sound.print(d) }, 'Print'))];
    },
    render(root, d) { (U().tab('sound', 'cues') === 'cues' ? renderCues : renderSounds)(root, d); },
    print(d) {
      const { h, printNodes, project } = U();
      const head = h('h1', {}, [project.title, d.name].filter(Boolean).join(' — '));
      if (U().tab('sound', 'cues') === 'cues') {
        printNodes('print-pp', [head, h('h2', {}, 'Music cue sheet'),
          h('p', { class: 'small' }, `${d.cues.length} cues · ${SD.formatSeconds(d.cues.reduce((n, c) => n + c.length, 0))} of music`),
          h('table', { class: 'report' }, h('thead', {}, h('tr', {}, ['Cue', 'Title', 'Composer / publisher', 'Use', 'In', 'Length', 'Rights'].map((t) => h('th', {}, t)))),
            h('tbody', {}, d.cues.map((c) => h('tr', {}, h('td', {}, c.no), h('td', {}, c.title), h('td', {}, [c.composer, c.publisher].filter(Boolean).join(' / ')), h('td', {}, c.usage), h('td', {}, P().tc(c.start)), h('td', {}, P().tc(c.length)), h('td', {}, c.rights)))))], { title: d.name + ' - cue sheet' });
        return;
      }
      const rows = soundRows(project, d).filter((r) => st(d, r).status !== 'Not needed');
      const scenes = [...new Set(rows.map((r) => r.scene))];
      printNodes('print-pp', [head, h('h2', {}, 'Sound list'),
        h('table', { class: 'report' }, h('thead', {}, h('tr', {}, ['Sound', 'Type', 'How', 'Status', 'Note'].map((t) => h('th', {}, t)))),
          h('tbody', {}, scenes.flatMap((s) => [h('tr', { class: 'pp-grouprow' }, h('td', { colspan: 5 }, s ? sceneLabel(s) : 'No scene')), ...rows.filter((r) => r.scene === s).map((r) => { const x = st(d, r); return h('tr', {}, h('td', {}, r.text), h('td', {}, x.type), h('td', {}, x.source), h('td', {}, x.status), h('td', {}, x.note)); })])))], { title: d.name + ' - sound list' });
    },
  };
  SD.KINDS.sound = sound;
  const sceneOf = (project, d, id) => { const s = P().script(project, d.scriptId); return (s && id && SD.getScenes(s).find((x) => x.id === id)) || null; };
  const renumber = (d) => { d.cues.sort((a, b) => a.start - b.start); d.cues.forEach((c, i) => { c.no = d.reel + 'M' + (i + 1); }); };

  function cuesFromScript(project, d) {
    const script = P().script(project, d.scriptId);
    if (!script) return 0;
    const times = new Map(P().sceneTimes(script).map((t) => [t.scene.id, t]));
    const have = new Set(d.cues.map((c) => c.sceneId + '|' + (c.itemId || c.title.toUpperCase())));
    let n = 0;
    const add = (s, title, item) => {
      const k = s.id + '|' + (item ? item.id : title.toUpperCase());
      if (have.has(k)) return;
      have.add(k);
      const t = times.get(s.id) || { start: 0, len: 0 };
      const f = (item && item.fields) || {};
      d.cues.push({ id: SD.uid(), no: '', title: item ? item.name : title, itemId: item ? item.id : '', sceneId: s.id, composer: f.composer || '', publisher: f.source || '', usage: /title/i.test(title) ? 'MT' : 'BI', rights: f.rightsStatus || (item ? '' : 'Original score'), notes: f.cue || '', start: Math.round(t.start), length: Math.round(t.len) });
      n++;
    };
    for (const s of SD.getScenes(script)) {
      for (const id of s.el.items || []) { const it = catOf(project, id); if (it && it.category === 'music') add(s, it.name, it); }
      for (let i = s.start; i < s.end; i++) {
        const e = script.elements[i];
        if (e.type !== 'music' || !(e.text || '').trim()) continue;
        const txt = e.text.trim().replace(/^MUSIC:?\s*/i, '');
        const it = project.catalog.find((x) => x.category === 'music' && txt.toUpperCase().includes(x.name.toUpperCase()));
        add(s, it ? it.name : txt.slice(0, 80), it);
      }
    }
    if (n) renumber(d);
    return n;
  }

  function renderCues(root, d) {
    const { h, markDirty, renderView, openCatalogItem, project } = U();
    const script = P().script(project, d.scriptId);
    const scenes = script ? SD.getScenes(script) : [];
    const musics = project.catalog.filter((it) => it.category === 'music');
    const total = d.cues.reduce((n, c) => n + c.length, 0);
    const toClear = d.cues.filter((c) => c.rights === 'To clear').length;
    const time = (c, k) => {
      const el = h('input', { class: 'input tc', value: P().tc(c[k]), placeholder: '00:00', title: 'mm:ss' });
      el.addEventListener('change', () => { const p = el.value.split(':').map(Number); c[k] = p.reduce((a, b) => a * 60 + (b || 0), 0); el.value = P().tc(c[k]); markDirty(); });
      return el;
    };
    root.replaceChildren(P().page('',
      h('p', { class: 'muted' }, 'Every piece of music in the film, in order: what it is, who wrote and publishes it, how it is used and for how long. Festivals, broadcasters and collecting societies ask for this. Tag music items in your scenes (or write MUSIC lines) and the cues fill in; times come from the scene lengths, so set them to the real ones once you have a cut.'),
      h('div', { class: 'pp-bar' }, h('b', {}, `${d.cues.length} cues`), h('span', { class: 'muted small' }, SD.formatSeconds(total) + ' of music'), toClear ? h('span', { class: 'pp-warn small' }, `⚠ ${toClear} still to clear`) : null,
        h('span', { class: 'push-right muted small' }, 'Reel '), P().select(d, 'reel', ['1', '2', '3', '4', '5', '6'], () => { d.reel = +d.reel; renumber(d); markDirty(); renderView(); }),
        h('button', { class: 'btn ghost small', title: 'Number the cues in order: 1M1, 1M2…', onclick: () => { renumber(d); markDirty(); renderView(); } }, 'Renumber')),
      d.cues.length ? h('div', { class: 'cue-list' }, d.cues.map((c) => {
        const it = catOf(project, c.itemId);
        return h('div', { class: 'cue-row' + (c.rights === 'To clear' ? ' warn' : '') },
          P().bind('input', c, 'no', { class: 'input cue-no', placeholder: '1M1' }),
          h('div', { class: 'cue-main' },
            h('div', { class: 'row-gap' }, P().bind('input', c, 'title', { placeholder: 'Title' }),
              P().select(c, 'itemId', [['', 'Not in the catalog'], ...musics.map((m) => [m.id, '♪ ' + m.name])], (v) => { const m = catOf(project, v); if (m) { c.title = c.title || m.name; c.composer = c.composer || m.fields.composer || ''; c.rights = m.fields.rightsStatus || c.rights; } renderView(); }),
              it ? h('button', { class: 'btn ghost small', onclick: () => openCatalogItem(it.id) }, 'Open') : null),
            h('div', { class: 'row-gap' }, P().bind('input', c, 'composer', { placeholder: 'Composer' }), P().bind('input', c, 'publisher', { placeholder: 'Publisher / label' }),
              P().select(c, 'usage', USAGE), P().select(c, 'rights', [['', 'Rights?'], ...RIGHTS], () => renderView())),
            h('div', { class: 'row-gap' }, h('span', { class: 'muted small' }, 'In'), time(c, 'start'), h('span', { class: 'muted small' }, 'for'), time(c, 'length'),
              P().select(c, 'sceneId', [['', 'Scene…'], ...scenes.map((s) => [s.id, sceneLabel(s).slice(0, 60)])]),
              P().bind('input', c, 'notes', { placeholder: 'Notes (where it starts, the mood)' }))),
          h('button', { class: 'btn ghost small', title: 'Remove', onclick: () => { d.cues.splice(d.cues.indexOf(c), 1); markDirty(); renderView(); } }, '✕'));
      })) : h('div', { class: 'pp-empty' }, h('p', {}, 'No music cues yet. Tag music items in your scenes, or add a cue.'))));
  }

  // every sound a scene needs, gathered from the script, the catalog and the storyboard
  const SKIP = new Set(['INT', 'EXT', 'CONT', "CONT'D", 'V.O', 'O.S', 'O.C', 'OK', 'TV', 'I', 'A', 'CU', 'POV', 'FADE', 'CUT', 'END', 'THE', 'DAY', 'NIGHT', 'LATER', 'SFX', 'MUSIC', 'TO', 'IN', 'OUT', 'ON', 'OF', 'AND', 'GPS', 'DJ', 'USB', 'ID']);
  function soundRows(project, d) {
    const script = P().script(project, d.scriptId);
    if (!script) return d.extra.map((x) => ({ key: 'x:' + x.id, scene: null, text: x.text, from: 'added', extra: x, type: 'Effect' }));
    const scenes = SD.getScenes(script);
    const names = new Set(project.catalog.filter((it) => it.category === 'character').map((it) => P().upper(it.name)));
    for (const s of scenes) for (const n of SD.sceneCharacters(script, s)) names.add(n);
    // names of things in the catalog (a ship called the MARGIT) are not sounds either
    for (const it of project.catalog) if (it.category !== 'sound' && it.category !== 'music') names.add(P().upper(it.name));
    const nameWords = new Set([...names].flatMap((n) => n.split(/\s+/)));
    const sbs = project.documents.filter((x) => x.kind === 'storyboard');
    const out = [];
    for (const s of scenes) {
      const seen = new Set();
      const add = (text, from, type) => { const t = text.trim(); const k = s.id + ':' + t.toLowerCase(); if (!t || seen.has(k)) return; seen.add(k); out.push({ key: k, scene: s, text: t, from, type }); };
      if (s.el.type === 'scene') { const p = SD.parseSceneHeading(s.el.text); if (p.location) add('Room tone / ambience: ' + p.location.toLowerCase() + (p.time ? ', ' + p.time.toLowerCase() : ''), 'scene heading', 'Ambience'); }
      for (const id of s.el.items || []) { const it = catOf(project, id); if (it && it.category === 'sound') add(it.name, 'tagged', 'Effect'); }
      for (let i = s.start; i < s.end; i++) {
        const e = script.elements[i];
        if (e.type === 'sound' && e.text.trim()) add(e.text.replace(/^(SFX|SOUND):?\s*/i, ''), 'sound line', 'Effect');
        if (e.type === 'action') {
          // words in CAPITALS in the action are usually sounds: "The door SLAMS."
          for (const sent of String(e.text || '').split(/(?<=[.!?])\s+/)) {
            const caps = (sent.match(/\b[A-Z][A-Z'’-]{2,}(?:\s+[A-Z][A-Z'’-]{1,})*\b/g) || []).filter((w) => !w.split(/\s+/).every((x) => SKIP.has(x) || nameWords.has(x)) && !names.has(w));
            if (caps.length) add(sent.length > 90 ? caps.join(', ').toLowerCase() : sent, 'action (capitals)', 'Effect');
          }
        }
      }
      // the storyboard's sound column, minus the dialogue
      for (const sb of sbs) for (const seq of sb.sequences) if (seq.sceneId === s.id) for (const shot of seq.shots) {
        for (const l of String(shot.audio || '').split(/\n+/)) if (l.trim() && !SD.shots.dialogueOf({ audio: l }).length) add(l, 'storyboard', /music|♪/i.test(l) ? 'Music' : 'Effect');
      }
      for (const x of d.extra.filter((x) => x.sceneId === s.id)) out.push({ key: 'x:' + x.id, scene: s, text: x.text, from: 'added', extra: x, type: 'Effect' });
    }
    for (const x of d.extra.filter((x) => !scenes.some((s) => s.id === x.sceneId))) out.push({ key: 'x:' + x.id, scene: null, text: x.text, from: 'added', extra: x, type: 'Effect' });
    return out;
  }
  const st = (d, r) => (d.sounds[r.key] = Object.assign({ type: r.type, source: r.type === 'Ambience' ? 'Record on set' : r.type === 'Music' ? 'Library' : '', status: 'To do', note: '' }, d.sounds[r.key] || {}));
  function renderSounds(root, d) {
    const { h, markDirty, renderView, goToScene, project } = U();
    const script = P().script(project, d.scriptId);
    const rows = soundRows(project, d);
    const shown = rows.filter((r) => d.show === 'all' || (d.show === 'todo' ? st(d, r).status === 'To do' : st(d, r).source === d.show));
    const scenes = [...new Set(shown.map((r) => r.scene))];
    const count = (f) => rows.filter(f).length;
    const row = (r) => {
      const s = st(d, r);
      // a changed setting only touches its own row: no full redraw while typing
      return h('div', { class: 'snd-row snd-' + s.status.toLowerCase().replace(/\s+/g, '-') },
        r.extra ? P().bind('input', r.extra, 'text', { placeholder: 'The sound (a dog barks far away)' }) : h('div', { class: 'snd-text' }, r.text, h('span', { class: 'muted small' }, ' · ' + r.from)),
        P().select(s, 'type', STYPES), P().select(s, 'source', [['', 'How?'], ...SOURCES]),
        P().select(s, 'status', SSTAT, () => renderView()),
        P().bind('input', s, 'note', { placeholder: 'Note' }),
        r.extra ? h('button', { class: 'btn ghost small', onclick: () => { d.extra.splice(d.extra.indexOf(r.extra), 1); delete d.sounds[r.key]; markDirty(); renderView(); } }, '✕') : null);
    };
    root.replaceChildren(P().page('',
      h('p', { class: 'muted' }, 'Every sound each scene needs, for the sound recordist on set and for the sound edit after: the ambience of each place, sounds you tagged, SOUND lines, words in CAPITALS in the action (“the door SLAMS”), and the sound column of the storyboard. Mark how you’ll get each one; *Record wild* means record it on location without the camera.'),
      h('div', { class: 'pp-bar' },
        [['all', `All (${rows.length})`], ['todo', `Still to get (${count((r) => st(d, r).status === 'To do')})`], ['Record on set', 'On set'], ['Record wild', 'Wild'], ['Foley', 'Foley'], ['Library', 'Library']].map(([v, l]) => h('button', { class: 'pp-chip' + (d.show === v ? ' on' : ''), onclick: () => { d.show = v; renderView(); } }, l))),
      !script ? h('div', { class: 'pp-empty' }, h('p', {}, 'Add a script first.')) : scenes.length ? scenes.map((s) => h('section', { class: 'pp-card', dataset: { scene: s ? s.id : '' } },
        h('div', { class: 'pp-card-head' }, h('h3', {}, s ? sceneLabel(s) : 'Not in a scene'),
          s ? h('button', { class: 'btn ghost small push-right', onclick: () => goToScene(script.id, s.id) }, 'Go to scene') : null,
          h('button', { class: 'btn ghost small', onclick: () => { d.extra.push({ id: SD.uid(), sceneId: s ? s.id : '', text: '' }); markDirty(); renderView(); } }, '+ Sound')),
        h('div', { class: 'snd-list' }, shown.filter((r) => r.scene === s).map(row)))) : h('div', { class: 'pp-empty' }, h('p', {}, 'Nothing here.'))));
  }

  // =====================================================================
  // VOICE-OVER SESSION
  // =====================================================================
  const voice = {
    icon: '🎙️',
    label: 'Voice-over session',
    tabs: [['lines', 'Lines'], ['session', 'Record']],
    create(project, name) {
      // the script or storyboard with the most lines to record
      const best = project.documents.filter((x) => x.kind === 'storyboard' || x.kind === 'script').map((x) => ({ x, n: voiceLines(project, { sourceId: x.id }).length })).sort((a, b) => b.n - a.n)[0];
      return voice.normalize({ id: SD.uid(), kind: 'voice', name, sourceId: best && best.n ? best.x.id : '', takes: {} });
    },
    normalize(d) {
      d.takes = d.takes && typeof d.takes === 'object' ? d.takes : {};
      d.who = d.who || '';
      d.at = +d.at || 0;
      d.auto = d.auto !== false;
      return d;
    },
    hasContent: (d) => Object.keys(d.takes).length > 0,
    status(d) {
      const ls = voiceLines(U().project, d);
      const done = ls.filter((l) => (d.takes[l.key] || []).length).length;
      return `Voice-over  ·  ${done} of ${ls.length} lines recorded  ·  ${[...new Set(ls.map((l) => l.who))].length} characters`;
    },
    navigator(d) {
      const ls = voiceLines(U().project, d);
      const who = [...new Set(ls.map((l) => l.who))];
      return { label: 'Characters', empty: 'No dialogue found.', items: who.map((w) => { const xs = ls.filter((l) => l.who === w); return { text: w, len: xs.filter((l) => (d.takes[l.key] || []).length).length + '/' + xs.length, onclick: () => { d.who = w; d.at = 0; U().renderView(); } }; }) };
    },
    toolbar(d) {
      const { h, renderView, project } = U();
      const srcs = project.documents.filter((x) => x.kind === 'storyboard' || x.kind === 'script');
      return [
        h('span', { class: 'muted small' }, 'Lines from'),
        P().select(d, 'sourceId', srcs.map((x) => [x.id, (x.kind === 'storyboard' ? '🎞️ ' : '📄 ') + x.name]), () => { d.at = 0; renderView(); }),
        h('div', { class: 'tb-group' },
          h('button', { class: 'btn ghost small', title: 'The good takes as audio files, named by line, with a list', onclick: () => exportTakes(d) }, '⬇ Takes (.zip)'),
          h('button', { class: 'btn ghost small', title: 'The lines of one character, to hand to the actor', onclick: () => voice.print(d) }, 'Print lines')),
      ];
    },
    render(root, d) { (U().tab('voice', 'lines') === 'session' ? renderSession : renderLines)(root, d); },
    print(d) {
      const { h, printNodes, project } = U();
      const ls = voiceLines(project, d).filter((l) => !d.who || l.who === d.who);
      printNodes('print-pp', [h('h1', {}, [project.title, 'Voice-over', d.who].filter(Boolean).join(' — ')),
        h('table', { class: 'report vo-print' }, h('thead', {}, h('tr', {}, ['ID', 'Who', 'Line', 'Where'].map((t) => h('th', {}, t)))),
          h('tbody', {}, ls.map((l) => h('tr', {}, h('td', { class: 'small' }, l.id), h('td', {}, l.who), h('td', {}, l.dir ? h('i', {}, '(' + l.dir + ') ') : null, l.line), h('td', { class: 'small' }, l.where)))))], { title: 'Voice-over ' + (d.who || '') });
    },
  };
  SD.KINDS.voice = voice;
  const idPart = (s) => String(s).toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '');
  // the lines to record: { key, id, who, line, dir, where, prev }
  function voiceLines(project, d) {
    const src = project.documents.find((x) => x.id === d.sourceId);
    const out = [];
    if (!src) return out;
    if (src.kind === 'storyboard') {
      const nums = SD.storyboardNumbers(project, src);
      const sheet = SD.shots.cutsceneSheet(project, src, nums);
      const ids = new Map();
      for (const c of sheet.cutscenes) for (const s of c.shots) s.dialogue.forEach((l, k) => ids.set(s.id + ':' + k, l.voiceId));
      for (const seq of src.sequences) seq.shots.forEach((shot, i) => SD.shots.dialogueOf(shot).forEach((l, k) => {
        const key = shot.id + ':' + k;
        out.push({ key, id: ids.get(key) || idPart(l.who + '_' + nums.get(seq.id) + SD.shotLetters(i) + '_' + (k + 1)), who: P().upper(l.who), line: l.line, dir: '', where: (seq.branch ? 'Cutscene ' : seq.sceneId ? 'Scene ' : 'Sequence ') + nums.get(seq.id) + ' · shot ' + nums.get(seq.id) + SD.shotLetters(i) + (seq.title ? ' · ' + seq.title : ''), shot: shot.id, k });
      }));
    } else if (src.kind === 'script') {
      const scenes = SD.getScenes(src);
      let who = '', dir = '', sc = null, n = 0;
      src.elements.forEach((e, i) => {
        const s = scenes.find((x) => x.start === i);
        if (s) { sc = s; n = 0; }
        if (e.type === 'character') { who = SD.charName(e.text); dir = /\(V\.?O\.?\)/i.test(e.text) ? 'V.O.' : ''; }
        else if (e.type === 'parenthetical') dir = [dir, e.text.replace(/[()]/g, '').trim()].filter(Boolean).join(', ');
        else if (e.type === 'dialogue' && who && e.text.trim()) {
          n++;
          out.push({ key: e.id, id: idPart(who) + '_SC' + String(sc ? sc.number : 0).padStart(2, '0') + '_' + String(n).padStart(2, '0'), who, line: e.text.trim(), dir, where: sc ? 'Scene ' + sc.number + ' · ' + (sc.el.text || '').trim() : '' });
          dir = '';
        } else if (e.type !== 'dialogue') { if (e.type !== 'parenthetical') { who = ''; dir = ''; } }
      });
    }
    out.forEach((l, i) => { l.prev = out[i - 1] || null; });
    return out;
  }
  const goodTake = (takes) => (takes || []).find((t) => t.good) || (takes || [])[takes ? takes.length - 1 : 0] || null;
  // a recorded line for an animatic shot, for SD.ui's player and the video export
  SD.voiceTake = (project, shotId, k) => {
    for (const d of project.documents) if (d.kind === 'voice' && d.takes) { const t = goodTake(d.takes[shotId + ':' + k]); if (t) return t; }
    return null;
  };
  function renderLines(root, d) {
    const { h, renderView, project } = U();
    const ls = voiceLines(project, d);
    const who = [...new Set(ls.map((l) => l.who))];
    const shown = ls.filter((l) => !d.who || l.who === d.who);
    const src = project.documents.find((x) => x.id === d.sourceId);
    root.replaceChildren(P().page('',
      h('p', { class: 'muted' }, 'Record the dialogue line by line, for an audio play, a game, an animation or a scratch track for the animatic. Each line has an ID, so a game engine or an editor finds its file. From a storyboard, the recorded lines play in the animatic instead of the browser’s voices.'),
      h('div', { class: 'pp-bar' }, [['', `Everyone (${ls.length})`], ...who.map((w) => [w, `${w} (${ls.filter((l) => l.who === w).length})`])].map(([v, l]) => h('button', { class: 'pp-chip' + (d.who === v ? ' on' : ''), onclick: () => { d.who = v; d.at = 0; renderView(); } }, l)),
        shown.length ? h('button', { class: 'btn primary small push-right', onclick: () => { d.at = 0; SD.ui.state.kindTab.voice = 'session'; renderView(); } }, '● Start recording') : null),
      !src ? h('div', { class: 'pp-empty' }, h('p', {}, 'Pick a script or storyboard with dialogue in the toolbar.')) :
        shown.length ? h('div', { class: 'vo-list' }, shown.map((l, i) => {
          const takes = d.takes[l.key] || [];
          const good = goodTake(takes);
          const changed = good && good.line && good.line !== l.line;
          return h('div', { class: 'vo-row' + (takes.length ? ' done' : '') },
            h('div', { class: 'vo-id small muted' }, l.id),
            h('div', { class: 'vo-who' }, l.who),
            h('div', { class: 'vo-line' }, l.dir ? h('i', { class: 'muted' }, '(' + l.dir + ') ') : null, l.line, changed ? h('div', { class: 'pp-warn small' }, '⚠ The line changed after it was recorded') : null, h('div', { class: 'muted small' }, l.where)),
            h('div', { class: 'vo-acts' }, good ? h('button', { class: 'btn ghost small', title: 'Play the take', onclick: () => new Audio(good.src).play() }, '▶') : null,
              h('span', { class: 'muted small' }, takes.length ? takes.length + ' take' + (takes.length === 1 ? '' : 's') : ''),
              h('button', { class: 'btn small', onclick: () => { d.at = i; SD.ui.state.kindTab.voice = 'session'; renderView(); } }, '● Record')));
        })) : h('div', { class: 'pp-empty' }, h('p', {}, 'No dialogue in ' + src.name + '.' + (src.kind === 'storyboard' ? ' Write lines in a shot’s sound field as NAME: line.' : '')))));
  }
  let mic = null; // { stream } kept while the session page is open
  function renderSession(root, d) {
    const { h, markDirty, renderView, toast, project } = U();
    const ls = voiceLines(project, d).filter((l) => !d.who || l.who === d.who);
    if (!ls.length) { SD.ui.state.kindTab.voice = 'lines'; renderLines(root, d); return; }
    d.at = Math.max(0, Math.min(ls.length - 1, d.at));
    const l = ls[d.at];
    let rec = null, chunks = [], t0 = 0, tick = null;
    const level = h('div', { class: 'vo-level' }, h('div', {}));
    const timeEl = h('span', { class: 'vo-time' }, '');
    const recBtn = h('button', { class: 'btn primary vo-rec', onclick: () => (rec ? stop() : start()) }, '● Record');
    const takesBox = h('div', { class: 'vo-takes' });
    const go = (k) => { if (rec) return; d.at = Math.max(0, Math.min(ls.length - 1, k)); renderView(); };
    const drawTakes = () => {
      const takes = d.takes[l.key] || [];
      takesBox.replaceChildren(...takes.map((t, i) => h('div', { class: 'vo-take' + (t.good ? ' good' : '') },
        h('span', {}, 'Take ' + (i + 1)), h('span', { class: 'muted small' }, (t.dur ? t.dur.toFixed(1) + ' s' : '')),
        h('button', { class: 'btn ghost small', onclick: () => new Audio(t.src).play() }, '▶'),
        h('button', { class: 'btn ghost small' + (t.good ? ' on' : ''), title: 'The take to use', onclick: () => { takes.forEach((x) => { x.good = x === t ? !t.good : false; }); markDirty(); drawTakes(); } }, t.good ? '★ Keep' : '☆ Keep'),
        h('button', { class: 'btn ghost small', title: 'Delete this take', onclick: () => { takes.splice(i, 1); if (!takes.length) delete d.takes[l.key]; markDirty(); drawTakes(); } }, '✕'))));
      if (!takes.length) takesBox.append(h('p', { class: 'muted small' }, 'No takes yet. Press Record (or the space bar), read the line, press Stop.'));
    };
    async function start() {
      try {
        if (!mic || !mic.stream.active) mic = { stream: await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }) };
      } catch (e) { toast('No microphone: allow it in the browser to record.'); return; }
      const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
      rec = new MediaRecorder(mic.stream, type ? { mimeType: type, audioBitsPerSecond: 96000 } : undefined);
      chunks = [];
      rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      rec.onstop = async () => {
        const blob = new Blob(chunks, { type: rec.mimeType || type || 'audio/webm' });
        const dur = (performance.now() - t0) / 1000;
        rec = null;
        if (dur < 0.3) { renderView(); return; }
        const src = await P().fileToDataUrl(blob);
        const takes = (d.takes[l.key] = d.takes[l.key] || []);
        takes.forEach((t) => { t.good = false; });
        takes.push({ id: SD.uid(), src, at: new Date().toISOString(), dur: Math.round(dur * 10) / 10, good: true, line: l.line });
        markDirty();
        if (d.auto && d.at < ls.length - 1) { d.at++; renderView(); } else renderView();
      };
      // a simple level meter so you can see the mic works
      try {
        const ac = new (window.AudioContext || window.webkitAudioContext)();
        const an = ac.createAnalyser(); an.fftSize = 512;
        ac.createMediaStreamSource(mic.stream).connect(an);
        const buf = new Uint8Array(an.fftSize);
        tick = setInterval(() => { an.getByteTimeDomainData(buf); let m = 0; for (const v of buf) m = Math.max(m, Math.abs(v - 128)); level.firstChild.style.width = Math.min(100, (m / 128) * 140) + '%'; timeEl.textContent = ((performance.now() - t0) / 1000).toFixed(1) + ' s'; if (!rec) { clearInterval(tick); ac.close().catch(() => {}); } }, 60);
      } catch (e) { /* no meter */ }
      t0 = performance.now();
      rec.start();
      recBtn.textContent = '■ Stop';
      recBtn.classList.add('recording');
    }
    function stop() { if (rec && rec.state !== 'inactive') rec.stop(); recBtn.textContent = '● Record'; recBtn.classList.remove('recording'); }
    const keys = (e) => {
      if (!document.body.contains(recBtn)) { removeEventListener('keydown', keys); return; }
      if (/input|textarea|select/i.test((e.target.tagName || '')) || e.target.isContentEditable) return;
      if (e.code === 'Space') { e.preventDefault(); rec ? stop() : start(); }
      else if (e.key === 'ArrowRight') go(d.at + 1);
      else if (e.key === 'ArrowLeft') go(d.at - 1);
    };
    addEventListener('keydown', keys);
    root.replaceChildren(P().page('vo-session',
      h('div', { class: 'vo-top' }, h('button', { class: 'btn ghost small', onclick: () => { stop(); SD.ui.state.kindTab.voice = 'lines'; renderView(); } }, '← All lines'),
        h('span', { class: 'muted small' }, `Line ${d.at + 1} of ${ls.length}${d.who ? ' · ' + d.who : ''}`),
        h('label', { class: 'check small push-right' }, h('input', { type: 'checkbox', checked: d.auto, onchange: (e) => { d.auto = e.target.checked; markDirty(); } }), ' Next line after a take')),
      l.prev ? h('div', { class: 'vo-prev' }, h('b', {}, l.prev.who + ': '), l.prev.line) : null,
      h('div', { class: 'vo-card' },
        h('div', { class: 'vo-card-who' }, l.who, l.dir ? h('span', { class: 'muted' }, ' (' + l.dir + ')') : null),
        h('div', { class: 'vo-card-line' }, l.line),
        h('div', { class: 'muted small' }, l.id + ' · ' + l.where)),
      h('div', { class: 'vo-controls' },
        h('button', { class: 'btn', disabled: d.at === 0, onclick: () => go(d.at - 1) }, '←'),
        recBtn, timeEl,
        h('button', { class: 'btn', disabled: d.at >= ls.length - 1, onclick: () => go(d.at + 1) }, '→')),
      level,
      takesBox,
      h('p', { class: 'muted small' }, 'Space starts and stops, ← → move between lines. Takes are saved in the project; a phone in a quiet cupboard full of clothes is a fine booth.')));
    drawTakes();
  }
  async function exportTakes(d) {
    const { download, safeName, toast, project } = U();
    const ls = voiceLines(project, d);
    const got = ls.map((l) => ({ l, t: goodTake(d.takes[l.key]) })).filter((x) => x.t);
    if (!got.length) { toast('No recorded lines yet.'); return; }
    const JSZip = await SD.loadJSZip();
    const zip = new JSZip();
    const rows = [['Voice ID', 'Character', 'Line', 'File', 'Seconds', 'Where']];
    for (const { l, t } of got) {
      const ext = /audio\/mp4/.test(t.src) ? 'm4a' : /ogg/.test(t.src) ? 'ogg' : 'webm';
      const name = l.id + '.' + ext;
      zip.file('takes/' + name, t.src.split(',')[1], { base64: true });
      rows.push([l.id, l.who, l.line, 'takes/' + name, t.dur || '', l.where]);
    }
    zip.file('lines.csv', P().csv(rows));
    download(safeName(d.name) + ' - takes.zip', await zip.generateAsync({ type: 'blob' }), 'application/zip');
  }

  // =====================================================================
  // SUBTITLES (.srt / .vtt)
  // =====================================================================
  const MAXL = 42, MINS = 1, MAXS = 7, CPS = 17;
  // split a line into subtitle-sized pieces of at most two lines of 42 characters
  function chunks(text) {
    const words = text.replace(/\s+/g, ' ').trim().split(' ');
    const out = [];
    let cur = '';
    for (const w of words) {
      const t = cur ? cur + ' ' + w : w;
      if (t.length > MAXL * 2 - 2 && cur) { out.push(cur); cur = w; } else cur = t;
      // end a piece at a sentence end once it's long enough
      if (/[.!?…]$/.test(w) && cur.length > MAXL) { out.push(cur); cur = ''; }
    }
    if (cur) out.push(cur);
    return out.map(twoLines);
  }
  function twoLines(s) {
    if (s.length <= MAXL) return s;
    const mid = s.length / 2;
    let best = -1;
    for (let i = 0; i < s.length; i++) if (s[i] === ' ' && (best < 0 || Math.abs(i - mid) < Math.abs(best - mid))) best = i;
    return best < 0 ? s : s.slice(0, best) + '\n' + s.slice(best + 1);
  }
  // { start, end, who, text } per spoken line, in seconds
  function spoken(project, src) {
    const out = [];
    if (src.kind === 'storyboard') {
      const nums = SD.storyboardNumbers(project, src);
      const list = src.sequences.flatMap((seq) => seq.shots.map((shot, i) => ({ seq, shot, no: nums.get(seq.id) + SD.shotLetters(i) })));
      const starts = SD.shots.timeline(list);
      list.forEach((x, i) => {
        const dl = SD.shots.dialogueOf(x.shot);
        const len = (+x.shot.duration || 3);
        const total = dl.reduce((n, l) => n + l.line.length, 0) || 1;
        let t = starts[i] / 1000;
        dl.forEach((l, k) => {
          const take = SD.voiceTake(project, x.shot.id, k);
          const part = take && take.dur ? take.dur : (l.line.length / total) * len;
          out.push({ start: t, end: t + part, who: P().upper(l.who), text: l.line });
          t += part;
        });
      });
    } else {
      const times = new Map(P().sceneTimes(src).map((t) => [t.scene.id, t]));
      const est = SD.estimate(src);
      const scenes = SD.getScenes(src);
      for (const s of scenes) {
        const tm = times.get(s.id);
        let who = '';
        for (let i = s.start; i < s.end; i++) {
          const e = src.elements[i];
          if (e.type === 'character') who = SD.charName(e.text);
          else if (e.type === 'dialogue' && e.text.trim()) {
            const at = tm.start + ((est.lineAt[i] - est.lineAt[s.start]) / Math.max(1, s.lines)) * tm.len;
            out.push({ start: at, end: at + Math.min(MAXS * 3, Math.max(MINS, e.text.length / CPS)), who, text: e.text.trim().replace(/\s+/g, ' ') });
          }
        }
      }
    }
    // no overlaps
    out.sort((a, b) => a.start - b.start);
    for (let i = 0; i < out.length - 1; i++) out[i].end = Math.min(out[i].end, out[i + 1].start - 0.08);
    return out;
  }
  function cues(project, src, opts) {
    const out = [];
    let prevWho = '';
    for (const l of spoken(project, src)) {
      const parts = chunks(l.text);
      const total = parts.reduce((n, p) => n + p.length, 0) || 1;
      let t = l.start;
      parts.forEach((p, i) => {
        const len = Math.max(0.5, ((l.end - l.start) * p.length) / total);
        let text = p;
        const nm = SD.world ? SD.world.titleCase(l.who) : l.who;
        const flat = p.replace(/\n/g, ' ');
        if (opts.names && i === 0 && l.who && l.who !== prevWho) text = opts.vtt ? `<v ${nm}>` + p : twoLines(nm + ': ' + flat);
        else if (opts.dash && i === 0 && l.who !== prevWho && prevWho) text = twoLines('– ' + flat);
        out.push({ start: t + opts.offset, end: Math.min(t + len, t + MAXS) + opts.offset, text, cps: p.replace(/\n/g, '').length / len });
        t += len;
      });
      prevWho = l.who;
    }
    return out;
  }
  const stamp = (s, sep) => { s = Math.max(0, s); const ms = Math.round(s * 1000); const p = (n, w = 2) => String(n).padStart(w, '0'); return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)}${sep}${p(ms % 1000, 3)}`; };
  const toSRT = (cs) => cs.map((c, i) => `${i + 1}\n${stamp(c.start, ',')} --> ${stamp(c.end, ',')}\n${c.text}\n`).join('\n');
  const toVTT = (cs) => 'WEBVTT\n\n' + cs.map((c, i) => `${i + 1}\n${stamp(c.start, '.')} --> ${stamp(c.end, '.')}\n${c.text}\n`).join('\n');
  SD.subtitles = {
    cues, toSRT, toVTT,
    async open(preferId) {
      const { h, modal, download, safeName, toast, project } = U();
      const srcs = project.documents.filter((x) => (x.kind === 'storyboard' && x.sequences.some((s) => s.shots.some((sh) => SD.shots.dialogueOf(sh).length))) || (x.kind === 'script' && x.elements.some((e) => e.type === 'dialogue')));
      if (!srcs.length) { toast('No dialogue to subtitle yet.'); return; }
      const sel = h('select', { class: 'select' }, srcs.map((x) => h('option', { value: x.id, selected: x.id === preferId }, (x.kind === 'storyboard' ? '🎞️ Animatic: ' : '📄 Script: ') + x.name)));
      const fmt = h('select', { class: 'select' }, h('option', { value: 'srt' }, 'SRT (.srt) — for most players and YouTube'), h('option', { value: 'vtt' }, 'WebVTT (.vtt) — for the web'));
      const names = h('input', { type: 'checkbox' });
      const dash = h('input', { type: 'checkbox', checked: true });
      const off = h('input', { class: 'input', type: 'number', step: '0.5', value: '0', style: 'width:90px' });
      const prev = h('div', { class: 'sub-preview' });
      const get = () => { const src = project.documents.find((x) => x.id === sel.value); return src ? cues(project, src, { names: names.checked, dash: dash.checked, vtt: fmt.value === 'vtt', offset: +off.value || 0 }) : []; };
      const draw = () => {
        const cs = get();
        const fast = cs.filter((c) => c.cps > 20).length;
        const src = project.documents.find((x) => x.id === sel.value);
        prev.replaceChildren(h('p', { class: 'small' }, h('b', {}, cs.length + ' subtitles'), cs.length ? ' · until ' + stamp(cs[cs.length - 1].end, ',').slice(0, 8) : '', fast ? h('span', { class: 'pp-warn' }, ` · ⚠ ${fast} read too fast (over 20 characters a second): shorten the line or give the shot more time`) : null),
          h('pre', { class: 'sub-pre' }, (fmt.value === 'vtt' ? toVTT : toSRT)(cs.slice(0, 8)) + (cs.length > 8 ? '\n…' : '')),
          h('p', { class: 'muted small' }, src && src.kind === 'storyboard' ? 'Timed by the animatic: each shot’s lines share its length, or use the length of a recorded voice-over take. Good for the animatic video and a first cut.' : 'Timed by an estimate (scene lengths from the stopwatch or table read, else a page a minute). Fine for translators and a first pass; line them up with the edit afterwards.'));
      };
      [sel, fmt, names, dash, off].forEach((x) => x.addEventListener(x.type === 'number' ? 'input' : 'change', draw));
      draw();
      const ok = await modal({ title: 'Subtitles', wide: true, body: h('div', { class: 'print-opts' },
        h('label', { class: 'lbl' }, 'From'), sel, h('label', { class: 'lbl' }, 'Format'), fmt,
        h('label', { class: 'check' }, names, ' Name who speaks (for a deaf and hard-of-hearing version)'),
        h('label', { class: 'check' }, dash, ' A dash when the speaker changes'),
        h('label', { class: 'lbl' }, 'Start at (seconds, for titles before the first scene)'), off,
        h('p', { class: 'muted small' }, `At most two lines of ${MAXL} characters, ${MINS}–${MAXS} seconds each.`), prev),
        buttons: [{ label: 'Cancel', value: false }, { label: 'Download', value: true, primary: true }] });
      if (!ok) return;
      const src = project.documents.find((x) => x.id === sel.value);
      const cs = get();
      download(safeName((project.title || src.name) + (project.title && src.name ? ' - ' + src.name : '')) + '.' + fmt.value, fmt.value === 'vtt' ? toVTT(cs) : toSRT(cs), fmt.value === 'vtt' ? 'text/vtt' : 'application/x-subrip');
    },
  };
})();
