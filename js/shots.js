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
  // 2. the frame composer: simple figures in a frame, for people who can't draw
  // ---------------------------------------------------------------------
  const PALETTE = ['#2f6fd6', '#d64541', '#2f9e66', '#8e44ad', '#e8a33d', '#4b5563'];
  const frameSize = (ratio) => (ratio >= 1 ? { W: 1600, H: Math.round(1600 / ratio) } : { W: Math.round(1600 * ratio), H: 1600 });

  // a starting composition for a shot size and the people in it
  S.defaultCompose = (size, names) => {
    size = size || 'MS';
    const heads = S.HEADS[size] || 3.6;
    const hh = 1 / heads; // head height, as a part of the frame height
    const wide = heads > 8;
    const items = [];
    const P = (name, x, face, extra) => items.push(Object.assign({ id: SD.uid(), kind: 'person', name, x, face, h: hh, y: wide ? 0.86 - 8 * hh : 0.1, color: PALETTE[items.length % PALETTE.length] }, extra || {}));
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
    return { size, items, horizon: 0.5, grid: true };
  };

  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  // one figure, drawn around its head top (0,0); u is the height of the head in pixels
  function personSVG(p, W, H, sel, labels) {
    const u = p.h * H, x = p.x * W, y = p.y * H;
    const c = p.color || '#2f6fd6';
    const side = p.face === 'left' || p.face === 'right';
    const flip = p.face === 'left' ? -1 : 1;
    const sw = side ? 0.7 : 1.05; // half shoulder width, in heads
    const hw = side ? 0.5 : 0.7; // half hip width
    const parts = [];
    // legs and body
    parts.push(`<path d="M${-hw * 0.9 * u},${3.55 * u} L${-hw * 0.75 * u},${7.9 * u} L${-0.12 * u},${7.9 * u} L0,${4.2 * u} L${0.12 * u},${7.9 * u} L${hw * 0.75 * u},${7.9 * u} L${hw * 0.9 * u},${3.55 * u} Z" fill="${c}" fill-opacity="0.85"/>`);
    parts.push(`<path d="M${-sw * u},${1.45 * u} Q${-sw * u},${1.15 * u} ${-0.3 * u},${1.08 * u} L${0.3 * u},${1.08 * u} Q${sw * u},${1.15 * u} ${sw * u},${1.45 * u} L${hw * u},${3.7 * u} L${-hw * u},${3.7 * u} Z" fill="${c}"/>`);
    // arms
    if (!side) parts.push(`<path d="M${-sw * u},${1.5 * u} L${-(sw + 0.18) * u},${3.6 * u} L${-(sw - 0.12) * u},${3.65 * u} L${-(sw - 0.25) * u},${1.9 * u} Z M${sw * u},${1.5 * u} L${(sw + 0.18) * u},${3.6 * u} L${(sw - 0.12) * u},${3.65 * u} L${(sw - 0.25) * u},${1.9 * u} Z" fill="${c}" fill-opacity="0.92"/>`);
    else parts.push(`<path d="M${-0.15 * u},${1.4 * u} L${0.25 * flip * u},${3.5 * u} L${0.02 * flip * u},${3.6 * u} L${-0.3 * flip * u},${1.6 * u} Z" fill="${c}" fill-opacity="0.75"/>`);
    // neck and head
    parts.push(`<rect x="${-0.16 * u}" y="${0.85 * u}" width="${0.32 * u}" height="${0.35 * u}" fill="${c}" fill-opacity="0.9"/>`);
    const skin = p.face === 'back' ? c : '#f1d3bd';
    parts.push(`<ellipse cx="0" cy="${0.5 * u}" rx="${0.39 * u}" ry="${0.5 * u}" fill="${skin}" stroke="${c}" stroke-width="${Math.max(2, 0.05 * u)}"/>`);
    if (p.face === 'front') parts.push(`<circle cx="${-0.14 * u}" cy="${0.46 * u}" r="${0.04 * u}" fill="#333"/><circle cx="${0.14 * u}" cy="${0.46 * u}" r="${0.04 * u}" fill="#333"/><path d="M${-0.1 * u},${0.72 * u} Q0,${0.78 * u} ${0.1 * u},${0.72 * u}" fill="none" stroke="#333" stroke-width="${Math.max(1, 0.025 * u)}"/>`);
    if (side) parts.push(`<path d="M${0.36 * flip * u},${0.42 * u} L${0.5 * flip * u},${0.56 * u} L${0.36 * flip * u},${0.62 * u} Z" fill="${skin}" stroke="${c}" stroke-width="${Math.max(1.5, 0.04 * u)}"/><circle cx="${0.2 * flip * u}" cy="${0.44 * u}" r="${0.04 * u}" fill="#333"/>`);
    // hair
    parts.push(`<path d="M${-0.39 * u},${0.45 * u} Q${-0.42 * u},${-0.02 * u} 0,${0} Q${0.42 * u},${-0.02 * u} ${0.39 * u},${0.45 * u} Q${p.face === 'back' ? 0 : 0.2 * flip * u},${0.12 * u} ${-0.39 * u},${0.45 * u} Z" fill="#3b2f2a" fill-opacity="${p.face === 'back' ? 0.85 : 0.75}"/>`);
    const label = labels && p.name ? `<text x="${x}" y="${Math.max(28, y - 12)}" text-anchor="middle" font-family="system-ui,sans-serif" font-weight="700" font-size="${Math.max(22, Math.min(44, u * 0.32))}" fill="${c}" stroke="#fff" stroke-width="5" paint-order="stroke">${esc(p.name)}</text>` : '';
    const ring = sel ? `<rect x="${x - (sw + 0.3) * u}" y="${y - 0.15 * u}" width="${2 * (sw + 0.3) * u}" height="${8.2 * u}" fill="none" stroke="#0d74ce" stroke-width="4" stroke-dasharray="12 8"/>` : '';
    return `<g data-item="${esc(p.id)}" style="cursor:move"><g transform="translate(${x} ${y})">${parts.join('')}</g>${ring}${label}</g>`;
  }
  function boxSVG(b, W, H, sel, labels) {
    const w = b.w * W, hh = b.hgt * H, x = b.x * W - w / 2, y = b.y * H - hh / 2;
    return `<g data-item="${esc(b.id)}" style="cursor:move"><rect x="${x}" y="${y}" width="${w}" height="${hh}" rx="10" fill="${b.color || '#c9a77c'}" fill-opacity="0.8" stroke="#6b5030" stroke-width="4"/>${labels && b.name ? `<text x="${x + w / 2}" y="${y + hh / 2}" text-anchor="middle" dominant-baseline="middle" font-family="system-ui,sans-serif" font-weight="700" font-size="34" fill="#3b2a14">${esc(b.name)}</text>` : ''}${sel ? `<rect x="${x - 8}" y="${y - 8}" width="${w + 16}" height="${hh + 16}" fill="none" stroke="#0d74ce" stroke-width="4" stroke-dasharray="12 8"/>` : ''}</g>`;
  }
  function arrowSVG(a, W, H, sel) {
    const x1 = a.x1 * W, y1 = a.y1 * H, x2 = a.x2 * W, y2 = a.y2 * H;
    const ang = Math.atan2(y2 - y1, x2 - x1), L = 38;
    const p = (da) => `${x2 - L * Math.cos(ang + da)},${y2 - L * Math.sin(ang + da)}`;
    const handles = sel ? `<circle data-end="1" data-item="${esc(a.id)}" cx="${x1}" cy="${y1}" r="16" fill="#fff" stroke="#0d74ce" stroke-width="4" style="cursor:grab"/><circle data-end="2" data-item="${esc(a.id)}" cx="${x2}" cy="${y2}" r="16" fill="#fff" stroke="#0d74ce" stroke-width="4" style="cursor:grab"/>` : '';
    return `<g data-item="${esc(a.id)}" style="cursor:move"><line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="transparent" stroke-width="40"/><line x1="${x1}" y1="${y1}" x2="${x2 - Math.cos(ang) * 20}" y2="${y2 - Math.sin(ang) * 20}" stroke="${a.color || '#d64541'}" stroke-width="10" stroke-dasharray="26 16" stroke-linecap="round"/><path d="M${x2},${y2} L${p(0.42)} L${p(-0.42)} Z" fill="${a.color || '#d64541'}"/></g>${handles}`;
  }
  S.composeSVG = (c, ratio, opts = {}) => {
    const { W, H } = frameSize(ratio);
    const bg = opts.transparent ? '' : `<rect width="${W}" height="${H}" fill="#eef1f4"/><rect y="${c.horizon * H}" width="${W}" height="${H - c.horizon * H}" fill="#dfe3e8"/><line x1="0" y1="${c.horizon * H}" x2="${W}" y2="${c.horizon * H}" stroke="#b9c0c8" stroke-width="3"/>`;
    const photo = opts.photo ? `<image href="${esc(opts.photo)}" width="${W}" height="${H}" preserveAspectRatio="xMidYMid slice"/>` : '';
    const grid = opts.grid ? `<g stroke="#0d74ce" stroke-opacity="0.45" stroke-width="2"><line x1="${W / 3}" y1="0" x2="${W / 3}" y2="${H}"/><line x1="${(2 * W) / 3}" y1="0" x2="${(2 * W) / 3}" y2="${H}"/><line x1="0" y1="${H / 3}" x2="${W}" y2="${H / 3}"/><line x1="0" y1="${(2 * H) / 3}" x2="${W}" y2="${(2 * H) / 3}"/></g><rect x="${W * 0.05}" y="${H * 0.05}" width="${W * 0.9}" height="${H * 0.9}" fill="none" stroke="#d64541" stroke-opacity="0.4" stroke-width="2" stroke-dasharray="10 8"/>` : '';
    // far people first, so closer (bigger) ones stand in front
    const items = c.items.slice().sort((a, b) => (a.kind === 'person' ? a.h : 0.2) - (b.kind === 'person' ? b.h : 0.2));
    const body = items.map((it) => (it.kind === 'person' ? personSVG(it, W, H, opts.sel === it.id, opts.labels !== false) : it.kind === 'box' ? boxSVG(it, W, H, opts.sel === it.id, opts.labels !== false) : arrowSVG(it, W, H, opts.sel === it.id))).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${bg}${photo}${body}${grid}</svg>`;
  };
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

  // ctx: { no, names: [people in the scene], changed(), sync(field) }
  S.compose = async (d, shot, ctx) => {
    const { h, modal } = U();
    const ratio = SD.FRAME_RATIOS[d.ratio] || 16 / 9;
    const { W, H } = frameSize(ratio);
    const people = ctx.names || [];
    // people named in the caption come first
    const inCaption = people.filter((n) => new RegExp('\\b' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i').test(shot.caption || ''));
    const pick = (inCaption.length ? inCaption.concat(people.filter((n) => !inCaption.includes(n))) : people).slice(0, 4);
    let c = shot.compose ? JSON.parse(JSON.stringify(shot.compose)) : S.defaultCompose(shot.shotType || 'MS', shot.shotType === 'OTS' || shot.shotType === '2S' ? pick : pick.slice(0, inCaption.length > 1 ? inCaption.length : 1));
    let sel = null;
    let showPhoto = !!shot.image;
    const stage = h('div', { class: 'fc-stage', style: `aspect-ratio:${W}/${H}` });
    const side = h('div', { class: 'fc-side' });
    const sizeSel = h('select', { class: 'select', title: 'Shot size', onchange: () => { c = Object.assign(S.defaultCompose(sizeSel.value, c.items.filter((x) => x.kind === 'person').map((x) => x.name).filter(Boolean)), { grid: c.grid, horizon: c.horizon }); sel = null; draw(); } },
      ['ECU', 'CU', 'MCU', 'MS', 'MWS', 'FS', 'WS', 'VWS', 'EWS', 'OTS', '2S', 'POV', 'INS'].map((k) => h('option', { value: k, selected: k === c.size }, k + ' · ' + SD.shotTypeLabel(k))));
    const draw = () => {
      stage.innerHTML = S.composeSVG(c, ratio, { sel, grid: c.grid, photo: showPhoto ? shot.image : '', transparent: showPhoto && !!shot.image });
      drawSide();
    };
    const it = () => c.items.find((x) => x.id === sel);
    const drawSide = () => {
      const x = it();
      const kids = [];
      kids.push(h('label', { class: 'lbl' }, 'Shot size'), sizeSel,
        h('p', { class: 'muted small' }, 'Changing the size sets the people up again for it.'),
        h('div', { class: 'row-gap' },
          h('button', { class: 'btn small', onclick: () => addPerson() }, '+ Person'),
          h('button', { class: 'btn small', onclick: () => { const b = { id: SD.uid(), kind: 'box', name: 'object', x: 0.5, y: 0.7, w: 0.18, hgt: 0.16, color: '#c9a77c' }; c.items.push(b); sel = b.id; draw(); } }, '+ Object'),
          h('button', { class: 'btn small', title: 'Where someone or the camera moves', onclick: () => { const a = { id: SD.uid(), kind: 'arrow', x1: 0.3, y1: 0.75, x2: 0.7, y2: 0.75, color: '#d64541' }; c.items.push(a); sel = a.id; draw(); } }, '+ Arrow')),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: c.grid, onchange: (e) => { c.grid = e.target.checked; draw(); } }), ' Thirds and safe area'),
        h('label', { class: 'lbl' }, 'Horizon'),
        h('input', { type: 'range', min: 0.15, max: 0.85, step: 0.01, value: c.horizon, oninput: (e) => { c.horizon = +e.target.value; draw(); } }),
        shot.image ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: showPhoto, onchange: (e) => { showPhoto = e.target.checked; draw(); } }), ' Over the picture') : null);
      if (x) {
        kids.push(h('hr', {}));
        if (x.kind !== 'arrow') {
          const nameIn = h('input', { class: 'input', value: x.name || '', list: 'fc-names', placeholder: x.kind === 'person' ? 'Who' : 'What', oninput: (e) => { x.name = e.target.value; stage.innerHTML = S.composeSVG(c, ratio, { sel, grid: c.grid, photo: showPhoto ? shot.image : '', transparent: showPhoto && !!shot.image }); } });
          kids.push(h('label', { class: 'lbl' }, x.kind === 'person' ? 'Person' : 'Object'), nameIn, h('datalist', { id: 'fc-names' }, people.map((n) => h('option', { value: n }))));
        }
        if (x.kind === 'person') {
          kids.push(h('label', { class: 'lbl' }, 'Facing'),
            h('div', { class: 'seg' }, [['left', '← Left'], ['front', 'Camera'], ['right', 'Right →'], ['back', 'Away']].map(([k, l]) => h('button', { class: 'btn small' + (x.face === k ? ' primary' : ''), onclick: () => { x.face = k; draw(); } }, l))),
            h('label', { class: 'lbl' }, 'Closer / further'),
            h('input', { type: 'range', min: 0.01, max: 1.6, step: 0.005, value: x.h, oninput: (e) => { const old = x.h; x.h = +e.target.value; x.y += (old - x.h) * 0.0; draw(); } }));
        }
        if (x.kind === 'box') kids.push(h('label', { class: 'lbl' }, 'Size'), h('input', { type: 'range', min: 0.04, max: 0.9, step: 0.01, value: x.w, oninput: (e) => { const k = +e.target.value / x.w; x.w *= k; x.hgt *= k; draw(); } }));
        kids.push(h('label', { class: 'lbl' }, 'Colour'), h('div', { class: 'swatches' }, PALETTE.concat(['#c9a77c', '#222']).map((col) => h('button', { class: 'swatch' + (x.color === col ? ' on' : ''), style: `background:${col}`, 'aria-label': 'Colour ' + col, onclick: () => { x.color = col; draw(); } }))),
          h('div', { class: 'row-gap' },
            h('button', { class: 'btn small', onclick: () => { const k = Object.assign(JSON.parse(JSON.stringify(x)), { id: SD.uid() }); if (k.kind === 'arrow') { k.y1 += 0.05; k.y2 += 0.05; } else k.x = Math.min(0.95, k.x + 0.08); c.items.push(k); sel = k.id; draw(); } }, 'Duplicate'),
            h('button', { class: 'btn small danger', onclick: () => { c.items.splice(c.items.indexOf(x), 1); sel = null; draw(); } }, 'Remove')));
      } else kids.push(h('p', { class: 'muted small' }, 'Drag people to move them. Click one to turn them, bring them closer or rename them. The scroll wheel also brings someone closer.'));
      side.replaceChildren(...kids.flat().filter(Boolean));
    };
    const addPerson = () => {
      const used = new Set(c.items.map((x) => x.name));
      const name = people.find((n) => !used.has(n)) || 'Person ' + (c.items.filter((x) => x.kind === 'person').length + 1);
      const base = c.items.find((x) => x.kind === 'person');
      const p = { id: SD.uid(), kind: 'person', name, x: 0.5, face: 'front', h: base ? base.h : 1 / (S.HEADS[c.size] || 3.6), y: base ? base.y : 0.15, color: PALETTE[c.items.length % PALETTE.length] };
      c.items.push(p); sel = p.id; draw();
    };
    // dragging
    let drag = null;
    const pt = (e) => { const r = stage.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }; };
    stage.addEventListener('pointerdown', (e) => {
      const g = e.target.closest('[data-item]');
      const id = g && g.dataset.item;
      const x = id && c.items.find((k) => k.id === id);
      if (!x) { sel = null; draw(); return; }
      e.preventDefault();
      stage.setPointerCapture(e.pointerId);
      const p = pt(e);
      drag = { x, end: g.dataset.end, p, orig: JSON.parse(JSON.stringify(x)) };
      if (sel !== id) { sel = id; draw(); }
    });
    stage.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const p = pt(e), dx = p.x - drag.p.x, dy = p.y - drag.p.y, o = drag.orig, x = drag.x;
      if (x.kind === 'arrow') {
        if (drag.end !== '2') { x.x1 = o.x1 + dx; x.y1 = o.y1 + dy; }
        if (drag.end !== '1') { x.x2 = o.x2 + dx; x.y2 = o.y2 + dy; }
      } else { x.x = o.x + dx; x.y = o.y + dy; }
      stage.innerHTML = S.composeSVG(c, ratio, { sel, grid: c.grid, photo: showPhoto ? shot.image : '', transparent: showPhoto && !!shot.image });
    });
    const up = () => { if (drag) { drag = null; drawSide(); } };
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
      draw();
    }, { passive: false });
    draw();
    const ok = await modal({
      title: 'Compose shot ' + (ctx.no || ''),
      wide: true,
      body: h('div', { class: 'fc' }, h('div', { class: 'fc-main' }, stage), side),
      buttons: [{ label: 'Cancel', value: false }, shot.composed ? { label: 'Remove', value: 'remove', danger: true } : null, { label: 'Use this frame', value: true, primary: true }].filter(Boolean),
    });
    if (ok === 'remove') { shot.composed = ''; delete shot.compose; ctx.changed(); ctx.sync('composed'); return; }
    if (!ok) return;
    const transparent = !!shot.image;
    shot.composed = await S.svgToPng(S.composeSVG(c, ratio, { transparent, labels: true }), W, H);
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
  const PHONE_MM = 26; // a phone's main camera, in full-frame terms
  const SENSORS = [['ff', 'Full frame', 1], ['s35', 'Super 35 (most cinema cameras)', 1.5], ['mft', 'Micro Four Thirds', 2], ['phone', 'Phone (full-frame equivalent)', 1]];
  // ctx: { list: [{ shot, no, seq }], at, ratio, save(shot, dataUrl, lens) }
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
    const video = h('video', { class: 'vf-video', autoplay: true, muted: true, playsInline: true });
    video.setAttribute('playsinline', '');
    video.srcObject = stream;
    const stage = h('div', { class: 'vf-stage' }, video);
    const frameBox = h('div', { class: 'vf-frame' });
    stage.append(frameBox);
    const info = h('div', { class: 'vf-info' });
    const warn = h('div', { class: 'vf-warn' });
    const flash = h('div', { class: 'vf-flash' });
    stage.append(flash);
    const lensRow = h('div', { class: 'vf-lenses' });
    const crop = () => (SENSORS.find((s) => s[0] === sensor) || SENSORS[1])[2];
    const zoom = () => (lens * crop()) / PHONE_MM;
    const layout = () => {
      const z = zoom();
      video.style.transform = `scale(${Math.max(1, z)})`;
      const portrait = stage.clientHeight > stage.clientWidth && ctx.ratio > 1;
      warn.textContent = [z < 1 ? `${lens}mm on this camera is wider than your phone can see — you see about ${Math.round(PHONE_MM / crop())}mm.` : '', portrait ? 'Turn your phone sideways for a bigger frame.' : ''].filter(Boolean).join(' ');
      const sw = stage.clientWidth, sh = stage.clientHeight, r = ctx.ratio;
      let fw = sw, fh = sw / r;
      if (fh > sh) { fh = sh; fw = sh * r; }
      Object.assign(frameBox.style, { width: fw + 'px', height: fh + 'px', left: (sw - fw) / 2 + 'px', top: (sh - fh) / 2 + 'px' });
      lensRow.replaceChildren(...[14, 18, 24, 28, 35, 50, 65, 85, 100, 135].map((mm) => h('button', { class: 'vf-lens' + (mm === lens ? ' on' : ''), onclick: () => { lens = mm; save(); layout(); } }, mm)));
    };
    const save = () => { try { localStorage.setItem('scriptdesk.viewfinder', JSON.stringify({ sensor, lens, autoNext })); } catch (e) { /* private mode */ } };
    const showShot = () => {
      const x = ctx.list[at];
      info.replaceChildren(...[h('b', {}, x.no), ' ', h('span', {}, [x.shot.shotType, x.shot.lens].filter(Boolean).join(' · ')), h('div', { class: 'vf-cap' }, x.shot.caption || ''), x.shot.image ? h('span', { class: 'vf-has' }, '✓ has a picture') : null].filter(Boolean));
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
      ctx.save(ctx.list[at].shot, cv.toDataURL('image/jpeg', 0.86), lens + 'mm');
      if (autoNext && at < ctx.list.length - 1) { at++; showShot(); } else showShot();
    };
    const close = () => { stream.getTracks().forEach((t) => t.stop()); window.removeEventListener('resize', layout); document.removeEventListener('keydown', onKey, true); overlay.remove(); };
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); capture(); } else if (e.key === 'ArrowRight') { at = Math.min(ctx.list.length - 1, at + 1); showShot(); } else if (e.key === 'ArrowLeft') { at = Math.max(0, at - 1); showShot(); } };
    const overlay = h('div', { class: 'vf', role: 'dialog', 'aria-label': 'Viewfinder' },
      h('div', { class: 'vf-top' }, info, h('button', { class: 'btn ghost vf-x', 'aria-label': 'Close', onclick: close }, '✕')),
      stage,
      h('div', { class: 'vf-bottom' },
        warn,
        lensRow,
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
    const total = ctx.list.reduce((n, x) => n + shotLen(x.shot), 0);
    const ok = await modal({ title: 'Animatic as a video', body: h('div', { class: 'print-opts' },
      h('p', { class: 'muted small' }, `${ctx.list.length} shots, ${SD.formatSeconds(total / 1000)}. The video records in real time, so this takes as long as the animatic. Keep this tab open.`),
      h('label', { class: 'check' }, cNum, ' Shot numbers'),
      h('label', { class: 'check' }, cSub, ' Dialogue as subtitles'),
      h('label', { class: 'check' }, cGuide, ctx.guide ? ' Guide track (your recorded sound)' : ' Guide track — record one in Play first'),
      h('p', { class: 'muted small' }, 'Voices read by the browser can’t be recorded into the file; record a guide track for sound.')),
      buttons: [{ label: 'Cancel', value: false }, { label: 'Record video', value: true, primary: true }] });
    if (!ok) return;
    const W = ctx.ratio >= 1 ? 1280 : Math.round(1280 * ctx.ratio), H = ctx.ratio >= 1 ? Math.round(1280 / ctx.ratio) : 1280;
    const cv = h('canvas', { width: W, height: H });
    const g = cv.getContext('2d');
    const imgs = await Promise.all(ctx.list.map(async (x) => ({ image: await loadImg(x.shot.image), composed: await loadImg(x.shot.composed), drawing: await loadImg(x.shot.drawing) })));
    const stream = cv.captureStream(30);
    let audio = null, ac = null;
    if (cGuide.checked && ctx.guide) {
      audio = new Audio(ctx.guide.src);
      ac = new (window.AudioContext || window.webkitAudioContext)();
      const src = ac.createMediaElementSource(audio);
      const dest = ac.createMediaStreamDestination();
      src.connect(dest);
      dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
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
    let cur = -1;
    const t0 = performance.now();
    const gFrom = audio ? Math.max(0, ctx.list.findIndex((x) => x.shot.id === ctx.guide.from)) : 0;
    let audioOn = false;
    rec.start(500);
    let timer;
    const done = new Promise((res) => { timer = setInterval(() => {
      const t = performance.now() - t0;
      if (t >= total) { res(); return; }
      if (audio && !audioOn && t >= starts[gFrom]) { audioOn = true; audio.currentTime = (t - starts[gFrom]) / 1000; audio.play().catch(() => {}); }
      let i = cur < 0 ? 0 : cur;
      while (i < ctx.list.length - 1 && starts[i + 1] <= t) i++;
      if (i !== cur) { cur = i; drawShot(g, W, H, ctx.list[i], imgs[i], opts); }
      else g.fillRect(0, 0, 1, 1); // keep frames coming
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
})();
