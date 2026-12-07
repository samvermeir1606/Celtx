/* Scriptdesk — sync a project with a (private) GitHub repository.
   Every project is a folder in the repo:
     <folder>/project.json            the project, without its documents
     <folder>/documents/<name>.json   one file per script, note, board…
     <folder>/images/<hash>.<ext>     every picture, stored once
     <folder>/readable/…              Fountain and Markdown copies to read on GitHub (ignored when pulling)
   Pushing makes one commit with only the files that changed. The token stays in this browser. */
(function () {
  'use strict';
  const SD = (window.SD = window.SD || {});
  const API = 'https://api.github.com';
  const KEY = 'scriptdesk.github';
  const REC = 'scriptdesk.sync.';
  const ASSET = 'sdasset:';

  const ls = {
    get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } },
  };
  const creds = () => ls.get(KEY);
  const recKey = (c, folder) => REC + c.repo.toLowerCase() + '@' + (c.branch || 'main') + ':' + folder;
  const enc = new TextEncoder(), dec = new TextDecoder();

  // ---------- small helpers ----------
  const ACCENTS = new RegExp('[' + String.fromCharCode(0x300) + '-' + String.fromCharCode(0x36f) + ']', 'g');
  const slug = (s) => String(s || 'untitled').normalize('NFKD').replace(ACCENTS, '').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').toLowerCase().slice(0, 50) || 'untitled';
  SD.syncSlug = slug;
  const hashStr = (str) => { // cyrb53: a quick name for a picture
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) { const ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
  };
  const b64ToBytes = (b64) => { const bin = atob(b64.replace(/\s+/g, '')); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };
  const bytesToB64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); };
  const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  // the id git gives a file: sha1("blob <size>\0<content>")
  async function gitSha(bytes) {
    const head = enc.encode('blob ' + bytes.length + String.fromCharCode(0));
    const all = new Uint8Array(head.length + bytes.length);
    all.set(head); all.set(bytes, head.length);
    return hex(await crypto.subtle.digest('SHA-1', all));
  }
  const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'image/avif': 'avif', 'audio/webm': 'weba', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/mpeg': 'mp3' };
  const MIME = Object.fromEntries(Object.entries(EXT).map(([m, e]) => [e, m]));
  const folderHash = (files) => hashStr([...files.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([p, s]) => p + ' ' + s).join(String.fromCharCode(10)));

  // ---------- the GitHub API ----------
  class GHError extends Error { constructor(msg, status) { super(msg); this.status = status; } }
  async function gh(c, path, opts = {}) {
    let res;
    try {
      res = await fetch(API + '/repos/' + c.repo + path, {
        method: opts.method || 'GET',
        headers: { Authorization: 'Bearer ' + c.token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
        body: opts.body ? JSON.stringify(opts.body) : undefined,
        cache: 'no-store',
      });
    } catch (e) { throw new GHError('Could not reach GitHub. Are you online?', 0); }
    if (res.status === 204) return null;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (opts.ok && opts.ok.includes(res.status)) return { __status: res.status, ...data };
      const msg = res.status === 401 ? 'GitHub did not accept the token. It may be wrong or expired.'
        : res.status === 403 ? 'The token is not allowed to do this. Give it “Contents: Read and write” for this repository.' + (data.message ? ' (' + data.message + ')' : '')
          : res.status === 404 ? 'Repository not found. Check the name (owner/repo) and that the token can see it.'
            : (data.message || 'GitHub said no (' + res.status + ').');
      throw new GHError(msg, res.status);
    }
    return data;
  }
  // in parallel, a few at a time
  async function pool(items, n, fn) {
    const out = new Array(items.length);
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } }));
    return out;
  }

  // the branch head, its tree, and the files in a folder
  async function remoteState(c, folder) {
    const branch = c.branch || 'main';
    const ref = await gh(c, '/git/ref/heads/' + encodeURIComponent(branch), { ok: [404, 409] });
    if (ref && ref.__status) return { empty: true, files: new Map(), folders: [], worlds: [] };
    const commit = await gh(c, '/git/commits/' + ref.object.sha);
    const tree = await gh(c, '/git/trees/' + commit.tree.sha + '?recursive=1');
    const files = new Map();
    const folders = new Set(), worlds = new Set();
    for (const t of tree.tree) {
      if (t.type !== 'blob') continue;
      const m = t.path.match(/^(.+)\/project\.json$/);
      if (m && !m[1].includes('/')) folders.add(m[1]);
      const mw = t.path.match(/^(worlds[/][^/]+)[/]world[.]json$/);
      if (mw) worlds.add(mw[1]);
      if (folder && t.path.startsWith(folder + '/')) files.set(t.path, t.sha);
    }
    return { head: ref.object.sha, treeSha: commit.tree.sha, files, folders: [...folders].sort(), worlds: [...worlds].sort(), truncated: !!tree.truncated, date: commit.committer && commit.committer.date };
  }

  // ---------- project (or world) <-> files ----------
  // Every document and every catalog item (or world page) is its own file, so two devices
  // that change different things can be merged without asking.
  const PROJECT = { main: 'project.json', app: 'scriptdesk-synced', key: 'project', lists: [{ key: 'documents', dir: 'documents' }, { key: 'catalog', dir: 'catalog' }] };
  const IDEAS = { main: 'ideabox.json', app: 'scriptdesk-ideas-synced', key: 'box', lists: [{ key: 'ideas', dir: 'items' }] };
  const WORLD = { main: 'world.json', app: 'scriptdesk-world-synced', key: 'world', lists: [{ key: 'pages', dir: 'pages' }] };
  const isRef = (x) => x && typeof x === 'object' && typeof x.file === 'string' && Object.keys(x).length <= 2;

  // -> { files: Map(path -> bytes), paths: { listKey: Map(id -> path) } }
  function toFiles(p, folder, spec) {
    const images = new Map(); // name -> base64
    const swap = (k, v) => {
      if (typeof v === 'string' && v.length > 40 && /^data:(image|audio)\//.test(v)) {
        const m = v.match(/^data:((?:image|audio)\/[\w+.-]+);base64,(.*)$/s);
        if (m) { const name = hashStr(v) + '.' + (EXT[m[1]] || 'img'); if (!images.has(name)) images.set(name, m[2]); return ASSET + name; }
      }
      return v;
    };
    const files = new Map();
    const text = (path, s) => files.set(folder + '/' + path, enc.encode(s));
    const rest = Object.assign({}, p);
    delete rest.sync;
    const paths = {};
    for (const L of spec.lists) {
      const used = new Set();
      paths[L.key] = new Map();
      rest[L.key] = (p[L.key] || []).map((d) => {
        let file = slug(d.name) + '-' + String(d.id).slice(-6) + '.json';
        while (used.has(file)) file = slug(d.name) + '-' + SD.uid().slice(-6) + '.json';
        used.add(file);
        text(L.dir + '/' + file, JSON.stringify(d, swap, 1));
        paths[L.key].set(d.id, folder + '/' + L.dir + '/' + file);
        return { id: d.id, file };
      });
    }
    text(spec.main, JSON.stringify({ app: spec.app, version: 2, [spec.key]: rest }, swap, 1));
    for (const [name, b64] of images) files.set(folder + '/images/' + name, b64ToBytes(b64));
    // readable copies for browsing the repo (never read back)
    if (spec === IDEAS) {
      text('README.md', '# Idea box' + String.fromCharCode(10, 10) + p.ideas.map((x) => '- ' + String(x.text || '').replace(/\s+/g, ' ')).join(String.fromCharCode(10)) + String.fromCharCode(10));
    } else if (spec === WORLD) {
      for (const pg of p.pages) {
        try {
          const info = SD.worldType(pg.type).fields.filter((f) => typeof pg.fields[f.key] === 'string' && pg.fields[f.key].trim()).map((f) => '**' + f.label + ':** ' + pg.fields[f.key]).join('\n\n');
          text('readable/' + slug(SD.worldType(pg.type).label) + '/' + slug(pg.name) + '.md', '# ' + (pg.name || 'Untitled') + '\n\n' + info + '\n\n' + (SD.htmlToMarkdown ? SD.htmlToMarkdown(pg.html || '') : pg.text));
        } catch (e) { /* a readable copy is a bonus */ }
      }
      text('README.md', '# ' + (p.title || 'Untitled world') + '\n\nA Scriptdesk world. Open it in Scriptdesk with **New → Worlds → From GitHub**. The `readable` folder has every page as Markdown.\n');
    } else {
      for (const d of p.documents) {
        try {
          if (d.kind === 'script' && SD.Fountain) text('readable/' + slug(d.name) + '.fountain', SD.Fountain.export(d));
          if (d.kind === 'note' && SD.htmlToMarkdown) text('readable/' + slug(d.name) + '.md', SD.htmlToMarkdown(d.html || ''));
        } catch (e) { /* a readable copy is a bonus */ }
      }
      text('README.md', '# ' + (p.title || 'Untitled') + '\n\nA Scriptdesk project. Open it in Scriptdesk with **☁ → Open a project from GitHub**.\n\nThe `readable` folder has Fountain and Markdown copies of the scripts and notes; Scriptdesk itself reads `project.json`, `documents`, `catalog` and `images`.\n');
    }
    return { files, paths };
  }
  async function shasOf(files) {
    const out = new Map();
    await pool([...files.entries()], 8, async ([path, bytes]) => out.set(path, await gitSha(bytes)));
    return out;
  }

  // read a project (or world) from GitHub: { obj, paths: { listKey: Map(id -> path) } }
  async function fromRemote(c, rs, folder, local, spec) {
    const isMine = (path) => path === folder + '/' + spec.main || path.startsWith(folder + '/images/') || spec.lists.some((L) => path.startsWith(folder + '/' + L.dir + '/'));
    const want = [...rs.files.entries()].filter(([path]) => isMine(path));
    // pictures this device already has are not downloaded again
    const have = new Map();
    if (local) JSON.stringify(local, (k, v) => { if (typeof v === 'string' && /^data:(image|audio)\//.test(v) && v.length > 40) { const m = v.match(/^data:((?:image|audio)\/[\w+.-]+);base64,/); if (m) have.set(hashStr(v) + '.' + (EXT[m[1]] || 'img'), v); } return v; });
    const blobs = new Map();
    let done = 0;
    await pool(want, 6, async ([path, sha]) => {
      const name = path.slice(folder.length + 1);
      if (name.startsWith('images/') && have.has(name.slice(7))) { blobs.set(name, have.get(name.slice(7))); return; }
      const b = await gh(c, '/git/blobs/' + sha);
      if (name.startsWith('images/')) { const ext = name.split('.').pop(); blobs.set(name, 'data:' + (MIME[ext] || 'image/jpeg') + ';base64,' + b.content.replace(/\s+/g, '')); }
      else blobs.set(name, dec.decode(b64ToBytes(b.content)));
      done++;
      if (SD.sync.onProgress) SD.sync.onProgress(done, want.length);
    });
    const revive = (k, v) => (typeof v === 'string' && v.startsWith(ASSET) ? blobs.get('images/' + v.slice(ASSET.length)) || '' : v);
    if (!blobs.has(spec.main)) throw new GHError('There is nothing from Scriptdesk in “' + folder + '”.', 404);
    const top = JSON.parse(blobs.get(spec.main), revive);
    const obj = top[spec.key] || top;
    const paths = {};
    for (const L of spec.lists) {
      paths[L.key] = new Map();
      const list = Array.isArray(obj[L.key]) ? obj[L.key] : [];
      // older pushes kept the catalog inside project.json
      if (list.length && !isRef(list[0])) continue;
      obj[L.key] = list.map((x) => { const t = blobs.get(L.dir + '/' + x.file); if (!t) return null; paths[L.key].set(x.id, folder + '/' + L.dir + '/' + x.file); return JSON.parse(t, revive); }).filter(Boolean);
    }
    return { obj, paths };
  }
  // the lists of ids -> paths in a project.json as it was at the last sync
  async function basePaths(c, folder, spec, baseFiles) {
    const sha = baseFiles && baseFiles[folder + '/' + spec.main];
    if (!sha) return null;
    const b = await gh(c, '/git/blobs/' + sha, { ok: [404] });
    if (!b || b.__status) return null;
    const top = JSON.parse(dec.decode(b64ToBytes(b.content)));
    const obj = top[spec.key] || top;
    const paths = {};
    for (const L of spec.lists) {
      paths[L.key] = new Map();
      const list = Array.isArray(obj[L.key]) ? obj[L.key] : [];
      for (const x of list) if (isRef(x)) paths[L.key].set(x.id, folder + '/' + L.dir + '/' + x.file);
    }
    const listKeys = new Set(spec.lists.map((L) => L.key));
    const fields = Object.fromEntries(Object.entries(obj).filter(([k]) => !listKeys.has(k)));
    return { paths, fields };
  }

  // ---------- merging two versions ----------
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  // project settings, title, folders, activity…: take what changed on each side
  function mergeFields(local, remote, base, listKeys) {
    const out = {};
    const keys = new Set([...Object.keys(local), ...Object.keys(remote)].filter((k) => !listKeys.has(k)));
    for (const k of keys) {
      const l = local[k], r = remote[k], b = base ? base[k] : undefined;
      if (same(l, r)) out[k] = l;
      else if (base && same(l, b)) out[k] = r;
      else if (base && same(r, b)) out[k] = l;
      else if (Array.isArray(l) && Array.isArray(r) && [...l, ...r].every((x) => x && typeof x === 'object' && 'id' in x)) {
        // lists of things with ids (folders, canon facts, the activity log): keep both sides
        const key = (x) => x.id + '|' + (x.from || '');
        const m = new Map(r.map((x) => [key(x), x]));
        for (const x of l) m.set(key(x), x);
        out[k] = [...m.values()];
        if (k === 'activity') out[k].sort((a, b2) => (b2.t || '').localeCompare(a.t || ''));
      } else if (l && r && typeof l === 'object' && typeof r === 'object' && !Array.isArray(l)) out[k] = mergeFields(l, r, b && typeof b === 'object' ? b : null, new Set());
      else out[k] = l !== undefined ? l : r;
    }
    return out;
  }
  // per list (documents, catalog, pages): which version of each thing to keep
  function mergeList(key, local, remote, lp, rp, bp, lsha, rsha, bsha) {
    const L = new Map((local[key] || []).map((x) => [x.id, x]));
    const R = new Map((remote[key] || []).map((x) => [x.id, x]));
    const out = new Map();
    const conflicts = [];
    let fromRemote = 0;
    const ids = new Set([...L.keys(), ...R.keys(), ...(bp ? bp.keys() : [])]);
    for (const id of ids) {
      const l = L.get(id), r = R.get(id);
      const ls = l ? lsha.get(lp.get(id)) : null, rs = r ? rsha.get(rp.get(id)) : null, bs = bp && bp.has(id) ? bsha[bp.get(id)] : null;
      if (l && r) {
        if (ls === rs || same(l, r)) out.set(id, l);
        else if (bs && ls === bs) { out.set(id, r); fromRemote++; }
        else if (bs && rs === bs) out.set(id, l);
        else { out.set(id, l); conflicts.push({ key, id, local: l, remote: r }); }
      } else if (l) {
        // gone on the other device: delete here too, unless it changed here since
        if (bs && ls === bs) { fromRemote++; continue; }
        out.set(id, l);
      } else if (r) {
        if (bs && rs === bs) continue; // deleted here, untouched there
        out.set(id, r); fromRemote++;
      }
    }
    // keep this device's order, and put new things from the other device after their neighbour there
    const order = (local[key] || []).map((x) => x.id).filter((id) => out.has(id));
    const rorder = (remote[key] || []).map((x) => x.id);
    rorder.forEach((id, i) => {
      if (!out.has(id) || order.includes(id)) return;
      const prev = rorder.slice(0, i).reverse().find((x) => order.includes(x));
      order.splice(prev ? order.indexOf(prev) + 1 : order.length, 0, id);
    });
    return { list: order.map((id) => out.get(id)), conflicts, fromRemote };
  }
  // merge this device's version with GitHub's: { obj, conflicts resolved, fromRemote }
  async function merge(c, rs, folder, local, spec, rec, resolve) {
    const remote = await fromRemote(c, rs, folder, local, spec);
    const base = await basePaths(c, folder, spec, rec && rec.files);
    const mine = toFiles(local, folder, spec);
    const lsha = await shasOf(mine.files);
    const listKeys = new Set(spec.lists.map((L) => L.key));
    const fields = mergeFields(local, remote.obj, base && base.fields, listKeys);
    let fromRemoteN = 0;
    const all = [];
    const lists = {};
    for (const L of spec.lists) {
      // an older push with the list inside project.json: compare the items themselves
      const rp = remote.paths[L.key].size || !(remote.obj[L.key] || []).length ? remote.paths[L.key] : new Map();
      const r = mergeList(L.key, local, remote.obj, mine.paths[L.key], rp, base && base.paths[L.key], lsha, rs.files, (rec && rec.files) || {});
      lists[L.key] = r.list;
      all.push(...r.conflicts);
      fromRemoteN += r.fromRemote;
    }
    if (all.length) {
      const choice = resolve ? await resolve(all) : null;
      if (!choice) return null; // cancelled
      for (const cf of all) {
        const how = choice[cf.id] || 'both';
        const list = lists[cf.key];
        const i = list.findIndex((x) => x.id === cf.id);
        if (how === 'theirs') { list[i] = cf.remote; fromRemoteN++; }
        else if (how === 'both') {
          const copy = JSON.parse(JSON.stringify(cf.remote));
          copy.id = SD.uid();
          copy.name = (copy.name || 'Untitled') + ' (other device)';
          list.splice(i + 1, 0, copy);
          fromRemoteN++;
        }
      }
    }
    const obj = Object.assign(fields, lists);
    return { obj, fromRemote: fromRemoteN || !same(fields, Object.fromEntries(Object.entries(local).filter(([k]) => !listKeys.has(k)))), conflicts: all.length };
  }

  // ---------- push & pull ----------
  async function writeCommit(c, rs, folder, obj, spec, title) {
    const { files } = toFiles(obj, folder, spec);
    const shas = await shasOf(files);
    const changed = [...files.keys()].filter((path) => rs.files.get(path) !== shas.get(path));
    const removed = [...rs.files.keys()].filter((path) => !files.has(path));
    if (!changed.length && !removed.length) return { upToDate: true, head: rs.head, shas };
    let sent = 0;
    const entries = await pool(changed, 4, async (path) => {
      const b = await gh(c, '/git/blobs', { method: 'POST', body: { content: bytesToB64(files.get(path)), encoding: 'base64' } });
      sent++;
      if (SD.sync.onProgress) SD.sync.onProgress(sent, changed.length);
      return { path, mode: '100644', type: 'blob', sha: b.sha };
    });
    for (const path of removed) entries.push({ path, mode: '100644', type: 'blob', sha: null });
    const tree = await gh(c, '/git/trees', { method: 'POST', body: { base_tree: rs.treeSha, tree: entries } });
    const commit = await gh(c, '/git/commits', { method: 'POST', body: { message: `${title || 'Untitled'}: ${changed.length} file${changed.length === 1 ? '' : 's'} changed${removed.length ? ', ' + removed.length + ' removed' : ''} (Scriptdesk)`, tree: tree.sha, parents: [rs.head] } });
    const upd = await gh(c, '/git/refs/heads/' + encodeURIComponent(c.branch || 'main'), { method: 'PATCH', body: { sha: commit.sha, force: false }, ok: [422] });
    if (upd && upd.__status === 422) return { raced: true };
    return { head: commit.sha, shas, changed: changed.length, removed: removed.length };
  }
  const remember = (c, folder, shas, modified, head) => ls.set(recKey(c, folder), { commit: head, folderHash: folderHash(shas), files: Object.fromEntries(shas), modified, at: new Date().toISOString() });

  // push this version; if GitHub changed since the last sync, merge first.
  // -> { changed, removed } | { upToDate } | { conflict: 'exists' } | { merged: obj, changed… } | null (cancelled)
  async function push(p, folder, { force, world, ideas, resolve } = {}) {
    const spec = ideas ? IDEAS : world ? WORLD : PROJECT;
    const c = creds();
    if (!c) throw new GHError('Connect this device to GitHub first.', 0);
    for (let attempt = 0; attempt < 3; attempt++) {
      let rs = await remoteState(c, folder);
      const rec = ls.get(recKey(c, folder));
      let obj = p, merged = null;
      if (!force && rs.files.size) {
        const remoteHash = folderHash(rs.files);
        if (!rec) return { conflict: 'exists' };
        if (rec.folderHash !== remoteHash) {
          if (!rec.files) return { conflict: 'changed', date: rs.date }; // synced before merging existed
          const m = await merge(c, rs, folder, p, spec, rec, resolve);
          if (!m) return null;
          obj = merged = m.obj;
        }
      }
      if (rs.empty) {
        // an empty repository has no branch yet: the first file creates it
        await gh(c, '/contents/.scriptdesk', { method: 'PUT', body: { message: 'Start Scriptdesk sync', content: btoa('Projects written in Scriptdesk, one per folder.\n'), branch: c.branch || 'main' } });
        rs = await remoteState(c, folder);
      }
      const r = await writeCommit(c, rs, folder, obj, spec, obj.title);
      if (r.raced) continue; // someone pushed in the meantime: merge again
      remember(c, folder, r.shas, obj.modified, r.head);
      return Object.assign(r, merged ? { merged } : {});
    }
    return { conflict: 'changed' };
  }

  // get GitHub's version; with changes on this device too, merge them. -> { obj, merged } | null (cancelled)
  async function pull(folder, local, { world, ideas, resolve } = {}) {
    const spec = ideas ? IDEAS : world ? WORLD : PROJECT;
    const c = creds();
    if (!c) throw new GHError('Connect this device to GitHub first.', 0);
    const rs = await remoteState(c, folder);
    if (!rs.files.has(folder + '/' + spec.main)) throw new GHError('There is nothing in “' + folder + '” on GitHub yet. Push it from the device that has it.', 404);
    const rec = ls.get(recKey(c, folder));
    const localChanged = local && rec && rec.files && rec.modified !== local.modified;
    if (localChanged) {
      const m = await merge(c, rs, folder, local, spec, rec, resolve);
      if (!m) return null;
      // this device now has GitHub's version plus its own changes: it still needs a push
      ls.set(recKey(c, folder), { commit: rs.head, folderHash: folderHash(rs.files), files: Object.fromEntries(rs.files), modified: null, at: new Date().toISOString() });
      return { obj: m.obj, merged: true };
    }
    const r = await fromRemote(c, rs, folder, local, spec);
    ls.set(recKey(c, folder), { commit: rs.head, folderHash: folderHash(rs.files), files: Object.fromEntries(rs.files), modified: null, at: new Date().toISOString() });
    return { obj: r.obj, merged: false };
  }

  // has GitHub changed since this device last synced? { changed, localChanges, never }
  async function check(p, folder) {
    const c = creds();
    if (!c) return null;
    const rec = ls.get(recKey(c, folder));
    const rs = await remoteState(c, folder);
    const remoteHash = rs.files.size ? folderHash(rs.files) : null;
    return { never: !rec, remoteExists: !!rs.files.size, changed: !!rec && !!remoteHash && rec.folderHash !== remoteHash, localChanges: !rec || rec.modified !== p.modified, date: rs.date };
  }

  SD.sync = {
    creds,
    setCreds: (c) => (c ? ls.set(KEY, c) : ls.del(KEY)),
    record: (folder) => { const c = creds(); return c ? ls.get(recKey(c, folder)) : null; },
    markSynced: (folder, p) => { const c = creds(); if (!c) return; const r = ls.get(recKey(c, folder)); if (r) { r.modified = p.modified; ls.set(recKey(c, folder), r); } },
    test: async (c) => { const r = await fetch(API + '/repos/' + c.repo, { headers: { Authorization: 'Bearer ' + c.token, Accept: 'application/vnd.github+json' }, cache: 'no-store' }); const d = await r.json().catch(() => ({})); if (!r.ok) throw new GHError(r.status === 401 ? 'GitHub did not accept the token.' : r.status === 404 ? 'Repository not found, or the token cannot see it.' : d.message || 'Error ' + r.status, r.status); return d; },
    folders: async () => (await remoteState(creds(), null)).folders,
    listAll: async () => { const r = await remoteState(creds(), null); return { projects: r.folders, worlds: r.worlds }; },
    push, pull, check, slug,
    onProgress: null,
  };
})();
