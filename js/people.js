/* Scriptdesk — the people side of a production: casting, contacts and paperwork.
   Everything builds on the Master Catalog: actors, crew and locations are catalog items,
   so a candidate you cast is the actor on the call sheet, in the budget and in the credits. */
(function () {
  'use strict';
  const SD = (window.SD = window.SD || {});
  SD.KINDS = SD.KINDS || {};
  const U = () => SD.ui;

  // ---------------------------------------------------------------------
  // shared helpers for the production pages (also used by sound.js and release.js)
  // ---------------------------------------------------------------------
  const P = (SD.pp = {});
  P.scripts = (project) => project.documents.filter((x) => x.kind === 'script');
  // the script a page is about: the chosen one, else the one with the most scenes
  P.script = (project, id) => {
    const all = P.scripts(project);
    return all.find((x) => x.id === id) || all.slice().sort((a, b) => SD.getScenes(b).length - SD.getScenes(a).length)[0] || null;
  };
  P.csv = (rows) => '\ufeff' + rows.map((r) => r.map((v) => { const s = String(v == null ? '' : v); return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\r\n');
  P.upper = (s) => String(s || '').trim().toUpperCase();
  P.charItem = (project, name) => project.catalog.find((it) => it.category === 'character' && P.upper(it.name) === P.upper(name)) || null;
  P.item = (project, id) => (id ? project.catalog.find((it) => it.id === id) || null : null);
  P.actorOf = (project, name) => { const ch = P.charItem(project, name); return ch ? P.item(project, SD.linkIds(ch, 'playedBy')[0]) : null; };
  P.photo = (it) => (it && it.media && it.media[0] && it.media[0].data) || '';
  // who speaks in a script: name → { scenes: [scene ids], first: scene index }
  P.speakers = (script) => {
    const out = new Map();
    if (!script) return out;
    SD.getScenes(script).forEach((s, i) => SD.sceneCharacters(script, s).forEach((n) => {
      if (!out.has(n)) out.set(n, { name: n, scenes: [], first: i });
      out.get(n).scenes.push(s.id);
    }));
    return out;
  };
  // how long each scene plays: stopwatch, else table read, else a page a minute
  P.sceneTimes = (script) => {
    let t = 0;
    return SD.getScenes(script).map((s) => {
      const len = (s.el.timing && (s.el.timing.manual || s.el.timing.read)) || (s.lines / SD.LINES_PER_PAGE) * 60;
      const o = { scene: s, start: t, len };
      t += len;
      return o;
    });
  };
  P.tc = (sec, frames) => {
    sec = Math.max(0, sec || 0);
    const hh = Math.floor(sec / 3600), mm = Math.floor((sec % 3600) / 60), ss = Math.floor(sec % 60);
    const two = (n) => String(n).padStart(2, '0');
    return (hh ? two(hh) + ':' : '') + two(mm) + ':' + two(ss) + (frames ? ':' + two(Math.floor((sec % 1) * 25)) : '');
  };
  P.niceDate = (iso, o) => (iso ? new Date(iso.length === 10 ? iso + 'T12:00' : iso).toLocaleDateString(undefined, o || { weekday: 'short', day: 'numeric', month: 'short' }) : '');
  // every shoot day of every schedule, with its scenes and who is in them
  P.days = (project) => {
    const out = [];
    for (const s of project.documents.filter((x) => x.kind === 'schedule')) {
      const script = project.documents.find((x) => x.id === s.sourceId && x.kind === 'script');
      const scenes = script ? SD.getScenes(script) : [];
      (s.days || []).forEach((day, i) => {
        const sc = day.scenes.map((id) => scenes.find((x) => x.id === id)).filter(Boolean);
        out.push({ schedule: s, day, i, script, scenes: sc, chars: new Set(sc.flatMap((x) => SD.sceneCharacters(script, x))),
          label: 'Day ' + (i + 1) + (day.date ? ' · ' + P.niceDate(day.date) : '') + (project.documents.filter((x) => x.kind === 'schedule').length > 1 ? ' (' + s.name + ')' : '') });
      });
    }
    return out;
  };
  P.pickFile = (accept) => new Promise((res) => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = accept || '';
    inp.onchange = () => res(inp.files[0] || null);
    inp.click();
  });
  P.fileToDataUrl = (f) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(f); });
  // a text input / textarea bound to obj[key]
  P.bind = (tag, obj, key, attrs = {}, after) => {
    const { h, markDirty } = U();
    const el = h(tag, Object.assign({ class: tag === 'select' ? 'select' : 'input' }, attrs));
    if (tag !== 'select') el.value = obj[key] == null ? '' : obj[key];
    el.addEventListener(tag === 'select' ? 'change' : 'input', () => { obj[key] = el.value; markDirty(); if (after) after(el.value); });
    return el;
  };
  P.select = (obj, key, options, after) => {
    const { h } = U();
    const el = P.bind('select', obj, key, {}, after);
    el.append(...options.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return h('option', { value: v, selected: (obj[key] || '') === v }, l); }));
    return el;
  };
  P.page = (cls, ...kids) => U().h('div', { class: 'pp ' + (cls || '') }, ...kids);
  P.ensureCharacter = (project, name) => {
    let ch = P.charItem(project, name);
    if (!ch) { ch = SD.newCatalogItem('character', P.upper(name)); project.catalog.push(ch); }
    return ch;
  };
  P.email = (it) => (it && it.fields && (it.fields.email || '').trim()) || '';
  P.phone = (it) => (it && it.fields && (it.fields.cell || it.fields.phone || '').trim()) || '';
  P.age = (dob) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dob || ''); if (!m) return null; const b = new Date(+m[1], +m[2] - 1, +m[3]), n = new Date(); let a = n.getFullYear() - b.getFullYear(); if (n < new Date(n.getFullYear(), b.getMonth(), b.getDate())) a--; return a; };

  // =====================================================================
  // CASTING
  // =====================================================================
  const STATUSES = ['Considering', 'Audition', 'Callback', 'Shortlist', 'Offered', 'Cast', 'Passed'];
  const casting = {
    icon: '🎭',
    label: 'Casting',
    tabs: [['roles', 'Roles'], ['auditions', 'Auditions']],
    create(project, name) {
      const d = casting.normalize({ id: SD.uid(), kind: 'casting', name, roles: [] });
      addRolesFromScript(project, d);
      return d;
    },
    normalize(d) {
      d.roles = Array.isArray(d.roles) ? d.roles : [];
      d.slot = +d.slot || 15;
      d.scriptId = d.scriptId || '';
      for (const r of d.roles) {
        r.id = r.id || SD.uid(); r.name = r.name || ''; r.brief = r.brief || '';
        r.candidates = Array.isArray(r.candidates) ? r.candidates : [];
        for (const c of r.candidates) { c.id = c.id || SD.uid(); c.status = STATUSES.includes(c.status) ? c.status : 'Considering'; c.rating = +c.rating || 0; c.tape = c.tape || ''; c.audition = c.audition || ''; c.notes = c.notes || ''; }
      }
      return d;
    },
    hasContent: (d) => d.roles.some((r) => r.candidates.length || r.brief),
    status(d) {
      const cast = d.roles.filter((r) => castOf(r)).length;
      const aud = d.roles.reduce((n, r) => n + r.candidates.filter((c) => c.audition).length, 0);
      return `Casting  ·  ${cast} of ${d.roles.length} roles cast  ·  ${aud} auditions`;
    },
    navigator(d) {
      return { label: 'Roles', empty: 'No roles yet.', items: d.roles.map((r) => ({ text: SD.world && SD.world.titleCase ? SD.world.titleCase(r.name) : r.name, len: castOf(r) ? '✓' : r.candidates.length ? String(r.candidates.length) : '', onclick: () => { const el = document.querySelector(`[data-role="${r.id}"]`); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } })) };
    },
    toolbar(d) {
      const { h, markDirty, renderView, toast } = U();
      return [
        h('button', { class: 'btn small', onclick: () => { const n = addRolesFromScript(U().project, d); markDirty(); renderView(); toast(n ? `Added ${n} role${n === 1 ? '' : 's'} from the script.` : 'Every speaking part already has a role.'); } }, '⟳ Roles from the script'),
        h('button', { class: 'btn small', onclick: async () => { const v = await U().promptText('Name of the role', ''); if (v && v.trim()) { d.roles.push({ id: SD.uid(), name: P.upper(v), brief: '', candidates: [] }); markDirty(); renderView(); } } }, '+ Role'),
        h('div', { class: 'tb-group' }, h('button', { class: 'btn ghost small', title: 'Auditions as a calendar file', onclick: () => icsAuditions(d) }, '📅 .ics'), h('button', { class: 'btn ghost small', onclick: () => casting.print(d) }, 'Print')),
      ];
    },
    render(root, d) { (U().tab('casting', 'roles') === 'auditions' ? renderAuditions : renderRoles)(root, d); },
    print(d) {
      const { h, printNodes, project } = U();
      const rows = auditionRows(d);
      printNodes('print-pp', [
        h('h1', {}, [project.title, d.name].filter(Boolean).join(' — ')),
        h('h2', {}, 'Roles'),
        h('table', { class: 'report' }, h('thead', {}, h('tr', {}, ['Role', 'Looking for', 'Cast', 'Candidates'].map((t) => h('th', {}, t)))),
          h('tbody', {}, d.roles.map((r) => h('tr', {}, h('td', {}, r.name), h('td', {}, r.brief), h('td', {}, (P.item(project, (castOf(r) || {}).actorId) || {}).name || ''), h('td', {}, r.candidates.map((c) => (P.item(project, c.actorId) || {}).name + ' (' + c.status.toLowerCase() + (c.rating ? ', ' + '★'.repeat(c.rating) : '') + ')').join('; ')))))),
        rows.length ? [h('h2', {}, 'Auditions'), h('table', { class: 'report' }, h('thead', {}, h('tr', {}, ['When', 'Role', 'Actor', 'Status', 'Notes'].map((t) => h('th', {}, t)))),
          h('tbody', {}, rows.map((x) => h('tr', {}, h('td', {}, fmtWhen(x.c.audition)), h('td', {}, x.r.name), h('td', {}, x.actor ? x.actor.name : ''), h('td', {}, x.c.status), h('td', {}, x.c.notes)))))] : null,
      ], { title: d.name });
    },
  };
  SD.KINDS.casting = casting;
  const castOf = (r) => r.candidates.find((c) => c.status === 'Cast') || null;
  const fmtWhen = (v) => (v ? new Date(v).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');

  function addRolesFromScript(project, d) {
    const script = P.script(project, d.scriptId);
    const sp = [...P.speakers(script).values()].sort((a, b) => b.scenes.length - a.scenes.length || a.first - b.first);
    const have = new Set(d.roles.map((r) => P.upper(r.name)));
    let n = 0;
    for (const s of sp) {
      if (have.has(s.name)) continue;
      const ch = P.charItem(project, s.name);
      const f = (ch && ch.fields) || {};
      const brief = [f.age ? 'Age ' + f.age : '', ch && ch.description ? ch.description : ''].filter(Boolean).join('. ');
      const role = { id: SD.uid(), name: s.name, brief, candidates: [] };
      // actors already considered for this character in the catalog
      if (ch) for (const a of project.catalog.filter((it) => it.category === 'actor' && SD.linkIds(it, 'consideredFor').includes(ch.id))) role.candidates.push({ id: SD.uid(), actorId: a.id, status: SD.linkIds(ch, 'playedBy')[0] === a.id ? 'Cast' : 'Considering', rating: 0, tape: '', audition: '', notes: '' });
      if (ch && SD.linkIds(ch, 'playedBy')[0] && !role.candidates.some((c) => c.actorId === SD.linkIds(ch, 'playedBy')[0])) role.candidates.push({ id: SD.uid(), actorId: SD.linkIds(ch, 'playedBy')[0], status: 'Cast', rating: 0, tape: '', audition: '', notes: '' });
      d.roles.push(role);
      n++;
    }
    return n;
  }
  // shoot days a role works on, where the candidate can't
  function clashes(project, r, actor) {
    if (!actor) return [];
    return P.days(project).filter((x) => x.chars.has(P.upper(r.name)) && x.day.date && !SD.availableOn(actor, x.day.date)).map((x) => x.label);
  }
  function renderRoles(root, d) {
    const { h, markDirty, renderView, popupMenu, promptText, toast, openCatalogItem, project } = U();
    const sp = P.speakers(P.script(project, d.scriptId));
    const roleCard = (r) => {
      const cast = castOf(r);
      const castActor = cast && P.item(project, cast.actorId);
      const s = sp.get(P.upper(r.name));
      const cands = r.candidates.slice().sort((a, b) => STATUSES.indexOf(a.status === 'Passed' ? 'zz' : a.status) - STATUSES.indexOf(b.status === 'Passed' ? 'zz' : b.status));
      return h('section', { class: 'pp-card', dataset: { role: r.id } },
        h('div', { class: 'pp-card-head' },
          h('h3', {}, r.name),
          h('span', { class: 'muted small' }, [s ? s.scenes.length + ' scene' + (s.scenes.length === 1 ? '' : 's') : '', castActor ? '✓ cast: ' + castActor.name : r.candidates.length ? r.candidates.length + ' candidate' + (r.candidates.length === 1 ? '' : 's') : 'no candidates yet'].filter(Boolean).join(' · ')),
          h('span', { class: 'push-right row-gap' },
            P.charItem(project, r.name) ? h('button', { class: 'btn ghost small', onclick: () => openCatalogItem(P.charItem(project, r.name).id) }, 'Character') : null,
            h('button', { class: 'btn ghost small', title: 'Remove this role', onclick: () => { d.roles.splice(d.roles.indexOf(r), 1); markDirty(); renderView(); } }, '✕'))),
        P.bind('textarea', r, 'brief', { rows: 2, placeholder: 'Who are we looking for? Age, look, skills, accent, what the part asks of them…' }),
        h('div', { class: 'cast-grid' },
          cands.map((c) => candCard(r, c)),
          h('button', { class: 'cast-add', onclick: (e) => addCandidate(e.currentTarget, r) }, '+ Candidate')));
    };
    const candCard = (r, c) => {
      const a = P.item(project, c.actorId);
      const photo = P.photo(a);
      const warn = clashes(project, r, a);
      const setPhoto = async () => {
        if (!a) return;
        const f = await P.pickFile('image/*');
        if (!f) return;
        try { a.media = a.media || []; a.media.unshift({ id: SD.uid(), name: f.name, data: await SD.imageToDataUrl(f) }); markDirty(); renderView(); } catch (e) { toast('Could not read that picture.'); }
      };
      return h('div', { class: 'cast-cand status-' + c.status.toLowerCase() },
        h('button', { class: 'cast-photo', title: photo ? 'Change the headshot' : 'Add a headshot', onclick: setPhoto }, photo ? h('img', { src: photo, alt: '' }) : h('span', {}, ((a && a.name) || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase())),
        h('div', { class: 'cast-body' },
          h('button', { class: 'linklike cast-name', title: 'Open the actor in the catalog', onclick: () => a && openCatalogItem(a.id) }, a ? a.name : '(deleted actor)'),
          a && a.fields.agent ? h('div', { class: 'muted small' }, 'Agent: ' + a.fields.agent) : null,
          h('div', { class: 'cast-row' },
            P.select(c, 'status', STATUSES, (v) => { if (v === 'Cast') castIn(r, c); else markDirty(); renderView(); }),
            h('span', { class: 'cast-stars', 'aria-label': 'Rating' }, [1, 2, 3, 4, 5].map((n) => h('button', { class: n <= c.rating ? 'on' : '', title: n + ' of 5', onclick: () => { c.rating = c.rating === n ? 0 : n; markDirty(); renderView(); } }, '★')))),
          h('div', { class: 'cast-row' }, P.bind('input', c, 'tape', { type: 'url', placeholder: 'Self-tape link' }), /^https?:\/\//.test(c.tape) ? h('a', { class: 'btn ghost small', href: c.tape, target: '_blank', rel: 'noopener', title: 'Watch the tape' }, '▶') : null),
          h('label', { class: 'lbl' }, 'Audition'),
          P.bind('input', c, 'audition', { type: 'datetime-local' }),
          P.bind('textarea', c, 'notes', { rows: 2, placeholder: 'Notes' }),
          warn.length ? h('div', { class: 'pp-warn small' }, '⚠ Can’t work on ' + warn.join(', ')) : null,
          h('div', { class: 'row-gap' },
            c.status !== 'Cast' ? h('button', { class: 'btn small', onclick: () => { castIn(r, c); renderView(); } }, '✓ Cast in this role') : h('span', { class: 'pp-ok small' }, '✓ Plays ' + r.name),
            h('button', { class: 'btn ghost small', onclick: () => { r.candidates.splice(r.candidates.indexOf(c), 1); markDirty(); renderView(); } }, 'Remove'))));
    };
    const castIn = (r, c) => {
      for (const o of r.candidates) if (o !== c && o.status === 'Cast') o.status = 'Offered';
      c.status = 'Cast';
      const ch = P.ensureCharacter(project, r.name);
      ch.links.playedBy = c.actorId;
      markDirty();
      const a = P.item(project, c.actorId);
      toast(`${a ? a.name : 'They'} play${a ? 's' : ''} ${r.name}. The call sheets and credits use this.`);
    };
    const addCandidate = (anchor, r) => {
      const ch = P.charItem(project, r.name);
      const used = new Set(r.candidates.map((c) => c.actorId));
      const add = (a) => {
        r.candidates.push({ id: SD.uid(), actorId: a.id, status: 'Considering', rating: 0, tape: '', audition: '', notes: '' });
        const chi = ch || P.ensureCharacter(project, r.name);
        const ids = SD.linkIds(a, 'consideredFor');
        if (!ids.includes(chi.id)) a.links.consideredFor = ids.concat(chi.id);
        markDirty(); renderView();
      };
      popupMenu(anchor, [
        { label: 'New actor…', run: async () => { const v = await promptText('Actor’s name', ''); if (!v || !v.trim()) return; const a = SD.newCatalogItem('actor', v.trim()); project.catalog.push(a); add(a); } },
        '-',
        ...project.catalog.filter((it) => it.category === 'actor' && !used.has(it.id)).sort((a, b) => a.name.localeCompare(b.name)).map((a) => ({ label: a.name, run: () => add(a) })),
      ]);
    };
    root.replaceChildren(P.page('cast',
      h('p', { class: 'muted' }, 'Every speaking part is a role. Add actors as candidates, rate them, keep their self-tape and audition time, and cast one: they are then linked to the character in the Master Catalog, so call sheets, the budget and the credits use them.'),
      d.roles.length ? d.roles.map(roleCard) : h('div', { class: 'pp-empty' }, h('p', {}, 'No roles yet.'), h('button', { class: 'btn primary', onclick: () => { addRolesFromScript(project, d); markDirty(); renderView(); } }, 'Add roles from the script'))));
  }
  const auditionRows = (d) => {
    const p = U().project;
    return d.roles.flatMap((r) => r.candidates.filter((c) => c.audition).map((c) => ({ r, c, actor: P.item(p, c.actorId) }))).sort((a, b) => a.c.audition.localeCompare(b.c.audition));
  };
  function renderAuditions(root, d) {
    const { h, markDirty, renderView, project } = U();
    const rows = auditionRows(d);
    const noTime = d.roles.flatMap((r) => r.candidates.filter((c) => !c.audition && ['Audition', 'Callback'].includes(c.status)).map((c) => ({ r, c, actor: P.item(project, c.actorId) })));
    const byDay = new Map();
    for (const x of rows) { const k = x.c.audition.slice(0, 10); if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(x); }
    root.replaceChildren(P.page('',
      h('div', { class: 'row-gap' }, h('label', { class: 'muted small' }, 'Each audition takes '), P.select(d, 'slot', [5, 10, 15, 20, 30, 45, 60].map((n) => [String(n), n + ' min']), () => { d.slot = +d.slot; renderView(); })),
      rows.length ? [...byDay].map(([day, xs]) => h('section', { class: 'pp-card' },
        h('h3', {}, P.niceDate(day, { weekday: 'long', day: 'numeric', month: 'long' })),
        h('table', { class: 'report' }, h('thead', {}, h('tr', {}, ['Time', 'Role', 'Actor', 'Status', 'Tape', 'Notes'].map((t) => h('th', {}, t)))),
          h('tbody', {}, xs.map((x, i) => {
            const end = new Date(new Date(x.c.audition).getTime() + d.slot * 60000);
            const next = xs[i + 1] && new Date(xs[i + 1].c.audition);
            return h('tr', { class: next && next < end ? 'warn-row' : '' },
              h('td', {}, new Date(x.c.audition).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) + (next && next < end ? ' ⚠ overlaps' : '')),
              h('td', {}, x.r.name), h('td', {}, x.actor ? x.actor.name : ''),
              h('td', {}, P.select(x.c, 'status', STATUSES, () => renderView())),
              h('td', {}, /^https?:\/\//.test(x.c.tape) ? h('a', { href: x.c.tape, target: '_blank', rel: 'noopener' }, 'tape') : ''),
              h('td', {}, x.c.notes));
          }))))) : h('div', { class: 'pp-empty' }, h('p', {}, 'No auditions planned yet. Give a candidate an audition time on the Roles tab.')),
      noTime.length ? h('p', { class: 'muted small' }, 'Still to plan: ' + noTime.map((x) => (x.actor ? x.actor.name : '?') + ' (' + x.r.name + ')').join(', ')) : null));
    void markDirty;
  }
  function icsAuditions(d) {
    const { download, safeName, toast } = U();
    const rows = auditionRows(d);
    if (!rows.length) { toast('No audition times yet.'); return; }
    const t = (v) => v.replace(/[-:]/g, '').slice(0, 13) + '00';
    const end = (v) => { const x = new Date(new Date(v).getTime() + d.slot * 60000); const p = (n) => String(n).padStart(2, '0'); return `${x.getFullYear()}${p(x.getMonth() + 1)}${p(x.getDate())}T${p(x.getHours())}${p(x.getMinutes())}00`; };
    const e = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/[,;]/g, (c) => '\\' + c);
    const out = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Scriptdesk//Casting//EN'];
    for (const x of rows) out.push('BEGIN:VEVENT', 'UID:' + x.c.id + '@scriptdesk', 'DTSTAMP:' + new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, ''), 'DTSTART:' + t(x.c.audition), 'DTEND:' + end(x.c.audition), 'SUMMARY:' + e('Audition: ' + (x.actor ? x.actor.name : '') + ' for ' + x.r.name), 'DESCRIPTION:' + e(x.c.notes), 'END:VEVENT');
    out.push('END:VCALENDAR');
    download(safeName(d.name) + ' - auditions.ics', out.join('\r\n'), 'text/calendar');
  }

  // =====================================================================
  // CONTACTS
  // =====================================================================
  const contacts = {
    icon: '📇',
    label: 'Contacts',
    create(project, name) { return contacts.normalize({ id: SD.uid(), kind: 'contacts', name, extra: [] }); },
    normalize(d) {
      d.extra = Array.isArray(d.extra) ? d.extra : [];
      for (const x of d.extra) { x.id = x.id || SD.uid(); for (const k of ['name', 'role', 'company', 'phone', 'email', 'notes']) x[k] = x[k] || ''; }
      d.day = d.day || '';
      return d;
    },
    hasContent: (d) => d.extra.length > 0,
    status(d) { const all = people(d); return `Contacts  ·  ${all.length} people  ·  ${all.filter((x) => x.email).length} with email  ·  ${all.filter((x) => x.phone).length} with a phone number`; },
    toolbar(d) {
      const { h, download, safeName } = U();
      return [
        h('button', { class: 'btn small', onclick: () => { d.extra.push({ id: SD.uid(), name: '', role: '', company: '', phone: '', email: '', notes: '' }); U().markDirty(); U().renderView(); } }, '+ Contact'),
        h('div', { class: 'tb-group' },
          h('button', { class: 'btn ghost small', title: 'Everyone as contact cards for your phone or mail program', onclick: () => download(safeName(d.name) + '.vcf', vcards(visible(d)), 'text/vcard') }, 'vCard'),
          h('button', { class: 'btn ghost small', onclick: () => download(safeName(d.name) + '.csv', P.csv([['Name', 'Group', 'Role', 'Company', 'Phone', 'Email', 'Notes'], ...visible(d).map((x) => [x.name, x.group, x.role, x.company, x.phone, x.email, x.notes])]), 'text/csv;charset=utf-8') }, 'CSV'),
          h('button', { class: 'btn ghost small', onclick: () => contacts.print(d) }, 'Print')),
      ];
    },
    render(root, d) { renderContacts(root, d); },
    print(d) {
      const { h, printNodes, project } = U();
      const rows = visible(d);
      printNodes('print-pp', [h('h1', {}, [project.title, d.name].filter(Boolean).join(' — ') + (d.day ? ' — ' + (P.days(project).find((x) => x.day.id === d.day) || {}).label : '')),
        h('table', { class: 'report' }, h('thead', {}, h('tr', {}, ['Name', 'Role', 'Phone', 'Email', 'Notes'].map((t) => h('th', {}, t)))),
          h('tbody', {}, GROUPS.flatMap((g) => { const xs = rows.filter((x) => x.group === g); return xs.length ? [h('tr', { class: 'pp-grouprow' }, h('td', { colspan: 5 }, g)), ...xs.map((x) => h('tr', {}, h('td', {}, x.name), h('td', {}, [x.role, x.company].filter(Boolean).join(', ')), h('td', {}, x.phone), h('td', {}, x.email), h('td', {}, x.notes)))] : []; })))], { title: d.name });
    },
  };
  SD.KINDS.contacts = contacts;
  const GROUPS = ['Cast', 'Crew', 'Agents', 'Locations', 'Others'];
  // everyone with a way to reach them: cast, crew, agents, location contacts and your own extra contacts
  function people(d) {
    const p = U().project;
    const out = [];
    const chars = p.catalog.filter((it) => it.category === 'character');
    for (const a of p.catalog.filter((it) => it.category === 'actor')) {
      const plays = chars.filter((ch) => SD.linkIds(ch, 'playedBy').includes(a.id)).map((ch) => ch.name);
      const f = a.fields;
      out.push({ key: a.id, item: a, group: 'Cast', name: a.name, role: plays.length ? 'plays ' + plays.join(', ') : 'actor', company: '', phone: P.phone(a), email: P.email(a), notes: [f.dietary ? 'diet: ' + f.dietary : '', f.access ? 'access: ' + f.access : ''].filter(Boolean).join(' · '), plays });
      if (f.agent || f.agentEmail || f.agentPhone) out.push({ key: a.id + ':agent', item: a, group: 'Agents', name: f.agent || 'Agent of ' + a.name, role: 'agent of ' + a.name, company: '', phone: f.agentPhone || '', email: f.agentEmail || '', notes: '', agentOf: a.id });
    }
    for (const c of p.catalog.filter((it) => it.category === 'crew')) out.push({ key: c.id, item: c, group: 'Crew', name: c.name, role: [c.fields.position, c.fields.department].filter(Boolean).join(' · '), company: '', phone: P.phone(c), email: P.email(c), notes: '' });
    for (const l of p.catalog.filter((it) => it.category === 'location' && (it.fields.contactName || it.fields.email || it.fields.phone || it.fields.cell))) out.push({ key: l.id, item: l, group: 'Locations', name: l.fields.contactName || l.name, role: 'location: ' + l.name, company: '', phone: P.phone(l), email: P.email(l), notes: (l.fields.address || '').replace(/\n/g, ', '), location: l });
    for (const x of d.extra) out.push({ key: x.id, extra: x, group: 'Others', name: x.name, role: x.role, company: x.company, phone: x.phone, email: x.email, notes: x.notes });
    return out;
  }
  // who is needed on a shoot day: cast in its scenes, crew booked that day, its locations
  function onDay(p, dayId) {
    const x = P.days(p).find((y) => y.day.id === dayId);
    if (!x) return null;
    const actors = new Set([...x.chars].map((n) => (P.actorOf(p, n) || {}).id).filter(Boolean));
    const locs = new Set(p.catalog.filter((it) => it.category === 'location' && x.scenes.some((s) => SD.locationMatches && SD.locationMatches(SD.parseSceneHeading ? (SD.parseSceneHeading(s.el.text) || {}).location : s.el.text, it.name))).map((it) => it.id));
    return (q) => (q.group === 'Cast' ? actors.has(q.item.id) : q.group === 'Agents' ? false : q.group === 'Crew' ? SD.crewOnDay(q.item, dayId) : q.group === 'Locations' ? locs.has(q.item.id) : false);
  }
  let filterText = '';
  const visible = (d) => {
    const p = U().project;
    const f = d.day ? onDay(p, d.day) : null;
    const t = filterText.trim().toLowerCase();
    return people(d).filter((x) => (!f || f(x)) && (!t || [x.name, x.role, x.company, x.email, x.phone, x.notes].join(' ').toLowerCase().includes(t)));
  };
  function vcards(rows) {
    const e = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/[,;]/g, (c) => '\\' + c);
    return rows.filter((x) => x.name).map((x) => ['BEGIN:VCARD', 'VERSION:3.0', 'FN:' + e(x.name), 'N:' + e(x.name.split(' ').slice(-1)[0]) + ';' + e(x.name.split(' ').slice(0, -1).join(' ')) + ';;;', x.role ? 'TITLE:' + e(x.role) : '', x.company ? 'ORG:' + e(x.company) : '', x.phone ? 'TEL;TYPE=CELL:' + e(x.phone) : '', x.email ? 'EMAIL:' + e(x.email) : '', x.notes ? 'NOTE:' + e(x.notes) : '', 'END:VCARD'].filter(Boolean).join('\r\n')).join('\r\n');
  }
  function renderContacts(root, d) {
    const { h, markDirty, renderView, openCatalogItem, project, toast } = U();
    const days = P.days(project);
    const list = h('div', {});
    const draw = () => {
      const rows = visible(d);
      const emails = [...new Set(rows.map((x) => x.email).filter(Boolean))];
      list.replaceChildren(...[
        h('div', { class: 'pp-bar' },
          h('span', { class: 'muted small' }, rows.length + ' people'),
          emails.length ? h('a', { class: 'btn small', href: 'mailto:?bcc=' + emails.map(encodeURIComponent).join(','), title: 'A new email in your mail program, with these people in BCC' }, `✉ Email ${d.day ? 'everyone on this day' : 'everyone shown'} (${emails.length})`) : null,
          emails.length ? h('button', { class: 'btn ghost small', onclick: async () => { try { await navigator.clipboard.writeText(emails.join(', ')); toast('Copied ' + emails.length + ' email addresses.'); } catch (e) { toast('Could not copy.'); } } }, 'Copy addresses') : null),
        GROUPS.map((g) => {
          const xs = rows.filter((x) => x.group === g).sort((a, b) => a.name.localeCompare(b.name));
          if (!xs.length) return null;
          return h('section', { class: 'pp-card' }, h('h3', {}, g + ' ', h('span', { class: 'muted small' }, String(xs.length))),
            h('div', { class: 'ct-list' }, xs.map((x) => x.extra ? h('div', { class: 'ct-row ct-edit' },
              P.bind('input', x.extra, 'name', { placeholder: 'Name' }), P.bind('input', x.extra, 'role', { placeholder: 'What they do (caterer, rental house…)' }), P.bind('input', x.extra, 'company', { placeholder: 'Company' }),
              P.bind('input', x.extra, 'phone', { placeholder: 'Phone', type: 'tel' }), P.bind('input', x.extra, 'email', { placeholder: 'Email', type: 'email' }), P.bind('input', x.extra, 'notes', { placeholder: 'Notes' }),
              h('button', { class: 'btn ghost small', title: 'Remove', onclick: () => { d.extra.splice(d.extra.indexOf(x.extra), 1); markDirty(); draw(); } }, '✕'))
              : h('div', { class: 'ct-row' },
                h('div', { class: 'ct-who' }, P.photo(x.item) && x.group === 'Cast' ? h('img', { class: 'ct-photo', src: P.photo(x.item), alt: '' }) : null, h('div', {}, h('button', { class: 'linklike', title: 'Open in the Master Catalog', onclick: () => openCatalogItem(x.item.id) }, x.name), h('div', { class: 'muted small' }, x.role))),
                h('div', { class: 'ct-how' }, x.phone ? h('a', { href: 'tel:' + x.phone.replace(/[^\d+]/g, '') }, '📞 ' + x.phone) : h('span', { class: 'muted small' }, 'no phone'), x.email ? h('a', { href: 'mailto:' + x.email }, '✉ ' + x.email) : h('span', { class: 'muted small' }, 'no email')),
                h('div', { class: 'muted small ct-notes' }, x.notes)))));
        }),
        rows.length ? null : h('div', { class: 'pp-empty' }, h('p', {}, d.day ? 'Nobody is booked on this day yet.' : 'No contacts yet. Actors, crew and locations in the Master Catalog with a phone or email show up here; add others with “+ Contact”.'))].flat().filter(Boolean));
    };
    const search = h('input', { class: 'input', type: 'search', placeholder: 'Search name, role, email…', value: filterText, oninput: (e) => { filterText = e.target.value; draw(); } });
    root.replaceChildren(P.page('',
      h('p', { class: 'muted' }, 'Everyone you can reach: cast, agents and crew from the Master Catalog, the people at each location, and anyone you add here (rental houses, caterers, the council). Edit catalog people in the catalog; the changes show up here.'),
      h('div', { class: 'pp-bar' }, search,
        days.length ? P.select(d, 'day', [['', 'Everyone'], ...days.map((x) => [x.day.id, 'Needed on ' + x.label])], () => draw()) : null),
      list));
    draw();
  }
  SD.pp.contactsFor = (project, dayId) => { const f = onDay(project, dayId); return f ? people({ extra: [] }).filter(f) : []; };

  // =====================================================================
  // PAPERWORK
  // =====================================================================
  const PSTAT = ['To do', 'Sent', 'Signed', 'Not needed'];
  const FORMS = {
    actor: 'Actor agreement & release',
    minor: 'Child performance licence / parental consent',
    crew: 'Crew deal memo',
    location: 'Location agreement',
    permit: 'Filming permit (public place)',
    extras: 'Extras releases',
    music: 'Music licence (sync & master)',
    insurance: 'Production insurance',
    liability: 'Public liability insurance',
  };
  const paperwork = {
    icon: '📋',
    label: 'Paperwork',
    create(project, name) { return paperwork.normalize({ id: SD.uid(), kind: 'paperwork', name, state: {}, custom: [] }); },
    normalize(d) {
      d.state = d.state && typeof d.state === 'object' ? d.state : {};
      d.custom = Array.isArray(d.custom) ? d.custom : [];
      for (const c of d.custom) { c.id = c.id || SD.uid(); c.who = c.who || ''; c.form = c.form || ''; }
      return d;
    },
    hasContent: (d) => Object.keys(d.state).length > 0 || d.custom.length > 0,
    status(d) { const rows = papers(d).filter((r) => st(d, r).status !== 'Not needed'); return `Paperwork  ·  ${rows.filter((r) => st(d, r).status === 'Signed').length} of ${rows.length} signed`; },
    toolbar(d) {
      const { h, download, safeName } = U();
      return [
        h('button', { class: 'btn small', onclick: () => { d.custom.push({ id: SD.uid(), who: '', form: '' }); U().markDirty(); U().renderView(); } }, '+ Paper'),
        h('div', { class: 'tb-group' },
          h('button', { class: 'btn ghost small', onclick: () => download(safeName(d.name) + '.csv', P.csv([['Who', 'Paper', 'Status', 'Date', 'Note', 'Signed copy'], ...papers(d).map((r) => { const s = st(d, r); return [r.who, r.form, s.status, s.date, s.note, s.file ? s.file.name : '']; })]), 'text/csv;charset=utf-8') }, 'CSV'),
          h('button', { class: 'btn ghost small', onclick: () => paperwork.print(d) }, 'Print')),
      ];
    },
    render(root, d) { renderPaperwork(root, d); },
    print(d) {
      const { h, printNodes, project } = U();
      printNodes('print-pp', [h('h1', {}, [project.title, d.name].filter(Boolean).join(' — ')),
        h('table', { class: 'report' }, h('thead', {}, h('tr', {}, ['Who', 'Paper', 'Status', 'Date', 'Note'].map((t) => h('th', {}, t)))),
          h('tbody', {}, papers(d).map((r) => { const s = st(d, r); return h('tr', {}, h('td', {}, r.who), h('td', {}, r.form), h('td', {}, s.status), h('td', {}, s.date), h('td', {}, s.note)); })))], { title: d.name });
    },
  };
  SD.KINDS.paperwork = paperwork;
  const st = (d, r) => (d.state[r.key] = Object.assign({ status: 'To do', date: '', note: '', file: null }, d.state[r.key] || {}));
  // the papers this production needs, worked out from the catalog
  function papers(d) {
    const p = U().project;
    const out = [];
    const chars = p.catalog.filter((it) => it.category === 'character');
    for (const a of p.catalog.filter((it) => it.category === 'actor')) {
      const plays = chars.filter((ch) => SD.linkIds(ch, 'playedBy').includes(a.id));
      if (!plays.length) continue;
      out.push({ key: a.id + ':actor', who: a.name, sub: 'plays ' + plays.map((c) => (SD.world ? SD.world.titleCase(c.name) : c.name)).join(', '), form: FORMS.actor, type: 'actor', item: a });
      const age = P.age(a.fields.dob);
      if (age != null && age < 18) out.push({ key: a.id + ':minor', who: a.name, sub: age + ' years old', form: FORMS.minor, type: 'minor', item: a });
    }
    for (const c of p.catalog.filter((it) => it.category === 'crew')) out.push({ key: c.id + ':crew', who: c.name, sub: c.fields.position || '', form: FORMS.crew, type: 'crew', item: c });
    for (const l of p.catalog.filter((it) => it.category === 'location')) {
      out.push({ key: l.id + ':location', who: l.name, sub: l.fields.contactName || '', form: FORMS.location, type: 'location', item: l });
      out.push({ key: l.id + ':permit', who: l.name, sub: 'only for public places', form: FORMS.permit, type: 'permit', item: l });
    }
    for (const x of p.catalog.filter((it) => it.category === 'extras')) out.push({ key: x.id + ':extras', who: x.name, sub: x.fields.quantity ? x.fields.quantity + ' people' : '', form: FORMS.extras, type: 'extras', item: x });
    for (const m of p.catalog.filter((it) => it.category === 'music' && !['Original score', 'Public domain'].includes(it.fields.rightsStatus))) out.push({ key: m.id + ':music', who: m.name, sub: m.fields.composer || '', form: FORMS.music, type: 'music', item: m });
    out.push({ key: 'prod:insurance', who: 'The production', sub: '', form: FORMS.insurance, type: 'insurance' });
    out.push({ key: 'prod:liability', who: 'The production', sub: '', form: FORMS.liability, type: 'liability' });
    for (const c of d.custom) out.push({ key: 'custom:' + c.id, who: c.who, sub: '', form: c.form, type: 'custom', custom: c });
    return out;
  }
  function renderPaperwork(root, d) {
    const { h, markDirty, renderView, toast, openCatalogItem, download } = U();
    const rows = papers(d);
    const needed = rows.filter((r) => st(d, r).status !== 'Not needed');
    const signed = needed.filter((r) => st(d, r).status === 'Signed').length;
    const groups = [['People', ['actor', 'minor', 'crew', 'extras']], ['Places', ['location', 'permit']], ['Music', ['music']], ['The production', ['insurance', 'liability', 'custom']]];
    const row = (r) => {
      const s = st(d, r);
      return h('div', { class: 'pw-row pw-' + s.status.toLowerCase().replace(/\s+/g, '-') },
        h('div', { class: 'pw-who' }, r.custom ? P.bind('input', r.custom, 'who', { placeholder: 'Who or what' }) : r.item ? h('button', { class: 'linklike', onclick: () => openCatalogItem(r.item.id) }, r.who) : h('b', {}, r.who), r.sub ? h('div', { class: 'muted small' }, r.sub) : null),
        h('div', { class: 'pw-form' }, r.custom ? P.bind('input', r.custom, 'form', { placeholder: 'Which paper' }) : r.form),
        P.select(s, 'status', PSTAT, (v) => { if (v === 'Signed' && !s.date) s.date = new Date().toISOString().slice(0, 10); markDirty(); renderView(); }),
        P.bind('input', s, 'date', { type: 'date', title: 'Sent or signed on' }),
        P.bind('input', s, 'note', { placeholder: 'Note' }),
        h('div', { class: 'pw-file' },
          s.file ? h('button', { class: 'linklike small', title: 'Download the signed copy', onclick: () => { const a = document.createElement('a'); a.href = s.file.data; a.download = s.file.name; a.click(); } }, '📎 ' + s.file.name) : null,
          h('button', { class: 'btn ghost small', title: 'Keep the signed copy (a PDF or photo) with the project', onclick: async () => {
            const f = await P.pickFile('application/pdf,image/*');
            if (!f) return;
            if (f.size > 4 * 1048576) { toast('That file is over 4 MB. Keep big files elsewhere and write where in the note.'); return; }
            s.file = { name: f.name, data: await P.fileToDataUrl(f) };
            if (s.status !== 'Signed') { s.status = 'Signed'; s.date = s.date || new Date().toISOString().slice(0, 10); }
            markDirty(); renderView();
          } }, s.file ? 'Replace' : '📎 Signed copy'),
          r.type !== 'custom' && r.type !== 'insurance' && r.type !== 'liability' ? h('button', { class: 'btn ghost small', title: 'A simple form to start from, with the names filled in', onclick: () => printForm(r) }, '🖨 Form') : null,
          r.custom ? h('button', { class: 'btn ghost small', onclick: () => { d.custom.splice(d.custom.indexOf(r.custom), 1); delete d.state[r.key]; markDirty(); renderView(); } }, '✕') : null));
    };
    void download;
    root.replaceChildren(P.page('',
      h('p', { class: 'muted' }, 'The papers this production needs, worked out from the Master Catalog: an agreement for every cast actor (and a licence for anyone under 18), a deal memo for the crew, an agreement and maybe a permit for each location, releases for extras, licences for music you did not write. Keep the signed copy with each one.'),
      h('div', { class: 'pp-progress' }, h('div', { style: `width:${needed.length ? (signed / needed.length) * 100 : 0}%` })),
      h('p', { class: 'small' }, h('b', {}, `${signed} of ${needed.length}`), ' signed' + (needed.length - signed ? ` · ${needed.filter((r) => st(d, r).status === 'Sent').length} sent, waiting` : '')),
      groups.map(([label, types]) => { const xs = rows.filter((r) => types.includes(r.type)); return xs.length ? h('section', { class: 'pp-card' }, h('h3', {}, label), h('div', { class: 'pw-list' }, xs.map(row))) : null; }),
      h('p', { class: 'muted small' }, 'The printable forms are simple starting points, not legal advice. Rules differ per country: have them checked, or use the forms of your film fund, union or insurer.')));
  }
  function printForm(r) {
    const { h, printNodes, project } = U();
    const title = project.title || 'the production';
    const line = (label) => h('div', { class: 'pf-line' }, h('span', {}, label), h('span', { class: 'pf-blank' }));
    const sign = () => h('div', { class: 'pf-sign' }, line('Name'), line('Signature'), line('Date'));
    const body = {
      actor: [`I, ${r.who}, agree to perform the part of ${(r.sub || '').replace(/^plays /, '') || '__________'} in “${title}”, and allow the production to record, edit and use my performance, voice and likeness in the film, its trailers, publicity and in any medium.`, 'Fee: ____________________   Shoot dates: ____________________', 'Credit as: ____________________________________________'],
      minor: [`Parent or guardian consent for ${r.who} to take part in “${title}”. A licence from the local authority may also be needed for children who perform.`, 'Chaperone on set: ____________________   Hours per day: __________', 'School / tutoring arrangements: ____________________________________________'],
      crew: [`${r.who} will work on “${title}” as ${r.sub || '____________________'}.`, 'Dates: ____________________   Fee: ____________________ per __________', 'Kit / equipment: ____________________   Credit as: ____________________', 'Work made for the production belongs to the production.'],
      location: [`Agreement to film at ${r.who}${r.item && r.item.fields.address ? ' (' + r.item.fields.address.replace(/\n/g, ', ') + ')' : ''} for “${title}”.`, 'Dates & times: ____________________________________________', 'Areas we may use: ____________________________________________', 'Fee: ____________________   Deposit: ____________________', 'The production leaves the place as it found it, and may show the place in the film and its publicity.'],
      permit: [`Filming permit request for “${title}” at ${r.who}.`, 'Dates & times: ____________________   Crew size: __________', 'Equipment on the street: ____________________________________________', 'Road or pavement closures: ____________________________________________'],
      extras: [`I agree to appear as an extra (${r.who}) in “${title}” and allow the production to use the recordings in the film and its publicity.`],
      music: [`Request to use “${r.who}”${r.sub ? ' by ' + r.sub : ''} in “${title}”.`, 'Use: background / on screen / titles   Length: ______ s   Scenes: __________', 'Media: festivals / online / TV / cinema   Territory: __________   Term: __________', 'Sync (the song) from the publisher: ____________________   Master (the recording) from the label: ____________________', 'Fee: ____________________'],
    }[r.type] || [];
    const signers = r.type === 'extras' ? h('table', { class: 'report pf-table' }, h('thead', {}, h('tr', {}, ['Name', 'Email / phone', 'Signature', 'Date'].map((t) => h('th', {}, t)))), h('tbody', {}, Array.from({ length: 14 }, () => h('tr', {}, h('td', {}, ' '), h('td', {}), h('td', {}), h('td', {}))))) : h('div', { class: 'pf-two' }, h('div', {}, h('b', {}, r.type === 'location' ? 'Owner / manager' : r.type === 'music' ? 'Rights holder' : r.type === 'permit' ? 'Authority' : r.who), sign()), h('div', {}, h('b', {}, 'For the production'), sign()));
    printNodes('print-pp print-form', [h('div', { class: 'pf-kicker' }, title), h('h1', {}, r.form), ...body.map((t) => h('p', {}, t)), h('div', { class: 'pf-space' }), signers, h('p', { class: 'pf-note' }, 'A simple starting point made with Scriptdesk, not legal advice. Check what your country, fund, union or insurer asks for.')], { title: r.form + ' - ' + r.who });
  }
})();
