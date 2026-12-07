/* Scriptdesk — shots: everything that helps plan, frame and shoot the storyboard.
   Coverage templates, the frame composer, the lined script, the phone viewfinder, on-set mode with takes,
   the animatic with voices, a guide track and video export, game cutscenes, and the 180° check. */
(function () {
  'use strict';
  const SD = (window.SD = window.SD || {});
  const U = () => SD.ui;
  const S = (SD.shots = {});

  // ---------------------------------------------------------------------
  // shot sizes: how many head-heights of a person fill the frame height
  // ---------------------------------------------------------------------
  S.HEADS = { ECU: 0.7, CU: 1.4, MCU: 2.3, MS: 3.6, MWS: 5.8, FS: 9.5, WS: 18, VWS: 36, EWS: 90, EST: 60, AER: 120, '2S': 4.2, OTS: 2.8, POV: 3.6, INS: 1.2 };
  const SIZE_ORDER = ['ECU', 'CU', 'MCU', 'MS', 'MWS', 'FS', 'WS', 'VWS', 'EWS'];
  S.sizeFromHeads = (heads) => {
    for (let i = 0; i < SIZE_ORDER.length - 1; i++) {
      const a = S.HEADS[SIZE_ORDER[i]], b = S.HEADS[SIZE_ORDER[i + 1]];
      if (heads <= Math.sqrt(a * b)) return SIZE_ORDER[i];
    }
    return 'EWS';
  };
  // the focal length in a lens text such as "35mm", "50 mm" or "85"
  S.focal = (lens) => { const m = String(lens || '').match(/(\d+(?:\.\d+)?)/); return m ? +m[1] : null; };
  const HEAD_M = 0.23; // a head is about 23 cm
  const SENSOR = { w: 24.9, h: 14.0 }; // Super 35, 16:9

  // a shot's dialogue, from its sound field: "NAME: line" per line
  S.dialogueOf = (shot) => String(shot.audio || '').split(/\n+/).map((l) => {
    const m = l.trim().match(/^([A-ZÀ-Þ0-9][A-ZÀ-Þ0-9 .'’()-]{1,40}):\s*(.+)$/);
    return m ? { who: m[1].replace(/\s*\(.*\)\s*$/, '').trim(), line: m[2].replace(/^[“"]|[”"]$/g, '').trim() } : null;
  }).filter(Boolean);

  // ---------------------------------------------------------------------
  // scene helpers
  // ---------------------------------------------------------------------
  // the people who speak in a scene, in order of their first line
  S.sceneSpeakers = (script, sceneId) => {
    const scene = script && SD.getScenes(script).find((s) => s.id === sceneId);
    if (!scene) return [];
    const out = [];
    for (let i = scene.start + 1; i < scene.end; i++) {
      const e = script.elements[i];
      if (e.type === 'character') { const n = SD.charName(e.text); if (n && !out.includes(n)) out.push(n); }
    }
    return out;
  };
  // the elements of a scene a shot can cover (no heading)
  S.sceneLines = (script, sceneId) => {
    const scene = script && SD.getScenes(script).find((s) => s.id === sceneId);
    return scene ? script.elements.slice(scene.start + 1, scene.end).filter((e) => String(e.text || '').trim()) : [];
  };
  const sceneSeconds = (script, sceneId) => {
    const scene = script && SD.getScenes(script).find((s) => s.id === sceneId);
    return scene ? Math.max(5, Math.round((scene.lines / 55) * 60)) : 0;
  };

  // ---------------------------------------------------------------------
  // 1. coverage templates
  // ---------------------------------------------------------------------
  const sh = (o) => Object.assign({ angle: 'Eye level' }, o);
  S.COVERAGE = [
    { key: 'dialogue2', label: 'Dialogue — two people', help: 'Master, over-the-shoulders and singles', need: 2,
      make: ([A, B]) => [
        sh({ shotType: 'WS', caption: `Master: ${A} and ${B}, the whole scene`, lens: '24mm', gear: 'Tripod', setup: '1', whole: true }),
        sh({ shotType: 'OTS', caption: `Over ${B}’s shoulder onto ${A}`, lens: '50mm', gear: 'Tripod', setup: '2', whole: true }),
        sh({ shotType: 'MCU', caption: `${A}, single`, lens: '85mm', gear: 'Tripod', setup: '2', whole: true }),
        sh({ shotType: 'OTS', caption: `Over ${A}’s shoulder onto ${B}`, lens: '50mm', gear: 'Tripod', setup: '3', whole: true }),
        sh({ shotType: 'MCU', caption: `${B}, single`, lens: '85mm', gear: 'Tripod', setup: '3', whole: true }),
        sh({ shotType: 'INS', caption: 'Insert: a detail that matters (hands, an object)', lens: '100mm', gear: 'Tripod', setup: '4' }),
      ] },
    { key: 'group', label: 'Group scene — three or more', help: 'Master, a two-shot and a single for each', need: 3,
      make: (names) => [
        sh({ shotType: 'WS', caption: `Master: ${names.join(', ')}, the whole scene`, lens: '24mm', gear: 'Tripod', setup: '1', whole: true }),
        sh({ shotType: 'WS', caption: 'Reverse wide from the other side of the room', lens: '28mm', gear: 'Tripod', setup: '2', whole: true }),
        sh({ shotType: '2S', caption: `${names[0]} and ${names[1]}`, lens: '35mm', gear: 'Tripod', setup: '3', whole: true }),
        ...names.slice(0, 5).map((n, i) => sh({ shotType: 'MCU', caption: `${n}, single`, lens: '85mm', gear: 'Tripod', setup: String(4 + i), whole: true })),
      ] },
    { key: 'alone', label: 'One person', help: 'From wide to the eyes, plus their hands', need: 1,
      make: ([A]) => [
        sh({ shotType: 'WS', caption: `${A} alone in the space`, lens: '24mm', gear: 'Tripod', setup: '1', whole: true }),
        sh({ shotType: 'MS', caption: `${A}`, lens: '50mm', gear: 'Tripod', setup: '2', whole: true }),
        sh({ shotType: 'CU', caption: `${A}, close`, lens: '85mm', gear: 'Tripod', setup: '2', whole: true }),
        sh({ shotType: 'ECU', caption: `${A}’s eyes`, lens: '100mm', gear: 'Tripod', setup: '2' }),
        sh({ shotType: 'INS', caption: `${A}’s hands`, lens: '100mm', gear: 'Tripod', setup: '3' }),
      ] },
    { key: 'walk', label: 'Walk and talk', help: 'Moving with them, in front and behind', need: 2,
      make: ([A, B]) => [
        sh({ shotType: 'WS', caption: `${A} and ${B} walk into frame and away`, lens: '35mm', gear: 'Tripod', setup: '1', move: 'Pan' }),
        sh({ shotType: '2S', caption: `Leading them: ${A} and ${B} walk towards the camera`, lens: '35mm', gear: 'Gimbal', setup: '2', move: 'Tracking', whole: true }),
        sh({ shotType: 'MS', caption: `${A}, walking`, lens: '50mm', gear: 'Gimbal', setup: '3', move: 'Tracking', whole: true }),
        sh({ shotType: 'MS', caption: `${B}, walking`, lens: '50mm', gear: 'Gimbal', setup: '4', move: 'Tracking', whole: true }),
        sh({ shotType: 'OTS', caption: `Following behind ${A}, onto where they are going`, lens: '35mm', gear: 'Gimbal', setup: '5', move: 'Tracking' }),
      ] },
    { key: 'phone', label: 'Phone call', help: 'Both ends of the call and the phone itself', need: 2,
      make: ([A, B]) => [
        sh({ shotType: 'WS', caption: `${A} alone with the phone`, lens: '28mm', gear: 'Tripod', setup: '1' }),
        sh({ shotType: 'MCU', caption: `${A} on the phone`, lens: '85mm', gear: 'Tripod', setup: '2', whole: true }),
        sh({ shotType: 'MCU', caption: `${B} on the phone (the other location)`, lens: '85mm', gear: 'Tripod', setup: '3', whole: true, notes: 'Other location: shoot on its own day' }),
        sh({ shotType: 'INS', caption: 'Insert: the phone screen', lens: '100mm', gear: 'Tripod', setup: '4' }),
      ] },
    { key: 'action', label: 'Action / chase', help: 'Geography first, then fast close shots', need: 1,
      make: ([A, B]) => [
        sh({ shotType: 'EST', caption: 'Wide: where everything is (the geography)', lens: '18mm', gear: 'Drone', setup: '1' }),
        sh({ shotType: 'MS', caption: `${A} running`, lens: '35mm', gear: 'Handheld', setup: '2', move: 'Tracking' }),
        sh({ shotType: 'POV', caption: `${A}’s point of view`, lens: '24mm', gear: 'Handheld', setup: '3', move: 'Handheld' }),
        sh({ shotType: 'INS', caption: 'Insert: feet, hands, the thing that falls', lens: '50mm', gear: 'Handheld', setup: '4' }),
        sh({ shotType: 'WS', caption: B ? `${B} closing in` : 'The danger closing in', lens: '50mm', gear: 'Tripod', setup: '5' }),
        sh({ shotType: 'CU', caption: `${A}, reaction`, lens: '50mm', gear: 'Handheld', setup: '6', move: 'Handheld' }),
      ] },
    { key: 'arrive', label: 'Arrival', help: 'Establish the place, then the person entering', need: 1,
      make: ([A]) => [
        sh({ shotType: 'EST', caption: 'Establishing: the outside of the place', lens: '24mm', gear: 'Tripod', setup: '1' }),
        sh({ shotType: 'WS', caption: `${A} comes in`, lens: '28mm', gear: 'Tripod', setup: '2' }),
        sh({ shotType: 'POV', caption: `What ${A} sees`, lens: '35mm', gear: 'Handheld', setup: '3', move: 'Pan' }),
        sh({ shotType: 'MCU', caption: `${A} takes it in`, lens: '85mm', gear: 'Tripod', setup: '4' }),
      ] },
    { key: 'reveal', label: 'Discovery / reveal', help: 'Notice, look, the thing, reaction', need: 1,
      make: ([A]) => [
        sh({ shotType: 'MS', caption: `${A} notices something`, lens: '50mm', gear: 'Tripod', setup: '1' }),
        sh({ shotType: 'POV', caption: `${A}’s point of view, moving closer`, lens: '35mm', gear: 'Slider', setup: '2', move: 'Dolly in' }),
        sh({ shotType: 'INS', caption: 'Insert: what they found', lens: '100mm', gear: 'Tripod', setup: '3' }),
        sh({ shotType: 'CU', caption: `${A}, reaction`, lens: '85mm', gear: 'Tripod', setup: '1' }),
      ] },
  ];
  // shots for a template; whole-scene shots cover every line of the scene
  S.coverageShots = (tpl, names, script, sceneId) => {
    const want = Math.max(tpl.need, 1);
    const n = names.slice();
    while (n.length < want) n.push(n.length ? 'CHARACTER ' + String.fromCharCode(65 + n.length) : 'CHARACTER A');
    const lines = S.sceneLines(script, sceneId);
    const secs = sceneSeconds(script, sceneId);
    return tpl.make(n).map((x) => {
      const o = Object.assign({}, x);
      const whole = o.whole; delete o.whole;
      if (whole && lines.length) o.covers = { from: lines[0].id, to: lines[lines.length - 1].id };
      o.duration = whole && secs ? secs : o.shotType === 'INS' || o.shotType === 'POV' ? 2 : 4;
      return SD.newShot(o);
    });
  };

  // shots drafted from a branching story scene (screenplay-ish text)
  S.draftFromText = (text) => {
    const blocks = String(text || '').split(/\n\s*\n/).map((b) => b.split('\n').map((l) => l.trim()).filter(Boolean)).filter((b) => b.length);
    const shots = [];
    let last = null;
    for (const b of blocks) {
      const first = b[0];
      if (/^(INT|EXT|INT\.?\/EXT)[. ]/i.test(first)) { shots.push(SD.newShot({ caption: 'Establishing: ' + first, shotType: 'EST', duration: 3 })); last = null; continue; }
      const isName = /^[A-ZÀ-Þ0-9 .'’-]{2,30}$/.test(first) && /[A-Z]/.test(first) && b.length > 1;
      if (isName) {
        const who = first.replace(/\s*\(.*\)\s*$/, '').trim();
        const line = b.slice(1).filter((l) => !/^\(.*\)$/.test(l)).join(' ');
        if (who !== last) shots.push(SD.newShot({ caption: who + (line ? ': “' + line + '”' : ''), shotType: 'MCU', audio: line ? who + ': ' + line : '', duration: Math.max(2, Math.round(line.split(/\s+/).length / 2.6)) }));
        else { const s = shots[shots.length - 1]; s.audio += '\n' + who + ': ' + line; s.duration += Math.round(line.split(/\s+/).length / 2.6); }
        last = who;
      } else {
        shots.push(SD.newShot({ caption: b.join(' '), shotType: shots.length ? '' : 'WS', duration: 3 }));
        last = null;
      }
    }
    return shots;
  };

  // ---------------------------------------------------------------------
  // 2. the frame composer: posable figures in a frame, for people who can't draw
  // ---------------------------------------------------------------------
  const PALETTE = ['#2f6fd6', '#d64541', '#2f9e66', '#8e44ad', '#e8a33d', '#4b5563'];
  const frameSize = (ratio) => (ratio >= 1 ? { W: 1600, H: Math.round(1600 / ratio) } : { W: Math.round(1600 * ratio), H: 1600 });
  const FIG = () => SD.figures;

  // a starting composition for a shot size and the people in it
  S.defaultCompose = (size, names) => {
    size = size || 'MS';
    const heads = S.HEADS[size] || 3.6;
    const hh = 1 / heads; // head height, as a part of the frame height
    const wide = heads > 8;
    const items = [];
    const P = (name, x, face, extra) => items.push(Object.assign({ id: SD.uid(), kind: 'person', name, x, face, h: hh, y: wide ? 0.86 - 8 * hh : 0.1, color: PALETTE[items.length % PALETTE.length], expr: 'neutral' }, extra || {}));
    const [A, B] = names;
    if (size === 'INS') items.push({ id: SD.uid(), kind: 'box', name: 'detail', x: 0.5, y: 0.5, w: 0.34, hgt: 0.4, color: '#c9a77c' });
    else if (size === 'POV') { if (B || A) P(B || A, 0.5, 'front', { h: hh * 0.8, y: 0.2 }); }
    else if (size === 'OTS') {
      P(A || 'A', 0.66, 'left', { y: 0.16 });
      P(B || 'B', 0.16, 'back', { h: hh * 1.5, y: 0.12 });
    } else if (size === '2S' || (names.length >= 2 && ['MS', 'MWS', 'FS', 'WS', 'VWS', 'EWS'].includes(size))) {
      P(A || 'A', 0.36, 'right');
      P(B || 'B', 0.64, 'left');
      names.slice(2, 4).forEach((n, i) => P(n, 0.2 + i * 0.6, 'front', { h: hh * 0.9 }));
    } else P(A || 'A', 0.6, names.length ? 'left' : 'front');
    if (size === 'ECU') items.forEach((p) => { p.h = 1.5; p.y = -0.45; p.x = 0.5; p.face = 'front'; });
    for (const p of items) if (p.kind === 'person') p.pose = FIG().preset('stand', p.face);
    return { size, items, horizon: 0.5, grid: true };
  };

  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function personSVG(p, W, H, sel, labels, hr) {
    const r = FIG().render(p, W, H, { handles: sel, id: esc(p.id), hr });
    const c = p.color || '#2f6fd6';
    const fs = Math.max(22, Math.min(44, p.h * H * 0.32));
    const label = labels && p.name ? `<text x="${r.top[0]}" y="${Math.max(28, r.top[1] - 12)}" text-anchor="middle" font-family="system-ui,sans-serif" font-weight="700" font-size="${fs}" fill="${c}" stroke="#fff" stroke-width="5" paint-order="stroke">${esc(p.name)}</text>` : '';
    const [x0, y0, x1, y1] = r.box;
    const ring = sel ? `<rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" fill="none" stroke="#0d74ce" stroke-width="4" stroke-dasharray="12 8"/>` : '';
    return { body: `<g data-item="${esc(p.id)}" style="cursor:move">${r.svg}${ring}${label}</g>`, handles: r.handles };
  }
  function boxSVG(b, W, H, sel, labels) {
    const w = b.w * W, hh = b.hgt * H, x = b.x * W - w / 2, y = b.y * H - hh / 2;
    return `<g data-item="${esc(b.id)}" style="cursor:move"><rect x="${x}" y="${y}" width="${w}" height="${hh}" rx="10" fill="${b.color || '#c9a77c'}" fill-opacity="0.8" stroke="#6b5030" stroke-width="4"/>${labels && b.name ? `<text x="${x + w / 2}" y="${y + hh / 2}" text-anchor="middle" dominant-baseline="middle" font-family="system-ui,sans-serif" font-weight="700" font-size="34" fill="#3b2a14">${esc(b.name)}</text>` : ''}${sel ? `<rect x="${x - 8}" y="${y - 8}" width="${w + 16}" height="${hh + 16}" fill="none" stroke="#0d74ce" stroke-width="4" stroke-dasharray="12 8"/>` : ''}</g>`;
  }
  function arrowSVG(a, W, H, sel, hr) {
    const R = hr || 16;
    const x1 = a.x1 * W, y1 = a.y1 * H, x2 = a.x2 * W, y2 = a.y2 * H;
    const ang = Math.atan2(y2 - y1, x2 - x1), L = 38;
    const p = (da) => `${x2 - L * Math.cos(ang + da)},${y2 - L * Math.sin(ang + da)}`;
    const handles = sel ? `<circle data-end="1" data-item="${esc(a.id)}" cx="${x1}" cy="${y1}" r="${R}" fill="#fff" stroke="#0d74ce" stroke-width="4" style="cursor:grab"/><circle data-end="2" data-item="${esc(a.id)}" cx="${x2}" cy="${y2}" r="${R}" fill="#fff" stroke="#0d74ce" stroke-width="4" style="cursor:grab"/>` : '';
    return `<g data-item="${esc(a.id)}" style="cursor:move"><line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="transparent" stroke-width="40"/><line x1="${x1}" y1="${y1}" x2="${x2 - Math.cos(ang) * 20}" y2="${y2 - Math.sin(ang) * 20}" stroke="${a.color || '#d64541'}" stroke-width="10" stroke-dasharray="26 16" stroke-linecap="round"/><path d="M${x2},${y2} L${p(0.42)} L${p(-0.42)} Z" fill="${a.color || '#d64541'}"/></g>${handles}`;
  }
  // the middle of an item, in pixels (for movement trails)
  const centreOf = (it, W, H) => {
    if (it.kind === 'person') { const b = FIG().render(it, W, H).box; return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]; }
    if (it.kind === 'box') return [it.x * W, it.y * H];
    return [((it.x1 + it.x2) / 2) * W, ((it.y1 + it.y2) / 2) * H];
  };
  function itemsSVG(items, W, H, opts) {
    // far people first, so closer (bigger) ones stand in front
    const sorted = items.slice().sort((a, b) => (a.kind === 'person' ? a.h : 0.2) - (b.kind === 'person' ? b.h : 0.2));
    let handles = '';
    const body = sorted.map((it) => {
      const sel = opts.sel === it.id;
      if (it.kind === 'person') { const r = personSVG(it, W, H, sel, opts.labels !== false, opts.hr); handles += r.handles; return r.body; }
      return it.kind === 'box' ? boxSVG(it, W, H, sel, opts.labels !== false) : arrowSVG(it, W, H, sel, opts.hr);
    }).join('');
    return { body, handles };
  }
  // c: the composition; opts.items: what to draw (default: the start), opts.ghost: drawn faintly behind,
  // opts.trails: [from items, to items] for dashed movement arrows
  S.composeSVG = (c, ratio, opts = {}) => {
    const { W, H } = frameSize(ratio);
    const bg = opts.transparent ? '' : `<rect width="${W}" height="${H}" fill="#eef1f4"/><rect y="${c.horizon * H}" width="${W}" height="${H - c.horizon * H}" fill="#dfe3e8"/><line x1="0" y1="${c.horizon * H}" x2="${W}" y2="${c.horizon * H}" stroke="#b9c0c8" stroke-width="3"/>`;
    const photo = opts.photo ? `<image href="${esc(opts.photo)}" width="${W}" height="${H}" preserveAspectRatio="xMidYMid slice"/>` : '';
    const grid = opts.grid ? `<g stroke="#0d74ce" stroke-opacity="0.45" stroke-width="2"><line x1="${W / 3}" y1="0" x2="${W / 3}" y2="${H}"/><line x1="${(2 * W) / 3}" y1="0" x2="${(2 * W) / 3}" y2="${H}"/><line x1="0" y1="${H / 3}" x2="${W}" y2="${H / 3}"/><line x1="0" y1="${(2 * H) / 3}" x2="${W}" y2="${(2 * H) / 3}"/></g><rect x="${W * 0.05}" y="${H * 0.05}" width="${W * 0.9}" height="${H * 0.9}" fill="none" stroke="#d64541" stroke-opacity="0.4" stroke-width="2" stroke-dasharray="10 8"/>` : '';
    const ghost = opts.ghost ? `<g opacity="0.3" pointer-events="none">${itemsSVG(opts.ghost, W, H, { labels: false }).body}</g>` : '';
    let trails = '';
    if (opts.trails) {
      const [from, to] = opts.trails;
      for (const a of from) {
        const b = to.find((x) => x.id === a.id);
        if (!b) continue;
        const p = centreOf(a, W, H), q = centreOf(b, W, H);
        const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (d < W * 0.03) continue;
        const ang = Math.atan2(q[1] - p[1], q[0] - p[0]), L = 30;
        const tip = (da) => `${q[0] - L * Math.cos(ang + da)},${q[1] - L * Math.sin(ang + da)}`;
        const col = a.color || '#d64541';
        trails += `<g pointer-events="none"><line x1="${p[0]}" y1="${p[1]}" x2="${q[0] - Math.cos(ang) * 16}" y2="${q[1] - Math.sin(ang) * 16}" stroke="${col}" stroke-width="7" stroke-dasharray="18 12" stroke-linecap="round" stroke-opacity="0.85"/><path d="M${q[0]},${q[1]} L${tip(0.45)} L${tip(-0.45)} Z" fill="${col}"/></g>`;
      }
    }
    const main = itemsSVG(opts.items || c.items, W, H, opts);
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${bg}${photo}${ghost}${main.body}${trails}${grid}${main.handles}</svg>`;
  };
  // the composition partway through the shot (t from 0 to 1), when it has an end
  S.composeAt = (c, t) => {
    if (!c.end) return c.items;
    const e = Math.max(0, Math.min(1, t));
    const k = e * e * (3 - 2 * e); // ease in and out
    return c.items.map((a) => {
      const b = c.end.find((x) => x.id === a.id);
      if (!b) return a;
      const o = Object.assign({}, k < 0.5 ? a : b);
      for (const f of ['x', 'y', 'h', 'w', 'hgt', 'x1', 'y1', 'x2', 'y2']) if (typeof a[f] === 'number' && typeof b[f] === 'number') o[f] = a[f] + (b[f] - a[f]) * k;
      if (a.kind === 'person') o.pose = FIG().lerpPose(a.pose || FIG().preset('stand', a.face), b.pose || FIG().preset('stand', b.face), k);
      return o;
    });
  };
  S.isAnimated = (shot) => !!(shot && shot.compose && shot.compose.end && shot.composed);
  // the moving figures of a shot as SVG, at a moment of the shot
  S.animFrameSVG = (shot, ratio, t) => S.composeSVG(shot.compose, ratio, { items: S.composeAt(shot.compose, t), transparent: !!shot.image, labels: true });
  S.svgToPng = async (svg, W, H, maxW = 1280) => {
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    try {
      const im = new Image();
      await new Promise((res, rej) => { im.onload = res; im.onerror = rej; im.src = url; });
      const k = Math.min(1, maxW / W);
      const cv = document.createElement('canvas');
      cv.width = Math.round(W * k); cv.height = Math.round(H * k);
      cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
      return cv.toDataURL('image/png');
    } finally { URL.revokeObjectURL(url); }
  };
  S.svgToImage = (svg) => new Promise((res) => {
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    const im = new Image();
    im.onload = () => { URL.revokeObjectURL(url); res(im); };
    im.onerror = () => { URL.revokeObjectURL(url); res(null); };
    im.src = url;
  });

  // ctx: { no, names: [people in the scene], changed(), sync(field) }
  S.compose = async (d, shot, ctx) => {
    const { h, modal } = U();
    const F = FIG();
    const ratio = SD.FRAME_RATIOS[d.ratio] || 16 / 9;
    const { W, H } = frameSize(ratio);
    const people = ctx.names || [];
    // people named in the caption come first
    const inCaption = people.filter((n) => new RegExp('\\b' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i').test(shot.caption || ''));
    const pick = (inCaption.length ? inCaption.concat(people.filter((n) => !inCaption.includes(n))) : people).slice(0, 4);
    let c = shot.compose ? JSON.parse(JSON.stringify(shot.compose)) : S.defaultCompose(shot.shotType || 'MS', shot.shotType === 'OTS' || shot.shotType === '2S' ? pick : pick.slice(0, inCaption.length > 1 ? inCaption.length : 1));
    for (const list of [c.items, c.end || []]) for (const p of list) if (p.kind === 'person' && !p.pose) p.pose = F.preset('stand', p.face);
    let sel = null;
    let phase = 'start'; // or 'end': where everyone is when the shot ends
    let playing = 0;
    let showPhoto = !!shot.image;
    const secs = +shot.duration || 3;
    const stage = h('div', { class: 'fc-stage', style: `aspect-ratio:${W}/${H}` });
    const side = h('div', { class: 'fc-side' });
    const top = h('div', { class: 'fc-top' });
    const list = () => (phase === 'end' && c.end ? c.end : c.items);
    const both = () => [c.items].concat(c.end ? [c.end] : []);
    const sizeSel = h('select', { class: 'select', title: 'Shot size', onchange: () => { c = Object.assign(S.defaultCompose(sizeSel.value, c.items.filter((x) => x.kind === 'person').map((x) => x.name).filter(Boolean)), { grid: c.grid, horizon: c.horizon }); sel = null; phase = 'start'; draw(); } },
      ['ECU', 'CU', 'MCU', 'MS', 'MWS', 'FS', 'WS', 'VWS', 'EWS', 'OTS', '2S', 'POV', 'INS'].map((k) => h('option', { value: k, selected: k === c.size }, k + ' · ' + SD.shotTypeLabel(k))));
    // handles the same size on screen however big the frame is: bigger for fingers
    const handleR = () => ((matchMedia('(pointer: coarse)').matches ? 15 : 9) * W) / (stage.clientWidth || 700);
    const svgNow = () => S.composeSVG(c, ratio, { hr: handleR(), items: list(), ghost: phase === 'end' ? c.items : null, trails: phase === 'end' ? [c.items, c.end] : null, sel, grid: c.grid, photo: showPhoto ? shot.image : '', transparent: showPhoto && !!shot.image });
    const paint = () => { stage.innerHTML = svgNow(); };
    const draw = () => { paint(); drawTop(); drawSide(); };
    const it = () => list().find((x) => x.id === sel);
    // a change to one item: the name and colour are the same at the start and the end
    const same = (x, fields) => { for (const l of both()) { const y = l.find((k) => k.id === x.id); if (y && y !== x) for (const f of fields) y[f] = JSON.parse(JSON.stringify(x[f] == null ? null : x[f])); } };
    const addItem = (x) => { c.items.push(x); if (c.end) c.end.push(JSON.parse(JSON.stringify(x))); sel = x.id; draw(); };
    const removeItem = (x) => { c.items = c.items.filter((k) => k.id !== x.id); if (c.end) c.end = c.end.filter((k) => k.id !== x.id); sel = null; draw(); };
    // preview the movement in the frame
    const preview = () => {
      if (playing) { playing = 0; draw(); return; }
      const t0 = performance.now();
      playing = 1;
      sel = null;
      drawTop();
      const step = () => {
        if (!playing) return;
        const t = (performance.now() - t0) / (secs * 1000);
        stage.innerHTML = S.composeSVG(c, ratio, { items: S.composeAt(c, Math.min(1, t)), grid: false, photo: showPhoto ? shot.image : '', transparent: showPhoto && !!shot.image });
        if (t < 1.25) requestAnimationFrame(step); else { playing = 0; draw(); }
      };
      requestAnimationFrame(step);
    };
    const drawTop = () => {
      top.replaceChildren(...[
        h('div', { class: 'seg' },
          h('button', { class: 'btn small' + (phase === 'start' ? ' primary' : ''), onclick: () => { phase = 'start'; playing = 0; draw(); } }, 'Start of shot'),
          h('button', { class: 'btn small' + (phase === 'end' ? ' primary' : ''), title: 'Where everyone is when the shot ends. The animatic moves them from the start to here.', onclick: () => { if (!c.end) c.end = JSON.parse(JSON.stringify(c.items)); phase = 'end'; playing = 0; draw(); } }, c.end ? 'End of shot ●' : 'End of shot…')),
        c.end ? h('button', { class: 'btn small', onclick: preview }, playing ? '⏹ Stop' : `▶ Preview (${secs} s)`) : null,
        c.end ? h('button', { class: 'btn ghost small', title: 'Keep only the start: no movement in this shot', onclick: () => { c.end = null; phase = 'start'; playing = 0; draw(); } }, 'No movement') : null,
        h('span', { class: 'muted small fc-hint' }, phase === 'end' ? 'Move and pose them where they end up. The faint figures show the start.' : c.end ? 'This shot moves: the animatic goes from the start to the end.' : 'Want movement? Pose the start, then set the end of the shot.'),
      ].filter(Boolean));
    };
    const poseGrid = (x) => h('div', { class: 'fc-poses' }, F.POSES.map((ps) => {
      const b = h('button', { class: 'fc-pose' + (x.pose && x.pose.preset === ps.id ? ' on' : ''), title: ps.label, 'aria-label': ps.label, onclick: () => { x.pose = F.preset(ps.id, x.face); draw(); } });
      b.innerHTML = F.thumb(ps.id, x.face === 'front' || x.face === 'back' ? 'front' : 'right', x.color) + `<span>${esc(ps.label)}</span>`;
      return b;
    }));
    const drawSide = () => {
      const x = it();
      const kids = [];
      kids.push(h('label', { class: 'lbl' }, 'Shot size'), sizeSel,
        h('p', { class: 'muted small' }, 'Changing the size sets the people up again for it.'),
        h('div', { class: 'row-gap' },
          h('button', { class: 'btn small', onclick: () => addPerson() }, '+ Person'),
          h('button', { class: 'btn small', onclick: () => addItem({ id: SD.uid(), kind: 'box', name: 'object', x: 0.5, y: 0.7, w: 0.18, hgt: 0.16, color: '#c9a77c' }) }, '+ Object'),
          h('button', { class: 'btn small', title: 'Where someone or the camera moves', onclick: () => addItem({ id: SD.uid(), kind: 'arrow', x1: 0.3, y1: 0.75, x2: 0.7, y2: 0.75, color: '#d64541' }) }, '+ Arrow')),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: c.grid, onchange: (e) => { c.grid = e.target.checked; draw(); } }), ' Thirds and safe area'),
        h('label', { class: 'lbl' }, 'Horizon'),
        h('input', { type: 'range', min: 0.15, max: 0.85, step: 0.01, value: c.horizon, oninput: (e) => { c.horizon = +e.target.value; paint(); } }),
        shot.image ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: showPhoto, onchange: (e) => { showPhoto = e.target.checked; draw(); } }), ' Over the picture') : null);
      if (x) {
        kids.push(h('hr', {}));
        if (x.kind !== 'arrow') {
          const nameIn = h('input', { class: 'input', value: x.name || '', list: 'fc-names', placeholder: x.kind === 'person' ? 'Who' : 'What', oninput: (e) => { x.name = e.target.value; same(x, ['name']); paint(); } });
          kids.push(h('label', { class: 'lbl' }, x.kind === 'person' ? 'Person' : 'Object'), nameIn, h('datalist', { id: 'fc-names' }, people.map((n) => h('option', { value: n }))));
        }
        if (x.kind === 'person') {
          kids.push(h('label', { class: 'lbl' }, 'Facing'),
            h('div', { class: 'seg' }, [['left', '← Left'], ['front', 'Camera'], ['right', 'Right →'], ['back', 'Away']].map(([k, l]) => h('button', { class: 'btn small' + (x.face === k ? ' primary' : ''), onclick: () => {
              const was = x.face;
              x.face = k;
              // a ready pose looks different from the side and from the front
              if (x.pose && x.pose.preset && (was === 'left' || was === 'right') !== (k === 'left' || k === 'right')) x.pose = F.preset(x.pose.preset, k);
              draw();
            } }, l))),
            h('label', { class: 'lbl' }, 'Pose'), poseGrid(x),
            h('p', { class: 'muted small' }, 'Or drag the round handles: a hand or foot pulls the whole arm or leg, an elbow or knee swings it, the head nods, the chest bends.'),
            h('label', { class: 'lbl' }, 'Lean'),
            h('input', { type: 'range', min: -90, max: 90, step: 1, value: (x.pose && x.pose.tilt) || 0, oninput: (e) => { x.pose = Object.assign(F.blank(), x.pose); delete x.pose.preset; x.pose.tilt = +e.target.value; paint(); } }),
            x.face !== 'back' ? h('label', { class: 'lbl' }, 'Face') : null,
            x.face !== 'back' ? h('div', { class: 'fc-faces' }, F.EXPRESSIONS.map(([k, emo, label]) => h('button', { class: 'fc-face' + ((x.expr || 'neutral') === k ? ' on' : ''), title: label, 'aria-label': label, onclick: () => { x.expr = k; draw(); } }, emo))) : null,
            h('label', { class: 'lbl' }, 'Closer / further'),
            h('input', { type: 'range', min: 0.01, max: 1.6, step: 0.005, value: x.h, oninput: (e) => { x.h = +e.target.value; paint(); } }));
        }
        if (x.kind === 'box') kids.push(h('label', { class: 'lbl' }, 'Size'), h('input', { type: 'range', min: 0.04, max: 0.9, step: 0.01, value: x.w, oninput: (e) => { const k = +e.target.value / x.w; x.w *= k; x.hgt *= k; paint(); } }));
        kids.push(h('label', { class: 'lbl' }, 'Colour'), h('div', { class: 'swatches' }, PALETTE.concat(['#c9a77c', '#222']).map((col) => h('button', { class: 'swatch' + (x.color === col ? ' on' : ''), style: `background:${col}`, 'aria-label': 'Colour ' + col, onclick: () => { x.color = col; same(x, ['color']); draw(); } }))),
          h('div', { class: 'row-gap' },
            h('button', { class: 'btn small', onclick: () => { const k = Object.assign(JSON.parse(JSON.stringify(x)), { id: SD.uid() }); if (k.kind === 'arrow') { k.y1 += 0.05; k.y2 += 0.05; } else k.x = Math.min(0.95, k.x + 0.08); if (phase === 'end') { c.end.push(k); c.items.push(JSON.parse(JSON.stringify(k))); sel = k.id; draw(); } else addItem(k); } }, 'Duplicate'),
            h('button', { class: 'btn small danger', onclick: () => removeItem(x) }, 'Remove')));
      } else kids.push(h('p', { class: 'muted small' }, 'Drag people to move them. Click one to pose them, give them a face, turn them or bring them closer. The scroll wheel also brings someone closer.'));
      side.replaceChildren(...kids.flat().filter(Boolean));
    };
    const addPerson = () => {
      const used = new Set(c.items.map((x) => x.name));
      const name = people.find((n) => !used.has(n)) || 'Person ' + (c.items.filter((x) => x.kind === 'person').length + 1);
      const base = list().find((x) => x.kind === 'person');
      addItem({ id: SD.uid(), kind: 'person', name, x: 0.5, face: 'front', h: base ? base.h : 1 / (S.HEADS[c.size] || 3.6), y: base ? base.y : 0.15, color: PALETTE[c.items.length % PALETTE.length], expr: 'neutral', pose: F.preset('stand', 'front') });
    };
    // dragging: whole items, arrow ends, or a figure's joints
    let drag = null;
    const pt = (e) => { const r = stage.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }; };
    stage.addEventListener('pointerdown', (e) => {
      if (playing) return;
      const g = e.target.closest('[data-item]');
      const id = g && g.dataset.item;
      const x = id && list().find((k) => k.id === id);
      if (!x) { sel = null; draw(); return; }
      e.preventDefault();
      try { stage.setPointerCapture(e.pointerId); } catch (err) { /* synthetic event */ }
      const p = pt(e);
      drag = { x, end: g.dataset.end, joint: g.dataset.joint, p, orig: JSON.parse(JSON.stringify(x)) };
      if (sel !== id) { sel = id; draw(); }
    });
    stage.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const p = pt(e), dx = p.x - drag.p.x, dy = p.y - drag.p.y, o = drag.orig, x = drag.x;
      if (drag.joint) F.drag(x, W, H, drag.joint, p.x * W, p.y * H);
      else if (x.kind === 'arrow') {
        if (drag.end !== '2') { x.x1 = o.x1 + dx; x.y1 = o.y1 + dy; }
        if (drag.end !== '1') { x.x2 = o.x2 + dx; x.y2 = o.y2 + dy; }
      } else { x.x = o.x + dx; x.y = o.y + dy; }
      paint();
    });
    const up = () => { if (drag) { const j = drag.joint; drag = null; if (j) drawSide(); } };
    stage.addEventListener('pointerup', up);
    stage.addEventListener('pointercancel', up);
    stage.addEventListener('wheel', (e) => {
      const x = it();
      if (!x || x.kind !== 'person') return;
      e.preventDefault();
      const k = e.deltaY < 0 ? 1.06 : 1 / 1.06;
      const nh = Math.max(0.01, Math.min(1.6, x.h * k));
      x.y -= (nh - x.h) * 0.5; // grow around the face
      x.h = nh;
      paint();
    }, { passive: false });
    draw();
    const ok = await modal({
      title: 'Compose shot ' + (ctx.no || ''),
      wide: true,
      body: h('div', { class: 'fc' }, h('div', { class: 'fc-main' }, top, stage), side),
      buttons: [{ label: 'Cancel', value: false }, shot.composed ? { label: 'Remove', value: 'remove', danger: true } : null, { label: 'Use this frame', value: true, primary: true }].filter(Boolean),
    });
    playing = 0;
    if (ok === 'remove') { shot.composed = ''; delete shot.compose; ctx.changed(); ctx.sync('composed'); return; }
    if (!ok) return;
    const transparent = !!shot.image;
    // the frame on the board: the start, with the end faintly and arrows for who moves
    shot.composed = await S.svgToPng(S.composeSVG(c, ratio, { transparent, labels: true, ghost: c.end || null, trails: c.end ? [c.items, c.end] : null }), W, H);
    shot.compose = c;
    if (!shot.shotType) shot.shotType = c.size;
    ctx.changed();
    ctx.sync('composed');
    ctx.sync('shotType');
  };

  // ---------------------------------------------------------------------
  // 3. the lined script: which lines each shot covers
  // ---------------------------------------------------------------------
  const lined = { shot: null, step: 0, from: null };
  const COVERABLE = new Set(['action', 'character', 'dialogue', 'parenthetical', 'shot', 'panel', 'caption', 'sound', 'music', 'lyric', 'video', 'audio']);
  // for one sequence: for each shot its range of element indexes in the scene, and the lines nothing covers
  S.coverage = (script, seq) => {
    const lines = S.sceneLines(script, seq.sceneId);
    const idx = new Map(lines.map((e, i) => [e.id, i]));
    const ranges = new Map();
    for (const shot of seq.shots) {
      const cv = shot.covers;
      if (!cv || !idx.has(cv.from)) continue;
      const a = idx.get(cv.from), b = idx.has(cv.to) ? idx.get(cv.to) : a;
      ranges.set(shot.id, [Math.min(a, b), Math.max(a, b)]);
    }
    const covered = new Array(lines.length).fill(0);
    for (const [a, b] of ranges.values()) for (let i = a; i <= b; i++) covered[i]++;
    const gaps = lines.map((e, i) => (COVERABLE.has(e.type) && !covered[i] ? i : -1)).filter((i) => i >= 0);
    return { lines, ranges, covered, gaps };
  };

  // ctx: { script, nums, selShot, select(seqId, shotId), changed(), full() }
  S.linedView = (d, ctx) => {
    const { h, printNodes } = U();
    const script = ctx.script;
    if (!script) return h('div', { class: 'empty-state' }, h('h3', {}, 'Lined script'), h('p', { class: 'muted' }, 'Link this storyboard to a script first (Build from script). Then you can mark which lines each shot covers, and see what nothing covers yet.'));
    const seqs = d.sequences.filter((s) => s.sceneId && !s.orphan);
    if (!seqs.length) return h('div', { class: 'empty-state' }, h('p', {}, 'No scenes yet.'));
    const all = seqs.map((seq) => ({ seq, cov: S.coverage(script, seq) }));
    const totalGaps = all.reduce((n, x) => n + x.cov.gaps.length, 0);
    const selFind = ctx.selShot && seqs.flatMap((seq) => seq.shots.map((shot, i) => ({ seq, shot, i }))).find((x) => x.shot.id === ctx.selShot);
    const shotNo = (seq, i) => ctx.nums.get(seq.id) + SD.shotLetters(i);
    // the bar on top: what the selected shot covers, and buttons to change it
    let bar;
    if (selFind) {
      const { seq, shot, i } = selFind;
      const cov = all.find((x) => x.seq === seq).cov;
      const r = cov.ranges.get(shot.id);
      const msg = lined.shot === shot.id && lined.step === 1 ? 'Click the first line this shot covers.' : lined.shot === shot.id && lined.step === 2 ? 'Now click the last line.' : r ? `Covers ${r[1] - r[0] + 1} line${r[1] === r[0] ? '' : 's'} of scene ${ctx.nums.get(seq.id)}.` : 'Covers no lines yet.';
      bar = h('div', { class: 'ls-bar' },
        h('b', {}, 'Shot ' + shotNo(seq, i)), h('span', { class: 'muted' }, ' ' + (shot.shotType || '') + ' ' + (shot.caption || '').slice(0, 60)),
        h('span', { class: 'ls-msg' + (lined.step ? ' active' : '') }, msg),
        h('span', { class: 'push-right row-gap' },
          h('button', { class: 'btn small primary', onclick: () => { lined.shot = shot.id; lined.step = 1; ctx.full(); } }, 'Choose lines'),
          h('button', { class: 'btn small', onclick: () => { if (cov.lines.length) { shot.covers = { from: cov.lines[0].id, to: cov.lines[cov.lines.length - 1].id }; lined.step = 0; ctx.changed(); ctx.full(); } } }, 'Whole scene'),
          r ? h('button', { class: 'btn ghost small', onclick: () => { delete shot.covers; lined.step = 0; ctx.changed(); ctx.full(); } }, 'Clear') : null,
          lined.step ? h('button', { class: 'btn ghost small', onclick: () => { lined.step = 0; ctx.full(); } }, 'Cancel') : null,
          h('button', { class: 'btn ghost small', onclick: () => printLined() }, 'Print')));
    } else bar = h('div', { class: 'ls-bar' }, h('span', { class: 'muted' }, 'Click a shot number to see its line, then “Choose lines” and click the first and last line it covers.'),
      h('span', { class: 'push-right' }, h('button', { class: 'btn ghost small', onclick: () => printLined() }, 'Print')));
    function printLined() { printNodes('print-lined', [h('h1', {}, (U().project.title || '') + ' — ' + d.name + ' — lined script'), all.map((x) => scene(x, true))], { title: d.name + ' - lined script' }); }
    const clickLine = (seq, el) => {
      if (!lined.step || !selFind || selFind.seq !== seq) { return; }
      const shot = selFind.shot;
      if (lined.step === 1) { shot.covers = { from: el.id, to: el.id }; lined.step = 2; }
      else { shot.covers.to = el.id; const cov = S.coverage(script, seq); const r = cov.ranges.get(shot.id); if (r) shot.covers = { from: cov.lines[r[0]].id, to: cov.lines[r[1]].id }; lined.step = 0; }
      ctx.changed(); ctx.full();
    };
    function scene({ seq, cov }, forPrint) {
      const cols = seq.shots.map((shot, i) => ({ shot, i, r: cov.ranges.get(shot.id) })).filter((c) => c.r || (!forPrint && selFind && selFind.shot === c.shot));
      const grid = `6px ${cols.map(() => "26px ").join("")}minmax(0, 1fr)`;
      const head = h('div', { class: 'ls-scene-head' },
        h('h3', {}, 'Scene ' + ctx.nums.get(seq.id) + ' — ' + (seq.title || '')),
        h('span', { class: 'muted small' }, `${cols.filter((c) => c.r).length} of ${seq.shots.length} shots lined` + (cov.gaps.length ? ' · ' : '')), cov.gaps.length ? h('span', { class: 'ls-gapcount' }, `${cov.gaps.length} line${cov.gaps.length === 1 ? '' : 's'} not covered`) : null,
        forPrint ? null : h('span', { class: 'ls-chips' }, seq.shots.map((shot, i) => h('button', { class: 'ls-chip' + (cov.ranges.has(shot.id) ? ' has' : '') + (selFind && selFind.shot === shot ? ' on' : ''), title: shot.caption || '', onclick: () => { lined.step = 0; ctx.select(seq.id, shot.id); } }, shotNo(seq, i)))));
      const rows = cov.lines.map((el, k) => {
        const cells = [h('div', { class: 'ls-gap' + (cov.gaps.includes(k) ? ' on' : ''), title: cov.gaps.includes(k) ? 'No shot covers this line' : '' })];
        for (const c of cols) {
          const inside = c.r && k >= c.r[0] && k <= c.r[1];
          const first = inside && k === c.r[0], last = inside && k === c.r[1];
          cells.push(h('div', { class: 'ls-col' + (inside ? ' in' : '') + (first ? ' first' : '') + (last ? ' last' : '') + (selFind && selFind.shot === c.shot ? ' sel' : ''), title: shotNo(seq, c.i) }, first ? h('span', { class: 'ls-no' }, shotNo(seq, c.i)) : null));
        }
        const txt = el.type === 'character' ? SD.charName(el.text) + (/\(/.test(el.text) ? ' ' + el.text.replace(/^[^(]*/, '') : '') : el.text;
        cells.push(h('div', { class: 'ls-text ls-' + el.type + (lined.step && selFind && selFind.seq === seq ? ' pickable' : ''), onclick: () => clickLine(seq, el) }, txt));
        return h('div', { class: 'ls-row', style: `grid-template-columns:${grid}` }, cells);
      });
      return h('section', { class: 'ls-scene' + (forPrint ? ' print' : '') }, head, rows.length ? rows : h('p', { class: 'muted small' }, 'This scene has no lines yet.'));
    }
    return h('div', { class: 'ls-wrap' },
      h('div', { class: 'ls-intro' }, h('p', { class: 'muted small' }, 'A lined script: each vertical line is a shot, running over the lines of the script it films. ' + (totalGaps ? `Red marks: ${totalGaps} line${totalGaps === 1 ? '' : 's'} no shot covers yet.` : 'Every line is covered by at least one shot.'))),
      bar, all.map((x) => scene(x, false)));
  };

  // ---------------------------------------------------------------------
  // 4. the phone viewfinder
  // ---------------------------------------------------------------------
  // the sun from a place and a time: { az: degrees from north, alt: degrees above the horizon }
  S.sunPos = (date, lat, lon) => {
    const r = Math.PI / 180;
    const d = date.getTime() / 86400000 - 10957.5; // days since 1 Jan 2000, noon
    const g = (357.529 + 0.98560028 * d) * r;
    const q = 280.459 + 0.98564736 * d;
    const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * r;
    const e = (23.439 - 0.00000036 * d) * r;
    const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L));
    const dec = Math.asin(Math.sin(e) * Math.sin(L));
    const gmst = (18.697374558 + 24.06570982441908 * d) % 24;
    const H = (gmst * 15 + lon) * r - ra;
    const la = lat * r;
    const alt = Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(H));
    const az = Math.atan2(-Math.sin(H), Math.tan(dec) * Math.cos(la) - Math.sin(la) * Math.cos(H));
    return { az: ((az / r) % 360 + 360) % 360, alt: alt / r };
  };
  // sunrise, sunset and the golden hours of that day, by stepping through it
  S.sunDay = (date, lat, lon) => {
    const day = new Date(date); day.setHours(0, 0, 0, 0);
    const out = {};
    let prev = S.sunPos(day, lat, lon).alt;
    for (let m = 2; m <= 1440; m += 2) {
      const t = new Date(day.getTime() + m * 60000);
      const a = S.sunPos(t, lat, lon).alt;
      if (prev < -0.833 && a >= -0.833 && !out.rise) out.rise = t;
      if (prev >= -0.833 && a < -0.833) out.set = t;
      if (prev < 6 && a >= 6 && !out.goldenEnds) out.goldenEnds = t;
      if (prev >= 6 && a < 6) out.goldenStarts = t;
      prev = a;
    }
    return out;
  };
  const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  S.compass = (deg) => DIRS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
  // which way the back camera looks, from the phone's orientation (W3C DeviceOrientation, absolute)
  S.cameraHeading = (alpha, beta, gamma) => {
    const r = Math.PI / 180;
    const cA = Math.cos(alpha * r), sA = Math.sin(alpha * r), cB = Math.cos(beta * r), sB = Math.sin(beta * r), cG = Math.cos(gamma * r), sG = Math.sin(gamma * r);
    const vx = -(cA * sG + sA * sB * cG), vy = -(sA * sG - cA * sB * cG);
    return ((Math.atan2(vx, vy) / r) % 360 + 360) % 360;
  };
  S.cameraTilt = (beta, gamma) => {
    const r = Math.PI / 180;
    return Math.asin(Math.max(-1, Math.min(1, -Math.cos(beta * r) * Math.cos(gamma * r)))) / r;
  };
  const hhmm = (t) => (t ? t.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : '');
  // where the sun is for the camera: "behind you", "in the shot"…
  S.sunWhere = (sun, heading, hfov) => {
    if (sun.alt < -0.833) return 'the sun is down';
    if (heading == null) return 'sun in the ' + S.compass(sun.az);
    const rel = ((sun.az - heading + 540) % 360) - 180, a = Math.abs(rel);
    if (a <= (hfov || 50) / 2 && sun.alt < 45) return 'sun in the shot';
    if (a < 70) return 'sun ahead (backlight)';
    if (a > 110) return 'sun behind you (front light)';
    return 'sun from the ' + (rel > 0 ? 'right' : 'left') + ' (side light)';
  };
  // one line about where and when a picture was taken
  S.photoText = (info) => {
    if (!info) return '';
    const bits = [];
    if (info.at) bits.push(new Date(info.at).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }));
    if (info.lens) bits.push(info.lens);
    if (info.heading != null) bits.push('facing ' + S.compass(info.heading) + ' (' + info.heading + '°)');
    if (info.tilt != null && Math.abs(info.tilt) >= 3) bits.push((info.tilt > 0 ? 'tilted up ' : 'tilted down ') + Math.abs(info.tilt) + '°');
    if (info.sun) bits.push(S.sunWhere(info.sun, info.heading, info.hfov) + (info.sun.alt >= -0.833 ? ', ' + Math.round(info.sun.alt) + '° high' : ''));
    return bits.join(' · ');
  };
  S.mapLink = (info) => (info && info.lat != null ? `https://www.openstreetmap.org/#map=18/${info.lat.toFixed(5)}/${info.lon.toFixed(5)}` : '');
  const PHONE_MM = 26; // a phone's main camera, in full-frame terms
  const SENSORS = [['ff', 'Full frame', 1], ['s35', 'Super 35 (most cinema cameras)', 1.5], ['mft', 'Micro Four Thirds', 2], ['phone', 'Phone (full-frame equivalent)', 1]];
  // ctx: { list: [{ shot, no, seq }], at, ratio, save(shot, dataUrl, lens, info) }
  S.viewfinder = async (ctx) => {
    const { h, toast } = U();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      toast('This browser can’t use the camera here. Use “Picture…” to take a photo instead.');
      return;
    }
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false }); }
    catch (e) { toast('The camera could not be opened' + (e && e.name === 'NotAllowedError' ? ': allow the camera for this site.' : '.')); return; }
    let at = Math.max(0, ctx.at || 0);
    const prefs = (() => { try { return JSON.parse(localStorage.getItem('scriptdesk.viewfinder') || '{}'); } catch (e) { return {}; } })();
    let sensor = prefs.sensor || 's35';
    let lens = S.focal(ctx.list[at].shot.lens) || prefs.lens || 35;
    let autoNext = prefs.autoNext !== false;
    let thirds = prefs.thirds !== false;
    let safe = prefs.safe !== false;
    let place = !!prefs.place;
    let geo = null, heading = null, tilt = null, watchId = null, lastText = 0;
    const video = h('video', { class: 'vf-video', autoplay: true, muted: true, playsInline: true });
    video.setAttribute('playsinline', '');
    video.srcObject = stream;
    const stage = h('div', { class: 'vf-stage' }, video);
    // action safe (93%): what will surely be in the picture on any screen; title safe (90%): where text stays readable
    const frameBox = h('div', { class: 'vf-frame' },
      h('div', { class: 'vf-safe vf-safe-action' }, h('span', {}, 'action safe')),
      h('div', { class: 'vf-safe vf-safe-title' }, h('span', {}, 'title safe')),
      h('div', { class: 'vf-centre' }));
    stage.append(frameBox);
    const info = h('div', { class: 'vf-info' });
    const placeLine = h('div', { class: 'vf-place' });
    const warn = h('div', { class: 'vf-warn' });
    const flash = h('div', { class: 'vf-flash' });
    stage.append(flash);
    const lensRow = h('div', { class: 'vf-lenses' });
    const crop = () => (SENSORS.find((s) => s[0] === sensor) || SENSORS[1])[2];
    const zoom = () => (lens * crop()) / PHONE_MM;
    const hfov = () => (2 * Math.atan(36 / (2 * lens * crop())) * 180) / Math.PI;
    const toggles = h('div', { class: 'vf-toggles' });
    const layout = () => {
      const z = zoom();
      video.style.transform = `scale(${Math.max(1, z)})`;
      const portrait = stage.clientHeight > stage.clientWidth && ctx.ratio > 1;
      warn.textContent = [z < 1 ? `${lens}mm on this camera is wider than your phone can see — you see about ${Math.round(PHONE_MM / crop())}mm.` : '', portrait ? 'Turn your phone sideways for a bigger frame.' : ''].filter(Boolean).join(' ');
      const sw = stage.clientWidth, sh = stage.clientHeight, r = ctx.ratio;
      let fw = sw, fh = sw / r;
      if (fh > sh) { fh = sh; fw = sh * r; }
      Object.assign(frameBox.style, { width: fw + 'px', height: fh + 'px', left: (sw - fw) / 2 + 'px', top: (sh - fh) / 2 + 'px' });
      frameBox.classList.toggle('thirds', thirds);
      frameBox.classList.toggle('safe', safe);
      lensRow.replaceChildren(...[14, 18, 24, 28, 35, 50, 65, 85, 100, 135].map((mm) => h('button', { class: 'vf-lens' + (mm === lens ? ' on' : ''), onclick: () => { lens = mm; save(); layout(); placeText(true); } }, mm)));
      toggles.replaceChildren(
        h('button', { class: 'vf-tog' + (thirds ? ' on' : ''), title: 'Rule of thirds', onclick: () => { thirds = !thirds; save(); layout(); } }, '▦ Thirds'),
        h('button', { class: 'vf-tog' + (safe ? ' on' : ''), title: 'Safe areas: inside the outer line is surely in the picture on any screen; keep titles inside the inner line', onclick: () => { safe = !safe; save(); layout(); } }, '▭ Safe area'),
        h('button', { class: 'vf-tog' + (place ? ' on' : ''), title: 'Keep where each picture was taken, which way you faced and where the sun was', onclick: () => { place = !place; save(); layout(); if (place) { startPlace(); toast('Pictures now keep where they were taken. If the project is on a public GitHub repository, anyone can see that.'); } else stopPlace(); placeText(true); } }, '🧭 Place & sun'));
    };
    const save = () => { try { localStorage.setItem('scriptdesk.viewfinder', JSON.stringify({ sensor, lens, autoNext, thirds, safe, place })); } catch (e) { /* private mode */ } };
    // where you are, which way you face, where the sun is
    const placeText = (force) => {
      const now = performance.now();
      if (!force && now - lastText < 300) return;
      lastText = now;
      if (!place) { placeLine.textContent = ''; return; }
      const bits = [];
      if (heading != null) bits.push('🧭 facing ' + S.compass(heading) + ' ' + Math.round(heading) + '°');
      if (tilt != null && Math.abs(tilt) >= 3) bits.push((tilt > 0 ? 'up ' : 'down ') + Math.abs(Math.round(tilt)) + '°');
      if (geo) {
        const now2 = new Date();
        const sun = S.sunPos(now2, geo.lat, geo.lon);
        const day = S.sunDay(now2, geo.lat, geo.lon);
        bits.push('☀ ' + S.sunWhere(sun, heading, hfov()) + (sun.alt >= -0.833 ? ', ' + Math.round(sun.alt) + '° high' : ''));
        if (day.set) bits.push((day.goldenStarts && day.goldenStarts > now2 ? 'golden hour ' + hhmm(day.goldenStarts) + ' · ' : '') + 'sunset ' + hhmm(day.set));
        bits.push('📍 ±' + geo.acc + ' m');
      } else bits.push('📍 finding where you are…');
      placeLine.textContent = bits.join(' · ');
    };
    const onOrient = (e) => {
      let hd = null;
      if (typeof e.webkitCompassHeading === 'number') hd = e.webkitCompassHeading;
      else if ((e.absolute || e.type === 'deviceorientationabsolute') && e.alpha != null && e.beta != null) hd = S.cameraHeading(e.alpha, e.beta, e.gamma || 0);
      if (hd != null) heading = hd;
      if (e.beta != null) tilt = S.cameraTilt(e.beta, e.gamma || 0);
      placeText();
    };
    const startPlace = async () => {
      if (navigator.geolocation && watchId == null) watchId = navigator.geolocation.watchPosition(
        (p) => { geo = { lat: p.coords.latitude, lon: p.coords.longitude, acc: Math.round(p.coords.accuracy) }; placeText(true); },
        (err) => { placeLine.textContent = err.code === 1 ? '📍 Location is blocked for this site.' : '📍 No location yet.'; },
        { enableHighAccuracy: true, maximumAge: 10000, timeout: 30000 });
      // iPhones ask before giving the compass
      if (window.DeviceOrientationEvent && typeof DeviceOrientationEvent.requestPermission === 'function') { try { await DeviceOrientationEvent.requestPermission(); } catch (e) { /* refused */ } }
      window.addEventListener('deviceorientationabsolute', onOrient);
      window.addEventListener('deviceorientation', onOrient);
    };
    const stopPlace = () => {
      if (watchId != null && navigator.geolocation) navigator.geolocation.clearWatch(watchId);
      watchId = null;
      window.removeEventListener('deviceorientationabsolute', onOrient);
      window.removeEventListener('deviceorientation', onOrient);
    };
    const showShot = () => {
      const x = ctx.list[at];
      info.replaceChildren(...[h('b', {}, x.no), ' ', h('span', {}, [x.shot.shotType, x.shot.lens].filter(Boolean).join(' · ')), h('div', { class: 'vf-cap' }, x.shot.caption || ''), x.shot.image ? h('span', { class: 'vf-has' }, '✓ has a picture' + (x.shot.photo && x.shot.photo.at ? ' (' + new Date(x.shot.photo.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) + ')' : '')) : null].filter(Boolean));
      const f = S.focal(x.shot.lens);
      if (f) { lens = f; layout(); }
    };
    const capture = async () => {
      const vw = video.videoWidth, vh = video.videoHeight;
      if (!vw) return;
      const sw = stage.clientWidth, sh = stage.clientHeight;
      const k = Math.max(sw / vw, sh / vh) * Math.max(1, zoom());
      const fr = frameBox.getBoundingClientRect(), st = stage.getBoundingClientRect();
      const fx = fr.left - st.left, fy = fr.top - st.top;
      const sx = vw / 2 + (fx - sw / 2) / k, sy = vh / 2 + (fy - sh / 2) / k, cw = fr.width / k, ch = fr.height / k;
      const outW = Math.min(1280, Math.round(cw * 2)), outH = Math.round(outW / ctx.ratio);
      const cv = document.createElement('canvas');
      cv.width = outW; cv.height = outH;
      cv.getContext('2d').drawImage(video, sx, sy, cw, ch, 0, 0, outW, outH);
      flash.classList.remove('go'); void flash.offsetWidth; flash.classList.add('go');
      const when = new Date();
      const meta = { at: when.toISOString(), lens: lens + 'mm', sensor };
      if (place) {
        if (heading != null) meta.heading = Math.round(heading);
        if (tilt != null) meta.tilt = Math.round(tilt);
        if (geo) {
          Object.assign(meta, { lat: +geo.lat.toFixed(6), lon: +geo.lon.toFixed(6), acc: geo.acc });
          const sun = S.sunPos(when, geo.lat, geo.lon);
          meta.sun = { az: Math.round(sun.az), alt: Math.round(sun.alt) };
          meta.hfov = Math.round(hfov());
        }
      }
      ctx.save(ctx.list[at].shot, cv.toDataURL('image/jpeg', 0.86), lens + 'mm', meta);
      if (autoNext && at < ctx.list.length - 1) { at++; showShot(); } else showShot();
    };
    const close = () => { stopPlace(); stream.getTracks().forEach((t) => t.stop()); window.removeEventListener('resize', layout); document.removeEventListener('keydown', onKey, true); overlay.remove(); };
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); capture(); } else if (e.key === 'ArrowRight') { at = Math.min(ctx.list.length - 1, at + 1); showShot(); } else if (e.key === 'ArrowLeft') { at = Math.max(0, at - 1); showShot(); } };
    const overlay = h('div', { class: 'vf', role: 'dialog', 'aria-label': 'Viewfinder' },
      h('div', { class: 'vf-top' }, h('div', { class: 'vf-head' }, info, placeLine), h('button', { class: 'btn ghost vf-x', 'aria-label': 'Close', onclick: close }, '✕')),
      stage,
      h('div', { class: 'vf-bottom' },
        warn,
        lensRow,
        toggles,
        h('div', { class: 'vf-controls' },
          h('select', { class: 'select vf-sensor', title: 'The camera you will shoot with', onchange: (e) => { sensor = e.target.value; save(); layout(); } }, SENSORS.map(([k, l]) => h('option', { value: k, selected: k === sensor }, l))),
          h('button', { class: 'btn vf-nav', 'aria-label': 'Previous shot', onclick: () => { at = Math.max(0, at - 1); showShot(); } }, '◀'),
          h('button', { class: 'vf-shutter', 'aria-label': 'Take the picture', onclick: capture }),
          h('button', { class: 'btn vf-nav', 'aria-label': 'Next shot', onclick: () => { at = Math.min(ctx.list.length - 1, at + 1); showShot(); } }, '▶'),
          h('label', { class: 'check vf-auto' }, h('input', { type: 'checkbox', checked: autoNext, onchange: (e) => { autoNext = e.target.checked; save(); } }), ' then next shot'))));
    document.body.append(overlay);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', layout);
    video.addEventListener('loadedmetadata', layout);
    showShot();
    layout();
    if (place) startPlace();
    placeText(true);
    setTimeout(layout, 300);
  };

  // ---------------------------------------------------------------------
  // 5. on-set mode: today's shots in shooting order, takes and notes
  // ---------------------------------------------------------------------
  // ctx: { nums, changed(), refresh() }
  S.onSet = async (d, ctx) => {
    const { h, modal, promptText, toast, download, safeName, printNodes } = U();
    const p = U().project;
    const scheds = p.documents.filter((x) => x.kind === 'schedule' && x.days.length);
    const seqs = d.sequences.filter((s) => s.shots.length);
    if (!seqs.length) { toast('Add shots first.'); return; }
    // which part of the storyboard: a shoot day, everything, or one scene
    const options = [];
    const today = new Date().toISOString().slice(0, 10);
    for (const sc of scheds) sc.days.forEach((day, i) => {
      const ss = seqs.filter((s) => s.sceneId && day.scenes.includes(s.sceneId));
      if (ss.length) options.push({ label: `Day ${i + 1}${day.date ? ' · ' + new Date(day.date + 'T12:00').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) : ''}${day.date === today ? ' (today)' : ''} — scene${ss.length === 1 ? '' : 's'} ${ss.map((s) => ctx.nums.get(s.id)).join(', ')}`, seqs: ss, today: day.date === today, key: 'day:' + day.id });
    });
    options.sort((a, b) => b.today - a.today);
    options.push({ label: 'Everything in this storyboard', seqs, key: 'all' });
    for (const s of seqs) options.push({ label: (s.sceneId ? 'Scene ' : 'Sequence ') + ctx.nums.get(s.id) + ' — ' + (s.title || ''), seqs: [s], key: 'seq:' + s.id });
    let choice = options[0];
    if (options.length > 2) {
      const sel = h('select', { class: 'select' }, options.map((o, i) => h('option', { value: i }, o.label)));
      const ok = await modal({ title: 'On set', body: h('div', {}, h('p', { class: 'muted' }, 'Which shots are you filming?'), sel), buttons: [{ label: 'Cancel', value: false }, { label: 'Start', value: true, primary: true }] });
      if (!ok) return;
      choice = options[+sel.value];
    }
    let lock = null;
    try { if (navigator.wakeLock) lock = await navigator.wakeLock.request('screen'); } catch (e) { /* not allowed */ }
    const body = h('div', { class: 'os-body' });
    const head = h('div', { class: 'os-head' });
    const started = Date.now();
    const marks = { '': '', good: '★', ng: '✗' };
    const nextMark = { '': 'good', good: 'ng', ng: '' };
    const shotsOf = () => choice.seqs.flatMap((seq) => seq.shots);
    const draw = () => {
      const shots = shotsOf();
      const done = shots.filter((x) => x.done).length;
      const est = choice.seqs.reduce((n, seq) => n + SD.setupsOf(d, seq).reduce((m, g) => m + g.minutes, 0), 0);
      const left = choice.seqs.reduce((n, seq) => n + SD.setupsOf(d, seq).filter((g) => g.shots.some((x) => !x.shot.done)).length, 0);
      const mins = Math.round((Date.now() - started) / 60000);
      head.replaceChildren(
        h('div', { class: 'os-title' }, h('b', {}, choice.label.split(' — ')[0]), h('span', { class: 'muted' }, ` ${done}/${shots.length} shots · ${left} setup${left === 1 ? '' : 's'} to go · planned ≈ ${SD.formatMinutes(est)}${mins ? ' · ' + SD.formatMinutes(mins) + ' so far' : ''}`)),
        h('div', { class: 'os-progress' }, h('div', { style: `width:${shots.length ? (done / shots.length) * 100 : 0}%` })));
      body.replaceChildren(...choice.seqs.map((seq) => h('section', { class: 'os-seq' },
        h('h3', {}, (seq.sceneId ? 'Scene ' : 'Sequence ') + ctx.nums.get(seq.id) + ' — ' + (seq.title || '')),
        SD.setupsOf(d, seq).map((g) => h('div', { class: 'os-setup' + (g.shots.every((x) => x.shot.done) ? ' done' : '') },
          h('div', { class: 'os-setup-head' }, 'Setup ' + (g.setup || '—'), g.gear ? h('span', { class: 'muted' }, ' · ' + g.gear) : null),
          g.shots.map(({ shot, index }) => {
            const no = ctx.nums.get(seq.id) + SD.shotLetters(index);
            shot.takes = Array.isArray(shot.takes) ? shot.takes : [];
            return h('div', { class: 'os-shot' + (shot.done ? ' done' : '') },
              h('div', { class: 'os-shot-top' },
                shot.image || shot.composed || shot.drawing ? h('div', { class: 'os-thumb' }, [shot.image, shot.composed, shot.drawing].filter(Boolean).map((src) => h('img', { src, alt: '' }))) : null,
                h('div', { class: 'os-shot-text' }, h('b', {}, no), ' ', h('span', { class: 'muted' }, [shot.shotType, shot.lens, shot.move].filter(Boolean).join(' · ')), h('div', {}, shot.caption || '')),
                h('button', { class: 'os-done' + (shot.done ? ' on' : ''), title: 'Shot is done', onclick: () => { shot.done = !shot.done; ctx.changed(); draw(); } }, '✓')),
              h('div', { class: 'os-takes' },
                shot.takes.map((t) => h('button', { class: 'os-take ' + (t.mark || ''), title: (t.note ? t.note + ' · ' : '') + 'Tap: ★ good → ✗ no good → plain', onclick: () => { t.mark = nextMark[t.mark || '']; if (t.mark === 'good') shot.done = true; ctx.changed(); draw(); } }, 'T' + t.n + (t.mark ? ' ' + marks[t.mark] : '') + (t.note ? ' ✎' : ''))),
                h('button', { class: 'os-take add', onclick: () => { shot.takes.push({ n: shot.takes.length + 1, mark: '', note: '', t: new Date().toISOString() }); ctx.changed(); draw(); } }, '+ Take'),
                shot.takes.length ? h('button', { class: 'os-take note', onclick: async () => { const t = shot.takes[shot.takes.length - 1]; const v = await promptText('Note on take ' + t.n + ' of ' + no, t.note || ''); if (v != null) { t.note = v.trim(); ctx.changed(); draw(); } } }, '✎ Note') : null));
          }))))));
    };
    const report = () => {
      const rows = choice.seqs.flatMap((seq) => seq.shots.map((shot, i) => ({ seq, shot, no: ctx.nums.get(seq.id) + SD.shotLetters(i) })));
      const csv = () => {
        const q = (v) => { const s = String(v == null ? '' : v); return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
        const lines = [['Scene', 'Shot', 'Setup', 'Description', 'Takes', 'Good takes', 'No good', 'Notes', 'Done']];
        for (const r of rows) { const t = r.shot.takes || []; lines.push([ctx.nums.get(r.seq.id), r.no, r.shot.setup, r.shot.caption, t.length, t.filter((x) => x.mark === 'good').map((x) => x.n).join(' '), t.filter((x) => x.mark === 'ng').map((x) => x.n).join(' '), t.filter((x) => x.note).map((x) => 'T' + x.n + ': ' + x.note).join(' | '), r.shot.done ? 'yes' : '']); }
        return '﻿' + lines.map((r) => r.map(q).join(',')).join('\r\n');
      };
      const table = h('table', { class: 'report os-report' },
        h('thead', {}, h('tr', {}, ['Shot', 'Setup', 'Description', 'Takes', 'Good', 'Notes', '✓'].map((x) => h('th', {}, x)))),
        h('tbody', {}, rows.map((r) => { const t = r.shot.takes || []; return h('tr', {}, h('td', {}, h('b', {}, r.no)), h('td', {}, r.shot.setup || ''), h('td', {}, r.shot.caption || ''), h('td', { class: 'num' }, t.length || ''), h('td', {}, t.filter((x) => x.mark === 'good').map((x) => 'T' + x.n).join(', ')), h('td', { class: 'small' }, t.filter((x) => x.note || x.mark === 'ng').map((x) => 'T' + x.n + (x.mark === 'ng' ? ' ✗' : '') + (x.note ? ': ' + x.note : '')).join(' · ')), h('td', {}, r.shot.done ? '✓' : '')); })));
      modal({ title: 'Day report — ' + choice.label.split(' — ')[0], wide: true, body: table, buttons: [
        { label: 'CSV', value: 'csv' }, { label: 'Print', value: 'print' }, { label: 'Close', value: null, primary: true }] }).then((v) => {
        if (v === 'csv') download(safeName(d.name + ' - ' + choice.label.split(' — ')[0]) + ' - report.csv', csv(), 'text/csv;charset=utf-8');
        if (v === 'print') printNodes('print-report', [h('h1', {}, d.name + ' — ' + choice.label.split(' — ')[0]), table.cloneNode(true)], { landscape: true, title: d.name + ' - day report' });
      });
    };
    const close = () => { clearInterval(tick); if (lock) lock.release().catch(() => {}); overlay.remove(); document.removeEventListener('keydown', onKey, true); ctx.refresh(); };
    const onKey = (e) => { if (e.key === 'Escape' && !document.querySelector('.modal-back')) { e.preventDefault(); close(); } };
    const overlay = h('div', { class: 'os', role: 'dialog', 'aria-label': 'On set' },
      h('div', { class: 'os-bar' }, h('strong', {}, '🎬 On set'), h('span', { class: 'push-right row-gap' }, h('button', { class: 'btn small', onclick: report }, 'Day report'), h('button', { class: 'btn small', onclick: close }, 'Close'))),
      head, body);
    document.body.append(overlay);
    document.addEventListener('keydown', onKey, true);
    const tick = setInterval(() => { if (document.body.contains(head)) draw(); }, 60000);
    draw();
  };

  // ---------------------------------------------------------------------
  // 6. the animatic: voices, a guide track, video export
  // ---------------------------------------------------------------------
  const hashStr = (s) => { let x = 2166136261; for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619); } return x >>> 0; };
  S.voices = () => {
    if (!window.speechSynthesis) return [];
    const lang = (U().project && U().project.settings && U().project.settings.lang) || navigator.language || 'en';
    const all = speechSynthesis.getVoices();
    const same = all.filter((v) => v.lang && v.lang.toLowerCase().startsWith(lang.slice(0, 2).toLowerCase()));
    return same.length ? same : all;
  };
  // the same character always gets the same voice and pitch
  S.voiceFor = (name, overrides) => {
    const vs = S.voices();
    const hsh = hashStr(String(name || '').toUpperCase());
    const o = (overrides || {})[String(name || '').toUpperCase()];
    const voice = (o && vs.find((v) => v.name === o)) || vs[hsh % Math.max(1, vs.length)] || null;
    return { voice, pitch: 0.85 + ((hsh >> 8) % 40) / 100, rate: 1 };
  };
  const shotLen = (shot) => (+shot.duration || 3) * 1000;
  S.timeline = (list) => { let t = 0; return list.map((x) => { const at = t; t += shotLen(x.shot); return at; }); };
  const loadImg = (src) => new Promise((res) => { if (!src) return res(null); const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = src; });

  // draw one shot on a canvas (for video export)
  function drawShot(g, W, H, x, imgs, opts) {
    g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
    const cover = (im) => { const k = Math.max(W / im.width, H / im.height); const w = im.width * k, hh = im.height * k; g.drawImage(im, (W - w) / 2, (H - hh) / 2, w, hh); };
    if (imgs.image) cover(imgs.image);
    if (imgs.composed) g.drawImage(imgs.composed, 0, 0, W, H);
    if (imgs.drawing) g.drawImage(imgs.drawing, 0, 0, W, H);
    const fs = Math.round(H / 26);
    if (!imgs.image && !imgs.composed && !imgs.drawing) {
      g.fillStyle = '#222'; g.font = `500 ${fs * 1.4}px system-ui, sans-serif`; g.textAlign = 'center';
      wrap(g, x.shot.caption || '—', W / 2, H / 2 - fs, W * 0.8, fs * 1.8);
    }
    if (opts.numbers) {
      g.font = `700 ${fs}px system-ui, sans-serif`; g.textAlign = 'left';
      const label = x.no + (x.shot.shotType ? '  ' + x.shot.shotType : '');
      const w = g.measureText(label).width;
      g.fillStyle = 'rgba(0,0,0,0.6)'; g.fillRect(fs * 0.6, fs * 0.6, w + fs, fs * 1.6);
      g.fillStyle = '#fff'; g.fillText(label, fs * 1.1, fs * 1.85);
    }
    if (opts.subtitles) {
      const dl = S.dialogueOf(x.shot);
      if (dl.length) {
        g.font = `600 ${fs}px system-ui, sans-serif`; g.textAlign = 'center';
        const text = dl.map((l) => l.line).join('  ');
        g.lineWidth = Math.max(3, fs / 6); g.strokeStyle = 'rgba(0,0,0,0.85)'; g.fillStyle = '#fff';
        wrap(g, text, W / 2, H - fs * 2.6, W * 0.84, fs * 1.3, true);
      }
    }
  }
  function wrap(g, text, x, y, maxW, lh, stroke) {
    const words = String(text).split(/\s+/);
    const lines = [];
    let line = '';
    for (const w of words) { const t = line ? line + ' ' + w : w; if (g.measureText(t).width > maxW && line) { lines.push(line); line = w; } else line = t; }
    if (line) lines.push(line);
    const top = y - ((lines.length - 1) * lh) / 2;
    lines.slice(0, 4).forEach((l, i) => { if (stroke) g.strokeText(l, x, top + i * lh); g.fillText(l, x, top + i * lh); });
  }

  // ctx: { list, ratio, name, guide }
  S.exportVideo = async (ctx) => {
    const { h, modal, toast, download, safeName } = U();
    if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) { toast('This browser can’t record video. Try Chrome, Edge or Firefox.'); return; }
    const cNum = h('input', { type: 'checkbox', checked: true });
    const cSub = h('input', { type: 'checkbox', checked: true });
    const cGuide = h('input', { type: 'checkbox', checked: !!ctx.guide, disabled: !ctx.guide });
    // recorded voice-over lines (a Voice-over session from this storyboard)
    const takes = [];
    ctx.list.forEach((x, i) => S.dialogueOf(x.shot).forEach((l, k) => { const t = SD.voiceTake && SD.voiceTake(U().project, x.shot.id, k); if (t) takes.push({ i, k, t }); }));
    const cVo = h('input', { type: 'checkbox', checked: takes.length > 0, disabled: !takes.length });
    const total = ctx.list.reduce((n, x) => n + shotLen(x.shot), 0);
    const ok = await modal({ title: 'Animatic as a video', body: h('div', { class: 'print-opts' },
      h('p', { class: 'muted small' }, `${ctx.list.length} shots, ${SD.formatSeconds(total / 1000)}. The video records in real time, so this takes as long as the animatic. Keep this tab open.`),
      h('label', { class: 'check' }, cNum, ' Shot numbers'),
      h('label', { class: 'check' }, cSub, ' Dialogue as subtitles'),
      h('label', { class: 'check' }, cGuide, ctx.guide ? ' Guide track (your recorded sound)' : ' Guide track — record one in Play first'),
      h('label', { class: 'check' }, cVo, takes.length ? ` Recorded voice-over lines (${takes.length})` : ' Recorded voice-over lines — record them in a Voice-over session'),
      h('p', { class: 'muted small' }, 'Voices read by the browser can’t be recorded into the file; record a guide track or a voice-over session for sound.')),
      buttons: [{ label: 'Cancel', value: false }, { label: 'Record video', value: true, primary: true }] });
    if (!ok) return;
    const W = ctx.ratio >= 1 ? 1280 : Math.round(1280 * ctx.ratio), H = ctx.ratio >= 1 ? Math.round(1280 / ctx.ratio) : 1280;
    const cv = h('canvas', { width: W, height: H });
    const g = cv.getContext('2d');
    const FPS = 15;
    const imgs = await Promise.all(ctx.list.map(async (x) => {
      const o = { image: await loadImg(x.shot.image), composed: await loadImg(x.shot.composed), drawing: await loadImg(x.shot.drawing) };
      // shots with moving figures: draw their frames first
      if (S.isAnimated(x.shot)) {
        const n = Math.max(2, Math.round((shotLen(x.shot) / 1000) * FPS));
        o.frames = [];
        for (let k = 0; k <= n; k++) o.frames.push(await S.svgToImage(S.animFrameSVG(x.shot, ctx.ratio, k / n)));
      }
      return o;
    }));
    const stream = cv.captureStream(30);
    let audio = null, ac = null, dest = null;
    const useVo = cVo.checked && takes.length;
    if ((cGuide.checked && ctx.guide) || useVo) {
      ac = new (window.AudioContext || window.webkitAudioContext)();
      dest = ac.createMediaStreamDestination();
      dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
    }
    if (cGuide.checked && ctx.guide) {
      audio = new Audio(ctx.guide.src);
      ac.createMediaElementSource(audio).connect(dest);
    }
    // decode the voice-over takes; each shot's lines follow each other from the start of the shot
    const voBufs = [];
    if (useVo) {
      const shotStarts = S.timeline(ctx.list);
      const used = new Map();
      for (const x of takes) {
        try {
          const buf = await ac.decodeAudioData(await (await fetch(x.t.src)).arrayBuffer());
          const off = used.get(x.i) || 0;
          voBufs.push({ buf, at: shotStarts[x.i] / 1000 + off });
          used.set(x.i, off + buf.duration);
        } catch (e) { /* a take this browser can't play */ }
      }
    }
    const type = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'].find((t) => MediaRecorder.isTypeSupported(t)) || '';
    const rec = new MediaRecorder(stream, type ? { mimeType: type, videoBitsPerSecond: 4e6 } : undefined);
    const chunks = [];
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    const bar = h('div', { class: 'vx-bar' }, h('div', {}));
    const label = h('div', { class: 'muted small' }, 'Recording…');
    let cancelled = false;
    const box = h('div', { class: 'vx' }, h('div', { class: 'vx-card' }, h('b', {}, 'Recording the animatic'), cv, bar, label, h('button', { class: 'btn small', onclick: () => { cancelled = true; finish(); } }, 'Cancel')));
    document.body.append(box);
    const starts = S.timeline(ctx.list);
    const opts = { numbers: cNum.checked, subtitles: cSub.checked };
    let cur = -1, lastK = -1;
    const t0 = performance.now();
    const gFrom = audio ? Math.max(0, ctx.list.findIndex((x) => x.shot.id === ctx.guide.from)) : 0;
    let audioOn = false;
    rec.start(500);
    if (voBufs.length) { const now = ac.currentTime + 0.05; for (const v of voBufs) { const s = ac.createBufferSource(); s.buffer = v.buf; s.connect(dest); s.start(now + v.at); } }
    let timer;
    const done = new Promise((res) => { timer = setInterval(() => {
      const t = performance.now() - t0;
      if (t >= total) { res(); return; }
      if (audio && !audioOn && t >= starts[gFrom]) { audioOn = true; audio.currentTime = (t - starts[gFrom]) / 1000; audio.play().catch(() => {}); }
      let i = cur < 0 ? 0 : cur;
      while (i < ctx.list.length - 1 && starts[i + 1] <= t) i++;
      let drew = false;
      if (i !== cur) { cur = i; lastK = -1; if (!imgs[i].frames) { drawShot(g, W, H, ctx.list[i], imgs[i], opts); drew = true; } }
      const fr = imgs[i].frames;
      if (fr) {
        const k = Math.max(0, Math.min(fr.length - 1, Math.floor(((t - starts[i]) / shotLen(ctx.list[i].shot)) * (fr.length - 1))));
        if (k !== lastK) { lastK = k; drawShot(g, W, H, ctx.list[i], Object.assign({}, imgs[i], { composed: fr[k] }), opts); drew = true; }
      }
      if (!drew) g.fillRect(0, 0, 1, 1); // keep frames coming
      bar.firstChild.style.width = (t / total) * 100 + '%';
      label.textContent = `Recording… ${SD.formatSeconds(t / 1000)} of ${SD.formatSeconds(total / 1000)}`;
    }, 33); });
    let finished = false;
    async function finish() {
      if (finished) return;
      finished = true;
      clearInterval(timer);
      if (audio) audio.pause();
      await new Promise((r) => { rec.onstop = r; rec.stop(); });
      stream.getTracks().forEach((t) => t.stop());
      if (ac) ac.close().catch(() => {});
      box.remove();
      if (cancelled) return;
      const blob = new Blob(chunks, { type: (type || 'video/webm').split(';')[0] });
      download(safeName(ctx.name) + ' - animatic.' + (/mp4/.test(type) ? 'mp4' : 'webm'), blob, blob.type);
      toast('Animatic saved as a video.');
    }
    await done;
    await finish();
  };

  // ---------------------------------------------------------------------
  // 7. game cutscenes: a storyboard sequence for a scene of a branching story
  // ---------------------------------------------------------------------
  S.cutsceneOf = (project, branchDoc, node) => {
    for (const d of project.documents) if (d.kind === 'storyboard') for (const seq of d.sequences) if (seq.branch && seq.branch.doc === branchDoc.id && seq.branch.node === node.id) return { doc: d, seq };
    return null;
  };
  S.makeCutscene = (project, branchDoc, node) => {
    const have = S.cutsceneOf(project, branchDoc, node);
    if (have) return have;
    let d = project.documents.find((x) => x.kind === 'storyboard' && x.branchId === branchDoc.id);
    if (!d) {
      d = SD.newStoryboard((branchDoc.name || 'Game') + ' — cutscenes');
      d.branchId = branchDoc.id;
      project.documents.push(d);
    }
    const seq = { id: SD.uid(), title: node.title || 'Cutscene', branch: { doc: branchDoc.id, node: node.id }, shots: S.draftFromText(node.text) };
    d.sequences.push(seq);
    return { doc: d, seq };
  };
  const voId = (cut, no, k) => [cut, no, String(k).padStart(2, '0')].map((x) => String(x).toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '')).join('_');
  // the sheet a game developer builds the cutscene from
  S.cutsceneSheet = (project, d, nums, opts = {}) => {
    const seqs = d.sequences.filter((s) => s.shots.length && (!opts.onlyGame || s.branch));
    const prefix = String(project.title || d.name || 'GAME').replace(/\(.*?\)/g, '').replace(/[^A-Za-z0-9]+/g, '').slice(0, 14) || 'GAME';
    return {
      format: 'scriptdesk-cutscenes', version: 1, project: project.title, storyboard: d.name, aspectRatio: d.ratio, exported: new Date().toISOString(),
      cutscenes: seqs.map((seq) => {
        const bd = seq.branch && project.documents.find((x) => x.id === seq.branch.doc);
        const node = bd && bd.nodes.find((n) => n.id === seq.branch.node);
        const cut = prefix + '_' + (seq.title || 'CUT').slice(0, 24);
        let t = 0;
        const shots = seq.shots.map((shot, i) => {
          const no = nums.get(seq.id) + SD.shotLetters(i);
          const dur = +shot.duration || 3;
          const o = {
            id: shot.id, number: no, start: Math.round(t * 100) / 100, duration: dur,
            shotType: shot.shotType || null, shotTypeName: SD.shotTypeLabel(shot.shotType) || null,
            focalLength: S.focal(shot.lens), lens: shot.lens || null, angle: shot.angle || null, cameraMove: shot.move || null, rig: shot.gear || null, setup: shot.setup || null,
            description: shot.caption || '', notes: shot.notes || '',
            dialogue: S.dialogueOf(shot).map((l, k) => ({ character: l.who, line: l.line, voiceId: voId(cut, no, k + 1) })),
          };
          if (opts.images) o.image = shot.composed || shot.image || shot.drawing || null;
          t += dur;
          return o;
        });
        return { id: seq.id, name: seq.title || 'Untitled', number: nums.get(seq.id), duration: Math.round(t * 100) / 100,
          branchScene: node ? { story: bd.name, sceneId: node.id, title: node.title, onEnter: node.set || null, reachedBy: bd.nodes.filter((x) => x.choices.some((c) => c.to === node.id)).map((x) => ({ from: x.title, choice: (x.choices.find((c) => c.to === node.id) || {}).text || '', condition: (x.choices.find((c) => c.to === node.id) || {}).cond || null })) } : null,
          shots };
      }),
    };
  };
  S.voiceLinesCSV = (sheet) => {
    const q = (v) => { const s = String(v == null ? '' : v); return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const rows = [['Voice ID', 'Character', 'Line', 'Cutscene', 'Shot', 'Starts at (s)', 'Shot length (s)']];
    for (const c of sheet.cutscenes) for (const s of c.shots) for (const l of s.dialogue) rows.push([l.voiceId, l.character, l.line, c.name, s.number, s.start, s.duration]);
    return '﻿' + rows.map((r) => r.map(q).join(',')).join('\r\n');
  };

  // ---------------------------------------------------------------------
  // 8. from the set sketch: shot size from the camera, and the 180° line
  // ---------------------------------------------------------------------
  S.pxPerM = (sk) => (sk.settings && sk.settings.pxPerM) || 80;
  // what the camera in a shot's setup sees: the nearest person in view, how far, and the shot size that gives
  S.setupInfo = (project, shot) => {
    const ref = shot.setupRef;
    const sk = ref && project.documents.find((x) => x.id === ref.sketch && x.kind === 'sketch');
    if (!sk) return null;
    const inSetup = (it) => it.setup === ref.setup;
    const cam = sk.items.find((it) => it.type === 'camera' && inSetup(it)) || sk.items.find((it) => it.type === 'camera' && !it.setup);
    const people = sk.items.filter((it) => it.type === 'person' && (inSetup(it) || !it.setup));
    if (!cam) return { sk, people };
    const f = S.focal(cam.lens) || S.focal(shot.lens) || 35;
    const half = Math.atan(SENSOR.w / 2 / f);
    const dir = ((cam.rot || 0) * Math.PI) / 180;
    let best = null;
    for (const p of people) {
      const dx = p.x - cam.x, dy = p.y - cam.y;
      const dist = Math.hypot(dx, dy);
      let da = Math.atan2(dy, dx) - dir;
      while (da > Math.PI) da -= 2 * Math.PI;
      while (da < -Math.PI) da += 2 * Math.PI;
      if (Math.abs(da) <= half + 0.12 && (!best || dist < best.dist)) best = { p, dist };
    }
    if (!best) return { sk, cam, people, focal: f };
    const m = best.dist / S.pxPerM(sk);
    const visibleH = (m * SENSOR.h) / f; // metres of height in frame at that distance
    return { sk, cam, people, focal: f, person: best.p, metres: Math.round(m * 10) / 10, size: S.sizeFromHeads(visibleH / HEAD_M) };
  };
  // which side of the line between two people a camera stands on
  const sideOf = (a, b, c) => Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
  // shots in a sequence whose camera jumped over the line since the shot before (both linked to the same sketch)
  S.lineCrossings = (project, seq) => {
    const out = new Map();
    let prev = null;
    seq.shots.forEach((shot, i) => {
      const info = S.setupInfo(project, shot);
      if (!info || !info.cam || info.people.length < 2) return;
      const named = info.people.filter((p) => p.label).sort((a, b) => a.label.localeCompare(b.label));
      if (named.length < 2) return;
      const [a, b] = named;
      const cur = { i, sk: info.sk.id, names: a.label + '|' + b.label, side: sideOf(a, b, info.cam), a: a.label, b: b.label };
      if (prev && prev.sk === cur.sk && prev.names === cur.names && cur.side && prev.side && cur.side !== prev.side) out.set(shot.id, { prevIndex: prev.i, a: cur.a, b: cur.b });
      prev = cur;
    });
    return out;
  };

  // ---------------------------------------------------------------------
  // 9. the crew page: the storyboard and shot list as one HTML file to send
  // ---------------------------------------------------------------------
  const CREW_CSS = `
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;font:15px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;color:#222;background:#f4f2ee}
header{background:#fffdf9;padding:10px 14px 4px}
h1{font-size:18px;margin:0}.sub{color:#777;font-size:12.5px;margin-top:2px}
.bar{position:sticky;top:0;z-index:2;display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:6px 14px 8px;background:#fffdf9;border-bottom:1px solid #ddd6cb}
.bar select,.bar input[type=search],.bar button{font:inherit;font-size:14px;height:34px;border:1px solid #cfc7ba;border-radius:8px;background:#fff;padding:0 8px;color:#222}
.bar input[type=search]{flex:1 1 140px;min-width:0}.bar label{font-size:13px;color:#555;display:flex;gap:4px;align-items:center}
main{max-width:1100px;margin:0 auto;padding:10px 12px 60px}
.seq{margin:14px 0 22px}.seq h2{font:700 14px/1.3 "Courier New",monospace;text-transform:uppercase;margin:0 0 8px;display:flex;flex-wrap:wrap;gap:6px;align-items:baseline}
.seq h2 .no{color:#b23b2e}.seq h2 .day{font:600 11.5px system-ui,sans-serif;text-transform:none;background:#e8e1d5;border-radius:10px;padding:1px 8px;color:#555}
.shots{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:10px}
.shot{background:#fff;border:1px solid #ddd6cb;border-radius:10px;padding:8px;display:flex;flex-direction:column;gap:4px}
.frame{position:relative;width:100%;background:#fff;border:1px solid #e3ddd2;border-radius:5px;overflow:hidden}
.frame img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}.frame img.over{object-fit:fill}
.meta{display:flex;flex-wrap:wrap;gap:6px;align-items:center;font-size:12.5px;color:#666}
.tick{display:flex;align-items:center;gap:5px;color:#222;font-size:15px}.tick input{width:20px;height:20px;margin:0}
.tick b{color:#b23b2e}.cap{margin:0}.snd,.notes,.photo{margin:0;font-size:13px;color:#555}.photo{color:#4a7da8}
.done{color:#2f9e66;font-weight:700}
.shot.ticked{opacity:.45}.shot.ticked .cap{text-decoration:line-through}
body.hide .shot.ticked,.shot.out,.seq.out{display:none}
body.list .shots{grid-template-columns:1fr;gap:6px}
body.list .shot{flex-direction:row;flex-wrap:wrap;align-items:flex-start;gap:4px 10px}
body.list .frame{width:120px;flex:none}body.list .shot>div:not(.frame),body.list .shot>p{flex:1 1 calc(100% - 140px)}
footer{color:#999;font-size:12px;text-align:center;padding:20px}
@media print{.bar{display:none}.shot{break-inside:avoid}}`;
  const CREW_JS = `
(function(){var key='scriptdesk-crew:'+document.body.dataset.page;var ticked={};try{ticked=JSON.parse(localStorage.getItem(key)||'{}')}catch(e){}
function save(){try{localStorage.setItem(key,JSON.stringify(ticked))}catch(e){}}
var shots=[].slice.call(document.querySelectorAll('.shot'));
shots.forEach(function(s){var c=s.querySelector('.tick input');c.checked=!!ticked[s.dataset.id];s.classList.toggle('ticked',c.checked);c.addEventListener('change',function(){ticked[s.dataset.id]=c.checked;if(!c.checked)delete ticked[s.dataset.id];s.classList.toggle('ticked',c.checked);save()})});
var day=document.getElementById('day'),q=document.getElementById('q');
function filter(){var d=day?day.value:'',t=q.value.trim().toLowerCase();[].slice.call(document.querySelectorAll('.seq')).forEach(function(sec){var inDay=!d||(' '+sec.dataset.days+' ').indexOf(' '+d+' ')>=0;var any=false;[].slice.call(sec.querySelectorAll('.shot')).forEach(function(s){var ok=inDay&&(!t||s.dataset.text.indexOf(t)>=0||sec.dataset.text.indexOf(t)>=0);s.classList.toggle('out',!ok);if(ok)any=true});sec.classList.toggle('out',!any)})}
if(day)day.addEventListener('change',filter);q.addEventListener('input',filter);
document.getElementById('hide').addEventListener('change',function(e){document.body.classList.toggle('hide',e.target.checked)});
var v=document.getElementById('view');v.addEventListener('click',function(){var l=document.body.classList.toggle('list');v.textContent=l?'Frames':'List'});
if(day&&day.querySelector('option.today'))day.value=day.querySelector('option.today').value,filter();})();`;

  // opts: { nums, images: true, skipDone: false }
  S.crewPage = (project, d, opts) => {
    const nums = opts.nums;
    const ratio = SD.FRAME_RATIOS[d.ratio] || 16 / 9;
    const made = new Date();
    const today = made.toISOString().slice(0, 10);
    // shoot days from the schedules
    const days = [];
    const dayOf = new Map();
    for (const sc of project.documents.filter((x) => x.kind === 'schedule')) (sc.days || []).forEach((day, i) => {
      const label = 'Day ' + (i + 1) + (day.date ? ' · ' + new Date(day.date + 'T12:00').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) : '');
      const key = 'd' + days.length;
      days.push({ key, label, today: day.date === today });
      for (const sid of day.scenes || []) { if (!dayOf.has(sid)) dayOf.set(sid, []); dayOf.get(sid).push({ key, label }); }
    });
    const tags = (x) => [x.shotType ? x.shotType + (SD.shotTypeLabel(x.shotType) ? ' (' + SD.shotTypeLabel(x.shotType).toLowerCase() + ')' : '') : '', x.lens, x.angle && x.angle !== 'Eye level' ? x.angle : '', x.move, x.duration ? x.duration + ' s' : '', x.setup ? 'setup ' + x.setup : '', x.gear].filter(Boolean).join(' · ');
    let count = 0;
    const seqs = d.sequences.map((seq) => {
      const shots = seq.shots.map((x, i) => ({ x, no: nums.get(seq.id) + SD.shotLetters(i) })).filter((s) => !(opts.skipDone && s.x.done));
      if (!shots.length) return '';
      const sd = (seq.sceneId && dayOf.get(seq.sceneId)) || [];
      const title = (seq.sceneId ? 'Scene ' : seq.branch ? 'Cutscene ' : 'Sequence ') + nums.get(seq.id);
      return `<section class="seq" data-days="${sd.map((x) => x.key).join(' ')}" data-text="${esc((title + ' ' + (seq.title || '')).toLowerCase())}"><h2><span class="no">${esc(title)}</span> ${esc(seq.title || '')}${sd.map((x) => ` <span class="day">${esc(x.label)}</span>`).join('')}</h2><div class="shots">${shots.map(({ x, no }) => {
        count++;
        const layers = opts.images ? [x.image ? `<img src="${x.image}" alt="">` : '', x.composed ? `<img class="over" src="${x.composed}" alt="">` : '', x.drawing ? `<img class="over" src="${x.drawing}" alt="">` : ''].join('') : '';
        const text = [no, x.caption, x.audio, x.notes, x.shotType, x.lens].join(' ').toLowerCase();
        return `<article class="shot" data-id="${esc(x.id)}" data-text="${esc(text)}">${layers ? `<div class="frame" style="aspect-ratio:${ratio}">${layers}</div>` : ''}<div class="meta"><label class="tick"><input type="checkbox" aria-label="Ticked off"> <b>${esc(no)}</b></label><span>${esc(tags(x))}</span>${x.done ? '<span class="done">✓ in the can</span>' : ''}</div>${x.caption ? `<p class="cap">${esc(x.caption)}</p>` : ''}${x.audio ? `<p class="snd">♪ ${esc(x.audio)}</p>` : ''}${x.notes ? `<p class="notes">✎ ${esc(x.notes)}</p>` : ''}${x.photo && x.image && opts.images ? `<p class="photo">📷 ${esc(S.photoText(x.photo))}${x.photo.lat != null ? ` · <a href="${S.mapLink(x.photo)}" target="_blank" rel="noopener">map</a>` : ''}</p>` : ''}</article>`;
      }).join('')}</div></section>`;
    }).join('');
    const title = [project.title, d.name].filter(Boolean).join(' — ');
    const dayPick = days.length ? `<select id="day" aria-label="Shoot day"><option value="">All days</option>${days.map((x) => `<option value="${x.key}"${x.today ? ' class="today"' : ''}>${esc(x.label)}${x.today ? ' (today)' : ''}</option>`).join('')}</select>` : '';
    const madeTxt = made.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    return `<!DOCTYPE html>
<html lang="${esc((project.settings && project.settings.lang) || 'en')}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} — crew</title><style>${CREW_CSS}</style></head>
<body data-page="${esc(d.id + '-' + made.getTime())}"><header><h1>${esc(title)}</h1><div class="sub">${count} shots · made ${esc(madeTxt)} · a copy for the crew: ask for a new one when the plan changes. Ticks stay on this phone.</div></header>
<nav class="bar">${dayPick}<input id="q" type="search" placeholder="Search shots" aria-label="Search shots"><label><input type="checkbox" id="hide"> Hide ticked</label><button id="view" type="button">List</button></nav>
<main>${seqs || '<p>No shots.</p>'}</main><footer>Made with Scriptdesk</footer><script>${CREW_JS}</script></body></html>`;
  };
})();
