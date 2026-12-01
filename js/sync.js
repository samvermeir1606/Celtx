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
  const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'image/avif': 'avif' };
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
    if (ref && ref.__status) return { empty: true, files: new Map(), folders: [] };
    const commit = await gh(c, '/git/commits/' + ref.object.sha);
    const tree = await gh(c, '/git/trees/' + commit.tree.sha + '?recursive=1');
    const files = new Map();
    const folders = new Set();
    for (const t of tree.tree) {
      if (t.type !== 'blob') continue;
      const m = t.path.match(/^(.+)\/project\.json$/);
      if (m && !m[1].includes('/')) folders.add(m[1]);
      if (folder && t.path.startsWith(folder + '/')) files.set(t.path, t.sha);
    }
    return { head: ref.object.sha, treeSha: commit.tree.sha, files, folders: [...folders].sort(), truncated: !!tree.truncated, date: commit.committer && commit.committer.date };
  }

  // ---------- project <-> files ----------
  async function toFiles(p, folder) {
    const images = new Map(); // name -> base64
    const swap = (k, v) => {
      if (typeof v === 'string' && v.length > 40 && v.startsWith('data:image/')) {
        const m = v.match(/^data:(image\/[\w+.-]+);base64,(.*)$/s);
        if (m) { const name = hashStr(v) + '.' + (EXT[m[1]] || 'img'); if (!images.has(name)) images.set(name, m[2]); return ASSET + name; }
      }
      return v;
    };
    const files = new Map(); // path -> bytes
    const text = (path, s) => files.set(folder + '/' + path, enc.encode(s));
    const used = new Set();
    const order = p.documents.map((d) => {
      let file = slug(d.name) + '-' + String(d.id).slice(-6) + '.json';
      while (used.has(file)) file = slug(d.name) + '-' + SD.uid().slice(-6) + '.json';
      used.add(file);
      text('documents/' + file, JSON.stringify(d, swap, 1));
      return { id: d.id, file };
    });
    const rest = Object.assign({}, p, { documents: order });
    delete rest.sync;
    text('project.json', JSON.stringify({ app: 'scriptdesk-synced', version: 1, project: rest }, swap, 1));
    for (const [name, b64] of images) files.set(folder + '/images/' + name, b64ToBytes(b64));
    // readable copies for browsing the repo
    for (const d of p.documents) {
      try {
        if (d.kind === 'script' && SD.Fountain) text('readable/' + slug(d.name) + '.fountain', SD.Fountain.export(d));
        if (d.kind === 'note' && SD.htmlToMarkdown) text('readable/' + slug(d.name) + '.md', SD.htmlToMarkdown(d.html || ''));
      } catch (e) { /* a readable copy is a bonus */ }
    }
    text('README.md', '# ' + (p.title || 'Untitled') + '\n\nA Scriptdesk project. Open it in Scriptdesk with **☁ → Open a project from GitHub**.\n\nThe `readable` folder has Fountain and Markdown copies of the scripts and notes; Scriptdesk itself reads `project.json`, `documents` and `images`.\n');
    return files;
  }

  async function fromRemote(c, rs, folder, local) {
    const want = [...rs.files.entries()].filter(([path]) => path === folder + '/project.json' || path.startsWith(folder + '/documents/') || path.startsWith(folder + '/images/'));
    // pictures we already have don't need downloading again
    const have = new Map();
    if (local) JSON.stringify(local, (k, v) => { if (typeof v === 'string' && v.startsWith('data:image/') && v.length > 40) { const m = v.match(/^data:(image\/[\w+.-]+);base64,/); if (m) have.set(hashStr(v) + '.' + (EXT[m[1]] || 'img'), v); } return v; });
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
    if (!blobs.has('project.json')) throw new GHError('There is no Scriptdesk project in “' + folder + '”.', 404);
    const top = JSON.parse(blobs.get('project.json'), revive);
    const p = top.project || top;
    p.documents = (p.documents || []).map((x) => { const t = blobs.get('documents/' + x.file); return t ? JSON.parse(t, revive) : null; }).filter(Boolean);
    return p;
  }

  // ---------- push & pull ----------
  async function push(p, folder, { force } = {}) {
    const c = creds();
    if (!c) throw new GHError('Connect this device to GitHub first.', 0);
    let rs = await remoteState(c, folder);
    const rec = ls.get(recKey(c, folder));
    if (!force && rs.files.size) {
      const remoteHash = folderHash(rs.files);
      if (!rec) return { conflict: 'exists' };
      if (rec.folderHash !== remoteHash) return { conflict: 'changed', date: rs.date };
    }
    if (rs.empty) {
      // an empty repository has no branch yet: the first file creates it
      await gh(c, '/contents/.scriptdesk', { method: 'PUT', body: { message: 'Start Scriptdesk sync', content: btoa('Projects written in Scriptdesk, one per folder.\n'), branch: c.branch || 'main' } });
      rs = await remoteState(c, folder);
    }
    const files = await toFiles(p, folder);
    const shas = new Map();
    const changed = [];
    await pool([...files.entries()], 8, async ([path, bytes]) => { const sha = await gitSha(bytes); shas.set(path, sha); if (rs.files.get(path) !== sha) changed.push(path); });
    const removed = [...rs.files.keys()].filter((path) => !files.has(path));
    const newHash = folderHash(shas);
    if (!changed.length && !removed.length) {
      ls.set(recKey(c, folder), { commit: rs.head, folderHash: newHash, modified: p.modified, at: new Date().toISOString() });
      return { upToDate: true };
    }
    let sent = 0;
    const entries = await pool(changed, 4, async (path) => {
      const b = await gh(c, '/git/blobs', { method: 'POST', body: { content: bytesToB64(files.get(path)), encoding: 'base64' } });
      sent++;
      if (SD.sync.onProgress) SD.sync.onProgress(sent, changed.length);
      return { path, mode: '100644', type: 'blob', sha: b.sha };
    });
    for (const path of removed) entries.push({ path, mode: '100644', type: 'blob', sha: null });
    const tree = await gh(c, '/git/trees', { method: 'POST', body: { base_tree: rs.treeSha, tree: entries } });
    const commit = await gh(c, '/git/commits', { method: 'POST', body: { message: `${p.title || 'Untitled'}: ${changed.length} file${changed.length === 1 ? '' : 's'} changed${removed.length ? ', ' + removed.length + ' removed' : ''} (Scriptdesk)`, tree: tree.sha, parents: [rs.head] } });
    const upd = await gh(c, '/git/refs/heads/' + encodeURIComponent(c.branch || 'main'), { method: 'PATCH', body: { sha: commit.sha, force: false }, ok: [422] });
    if (upd && upd.__status === 422) return { conflict: 'changed' };
    ls.set(recKey(c, folder), { commit: commit.sha, folderHash: newHash, modified: p.modified, at: new Date().toISOString() });
    return { commit: commit.sha, changed: changed.length, removed: removed.length };
  }

  async function pull(folder, local) {
    const c = creds();
    if (!c) throw new GHError('Connect this device to GitHub first.', 0);
    const rs = await remoteState(c, folder);
    if (!rs.files.has(folder + '/project.json')) throw new GHError('There is no Scriptdesk project in “' + folder + '” on GitHub yet. Push it from the device that has it.', 404);
    const p = await fromRemote(c, rs, folder, local);
    ls.set(recKey(c, folder), { commit: rs.head, folderHash: folderHash(rs.files), modified: null, at: new Date().toISOString() });
    return p;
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
    push, pull, check, slug,
    onProgress: null,
  };
})();
