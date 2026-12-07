/* Scriptdesk — finishing and getting it out there: the credits and the press kit.
   Both fill themselves in from the catalog (cast, crew, music, locations) and the pitch. */
(function () {
  'use strict';
  const SD = (window.SD = window.SD || {});
  SD.KINDS = SD.KINDS || {};
  const U = () => SD.ui;
  const P = () => SD.pp;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nice = (s) => (SD.world ? SD.world.titleCase(s) : s);

  // =====================================================================
  // CREDITS
  // =====================================================================
  const AUTO = { cast: 'Cast', crew: 'Crew', music: 'Music', locations: 'Filmed at' };
  const credits = {
    icon: '🎬',
    label: 'Credits',
    tabs: [['edit', 'Edit'], ['roll', 'Roll']],
    create(project, name) {
      return credits.normalize({ id: SD.uid(), kind: 'credits', name, sections: [
        { id: SD.uid(), type: 'card', title: '', text: 'Written and directed by\n' + ((((project.documents.find((x) => x.kind === 'script' && x.titlePage && x.titlePage.author) || {}).titlePage || {}).author) || '').replace(/\n/g, ', ') },
        { id: SD.uid(), type: 'cast', title: 'Cast' },
        { id: SD.uid(), type: 'crew', title: 'Crew' },
        { id: SD.uid(), type: 'music', title: 'Music' },
        { id: SD.uid(), type: 'locations', title: 'Filmed at' },
        { id: SD.uid(), type: 'text', title: 'Special thanks', text: '' },
        { id: SD.uid(), type: 'card', title: '', text: '© ' + new Date().getFullYear() + ' ' + (project.title || '') },
      ] });
    },
    normalize(d) {
      d.sections = Array.isArray(d.sections) ? d.sections : [];
      for (const s of d.sections) { s.id = s.id || SD.uid(); s.title = s.title || ''; s.text = s.text || ''; s.hidden = !!s.hidden; }
      d.speed = +d.speed || 60;
      d.castOrder = d.castOrder || 'appearance';
      return d;
    },
    hasContent: (d) => d.sections.some((s) => s.text),
    status(d) { const lines = rollLines(d); return `Credits  ·  ${d.sections.filter((s) => !s.hidden).length} sections  ·  ${lines.filter((l) => (l.t === 'name' || l.t === 'role') && (l.b || l.a).trim()).length} names  ·  about ${Math.round(rollHeight(lines) / d.speed)} s at this speed`; },
    navigator(d) { return { label: 'Sections', empty: 'No sections.', items: d.sections.map((s) => ({ text: (s.hidden ? '◌ ' : '') + (s.title || (s.text || '').split('\n')[0] || AUTO[s.type] || 'Card'), onclick: () => { const el = document.querySelector(`[data-sec="${s.id}"]`); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } })) }; },
    toolbar(d) {
      const { h, markDirty, renderView, popupMenu, download, safeName } = U();
      return [
        h('button', { class: 'btn small', onclick: (e) => popupMenu(e.currentTarget, [
          { label: 'Text (special thanks, a list…)', run: () => add('text', 'Special thanks') },
          { label: 'A card (one centred line or two)', run: () => add('card', '') },
          '-',
          ...Object.entries(AUTO).map(([t, l]) => ({ label: l + ' — from the catalog', run: () => add(t, l) })),
        ]) }, '+ Section'),
        h('div', { class: 'tb-group' },
          h('button', { class: 'btn ghost small', onclick: () => download(safeName(d.name) + '.txt', rollLines(d).map((l) => (l.t === 'role' ? l.a + ' — ' + l.b : l.t === 'head' ? '\n' + l.a.toUpperCase() : l.a)).join('\n').trim() + '\n', 'text/plain;charset=utf-8') }, '.txt'),
          h('button', { class: 'btn ghost small', title: 'The rolling credits as a video, to put at the end of your edit', onclick: () => creditsVideo(d) }, '🎞 Video'),
          h('button', { class: 'btn ghost small', onclick: () => credits.print(d) }, 'Print')),
      ];
      function add(type, title) { d.sections.push({ id: SD.uid(), type, title, text: '', hidden: false }); markDirty(); renderView(); }
    },
    render(root, d) { (U().tab('credits', 'edit') === 'roll' ? renderRoll : renderEdit)(root, d); },
    print(d) {
      const { h, printNodes } = U();
      printNodes('print-pp print-credits', rollLines(d).map((l) => l.t === 'head' ? h('h3', {}, l.a) : l.t === 'role' ? h('div', { class: 'cr-role' }, h('span', {}, l.a), h('span', {}, l.b)) : l.t === 'gap' ? h('div', { class: 'cr-gap' }) : h('div', { class: 'cr-' + l.t }, l.a)), { title: d.name });
    },
  };
  SD.KINDS.credits = credits;
  // the lines of one auto section: [{ a, b }] (role — name)
  function autoLines(d, type) {
    const p = U().project;
    if (type === 'cast') {
      const script = P().script(p);
      const sp = [...P().speakers(script).values()];
      sp.sort(d.castOrder === 'size' ? (a, b) => b.scenes.length - a.scenes.length : (a, b) => a.first - b.first);
      const rows = sp.map((s) => { const a = P().actorOf(p, s.name); return a ? { a: nice(s.name), b: a.name } : null; }).filter(Boolean);
      // characters in the catalog who are cast but don't speak
      for (const ch of p.catalog.filter((it) => it.category === 'character' && SD.linkIds(it, 'playedBy')[0])) if (!sp.some((s) => s.name === P().upper(ch.name))) { const a = P().item(p, SD.linkIds(ch, 'playedBy')[0]); if (a) rows.push({ a: nice(ch.name), b: a.name }); }
      return rows;
    }
    if (type === 'crew') {
      const crew = p.catalog.filter((it) => it.category === 'crew');
      const order = SD.DEPARTMENTS || [];
      crew.sort((a, b) => (order.indexOf(a.fields.department) + 99) % 99 - (order.indexOf(b.fields.department) + 99) % 99 || a.name.localeCompare(b.name));
      return crew.map((c) => ({ a: c.fields.position || c.fields.department || 'Crew', b: c.name }));
    }
    if (type === 'music') return p.catalog.filter((it) => it.category === 'music').map((m) => ({ a: '“' + m.name + '”', b: [m.fields.composer ? 'Written by ' + m.fields.composer : '', m.fields.source && m.fields.rightsStatus !== 'Original score' ? 'Courtesy of ' + m.fields.source : ''].filter(Boolean).join('\n') || ' ' }));
    if (type === 'locations') { const use = SD.catalogUsage(p); return p.catalog.filter((it) => it.category === 'location' && (use.get(it.id) || []).length).map((l) => ({ a: nice(l.name), b: (l.fields.address || '').split('\n')[0] })); }
    return [];
  }
  // the whole roll as lines: head / role / name / card / gap
  function rollLines(d) {
    const out = [];
    for (const s of d.sections.filter((x) => !x.hidden)) {
      if (s.type === 'card') { out.push({ t: 'gap' }); s.text.split('\n').filter((x) => x.trim()).forEach((x, i) => out.push({ t: i ? 'cardb' : 'card', a: x.trim() })); out.push({ t: 'gap' }); continue; }
      if (s.title) out.push({ t: 'head', a: s.title });
      if (AUTO[s.type]) {
        const rows = autoLines(d, s.type);
        // the same job twice in a row: one heading, several names
        rows.forEach((r, i) => out.push(r.a === (rows[i - 1] || {}).a ? { t: 'role', a: '', b: r.b } : { t: 'role', a: r.a, b: r.b }));
      }
      if (s.text) for (const l of s.text.split('\n')) { const m = l.split(/\s+[—–-]{1,2}\s+|\t/); if (m.length === 2) out.push({ t: 'role', a: m[0].trim(), b: m[1].trim() }); else if (l.trim()) out.push({ t: 'name', a: l.trim() }); }
      out.push({ t: 'gap' });
    }
    return out;
  }
  const LH = { head: 2.2, role: 1.4, name: 1.4, card: 1.8, cardb: 1.5, gap: 2.4 };
  const rollHeight = (lines) => lines.reduce((n, l) => n + (LH[l.t] || 1.4) * 36 * ((l.b || '').split('\n').length || 1), 0) + 1080;
  function renderEdit(root, d) {
    const { h, markDirty, renderView } = U();
    const move = (s, k) => { const i = d.sections.indexOf(s); const j = i + k; if (j < 0 || j >= d.sections.length) return; d.sections.splice(i, 1); d.sections.splice(j, 0, s); markDirty(); renderView(); };
    root.replaceChildren(P().page('',
      h('p', { class: 'muted' }, 'The credits at the end of the film. Cast, crew, music and locations fill in from the Master Catalog: cast an actor in a role (Casting, or a character’s “played by”) and they appear here. For your own lines write “Job — Name”, one per line.'),
      h('div', { class: 'pp-bar' }, h('span', { class: 'muted small' }, 'Cast in order of'), P().select(d, 'castOrder', [['appearance', 'appearance'], ['size', 'size of the part']], () => renderView())),
      d.sections.map((s, i) => h('section', { class: 'pp-card cr-sec' + (s.hidden ? ' off' : ''), dataset: { sec: s.id } },
        h('div', { class: 'pp-card-head' },
          s.type === 'card' ? h('b', {}, 'Card') : P().bind('input', s, 'title', { class: 'input cr-title', placeholder: AUTO[s.type] || 'Heading' }),
          AUTO[s.type] ? h('span', { class: 'muted small' }, 'from the catalog') : null,
          h('span', { class: 'push-right row-gap' },
            h('button', { class: 'btn ghost small', disabled: i === 0, title: 'Up', onclick: () => move(s, -1) }, '↑'),
            h('button', { class: 'btn ghost small', disabled: i === d.sections.length - 1, title: 'Down', onclick: () => move(s, 1) }, '↓'),
            h('button', { class: 'btn ghost small', title: s.hidden ? 'Show in the credits' : 'Leave out of the credits', onclick: () => { s.hidden = !s.hidden; markDirty(); renderView(); } }, s.hidden ? '◌ hidden' : '◉'),
            h('button', { class: 'btn ghost small', title: 'Remove', onclick: () => { d.sections.splice(i, 1); markDirty(); renderView(); } }, '✕'))),
        AUTO[s.type] ? h('div', { class: 'cr-auto' }, (() => { const rows = autoLines(d, s.type); return rows.length ? rows.map((r) => h('div', { class: 'cr-role' }, h('span', {}, r.a), h('span', {}, r.b))) : h('p', { class: 'muted small' }, s.type === 'cast' ? 'Nobody cast yet.' : 'Nothing in the catalog yet.'); })()) : null,
        P().bind('textarea', s, 'text', { rows: s.type === 'card' ? 2 : AUTO[s.type] ? 2 : 4, placeholder: s.type === 'card' ? 'A line or two, centred' : AUTO[s.type] ? 'Extra lines — “Job — Name”' : 'Names, one per line, or “Job — Name”' })))));
  }
  function renderRoll(root, d) {
    const { h, markDirty } = U();
    const lines = rollLines(d);
    const inner = h('div', { class: 'cr-inner' }, lines.map((l) => l.t === 'head' ? h('div', { class: 'cr-head' }, l.a) : l.t === 'role' ? h('div', { class: 'cr-role' }, h('span', {}, l.a), h('span', {}, l.b)) : l.t === 'gap' ? h('div', { class: 'cr-gap' }) : h('div', { class: 'cr-' + l.t }, l.a)));
    const screen = h('div', { class: 'cr-screen' }, inner);
    let raf = 0, y = 0, last = 0, on = true;
    const step = (t) => {
      if (!document.body.contains(screen)) return;
      if (last && on) y += ((t - last) / 1000) * d.speed;
      last = t;
      if (y > inner.offsetHeight + screen.offsetHeight) y = 0;
      inner.style.transform = `translateY(${screen.offsetHeight - y}px)`;
      raf = requestAnimationFrame(step);
    };
    const btn = h('button', { class: 'btn small', onclick: () => { on = !on; btn.textContent = on ? '❚❚ Pause' : '▶ Play'; } }, '❚❚ Pause');
    root.replaceChildren(P().page('',
      h('div', { class: 'pp-bar' }, btn, h('button', { class: 'btn ghost small', onclick: () => { y = 0; } }, '⟲ From the top'),
        h('span', { class: 'muted small' }, 'Speed'), h('input', { type: 'range', min: 20, max: 200, value: d.speed, oninput: (e) => { d.speed = +e.target.value; markDirty(); } }),
        h('span', { class: 'muted small' }, `about ${Math.round(rollHeight(lines) / d.speed)} s`)),
      screen));
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(step);
  }
  async function creditsVideo(d) {
    const { h, modal, toast, download, safeName } = U();
    if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) { toast('This browser can’t record video. Try Chrome, Edge or Firefox.'); return; }
    const lines = rollLines(d);
    const W = 1920, H = 1080, S = 36;
    const total = rollHeight(lines);
    const secs = total / d.speed;
    const ok = await modal({ title: 'Credits as a video', body: h('div', {}, h('p', {}, `White on black, 1920×1080, about ${Math.round(secs)} seconds. It records in real time: keep this tab open.`)), buttons: [{ label: 'Cancel', value: false }, { label: 'Record', value: true, primary: true }] });
    if (!ok) return;
    const cv = h('canvas', { width: W, height: H });
    const g = cv.getContext('2d');
    const draw = (y) => {
      g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
      g.fillStyle = '#fff'; g.textBaseline = 'middle';
      let at = H - y;
      for (const l of lines) {
        const n = (l.b || '').split('\n').length || 1;
        const lh = (LH[l.t] || 1.4) * S * n;
        if (at > -lh && at < H + lh) {
          const mid = at + lh / 2;
          if (l.t === 'head') { g.font = `600 ${S * 0.8}px system-ui, sans-serif`; g.textAlign = 'center'; g.fillText(l.a.toUpperCase(), W / 2, mid); }
          else if (l.t === 'role') { g.font = `400 ${S * 0.75}px system-ui, sans-serif`; g.textAlign = 'right'; g.globalAlpha = 0.75; g.fillText(l.a, W / 2 - S * 0.6, at + S * 0.7); g.globalAlpha = 1; g.textAlign = 'left'; g.font = `500 ${S * 0.85}px system-ui, sans-serif`; (l.b || '').split('\n').forEach((b, i) => g.fillText(b, W / 2 + S * 0.6, at + S * 0.7 + i * S * 1.4)); }
          else if (l.t === 'card') { g.font = `500 ${S}px system-ui, sans-serif`; g.textAlign = 'center'; g.fillText(l.a, W / 2, mid); }
          else if (l.t === 'cardb') { g.font = `700 ${S * 1.3}px system-ui, sans-serif`; g.textAlign = 'center'; g.fillText(l.a, W / 2, mid); }
          else if (l.t === 'name') { g.font = `500 ${S * 0.85}px system-ui, sans-serif`; g.textAlign = 'center'; g.fillText(l.a, W / 2, mid); }
        }
        at += lh;
      }
    };
    const stream = cv.captureStream(30);
    const type = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'].find((t) => MediaRecorder.isTypeSupported(t)) || '';
    const rec = new MediaRecorder(stream, type ? { mimeType: type, videoBitsPerSecond: 6e6 } : undefined);
    const chunks = [];
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    const bar = h('div', { class: 'vx-bar' }, h('div', {}));
    let cancelled = false;
    const box = h('div', { class: 'vx' }, h('div', { class: 'vx-card' }, h('b', {}, 'Recording the credits'), cv, bar, h('button', { class: 'btn small', onclick: () => { cancelled = true; } }, 'Cancel')));
    document.body.append(box);
    rec.start(500);
    const t0 = performance.now();
    await new Promise((res) => { const tick = () => { const t = (performance.now() - t0) / 1000; if (t >= secs || cancelled) { res(); return; } draw(t * d.speed); bar.firstChild.style.width = (t / secs) * 100 + '%'; requestAnimationFrame(tick); }; tick(); });
    await new Promise((r) => { rec.onstop = r; rec.stop(); });
    stream.getTracks().forEach((t) => t.stop());
    box.remove();
    if (cancelled) return;
    const blob = new Blob(chunks, { type: (type || 'video/webm').split(';')[0] });
    download(safeName(d.name) + '.' + (/mp4/.test(type) ? 'mp4' : 'webm'), blob, blob.type);
  }

  // =====================================================================
  // PRESS KIT (EPK)
  // =====================================================================
  const FIELDS = [
    ['tagline', 'Tagline', 'One line on the poster'],
    ['logline', 'Logline', 'Who wants what, and what stands in the way'],
    ['short', 'Short synopsis', 'About 50 words, for festival catalogues'],
    ['long', 'Long synopsis', 'A few paragraphs; you may tell the ending'],
    ['statement', 'Director’s statement', 'Why you made this film, and how'],
    ['notes', 'Production notes', 'How it was made: the shoot, the places, the story behind it'],
  ];
  const SPECS = [['runtime', 'Running time'], ['year', 'Year'], ['country', 'Country'], ['language', 'Language'], ['subtitles', 'Subtitles'], ['genre', 'Genre'], ['format', 'Shot on'], ['ratio', 'Aspect ratio'], ['sound', 'Sound'], ['premiere', 'Premiere']];
  const presskit = {
    icon: '📰',
    label: 'Press kit',
    create(project, name) {
      const s = project.submission || {}, pt = project.pitch || {};
      const script = P().script(project);
      const mins = script ? Math.round(P().sceneTimes(script).reduce((n, t) => n + t.len, 0) / 60) : 0;
      return presskit.normalize({ id: SD.uid(), kind: 'presskit', name, tagline: pt.tagline || '', logline: project.logline || '', short: s.short || '', long: s.long || '', statement: pt.whyNow || s.why || '', notes: '',
        specs: { runtime: mins ? mins + ' min' : '', year: String(new Date().getFullYear()), genre: s.genre || '', ratio: ((project.documents.find((x) => x.kind === 'storyboard') || {}).ratio) || '', sound: 'Stereo' },
        contact: ((script && script.titlePage) || {}).contact || '', people: [], stills: [] });
    },
    normalize(d) {
      for (const [k] of FIELDS) d[k] = d[k] || '';
      d.specs = Object.assign(Object.fromEntries(SPECS.map(([k]) => [k, ''])), d.specs || {});
      d.contact = d.contact || ''; d.website = d.website || ''; d.laurels = d.laurels || '';
      d.people = Array.isArray(d.people) ? d.people : [];
      for (const x of d.people) { x.id = x.id || SD.uid(); x.name = x.name || ''; x.role = x.role || ''; x.bio = x.bio || ''; x.itemId = x.itemId || ''; }
      d.stills = Array.isArray(d.stills) ? d.stills : [];
      return d;
    },
    hasContent: (d) => FIELDS.some(([k]) => d[k]) || d.stills.length > 0,
    status(d) { const filled = FIELDS.filter(([k]) => d[k].trim()).length; return `Press kit  ·  ${filled} of ${FIELDS.length} texts  ·  ${d.stills.length} stills  ·  ${d.people.length} bios`; },
    toolbar(d) {
      const { h, toast } = U();
      return [h('div', { class: 'tb-group' },
        h('button', { class: 'btn small primary', title: 'One web page with everything, to put online or send', onclick: () => { const { download, safeName, project } = U(); download(safeName((project.title || d.name) + ' - press kit') + '.html', epkHTML(d), 'text/html'); } }, '⬇ Press kit (.html)'),
        h('button', { class: 'btn ghost small', title: 'The stills as image files', onclick: () => stillsZip(d).catch(() => toast('Could not make the zip.')) }, 'Stills (.zip)'),
        h('button', { class: 'btn ghost small', onclick: () => presskit.print(d) }, 'Print / PDF'))];
    },
    render(root, d) { renderKit(root, d); },
    print(d) {
      const { h, printNodes, project } = U();
      const box = h('div', { class: 'epk-print' });
      box.innerHTML = epkBody(d, project);
      printNodes('print-pp print-epk', [box], { title: (project.title || d.name) + ' - press kit' });
    },
  };
  SD.KINDS.presskit = presskit;
  // every picture the kit could use: storyboard frames, mood boards, catalog photos
  function allImages(project) {
    const out = [];
    for (const d of project.documents) {
      if (d.kind === 'moodboard') for (const c of d.cards || []) if (c.type === 'image' && c.src) out.push({ src: c.src, caption: c.caption || '' });
      if (d.kind === 'storyboard') for (const seq of d.sequences) for (const s of seq.shots) if (s.image) out.push({ src: s.image, caption: s.caption || '' });
    }
    for (const c of project.catalog) if (c.category !== 'actor' && c.category !== 'crew') for (const m of c.media || []) if (m.data && /^data:image/.test(m.data)) out.push({ src: m.data, caption: c.name });
    const seen = new Set();
    return out.filter((x) => !seen.has(x.src) && seen.add(x.src));
  }
  function renderKit(root, d) {
    const { h, markDirty, renderView, popupMenu, project, toast } = U();
    const imgs = allImages(project);
    const field = ([k, label, hint]) => h('div', { class: 'epk-field' }, h('label', { class: 'lbl' }, label), P().bind(k === 'tagline' || k === 'logline' ? 'input' : 'textarea', d, k, { rows: k === 'short' ? 3 : 6, placeholder: hint }),
      k === 'short' ? h('div', { class: 'muted small' }, (d.short.match(/\S+/g) || []).length + ' words') : null);
    const addPerson = (anchor) => {
      const people = project.catalog.filter((it) => it.category === 'crew' || (it.category === 'actor' && project.catalog.some((c) => c.category === 'character' && SD.linkIds(c, 'playedBy').includes(it.id))));
      popupMenu(anchor, [{ label: 'Someone else…', run: () => { d.people.push({ id: SD.uid(), name: '', role: '', bio: '', itemId: '' }); markDirty(); renderView(); } }, '-',
        ...people.filter((it) => !d.people.some((x) => x.itemId === it.id)).map((it) => ({ label: it.name + ' — ' + (it.category === 'crew' ? it.fields.position || 'crew' : 'cast'), run: () => {
          const plays = project.catalog.filter((c) => c.category === 'character' && SD.linkIds(c, 'playedBy').includes(it.id)).map((c) => nice(c.name));
          d.people.push({ id: SD.uid(), name: it.name, role: it.category === 'crew' ? it.fields.position || '' : plays.length ? 'as ' + plays.join(', ') : 'cast', bio: it.description || '', itemId: it.id });
          markDirty(); renderView();
        } }))]);
    };
    const upload = async () => {
      const f = await P().pickFile('image/*');
      if (!f) return;
      try { d.stills.push({ id: SD.uid(), src: await SD.imageToDataUrl(f, 1600), caption: '' }); markDirty(); renderView(); } catch (e) { toast('Could not read that picture.'); }
    };
    root.replaceChildren(P().page('epk',
      h('p', { class: 'muted' }, 'Everything a festival, journalist or programmer asks for, in one place: texts, the facts, stills and bios. It starts from your logline, submission and pitch; download it as one web page to put online, or print it to PDF.'),
      h('section', { class: 'pp-card' }, h('h3', {}, 'Texts'), FIELDS.map(field)),
      h('section', { class: 'pp-card' }, h('h3', {}, 'The facts'), h('div', { class: 'epk-specs' }, SPECS.map(([k, l]) => h('label', {}, h('span', { class: 'lbl' }, l), P().bind('input', d.specs, k, {})))),
        h('div', { class: 'epk-specs' }, h('label', {}, h('span', { class: 'lbl' }, 'Contact (sales, press)'), P().bind('textarea', d, 'contact', { rows: 3 })), h('label', {}, h('span', { class: 'lbl' }, 'Website / trailer link'), P().bind('input', d, 'website', { type: 'url' })), h('label', {}, h('span', { class: 'lbl' }, 'Festivals & awards (one per line)'), P().bind('textarea', d, 'laurels', { rows: 3 })))),
      h('section', { class: 'pp-card' }, h('div', { class: 'pp-card-head' }, h('h3', {}, 'Stills'), h('span', { class: 'muted small' }, d.stills.length + ' chosen'), h('button', { class: 'btn small push-right', onclick: upload }, '+ Upload')),
        d.stills.length ? h('div', { class: 'epk-stills' }, d.stills.map((s, i) => h('figure', {}, h('img', { src: s.src, alt: '' }), P().bind('input', s, 'caption', { placeholder: 'Caption' }),
          h('div', { class: 'row-gap' }, h('button', { class: 'btn ghost small', disabled: i === 0, onclick: () => { d.stills.splice(i, 1); d.stills.splice(i - 1, 0, s); markDirty(); renderView(); } }, '←'), h('button', { class: 'btn ghost small', onclick: () => { d.stills.splice(i, 1); markDirty(); renderView(); } }, 'Remove'))))) : null,
        imgs.length ? [h('p', { class: 'muted small' }, 'From the project — click to add (photos from the shoot are best; frames from the storyboard are fine until you have them):'),
          h('div', { class: 'epk-pick' }, imgs.filter((x) => !d.stills.some((s) => s.src === x.src)).slice(0, 60).map((x) => h('button', { title: x.caption, onclick: () => { d.stills.push({ id: SD.uid(), src: x.src, caption: x.caption }); markDirty(); renderView(); } }, h('img', { src: x.src, alt: '' }))))] : null),
      h('section', { class: 'pp-card' }, h('div', { class: 'pp-card-head' }, h('h3', {}, 'People'), h('button', { class: 'btn small push-right', onclick: (e) => addPerson(e.currentTarget) }, '+ Bio')),
        d.people.map((x, i) => h('div', { class: 'epk-person' },
          h('div', { class: 'row-gap' }, P().bind('input', x, 'name', { placeholder: 'Name' }), P().bind('input', x, 'role', { placeholder: 'Director, as Mara…' }), h('button', { class: 'btn ghost small', onclick: () => { d.people.splice(i, 1); markDirty(); renderView(); } }, '✕')),
          P().bind('textarea', x, 'bio', { rows: 3, placeholder: 'A short bio, in the third person' }))),
        d.people.length ? null : h('p', { class: 'muted small' }, 'Add the director, writer, producer and the leads.'))));
  }
  function epkBody(d, project) {
    const p = (t) => esc(t).split(/\n{2,}/).map((x) => `<p>${x.replace(/\n/g, '<br>')}</p>`).join('');
    const specs = SPECS.filter(([k]) => d.specs[k]).map(([k, l]) => `<tr><th>${esc(l)}</th><td>${esc(d.specs[k])}</td></tr>`).join('');
    const credits = project.documents.find((x) => x.kind === 'credits');
    const cast = credits ? autoLines(credits, 'cast') : [];
    const crew = project.catalog.filter((it) => it.category === 'crew' && /director|producer|writer|cinematograph|photography|editor|composer|sound|production design/i.test(it.fields.position || '')).map((c) => ({ a: c.fields.position, b: c.name }));
    const cover = d.stills[0];
    return `${cover ? `<div class="epk-hero" style="background-image:url('${cover.src}')"></div>` : ''}
<h1>${esc(project.title || d.name)}</h1>${d.tagline ? `<p class="epk-tag">${esc(d.tagline)}</p>` : ''}
${d.laurels ? `<div class="epk-laurels">${d.laurels.split('\n').filter((x) => x.trim()).map((x) => `<span>${esc(x)}</span>`).join('')}</div>` : ''}
${d.logline ? `<p class="epk-log">${esc(d.logline)}</p>` : ''}
${specs ? `<table class="epk-facts">${specs}</table>` : ''}
${d.short ? `<h2>Synopsis</h2>${p(d.short)}` : ''}${d.long ? `<h2>Long synopsis</h2>${p(d.long)}` : ''}
${d.statement ? `<h2>Director’s statement</h2>${p(d.statement)}` : ''}
${d.stills.length ? `<h2>Stills</h2><div class="epk-grid">${d.stills.map((s, i) => `<figure><img src="${s.src}" alt="${esc(s.caption)}"><figcaption>${esc(s.caption)}</figcaption><a download="still-${i + 1}.jpg" href="${s.src}">Download</a></figure>`).join('')}</div>` : ''}
${d.people.length ? `<h2>People</h2>${d.people.map((x) => `<div class="epk-bio"><h3>${esc(x.name)} <small>${esc(x.role)}</small></h3>${p(x.bio)}</div>`).join('')}` : ''}
${cast.length || crew.length ? `<h2>Credits</h2><table class="epk-credits">${crew.map((r) => `<tr><th>${esc(r.a)}</th><td>${esc(r.b)}</td></tr>`).join('')}${cast.map((r) => `<tr><th>${esc(r.a)}</th><td>${esc(r.b)}</td></tr>`).join('')}</table>` : ''}
${d.notes ? `<h2>Production notes</h2>${p(d.notes)}` : ''}
${d.contact || d.website ? `<h2>Contact</h2>${p(d.contact)}${d.website ? `<p><a href="${esc(d.website)}">${esc(d.website)}</a></p>` : ''}` : ''}`;
  }
  const EPK_CSS = `*{box-sizing:border-box}body{margin:0;font:17px/1.6 Georgia,"Times New Roman",serif;color:#1d1b18;background:#faf8f4}
main{max-width:860px;margin:0 auto;padding:0 22px 80px}.epk-hero{height:56vh;min-height:260px;background:#222 center/cover;margin:0 -22px}
h1{font:700 clamp(34px,7vw,64px)/1.05 system-ui,sans-serif;letter-spacing:-.02em;margin:28px 0 6px}h2{font:700 13px system-ui,sans-serif;text-transform:uppercase;letter-spacing:.12em;color:#a8432c;margin:44px 0 10px}
h3{font:600 19px system-ui,sans-serif;margin:18px 0 4px}h3 small{font-weight:400;color:#777;font-size:15px}.epk-tag{font-size:22px;font-style:italic;margin:0 0 14px}.epk-log{font-size:19px}
.epk-laurels{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}.epk-laurels span{border:1px solid #c9bfae;border-radius:99px;padding:3px 12px;font:13px system-ui,sans-serif}
table{border-collapse:collapse;width:100%;font:15px system-ui,sans-serif}th{text-align:left;color:#777;font-weight:500;width:38%;padding:5px 10px 5px 0;vertical-align:top}td{padding:5px 0}
.epk-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:14px}.epk-grid figure{margin:0}.epk-grid img{width:100%;border-radius:4px;display:block}
figcaption{font:13px system-ui,sans-serif;color:#666;margin-top:4px}.epk-grid a{font:12px system-ui,sans-serif;color:#a8432c}a{color:#a8432c}
footer{color:#999;font:12px system-ui,sans-serif;text-align:center;padding:30px}@media print{.epk-hero{height:300px}.epk-grid a{display:none}figure,.epk-bio{break-inside:avoid}}`;
  function epkHTML(d) {
    const project = U().project;
    const title = project.title || d.name;
    return `<!DOCTYPE html><html lang="${esc((project.settings && project.settings.lang) || 'en')}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} — press kit</title>
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(d.tagline || d.logline)}"><style>${EPK_CSS}</style></head><body><main>${epkBody(d, project)}</main><footer>Press kit made with Scriptdesk</footer></body></html>`;
  }
  async function stillsZip(d) {
    const { download, safeName, toast, project } = U();
    if (!d.stills.length) { toast('Choose some stills first.'); return; }
    const JSZip = await SD.loadJSZip();
    const zip = new JSZip();
    d.stills.forEach((s, i) => { const ext = /image\/png/.test(s.src) ? 'png' : 'jpg'; zip.file(`${String(i + 1).padStart(2, '0')} ${safeName(s.caption || 'still')}.${ext}`, s.src.split(',')[1], { base64: true }); });
    download(safeName((project.title || d.name) + ' - stills') + '.zip', await zip.generateAsync({ type: 'blob' }), 'application/zip');
  }
})();
