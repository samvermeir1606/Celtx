/* Scriptdesk — storyboard: sequences (one per scene) holding shots.
   Each shot has a picture, an optional drawing on top of it, a caption and camera details. */
(function () {
  'use strict';
  const SD = (window.SD = window.SD || {});

  SD.SHOT_TYPES = [
    ['EWS', 'Extreme wide shot'], ['VWS', 'Very wide shot'], ['WS', 'Wide shot'], ['FS', 'Full shot'],
    ['MWS', 'Medium wide shot'], ['MS', 'Medium shot'], ['MCU', 'Medium close-up'], ['CU', 'Close-up'],
    ['ECU', 'Extreme close-up'], ['OTS', 'Over the shoulder'], ['2S', 'Two shot'], ['POV', 'Point of view'],
    ['INS', 'Insert'], ['EST', 'Establishing shot'], ['AER', 'Aerial'],
  ].map(([abbr, label]) => ({ abbr, label }));

  SD.CAMERA_MOVES = ['Static', 'Pan', 'Tilt', 'Zoom in', 'Zoom out', 'Dolly in', 'Dolly out', 'Tracking', 'Crane', 'Handheld', 'Steadicam', 'Whip pan'];

  SD.FRAME_RATIOS = { '16:9': 16 / 9, '2.39:1': 2.39, '1.85:1': 1.85, '4:3': 4 / 3, '1:1': 1, '9:16': 9 / 16 };

  SD.shotTypeLabel = (abbr) => (SD.SHOT_TYPES.find((t) => t.abbr === abbr) || {}).label || '';

  // Map free text such as "VERY WIDE SHOT:" or "Close up" onto a shot type.
  SD.matchShotType = (text) => {
    const norm = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const want = norm(text);
    if (!want) return '';
    const t = SD.SHOT_TYPES.find((x) => norm(x.abbr) === want || norm(x.label) === want || norm(x.label).replace('SHOT', '') === want);
    return t ? t.abbr : '';
  };

  SD.newShot = (props) => Object.assign({ id: SD.uid(), caption: '', shotType: '', move: '', lens: '', duration: 0, audio: '', notes: '', image: '', drawing: '', diagram: '', setup: '', angle: '', gear: '', done: false }, props || {});
  SD.CAMERA_ANGLES = ['Eye level', 'Low angle', 'High angle', 'Overhead', 'Dutch angle', 'Ground level', 'Shoulder level'];
  // gear, and the minutes it usually takes to set up a new camera position with it
  SD.CAMERA_GEAR = [['Tripod', 20], ['Handheld', 10], ['Shoulder rig', 10], ['Gimbal', 25], ['Steadicam', 35], ['Slider', 25], ['Dolly', 45], ['Crane / jib', 60], ['Car mount', 60], ['Drone', 30]];
  SD.SHOT_DEFAULTS = { takes: 5, resetMin: 2, setupMin: 20 };
  SD.storyboardShotSettings = (d) => Object.assign({}, SD.SHOT_DEFAULTS, d.shotSettings || {});
  // the camera setups of a sequence, in shooting order: [{ setup, shots: [{ shot, index }], gear, minutes }]
  SD.setupsOf = (d, seq) => {
    const st = SD.storyboardShotSettings(d);
    const groups = new Map();
    seq.shots.forEach((shot, index) => {
      const k = String(shot.setup || '').trim() || '—' + index;
      if (!groups.has(k)) groups.set(k, { setup: String(shot.setup || '').trim(), shots: [] });
      groups.get(k).shots.push({ shot, index });
    });
    const out = [...groups.values()];
    out.sort((a, b) => (a.setup && b.setup ? a.setup.localeCompare(b.setup, undefined, { numeric: true }) : a.setup ? -1 : b.setup ? 1 : 0));
    for (const g of out) {
      const gear = g.shots.map((x) => x.shot.gear).find(Boolean) || '';
      const g2 = SD.CAMERA_GEAR.find(([n]) => n === gear);
      g.gear = gear;
      g.setupMin = g2 ? g2[1] : st.setupMin;
      // each shot: its length times the takes, plus a reset between takes
      g.shootMin = g.shots.reduce((n, x) => n + ((x.shot.duration || 5) * st.takes) / 60 + st.resetMin * st.takes, 0);
      g.minutes = Math.round(g.setupMin + g.shootMin);
    }
    return out;
  };
  // minutes to shoot one scene, from every storyboard sequence linked to it
  SD.sceneShootMinutes = (project, sceneId) => {
    let total = 0, found = false;
    for (const d of project.documents) {
      if (d.kind !== 'storyboard') continue;
      for (const seq of d.sequences) if (seq.sceneId === sceneId && seq.shots.length) { found = true; total += SD.setupsOf(d, seq).reduce((n, g) => n + g.minutes, 0); }
    }
    return found ? total : null;
  };
  // number the setups: shots with the same framing, lens, angle and gear share a camera position
  SD.autoSetups = (seq) => {
    const fam = (t) => (['EWS', 'VWS', 'WS', 'FS', 'EST', 'AER'].includes(t) ? 'wide' : ['MWS', 'MS', '2S', 'OTS'].includes(t) ? 'mid' : ['MCU', 'CU', 'ECU', 'INS'].includes(t) ? 'close' : t || '?');
    const keys = new Map();
    for (const shot of seq.shots) {
      const k = [fam(shot.shotType), shot.lens, shot.angle, shot.gear, shot.move === 'Static' ? '' : shot.move].join('|');
      if (!keys.has(k)) keys.set(k, String(keys.size + 1));
      shot.setup = keys.get(k);
    }
  };
  SD.formatMinutes = (m) => (m == null ? '' : m < 60 ? Math.round(m) + ' min' : Math.floor(m / 60) + ' h' + (Math.round(m % 60) ? ' ' + Math.round(m % 60) + ' min' : ''));

  SD.newStoryboard = (name) => ({
    id: SD.uid(),
    kind: 'storyboard',
    name: name || 'Storyboard',
    sourceId: null,
    ratio: '16:9',
    sequences: [],
    settings: { size: 'm', details: true },
  });

  SD.normalizeStoryboard = (d) => {
    const base = SD.newStoryboard(d.name);
    if (!SD.FRAME_RATIOS[d.ratio]) d.ratio = base.ratio;
    d.settings = Object.assign({}, base.settings, d.settings || {});
    d.sequences = Array.isArray(d.sequences) ? d.sequences : [];
    for (const s of d.sequences) {
      s.id = s.id || SD.uid();
      s.title = s.title || '';
      s.shots = (Array.isArray(s.shots) ? s.shots : []).map((x) => SD.newShot(x));
    }
    return d;
  };

  // Shot letters: A…Z, then AA, AB…
  SD.shotLetters = (i) => {
    let s = '';
    i += 1;
    while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); }
    return s;
  };

  // Number of each sequence: the scene number when linked to a script, its position otherwise.
  SD.storyboardNumbers = (project, d) => {
    const script = project.documents.find((x) => x.id === d.sourceId && x.kind === 'script');
    const sceneNo = new Map(script ? SD.getScenes(script).map((s) => [s.id, s.number]) : []);
    const out = new Map();
    d.sequences.forEach((s, i) => out.set(s.id, s.sceneId && sceneNo.has(s.sceneId) ? sceneNo.get(s.sceneId) : (s.number || i + 1)));
    return out;
  };

  SD.storyboardStats = (d) => {
    const shots = d.sequences.flatMap((s) => s.shots);
    return { sequences: d.sequences.length, shots: shots.length, seconds: shots.reduce((n, x) => n + (+x.duration || 0), 0), pictures: shots.filter((x) => x.image || x.drawing || x.composed).length };
  };

  SD.formatSeconds = (sec) => {
    sec = Math.round(sec || 0);
    const m = Math.floor(sec / 60), s = sec % 60;
    return m + ':' + String(s).padStart(2, '0');
  };

  const sceneTitle = (script, scene) => (script.scriptType === 'comic' ? 'PAGE ' + scene.number + (scene.el.text ? ' — ' : '') : '') + (scene.el.text || '').toUpperCase();

  // One sequence per scene. Shots you made are kept; sequences whose scene was deleted stay, marked.
  SD.syncStoryboardFromScript = (project, d, script) => {
    d.sourceId = script.id;
    const scenes = SD.getScenes(script);
    const bySceneId = new Map(d.sequences.filter((s) => s.sceneId).map((s) => [s.sceneId, s]));
    const after = new Map();
    let anchor = null;
    for (const s of d.sequences) {
      if (s.sceneId) anchor = s.sceneId;
      else { if (!after.has(anchor)) after.set(anchor, []); after.get(anchor).push(s); }
    }
    const live = new Set(scenes.map((s) => s.id));
    const result = [...(after.get(null) || [])];
    let added = 0;
    for (const scene of scenes) {
      let s = bySceneId.get(scene.id);
      if (!s) { s = { id: SD.uid(), sceneId: scene.id, title: '', shots: [] }; added++; }
      delete s.orphan;
      if (!s.customTitle) s.title = sceneTitle(script, scene);
      s.number = scene.number;
      result.push(s, ...(after.get(scene.id) || []));
    }
    for (const s of d.sequences) if (s.sceneId && !live.has(s.sceneId)) { s.orphan = true; result.push(s); }
    for (const [k, list] of after) if (k && !live.has(k)) result.push(...list);
    d.sequences = [...new Set(result)];
    return { scenes: scenes.length, added };
  };

  // Suggest shots for a scene: one per action paragraph, plus a shot per speaker change.
  SD.draftShotsForScene = (script, sceneId) => {
    const scene = SD.getScenes(script).find((s) => s.id === sceneId);
    if (!scene) return [];
    const shots = [];
    const els = script.elements;
    let lastSpeaker = null;
    for (let i = scene.start + 1; i < scene.end; i++) {
      const e = els[i];
      const text = (e.text || '').trim();
      if (!text) continue;
      if (e.type === 'action' || e.type === 'panel' || e.type === 'shot') {
        shots.push(SD.newShot({ caption: text, shotType: shots.length ? '' : 'WS', covers: { from: e.id, to: e.id } }));
        lastSpeaker = null;
      } else if (e.type === 'character') {
        const who = SD.charName(text);
        if (who && who !== lastSpeaker) {
          const line = els[i + 1] && els[i + 1].type === 'parenthetical' ? els[i + 2] : els[i + 1];
          shots.push(SD.newShot({ caption: who + (line && line.text ? ': “' + line.text.trim() + '”' : ''), shotType: 'MCU', audio: line && line.text ? who + ': ' + line.text.trim() : '', covers: { from: e.id, to: (line || e).id } }));
          lastSpeaker = who;
        }
      }
    }
    return shots;
  };
})();
