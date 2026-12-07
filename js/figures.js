/* Scriptdesk — posable figures, like a wooden drawing mannequin.
   A figure is a skeleton of joints with angles. Pick a ready pose, then drag
   hands, feet, elbows, knees, the head or the chest to change it, and give it
   a face. Everything is measured in head heights; a standing figure is 7.9
   heads tall, its head top at (0, 0). */
(() => {
  const SD = (window.SD = window.SD || {});
  const F = (SD.figures = {});

  const LEN = { spine: 2.75, u: 1.45, f: 1.35, t: 2.0, s: 2.0 };
  const PELVIS = 3.9;
  const KEYS = ['spine', 'neck', 'a1u', 'a1f', 'a2u', 'a2f', 'l1t', 'l1s', 'l2t', 'l2s', 'tilt', 'dx', 'dy'];
  const rad = (a) => (a * Math.PI) / 180;
  const deg = (r) => (r * 180) / Math.PI;
  // an angle of 0 points down, 90 points forward (right), 180 up
  const dir = (a) => [Math.sin(rad(a)), Math.cos(rad(a))];
  const ang = (dx, dy) => deg(Math.atan2(dx, dy));
  const norm = (a) => ((((a + 180) % 360) + 360) % 360) - 180;
  const add = (p, v, k) => [p[0] + v[0] * k, p[1] + v[1] * k];
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const isSide = (face) => face === 'left' || face === 'right';
  const boneLen = (pose, key) => LEN[key[2]] * ((pose.len && pose.len[key]) || 1);

  F.blank = () => ({ spine: 0, neck: 0, a1u: 0, a1f: 0, a2u: 0, a2f: 0, l1t: 0, l1s: 0, l2t: 0, l2s: 0, tilt: 0, dx: 0, dy: 0 });

  // where every joint is, in head heights, not mirrored (facing right)
  F.skeleton = (pose, face) => {
    const q = Object.assign(F.blank(), pose);
    const side = isSide(face);
    const sw = side ? 0.12 : 0.74;
    const hw = side ? 0.08 : 0.36;
    const P = [q.dx, PELVIS + q.dy];
    const spA = 180 + q.tilt - q.spine; // + leans forward
    const chest = add(P, dir(spA), LEN.spine);
    const across = dir(spA - 90);
    const sh1 = add(chest, across, -sw), sh2 = add(chest, across, sw);
    const headA = spA - q.neck;
    const head = add(chest, dir(headA), 0.68);
    const hipAcross = dir(q.tilt + 90);
    const hip1 = add(P, hipAcross, -hw), hip2 = add(P, hipAcross, hw);
    const limb = (root, base, ku, kf) => {
      const u = base + q[ku];
      const mid = add(root, dir(u), boneLen(q, ku));
      const f = u + q[kf];
      return { root, mid, end: add(mid, dir(f), boneLen(q, kf)), u, f, base, ku, kf };
    };
    return {
      P, chest, head, headA, spA, across, hipAcross,
      a1: limb(sh1, spA - 180, 'a1u', 'a1f'), a2: limb(sh2, spA - 180, 'a2u', 'a2f'),
      l1: limb(hip1, q.tilt, 'l1t', 'l1s'), l2: limb(hip2, q.tilt, 'l2t', 'l2s'),
    };
  };

  // move a hand or foot to a point; the elbow or knee bends the way it already bends
  F.ik = (pose, face, limb, target) => {
    const L = F.skeleton(pose, face)[limb];
    const L1 = boneLen(pose, L.ku), L2 = boneLen(pose, L.kf);
    const dx = target[0] - L.root[0], dy = target[1] - L.root[1];
    const d = Math.hypot(dx, dy) || 0.001;
    const dd = clamp(d, Math.abs(L1 - L2) + 0.02, L1 + L2 - 0.02);
    const aT = ang(dx, dy);
    const A = deg(Math.acos(clamp((L1 * L1 + dd * dd - L2 * L2) / (2 * L1 * dd), -1, 1)));
    const cur = pose[L.kf] || 0;
    const bend = cur > 0.5 ? 1 : cur < -0.5 ? -1 : limb[0] === 'a' ? 1 : -1;
    const u = aT - bend * A;
    const mid = add(L.root, dir(u), L1);
    const T = add(L.root, [dx / d, dy / d], dd);
    const f = ang(T[0] - mid[0], T[1] - mid[1]);
    pose[L.ku] = Math.round(norm(u - L.base));
    pose[L.kf] = Math.round(norm(f - u)) || bend;
  };
  // turn one bone so it points at a point
  F.aim = (pose, face, joint, target) => {
    const sk = F.skeleton(pose, face);
    if (joint === 'head') { pose.neck = Math.round(clamp(norm(sk.spA - ang(target[0] - sk.chest[0], target[1] - sk.chest[1])), -80, 80)); return; }
    if (joint === 'chest') { pose.spine = Math.round(clamp(norm(180 + (pose.tilt || 0) - ang(target[0] - sk.P[0], target[1] - sk.P[1])), -110, 110)); return; }
    const L = sk[joint];
    pose[L.ku] = Math.round(norm(ang(target[0] - L.root[0], target[1] - L.root[1]) - L.base));
  };

  // ---------------------------------------------------------------------
  // ready poses. Side views swing forward and back; front views spread out.
  // ---------------------------------------------------------------------
  const P = (id, label, side, front) => ({ id, label, side, front: front || side });
  F.POSES = [
    P('stand', 'Stand', { a1u: -4, a1f: 8, a2u: 5, a2f: 10 }, { a1u: -7, a1f: -4, a2u: 7, a2f: 4, l1t: -2, l2t: 2 }),
    P('walk', 'Walk', { spine: 4, a1u: 26, a1f: 28, a2u: -24, a2f: 14, l1t: 24, l1s: -6, l2t: -18, l2s: -32 }, { a1u: -4, a1f: -12, a2u: 11, a2f: 14, l1t: -1, l2t: 6, l2s: -4, len: { l2s: 0.9 } }),
    P('run', 'Run', { spine: 16, a1u: 55, a1f: 85, a2u: -42, a2f: 95, l1t: 64, l1s: -78, l2t: -26, l2s: -88, dy: -0.25 }, { a1u: -24, a1f: 115, a2u: 30, a2f: -100, l1t: -6, l2t: 8, l2s: -6, len: { l2t: 0.6, a1u: 0.8, a2u: 0.8 } }),
    P('sit', 'Sit', { a1u: 24, a1f: 52, a2u: 28, a2f: 48, l1t: 88, l1s: -88, l2t: 84, l2s: -84, dy: 2 }, { a1u: -4, a1f: 30, a2u: 4, a2f: -30, l1t: -10, l2t: 10, dy: 1.5, len: { l1t: 0.25, l2t: 0.25, a1u: 0.9, a2u: 0.9 } }),
    P('kneel', 'Kneel', { a1u: 12, a1f: 30, a2u: 18, a2f: 40, l1t: 90, l1s: -90, l2t: 0, l2s: -90, dy: 2 }, { a1u: -6, a1f: 10, a2u: 6, a2f: -10, l1t: -12, l2t: 8, dy: 1.45, len: { l1t: 0.3, l2s: 0.2 } }),
    P('crouch', 'Crouch', { spine: 35, neck: -25, a1u: 60, a1f: 30, a2u: 52, a2f: 38, l1t: 110, l1s: -150, l2t: 96, l2s: -140, dy: 3.1 }, { spine: 0, a1u: -20, a1f: 60, a2u: 20, a2f: -60, l1t: -40, l1s: 60, l2t: 40, l2s: -60, dy: 1.9, len: { l1t: 0.75, l2t: 0.75 } }),
    P('lie', 'Lie down', { tilt: 90, dy: 3.55, a1u: -4, a2u: 4 }),
    P('point', 'Point', { spine: 3, a1u: -4, a1f: 8, a2u: 84, a2f: 4 }, { a1u: -7, a1f: -4, a2u: 86, a2f: 2 }),
    P('wave', 'Wave', { a1u: -4, a1f: 8, a2u: 150, a2f: 24 }, { a1u: -7, a1f: -4, a2u: 128, a2f: 38 }),
    P('hips', 'Hands on hips', { a1u: -6, a1f: 10, a2u: -36, a2f: 104 }, { a1u: -38, a1f: 106, a2u: 38, a2f: -106 }),
    P('crossed', 'Arms crossed', { a1u: 10, a1f: 82, a2u: 14, a2f: 86 }, { a1u: -4, a1f: 108, a2u: 4, a2f: -104 }),
    P('phone', 'On the phone', { a1u: -4, a1f: 8, a2f: 1, ik: { a2: [0.22, 0.62] } }, { a1u: -7, a1f: -4, a2f: -1, len: { a2u: 0.6 }, ik: { a2: [0.5, 0.62] } }),
    P('think', 'Thinking', { a1u: 8, a1f: 80, a2f: 1, neck: 8, ik: { a2: [0.34, 0.98] } }, { a1u: -4, a1f: 100, a2f: -1, len: { a2u: 0.75 }, ik: { a2: [0.12, 1.0] } }),
    P('reach', 'Reach out', { spine: 14, a1u: 78, a1f: 6, a2u: 88, a2f: 2 }, { a1u: -26, a1f: -6, a2u: 26, a2f: 6, len: { a1u: 0.55, a2u: 0.55, a1f: 0.6, a2f: 0.6 } }),
    P('up', 'Hands up', { a1u: 168, a1f: -6, a2u: 176, a2f: -4 }, { a1u: -150, a1f: -18, a2u: 150, a2f: 18 }),
    P('cower', 'Cower', { spine: 24, neck: -14, a1f: 1, a2f: 1, l1t: 22, l1s: -34, l2t: 8, l2s: -26, dy: 0.45, ik: { a1: [1.75, 1.0], a2: [1.85, 1.4] } }, { neck: 10, a1f: 1, a2f: -1, l1t: -8, l1s: 10, l2t: 8, l2s: -10, dy: 0.2, ik: { a1: [-0.34, 0.25], a2: [0.34, 0.25] } }),
    P('fall', 'Fall', { tilt: -50, spine: -20, a1u: 140, a1f: 30, a2u: 110, a2f: 40, l1t: 30, l1s: -40, l2t: -10, l2s: -20, dy: 1.6, dx: 1.2 }, { tilt: 24, a1u: -120, a1f: -20, a2u: 100, a2f: 30, l1t: -14, l2t: 30, l2s: -30, dy: 0.45 }),
    P('hug', 'Hug / hold', { spine: 6, a1u: 60, a1f: 70, a2u: 64, a2f: 74 }, { a1u: -20, a1f: 110, a2u: 20, a2f: -110, len: { a1u: 0.8, a2u: 0.8 } }),
  ];
  F.preset = (id, face) => {
    const def = F.POSES.find((x) => x.id === id) || F.POSES[0];
    const src = isSide(face) ? def.side : def.front;
    const p = Object.assign(F.blank(), JSON.parse(JSON.stringify(src)));
    const ik = p.ik;
    delete p.ik;
    if (ik) for (const k of Object.keys(ik)) F.ik(p, face, k, ik[k]);
    p.preset = def.id;
    return p;
  };

  // ---------------------------------------------------------------------
  // faces
  // ---------------------------------------------------------------------
  F.EXPRESSIONS = [
    ['neutral', '😐', 'Neutral', { brow: 'flat', eye: 'open', mouth: 'flat' }],
    ['happy', '🙂', 'Happy', { brow: 'flat', eye: 'open', mouth: 'smile', blush: 1 }],
    ['laugh', '😆', 'Laughing', { brow: 'up', eye: 'happy', mouth: 'laugh' }],
    ['sad', '🙁', 'Sad', { brow: 'sad', eye: 'open', mouth: 'frown' }],
    ['crying', '😭', 'Crying', { brow: 'sad', eye: 'closed', mouth: 'frown', tears: 1 }],
    ['angry', '😠', 'Angry', { brow: 'angry', eye: 'open', mouth: 'grit' }],
    ['shout', '😡', 'Shouting', { brow: 'angry', eye: 'squint', mouth: 'shout' }],
    ['scared', '😨', 'Scared', { brow: 'sad', eye: 'wide', mouth: 'wavy', sweat: 1 }],
    ['surprised', '😮', 'Surprised', { brow: 'up', eye: 'wide', mouth: 'o' }],
    ['worried', '😟', 'Worried', { brow: 'sad', eye: 'open', mouth: 'wavy' }],
    ['thinking', '🤔', 'Thinking', { brow: 'one', eye: 'open', mouth: 'side' }],
    ['determined', '😤', 'Determined', { brow: 'angry', eye: 'squint', mouth: 'flat' }],
    ['disgust', '🤢', 'Disgusted', { brow: 'angry', eye: 'squint', mouth: 'wavy' }],
    ['sleepy', '😴', 'Eyes closed', { brow: 'flat', eye: 'closed', mouth: 'small' }],
  ];
  const INK = '#2b2b2b', MOUTH = '#7a2f2f', SKIN = '#f1d3bd', HAIR = '#3b2f2a';
  // the face in head units: the head is an ellipse 0.78 wide and 1 high around (0,0)
  function faceSVG(exprId, view) {
    const e = (F.EXPRESSIONS.find((x) => x[0] === exprId) || F.EXPRESSIONS[0])[3];
    const side = view === 'side';
    const eyes = side ? [0.2] : [-0.15, 0.15];
    const sw = 0.032;
    const out = [];
    const ln = (d, w) => `<path d="${d}" fill="none" stroke="${INK}" stroke-width="${w || sw}" stroke-linecap="round"/>`;
    if (e.blush) out.push(...eyes.map((x) => `<ellipse cx="${x + (side ? 0.02 : x > 0 ? 0.07 : -0.07)}" cy="0.13" rx="0.08" ry="0.045" fill="#f08a8a" fill-opacity="0.55"/>`));
    eyes.forEach((x, i) => {
      const y = -0.02;
      if (e.eye === 'wide') out.push(`<circle cx="${x}" cy="${y}" r="0.085" fill="#fff" stroke="${INK}" stroke-width="0.025"/><circle cx="${x}" cy="${y}" r="0.038" fill="${INK}"/>`);
      else if (e.eye === 'closed') out.push(ln(`M${x - 0.07},${y} Q${x},${y + 0.055} ${x + 0.07},${y}`));
      else if (e.eye === 'happy') out.push(ln(`M${x - 0.07},${y + 0.03} Q${x},${y - 0.07} ${x + 0.07},${y + 0.03}`));
      else if (e.eye === 'squint') out.push(ln(`M${x - 0.07},${y} L${x + 0.07},${y}`, 0.04));
      else out.push(`<circle cx="${x}" cy="${y}" r="0.045" fill="${INK}"/>`);
      // eyebrow: inner end towards the middle of the face
      const inner = side ? x - 0.08 : x - Math.sign(x) * 0.07;
      const outer = side ? x + 0.1 : x + Math.sign(x) * 0.1;
      let yi = -0.17, yo = -0.17;
      const kind = e.brow === 'one' ? (i === eyes.length - 1 ? 'up' : 'flat') : e.brow;
      if (kind === 'angry') { yi = -0.11; yo = -0.2; }
      if (kind === 'sad') { yi = -0.23; yo = -0.14; }
      if (kind === 'up') { yi = -0.25; yo = -0.23; }
      out.push(ln(`M${inner},${yi} Q${(inner + outer) / 2},${Math.min(yi, yo) - 0.03} ${outer},${yo}`, 0.04));
      if (e.tears) out.push(`<path d="M${x},${y + 0.08} q0.045,0.08 0,0.12 q-0.045,-0.04 0,-0.12Z" fill="#5aa9e6"/>`);
    });
    // mouth
    const mx = side ? 0.2 : 0, my = 0.22, k = side ? 0.6 : 1;
    const X = (v) => mx + v * k;
    switch (e.mouth) {
      case 'smile': out.push(ln(`M${X(-0.12)},${my - 0.02} Q${X(0)},${my + 0.1} ${X(0.12)},${my - 0.02}`)); break;
      case 'frown': out.push(ln(`M${X(-0.11)},${my + 0.04} Q${X(0)},${my - 0.06} ${X(0.11)},${my + 0.04}`)); break;
      case 'laugh': out.push(`<path d="M${X(-0.13)},${my - 0.03} Q${X(0)},${my + 0.2} ${X(0.13)},${my - 0.03} Z" fill="${MOUTH}" stroke="${INK}" stroke-width="0.02" stroke-linejoin="round"/>`); break;
      case 'o': out.push(`<ellipse cx="${X(0)}" cy="${my + 0.01}" rx="${0.06 * k}" ry="0.08" fill="${MOUTH}"/>`); break;
      case 'small': out.push(`<ellipse cx="${X(0)}" cy="${my}" rx="${0.035 * k}" ry="0.03" fill="${MOUTH}"/>`); break;
      case 'shout': out.push(`<ellipse cx="${X(0)}" cy="${my + 0.02}" rx="${0.11 * k}" ry="0.1" fill="${MOUTH}"/><path d="M${X(-0.08)},${my - 0.05} L${X(0.08)},${my - 0.05}" stroke="#fff" stroke-width="0.03"/>`); break;
      case 'grit': out.push(`<rect x="${X(-0.11)}" y="${my - 0.04}" width="${0.22 * k}" height="0.08" rx="0.02" fill="#fff" stroke="${INK}" stroke-width="0.022"/><path d="M${X(-0.11)},${my} L${X(0.11)},${my}" stroke="${INK}" stroke-width="0.015"/>`); break;
      case 'wavy': out.push(ln(`M${X(-0.12)},${my} Q${X(-0.06)},${my - 0.05} ${X(0)},${my} Q${X(0.06)},${my + 0.05} ${X(0.12)},${my}`)); break;
      case 'side': out.push(ln(`M${X(-0.08)},${my + 0.03} Q${X(0.02)},${my + 0.03} ${X(0.11)},${my - 0.04}`)); break;
      default: out.push(ln(`M${X(-0.1)},${my} L${X(0.1)},${my}`));
    }
    if (e.sweat) out.push(`<path d="M${side ? -0.22 : 0.3},-0.3 q0.05,0.09 0,0.13 q-0.05,-0.04 0,-0.13Z" fill="#7cc4f2" stroke="#4a95c9" stroke-width="0.012"/>`);
    return out.join('');
  }

  const shade = (hex, k) => {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return hex;
    const n = parseInt(m[1], 16);
    const f = (v) => Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k);
    return '#' + [n >> 16, (n >> 8) & 255, n & 255].map((v) => f(v).toString(16).padStart(2, '0')).join('');
  };

  // the figure as SVG, in frame pixels. p: { x, y, h, face, pose, expr, color }
  // returns { svg, box: [x0, y0, x1, y1], top: [x, y], handles }
  F.render = (p, W, H, o = {}) => {
    const u = p.h * H, X0 = p.x * W, Y0 = p.y * H;
    const s = p.face === 'left' ? -1 : 1;
    const face = p.face || 'front';
    const side = isSide(face);
    const pose = p.pose || F.preset('stand', face);
    const sk = F.skeleton(pose, face);
    const px = (pt) => [X0 + s * pt[0] * u, Y0 + pt[1] * u];
    const f2 = (v) => Math.round(v * 10) / 10;
    const pt = (q) => px(q).map(f2).join(',');
    const c = p.color || '#2f6fd6';
    const dark = shade(c, -0.3), joint = shade(c, -0.45);
    const out = [];
    const bone = (a, b, w, col) => `<line x1="${px(a)[0]}" y1="${px(a)[1]}" x2="${px(b)[0]}" y2="${px(b)[1]}" stroke="${col}" stroke-width="${f2(w * u)}" stroke-linecap="round"/>`;
    const ball = (q, r, col) => `<circle cx="${f2(px(q)[0])}" cy="${f2(px(q)[1])}" r="${f2(r * u)}" fill="${col}"/>`;
    const arm = (L, back) => {
      const col = back ? dark : c;
      return bone(L.root, L.mid, 0.3, col) + bone(L.mid, L.end, 0.25, col) + ball(L.mid, 0.11, joint) + ball(L.root, 0.13, joint)
        + `<circle cx="${f2(px(L.end)[0])}" cy="${f2(px(L.end)[1])}" r="${f2(0.15 * u)}" fill="${SKIN}" stroke="${col}" stroke-width="${f2(0.04 * u)}"/>`;
    };
    const leg = (L, back) => {
      const col = back ? dark : c;
      const toe = side ? add(L.end, dir(L.f + 90), 0.42) : add(L.end, [0, 0.12], 1);
      return bone(L.root, L.mid, 0.42, col) + bone(L.mid, L.end, 0.34, col) + bone(L.end, toe, 0.2, joint) + ball(L.mid, 0.14, joint);
    };
    const torso = () => {
      const TW = side ? 0.4 : 0.7, HW = side ? 0.38 : 0.5;
      const waist = add(sk.P, dir(sk.spA), LEN.spine * 0.45);
      const a = sk.across, b = sk.hipAcross;
      const pts = [add(sk.chest, a, -TW), add(sk.chest, a, TW), add(waist, a, TW * 0.75), add(sk.P, b, HW), add(sk.P, b, -HW), add(waist, a, -TW * 0.75)];
      return `<path d="M${pts.map(pt).join(' L')} Z" fill="${c}" stroke="${c}" stroke-width="${f2(0.22 * u)}" stroke-linejoin="round"/>` + ball(sk.P, 0.2, joint);
    };
    const head = () => {
      const [hx, hy] = px(sk.head);
      const r = -(sk.headA - 180) * s;
      const back = face === 'back';
      const inner = [
        `<rect x="-0.13" y="0.3" width="0.26" height="0.4" fill="${c}"/>`,
        `<ellipse cx="0" cy="0" rx="0.39" ry="0.5" fill="${back ? HAIR : SKIN}" stroke="${c}" stroke-width="0.05"/>`,
        back ? '' : side
          ? `<path d="M0.36,-0.08 L0.5,0.06 L0.37,0.12 Z" fill="${SKIN}" stroke="${c}" stroke-width="0.035" stroke-linejoin="round"/><path d="M-0.39,-0.05 Q-0.42,-0.52 0,-0.5 Q0.42,-0.52 0.36,-0.12 Q0.1,-0.32 -0.12,-0.2 Q-0.2,0.1 -0.36,0.22 Q-0.42,0.1 -0.39,-0.05 Z" fill="${HAIR}" fill-opacity="0.85"/><ellipse cx="-0.06" cy="0.02" rx="0.07" ry="0.1" fill="${SKIN}" stroke="${c}" stroke-width="0.025"/>`
          : `<path d="M-0.39,-0.05 Q-0.42,-0.52 0,-0.5 Q0.42,-0.52 0.39,-0.05 Q0.2,-0.38 -0.39,-0.05 Z" fill="${HAIR}" fill-opacity="0.8"/>`,
        back ? '' : faceSVG(p.expr, side ? 'side' : 'front'),
      ];
      return `<g transform="translate(${f2(hx)} ${f2(hy)}) rotate(${f2(r)}) scale(${s * u} ${u})">${inner.join('')}</g>`;
    };
    if (side) out.push(arm(sk.a1, true), leg(sk.l1, true), torso(), leg(sk.l2), head(), arm(sk.a2));
    else out.push(leg(sk.l1), leg(sk.l2), torso(), head(), arm(sk.a1), arm(sk.a2));
    // the box around it all
    const all = [sk.head, add(sk.head, dir(sk.headA), 0.55), sk.chest, sk.P, ...['a1', 'a2', 'l1', 'l2'].flatMap((k) => [sk[k].mid, sk[k].end])].map(px);
    const pad = 0.35 * u;
    const box = [Math.min(...all.map((q) => q[0])) - pad, Math.min(...all.map((q) => q[1])) - pad, Math.max(...all.map((q) => q[0])) + pad, Math.max(...all.map((q) => q[1])) + pad];
    let handles = '';
    if (o.handles) {
      const r = o.hr || Math.max(13, Math.min(26, 0.17 * u));
      const hd = (name, q, kind) => { const [x, y] = px(q); return `<circle data-item="${o.id}" data-joint="${name}" cx="${f2(x)}" cy="${f2(y)}" r="${f2(kind === 'end' ? r : r * 0.8)}" fill="${kind === 'far' ? '#fff' : kind === 'end' ? '#0d74ce' : '#fff'}" fill-opacity="${kind === 'far' ? 0.6 : 0.9}" stroke="#0d74ce" stroke-width="3" style="cursor:grab"/>`; };
      const farA = side ? 'far' : 'end', farM = side ? 'far' : 'mid';
      handles = [hd('head', add(sk.head, dir(sk.headA), 0.15)), hd('chest', sk.chest, 'mid'),
        hd('a1.mid', sk.a1.mid, farM), hd('l1.mid', sk.l1.mid, farM), hd('a1.end', sk.a1.end, farA), hd('l1.end', sk.l1.end, farA),
        hd('l2.mid', sk.l2.mid, 'mid'), hd('a2.mid', sk.a2.mid, 'mid'), hd('l2.end', sk.l2.end, 'end'), hd('a2.end', sk.a2.end, 'end')].join('');
    }
    const top = px(add(sk.head, dir(sk.headA), 0.55));
    return { svg: out.join(''), box, top, handles };
  };

  // from a point in the frame (pixels) to the figure's own head units
  F.toLocal = (p, W, H, X, Y) => {
    const u = p.h * H, s = p.face === 'left' ? -1 : 1;
    return [((X - p.x * W) / u) * s, (Y - p.y * H) / u];
  };
  // drag a handle of the figure to a point in the frame
  F.drag = (p, W, H, joint, X, Y) => {
    const t = F.toLocal(p, W, H, X, Y);
    p.pose = Object.assign(F.blank(), p.pose || F.preset('stand', p.face));
    delete p.pose.preset;
    if (joint === 'head' || joint === 'chest') F.aim(p.pose, p.face, joint, t);
    else {
      const [limb, part] = joint.split('.');
      if (part === 'end') F.ik(p.pose, p.face, limb, t);
      else F.aim(p.pose, p.face, limb, t);
    }
  };

  // halfway between two poses (t from 0 to 1)
  F.lerpPose = (a, b, t) => {
    a = Object.assign(F.blank(), a); b = Object.assign(F.blank(), b);
    const out = {};
    for (const k of KEYS) out[k] = k === 'dx' || k === 'dy' ? a[k] + (b[k] - a[k]) * t : a[k] + norm(b[k] - a[k]) * t;
    if (a.len || b.len) {
      out.len = {};
      for (const k of new Set(Object.keys(a.len || {}).concat(Object.keys(b.len || {})))) {
        const x = (a.len && a.len[k]) || 1, y = (b.len && b.len[k]) || 1;
        out.len[k] = x + (y - x) * t;
      }
    }
    return out;
  };

  // a small picture of a pose, for the pose buttons
  F.thumb = (id, face, color) => {
    const p = { x: 0.5, y: 0.08, h: 0.105, face: face || 'right', pose: F.preset(id, face || 'right'), expr: 'neutral', color: color || '#4b5563' };
    if (id === 'lie') { p.y = -0.12; p.x = 0.55; }
    if (id === 'fall') p.x = 0.4;
    const r = F.render(p, 100, 100);
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="36" height="36" aria-hidden="true">${r.svg}</svg>`;
  };
})();
