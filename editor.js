'use strict';
/* ===== Pixy engine: objects, keyframes, 3D pose, rendering ===== */
const D2R = Math.PI / 180, FOC = 1000, EPS = 0.02, RES = 2;
const KEYS = ['x', 'y', 'z', 'sx', 'sy', 'rot', 'rx', 'ry', 'op', 'bl', 'gl', 'sh', 'skx', 'fov', 'dist', 'fd', 'dof', 'fbs', 'fgn', 'fgf', 'cbl', 'cgl', 'vig', 'tia'];
const DEFK = { x: 0, y: 0, z: 0, sx: 1, sy: 1, rot: 0, rx: 0, ry: 0, op: 1, bl: 0, gl: 0, sh: 0, skx: 0, fov: 60, dist: 1000, fd: 1000, dof: 400, fbs: 20, fgn: 1500, fgf: 4000, cbl: 0, cgl: 0, vig: 0, tia: 0 };
const CAMVZ = 0.72;
const nz = (v, k) => (v === undefined || v === null || isNaN(v) ? DEFK[k] : v);
const DEF_EASE = [0.42, 0, 0.58, 1];
const EASES = {
  lin: [0, 0, 1, 1], ease: [0.25, 0.1, 0.25, 1], easein: [0.42, 0, 1, 1],
  easeout: [0, 0, 0.58, 1], easeio: [0.42, 0, 0.58, 1], back: [0.34, 1.56, 0.64, 1], snap: [0.8, 0, 0.2, 1]
};
const FONTS = { sans: 'Roboto, "Noto Sans", "Noto Sans Devanagari", sans-serif', medium: '"sans-serif-medium", Roboto, "Noto Sans Devanagari", sans-serif', light: '"sans-serif-light", Roboto, "Noto Sans Devanagari", sans-serif', black: '"sans-serif-black", Roboto, "Noto Sans Devanagari", sans-serif', cond: '"sans-serif-condensed", "Roboto Condensed", "Noto Sans Devanagari", sans-serif', serif: '"Noto Serif", "Noto Serif Devanagari", serif', mono: '"Droid Sans Mono", monospace', hand: '"Dancing Script", cursive', casual: 'casual, "Comic Neue", cursive', cursive: 'cursive, "Dancing Script"' };

/* advanced (non-bezier) speed curves */
const ADV = {
  bounce: x => { const n = 7.5625, d = 2.75; if (x < 1 / d) return n * x * x; if (x < 2 / d) return n * (x -= 1.5 / d) * x + 0.75; if (x < 2.5 / d) return n * (x -= 2.25 / d) * x + 0.9375; return n * (x -= 2.625 / d) * x + 0.984375; },
  elastic: x => (x <= 0 ? 0 : x >= 1 ? 1 : Math.pow(2, -10 * x) * Math.sin((x * 10 - 0.75) * (2 * Math.PI / 3)) + 1),
  steps: x => Math.min(1, Math.floor(x * 5) / 4)
};
function easeOf(k) { return k && k.a && ADV[k.a] ? ADV[k.a] : bezFn((k && k.e) || DEF_EASE); }
function easeCopy(left) { return left ? { e: left.e ? left.e.slice() : DEF_EASE.slice(), a: left.a || null } : { e: DEF_EASE.slice(), a: null }; }
const _bz = {};
function bezFn(e) {
  const key = e.join(',');
  if (_bz[key]) return _bz[key];
  const [x1, y1, x2, y2] = e;
  let f;
  if (x1 === y1 && x2 === y2) f = t => t;
  else {
    const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
    const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
    const X = t => ((ax * t + bx) * t + cx) * t, Y = t => ((ay * t + by) * t + cy) * t;
    const dX = t => (3 * ax * t + 2 * bx) * t + cx;
    f = x => {
      if (x <= 0) return 0; if (x >= 1) return 1;
      let t = x;
      for (let i = 0; i < 8; i++) {
        const d = X(t) - x; if (Math.abs(d) < 1e-6) return Y(t);
        const dd = dX(t); if (Math.abs(dd) < 1e-6) break; t -= d / dd;
      }
      let lo = 0, hi = 1; t = x;
      for (let i = 0; i < 30; i++) { const v = X(t); if (Math.abs(v - x) < 1e-6) break; if (x > v) lo = t; else hi = t; t = (lo + hi) / 2; }
      return Y(t);
    };
  }
  return (_bz[key] = f);
}

/* ---------- pose ---------- */
function poseOf(o, t) {
  const kf = o.kf;
  if (!kf || !kf.length) { const p = {}; for (const k of KEYS) p[k] = nz(o[k], k); return p; }
  const full = q => { const p = {}; for (const k of KEYS) p[k] = nz(q.p[k], k); return p; };
  if (t <= kf[0].t) return full(kf[0]);
  const L = kf[kf.length - 1];
  if (t >= L.t) return full(L);
  let i = 0; while (i < kf.length - 2 && t >= kf[i + 1].t) i++;
  const a = kf[i], b = kf[i + 1];
  const v = easeOf(a)((t - a.t) / (b.t - a.t));
  const p = {}; for (const k of KEYS) { const u0 = nz(a.p[k], k); p[k] = u0 + (nz(b.p[k], k) - u0) * v; }
  return p;
}
function keyAt(o, t) { return (o.kf || []).find(k => Math.abs(k.t - t) < EPS) || null; }

/* ---------- editor state ---------- */
const E = {
  P: null, sel: null, t: 0, cam: true, playing: false,
  undo: [], redo: [], onchange: null, cv: null, ctx: null, pend: false
};
const IMGS = new Map(), VIDS = new Map(), TXC = new Map(), AUDS = new Map();

function find(id) { return E.P ? E.P.objects.find(o => o.id === id) : null; }
function selObj() { return find(E.sel); }
function wpose(o, t, d) {
  const p = poseOf(o, t); d = d || 0;
  if (o.par && d < 8) {
    const q = find(o.par);
    if (q) {
      const w = wpose(q, t, d + 1), c = Math.cos(w.rot * D2R), s = Math.sin(w.rot * D2R);
      const lx = p.x * w.sx, ly = p.y * w.sy;
      return Object.assign({}, p, { x: w.x + lx * c - ly * s, y: w.y + lx * s + ly * c, z: w.z + p.z, sx: w.sx * p.sx, sy: w.sy * p.sy, rot: w.rot + p.rot, rx: w.rx + p.rx, ry: w.ry + p.ry, op: w.op * p.op });
    }
  }
  return p;
}
function endOf(o) { return o.full ? Math.max(E.P.dur, o.t0 + 0.001) : o.t1; }
function visibleAt(o, t) { return o.vis !== false && t >= o.t0 - 1e-6 && (o.full ? t <= Math.max(E.P.dur, 0.001) + 1e-6 : (t < o.t1 - 1e-6 || (o.t1 >= E.P.dur - 1e-6 && t <= o.t1 + 1e-6))); }

function newObj(type, extra) {
  return Object.assign({
    id: uid(), type, name: '', x: 0, y: 0, z: 0, sx: 1, sy: 1, rot: 0, rx: 0, ry: 0, op: 1,
    t0: 0, t1: 5, w: 400, h: 400, bl: 0, gl: 0, sh: 0, par: null, vis: true, lock: false, mute: false, speed: 1, vo: 0, kf: [], fx: {}
  }, extra || {});
}

/* ---------- undo ---------- */
const jcopy = v => JSON.parse(JSON.stringify(v, (k, x) => (k[0] === '_' ? undefined : x)));
function snapJSON() { return JSON.stringify({ o: E.P.objects, dur: E.P.dur, bg: E.P.bg }, (k, v) => (k[0] === '_' ? undefined : v)); }
function pushUndo() {
  const s = snapJSON();
  if (E.undo.length && E.undo[E.undo.length - 1] === s) return;
  E.undo.push(s); if (E.undo.length > 60) E.undo.shift(); E.redo = [];
  if (E.onchange) E.onchange('undo');
}
function restore(s) {
  const d = JSON.parse(s); E.P.objects = d.o; E.P.dur = d.dur; E.P.bg = d.bg;
  if (E.sel && !find(E.sel)) E.sel = null;
}
function doUndo() { if (!E.undo.length) return; E.redo.push(snapJSON()); restore(E.undo.pop()); changed('struct'); }
function doRedo() { if (!E.redo.length) return; E.undo.push(snapJSON()); restore(E.redo.pop()); changed('struct'); }
function changed(kind) {
  E.P.updated = Date.now();
  if (kind === 'struct') { fitDur(); if (E.t > E.P.dur) E.t = Math.max(0, E.P.dur); }
  if (E.onchange) E.onchange(kind || 'pose'); render();
}
// project length = end of the last real layer (image / video / text / shape). Camera and null follow it.
function fitDur() {
  let m = 0, any = false;
  let am = 0;
  E.P.objects.forEach(o => { if (!o.full) { if (o.type === 'audio') { am = Math.max(am, o.t1); return; } any = true; m = Math.max(m, o.t1); } });
  if (!any && am) { any = true; m = am; }
  if (any) E.P.dur = Math.round(m * 100) / 100;
}

/* ---------- editing ---------- */
function setPose(o, ch, t) {
  if (o.kf && o.kf.length) {
    let k = keyAt(o, t);
    if (!k) {
      const left = [...o.kf].reverse().find(q => q.t < t);
      k = Object.assign({ t, p: poseOf(o, t) }, easeCopy(left));
      o.kf.push(k); o.kf.sort((a, b) => a.t - b.t);
    }
    Object.assign(k.p, ch);
  } else Object.assign(o, ch);
}
function toggleKey(o, t) {
  const k = keyAt(o, t);
  if (k) {
    if (o.kf.length === 1) Object.assign(o, k.p);
    o.kf.splice(o.kf.indexOf(k), 1);
  } else {
    const left = [...(o.kf || [])].reverse().find(q => q.t < t);
    o.kf.push(Object.assign({ t, p: poseOf(o, t) }, easeCopy(left)));
    o.kf.sort((a, b) => a.t - b.t);
  }
}
function setParent(o, pid) {
  if (pid === o.par) return;
  if (pid) { // no loops
    let q = find(pid), n = 0; while (q && n++ < 12) { if (q.id === o.id) return; q = q.par ? find(q.par) : null; }
  }
  if (!(o.kf && o.kf.length)) {
    const w = wpose(o, E.t);
    if (pid) {
      const pw = wpose(find(pid), E.t), c = Math.cos(-pw.rot * D2R), s = Math.sin(-pw.rot * D2R);
      const dx = w.x - pw.x, dy = w.y - pw.y;
      Object.assign(o, { x: (dx * c - dy * s) / (pw.sx || 1), y: (dx * s + dy * c) / (pw.sy || 1), z: w.z - pw.z, rot: w.rot - pw.rot, sx: w.sx / (pw.sx || 1), sy: w.sy / (pw.sy || 1), rx: w.rx - pw.rx, ry: w.ry - pw.ry });
    } else Object.assign(o, w, { op: o.op });
  }
  o.par = pid || null;
}
function removeObj(id) {
  const P = E.P;
  P.objects.forEach(o => { if (o.par === id) { const q = find(id); setParent(o, q && q.par ? q.par : null); } });
  P.objects = P.objects.filter(o => o.id !== id);
  const v = VIDS.get(id); if (v) { v.pause(); v.removeAttribute('src'); v.remove(); VIDS.delete(id); }
  const au = AUDS.get(id); if (au) { au.pause(); au.removeAttribute('src'); au.load(); AUDS.delete(id); }
  TXC.delete(id); TXC.delete(id + '_ov');
  P.objects.forEach(q => { if (q.mask && q.mask.id === id) q.mask = null; });
  if (E.sel === id) E.sel = null;
}
function dupObj(o) {
  const n = JSON.parse(JSON.stringify(o, (k, v) => (k[0] === '_' ? undefined : v)));
  n.id = uid(); n.x += 30; n.y += 30; n.kf.forEach(k => { k.p.x += 30; k.p.y += 30; });
  const i = E.P.objects.indexOf(o); E.P.objects.splice(i + 1, 0, n); return n;
}
function autoDur() {
  let m = 0, am = 0; E.P.objects.forEach(o => { if (!o.full) { if (o.type === 'audio') am = Math.max(am, o.t1); else if (o.t1 > m) m = o.t1; } });
  if (!m && !E.P.objects.some(o => !o.full && o.type !== 'audio')) m = am;
  if (m > E.P.dur) E.P.dur = Math.round(m * 100) / 100;
}
/* ---------- cutting ---------- */
function cutFront(o, t) {
  if (t <= o.t0 + 0.04 || t >= endOf(o) - 0.04) return false;
  if (o.type === 'video' || o.type === 'audio') o.vo = (o.vo || 0) + (t - o.t0) * (o.speed || 1);
  o.t0 = t; return true;
}
function cutLast(o, t) {
  if (t <= o.t0 + 0.04 || t >= endOf(o) - 0.04) return false;
  o.full = false; o.t1 = t; return true;
}
function splitObj(o, t) {
  if (t <= o.t0 + 0.04 || t >= endOf(o) - 0.04) return null;
  const n = JSON.parse(JSON.stringify(o, (k, v) => (k[0] === '_' ? undefined : v)));
  n.id = uid(); n.full = false; const end = endOf(o);
  if (o.type === 'video' || o.type === 'audio') n.vo = (o.vo || 0) + (t - o.t0) * (o.speed || 1);
  n.t0 = t; n.t1 = end; o.full = false; o.t1 = t;
  E.P.objects.splice(E.P.objects.indexOf(o) + 1, 0, n); return n;
}

/* ---------- media ---------- */
function mediaURL(f) { return location.origin + '/media/' + encodeURIComponent(f); }
// videos / audio are streamed from a tiny server inside the app (127.0.0.1), the way a normal browser plays files; images and fallback use the in-app route
let MPORT = -1;
function streamURL(f) {
  if (MPORT < 0) { try { MPORT = window.PixyMedia && window.PixyMedia.port ? (window.PixyMedia.port() | 0) : 0; } catch (er) { MPORT = 0; } }
  return MPORT ? 'http://127.0.0.1:' + MPORT + '/' + encodeURIComponent(f) : mediaURL(f);
}
const BLOBS = new Map(), BLOBO = new Map();
function blobOf(f) {
  let p = BLOBS.get(f);
  if (!p) {
    p = fetch(mediaURL(f)).then(r => { if (!r.ok || +(r.headers.get('content-length') || 0) > 700e6) throw 0; return r.blob(); })
      .then(b => { BLOBO.set(f, b); return b; }).then(b => URL.createObjectURL(b.type && b.type.indexOf('video') === 0 ? b : new Blob([b], { type: /\.webm$/i.test(f) ? 'video/webm' : 'video/mp4' }))).catch(() => null);
    BLOBS.set(f, p);
  }
  return p;
}
function setStream(el, f) { // try the local server first, switch to the in-app route if it fails or stalls
  const direct = streamURL(f), alt = mediaURL(f); el._f = f; el.src = direct;
  if (direct === alt) return;
  let swapped = false; const swap = () => { if (swapped) return; swapped = true; try { el.src = alt; el.load(); } catch (er) {} };
  el.addEventListener('error', swap); setTimeout(() => { if (el.readyState < 2 && !el.error) swap(); }, 4000);
}
function imgOf(o) {
  let i = IMGS.get(o.file);
  if (!i) { i = new Image(); i.onload = () => { if (o.w === 400 && o.h === 400 && o._fit) o._fit(); render(); }; i.src = mediaURL(o.file); IMGS.set(o.file, i); }
  return i.complete && i.naturalWidth ? i : null;
}
function vidBox() {
  let b = document.getElementById('vidbox');
  if (!b) { b = document.createElement('div'); b.id = 'vidbox'; b.style.cssText = 'position:fixed;left:0;top:0;width:64px;height:36px;overflow:hidden;opacity:.02;pointer-events:none;z-index:-1'; document.body.appendChild(b); }
  return b;
}
function vidOf(o) {
  let v = VIDS.get(o.id);
  if (!v) {
    v = document.createElement('video'); v.muted = true; v.defaultMuted = true; v.setAttribute('muted', ''); v.setAttribute('playsinline', '');
    v.playsInline = true; v.preload = 'auto'; v.crossOrigin = 'anonymous';
    v.onseeked = v.onloadeddata = v.oncanplay = () => render();
    v.onloadedmetadata = () => { try { v.currentTime = clamp(vidTime(o, E.t), 0.001, Math.max(0.001, (v.duration || 1) - 0.05)); } catch (e) {} };
    v.style.cssText = 'width:64px;height:36px'; vidBox().appendChild(v);
    // load the clip into memory-backed storage first: playing from a blob never stalls on the phone's web view
    blobOf(o.file).then(u => { if (VIDS.get(o.id) !== v) return; if (u) v.src = u; else setStream(v, o.file); try { v.load(); } catch (er) {} });
    VIDS.set(o.id, v);
    // some phones only decode the first frame after a play: kick once, then pause again
    setTimeout(() => {
      if (VIDS.get(o.id) !== v || v.readyState >= 2) return;
      const p = v.play(); if (p && p.then) p.then(() => { if (!E.playing) v.pause(); render(); }).catch(() => {});
    }, 700);
  }
  return v;
}
const POSTERS = new Map();
function posterOf(o) {
  const u = typeof THUMBS !== 'undefined' ? THUMBS.get(o.file) : '';
  if (u) {
    let i = POSTERS.get(o.file);
    if (!i) { i = new Image(); i.onload = () => render(); i.src = u; POSTERS.set(o.file, i); }
    if (i.complete && i.naturalWidth) return i;
  }
  let c = POSTERS.get('~ph');
  if (!c) {
    c = document.createElement('canvas'); c.width = 128; c.height = 72; const g = c.getContext('2d');
    g.fillStyle = '#1b2040'; g.fillRect(0, 0, 128, 72); g.fillStyle = '#ffffff66'; g.beginPath(); g.moveTo(54, 24); g.lineTo(54, 48); g.lineTo(78, 36); g.closePath(); g.fill();
    POSTERS.set('~ph', c);
  }
  return c;
}
function vidTime(o, t) { return Math.max(0, (t - o.t0) * (o.speed || 1) + (o.vo || 0)); }
function syncVideos(t, playing) {
  syncAudios(t, playing);
  E.P.objects.forEach(o => {
    if (o.type !== 'video') return;
    const vis = visibleAt(o, t), near = vis || (o.vis !== false && o.t0 > t && o.t0 - t < 2);
    if (!near) { const old = VIDS.get(o.id); if (old) { old.pause(); old.removeAttribute('src'); old.load(); old.remove(); VIDS.delete(o.id); } return; }
    const v = vidOf(o);
    v.muted = !!o.mute; v.playbackRate = clamp(o.speed || 1, 0.25, 4);
    if (!vis) { if (!v.paused) v.pause(); return; }
    const want = vidTime(o, t);
    if (playing) {
      const now = performance.now();
      if (v.paused) {
        // start: put the clip at the right spot once, then let it run (never chase it with seeks while it is starting)
        if (!v._pt || now - v._pt > 2500) { v._pt = now; if (Math.abs(v.currentTime - want) > 0.1) { try { v.currentTime = want; } catch (er) {} } }
        v.play().catch(() => {});
      } else if (!v.seeking && now - (v._pt || 0) > 2000 && Math.abs(v.currentTime - want) > 0.7 && now - (v._sk || 0) > 1500) {
        v._sk = now; try { v.currentTime = want; } catch (er) {} // only a big drift (e.g. the user jumped) is corrected
      }
    } else {
      v._pt = 0;
      if (!v.paused) v.pause();
      if (v.readyState > 0 && (Math.abs(v.currentTime - want) > 0.03 || v.readyState < 2) && performance.now() - (v._sk || 0) > 250) { v._sk = performance.now(); v.currentTime = want; }
    }
  });
}
function audOf(o) {
  let a = AUDS.get(o.id);
  if (!a) { a = new Audio(); a.preload = 'auto'; setStream(a, o.file); try { a.load(); } catch (e) {} AUDS.set(o.id, a); }
  return a;
}
// volume of an audio layer at time t (layer volume x fade in / fade out)
function audGain(o, t) {
  const len = endOf(o) - o.t0, fi = Math.min(o.fin || 0, len / 2), fo = Math.min(o.fout || 0, len / 2);
  let g = o.vol == null ? 1 : o.vol;
  if (fi > 0 && t - o.t0 < fi) g *= Math.max(0, (t - o.t0) / fi);
  if (fo > 0 && endOf(o) - t < fo) g *= Math.max(0, (endOf(o) - t) / fo);
  return clamp(g, 0, 1);
}
function syncAudios(t, playing) {
  E.P.objects.forEach(o => {
    if (o.type !== 'audio') return;
    const vis = visibleAt(o, t) && t < E.P.dur + 1e-6, near = vis || (o.vis !== false && o.t0 > t && o.t0 - t < 3);
    if (!near) { const old = AUDS.get(o.id); if (old) { old.pause(); old.removeAttribute('src'); old.load(); AUDS.delete(o.id); } return; }
    const a = audOf(o);
    if (!vis || !playing || o.mute) { if (!a.paused) a.pause(); if (!playing || o.mute || !vis) return; }
    a.volume = audGain(o, t);
    const want = vidTime(o, t);
    if (playing) {
      if (Math.abs(a.currentTime - want) > 0.3) { try { a.currentTime = want; } catch (er) {} }
      if (a.paused) a.play().catch(() => {});
    }
  });
}
function pauseVideos() { VIDS.forEach(v => { if (!v.paused) v.pause(); }); AUDS.forEach(a => { if (!a.paused) a.pause(); }); }

/* ---------- textures ---------- */
const SHAPES = ['rect', 'round', 'circle', 'tri', 'diamond', 'pent', 'hex', 'oct', 'star', 'star4', 'star6', 'badge', 'heart', 'arrow', 'chevron', 'cross', 'ring', 'semi', 'pie', 'moon', 'cloud', 'drop', 'bubble', 'bolt', 'para', 'trap', 'frame', 'line'];
function drawShapePath(c, kind, x, y, w, h, pts, smooth) {
  const cx = x + w / 2, cy = y + h / 2;
  const P = (list) => { list.forEach((p, i) => { const px = x + p[0] * w, py = y + p[1] * h; i ? c.lineTo(px, py) : c.moveTo(px, py); }); c.closePath(); };
  const poly = (n, rot, ir) => {
    const m = ir ? n * 2 : n;
    for (let i = 0; i < m; i++) { const a = (rot + i * 360 / m) * Math.PI / 180, r = ir ? (i % 2 ? ir : 1) : 1, px = cx + Math.cos(a) * w / 2 * r, py = cy + Math.sin(a) * h / 2 * r; i ? c.lineTo(px, py) : c.moveTo(px, py); }
    c.closePath();
  };
  const circ = (ux, uy, rx, ry) => { c.moveTo(x + (ux + rx) * w, y + uy * h); c.ellipse(x + ux * w, y + uy * h, rx * w, ry * h, 0, 0, 7); c.closePath(); };
  c.beginPath();
  if (kind === 'circle') c.ellipse(cx, cy, w / 2, h / 2, 0, 0, 7);
  else if (kind === 'round') { const r = Math.min(w, h) * 0.22; c.roundRect ? c.roundRect(x, y, w, h, r) : c.rect(x, y, w, h); }
  else if (kind === 'tri') { c.moveTo(cx, y); c.lineTo(x + w, y + h); c.lineTo(x, y + h); c.closePath(); }
  else if (kind === 'diamond') poly(4, -90);
  else if (kind === 'pent') poly(5, -90);
  else if (kind === 'hex') poly(6, 0);
  else if (kind === 'oct') poly(8, -22.5);
  else if (kind === 'star') {
    for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? 0.2 : 0.5; const px = cx + Math.cos(a) * w * r * 1, py = cy + Math.sin(a) * h * r * 1; i ? c.lineTo(px, py) : c.moveTo(px, py); }
    c.closePath();
  } else if (kind === 'star4') poly(4, -90, 0.4)
  else if (kind === 'star6') poly(6, -90, 0.55)
  else if (kind === 'badge') poly(12, -90, 0.84)
  else if (kind === 'heart') {
    c.moveTo(cx, y + h * 0.9); c.bezierCurveTo(x - w * 0.1, y + h * 0.5, x + w * 0.1, y - h * 0.05, cx, y + h * 0.3);
    c.bezierCurveTo(x + w * 0.9, y - h * 0.05, x + w * 1.1, y + h * 0.5, cx, y + h * 0.9); c.closePath();
  } else if (kind === 'arrow') {
    c.moveTo(x, y + h * 0.35); c.lineTo(x + w * 0.6, y + h * 0.35); c.lineTo(x + w * 0.6, y); c.lineTo(x + w, cy); c.lineTo(x + w * 0.6, y + h); c.lineTo(x + w * 0.6, y + h * 0.65); c.lineTo(x, y + h * 0.65); c.closePath();
  } else if (kind === 'chevron') P([[0, 0], [0.6, 0], [1, 0.5], [0.6, 1], [0, 1], [0.4, 0.5]])
  else if (kind === 'cross') P([[0.33, 0], [0.67, 0], [0.67, 0.33], [1, 0.33], [1, 0.67], [0.67, 0.67], [0.67, 1], [0.33, 1], [0.33, 0.67], [0, 0.67], [0, 0.33], [0.33, 0.33]])
  else if (kind === 'ring') { c.ellipse(cx, cy, w / 2, h / 2, 0, 0, 7); c.moveTo(cx + w * 0.3, cy); c.ellipse(cx, cy, w * 0.3, h * 0.3, 0, 0, 7, true); }
  else if (kind === 'semi') { c.ellipse(cx, y + h * 0.75, w / 2, h * 0.75, 0, Math.PI, Math.PI * 2); c.closePath(); }
  else if (kind === 'pie') { c.moveTo(cx, cy); c.ellipse(cx, cy, w / 2, h / 2, 0, 0, Math.PI * 1.5); c.closePath(); }
  else if (kind === 'moon') { c.moveTo(cx, y); c.ellipse(cx, cy, w / 2, h / 2, 0, -Math.PI / 2, Math.PI / 2, true); c.bezierCurveTo(cx - w * 0.27, y + h * 0.75, cx - w * 0.27, y + h * 0.25, cx, y); c.closePath(); }
  else if (kind === 'cloud') { circ(0.3, 0.62, 0.2, 0.26); circ(0.5, 0.42, 0.25, 0.32); circ(0.72, 0.6, 0.2, 0.26); c.moveTo(x + 0.3 * w, y + 0.55 * h); c.lineTo(x + 0.72 * w, y + 0.55 * h); c.lineTo(x + 0.72 * w, y + 0.86 * h); c.lineTo(x + 0.3 * w, y + 0.86 * h); c.closePath(); }
  else if (kind === 'drop') { c.moveTo(cx, y); c.bezierCurveTo(cx + w * 0.55, y + h * 0.45, cx + w * 0.5, y + h, cx, y + h); c.bezierCurveTo(cx - w * 0.5, y + h, cx - w * 0.55, y + h * 0.45, cx, y); c.closePath(); }
  else if (kind === 'bubble') { const r = Math.min(w, h) * 0.18; c.roundRect ? c.roundRect(x, y, w, h * 0.78, r) : c.rect(x, y, w, h * 0.78); c.moveTo(x + w * 0.2, y + h * 0.7); c.lineTo(x + w * 0.42, y + h * 0.74); c.lineTo(x + w * 0.15, y + h); c.closePath(); }
  else if (kind === 'bolt') P([[0.58, 0], [0.12, 0.56], [0.44, 0.56], [0.34, 1], [0.88, 0.4], [0.55, 0.4], [0.75, 0]])
  else if (kind === 'para') P([[0.25, 0], [1, 0], [0.75, 1], [0, 1]])
  else if (kind === 'trap') P([[0.2, 0], [0.8, 0], [1, 1], [0, 1]])
  else if (kind === 'frame') { P([[0, 0], [1, 0], [1, 1], [0, 1]]); c.moveTo(x + 0.2 * w, y + 0.2 * h); c.lineTo(x + 0.2 * w, y + 0.8 * h); c.lineTo(x + 0.8 * w, y + 0.8 * h); c.lineTo(x + 0.8 * w, y + 0.2 * h); c.closePath(); }
  else if (kind === 'custom' && pts && pts.length > 2) {
    if (!smooth && pts.some(p => p[2])) { // per-point: p[2]=1 → rounded point, else sharp corner
      const n = pts.length, M = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], X = p => x + p[0] * w, Y = p => y + p[1] * h;
      const st = pts[0][2] ? M(pts[n - 1], pts[0]) : pts[0]; c.moveTo(X(st), Y(st));
      for (let i = 0; i < n; i++) { const p = pts[i]; if (p[2]) { const a = M(pts[(i + n - 1) % n], p), b = M(p, pts[(i + 1) % n]); c.lineTo(X(a), Y(a)); c.quadraticCurveTo(X(p), Y(p), X(b), Y(b)); } else c.lineTo(X(p), Y(p)); }
      c.closePath();
    } else if (smooth) {
      const n = pts.length, M = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], X = p => x + p[0] * w, Y = p => y + p[1] * h;
      let s = M(pts[n - 1], pts[0]); c.moveTo(X(s), Y(s));
      for (let i = 0; i < n; i++) { const m = M(pts[i], pts[(i + 1) % n]); c.quadraticCurveTo(X(pts[i]), Y(pts[i]), X(m), Y(m)); }
      c.closePath();
    } else P(pts);
  } else c.rect(x, y, w, h);
}
function shapeTex(o) {
  const key = ['s', o.shape, o.w, o.h, o.fill, o.bw, o.bc, o.pts ? JSON.stringify(o.pts) : '', o.smooth].join('|');
  let c = TXC.get(o.id);
  if (c && c.key === key) return c.cv;
  const cv = document.createElement('canvas'); cv.width = Math.round(o.w * RES); cv.height = Math.round(o.h * RES);
  const g = cv.getContext('2d'); g.scale(RES, RES);
  const bw = o.bw || 0;
  if (o.shape === 'line') { g.strokeStyle = o.fill; g.lineWidth = Math.max(6, bw); g.lineCap = 'round'; g.beginPath(); g.moveTo(8, o.h / 2); g.lineTo(o.w - 8, o.h / 2); g.stroke(); }
  else {
    drawShapePath(g, o.shape, bw / 2, bw / 2, o.w - bw, o.h - bw, o.pts, o.smooth);
    g.fillStyle = o.fill; g.fill();
    if (bw > 0) { g.lineWidth = bw; g.strokeStyle = o.bc || '#fff'; g.lineJoin = 'round'; g.stroke(); }
  }
  TXC.set(o.id, { key, cv }); return cv;
}
// ---- rich text: o.rs = [{a,b,fill,bold,italic,ul,bg,sc,glow}] (a..b = character range, sc = size in %)
function rsStyle(o, gi, tv) {
  let st = null; (o.rs || []).forEach(r => { if (gi >= r.a && gi < r.b) st = Object.assign(st || {}, r); });
  if (tv && tv.hl > 0 && gi < tv.hl) st = Object.assign(st || {}, { fill: tv.hlc });
  return st;
}
const rsKey = st => st ? [st.fill, st.bold, st.italic, st.ul, st.bg, st.sc, st.glow, st.gc, st.ff, st.bw, st.bc].join('~') : '';
function rsRuns(o, arr, g0, tv, fam, m, ls) {
  const runs = []; arr.forEach((ch, k) => { const st = rsStyle(o, g0 + k, tv), key = rsKey(st), L = runs[runs.length - 1]; if (L && L.key === key) L.t += ch; else runs.push({ t: ch, st, key }); });
  runs.forEach(r => { const st = r.st || {}, b = st.bold != null ? st.bold : o.bold, it = st.italic != null ? st.italic : o.italic; r.fs = o.fs * (st.sc || 100) / 100; r.font = (it ? 'italic ' : '') + (b ? 'bold ' : '') + r.fs + 'px ' + (st.ff && FONTS[st.ff] ? FONTS[st.ff] : fam); m.font = r.font; if ('letterSpacing' in m) m.letterSpacing = ls + 'px'; r.w = m.measureText(r.t).width; });
  return runs;
}
// apply fn(style) to every character in [a,b) and store the result as compact spans again
function rsEdit(o, a, b, fn) {
  const n = Array.from(o.text || '').length, per = new Array(n).fill(null).map((_, i) => rsStyle({ rs: o.rs }, i, null) ? Object.assign({}, rsStyle({ rs: o.rs }, i, null)) : {});
  per.forEach(st => { delete st.a; delete st.b; });
  for (let i = clamp(a, 0, n); i < clamp(b, 0, n); i++) per[i] = fn(Object.assign({}, per[i])) || {};
  const out = []; let cur = null;
  per.forEach((st, i) => { const k = rsKey(st), empty = !Object.keys(st).some(q => st[q] != null && st[q] !== false); if (empty) { cur = null; return; } if (cur && cur.k === k) cur.b = i + 1; else { cur = Object.assign({ k, a: i, b: i + 1 }, st); out.push(cur); } });
  out.forEach(r => delete r.k); o.rs = out;
}
function rsAdjust(o, oldT, newT) { // keep styled ranges attached to the right words while the text is being typed
  if (!o.rs || !o.rs.length) return; const A = Array.from(oldT), B = Array.from(newT); let p = 0; while (p < A.length && p < B.length && A[p] === B[p]) p++; let q = 0; while (q < A.length - p && q < B.length - p && A[A.length - 1 - q] === B[B.length - 1 - q]) q++;
  const d = B.length - A.length, mp = x => x <= p ? x : x >= A.length - q ? x + d : p;
  o.rs = o.rs.map(r => Object.assign({}, r, { a: mp(r.a), b: mp(r.b) })).filter(r => r.b > r.a);
}
function textTex(o) {
  const tv = textFxView(o, CURT), otext = tv.text, ols = tv.ls;
  const key = ['t', otext, tv.vis, tv.cur, tv.hl, tv.hlc, tv.roll ? tv.roll.join(',') : '', o.font, o.fs, o.fill, o.fill2, o.bw, o.bc, o.bold, o.italic, o.under, o.caps, o.align, ols, o.lhm, o.bg, o.bgp, o.bgr, o.rs && o.rs.length ? JSON.stringify(o.rs) : ''].join('|');
  let c = TXC.get(o.id);
  if (c && c.key === key) return c.cv;
  const fam = FONTS[o.font] || FONTS.sans, fnt = (o.italic ? 'italic ' : '') + (o.bold ? 'bold ' : '') + o.fs + 'px ' + fam, ls = ols;
  const m = document.createElement('canvas').getContext('2d'); m.font = fnt; if ('letterSpacing' in m) m.letterSpacing = ls + 'px';
  const txt = o.caps ? String(otext || ' ').toUpperCase() : String(otext || ' ');
  const lines = txt.split('\n'), pad = Math.round(o.fs * 0.25 + (o.bw || 0) + (o.bg ? (o.bgp == null ? 20 : o.bgp) : 0)), RS = o.rs && o.rs.length ? o.rs : null, gst = []; let gc = 0; lines.forEach(l => { gst.push(gc); gc += Array.from(l).length + 1; });
  let w = 0; const lw = lines.map((l, i) => { const x = RS ? rsRuns(o, Array.from(l), gst[i], tv, fam, m, ls).reduce((s2, r) => s2 + r.w, 0) : m.measureText(l).width; w = Math.max(w, x); return x; });
  m.font = fnt; if ('letterSpacing' in m) m.letterSpacing = ls + 'px';
  const maxSc = RS ? Math.max(1, ...RS.map(r => (r.sc || 100) / 100)) : 1, lh = o.fs * 1.25 * (o.lhm || 1) * maxSc, W = Math.ceil(w + pad * 2), H = Math.ceil(lh * lines.length + pad * 2);
  const rs = Math.max(0.05, Math.min(RES, 8000 / W, 8000 / H, Math.sqrt(16e6 / (W * H)))); // very big/long text must not exceed the phone's canvas limit (else it turns invisible)
  const cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round(W * rs)); cv.height = Math.max(1, Math.round(H * rs));
  const g = cv.getContext('2d'); g.scale(rs, rs); g.font = fnt; g.textBaseline = 'middle'; if ('letterSpacing' in g) g.letterSpacing = ls + 'px';
  g.lineJoin = 'round';
  if (o.bg) { const r = Math.min(o.bgr || 0, W / 2, H / 2); g.fillStyle = o.bg; g.beginPath(); if (g.roundRect) g.roundRect(0, 0, W, H, r); else g.rect(0, 0, W, H); g.fill(); }
  const al = o.align || 'c'; g.textAlign = al === 'l' ? 'left' : al === 'r' ? 'right' : 'center';
  const x = al === 'l' ? pad : al === 'r' ? W - pad : W / 2;
  let fill = o.fill; if (o.fill2) { const gr = g.createLinearGradient(0, pad, 0, H - pad); gr.addColorStop(0, o.fill); gr.addColorStop(1, o.fill2); fill = gr; }
  let rem = tv.vis == null ? Infinity : tv.vis, placed = false, hremain = tv.hl || 0, ci = 0;
  lines.forEach((l, i) => {
    const y = pad + lh * (i + 0.5);
    let show = l, tx = x, ta = null, softCh = null, visK = Infinity, curHere = false;
    if (tv.vis != null) {
      const arr = Array.from(l), k = Math.max(0, Math.min(arr.length, Math.floor(rem))); visK = k; show = arr.slice(0, k).join(''); const fr = rem - Math.floor(rem); softCh = fr > 0 && k < arr.length && rem >= 0 ? { ch: arr[k], a: fr, pre: show } : null;
      if (tv.cur && !placed && rem <= arr.length) { show += '|'; placed = true; curHere = true; }
      rem -= arr.length + 1; tx = al === 'l' ? x : al === 'r' ? x - lw[i] : x - lw[i] / 2; ta = 'left';
    }
    if (tv.roll) { // odometer: each digit sits on a vertical wheel
      const arr = Array.from(l), x0 = al === 'l' ? x : al === 'r' ? x - lw[i] : x - lw[i] / 2, stp = o.fs * 1.1; g.textAlign = 'left'; g.fillStyle = fill;
      const put = (c2, px, dy) => { if (o.bw > 0) { g.lineWidth = o.bw * 2; g.strokeStyle = o.bc || '#000'; g.strokeText(c2, px, y + dy); } g.fillText(c2, px, y + dy); };
      arr.forEach((ch, k) => {
        const px = x0 + m.measureText(arr.slice(0, k).join('')).width, r = tv.roll[ci + k];
        if (r == null) { put(ch, px, 0); return; }
        const fl = Math.floor(r), fr = r - fl, cw = m.measureText(ch).width + 4;
        g.save(); g.beginPath(); g.rect(px - 3, y - stp / 2, cw + 6, stp); g.clip();
        put(String(((fl % 10) + 10) % 10), px, -fr * stp); put(String((((fl + 1) % 10) + 10) % 10), px, (1 - fr) * stp); g.restore();
      });
      ci += arr.length + 1;
    } else if (RS) { // rich text: draw run by run, each with its own colour / weight / size / highlight
      const arr = Array.from(l), rr = rsRuns(o, arr.slice(0, visK), gst[i], tv, fam, m, ls); let px = al === 'l' ? x : al === 'r' ? x - lw[i] : x - lw[i] / 2; g.textAlign = 'left'; softCh = null;
      rr.forEach(r => {
        const st = r.st || {}; g.font = r.font; if ('letterSpacing' in g) g.letterSpacing = ls + 'px'; const fl = st.fill || fill;
        if (st.bg) { g.save(); g.fillStyle = st.bg; const bh2 = r.fs * 1.18; g.fillRect(px - 2, y - bh2 / 2, r.w + 4, bh2); g.restore(); }
        g.save(); const bwv = st.bw != null ? st.bw : o.bw; if (bwv > 0) { g.lineJoin = 'round'; g.lineWidth = bwv * 2; g.strokeStyle = st.bc || o.bc || '#000'; g.strokeText(r.t, px, y); }
        g.fillStyle = fl; if (st.glow) { g.shadowColor = st.gc || (typeof fl === 'string' ? fl : '#fff'); g.shadowBlur = st.glow; g.fillText(r.t, px, y); g.fillText(r.t, px, y); } g.fillText(r.t, px, y); g.restore();
        if (st.ul || o.under) { g.fillStyle = fl; g.fillRect(px, y + r.fs * 0.5, r.w, Math.max(2, r.fs / 14)); }
        px += r.w;
      });
      if (curHere) { g.font = fnt; g.fillStyle = fill; g.fillText('|', px, y); } g.font = fnt;
    } else {
    if (ta) g.textAlign = ta;
    if (o.bw > 0) { g.lineWidth = o.bw * 2; g.strokeStyle = o.bc || '#000'; g.strokeText(show, tx, y); }
    g.fillStyle = fill; g.fillText(show, tx, y);
    }
    if (softCh) { const px = m.measureText(softCh.pre).width; g.save(); g.globalAlpha = softCh.a; g.fillText(softCh.ch, tx + px, y); g.restore(); }
    if (tv.hl > 0 && !RS) { const ha = Array.from(l), hk = Math.min(ha.length, hremain); hremain -= ha.length + 1; if (hk > 0) { const hx = al === 'l' ? x : al === 'r' ? x - lw[i] : x - lw[i] / 2; g.save(); g.textAlign = 'left'; g.fillStyle = tv.hlc; g.fillText(ha.slice(0, hk).join(''), hx, y); g.restore(); } }
    if (o.under && !RS) { const x0 = al === 'l' ? x : al === 'r' ? x - lw[i] : x - lw[i] / 2; g.fillRect(x0, y + o.fs * 0.5, lw[i], Math.max(2, o.fs / 14)); }
  });
  o.w = W; o.h = H;
  TXC.set(o.id, { key, cv }); return cv;
}
/* ---------- drawing layers: o.strokes = [{k:'pen'|'line'|'arrow'|'ell'|'rect', pts:[[x,y]..]}] (0..1 inside the layer box) ---------- */
function drawPath(s) {
  if (s.k === 'rect') { const [a, b] = s.pts; return [[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]], [a[0], a[1]]]; }
  if (s.k === 'ell') { const [a, b] = s.pts, cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2, rx = Math.abs(b[0] - a[0]) / 2, ry = Math.abs(b[1] - a[1]) / 2, r = []; for (let i = 0; i <= 72; i++) { const q = i / 72 * Math.PI * 2 - Math.PI / 2; r.push([cx + Math.cos(q) * rx, cy + Math.sin(q) * ry]); } return r; }
  return s.pts || [];
}
/* brushes: pen (default) pencil marker hl (highlighter) chalk neon cal (calligraphy: width follows speed + nib angle). pts are pixel coords */
function brushStroke(g, pts, b, col, w, op, seed) {
  if (pts.length < 2) return;
  const path = (dx, dy) => { g.beginPath(); pts.forEach((p, k) => k ? g.lineTo(p[0] + dx, p[1] + dy) : g.moveTo(p[0] + dx, p[1] + dy)); };
  const R = n => { const x = Math.sin((seed + 1) * 127.1 + n * 311.7) * 43758.5453; return x - Math.floor(x); };
  g.save(); g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = col; g.fillStyle = col;
  if (b === 'hl') { g.globalAlpha = op * 0.38; g.lineCap = 'butt'; g.lineWidth = w * 2.4; path(0, 0); g.stroke(); }
  else if (b === 'pencil') { g.globalAlpha = op * 0.8; g.lineWidth = Math.max(1, w * 0.3); path(0, 0); g.stroke(); g.globalAlpha = op * 0.3; for (let i = 0; i < 2; i++) { g.lineWidth = Math.max(1, w * 0.22); path((R(i) - 0.5) * w * 0.35, (R(i + 5) - 0.5) * w * 0.35); g.stroke(); } }
  else if (b === 'marker') { g.globalAlpha = op; g.lineWidth = w * 1.25; path(0, 0); g.stroke(); }
  else if (b === 'chalk') { for (let i = 0; i < 6; i++) { g.globalAlpha = op * 0.3; g.lineWidth = Math.max(1, w * 0.45); g.setLineDash([w * (0.4 + R(i) * 0.9), w * (0.3 + R(i + 9) * 0.8)]); g.lineDashOffset = R(i + 3) * w * 4; path((R(i + 20) - 0.5) * w * 0.7, (R(i + 30) - 0.5) * w * 0.7); g.stroke(); } }
  else if (b === 'neon') { g.globalAlpha = op; g.shadowColor = col; g.shadowBlur = w * 2.4; g.lineWidth = w * 0.9; path(0, 0); g.stroke(); g.stroke(); g.shadowBlur = 0; g.strokeStyle = '#ffffff'; g.globalAlpha = op * 0.9; g.lineWidth = Math.max(1, w * 0.32); path(0, 0); g.stroke(); }
  else if (b === 'cal') {
    const d = [], n = pts.length; let sum = 0; for (let i = 1; i < n; i++) { const q = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); d.push(q); sum += q; }
    const avg = Math.max(0.5, sum / d.length); let ws = d.map((q, i) => { const sp = clamp(1.8 - q / avg * 0.75, 0.3, 1.8), an = Math.atan2(pts[i + 1][1] - pts[i][1], pts[i + 1][0] - pts[i][0]); return sp * (0.4 + 0.6 * Math.abs(Math.sin(an - 0.8))); });
    for (let k = 0; k < 3; k++) ws = ws.map((v, i) => (ws[Math.max(0, i - 1)] + v * 2 + ws[Math.min(ws.length - 1, i + 1)]) / 4);
    g.globalAlpha = op; for (let i = 0; i < d.length; i++) { g.lineWidth = Math.max(0.8, w * 1.4 * ws[i]); g.beginPath(); g.moveTo(pts[i][0], pts[i][1]); g.lineTo(pts[i + 1][0], pts[i + 1][1]); g.stroke(); }
  }
  g.restore();
}
function drawTex(o) {
  const prog = o.dr && o.dr.on ? clamp((CURT - o.t0 - (o.dr.delay || 0)) / Math.max(0.05, o.dr.dur || 1), 0, 1) : 1;
  const key = ['d', o.w, o.h, (o.strokes || []).length, o.col, o.lw, o.glow, o.gc, o.dash, o.fillc, o.fo, o.sv, Math.round(prog * 600)].join('|');
  let c = TXC.get(o.id); if (c && c.key === key) return c.cv;
  const r = Math.max(0.05, Math.min(RES, 4096 / Math.max(o.w, o.h))), cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round(o.w * r)); cv.height = Math.max(1, Math.round(o.h * r));
  const g = cv.getContext('2d'); g.scale(r, r);
  const paths = (o.strokes || []).map(q => q.b === 'erase' ? [] : drawPath(q)), lens = paths.map(pl => { let L = 0; for (let i = 1; i < pl.length; i++) L += Math.hypot((pl[i][0] - pl[i - 1][0]) * o.w, (pl[i][1] - pl[i - 1][1]) * o.h); return L; });
  let left = prog * lens.reduce((a, b) => a + b, 0) + 1e-6; const X = p => p[0] * o.w, Y = p => p[1] * o.h;
  g.lineCap = 'round'; g.lineJoin = 'round'; g.lineWidth = o.lw || 10; g.strokeStyle = o.col || '#facc15'; g.fillStyle = o.fillc || '#000';
  paths.forEach((pl, i) => {
    if (left <= 0 || pl.length < 2) return; const s = o.strokes[i], full = left >= lens[i]; let want = Math.min(lens[i], left); left -= lens[i];
    const pts = [pl[0]]; let acc = 0; for (let k = 1; k < pl.length; k++) { const sg = Math.hypot((pl[k][0] - pl[k - 1][0]) * o.w, (pl[k][1] - pl[k - 1][1]) * o.h); if (acc + sg >= want) { const f = sg ? (want - acc) / sg : 0; pts.push([pl[k - 1][0] + (pl[k][0] - pl[k - 1][0]) * f, pl[k - 1][1] + (pl[k][1] - pl[k - 1][1]) * f]); break; } acc += sg; pts.push(pl[k]); }
    if (o.fillc && (s.k === 'ell' || s.k === 'rect')) { g.save(); g.globalAlpha = (o.fo == null ? 0.4 : o.fo) * prog; g.beginPath(); pl.forEach((p, k) => k ? g.lineTo(X(p), Y(p)) : g.moveTo(X(p), Y(p))); g.closePath(); g.fill(); g.restore(); }
    if (s.b && s.b !== 'pen') { brushStroke(g, pts.map(p => [X(p), Y(p)]), s.b, s.c || o.col || '#facc15', s.w || o.lw || 10, s.op == null ? 1 : s.op, i); return; }
    const stroke = () => { g.beginPath(); pts.forEach((p, k) => k ? g.lineTo(X(p), Y(p)) : g.moveTo(X(p), Y(p))); g.stroke(); };
    g.save(); if (s.c) g.strokeStyle = s.c; if (s.w) g.lineWidth = s.w; if (s.op != null) g.globalAlpha = s.op; if (o.dash > 0) g.setLineDash([o.dash, o.dash * 0.8]);
    if (o.glow > 0) { g.shadowColor = o.gc || o.col || '#facc15'; g.shadowBlur = o.glow; stroke(); stroke(); } else stroke(); g.restore();
    if (s.k === 'arrow' && full && pl.length >= 2) { const a = pl[pl.length - 2], b = pl[pl.length - 1], an = Math.atan2((b[1] - a[1]) * o.h, (b[0] - a[0]) * o.w), L = (o.lw || 10) * 3.4; g.save(); g.translate(X(b), Y(b)); g.rotate(an); g.fillStyle = o.col || '#facc15'; if (o.glow > 0) { g.shadowColor = o.gc || o.col; g.shadowBlur = o.glow; } g.beginPath(); g.moveTo(L * 0.4, 0); g.lineTo(-L * 0.8, -L * 0.62); g.lineTo(-L * 0.8, L * 0.62); g.closePath(); g.fill(); g.restore(); }
  });
  (o.strokes || []).forEach(q => { if (q.b !== 'erase') return; const pl = drawPath(q); if (pl.length < 2) return; g.save(); g.globalCompositeOperation = 'destination-out'; g.lineCap = 'round'; g.lineJoin = 'round'; g.lineWidth = q.w || 20; g.setLineDash([]); g.shadowBlur = 0; g.globalAlpha = 1; g.beginPath(); pl.forEach((p, k) => k ? g.lineTo(X(p), Y(p)) : g.moveTo(X(p), Y(p))); g.stroke(); g.restore(); });
  TXC.set(o.id, { key, cv }); return cv;
}
function getTex(o) {
  if (o.type === 'image') { const i = imgOf(o); return i && { src: i, w: o.w, h: o.h }; }
  if (o.type === 'video') { if (o._vf) return { src: o._vf, w: o.w, h: o.h }; const v = vidOf(o); if (v.readyState >= 2) v._ok = 1; return { src: v.readyState >= 2 || (v._ok && v.videoWidth > 0) ? v : posterOf(o), w: o.w, h: o.h }; }
  if (o.type === 'shape') return { src: shapeTex(o), w: o.w, h: o.h };
  if (o.type === 'draw') return { src: drawTex(o), w: o.w, h: o.h };
  if (o.type === 'text') { const o2 = tkO(o), c = textTex(o2); if (o2 !== o) { o.w = o2.w; o.h = o2.h; } return { src: c, w: o.w, h: o.h }; }
  return null;
}

/* ---------- projection ---------- */
const CAMD = { x: 0, y: 0, z: 0, rot: 0, sx: 1, fov: 60, dist: FOC, zf: 1, fbOn: false, fogOn: false, fd: 1000, dof: 400, fbs: 20, fgn: 1500, fgf: 4000, fogC: '#9aa4c8', cbl: 0, cgl: 0, vig: 0, tia: 0, tintC: '#ff7a00' };
function camPose(t) {
  if (!E.cam) return Object.assign({}, CAMD);
  let c = null;
  E.P.objects.forEach(o => { if (o.type === 'camera' && visibleAt(o, t)) c = o; });
  if (!c) return Object.assign({}, CAMD);
  const w = wpose(c, t);
  return {
    x: w.x, y: w.y, z: w.z, rot: w.rot, sx: w.sx, fov: w.fov, dist: Math.max(200, w.dist),
    zf: Math.tan(30 * D2R) / Math.tan(clamp(w.fov, 8, 160) / 2 * D2R),
    fbOn: !!c.fbOn, fogOn: !!c.fogOn, fd: w.fd, dof: w.dof, fbs: w.fbs, fgn: w.fgn, fgf: Math.max(w.fgf, w.fgn + 1), fogC: c.fogC || CAMD.fogC,
    cbl: w.cbl, cgl: w.cgl, vig: w.vig, tia: w.tia, tintC: c.tintC || CAMD.tintC
  };
}
// returns screen {x,y,k,d} relative to canvas centre, or null if behind camera
function proj(cam, X, Y, Z) {
  let dx = X - cam.x, dy = Y - cam.y; const dz = Z - cam.z;
  const c = Math.cos(-cam.rot * D2R), s = Math.sin(-cam.rot * D2R), D = cam.dist || FOC;
  const px = dx * c - dy * s, py = dx * s + dy * c, d = D - dz;
  if (d < D * 0.08) return null;
  const k = D / d * cam.sx * (cam.zf || 1);
  return { x: px * k, y: py * k, k, d };
}
function localPt(w, lx, ly, flipX, flipY) {
  lx *= w.sx * (flipX ? -1 : 1); ly *= w.sy * (flipY ? -1 : 1);
  lx += Math.tan((w.skx || 0) * D2R) * ly;
  let y = ly, z = 0, x = lx;
  const cx = Math.cos(w.rx * D2R), sx = Math.sin(w.rx * D2R);
  let y1 = y * cx - z * sx, z1 = y * sx + z * cx;
  const cy = Math.cos(w.ry * D2R), sy = Math.sin(w.ry * D2R);
  let x2 = x * cy + z1 * sy, z2 = -x * sy + z1 * cy;
  const c = Math.cos(w.rot * D2R), s = Math.sin(w.rot * D2R);
  return { x: w.x + x2 * c - y1 * s, y: w.y + x2 * s + y1 * c, z: w.z + z2 };
}
function objQuad(o, w, cam) {
  const hw = o.w / 2, hh = o.h / 2, out = [];
  for (const [a, b] of [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]]) {
    const v = localPt(w, a, b, o.flipX, o.flipY), p = proj(cam, v.x, v.y, v.z);
    if (!p) return null; out.push(p);
  }
  return out;
}

function tri(g, img, s0, s1, s2, d0, d1, d2) {
  const [x0, y0] = s0, [x1, y1] = s1, [x2, y2] = s2;
  const det = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0); if (!det) return;
  const a = ((d1.x - d0.x) * (y2 - y0) - (d2.x - d0.x) * (y1 - y0)) / det;
  const b = ((d1.y - d0.y) * (y2 - y0) - (d2.y - d0.y) * (y1 - y0)) / det;
  const c = ((d2.x - d0.x) * (x1 - x0) - (d1.x - d0.x) * (x2 - x0)) / det;
  const d = ((d2.y - d0.y) * (x1 - x0) - (d1.y - d0.y) * (x2 - x0)) / det;
  const e = d0.x - a * x0 - c * y0, f = d0.y - b * x0 - d * y0;
  g.save();
  // expand clip a hair to hide seams
  const cx = (d0.x + d1.x + d2.x) / 3, cy = (d0.y + d1.y + d2.y) / 3, ex = 0.6;
  g.beginPath();
  for (const [i, p] of [d0, d1, d2].entries()) {
    const dx = p.x - cx, dy = p.y - cy, L = Math.hypot(dx, dy) || 1, X = p.x + dx / L * ex, Y = p.y + dy / L * ex;
    i ? g.lineTo(X, Y) : g.moveTo(X, Y);
  }
  g.closePath(); g.clip(); g.transform(a, b, c, d, e, f); g.drawImage(img, 0, 0); g.restore();
}

const _sc = {};
function scratch(name, cv) {
  let s = _sc[name]; if (!s) { s = _sc[name] = document.createElement('canvas'); s.ctx = s.getContext('2d'); }
  if (s.width !== cv.width || s.height !== cv.height) { s.width = cv.width; s.height = cv.height; }
  return s.ctx;
}
function isMaskLayer(o) { return E.P.objects.some(q => q.mask && q.mask.id === o.id); }
// draw layer o only where mask layer m is (or, inverted, only where it is not)
function drawMasked(g, o, m, t, cam, B) {
  const W = g.canvas.width, H = g.canvas.height, A = scratch('mk1', g.canvas), M = scratch('mk2', g.canvas);
  const rs = c => { c.setTransform(1, 0, 0, 1, 0, 0); c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1; c.filter = 'none'; c.shadowColor = 'transparent'; c.clearRect(0, 0, W, H); };
  rs(A); rs(M);
  drawObj(A, o, t, cam, B); drawObj(M, m, t, cam, B);
  const f = (o.mask.f || 0) * B.a;
  A.setTransform(1, 0, 0, 1, 0, 0); A.globalCompositeOperation = o.mask.inv ? 'destination-out' : 'destination-in';
  if (f > 0.3) A.filter = 'blur(' + f + 'px)';
  A.drawImage(M.canvas, 0, 0); A.filter = 'none'; A.globalCompositeOperation = 'source-over';
  g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.filter = 'none'; g.drawImage(A.canvas, 0, 0); g.restore();
}
function drawObj(g, o, t, cam, B) {
  const tex = getTex(o); if (!tex) return;
  const w = wpose(o, t); if (w.op <= 0.001) return;
  const centre = proj(cam, w.x, w.y, w.z); if (!centre) { o._q = null; return; }
  const fogA = cam.fogOn ? clamp((centre.d - cam.fgn) / Math.max(1, cam.fgf - cam.fgn), 0, 1) : 0;
  const fbl = cam.fbOn ? cam.fbs * clamp((Math.abs(centre.d - cam.fd) - cam.dof / 2) / 600, 0, 1.5) : 0;
  if (fogA > 0.01) {
    const G = scratch('fog', g.canvas), W = g.canvas.width, H = g.canvas.height;
    G.setTransform(1, 0, 0, 1, 0, 0); G.globalCompositeOperation = 'source-over'; G.globalAlpha = 1; G.filter = 'none'; G.clearRect(0, 0, W, H);
    drawObjRaw(G, o, t, cam, B, tex, w, centre, fbl);
    G.setTransform(1, 0, 0, 1, 0, 0); G.globalCompositeOperation = 'source-atop'; G.globalAlpha = fogA; G.fillStyle = cam.fogC; G.fillRect(0, 0, W, H);
    G.globalCompositeOperation = 'source-over'; G.globalAlpha = 1;
    g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.filter = 'none'; g.drawImage(G.canvas, 0, 0); g.restore();
  } else drawObjRaw(g, o, t, cam, B, tex, w, centre, fbl);
}
function drawObjRaw(g, o, t, cam, B, tex, w, centre, fbl) {
  const tilt = Math.abs(w.rx) > 0.01 || Math.abs(w.ry) > 0.01;
  g.save();
  g.setTransform(B.a, 0, 0, B.a, B.x, B.y);
  g.globalAlpha = clamp(w.op, 0, 1);
  const fx = o.fx || {}, k = centre.k, blur = w.bl * k * B.a + fbl * B.a;
  if (blur > 0.3) g.filter = 'blur(' + blur + 'px)';
  if (w.gl > 0.05) { g.shadowColor = fx.glowC || '#a78bfa'; g.shadowBlur = w.gl * k * B.a; }
  else if (w.sh > 0.05) { g.shadowColor = 'rgba(0,0,0,.75)'; g.shadowBlur = w.sh * k * B.a * 0.8; g.shadowOffsetX = w.sh * 0.5 * k * B.a; g.shadowOffsetY = w.sh * 0.5 * k * B.a; }
  const q = objQuad(o, w, cam); o._q = q;
  if (!tilt) {
    g.translate(centre.x, centre.y); g.rotate((w.rot - cam.rot) * D2R);
    if (Math.abs(w.skx) > 0.01) g.transform(1, 0, Math.tan(w.skx * D2R), 1, 0, 0);
    g.scale(k * w.sx * (o.flipX ? -1 : 1), k * w.sy * (o.flipY ? -1 : 1));
    g.drawImage(tex.src, -o.w / 2, -o.h / 2, o.w, o.h);
    if (o.lb && o.lb.w > 0) { g.shadowColor = 'transparent'; g.lineWidth = o.lb.w; g.strokeStyle = o.lb.c || '#fff'; g.lineJoin = 'round'; g.beginPath(); if (o.lb.r > 0 && g.roundRect) g.roundRect(-o.w / 2, -o.h / 2, o.w, o.h, o.lb.r); else g.rect(-o.w / 2, -o.h / 2, o.w, o.h); g.stroke(); }
    if (o.txo && o.type !== 'text') { const f = ovTex(o), tc = TXC.get(f.id); if (tc) g.drawImage(tc.cv, -f.w / 2 + (o.txo.dx || 0), -f.h / 2 + (o.txo.dy || 0), f.w, f.h); }
  } else {
    const N = 8, sw = tex.src.videoWidth || tex.src.displayWidth || tex.src.naturalWidth || tex.src.width, sh = tex.src.videoHeight || tex.src.displayHeight || tex.src.naturalHeight || tex.src.height;
    const grid = [];
    for (let j = 0; j <= N; j++) { grid.push([]); for (let i = 0; i <= N; i++) {
      const v = localPt(w, (i / N - 0.5) * o.w, (j / N - 0.5) * o.h, o.flipX, o.flipY), p = proj(cam, v.x, v.y, v.z);
      grid[j].push(p ? { x: p.x, y: p.y } : null);
    } }
    g.shadowColor = 'transparent';
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const a = grid[j][i], b = grid[j][i + 1], c = grid[j + 1][i], d = grid[j + 1][i + 1];
      if (!a || !b || !c || !d) continue;
      const u0 = i / N * sw, u1 = (i + 1) / N * sw, v0 = j / N * sh, v1 = (j + 1) / N * sh;
      tri(g, tex.src, [u0, v0], [u1, v0], [u0, v1], a, b, c);
      tri(g, tex.src, [u1, v0], [u1, v1], [u0, v1], b, d, c);
    }
  }
  g.restore();
}

/* ---------- layer effects (Effect Browser) ---------- */
let CURT = 0;
const FXFOLD = ['Text', 'Documentary', 'Color & Light', 'Drawing & Edge', 'Blur', 'Distortion/Warp', 'Procedural', '3D', 'Move/Transform', 'Repeat', 'Transitions', 'Product Highlight', 'Map & Diagram'];
const nN = (k, l, min, max, s, d, u) => ({ k, l, min, max, s, d, u });
const nC = (k, l, d) => ({ k, l, c: d });
const nT = (k, l, d) => ({ k, l, b: d });
const nM = (k, l, opts, d) => ({ k, l, opts, d });
function fxClear(A) { A.setTransform(1, 0, 0, 1, 0, 0); A.globalCompositeOperation = 'source-over'; A.globalAlpha = 1; A.filter = 'none'; A.shadowColor = 'transparent'; A.clearRect(0, 0, A.canvas.width, A.canvas.height); }
function fxCopy(A, name) { const T = scratch(name, A.canvas); fxClear(T); T.drawImage(A.canvas, 0, 0); return T; }
function fxFilter(A, css) { const T = fxCopy(A, 'fxt'); fxClear(A); A.filter = css; A.drawImage(T.canvas, 0, 0); A.filter = 'none'; }
function fxPix(A, fn) { const W = A.canvas.width, H = A.canvas.height, im = A.getImageData(0, 0, W, H); fn(im.data, W, H); A.putImageData(im, 0, 0); }
function fxTint(A, col, a) { A.save(); A.setTransform(1, 0, 0, 1, 0, 0); A.globalCompositeOperation = 'source-atop'; A.globalAlpha = a; A.fillStyle = col; A.fillRect(0, 0, A.canvas.width, A.canvas.height); A.restore(); }
function fxOver(A, draw, a) { const U = scratch('fxu', A.canvas); fxClear(U); draw(U); A.save(); A.setTransform(1, 0, 0, 1, 0, 0); A.globalCompositeOperation = 'source-atop'; A.globalAlpha = a == null ? 1 : a; A.drawImage(U.canvas, 0, 0); A.restore(); }
function fxCtr(A, o) { const q = o && o._q; if (q && q.length >= 4) { const B = fxB; return [(((q[0].x + q[1].x + q[2].x + q[3].x) / 4) * B.a + B.x), (((q[0].y + q[1].y + q[2].y + q[3].y) / 4) * B.a + B.y)]; } return [A.canvas.width / 2, A.canvas.height / 2]; }
let fxB = { a: 1, x: 0, y: 0 };
function fxRand(seed) { let s = seed >>> 0 || 1; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function fxMap(A, cx, cy, fn) {
  const W = A.canvas.width, H = A.canvas.height, src = A.getImageData(0, 0, W, H), out = A.createImageData(W, H), sd = src.data, od = out.data;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const m = fn(x - cx, y - cy); if (!m) continue;
    const sx = Math.round(cx + m[0]), sy = Math.round(cy + m[1]); if (sx < 0 || sy < 0 || sx >= W || sy >= H) continue;
    const i = (y * W + x) * 4, j = (sy * W + sx) * 4; od[i] = sd[j]; od[i + 1] = sd[j + 1]; od[i + 2] = sd[j + 2]; od[i + 3] = sd[j + 3];
  }
  A.putImageData(out, 0, 0);
}
function fxAvg(A, n, place) { // average of n transformed copies (blur-like streaks)
  const T = fxCopy(A, 'fxt'); fxClear(A);
  for (let i = 0; i < n; i++) { A.save(); A.globalAlpha = 1 / (i + 1); place(A, i / Math.max(1, n - 1) - 0.5); A.drawImage(T.canvas, 0, 0); A.restore(); }
}
function fxTinted(A, col) { const U = scratch('fxu', A.canvas); fxClear(U); U.drawImage(A.canvas, 0, 0); U.globalCompositeOperation = 'source-atop'; U.fillStyle = col; U.fillRect(0, 0, A.canvas.width, A.canvas.height); U.globalCompositeOperation = 'source-over'; return U; }

// ---- documentary effects helpers
const fxEase = x => 1 - Math.pow(1 - x, 3);
const fxBack = (x, ov) => { const c1 = 1.70158 * (ov / 30), c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };
const fxBounce = x => { const n = 7.5625, d = 2.75; if (x < 1 / d) return n * x * x; if (x < 2 / d) return n * (x -= 1.5 / d) * x + 0.75; if (x < 2.5 / d) return n * (x -= 2.25 / d) * x + 0.9375; return n * (x -= 2.625 / d) * x + 0.984375; };
const TIM = () => [nN('delay', 'Delay (s)', 0, 120, 0.1, 0), nN('dur', 'Duration (s)', 0.05, 20, 0.05, 0.8), nT('out', 'Animate out at end', 0)];
function fxP(v, e) { // eased in/out progress
  const o = e.o, t0 = (o && o.t0) || 0, loc = e.t - t0, dur = Math.max(0.05, v('dur')), pin = clamp((loc - v('delay')) / dur, 0, 1); let p = fxEase(pin), po = 0;
  if (v('out') && o && o.t1 != null) { po = clamp((loc - (endOf(o) - t0 - dur)) / dur, 0, 1); if (po > 0) p = Math.min(p, 1 - fxEase(po)); }
  return { p, pin, po };
}
function fxBox(A, e) {
  let bx = 0, by = 0, bw = e.W, bh = e.H; const q = e.o && e.o._q, B = fxB;
  if (q && q.length >= 4) { const xs = q.map(a => a.x * B.a + B.x), ys = q.map(a => a.y * B.a + B.y); bx = Math.min(...xs); by = Math.min(...ys); bw = Math.max(...xs) - bx; bh = Math.max(...ys) - by; }
  return { bx, by, bw, bh, cx: bx + bw / 2, cy: by + bh / 2 };
}
function fxWordsVis(full, n) { let w = 0, inW = false, shown = 0; for (let k = 0; k < full.length; k++) { const sp = /\s/.test(full[k]); if (!sp && !inW) { if (w >= n) break; w++; inW = true; } else if (sp) inW = false; shown = k + 1; } return w < n ? full.length : shown; }
const SOON = null;
const FXL = [
  // Text
  ['Text', 'count', 'Count Up/Down', [nN('from', 'Start', -100000, 100000, 1, 0), nN('to', 'End', -100000, 100000, 1, 1000), nM('mode', 'Mode', ['Add', 'Multiply'], 0), nN('dec', 'Decimals', 0, 6, 1, 0), nT('comma', 'Comma', 0)], 'text'],
  ['Text', 'tprog', 'Text Progress', [nN('start', 'Start', 0, 100, 1, 0, '%'), nN('end', 'End', 0, 100, 1, 100, '%'), nT('cur', 'Cursor', 1)], 'text'],
  ['Text', 'timecode', 'Timecode', [nM('mode', 'Mode', ['Up', 'Down'], 0), nN('speed', 'Speed', 0.1, 10, 0.1, 1), nN('start', 'Start (s)', 0, 3600, 1, 0), nT('fr', 'Frames', 1)], 'text'],
  ['Text', 'typing', 'Typing', [nN('sp', 'Speed', 1, 200, 1, 14), nN('delay', 'Delay (s)', 0, 120, 0.1, 0), nM('unit', 'Type by', ['Letters', 'Words'], 0), nT('cur', 'Cursor', 1), nT('keep', 'Keep position', 1)], 'text'],
  ['Text', 'dscroll', 'Last Digits Scroll', [nM('n', 'Digits that scroll', ['1', '2', '3', '4'], 1), nN('delay', 'Delay (s)', 0, 120, 0.1, 0), nN('dur', 'Duration (s)', 0.1, 30, 0.1, 1.6), nN('spins', 'Full spins', 0, 50, 1, 3), nM('dir', 'Direction', ['Count up', 'Count down'], 0)], 'text'],
  ['Text', 'odometer', 'Meter Digits (Odometer)', [nM('n', 'Rolling digits', ['All', '1', '2', '3', '4', '5', '6'], 0), nN('delay', 'Delay (s)', 0, 120, 0.1, 0), nN('dur', 'Duration (s)', 0.1, 30, 0.1, 1.6), nN('stag', 'Gap between digits (s)', 0, 5, 0.05, 0.15), nN('spins', 'Extra full spins', 0, 50, 1, 1), nM('dir', 'Direction', ['Roll up', 'Roll down'], 0), nM('order', 'Starts from', ['Right digit', 'Left digit'], 0)], 'text'],
  ['Text', 'randnum', 'Random Digits Reveal', [nM('mode', 'Order', ['Left to right', 'Random', 'Together'], 0), nN('delay', 'Delay (s)', 0, 120, 0.1, 0), nN('dur', 'Duration (s)', 0.1, 30, 0.1, 1.5), nN('sp', 'Change speed', 1, 120, 1, 24)], 'text'],
  ['Text', 'tspace', 'Text Spacing', [nN('sp', 'Spacing', -20, 120, 1, 20)], 'text'],
  ['Text', 'wordbyword', 'Word by Word', [nN('sp', 'Words per second', 0.2, 20, 0.1, 2.5), nN('delay', 'Delay (s)', 0, 120, 0.1, 0)], 'text'],
  ['Text', 'letterreveal', 'Letter Reveal', [nN('sp', 'Letters per second', 1, 200, 1, 12), nN('delay', 'Delay (s)', 0, 120, 0.1, 0)], 'text'],
  ['Text', 'datetitle', 'Date + Place Title', [nM('n', 'Digits that scroll', ['1', '2', '3', '4'], 1), nN('delay', 'Delay (s)', 0, 120, 0.1, 0), nN('dur', 'Scroll time (s)', 0.1, 30, 0.1, 1.4), nN('spins', 'Full spins', 0, 50, 1, 3), nN('pause', 'Pause (s)', 0, 20, 0.1, 0.3), nN('sp', 'Place speed', 1, 200, 1, 14)], 'text'],
  ['Text', 'subtitle', 'Subtitle Highlight', [nC('col', 'Highlight colour', '#facc15'), nN('sp', 'Words per second', 0.2, 20, 0.1, 2.5), nN('delay', 'Delay (s)', 0, 120, 0.1, 0)], 'text'],
  ['Documentary', 'lowerthird', 'Lower Third', [nC('col', 'Bar colour', '#e11d48'), nC('acc', 'Accent colour', '#ffffff'), nN('pad', 'Padding', 0, 100, 1, 16), nN('accw', 'Accent width', 0, 60, 1, 8), nM('dir', 'From', ['Left', 'Right'], 0)].concat(TIM()), (A, v, e) => {
    const { p, pin, po } = fxP(v, e), b = fxBox(A, e), pad = v('pad') * e.s, aw = v('accw') * e.s, right = Math.round(v('dir')) === 1, k = po > 0 ? 1 - fxEase(po) : 1;
    const bp = fxEase(clamp(pin / 0.6, 0, 1)) * k, tp = fxEase(clamp((pin - 0.35) / 0.65, 0, 1)) * k, T = fxCopy(A, 'fxt'); fxClear(A);
    const rx = b.bx - pad, rw = b.bw + pad * 2, ry = b.by - pad * 0.5, rh = b.bh + pad;
    A.save(); A.fillStyle = v('col'); const w = rw * bp; if (right) A.fillRect(rx + rw - w, ry, w, rh); else A.fillRect(rx, ry, w, rh); A.fillStyle = v('acc'); if (aw > 0 && bp > 0) { if (right) A.fillRect(rx + rw - aw, ry, aw, rh); else A.fillRect(rx, ry, aw, rh); } A.restore();
    A.save(); A.beginPath(); A.rect(rx, ry, rw, rh); A.clip(); A.globalAlpha = tp; A.drawImage(T.canvas, (right ? 1 : -1) * (1 - tp) * 40 * e.s, 0); A.restore();
  }],
  ['Documentary', 'fade', 'Fade In/Out', TIM(), (A, v, e) => { const { p } = fxP(v, e); if (p >= 1) return; const T = fxCopy(A, 'fxt'); fxClear(A); A.globalAlpha = p; A.drawImage(T.canvas, 0, 0); A.globalAlpha = 1; }],
  ['Documentary', 'pop', 'Pop', [nN('from', 'Start scale', 0, 200, 1, 0, '%'), nN('over', 'Bounce', 0, 100, 1, 30, '%')].concat(TIM()), (A, v, e) => {
    const { pin, po } = fxP(v, e), b = fxBox(A, e), f = v('from') / 100; let sc = f + (1 - f) * fxBack(pin, v('over')); if (po > 0) sc *= 1 - fxEase(po);
    if (pin >= 1 && po === 0) return; const T = fxCopy(A, 'fxt'); fxClear(A); A.save(); A.globalAlpha = clamp(sc * 2, 0, 1); A.translate(b.cx, b.cy); A.scale(Math.max(0, sc), Math.max(0, sc)); A.translate(-b.cx, -b.cy); A.drawImage(T.canvas, 0, 0); A.restore();
  }],
  ['Documentary', 'highlight', 'Highlight', [nC('col', 'Colour', '#facc15'), nN('h', 'Height', 10, 200, 1, 70, '%'), nN('a', 'Opacity', 0, 100, 1, 85, '%'), nN('pad', 'Padding', 0, 100, 1, 10), nT('behind', 'Behind text', 1)].concat(TIM()), (A, v, e) => {
    const { p } = fxP(v, e), b = fxBox(A, e), pad = v('pad') * e.s, h = b.bh * v('h') / 100; A.save(); if (v('behind')) A.globalCompositeOperation = 'destination-over'; A.globalAlpha = v('a') / 100; A.fillStyle = v('col'); A.fillRect(b.bx - pad, b.cy - h / 2, (b.bw + pad * 2) * p, h); A.restore();
  }],
  ['Documentary', 'underline', 'Underline Draw', [nC('col', 'Colour', '#facc15'), nN('w', 'Thickness', 1, 60, 1, 6), nN('off', 'Offset', -50, 100, 1, 4)].concat(TIM()), (A, v, e) => {
    const { p } = fxP(v, e), b = fxBox(A, e); A.save(); A.strokeStyle = v('col'); A.lineWidth = v('w') * e.s; A.lineCap = 'round'; const y = b.by + b.bh + v('off') * e.s; A.beginPath(); A.moveTo(b.bx, y); A.lineTo(b.bx + b.bw * p, y); A.stroke(); A.restore();
  }],
  ['Documentary', 'quote', 'Quote Card', [nC('col', 'Colour', '#facc15'), nN('size', 'Mark size', 10, 400, 1, 100, '%'), nN('bar', 'Side bar', 0, 40, 1, 8)].concat(TIM()), (A, v, e) => {
    const { p } = fxP(v, e), b = fxBox(A, e), fs = Math.max(20 * e.s, b.bh * 1.1 * v('size') / 100); A.save(); A.globalAlpha = p; A.fillStyle = v('col'); A.font = 'bold ' + fs + 'px Georgia, serif'; A.textBaseline = 'middle'; A.textAlign = 'right'; A.fillText('“', b.bx + fs * 0.1, b.by + fs * 0.1); A.textAlign = 'left'; A.fillText('”', b.bx + b.bw - fs * 0.1, b.by + b.bh); if (v('bar') > 0) A.fillRect(b.bx - fs * 0.55 - v('bar') * e.s, b.by, v('bar') * e.s, b.bh); A.restore();
  }],
  ['Documentary', 'redact', 'Redact (black bars)', [nC('col', 'Colour', '#000000'), nN('n', 'Bars (0 = per line)', 0, 20, 1, 0), nN('delay', 'Delay (s)', 0, 120, 0.1, 0), nN('dur', 'Wipe time (s)', 0.05, 20, 0.05, 0.5), nN('hold', 'Hold (s)', 0, 120, 0.1, 1.5), nT('open', 'Then reveal', 1)], (A, v, e) => {
    const o = e.o, loc = e.t - ((o && o.t0) || 0), du = Math.max(0.05, v('dur')), pin = fxEase(clamp((loc - v('delay')) / du, 0, 1)), po = v('open') ? fxEase(clamp((loc - v('delay') - du - v('hold')) / du, 0, 1)) : 0, b = fxBox(A, e);
    const n = Math.max(1, Math.round(v('n')) || String((o && o.text) || '').split('\n').length), pad = b.bh * 0.08, bh = (b.bh - pad * 2) / n, x0 = b.bx + pad, w = (b.bw - pad * 2);
    A.save(); A.fillStyle = v('col'); for (let i = 0; i < n; i++) { const a = x0 + w * po, ww = w * (pin - po); if (ww > 0) A.fillRect(a, b.by + pad + i * bh + bh * 0.06, ww, bh * 0.88); } A.restore();
  }],
  ['Documentary', 'glitch', 'Glitch', [nN('a', 'Amount', 0, 100, 1, 55, '%'), nN('sp', 'Rate (per s)', 1, 30, 1, 10), nN('d', 'Shift', 1, 200, 1, 30)], (A, v, e) => {
    const k = Math.floor(e.t * v('sp')), r = fxRand(k * 7919 + 13); if (r() > v('a') / 100) return;
    const T = fxCopy(A, 'fxt'), b = fxBox(A, e); fxClear(A); const n = 5 + Math.floor(r() * 5); let y = b.by;
    for (let i = 0; i < n; i++) { const h = (b.bh / n) * (0.5 + r()), dx = (r() - 0.5) * 2 * v('d') * e.s; A.drawImage(T.canvas, 0, y, e.W, h, dx, y, e.W, h); y += h; }
    A.drawImage(T.canvas, 0, 0, e.W, b.by, 0, 0, e.W, b.by); A.drawImage(T.canvas, 0, y, e.W, e.H - y, 0, y, e.W, e.H - y);
    FXD.rgbsplit.fn(A, kk => kk === 'd' ? v('d') * 0.25 : r() * 360, e);
  }],
  ['Documentary', 'flicker', 'Flicker', [nN('a', 'Amount', 0, 100, 1, 60, '%'), nN('sp', 'Rate (per s)', 1, 60, 1, 18)], (A, v, e) => { const r = fxRand(Math.floor(e.t * v('sp')) * 31 + 5), x = r(); if (x > 0.6) return; const T = fxCopy(A, 'fxt'); fxClear(A); A.globalAlpha = 1 - (0.3 + x) * v('a') / 100 * 1.4; A.drawImage(T.canvas, 0, 0); A.globalAlpha = 1; }],
  ['Documentary', 'credits', 'Scroll Credits', [nN('sp', 'Scroll speed', 1, 300, 1, 12, '%/s'), nN('delay', 'Delay (s)', 0, 120, 0.1, 0)], (A, v, e) => {
    const o = e.o, loc = Math.max(0, e.t - ((o && o.t0) || 0) - v('delay')), b = fxBox(A, e), T = fxCopy(A, 'fxt'); fxClear(A);
    A.drawImage(T.canvas, 0, (e.H - b.by) - loc * v('sp') / 100 * e.H);
  }],
  ['Documentary', 'pin', 'Map Pin Label', [nC('col', 'Pin colour', '#ef4444'), nN('size', 'Pin size', 10, 400, 1, 100, '%')].concat(TIM()), (A, v, e) => {
    const { pin } = fxP(v, e), b = fxBox(A, e), r = Math.max(8 * e.s, b.bh * 0.32 * v('size') / 100), gap = 6 * e.s, tipY = b.by - gap - (1 - fxBounce(pin)) * b.bh * 3;
    A.save(); A.globalAlpha = clamp(pin * 3, 0, 1); A.fillStyle = v('col'); A.beginPath(); A.arc(b.cx, tipY - r * 2, r, Math.PI * 0.82, Math.PI * 2.18); A.lineTo(b.cx, tipY); A.closePath(); A.fill(); A.fillStyle = '#fff'; A.beginPath(); A.arc(b.cx, tipY - r * 2, r * 0.38, 0, 7); A.fill(); A.restore();
  }],
  // Color & Light
  ['Color & Light', 'bright', 'Brightness/Contrast', [nN('b', 'Brightness', -100, 100, 1, 20), nN('c', 'Contrast', -100, 100, 1, 0)], (A, v) => fxFilter(A, 'brightness(' + (1 + v('b') / 100) + ') contrast(' + (1 + v('c') / 100) + ')')],
  ['Color & Light', 'exposure', 'Exposure/Gamma', [nN('e', 'Exposure', -2, 2, 0.05, 0.5)], (A, v) => fxFilter(A, 'brightness(' + Math.pow(2, v('e')) + ')')],
  ['Color & Light', 'hue', 'Hue Shift', [nN('h', 'Hue', -180, 180, 1, 90, '°')], (A, v) => fxFilter(A, 'hue-rotate(' + v('h') + 'deg)')],
  ['Color & Light', 'invert', 'Invert', [nN('a', 'Amount', 0, 100, 1, 100, '%')], (A, v) => fxFilter(A, 'invert(' + v('a') + '%)')],
  ['Color & Light', 'satur', 'Saturation/Vibrance', [nN('s', 'Saturation', 0, 300, 1, 160, '%')], (A, v) => fxFilter(A, 'saturate(' + v('s') + '%)')],
  ['Color & Light', 'colorize', 'Colorize', [nC('col', 'Colour', '#ff4fa3'), nN('a', 'Amount', 0, 100, 1, 80, '%')], (A, v) => { fxFilter(A, 'grayscale(1)'); fxTint(A, v('col'), v('a') / 100); }],
  ['Color & Light', 'solid', 'Solid Color', [nC('col', 'Colour', '#8b5cf6'), nN('a', 'Amount', 0, 100, 1, 100, '%')], (A, v) => fxTint(A, v('col'), v('a') / 100)],
  ['Color & Light', 'temp', 'Color Temperature', [nN('k', 'Warm/Cool', -100, 100, 1, 40)], (A, v) => fxTint(A, v('k') >= 0 ? '#ff8a00' : '#2a8bff', Math.abs(v('k')) / 250)],
  ['Color & Light', 'gradov', 'Gradient Overlay', [nC('c1', 'Colour 1', '#ff4fa3'), nC('c2', 'Colour 2', '#4f8bff'), nN('ang', 'Angle', 0, 360, 1, 90, '°'), nN('a', 'Amount', 0, 100, 1, 70, '%')], (A, v) => { const W = A.canvas.width, H = A.canvas.height, r = v('ang') * D2R, d = Math.hypot(W, H) / 2, dx = Math.cos(r) * d, dy = Math.sin(r) * d; fxOver(A, U => { const gr = U.createLinearGradient(W / 2 - dx, H / 2 - dy, W / 2 + dx, H / 2 + dy); gr.addColorStop(0, v('c1')); gr.addColorStop(1, v('c2')); U.fillStyle = gr; U.fillRect(0, 0, W, H); }, v('a') / 100); }],
  ['Color & Light', 'threshold', 'Threshold', [nN('l', 'Level', 0, 255, 1, 128)], (A, v) => fxPix(A, (d) => { const L = v('l'); for (let i = 0; i < d.length; i += 4) { const y = 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2], c = y >= L ? 255 : 0; d[i] = d[i + 1] = d[i + 2] = c; } })],
  ['Color & Light', 'poster', 'Posterize', [nN('n', 'Levels', 2, 12, 1, 4)], (A, v) => fxPix(A, (d) => { const n = Math.max(2, Math.round(v('n'))) - 1; for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) d[i + c] = Math.round(d[i + c] / 255 * n) / n * 255; })],
  ['Color & Light', 'rgbsplit', 'RGB Split', [nN('d', 'Distance', 0, 60, 1, 10), nN('ang', 'Angle', 0, 360, 1, 0, '°')], (A, v, e) => {
    const T = fxCopy(A, 'fxt'), U = scratch('fxu', A.canvas), r = v('ang') * D2R, dx = Math.cos(r) * v('d') * e.s, dy = Math.sin(r) * v('d') * e.s; fxClear(A);
    [['#ff0000', -1], ['#00ff00', 0], ['#0000ff', 1]].forEach(([col, k]) => { fxClear(U); U.drawImage(T.canvas, 0, 0); U.globalCompositeOperation = 'multiply'; U.fillStyle = col; U.fillRect(0, 0, e.W, e.H); U.globalCompositeOperation = 'destination-in'; U.drawImage(T.canvas, 0, 0); A.globalCompositeOperation = 'lighter'; A.drawImage(U.canvas, dx * k, dy * k); });
    A.globalCompositeOperation = 'source-over';
  }],
  ['Color & Light', 'lshadow', 'Long Shadow', [nC('col', 'Colour', '#3b1d8f'), nN('len', 'Length', 0, 300, 1, 80), nN('ang', 'Angle', 0, 360, 1, 45, '°')], (A, v, e) => {
    const T = fxCopy(A, 'fxt'), U = fxTinted(A, v('col')), r = v('ang') * D2R, L = v('len') * e.s; fxClear(A);
    for (let d = L; d > 0; d -= Math.max(1, e.s * 1.5)) A.drawImage(U.canvas, Math.cos(r) * d, Math.sin(r) * d);
    A.drawImage(T.canvas, 0, 0);
  }],
  ['Color & Light', 'sglow', 'Soft Glow', [nN('r', 'Radius', 0, 80, 1, 24), nN('a', 'Amount', 0, 100, 1, 60, '%')], (A, v, e) => { const T = fxCopy(A, 'fxt'); A.save(); A.globalCompositeOperation = 'screen'; A.globalAlpha = v('a') / 100; A.filter = 'blur(' + v('r') * e.s + 'px)'; A.drawImage(T.canvas, 0, 0); A.restore(); }],
  ['Color & Light', 'lglow', 'Light Glow', [nN('r', 'Radius', 0, 80, 1, 30), nN('a', 'Amount', 0, 100, 1, 80, '%')], (A, v, e) => { const T = fxCopy(A, 'fxt'); A.save(); A.globalCompositeOperation = 'lighter'; A.globalAlpha = v('a') / 100; A.filter = 'blur(' + v('r') * e.s + 'px)'; A.drawImage(T.canvas, 0, 0); A.restore(); }],
  ['Color & Light', 'shine', 'Shine', [nC('col', 'Colour', '#ffffff'), nN('ang', 'Direction', 0, 360, 1, 90, '°'), nN('w', 'Width', 1, 400, 1, 22, '%'), nN('sp', 'Speed', 0.05, 20, 0.05, 1), nN('a', 'Intensity', 0, 500, 1, 90, '%'), nN('gap', 'Pause', 0, 500, 1, 25, '%'), nN('n', 'Shines (0 = loop)', 0, 50, 1, 0)], (A, v, e) => {
    const q = e.o && e.o._q, B = fxB; let hw = e.W / 2, hh = e.H / 2, cx = e.W / 2, cy = e.H / 2;
    if (q && q.length >= 4) { const xs = q.map(p => p.x * B.a + B.x), ys = q.map(p => p.y * B.a + B.y); cx = (Math.min(...xs) + Math.max(...xs)) / 2; cy = (Math.min(...ys) + Math.max(...ys)) / 2; hw = (Math.max(...xs) - Math.min(...xs)) / 2; hh = (Math.max(...ys) - Math.min(...ys)) / 2; }
    const r = v('ang') * D2R, L = Math.abs(Math.cos(r)) * hw + Math.abs(Math.sin(r)) * hh, bw = Math.max(3, v('w') / 100 * L * 2), sweep = 1 / Math.max(0.01, v('sp')), cyc = sweep * (1 + v('gap') / 100), loc = Math.max(0, e.t - ((e.o && e.o.t0) || 0)), idx = Math.floor(loc / cyc), n = Math.round(v('n'));
    if (n > 0 && idx >= n) return; const u = (loc % cyc) / sweep; if (u > 1) return;
    const pos = -L - bw + u * (2 * L + 2 * bw), tot = v('a') / 100, reps = Math.max(1, Math.ceil(tot));
    for (let i = 0; i < reps; i++) fxOver(A, U => { U.translate(cx, cy); U.rotate(r); const gr = U.createLinearGradient(pos, 0, pos + bw, 0); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.5, v('col')); gr.addColorStop(1, 'rgba(255,255,255,0)'); U.fillStyle = gr; U.fillRect(-4000, -4000, 8000, 8000); }, Math.min(1, tot - i));
  }],
  ['Color & Light', 'bumpmap', 'Bump Map', SOON], ['Color & Light', 'colbal', 'Color Balance', SOON], ['Color & Light', 'coltune', 'Color Tune', SOON], ['Color & Light', 'darkglow', 'Dark Glow', SOON], ['Color & Light', 'fourgrad', 'Four-color Gradient', SOON], ['Color & Light', 'gradmap', 'Gradient Map', SOON], ['Color & Light', 'hilite', 'Highlights and Shadows', SOON], ['Color & Light', 'hotcol', 'Hot Color', SOON], ['Color & Light', 'palmap', 'Palette Map', SOON], ['Color & Light', 'rshadow', 'Radial Shadow', SOON], ['Color & Light', 'rays', 'Rays', SOON], ['Color & Light', 'repcol', 'Replace Color', SOON], ['Color & Light', 'spectral', 'Spectral Map', SOON], ['Color & Light', 'spot', 'Spot Color', SOON],
  // Drawing & Edge
  ['Drawing & Edge', 'glow', 'Glow', [nC('col', 'Colour', '#a78bfa'), nN('r', 'Size', 0, 80, 1, 24), nN('a', 'Strength', 0, 100, 1, 100, '%')], (A, v, e) => { const U = fxTinted(A, v('col')); A.save(); A.globalCompositeOperation = 'destination-over'; A.globalAlpha = v('a') / 100; A.filter = 'blur(' + v('r') * e.s + 'px)'; A.drawImage(U.canvas, 0, 0); A.drawImage(U.canvas, 0, 0); A.restore(); }],
  ['Drawing & Edge', 'stroke', 'Stroke Color', [nC('col', 'Colour', '#ffffff'), nN('w', 'Width', 0, 40, 1, 6)], (A, v, e) => { const U = fxTinted(A, v('col')), w = v('w') * e.s; A.save(); A.globalCompositeOperation = 'destination-over'; for (let i = 0; i < 16; i++) { const a = i / 16 * Math.PI * 2; A.drawImage(U.canvas, Math.cos(a) * w, Math.sin(a) * w); } A.restore(); }],
  ['Drawing & Edge', 'edges', 'Find Edges', [nN('a', 'Strength', 0, 400, 1, 200, '%')], (A, v) => fxPix(A, (d, W, H) => { const s = d.slice(), k = v('a') / 100, L = (x, y) => { x = Math.min(W - 1, Math.max(0, x)); y = Math.min(H - 1, Math.max(0, y)); const i = (y * W + x) * 4; return (s[i] + s[i + 1] + s[i + 2]) / 3 * (s[i + 3] / 255); }; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const gx = L(x + 1, y - 1) + 2 * L(x + 1, y) + L(x + 1, y + 1) - L(x - 1, y - 1) - 2 * L(x - 1, y) - L(x - 1, y + 1), gy = L(x - 1, y + 1) + 2 * L(x, y + 1) + L(x + 1, y + 1) - L(x - 1, y - 1) - 2 * L(x, y - 1) - L(x + 1, y - 1), m = Math.min(255, Math.hypot(gx, gy) * k * 0.25), i = (y * W + x) * 4; d[i] = d[i + 1] = d[i + 2] = m; d[i + 3] = 255; } })],
  ['Drawing & Edge', 'halftone', 'Halftone Dots', [nN('s', 'Size', 4, 60, 1, 14), nC('col', 'Colour', '#111111')], (A, v, e) => {
    const T = fxCopy(A, 'fxt'), W = e.W, H = e.H, st = Math.max(3, v('s') * e.s), im = T.getImageData(0, 0, W, H).data; fxClear(A); A.fillStyle = v('col');
    for (let y = st / 2; y < H; y += st) for (let x = st / 2; x < W; x += st) { const i = (Math.floor(y) * W + Math.floor(x)) * 4, al = im[i + 3] / 255; if (al < 0.05) continue; const lu = 1 - (0.3 * im[i] + 0.59 * im[i + 1] + 0.11 * im[i + 2]) / 255, r = st * 0.62 * Math.sqrt(Math.max(0.08, lu)) * al; A.beginPath(); A.arc(x, y, r, 0, 7); A.fill(); }
  }],
  ['Drawing & Edge', 'cmyk', 'CMYK Halftone Dots', SOON], ['Drawing & Edge', 'contgrad', 'Contour Gradient', SOON], ['Drawing & Edge', 'contlines', 'Contour Lines', SOON], ['Drawing & Edge', 'drawprog', 'Drawing Progress', SOON], ['Drawing & Edge', 'edgeglow', 'Edge Glow', SOON], ['Drawing & Edge', 'electric', 'Electric Edges', SOON], ['Drawing & Edge', 'glowscan', 'Glow Scan', SOON], ['Drawing & Edge', 'halflines', 'Halftone Lines', SOON], ['Drawing & Edge', 'innerglow', 'Inner Glow', SOON], ['Drawing & Edge', 'rough', 'Roughen Edges', SOON], ['Drawing & Edge', 'bevel', 'Smooth Bevel', SOON], ['Drawing & Edge', 'smooth', 'Smooth Edges', SOON], ['Drawing & Edge', 'taper', 'Stroke Taper', SOON],
  // Blur
  ['Blur', 'gblur', 'Gaussian Blur', [nN('r', 'Amount', 0, 80, 1, 12)], (A, v, e) => fxFilter(A, 'blur(' + v('r') * e.s + 'px)')],
  ['Blur', 'boxblur', 'Box Blur', [nN('r', 'Amount', 0, 80, 1, 10)], (A, v, e) => fxFilter(A, 'blur(' + v('r') * e.s * 0.8 + 'px)')],
  ['Blur', 'lensblur', 'Lens Blur', [nN('r', 'Amount', 0, 80, 1, 14)], (A, v, e) => fxFilter(A, 'blur(' + v('r') * e.s + 'px)')],
  ['Blur', 'dirblur', 'Directional Blur', [nN('len', 'Length', 0, 200, 1, 40), nN('ang', 'Angle', 0, 360, 1, 0, '°')], (A, v, e) => { const r = v('ang') * D2R, L = v('len') * e.s; fxAvg(A, 14, (c, u) => c.translate(Math.cos(r) * L * u, Math.sin(r) * L * u)); }],
  ['Blur', 'motblur', 'Motion Blur', [nN('len', 'Length', 0, 200, 1, 40), nN('ang', 'Angle', 0, 360, 1, 0, '°')], (A, v, e) => { const r = v('ang') * D2R, L = v('len') * e.s; fxAvg(A, 14, (c, u) => c.translate(Math.cos(r) * L * u, Math.sin(r) * L * u)); }],
  ['Blur', 'zoomblur', 'Zoom Blur', [nN('a', 'Amount', 0, 60, 1, 14, '%')], (A, v, e) => { const [cx, cy] = fxCtr(A, e.o), k = v('a') / 100; fxAvg(A, 14, (c, u) => { const s = 1 + k * u; c.translate(cx, cy); c.scale(s, s); c.translate(-cx, -cy); }); }],
  ['Blur', 'spinblur', 'Spin Blur', [nN('a', 'Angle', 0, 90, 1, 14, '°')], (A, v, e) => { const [cx, cy] = fxCtr(A, e.o), k = v('a') * D2R; fxAvg(A, 14, (c, u) => { c.translate(cx, cy); c.rotate(k * u); c.translate(-cx, -cy); }); }],
  ['Blur', 'mosaic', 'Mosaic', [nN('s', 'Block size', 2, 100, 1, 16)], (A, v, e) => fxMosaic(A, v('s') * e.s)],
  ['Blur', 'sharpen', 'Sharpen', [nN('a', 'Amount', 0, 300, 1, 100, '%')], (A, v) => fxPix(A, (d, W, H) => { const s = d.slice(), k = v('a') / 100; for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const i = (y * W + x) * 4; for (let c = 0; c < 3; c++) { const n = s[i + c - 4] + s[i + c + 4] + s[i + c - W * 4] + s[i + c + W * 4]; d[i + c] = Math.min(255, Math.max(0, s[i + c] + k * (s[i + c] * 4 - n) * 0.5)); } } })],
  ['Blur', 'chromzoom', 'Chromatic Zoom Blur', SOON], ['Blur', 'innerblur', 'Inner Blur', SOON], ['Blur', 'linstreak', 'Linear Streaks', SOON], ['Blur', 'maskblur', 'Mask Blur', SOON], ['Blur', 'spinstreak', 'Spin Streaks', SOON], ['Blur', 'streakstripes', 'Streak Stripes', SOON], ['Blur', 'unsharp', 'Unsharp Mask', SOON], ['Blur', 'warpblur', 'Warp Blur', SOON], ['Blur', 'zoomstreak', 'Zoom Streaks', SOON],
  // Distortion / Warp
  ['Distortion/Warp', 'mirror', 'Mirror', [nN('ang', 'Angle', 0, 180, 1, 0, '°')], (A, v, e) => { const [cx, cy] = fxCtr(A, e.o), T = fxCopy(A, 'fxt'), a = v('ang') * D2R, big = e.W + e.H; A.save(); A.translate(cx, cy); A.rotate(a); A.beginPath(); A.rect(0, -big, big, 2 * big); A.clip(); A.clearRect(-big, -big, 3 * big, 3 * big); A.scale(-1, 1); A.rotate(-a); A.translate(-cx, -cy); A.drawImage(T.canvas, 0, 0); A.restore(); }],
  ['Distortion/Warp', 'pixelate', 'Pixelate', [nN('s', 'Pixel size', 2, 100, 1, 12)], (A, v, e) => fxMosaic(A, v('s') * e.s)],
  ['Distortion/Warp', 'wave', 'Wave Warp', [nN('amp', 'Amplitude', 0, 120, 1, 20), nN('fr', 'Frequency', 1, 40, 1, 8), nN('sp', 'Speed', -10, 10, 0.1, 2)], (A, v, e) => { const T = fxCopy(A, 'fxt'), H = e.H, step = Math.max(2, Math.round(e.s * 2)); fxClear(A); for (let y = 0; y < H; y += step) A.drawImage(T.canvas, 0, y, e.W, step, Math.sin(y / H * v('fr') * 6.283 + e.t * v('sp')) * v('amp') * e.s, y, e.W, step); }],
  ['Distortion/Warp', 'swirl', 'Swirl', [nN('a', 'Angle', -720, 720, 1, 120, '°'), nN('r', 'Radius', 10, 100, 1, 50, '%')], (A, v, e) => { const [cx, cy] = fxCtr(A, e.o), R = Math.min(e.W, e.H) * v('r') / 100, an = v('a') * D2R; fxMap(A, cx, cy, (dx, dy) => { const r = Math.hypot(dx, dy); if (r >= R) return null; const t = (1 - r / R), th = Math.atan2(dy, dx) + an * t * t; return [Math.cos(th) * r, Math.sin(th) * r]; }); }],
  ['Distortion/Warp', 'pinch', 'Pinch/Bulge', [nN('a', 'Amount', -100, 100, 1, 60), nN('r', 'Radius', 10, 100, 1, 50, '%')], (A, v, e) => { const [cx, cy] = fxCtr(A, e.o), R = Math.min(e.W, e.H) * v('r') / 100, k = v('a') / 100; fxMap(A, cx, cy, (dx, dy) => { const r = Math.hypot(dx, dy); if (r >= R || r < 1) return null; const n = r / R, f = Math.pow(n, 1 + k * 0.8); return [dx / r * f * R, dy / r * f * R]; }); }],
  ['Distortion/Warp', 'ripple', 'Circular Ripple', [nN('amp', 'Amplitude', 0, 60, 1, 10), nN('fr', 'Frequency', 1, 40, 1, 12), nN('sp', 'Speed', -10, 10, 0.1, 3)], (A, v, e) => { const [cx, cy] = fxCtr(A, e.o), amp = v('amp') * e.s, fr = v('fr') / Math.min(e.W, e.H) * 6.283 * 2; fxMap(A, cx, cy, (dx, dy) => { const r = Math.hypot(dx, dy) || 1, o = Math.sin(r * fr - e.t * v('sp')) * amp; return [dx + dx / r * o, dy + dy / r * o]; }); }],
  ['Distortion/Warp', 'kaleido', 'Kaleidoscope', [nN('ang', 'Angle', 0, 180, 1, 0, '°')], (A, v, e) => { const [cx, cy] = fxCtr(A, e.o), a = v('ang') * D2R, big = e.W + e.H; [0, Math.PI / 2].forEach(b => { const T = fxCopy(A, 'fxt'); A.save(); A.translate(cx, cy); A.rotate(a + b); A.beginPath(); A.rect(0, -big, big, 2 * big); A.clip(); A.clearRect(-big, -big, 3 * big, 3 * big); A.scale(-1, 1); A.rotate(-a - b); A.translate(-cx, -cy); A.drawImage(T.canvas, 0, 0); A.restore(); }); }],
  ['Distortion/Warp', 'tiles', 'Tiles', [nN('n', 'Count', 1, 10, 1, 3)], (A, v, e) => { const T = fxCopy(A, 'fxt'), n = Math.round(v('n')), w = e.W / n, h = e.H / n; fxClear(A); for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) A.drawImage(T.canvas, i * w, j * h, w, h); }],
  ['Distortion/Warp', 'sphere360', '360 Reorient Sphere', SOON], ['Distortion/Warp', 'view360', '360 Viewer', SOON], ['Distortion/Warp', 'bend', 'Bend', SOON], ['Distortion/Warp', 'curl', 'Curl', SOON], ['Distortion/Warp', 'dispmap', 'Displacement Map', SOON], ['Distortion/Warp', 'fractwarp', 'Fractal Warp', SOON], ['Distortion/Warp', 'glass', 'Glass', SOON], ['Distortion/Warp', 'hexrot', 'Hexagon Tile Rotate', SOON], ['Distortion/Warp', 'hexshift', 'Hexagon Tile Shift', SOON], ['Distortion/Warp', 'hextile', 'Hexagon Tiling', SOON], ['Distortion/Warp', 'innerpinch', 'Inner Pinch/Bulge', SOON], ['Distortion/Warp', 'ominoglass', 'Ominio Glass', SOON], ['Distortion/Warp', 'polar', 'Polar Coordinates', SOON], ['Distortion/Warp', 'polardisp', 'Polar Displacement Map', SOON], ['Distortion/Warp', 'squeeze', 'Squeeze', SOON], ['Distortion/Warp', 'stretchseg', 'Stretch Segment', SOON], ['Distortion/Warp', 'tilerot', 'Tile Rotate', SOON], ['Distortion/Warp', 'tileshift', 'Tile Shift', SOON], ['Distortion/Warp', 'turbdisp', 'Turbulent Displace', SOON],
  // Procedural
  ['Procedural', 'stripes', 'Stripes', [nC('col', 'Colour', '#4f8bff'), nN('w', 'Width', 2, 200, 1, 30), nN('ang', 'Angle', 0, 180, 1, 45, '°'), nN('a', 'Amount', 0, 100, 1, 80, '%')], (A, v, e) => fxOver(A, U => { const w = v('w') * e.s, big = e.W + e.H; U.fillStyle = v('col'); U.translate(e.W / 2, e.H / 2); U.rotate(v('ang') * D2R); for (let x = -big; x < big; x += w * 2) U.fillRect(x, -big, w, big * 2); }, v('a') / 100)],
  ['Procedural', 'grid', 'Grid', [nC('col', 'Colour', '#ffffff'), nN('s', 'Cell size', 10, 300, 1, 60), nN('w', 'Line width', 1, 20, 1, 3), nN('a', 'Amount', 0, 100, 1, 80, '%')], (A, v, e) => fxOver(A, U => { const s = v('s') * e.s; U.strokeStyle = v('col'); U.lineWidth = v('w') * e.s; U.beginPath(); for (let x = 0; x < e.W; x += s) { U.moveTo(x, 0); U.lineTo(x, e.H); } for (let y = 0; y < e.H; y += s) { U.moveTo(0, y); U.lineTo(e.W, y); } U.stroke(); }, v('a') / 100)],
  ['Procedural', 'dots', 'Dots', [nC('col', 'Colour', '#ffd166'), nN('s', 'Spacing', 8, 200, 1, 40), nN('r', 'Dot size', 1, 100, 1, 30, '%'), nN('a', 'Amount', 0, 100, 1, 90, '%')], (A, v, e) => fxOver(A, U => { const s = v('s') * e.s, r = s * v('r') / 200; U.fillStyle = v('col'); for (let y = s / 2; y < e.H; y += s) for (let x = s / 2; x < e.W; x += s) { U.beginPath(); U.arc(x, y, r, 0, 7); U.fill(); } }, v('a') / 100)],
  ['Procedural', 'noise', 'Noise', [nN('a', 'Amount', 0, 100, 1, 40, '%'), nN('s', 'Grain size', 1, 12, 1, 2), nT('mono', 'Mono', 1)], (A, v, e) => { const rnd = fxRand(Math.floor(e.t * 24) + 7), g = Math.max(1, Math.round(v('s') * e.s)), k = v('a') * 2.55; fxPix(A, (d, W, H) => { for (let y = 0; y < H; y += g) for (let x = 0; x < W; x += g) { const n = (rnd() - 0.5) * k, m = v('mono'), r = m ? n : (rnd() - 0.5) * k, b = m ? n : (rnd() - 0.5) * k; for (let yy = y; yy < Math.min(H, y + g); yy++) for (let xx = x; xx < Math.min(W, x + g); xx++) { const i = (yy * W + xx) * 4; if (!d[i + 3]) continue; d[i] += r; d[i + 1] += n; d[i + 2] += b; } } }); }],
  ['Procedural', 'starfield', 'Simple Starfield', [nC('col', 'Colour', '#ffffff'), nN('n', 'Count', 10, 400, 1, 120), nN('sz', 'Size', 1, 10, 1, 3), nN('sp', 'Twinkle', 0, 10, 0.1, 2)], (A, v, e) => fxOver(A, U => { const rnd = fxRand(11); U.fillStyle = v('col'); for (let i = 0; i < v('n'); i++) { const x = rnd() * e.W, y = rnd() * e.H, ph = rnd() * 6.28, al = 0.5 + 0.5 * Math.sin(e.t * v('sp') + ph); U.globalAlpha = al; U.beginPath(); U.arc(x, y, v('sz') * e.s * (0.4 + rnd() * 0.6), 0, 7); U.fill(); } })],
  ['Procedural', 'rays', 'Radial Rays', [nC('col', 'Colour', '#ffffff'), nN('n', 'Rays', 2, 60, 1, 16), nN('sp', 'Spin', -90, 90, 1, 10), nN('a', 'Amount', 0, 100, 1, 60, '%')], (A, v, e) => { const [cx, cy] = fxCtr(A, e.o); fxOver(A, U => { const n = Math.round(v('n')), big = e.W + e.H, off = e.t * v('sp') * D2R; U.fillStyle = v('col'); for (let i = 0; i < n; i++) { const a0 = off + i / n * 6.283, a1 = a0 + 3.1416 / n; U.beginPath(); U.moveTo(cx, cy); U.lineTo(cx + Math.cos(a0) * big, cy + Math.sin(a0) * big); U.lineTo(cx + Math.cos(a1) * big, cy + Math.sin(a1) * big); U.closePath(); U.fill(); } }, v('a') / 100); }],
  ['Procedural', 'contstripes', 'Contour Stripes', SOON], ['Procedural', 'energy', 'Energy Beam', SOON], ['Procedural', 'fractridge', 'Fractal Ridges', SOON], ['Procedural', 'grunge', 'Grunge', SOON], ['Procedural', 'hexarray', 'Hexagon Array', SOON], ['Procedural', 'iridesc', 'Iridescence', SOON], ['Procedural', 'lensflare', 'Lens Flare', SOON], ['Procedural', 'lightning', 'Lightning', SOON], ['Procedural', 'ominodiff', 'Ominio Diffusion+', SOON], ['Procedural', 'ribbon', 'Ribbon', SOON], ['Procedural', 'star', 'Star', SOON], ['Procedural', 'starfield2', 'Starfield', SOON], ['Procedural', 'turb', 'Turbulence', SOON], ['Procedural', 'voronoi', 'Voronoi Cells', SOON],
  // 3D
  ['3D', 'cylinder', 'Cylinder', SOON], ['3D', 'sphere', 'Sphere', SOON], ['3D', 'cube', 'Cube', SOON], ['3D', 'chroma', 'Chroma Key', SOON],
  // Move / Transform
  ['Move/Transform', 'shake', 'Shake', [nN('amp', 'Amount', 0, 100, 1, 12), nN('sp', 'Speed', 1, 40, 1, 14)], (A, v, e) => { const T = fxCopy(A, 'fxt'), k = Math.floor(e.t * v('sp')), r = fxRand(k * 97 + 3); fxClear(A); A.drawImage(T.canvas, (r() - 0.5) * 2 * v('amp') * e.s, (r() - 0.5) * 2 * v('amp') * e.s); }],
  ['Move/Transform', 'offset', 'Offset', [nN('x', 'X', -400, 400, 1, 40), nN('y', 'Y', -400, 400, 1, 0)], (A, v, e) => { const T = fxCopy(A, 'fxt'); fxClear(A); A.drawImage(T.canvas, v('x') * e.s, v('y') * e.s); }],
  ['Move/Transform', 'wiggle', 'Wiggle', [nN('amp', 'Amount', 0, 100, 1, 20), nN('sp', 'Speed', 0, 10, 0.1, 2)], (A, v, e) => { const T = fxCopy(A, 'fxt'); fxClear(A); A.drawImage(T.canvas, Math.sin(e.t * v('sp') * 2.1) * v('amp') * e.s, Math.cos(e.t * v('sp') * 1.7) * v('amp') * e.s); }],
  ['Move/Transform', 'slide', 'Slide Reveal', [nM('dir', 'Direction', ['From top', 'From bottom', 'From left', 'From right', 'All four'], 0), nN('delay', 'Delay (s)', 0, 120, 0.1, 0), nN('dur', 'Duration (s)', 0.05, 20, 0.05, 0.7), nN('dist', 'Distance', 0, 500, 1, 100, '%'), nT('clip', 'Clip in place', 1), nT('fade', 'Fade', 1), nT('out', 'Slide out at end', 0)], (A, v, e) => {
    const o = e.o, t0 = (o && o.t0) || 0, loc = e.t - t0, dur = Math.max(0.05, v('dur')), ease = x => 1 - Math.pow(1 - x, 3);
    let p = ease(clamp((loc - v('delay')) / dur, 0, 1));
    if (v('out') && o) { const po = clamp((loc - (endOf(o) - t0 - dur)) / dur, 0, 1); if (po > 0) p = Math.min(p, 1 - ease(po)); }
    if (p >= 1) return;
    let bx = 0, by = 0, bw = e.W, bh = e.H; const q = o && o._q, B = fxB;
    if (q && q.length >= 4) { const xs = q.map(a => a.x * B.a + B.x), ys = q.map(a => a.y * B.a + B.y); bx = Math.min(...xs); by = Math.min(...ys); bw = Math.max(...xs) - bx; bh = Math.max(...ys) - by; }
    const T = fxCopy(A, 'fxt'), dir = Math.round(v('dir')), dist = v('dist') / 100, clip = v('clip') || dir === 4, al = v('fade') ? p : 1; fxClear(A);
    const put = (cx, cy, cw, ch, dx, dy) => { A.save(); if (clip) { A.beginPath(); A.rect(cx, cy, cw, ch); A.clip(); } A.globalAlpha = al; A.drawImage(T.canvas, dx * (1 - p) * dist * cw, dy * (1 - p) * dist * ch); A.restore(); };
    if (dir === 4) { const hw = bw / 2, hh = bh / 2; put(bx, by, hw, hh, 0, -1); put(bx + hw, by, hw, hh, 1, 0); put(bx + hw, by + hh, hw, hh, 0, 1); put(bx, by + hh, hw, hh, -1, 0); }
    else put(bx, by, bw, bh, dir === 2 ? -1 : dir === 3 ? 1 : 0, dir === 0 ? -1 : dir === 1 ? 1 : 0);
  }],
  ['Move/Transform', 'crop', 'Crop', SOON],
  // Repeat
  ['Repeat', 'echo', 'Echo', [nN('n', 'Copies', 1, 20, 1, 6), nN('d', 'Distance', 0, 200, 1, 30), nN('ang', 'Angle', 0, 360, 1, 0, '°'), nN('fade', 'Fade', 0, 100, 1, 60, '%')], (A, v, e) => { const T = fxCopy(A, 'fxt'), n = Math.round(v('n')), r = v('ang') * D2R; fxClear(A); for (let i = n; i >= 1; i--) { A.globalAlpha = Math.max(0, 1 - v('fade') / 100 * i / n); A.drawImage(T.canvas, Math.cos(r) * v('d') * e.s * i, Math.sin(r) * v('d') * e.s * i); } A.globalAlpha = 1; A.drawImage(T.canvas, 0, 0); }],
  ['Repeat', 'mtile', 'Motion Tile', [nN('n', 'Count', 1, 8, 1, 3), nN('sp', 'Scroll', -5, 5, 0.1, 0.5)], (A, v, e) => { const T = fxCopy(A, 'fxt'), n = Math.round(v('n')), w = e.W / n, h = e.H / n, o = ((e.t * v('sp')) % 1 + 1) % 1 * w; fxClear(A); for (let j = 0; j < n; j++) for (let i = -1; i < n; i++) A.drawImage(T.canvas, i * w + o, j * h, w, h); }],
];
const FXD = {}; FXL.forEach(r => { FXD[r[1]] = { f: r[0], k: r[1], n: r[2], P: Array.isArray(r[3]) ? r[3] : null, fn: typeof r[4] === 'function' ? r[4] : null, text: r[4] === 'text', soon: !Array.isArray(r[3]) }; });

/* --- remaining effects (second batch) --- */
function fxNoise(x, y, sd) { // smooth value noise 0..1
  const h = (i, j) => { let n = (i * 374761393 + j * 668265263 + sd * 982451653) | 0; n = (n ^ (n >> 13)) * 1274126177 | 0; return ((n ^ (n >> 16)) >>> 0) / 4294967296; };
  const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v);
  return (h(i, j) * (1 - a) + h(i + 1, j) * a) * (1 - b) + (h(i, j + 1) * (1 - a) + h(i + 1, j + 1) * a) * b;
}
function fxFbm(x, y, sd) { return fxNoise(x, y, sd) * 0.5 + fxNoise(x * 2, y * 2, sd + 1) * 0.3 + fxNoise(x * 4, y * 4, sd + 2) * 0.2; }
function fxRGB(c) { const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(c || '#000'); return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [0, 0, 0]; }
function fxRamp(cols, u) { u = Math.max(0, Math.min(1, u)) * (cols.length - 1); const i = Math.min(cols.length - 2, Math.floor(u)), f = u - i, a = cols[i], b = cols[i + 1]; return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]; }
function fxLumaMap(A, cols) { fxPix(A, d => { for (let i = 0; i < d.length; i += 4) { if (!d[i + 3]) continue; const y = (0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]) / 255, c = fxRamp(cols, y); d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; } }); }
function fxBrightOnly(A) { fxPix(A, d => { for (let i = 0; i < d.length; i += 4) { const y = 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]; if (y < 140) d[i + 3] = 0; } }); }
function fxLightStreak(A, v, e, fnPlace) { const T = fxCopy(A, 'fxt'); fxBrightOnly(A); const B = fxCopy(A, 'fxt'); fxClear(A); fnPlace(A, B); A.globalCompositeOperation = 'destination-over'; A.drawImage(T.canvas, 0, 0); A.globalCompositeOperation = 'source-over'; }
function fxEdgeCanvas(A, col, k) { // returns scratch ctx 'fxu' holding coloured edges of A
  const W = A.canvas.width, H = A.canvas.height, src = A.getImageData(0, 0, W, H).data, U = scratch('fxu', A.canvas); fxClear(U);
  const im = U.createImageData(W, H), d = im.data, c = fxRGB(col), L = (x, y) => { x = Math.min(W - 1, Math.max(0, x)); y = Math.min(H - 1, Math.max(0, y)); const i = (y * W + x) * 4; return (0.3 * src[i] + 0.59 * src[i + 1] + 0.11 * src[i + 2]) * (src[i + 3] / 255) * 0.5 + src[i + 3] * 0.5; };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const gx = L(x + 1, y) - L(x - 1, y), gy = L(x, y + 1) - L(x, y - 1), m = Math.min(1, Math.hypot(gx, gy) * k / 255), i = (y * W + x) * 4; d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = m * 255; }
  U.putImageData(im, 0, 0); return U;
}
const FX2 = {};
const FXS = (k, P, fn) => { FX2[k] = [P, fn]; };
const fxSim = (key, ov) => (A, v, e) => FXD[key].fn(A, (k) => (ov && ov[k] != null ? ov[k] : v(k)), e);
// ---- Color & Light
FXS('bumpmap', [nN('a', 'Strength', 0, 300, 1, 120, '%'), nN('ang', 'Light angle', 0, 360, 1, 135, '°')], (A, v) => fxPix(A, (d, W, H) => { const s = d.slice(), r = v('ang') * D2R, dx = Math.round(Math.cos(r)), dy = Math.round(Math.sin(r)), k = v('a') / 100; for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const i = (y * W + x) * 4, j = ((y + dy) * W + x + dx) * 4, h = ((s[i] + s[i + 1] + s[i + 2]) - (s[j] + s[j + 1] + s[j + 2])) / 3 * k * 0.5; for (let c = 0; c < 3; c++) d[i + c] = Math.min(255, Math.max(0, s[i + c] + h)); } }));
FXS('colbal', [nN('r', 'Red', -100, 100, 1, 30), nN('g', 'Green', -100, 100, 1, 0), nN('b', 'Blue', -100, 100, 1, -30)], (A, v) => fxPix(A, d => { const r = v('r') * 1.5, g = v('g') * 1.5, b = v('b') * 1.5; for (let i = 0; i < d.length; i += 4) { d[i] += r; d[i + 1] += g; d[i + 2] += b; } }));
FXS('coltune', [nN('b', 'Brightness', -100, 100, 1, 10), nN('c', 'Contrast', -100, 100, 1, 15), nN('s', 'Saturation', 0, 300, 1, 120, '%'), nN('h', 'Hue', -180, 180, 1, 0, '°')], (A, v) => fxFilter(A, 'brightness(' + (1 + v('b') / 100) + ') contrast(' + (1 + v('c') / 100) + ') saturate(' + v('s') + '%) hue-rotate(' + v('h') + 'deg)'));
FXS('darkglow', [nN('r', 'Radius', 0, 80, 1, 24), nN('a', 'Amount', 0, 100, 1, 70, '%')], (A, v, e) => { const U = fxTinted(A, '#000'); A.save(); A.globalCompositeOperation = 'destination-over'; A.globalAlpha = v('a') / 100; A.filter = 'blur(' + v('r') * e.s + 'px)'; A.drawImage(U.canvas, 0, 0); A.drawImage(U.canvas, 0, 0); A.restore(); });
FXS('fourgrad', [nC('c1', 'Top-left', '#ff4fa3'), nC('c2', 'Top-right', '#ffd166'), nC('c3', 'Bottom-left', '#4f8bff'), nC('c4', 'Bottom-right', '#34d399'), nN('a', 'Amount', 0, 100, 1, 70, '%')], (A, v, e) => { const W = e.W, H = e.H, c = ['c1', 'c2', 'c3', 'c4'].map(k => fxRGB(v(k))); fxOver(A, U => { const im = U.createImageData(W, H), d = im.data; for (let y = 0; y < H; y++) { const fy = y / H; for (let x = 0; x < W; x++) { const fx = x / W, i = (y * W + x) * 4; for (let k = 0; k < 3; k++) d[i + k] = (c[0][k] * (1 - fx) + c[1][k] * fx) * (1 - fy) + (c[2][k] * (1 - fx) + c[3][k] * fx) * fy; d[i + 3] = 255; } } U.putImageData(im, 0, 0); }, v('a') / 100); });
FXS('gradmap', [nC('c1', 'Shadows', '#1b1464'), nC('c2', 'Mid', '#ff4fa3'), nC('c3', 'Highlights', '#ffe9a8')], (A, v) => fxLumaMap(A, [fxRGB(v('c1')), fxRGB(v('c2')), fxRGB(v('c3'))]));
FXS('hilite', [nN('h', 'Highlights', -100, 100, 1, -30), nN('s', 'Shadows', -100, 100, 1, 40)], (A, v) => fxPix(A, d => { const h = v('h') * 0.8, s = v('s') * 0.8; for (let i = 0; i < d.length; i += 4) { const y = (0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]) / 255, k = h * y * y + s * (1 - y) * (1 - y); d[i] += k; d[i + 1] += k; d[i + 2] += k; } }));
FXS('hotcol', [nN('a', 'Heat', 0, 100, 1, 100, '%')], (A, v) => { const T = fxCopy(A, 'fxt'); fxLumaMap(A, [[0, 0, 0], [200, 0, 0], [255, 200, 0], [255, 255, 255]]); if (v('a') < 100) { A.save(); A.globalCompositeOperation = 'destination-over'; A.drawImage(T.canvas, 0, 0); A.restore(); } });
FXS('palmap', [nC('c1', 'Colour 1', '#0b132b'), nC('c2', 'Colour 2', '#5bc0be'), nC('c3', 'Colour 3', '#f4d35e'), nC('c4', 'Colour 4', '#ee6c4d')], (A, v) => fxLumaMap(A, ['c1', 'c2', 'c3', 'c4'].map(k => fxRGB(v(k)))));
FXS('rshadow', [nC('col', 'Colour', '#3b1d8f'), nN('len', 'Length', 0, 80, 1, 25, '%')], (A, v, e) => { const [cx, cy] = fxCtr(A, e.o), T = fxCopy(A, 'fxt'), U = fxTinted(A, v('col')); fxClear(A); for (let i = 24; i >= 1; i--) { const sc = 1 + v('len') / 100 * i / 24; A.save(); A.translate(cx, cy); A.scale(sc, sc); A.translate(-cx, -cy); A.drawImage(U.canvas, 0, 0); A.restore(); } A.drawImage(T.canvas, 0, 0); });
FXS('rays', [nN('a', 'Amount', 0, 100, 1, 70, '%'), nN('len', 'Length', 0, 100, 1, 40, '%')], (A, v, e) => { const [cx, cy] = fxCtr(A, e.o), T = fxCopy(A, 'fxt'); A.save(); A.globalCompositeOperation = 'lighter'; for (let i = 1; i <= 14; i++) { A.globalAlpha = v('a') / 100 * (1 - i / 15) * 0.4; const sc = 1 + v('len') / 100 * i / 14; A.save(); A.translate(cx, cy); A.scale(sc, sc); A.translate(-cx, -cy); A.drawImage(T.canvas, 0, 0); A.restore(); } A.restore(); });
FXS('repcol', [nC('from', 'From', '#ff0000'), nC('to', 'To', '#00c2ff'), nN('tol', 'Tolerance', 1, 255, 1, 90)], (A, v) => fxPix(A, d => { const f = fxRGB(v('from')), t = fxRGB(v('to')), tol = v('tol'); for (let i = 0; i < d.length; i += 4) { const dist = Math.hypot(d[i] - f[0], d[i + 1] - f[1], d[i + 2] - f[2]); if (dist < tol) { const k = 1 - dist / tol; d[i] += (t[0] - d[i]) * k; d[i + 1] += (t[1] - d[i + 1]) * k; d[i + 2] += (t[2] - d[i + 2]) * k; } } }));
FXS('spectral', [nN('sh', 'Shift', 0, 360, 1, 0, '°')], (A, v) => fxPix(A, d => { const sh = v('sh'); for (let i = 0; i < d.length; i += 4) { if (!d[i + 3]) continue; const y = (0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]) / 255, h = ((y * 300 + sh) % 360) / 60, f = h - Math.floor(h), q = 255 * (1 - f), tt = 255 * f, m = Math.floor(h) % 6, c = [[255, tt, 0], [q, 255, 0], [0, 255, tt], [0, q, 255], [tt, 0, 255], [255, 0, q]][m]; d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; } }));
FXS('spot', [nC('col', 'Keep colour', '#ff0000'), nN('tol', 'Range', 10, 300, 1, 110)], (A, v) => fxPix(A, d => { const f = fxRGB(v('col')), tol = v('tol'); for (let i = 0; i < d.length; i += 4) { const dist = Math.hypot(d[i] - f[0], d[i + 1] - f[1], d[i + 2] - f[2]); if (dist > tol) { const y = 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]; d[i] = d[i + 1] = d[i + 2] = y; } } }));
// ---- Drawing & Edge
FXS('cmyk', [nN('s', 'Size', 4, 60, 1, 14), nN('a', 'Amount', 0, 100, 1, 100, '%')], (A, v, e) => { const T = fxCopy(A, 'fxt'), W = e.W, H = e.H, st = Math.max(3, v('s') * e.s), im = T.getImageData(0, 0, W, H).data; fxClear(A); A.globalCompositeOperation = 'multiply'; [['#00b7ff', 0.26], ['#ff2fa0', 0.52], ['#ffe600', 0.78]].forEach(([col, ph], n) => { A.fillStyle = col; for (let y = st / 2; y < H; y += st) for (let x = st / 2; x < W; x += st) { const xx = Math.min(W - 1, Math.floor(x + n * st * 0.18)), yy = Math.min(H - 1, Math.floor(y + n * st * 0.12)), i = (yy * W + xx) * 4, al = im[i + 3] / 255; if (al < 0.05) continue; const lu = 1 - (0.3 * im[i] + 0.59 * im[i + 1] + 0.11 * im[i + 2]) / 255, r = st * 0.5 * Math.sqrt(Math.max(0.1, lu)) * al * v('a') / 100; A.beginPath(); A.arc(x + n * st * 0.18, y + n * st * 0.12, r, 0, 7); A.fill(); } }); A.globalCompositeOperation = 'source-over'; });
FXS('contgrad', [nC('c1', 'Colour 1', '#ff4fa3'), nC('c2', 'Colour 2', '#4f8bff'), nN('r', 'Depth', 1, 120, 1, 30)], (A, v, e) => { const T = fxCopy(A, 'fxt'), W = e.W, H = e.H; fxClear(A); A.filter = 'blur(' + v('r') * e.s + 'px)'; A.drawImage(T.canvas, 0, 0); A.filter = 'none'; fxPix(A, d => { const c1 = fxRGB(v('c1')), c2 = fxRGB(v('c2')); for (let i = 0; i < d.length; i += 4) { const a = d[i + 3] / 255, c = fxRamp([c1, c2], a); d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; } }); A.globalCompositeOperation = 'destination-in'; A.drawImage(T.canvas, 0, 0); A.globalCompositeOperation = 'source-over'; });
FXS('contlines', [nC('col', 'Colour', '#ffffff'), nN('n', 'Lines', 1, 10, 1, 4), nN('d', 'Spacing', 2, 60, 1, 14)], (A, v, e) => { const U = fxTinted(A, v('col')); A.save(); A.globalCompositeOperation = 'destination-over'; for (let n = 1; n <= v('n'); n++) { const w = n * v('d') * e.s; if (n % 2 === 0) continue; for (let i = 0; i < 16; i++) { const a = i / 16 * 6.283; A.drawImage(U.canvas, Math.cos(a) * w, Math.sin(a) * w); } } A.restore(); });
FXS('drawprog', [nN('p', 'Progress', 0, 100, 1, 60, '%'), nN('ang', 'Angle', 0, 360, 1, 0, '°'), nN('soft', 'Soft edge', 0, 100, 1, 10, '%')], (A, v, e) => { const [cx, cy] = fxCtr(A, e.o), r = v('ang') * D2R, big = Math.hypot(e.W, e.H), p = v('p') / 100, soft = Math.max(1, v('soft') / 100 * big * 0.3); A.save(); A.globalCompositeOperation = 'destination-in'; A.translate(cx, cy); A.rotate(r); const gr = A.createLinearGradient(-big / 2 + p * big - soft, 0, -big / 2 + p * big, 0); gr.addColorStop(0, 'rgba(0,0,0,1)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); A.fillStyle = gr; A.fillRect(-big, -big, big * 2, big * 2); A.restore(); });
FXS('edgeglow', [nC('col', 'Colour', '#22d3ee'), nN('k', 'Strength', 1, 10, 0.5, 4), nN('r', 'Glow', 0, 40, 1, 10)], (A, v, e) => { const T = fxCopy(A, 'fxt'), U = fxEdgeCanvas(A, v('col'), v('k')), W = e.W, H = e.H; fxClear(A); A.drawImage(T.canvas, 0, 0); A.globalCompositeOperation = 'lighter'; A.filter = 'blur(' + v('r') * e.s + 'px)'; A.drawImage(U.canvas, 0, 0); A.filter = 'none'; A.drawImage(U.canvas, 0, 0); A.globalCompositeOperation = 'source-over'; });
FXS('electric', [nC('col', 'Colour', '#7dd3fc'), nN('j', 'Jitter', 0, 30, 1, 6), nN('r', 'Glow', 0, 40, 1, 8)], (A, v, e) => { const U = fxEdgeCanvas(A, v('col'), 5), k = Math.floor(e.t * 20), rnd = fxRand(k + 5); fxClear(A); A.globalCompositeOperation = 'lighter'; for (let i = 0; i < 3; i++) { A.globalAlpha = 0.7; A.drawImage(U.canvas, (rnd() - 0.5) * v('j') * e.s, (rnd() - 0.5) * v('j') * e.s); } A.filter = 'blur(' + v('r') * e.s + 'px)'; A.drawImage(U.canvas, 0, 0); A.filter = 'none'; A.globalAlpha = 1; A.globalCompositeOperation = 'source-over'; });
FXS('glowscan', [nC('col', 'Colour', '#ffffff'), nN('sp', 'Speed', -5, 5, 0.1, 1), nN('w', 'Width', 5, 100, 1, 25, '%'), nN('ang', 'Angle', 0, 360, 1, 20, '°')], (A, v, e) => { const [cx, cy] = fxCtr(A, e.o), big = Math.hypot(e.W, e.H), w = v('w') / 100 * big, pos = (((e.t * v('sp') * 0.3) % 1) + 1) % 1 * (big + w * 2) - big / 2 - w; fxOver(A, U => { U.translate(cx, cy); U.rotate(v('ang') * D2R); const gr = U.createLinearGradient(pos, 0, pos + w, 0); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.5, v('col')); gr.addColorStop(1, 'rgba(255,255,255,0)'); U.fillStyle = gr; U.fillRect(-big, -big, big * 2, big * 2); }, 0.9); });
FXS('halflines', [nN('s', 'Spacing', 3, 40, 1, 10), nC('col', 'Colour', '#111111')], (A, v, e) => { const T = fxCopy(A, 'fxt'), W = e.W, H = e.H, st = Math.max(3, v('s') * e.s), im = T.getImageData(0, 0, W, H).data; fxClear(A); A.fillStyle = v('col'); for (let y = st / 2; y < H; y += st) for (let x = 0; x < W; x += Math.max(2, st / 2)) { const i = (Math.floor(y) * W + Math.floor(x)) * 4, al = im[i + 3] / 255; if (al < 0.05) continue; const lu = 1 - (0.3 * im[i] + 0.59 * im[i + 1] + 0.11 * im[i + 2]) / 255; A.fillRect(x, y - st * 0.4 * lu * al, Math.max(2, st / 2), st * 0.8 * lu * al + 0.5); } });
FXS('innerglow', [nC('col', 'Colour', '#ffffff'), nN('r', 'Size', 1, 80, 1, 20), nN('a', 'Strength', 0, 100, 1, 90, '%')], (A, v, e) => { const U = scratch('fxu', A.canvas), T = fxCopy(A, 'fxt'); fxClear(U); U.fillStyle = v('col'); U.fillRect(0, 0, e.W, e.H); U.globalCompositeOperation = 'destination-out'; U.filter = 'blur(' + v('r') * e.s + 'px)'; U.drawImage(T.canvas, 0, 0); U.filter = 'none'; A.save(); A.globalCompositeOperation = 'source-atop'; A.globalAlpha = v('a') / 100; A.drawImage(U.canvas, 0, 0); A.restore(); });
FXS('rough', [nN('a', 'Roughness', 0, 40, 1, 8), nN('s', 'Scale', 1, 30, 1, 8)], (A, v, e) => { const amp = v('a') * e.s, sc = v('s') / 100 / Math.max(1, e.s); fxMap(A, 0, 0, (dx, dy) => [dx + (fxNoise(dx * sc, dy * sc, 3) - 0.5) * amp * 2, dy + (fxNoise(dx * sc, dy * sc, 9) - 0.5) * amp * 2]); });
FXS('bevel', [nN('d', 'Depth', 1, 30, 1, 6), nN('a', 'Strength', 0, 100, 1, 70, '%')], (A, v, e) => { const d = v('d') * e.s, Hh = fxTinted(A, '#fff'), T = fxCopy(A, 'fxt'); Hh.globalCompositeOperation = 'destination-out'; Hh.drawImage(T.canvas, d, d); const H2 = fxCopy(Hh, 'fxv'); const S = fxTinted(A, '#000'); S.globalCompositeOperation = 'destination-out'; S.drawImage(T.canvas, -d, -d); A.save(); A.globalCompositeOperation = 'source-atop'; A.globalAlpha = v('a') / 100; A.drawImage(H2.canvas, 0, 0); A.drawImage(S.canvas, 0, 0); A.restore(); });
FXS('smooth', [nN('r', 'Smoothing', 1, 40, 1, 8)], (A, v, e) => { fxFilter(A, 'blur(' + v('r') * e.s + 'px)'); fxPix(A, d => { for (let i = 3; i < d.length; i += 4) d[i] = Math.min(255, Math.max(0, (d[i] - 100) * 255 / 55)); }); });
FXS('taper', [nC('col', 'Colour', '#ffffff'), nN('w', 'Width', 0, 60, 1, 12), nN('ang', 'Thick side', 0, 360, 1, 0, '°')], (A, v, e) => { const U = fxTinted(A, v('col')), w = v('w') * e.s, r0 = v('ang') * D2R; A.save(); A.globalCompositeOperation = 'destination-over'; for (let i = 0; i < 24; i++) { const a = i / 24 * 6.283, rr = w * (0.15 + 0.85 * (1 + Math.cos(a - r0)) / 2); A.drawImage(U.canvas, Math.cos(a) * rr, Math.sin(a) * rr); } A.restore(); });
// ---- Blur
FXS('chromzoom', [nN('a', 'Amount', 0, 60, 1, 16, '%')], (A, v, e) => { FXD.zoomblur.fn(A, k => v('a'), e); FXD.rgbsplit.fn(A, k => k === 'd' ? v('a') * 0.4 : 0, Object.assign({}, e)); });
FXS('innerblur', [nN('r', 'Amount', 0, 80, 1, 14)], (A, v, e) => { const T = fxCopy(A, 'fxt'); fxFilter(A, 'blur(' + v('r') * e.s + 'px)'); A.save(); A.globalCompositeOperation = 'destination-in'; A.drawImage(T.canvas, 0, 0); A.restore(); });
FXS('linstreak', [nN('len', 'Length', 0, 300, 1, 80), nN('ang', 'Angle', 0, 360, 1, 0, '°')], (A, v, e) => { const r = v('ang') * D2R, L = v('len') * e.s; fxLightStreak(A, v, e, (c, B) => { for (let i = 0; i < 16; i++) { const u = i / 15 - 0.5; c.save(); c.globalAlpha = 0.25; c.globalCompositeOperation = 'lighter'; c.drawImage(B.canvas, Math.cos(r) * L * u, Math.sin(r) * L * u); c.restore(); } }); });
FXS('maskblur', [nN('r', 'Edge blur', 0, 80, 1, 16)], (A, v, e) => { const T = fxCopy(A, 'fxt'); fxClear(A); A.filter = 'blur(' + v('r') * e.s + 'px)'; A.drawImage(T.canvas, 0, 0); A.filter = 'none'; });
FXS('spinstreak', [nN('a', 'Angle', 0, 90, 1, 20, '°')], (A, v, e) => { const [cx, cy] = fxCtr(A, e.o), k = v('a') * D2R; fxLightStreak(A, v, e, (c, B) => { for (let i = 0; i < 16; i++) { c.save(); c.globalAlpha = 0.25; c.globalCompositeOperation = 'lighter'; c.translate(cx, cy); c.rotate(k * (i / 15 - 0.5)); c.translate(-cx, -cy); c.drawImage(B.canvas, 0, 0); c.restore(); } }); });
FXS('streakstripes', [nN('len', 'Length', 0, 400, 1, 140), nN('ang', 'Angle', 0, 360, 1, 0, '°'), nN('n', 'Stripes', 2, 60, 1, 20)], (A, v, e) => { const T = fxCopy(A, 'fxt'), r = v('ang') * D2R, L = v('len') * e.s, rnd = fxRand(21); fxClear(A); A.drawImage(T.canvas, 0, 0); for (let s = 0; s < v('n'); s++) { const y0 = rnd() * e.H, h = e.H / v('n') * 0.6; A.save(); A.beginPath(); A.rect(0, y0, e.W, h); A.clip(); for (let i = 0; i < 10; i++) { A.globalAlpha = 0.18; A.drawImage(T.canvas, Math.cos(r) * L * (i / 9 - 0.5), Math.sin(r) * L * (i / 9 - 0.5)); } A.restore(); } });
FXS('unsharp', [nN('a', 'Amount', 0, 300, 1, 120, '%'), nN('r', 'Radius', 1, 20, 1, 3)], (A, v, e) => { const T = fxCopy(A, 'fxt'), W = e.W, H = e.H, o = T.getImageData(0, 0, W, H); fxClear(A); A.filter = 'blur(' + v('r') * e.s + 'px)'; A.drawImage(T.canvas, 0, 0); A.filter = 'none'; const b = A.getImageData(0, 0, W, H).data, d = o.data, k = v('a') / 100; for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) d[i + c] = Math.min(255, Math.max(0, d[i + c] + (d[i + c] - b[i + c]) * k)); A.putImageData(o, 0, 0); });
FXS('warpblur', [nN('r', 'Blur', 0, 60, 1, 8), nN('amp', 'Warp', 0, 80, 1, 16)], (A, v, e) => { const amp = v('amp') * e.s, sc = 0.02 / Math.max(1, e.s); fxMap(A, 0, 0, (dx, dy) => [dx + (fxFbm(dx * sc, dy * sc, 4) - 0.5) * amp * 2, dy + (fxFbm(dx * sc, dy * sc, 8) - 0.5) * amp * 2]); fxFilter(A, 'blur(' + v('r') * e.s + 'px)'); });
FXS('zoomstreak', [nN('a', 'Amount', 0, 100, 1, 40, '%')], (A, v, e) => { const [cx, cy] = fxCtr(A, e.o); fxLightStreak(A, v, e, (c, B) => { for (let i = 0; i < 16; i++) { c.save(); c.globalAlpha = 0.25; c.globalCompositeOperation = 'lighter'; const sc = 1 + v('a') / 100 * (i / 15); c.translate(cx, cy); c.scale(sc, sc); c.translate(-cx, -cy); c.drawImage(B.canvas, 0, 0); c.restore(); } }); });
// ---- Distortion / Warp
FXS('sphere360', [nN('yaw', 'Yaw', -180, 180, 1, 40, '°'), nN('sp', 'Spin', -90, 90, 1, 0, '°')], (A, v, e) => { const T = fxCopy(A, 'fxt'), sh = ((v('yaw') + v('sp') * e.t) / 360 % 1 + 1) % 1 * e.W; fxClear(A); A.drawImage(T.canvas, sh, 0); A.drawImage(T.canvas, sh - e.W, 0); });
FXS('view360', [nN('a', 'Fisheye', 0, 100, 1, 60), nN('r', 'Radius', 10, 100, 1, 70, '%')], (A, v, e) => FXD.pinch.fn(A, k => k === 'a' ? v('a') : v('r'), e));
FXS('bend', [nN('a', 'Bend', -200, 200, 1, 60), nN('ang', 'Angle', 0, 180, 1, 0, '°')], (A, v, e) => { const [cx, cy] = fxCtr(A, e.o), k = v('a') * e.s / 100, r = v('ang') * D2R, c = Math.cos(r), s = Math.sin(r), W = e.W; fxMap(A, cx, cy, (dx, dy) => { const u = dx * c + dy * s, w = -dx * s + dy * c, wn = w - k * (u * u) / W; return [u * c - wn * s, u * s + wn * c]; }); });
FXS('curl', [nN('a', 'Curl', 0, 100, 1, 50), nN('ang', 'Angle', 0, 360, 1, 45, '°')], (A, v, e) => { const [cx, cy] = fxCtr(A, e.o), r = v('ang') * D2R, big = Math.min(e.W, e.H) * 0.5; fxMap(A, cx, cy, (dx, dy) => { const u = dx * Math.cos(r) + dy * Math.sin(r), edge = big * (1 - v('a') / 100 * 1.2); if (u < edge) return null; const f = (u - edge), nu = edge - f * 0.6; return [dx + (nu - u) * Math.cos(r), dy + (nu - u) * Math.sin(r)]; }); });
FXS('dispmap', [nN('a', 'Amount', 0, 100, 1, 20), nN('s', 'Scale', 1, 60, 1, 10), nN('sp', 'Speed', 0, 10, 0.1, 1)], (A, v, e) => { const amp = v('a') * e.s, sc = v('s') / 1000 / Math.max(1, e.s), tt = e.t * v('sp') * 0.3; fxMap(A, 0, 0, (dx, dy) => [dx + (fxNoise(dx * sc + tt, dy * sc, 1) - 0.5) * amp, dy + (fxNoise(dx * sc, dy * sc + tt, 2) - 0.5) * amp]); });
FXS('fractwarp', [nN('a', 'Amount', 0, 100, 1, 30), nN('s', 'Scale', 1, 60, 1, 8), nN('sp', 'Evolution', 0, 10, 0.1, 1)], (A, v, e) => { const amp = v('a') * e.s, sc = v('s') / 1000 / Math.max(1, e.s), tt = e.t * v('sp') * 0.3; fxMap(A, 0, 0, (dx, dy) => [dx + (fxFbm(dx * sc + tt, dy * sc, 5) - 0.5) * amp * 2, dy + (fxFbm(dx * sc, dy * sc - tt, 6) - 0.5) * amp * 2]); });
FXS('turbdisp', [nN('a', 'Amount', 0, 100, 1, 25), nN('s', 'Size', 1, 60, 1, 14), nN('sp', 'Speed', 0, 10, 0.1, 2)], (A, v, e) => { const amp = v('a') * e.s, sc = v('s') / 1000 / Math.max(1, e.s), tt = e.t * v('sp') * 0.5; fxMap(A, 0, 0, (dx, dy) => [dx + (fxFbm(dx * sc + tt, dy * sc + tt, 7) - 0.5) * amp * 2, dy + (fxFbm(dx * sc - tt, dy * sc + tt, 8) - 0.5) * amp * 2]); });
FXS('glass', [nN('s', 'Cell size', 4, 100, 1, 20), nN('a', 'Refraction', 0, 60, 1, 14)], (A, v, e) => { const cs = Math.max(4, v('s') * e.s), amp = v('a') * e.s; fxMap(A, 0, 0, (dx, dy) => { const fx = (((dx % cs) + cs) % cs) / cs - 0.5, fy = (((dy % cs) + cs) % cs) / cs - 0.5; return [dx - fx * amp, dy - fy * amp]; }); });
FXS('ominoglass', [nN('s', 'Cell size', 4, 160, 1, 50), nN('a', 'Refraction', 0, 80, 1, 24)], (A, v, e) => { const cs = Math.max(4, v('s') * e.s), amp = v('a') * e.s; fxMap(A, 0, 0, (dx, dy) => { const fx = Math.sin(dx / cs * 3.1416), fy = Math.sin(dy / cs * 3.1416); return [dx + fx * amp, dy + fy * amp]; }); });
FXS('hextile', [nN('n', 'Count', 1, 10, 1, 4)], (A, v, e) => { const T = fxCopy(A, 'fxt'), n = Math.round(v('n')), w = e.W / n, h = e.H / n; fxClear(A); for (let j = 0; j < n; j++) for (let i = -1; i <= n; i++) A.drawImage(T.canvas, i * w + (j % 2 ? w / 2 : 0), j * h, w, h); });
FXS('hexshift', [nN('n', 'Count', 1, 10, 1, 4), nN('sp', 'Shift', -5, 5, 0.1, 1)], (A, v, e) => { const T = fxCopy(A, 'fxt'), n = Math.round(v('n')), w = e.W / n, h = e.H / n; fxClear(A); for (let j = 0; j < n; j++) { const o = ((e.t * v('sp') * (j % 2 ? 1 : -1) * 0.3) % 1 + 1) % 1 * w; for (let i = -2; i <= n; i++) A.drawImage(T.canvas, i * w + o, j * h, w, h); } });
FXS('hexrot', [nN('n', 'Count', 1, 8, 1, 4), nN('a', 'Rotate', -180, 180, 1, 30, '°')], (A, v, e) => { const T = fxCopy(A, 'fxt'), n = Math.round(v('n')), w = e.W / n, h = e.H / n; fxClear(A); for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { A.save(); A.translate(i * w + w / 2 + (j % 2 ? w / 4 : 0), j * h + h / 2); A.rotate(v('a') * D2R * ((i + j) % 2 ? 1 : -1)); A.drawImage(T.canvas, -w / 2, -h / 2, w, h); A.restore(); } });
FXS('tilerot', [nN('n', 'Count', 1, 8, 1, 3), nN('sp', 'Spin', -90, 90, 1, 30, '°')], (A, v, e) => { const T = fxCopy(A, 'fxt'), n = Math.round(v('n')), w = e.W / n, h = e.H / n; fxClear(A); for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { A.save(); A.translate(i * w + w / 2, j * h + h / 2); A.rotate(v('sp') * D2R * e.t * ((i + j) % 2 ? 1 : -1)); A.drawImage(T.canvas, -w / 2, -h / 2, w, h); A.restore(); } });
FXS('tileshift', [nN('n', 'Count', 1, 8, 1, 3), nN('x', 'Shift X', -100, 100, 1, 30, '%'), nN('y', 'Shift Y', -100, 100, 1, 0, '%')], (A, v, e) => { const T = fxCopy(A, 'fxt'), n = Math.round(v('n')), w = e.W / n, h = e.H / n; fxClear(A); for (let j = 0; j < n; j++) for (let i = -1; i <= n; i++) A.drawImage(T.canvas, i * w + (j % 2 ? w * v('x') / 100 : 0), j * h + (i % 2 ? h * v('y') / 100 : 0), w, h); });
FXS('innerpinch', [nN('a', 'Amount', -100, 100, 1, -50), nN('r', 'Radius', 10, 100, 1, 35, '%')], (A, v, e) => FXD.pinch.fn(A, k => k === 'a' ? v('a') : v('r'), e));
FXS('polar', [nN('a', 'Amount', 0, 100, 1, 100, '%')], (A, v, e) => { const [cx, cy] = fxCtr(A, e.o), W = e.W, H = e.H, R = Math.min(W, H) / 2; fxMap(A, cx, cy, (dx, dy) => { const r = Math.hypot(dx, dy), th = Math.atan2(dy, dx); if (r > R) return null; return [(th / 6.283) * W * v('a') / 100 + (1 - v('a') / 100) * dx + W / 2 - cx, (r / R) * H - H / 2 + cy - cy + (cy - cy)]; }); });
FXS('polardisp', [nN('a', 'Wave', 0, 100, 1, 30), nN('n', 'Count', 1, 30, 1, 8)], (A, v, e) => { const [cx, cy] = fxCtr(A, e.o); fxMap(A, cx, cy, (dx, dy) => { const r = Math.hypot(dx, dy) || 1, th = Math.atan2(dy, dx), k = 1 + Math.sin(th * v('n') + e.t * 2) * v('a') / 400; return [dx * k, dy * k]; }); });
FXS('squeeze', [nN('a', 'Amount', -100, 100, 1, 50)], (A, v, e) => { const [cx, cy] = fxCtr(A, e.o), H = e.H; fxMap(A, cx, cy, (dx, dy) => [dx * (1 + v('a') / 100 * Math.abs(dy) / (H / 2)), dy]); });
FXS('stretchseg', [nN('y', 'Position', -100, 100, 1, 0, '%'), nN('h', 'Band', 5, 100, 1, 25, '%'), nN('s', 'Stretch', 1, 6, 0.1, 2)], (A, v, e) => { const [cx, cy] = fxCtr(A, e.o), H = e.H, c = v('y') / 100 * H / 2, hb = v('h') / 100 * H / 2; fxMap(A, cx, cy, (dx, dy) => { const d = dy - c; if (Math.abs(d) < hb) return [dx, c + d / v('s')]; return [dx, dy + (d > 0 ? 1 : -1) * hb * (1 - 1 / v('s'))]; }); });
// ---- Procedural
FXS('contstripes', [nC('col', 'Colour', '#4f8bff'), nN('w', 'Width', 2, 100, 1, 14), nN('sp', 'Speed', -5, 5, 0.1, 1), nN('a', 'Amount', 0, 100, 1, 80, '%')], (A, v, e) => { const [cx, cy] = fxCtr(A, e.o); fxOver(A, U => { const w = v('w') * e.s, big = Math.hypot(e.W, e.H), off = ((e.t * v('sp') * w) % (w * 2) + w * 2) % (w * 2); U.fillStyle = v('col'); for (let r = big + off; r > 0; r -= w * 2) { U.beginPath(); U.arc(cx, cy, r, 0, 7); U.arc(cx, cy, Math.max(0, r - w), 0, 7, true); U.fill('evenodd'); } }, v('a') / 100); });
FXS('energy', [nC('col', 'Colour', '#22d3ee'), nN('w', 'Width', 1, 60, 1, 10), nN('ang', 'Angle', 0, 360, 1, 0, '°'), nN('a', 'Amount', 0, 100, 1, 100, '%')], (A, v, e) => { const [cx, cy] = fxCtr(A, e.o), big = Math.hypot(e.W, e.H); A.save(); A.globalCompositeOperation = 'lighter'; A.translate(cx, cy); A.rotate(v('ang') * D2R); A.globalAlpha = v('a') / 100; A.strokeStyle = v('col'); A.lineCap = 'round'; for (const [lw, bl] of [[v('w') * 3, 18], [v('w'), 6], [v('w') * 0.3, 0]]) { A.lineWidth = lw * e.s; A.filter = bl ? 'blur(' + bl * e.s + 'px)' : 'none'; A.beginPath(); A.moveTo(-big, 0); for (let x = -big; x <= big; x += 20) A.lineTo(x, Math.sin(x / 60 + e.t * 6) * 8 * e.s); A.stroke(); } A.restore(); });
FXS('fractridge', [nN('s', 'Scale', 1, 60, 1, 12), nC('col', 'Colour', '#e5e7eb'), nN('a', 'Amount', 0, 100, 1, 70, '%')], (A, v, e) => { const sc = v('s') / 1000 / Math.max(1, e.s), c = fxRGB(v('col')), W = e.W, H = e.H; fxOver(A, U => { const im = U.createImageData(W, H), d = im.data; for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) { const n = 1 - Math.abs(fxFbm(x * sc + e.t * 0.2, y * sc, 12) - 0.5) * 2, k = n * n; for (let yy = 0; yy < 2 && y + yy < H; yy++) for (let xx = 0; xx < 2 && x + xx < W; xx++) { const i = ((y + yy) * W + x + xx) * 4; d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = k * 255; } } U.putImageData(im, 0, 0); }, v('a') / 100); });
FXS('grunge', [nN('a', 'Amount', 0, 100, 1, 60, '%'), nN('s', 'Scale', 1, 60, 1, 14)], (A, v, e) => { const sc = v('s') / 1000 / Math.max(1, e.s), W = e.W, H = e.H; fxOver(A, U => { const im = U.createImageData(W, H), d = im.data; for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) { const n = fxFbm(x * sc, y * sc, 31), g = n > 0.55 ? (n - 0.55) * 6 : 0, rr = fxNoise(x * 0.4, y * 0.4, 5) > 0.82 ? 1 : 0, k = Math.min(1, g + rr * 0.5); for (let yy = 0; yy < 2 && y + yy < H; yy++) for (let xx = 0; xx < 2 && x + xx < W; xx++) { const i = ((y + yy) * W + x + xx) * 4; d[i] = d[i + 1] = d[i + 2] = 10; d[i + 3] = k * 255; } } U.putImageData(im, 0, 0); }, v('a') / 100); });
FXS('hexarray', [nC('col', 'Colour', '#ffffff'), nN('s', 'Size', 10, 200, 1, 50), nN('w', 'Line', 1, 12, 1, 2), nN('a', 'Amount', 0, 100, 1, 80, '%')], (A, v, e) => fxOver(A, U => { const r = v('s') * e.s, hh = r * Math.sqrt(3); U.strokeStyle = v('col'); U.lineWidth = v('w') * e.s; for (let row = -1; row * hh * 0.5 < e.H + hh; row++) for (let col = -1; col * r * 1.5 < e.W + r * 2; col++) { const x = col * r * 1.5, y = row * hh + (col % 2 ? hh / 2 : 0); U.beginPath(); for (let k = 0; k < 6; k++) { const a = k * 1.0472; k ? U.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r) : U.moveTo(x + r, y); } U.closePath(); U.stroke(); } }, v('a') / 100));
FXS('iridesc', [nN('a', 'Amount', 0, 100, 1, 50, '%'), nN('sp', 'Speed', -5, 5, 0.1, 1), nN('s', 'Scale', 1, 20, 1, 4)], (A, v, e) => fxOver(A, U => { const W = e.W, H = e.H, gr = U.createLinearGradient(0, 0, W, H); for (let i = 0; i <= 6; i++) gr.addColorStop(i / 6, 'hsl(' + ((i * 60 * v('s') / 4 + e.t * v('sp') * 60) % 360) + ',90%,65%)'); U.fillStyle = gr; U.fillRect(0, 0, W, H); }, v('a') / 100));
FXS('lensflare', [nN('x', 'X', -100, 100, 1, -30, '%'), nN('y', 'Y', -100, 100, 1, -30, '%'), nN('a', 'Brightness', 0, 100, 1, 90, '%')], (A, v, e) => { const W = e.W, H = e.H, x = W / 2 + v('x') / 100 * W / 2, y = H / 2 + v('y') / 100 * H / 2; A.save(); A.globalCompositeOperation = 'lighter'; A.globalAlpha = v('a') / 100; let gr = A.createRadialGradient(x, y, 0, x, y, Math.min(W, H) * 0.35); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.2, 'rgba(255,220,150,.5)'); gr.addColorStop(1, 'rgba(255,150,50,0)'); A.fillStyle = gr; A.fillRect(0, 0, W, H); [[0.4, '#ff6a6a', 0.08], [0.7, '#6aff9a', 0.05], [1.2, '#6aa8ff', 0.1], [1.6, '#ffe36a', 0.06]].forEach(([k, c, r]) => { const px = x + (W / 2 - x) * k, py = y + (H / 2 - y) * k; A.fillStyle = c; A.globalAlpha = 0.3 * v('a') / 100; A.beginPath(); A.arc(px, py, Math.min(W, H) * r, 0, 7); A.fill(); }); A.restore(); });
FXS('lightning', [nC('col', 'Colour', '#a5b4fc'), nN('w', 'Width', 1, 20, 1, 4), nN('j', 'Jaggedness', 1, 100, 1, 40), nN('sp', 'Flicker', 1, 30, 1, 12)], (A, v, e) => { const W = e.W, H = e.H, rnd = fxRand(Math.floor(e.t * v('sp')) * 31 + 7); A.save(); A.globalCompositeOperation = 'lighter'; A.strokeStyle = v('col'); A.lineJoin = 'round'; [[v('w') * 4, 14], [v('w'), 4], [v('w') * 0.4, 0]].forEach(([lw, bl], pass) => { const r2 = fxRand(Math.floor(e.t * v('sp')) * 31 + 7); A.lineWidth = lw * e.s; A.filter = bl ? 'blur(' + bl * e.s + 'px)' : 'none'; A.beginPath(); let x = W / 2 + (r2() - 0.5) * W * 0.4; A.moveTo(x, 0); for (let y = 0; y < H; y += H / 18) { x += (r2() - 0.5) * v('j') * e.s * 2; A.lineTo(x, y); } A.stroke(); }); A.restore(); });
FXS('ominodiff', [nN('s', 'Scale', 1, 40, 1, 6), nN('a', 'Amount', 0, 100, 1, 60, '%'), nN('sp', 'Speed', 0, 10, 0.1, 1)], (A, v, e) => { const sc = v('s') / 1000 / Math.max(1, e.s), W = e.W, H = e.H, tt = e.t * v('sp') * 0.2; fxOver(A, U => { const im = U.createImageData(W, H), d = im.data; for (let y = 0; y < H; y += 3) for (let x = 0; x < W; x += 3) { const n = fxFbm(x * sc + tt, y * sc, 41), c = fxRamp([[80, 60, 200], [255, 90, 170], [90, 220, 255]], n * 1.6 - 0.2); for (let yy = 0; yy < 3 && y + yy < H; yy++) for (let xx = 0; xx < 3 && x + xx < W; xx++) { const i = ((y + yy) * W + x + xx) * 4; d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = 255; } } U.putImageData(im, 0, 0); U.filter = 'blur(' + 6 * e.s + 'px)'; U.drawImage(U.canvas, 0, 0); }, v('a') / 100); });
FXS('ribbon', [nC('col', 'Colour', '#f472b6'), nN('w', 'Width', 2, 80, 1, 18), nN('amp', 'Wave', 0, 200, 1, 60), nN('sp', 'Speed', -10, 10, 0.1, 2)], (A, v, e) => { const W = e.W, H = e.H; A.save(); A.globalCompositeOperation = 'lighter'; A.lineCap = 'round'; for (let k = 0; k < 3; k++) { A.strokeStyle = v('col'); A.globalAlpha = 0.5 - k * 0.12; A.lineWidth = v('w') * e.s * (1 - k * 0.25); A.filter = 'blur(' + (2 + k * 3) * e.s + 'px)'; A.beginPath(); for (let x = 0; x <= W; x += 12) { const y = H / 2 + Math.sin(x / (W / 3) * 6.283 / 2 + e.t * v('sp') + k * 0.8) * v('amp') * e.s; x ? A.lineTo(x, y) : A.moveTo(x, y); } A.stroke(); } A.restore(); });
FXS('star', [nC('col', 'Colour', '#fde68a'), nN('r', 'Size', 5, 100, 1, 30, '%'), nN('n', 'Points', 3, 12, 1, 4), nN('rot', 'Spin', -180, 180, 1, 20, '°')], (A, v, e) => { const [cx, cy] = fxCtr(A, e.o), R = Math.min(e.W, e.H) * v('r') / 100, n = Math.round(v('n')); A.save(); A.globalCompositeOperation = 'lighter'; A.translate(cx, cy); A.rotate(v('rot') * D2R * e.t); A.fillStyle = v('col'); A.filter = 'blur(' + 2 * e.s + 'px)'; A.beginPath(); for (let i = 0; i < n * 2; i++) { const r = i % 2 ? R * 0.12 : R, a = i / (n * 2) * 6.283 - 1.5708; i ? A.lineTo(Math.cos(a) * r, Math.sin(a) * r) : A.moveTo(Math.cos(a) * r, Math.sin(a) * r); } A.closePath(); A.fill(); A.restore(); });
FXS('starfield2', [nC('col', 'Colour', '#ffffff'), nN('n', 'Count', 10, 500, 1, 200), nN('sp', 'Fly speed', 0, 10, 0.1, 2)], (A, v, e) => { const W = e.W, H = e.H, rnd = fxRand(77); A.save(); A.globalCompositeOperation = 'lighter'; A.fillStyle = v('col'); for (let i = 0; i < v('n'); i++) { const ang = rnd() * 6.283, z = (rnd() + e.t * v('sp') * 0.15) % 1, r = z * z * Math.hypot(W, H) * 0.6; A.globalAlpha = z; A.beginPath(); A.arc(W / 2 + Math.cos(ang) * r, H / 2 + Math.sin(ang) * r, 1 + z * 3 * e.s, 0, 7); A.fill(); } A.restore(); });
FXS('turb', [nN('s', 'Scale', 1, 60, 1, 10), nN('a', 'Amount', 0, 100, 1, 60, '%'), nN('sp', 'Speed', 0, 10, 0.1, 1)], (A, v, e) => { const sc = v('s') / 1000 / Math.max(1, e.s), W = e.W, H = e.H, tt = e.t * v('sp') * 0.3; fxOver(A, U => { const im = U.createImageData(W, H), d = im.data; for (let y = 0; y < H; y += 3) for (let x = 0; x < W; x += 3) { const n = fxFbm(x * sc + tt, y * sc - tt, 51) * 255; for (let yy = 0; yy < 3 && y + yy < H; yy++) for (let xx = 0; xx < 3 && x + xx < W; xx++) { const i = ((y + yy) * W + x + xx) * 4; d[i] = d[i + 1] = d[i + 2] = n; d[i + 3] = 255; } } U.putImageData(im, 0, 0); }, v('a') / 100); });
FXS('voronoi', [nN('n', 'Cells', 3, 60, 1, 16), nN('a', 'Amount', 0, 100, 1, 70, '%'), nT('edge', 'Edges', 1)], (A, v, e) => { const W = e.W, H = e.H, rnd = fxRand(5), n = Math.round(v('n')), pts = [], cs = []; for (let i = 0; i < n; i++) { pts.push([rnd() * W, rnd() * H]); cs.push([100 + rnd() * 155, 100 + rnd() * 155, 100 + rnd() * 155]); } const st = 4; fxOver(A, U => { const im = U.createImageData(W, H), d = im.data; for (let y = 0; y < H; y += st) for (let x = 0; x < W; x += st) { let b = 1e9, b2 = 1e9, bi = 0; for (let i = 0; i < n; i++) { const dd = Math.hypot(x - pts[i][0], y - pts[i][1]); if (dd < b) { b2 = b; b = dd; bi = i; } else if (dd < b2) b2 = dd; } const ed = v('edge') && b2 - b < 3 * e.s ? 0.2 : 1; for (let yy = 0; yy < st && y + yy < H; yy++) for (let xx = 0; xx < st && x + xx < W; xx++) { const i = ((y + yy) * W + x + xx) * 4; d[i] = cs[bi][0] * ed; d[i + 1] = cs[bi][1] * ed; d[i + 2] = cs[bi][2] * ed; d[i + 3] = 255; } } U.putImageData(im, 0, 0); }, v('a') / 100); });
// ---- 3D / Move / Chroma
FXS('cylinder', [nN('a', 'Curve', 0, 100, 1, 70, '%')], (A, v, e) => { const [cx, cy] = fxCtr(A, e.o), R = e.W * 0.3; fxMap(A, cx, cy, (dx, dy) => { const u = Math.max(-1, Math.min(1, dx / R)), sx = Math.asin(u) * R * (v('a') / 100) + dx * (1 - v('a') / 100); return Math.abs(dx) > R ? [dx, dy] : [sx, dy]; }); });
FXS('cylinder', [nN('a', 'Shape', 0, 100, 1, 100, '%'), nN('sz', 'Size', 10, 120, 1, 50, '%'), nN('rot', 'Rotate', -360, 360, 1, 0, '°'), nN('sp', 'Spin', -180, 180, 1, 40, '°')], (A, v, e) => {
  const [cx, cy] = fxCtr(A, e.o), q = e.o && e.o._q, B = fxB; let base = e.W / 4; if (q && q.length >= 4) { const xs = q.map(p => p.x * B.a + B.x); base = (Math.max(...xs) - Math.min(...xs)) / 2; }
  const R = Math.max(4, base * v('sz') / 50), ws = base * 2, rot = (v('rot') + v('sp') * e.t) * D2R, a = v('a') / 100;
  fxMap(A, cx, cy, (dx, dy) => { if (Math.abs(dx) >= R) return null; const th = Math.asin(dx / R); let sx = (th + rot) / 6.2832 * ws; sx = ((sx + ws / 2) % ws + ws) % ws - ws / 2; return [dx * (1 - a) + sx * a, dy]; });
});
FXS('sphere', [nN('a', 'Amount', 0, 100, 1, 80), nN('r', 'Radius', 10, 100, 1, 45, '%')], (A, v, e) => FXD.pinch.fn(A, k => k === 'a' ? v('a') : v('r'), e));
FXS('cube', [nN('a', 'Turn', -80, 80, 1, 30, '°')], (A, v, e) => { const [cx, cy] = fxCtr(A, e.o), T = fxCopy(A, 'fxt'), W = e.W, H = e.H, k = Math.sin(v('a') * D2R) * 0.4; fxClear(A); for (let x = 0; x < W; x += 2) { const side = x < cx ? -1 : 1, sc = 1 + side * k * (1 - Math.abs(x - cx) / (W / 2)) * 0.5; A.drawImage(T.canvas, x, 0, 2, H, x, cy - (cy) * sc, 2, H * sc); } });
FXS('chroma', [nC('col', 'Key colour', '#00ff00'), nN('tol', 'Tolerance', 1, 255, 1, 90), nN('soft', 'Softness', 0, 100, 1, 30)], (A, v) => fxPix(A, d => { const f = fxRGB(v('col')), tol = v('tol'), sf = Math.max(1, v('soft')); for (let i = 0; i < d.length; i += 4) { const dist = Math.hypot(d[i] - f[0], d[i + 1] - f[1], d[i + 2] - f[2]); if (dist < tol) d[i + 3] = 0; else if (dist < tol + sf) d[i + 3] *= (dist - tol) / sf; } }));
FXS('crop', [nN('l', 'Left', 0, 100, 1, 10, '%'), nN('r', 'Right', 0, 100, 1, 10, '%'), nN('t', 'Top', 0, 100, 1, 10, '%'), nN('b', 'Bottom', 0, 100, 1, 10, '%')], (A, v, e) => { const [cx, cy] = fxCtr(A, e.o), q = e.o && e.o._q; let x0 = 0, y0 = 0, w = e.W, h = e.H; if (q && q.length >= 4) { const xs = q.map(p => p.x * fxB.a + fxB.x), ys = q.map(p => p.y * fxB.a + fxB.y); x0 = Math.min(...xs); y0 = Math.min(...ys); w = Math.max(...xs) - x0; h = Math.max(...ys) - y0; } A.save(); A.globalCompositeOperation = 'destination-out'; A.fillRect(0, 0, 0, 0); A.fillStyle = '#000'; A.fillRect(x0 - 5, y0 - 5, w * v('l') / 100 + 5, h + 10); A.fillRect(x0 + w * (1 - v('r') / 100), y0 - 5, w * v('r') / 100 + 5, h + 10); A.fillRect(x0 - 5, y0 - 5, w + 10, h * v('t') / 100 + 5); A.fillRect(x0 - 5, y0 + h * (1 - v('b') / 100), w + 10, h * v('b') / 100 + 5); A.restore(); });
Object.keys(FX2).forEach(k => { const d = FXD[k]; if (!d) return; d.P = FX2[k][0]; d.fn = FX2[k][1]; d.soon = false; });
// wider scroll ranges: anything that stopped at 50-100 can now go three times further
Object.values(FXD).forEach(d => (d.P || []).forEach(q => { if (q.max != null && q.k !== 'sp' && q.k !== 'n' && q.u !== '°' && q.min >= 0 && q.max >= 50 && q.max <= 100) q.max *= 3; }));

/* ---------- transitions (Effects > Transitions, and the "+" between two clips) ---------- */
const fxAdd = (folder, key, name, P, fn) => { FXL.push([folder, key, name, P, fn]); FXD[key] = { f: folder, k: key, n: name, P, fn, text: false, soon: false }; };
const TRM = document.createElement('canvas'), TRS = document.createElement('canvas');
const trEaseC = (u, c) => (c && (c.a || c.e)) ? easeOf(c)(clamp(u, 0, 1)) : trEase(u);
const trEase = p => { p = clamp(p, 0, 1); return p < 0.5 ? 2 * p * p : 1 - 2 * (1 - p) * (1 - p); };
function trBox(e) {
  let bx = 0, by = 0, bw = e.W, bh = e.H; const q = e.o && e.o._q, B = fxB;
  if (q && q.length >= 4 && B) { const xs = q.map(a => a.x * B.a + B.x), ys = q.map(a => a.y * B.a + B.y); bx = Math.min(...xs); by = Math.min(...ys); bw = Math.max(...xs) - bx; bh = Math.max(...ys) - by; }
  return { bx, by, bw: Math.max(1, bw), bh: Math.max(1, bh) };
}
function trMask(A, draw) { // keep only the part of A where the mask drawn by `draw` is opaque
  const W = A.canvas.width, H = A.canvas.height; if (TRM.width !== W || TRM.height !== H) { TRM.width = W; TRM.height = H; }
  const M = TRM.getContext('2d'); M.setTransform(1, 0, 0, 1, 0, 0); M.globalCompositeOperation = 'source-over'; M.globalAlpha = 1; M.clearRect(0, 0, W, H); draw(M);
  A.save(); A.setTransform(1, 0, 0, 1, 0, 0); A.globalCompositeOperation = 'destination-in'; A.globalAlpha = 1; A.filter = 'none'; A.drawImage(TRM, 0, 0); A.restore();
}
function trNoise(M, b, u, sf, fn, cells, smooth) { // low-res "reveal time" map, scaled up softly
  const gw = cells || Math.max(10, Math.min(60, Math.round(b.bw / 14))), gh = Math.max(2, Math.round(gw * b.bh / b.bw)); TRS.width = gw; TRS.height = gh;
  const g = TRS.getContext('2d'), im = g.createImageData(gw, gh), d = im.data;
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) { const n = clamp(fn(x / Math.max(1, gw - 1), y / Math.max(1, gh - 1)), 0, 1) * (1 - sf), a = clamp((u - n) / sf, 0, 1), i = (y * gw + x) * 4; d[i] = d[i + 1] = d[i + 2] = 255; d[i + 3] = a * 255; }
  g.putImageData(im, 0, 0); M.imageSmoothingEnabled = !!smooth; M.imageSmoothingQuality = 'high'; M.drawImage(TRS, 0, 0, gw, gh, b.bx, b.by, b.bw, b.bh);
}
const TRL = [
  ['fade', 'Fade', 'fade', {}],
  ['wR', 'Wipe Right', 'wipe', { dir: 0 }], ['wL', 'Wipe Left', 'wipe', { dir: 1 }], ['wD', 'Wipe Down', 'wipe', { dir: 2 }], ['wU', 'Wipe Up', 'wipe', { dir: 3 }], ['wDR', 'Wipe Diagonal', 'wipe', { dir: 4 }], ['wDL', 'Wipe Diagonal 2', 'wipe', { dir: 5 }],
  ['splitH', 'Split Open (side)', 'split', { dir: 0 }], ['splitV', 'Split Open (top-bottom)', 'split', { dir: 1 }],
  ['blindsH', 'Blinds Horizontal', 'blinds', { dir: 0 }], ['blindsV', 'Blinds Vertical', 'blinds', { dir: 1 }],
  ['irisO', 'Circle Open', 'iris', { dir: 0 }], ['irisC', 'Circle Close', 'iris', { dir: 1 }],
  ['clockW', 'Clock Wipe', 'clock', { dir: 0 }], ['clockC', 'Clock Wipe Back', 'clock', { dir: 1 }],
  ['blob', 'Round Blob', 'blob', {}], ['cloud', 'Cloud / Fog', 'cloud', {}], ['ink', 'Ink Drip', 'ink', {}], ['squares', 'Squares', 'squares', {}], ['pixel', 'Pixel Dissolve', 'pixel', {}],
  ['slL', 'Slide from Left', 'slide', { dx: -1, dy: 0 }], ['slR', 'Slide from Right', 'slide', { dx: 1, dy: 0 }], ['slU', 'Slide from Top', 'slide', { dx: 0, dy: -1 }], ['slD', 'Slide from Bottom', 'slide', { dx: 0, dy: 1 }],
  ['zin', 'Zoom In', 'zin', {}], ['zout', 'Zoom Out', 'zout', {}], ['spin', 'Spin', 'spin', {}], ['flip', 'Flip', 'flip', {}], ['whip', 'Whip Pan', 'whip', {}], ['flash', 'Flash', 'flash', {}], ['glitch', 'Glitch', 'glitch', {}]
];
const TRD = {}; TRL.forEach(r => { TRD[r[0]] = { n: r[1], k: r[2], o: r[3] }; });
// u: 0 = layer hidden, 1 = fully shown (already eased)
function trApply(A, id, u, soft, e) {
  const def = TRD[id]; if (!def || u >= 1) return; u = clamp(u, 0, 1);
  const k = def.k, o = def.o, b = trBox(e), { bx, by, bw, bh } = b, cx = bx + bw / 2, cy = by + bh / 2, s = e.s || 1, sf = clamp((soft == null ? 15 : soft) / 100, 0.02, 0.8), W = A.canvas.width, H = A.canvas.height, R = Math.hypot(bw, bh) / 2;
  const xf = fn => { const T = fxCopy(A, 'fxt'); fxClear(A); A.save(); fn(A, T.canvas); A.restore(); };
  if (k === 'fade') xf((g, c) => { g.globalAlpha = u; g.drawImage(c, 0, 0); });
  else if (k === 'wipe') {
    const V = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1]][o.dir], L = Math.hypot(V[0], V[1]), dx = V[0] / L, dy = V[1] / L, ext = Math.abs(dx) * bw / 2 + Math.abs(dy) * bh / 2, sw = sf * 2 * ext, edge = -ext + (2 * ext + sw) * u;
    trMask(A, M => { const gr = M.createLinearGradient(cx + dx * (edge - sw), cy + dy * (edge - sw), cx + dx * edge, cy + dy * edge); gr.addColorStop(0, 'rgba(0,0,0,1)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); M.fillStyle = gr; M.fillRect(0, 0, W, H); });
  } else if (k === 'split') trMask(A, M => { M.fillStyle = '#000'; if (o.dir === 0) M.fillRect(cx - bw * u / 2, 0, bw * u, H); else M.fillRect(0, cy - bh * u / 2, W, bh * u); });
  else if (k === 'blinds') trMask(A, M => { M.fillStyle = '#000'; const n = 8; for (let i = 0; i < n; i++) { if (o.dir === 0) M.fillRect(bx, by + i * bh / n, bw, bh / n * u + 0.5); else M.fillRect(bx + i * bw / n, by, bw / n * u + 0.5, bh); } });
  else if (k === 'iris') trMask(A, M => {
    const sw = R * sf;
    if (o.dir === 0) { const r1 = (R + sw) * u, gr = M.createRadialGradient(cx, cy, Math.max(0, r1 - sw), cx, cy, Math.max(1, r1)); gr.addColorStop(0, 'rgba(0,0,0,1)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); M.fillStyle = gr; M.fillRect(0, 0, W, H); }
    else { const rh = (R + sw) * (1 - u), gr = M.createRadialGradient(cx, cy, Math.max(0, rh - sw), cx, cy, Math.max(1, rh)); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,1)'); M.fillStyle = gr; M.fillRect(0, 0, W, H); }
  });
  else if (k === 'clock') trMask(A, M => { M.fillStyle = '#000'; M.beginPath(); M.moveTo(cx, cy); M.arc(cx, cy, R * 1.6, -Math.PI / 2, -Math.PI / 2 + (o.dir ? -1 : 1) * u * Math.PI * 2, !!o.dir); M.closePath(); M.fill(); });
  else if (k === 'blob') trMask(A, M => trNoise(M, b, u, Math.max(0.12, sf), (x, y) => { const dc = Math.hypot((x - 0.5) * bw / bh, y - 0.5) / (Math.hypot(bw / bh, 1) / 2); return dc * 0.72 + fxFbm(x * 3.5, y * 3.5, 7) * 0.28; }, 0, true));
  else if (k === 'cloud') trMask(A, M => trNoise(M, b, u, Math.max(0.25, sf * 1.6), (x, y) => (fxFbm(x * 3.2 * bw / bh, y * 3.2, 11) - 0.22) / 0.56, 0, true));
  else if (k === 'ink') trMask(A, M => trNoise(M, b, u, Math.max(0.15, sf), (x, y) => y * 0.55 + fxFbm(x * 6, y * 2.5, 21) * 0.5 - 0.1, 0, true));
  else if (k === 'squares') trMask(A, M => trNoise(M, b, u, 0.06, (x, y) => fxRand(Math.round(x * 997 + y * 13331) + 5)(), 9, false));
  else if (k === 'pixel') trMask(A, M => trNoise(M, b, u, 0.04, (x, y) => fxRand(Math.round(x * 997 + y * 13331) + 9)(), 34, false));
  else if (k === 'slide') xf((g, c) => g.drawImage(c, o.dx * (1 - u) * bw, o.dy * (1 - u) * bh));
  else if (k === 'zin') xf((g, c) => { const z = 0.3 + 0.7 * u; g.globalAlpha = u; g.translate(cx, cy); g.scale(z, z); g.translate(-cx, -cy); g.drawImage(c, 0, 0); });
  else if (k === 'zout') xf((g, c) => { const z = 1 + (1 - u) * 1.2; g.globalAlpha = u; g.translate(cx, cy); g.scale(z, z); g.translate(-cx, -cy); g.drawImage(c, 0, 0); });
  else if (k === 'spin') xf((g, c) => { const z = 0.2 + 0.8 * u; g.globalAlpha = u; g.translate(cx, cy); g.rotate(-(1 - u) * Math.PI); g.scale(z, z); g.translate(-cx, -cy); g.drawImage(c, 0, 0); });
  else if (k === 'flip') xf((g, c) => { g.globalAlpha = Math.min(1, u * 2); g.translate(cx, cy); g.scale(Math.max(0.002, Math.abs(Math.cos((1 - u) * Math.PI / 2))), 1); g.translate(-cx, -cy); g.drawImage(c, 0, 0); });
  else if (k === 'whip') xf((g, c) => { g.globalAlpha = Math.min(1, u * 3); g.filter = 'blur(' + ((1 - u) * 16 * s) + 'px)'; g.drawImage(c, (1 - u) * bw * 1.2, 0); });
  else if (k === 'flash') { xf((g, c) => { g.globalAlpha = clamp(u * 2.2, 0, 1); g.drawImage(c, 0, 0); }); A.save(); A.globalCompositeOperation = 'source-atop'; A.fillStyle = 'rgba(255,255,255,' + (Math.sin(Math.PI * u) * 0.95) + ')'; A.fillRect(0, 0, W, H); A.restore(); }
  else if (k === 'glitch') xf((g, c) => { const n = 14, step = Math.floor(u * 14); for (let i = 0; i < n; i++) { const r = fxRand(i * 31 + step * 7 + 3), a = r(), ox = (r() - 0.5) * 0.35 * bw * (1 - u); if (a > u * 1.15) continue; const y0 = by + i * bh / n; g.drawImage(c, 0, y0, W, bh / n + 1, ox, y0, W, bh / n + 1); } });
}
// the "+" between two clips: layer B carries tj = { id, d, soft, prev } and is revealed over the previous clip during the d seconds before it starts
function trJoinU(o, t) {
  const j = o.tj; if (!j || o.vis === false || !TRD[j.id]) return null;
  const p = find(j.prev), d = clamp(j.d || 0.8, 0.1, 2), ovl = p ? clamp(endOf(p) - o.t0, 0, d) : 0, we = o.t0 + ovl, ws = we - d;
  if (t < ws - 1e-6 || t >= we) return null;
  return { id: j.id, u: trEaseC((t - ws) / d, j.ce), soft: j.soft };
}
function trPrevOf(o) { // the clip that ends right where o begins (candidate for the "+")
  let best = null, bd = 1e9; E.P.objects.forEach(q => { if (q === o || q.type === 'null' || q.type === 'camera' || q.type === 'audio' || isMaskLayer(q) || q.auto) return; const d = Math.abs(endOf(q) - o.t0); if (d < 0.35 && d < bd) { bd = d; best = q; } }); return best;
}

TRL.forEach(r => fxAdd('Transitions', 'tr_' + r[0], r[1], [nM('where', 'Apply at', ['Start (in)', 'End (out)', 'Start & end'], 0), nN('dur', 'Duration (s)', 0.1, 5, 0.05, 0.8), nN('soft', 'Edge softness', 0, 100, 1, 15, '%')], (A, v, e) => {
  const o = e.o; let u = 1;
  if (o) { const d = Math.max(0.05, v('dur')), w = Math.round(v('where')), uin = clamp((e.t - o.t0) / d, 0, 1), uout = clamp((endOf(o) - e.t) / d, 0, 1); u = w === 0 ? uin : w === 1 ? uout : Math.min(uin, uout); }
  else u = clamp((e.t % 3) / 1.6, 0, 1);
  trApply(A, r[0], trEaseC(u, e.e && e.e.ce), v('soft'), e);
}));
/* ---------- Alpha effects ---------- */
fxAdd('Color & Light', 'alpha', 'Alpha (opacity)', [nN('a', 'Opacity', 0, 100, 1, 50, '%')], (A, v) => { A.save(); A.globalCompositeOperation = 'destination-in'; A.fillStyle = 'rgba(0,0,0,' + clamp(v('a') / 100, 0, 1) + ')'; A.fillRect(0, 0, A.canvas.width, A.canvas.height); A.restore(); });
fxAdd('Color & Light', 'alphasoft', 'Alpha Soften', [nN('r', 'Softness', 0, 80, 1, 20, 'px')], (A, v, e) => {
  const r = v('r') * (e.s || 1); if (r < 0.3) return; const T = fxCopy(A, 'fxt'), U = scratch('fxu', A.canvas); fxClear(U); U.filter = 'blur(' + r + 'px)'; U.drawImage(T.canvas, 0, 0); U.filter = 'none';
  A.save(); A.globalCompositeOperation = 'destination-in'; A.drawImage(U.canvas, 0, 0); A.restore();
});
fxAdd('Color & Light', 'alphainv', 'Alpha Invert', [nC('col', 'Fill colour', '#000000'), nN('a', 'Amount', 0, 100, 1, 100, '%')], (A, v) => {
  const T = fxCopy(A, 'fxt'), U = scratch('fxu', A.canvas); fxClear(U); U.fillStyle = v('col'); U.fillRect(0, 0, A.canvas.width, A.canvas.height); U.globalCompositeOperation = 'destination-out'; U.drawImage(T.canvas, 0, 0); U.globalCompositeOperation = 'source-over';
  fxClear(A); A.globalAlpha = 1 - v('a') / 100; A.drawImage(T.canvas, 0, 0); A.globalAlpha = clamp(v('a') / 100, 0, 1) + (1 - v('a') / 100) * 0; A.drawImage(U.canvas, 0, 0); A.globalAlpha = 1;
});
fxAdd('Color & Light', 'alphacut', 'Alpha Cutoff', [nN('t', 'Threshold', 0, 100, 1, 50, '%'), nN('s', 'Edge softness', 0, 50, 1, 5, '%')], (A, v) => {
  const W = A.canvas.width, H = A.canvas.height; let im; try { im = A.getImageData(0, 0, W, H); } catch (er) { return; }
  const d = im.data, th = v('t') / 100 * 255, so = Math.max(0.5, v('s') / 100 * 255);
  for (let i = 3; i < d.length; i += 4) { const x = clamp((d[i] - (th - so)) / (2 * so), 0, 1); d[i] = x * x * (3 - 2 * x) * 255; }
  A.putImageData(im, 0, 0);
});
/* ---------- Product Highlight / Map & Diagram / Ken Burns ---------- */
const nS = (k, l, d) => ({ k, l, str: d });
const hlP = (e, v) => { const loc = e.o ? e.t - e.o.t0 : (e.t % 3); return trEase(clamp((loc - v('delay')) / Math.max(0.05, v('dur')), 0, 1)); };
const hlT = (e) => e.o ? e.t - e.o.t0 : (e.t % 3);
const hlPt = (b, x, y) => [b.bx + b.bw * x / 100, b.by + b.bh * y / 100];
const hlTime = [nN('delay', 'Delay (s)', 0, 60, 0.1, 0), nN('dur', 'Animation time (s)', 0.05, 10, 0.05, 0.7)];
const hlPop = p => { const c = 1.70158; return 1 + (c + 1) * Math.pow(p - 1, 3) + c * Math.pow(p - 1, 2); }; // overshoot ease
function hlRR(g, x, y, w, h, r) { g.beginPath(); if (g.roundRect) g.roundRect(x, y, w, h, r); else g.rect(x, y, w, h); }
function hlBez(x1, y1, x2, y2, bend, u) { const mx = (x1 + x2) / 2, my = (y1 + y2) / 2, dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy) || 1, cx = mx - dy / L * bend, cy = my + dx / L * bend; return [(1 - u) * (1 - u) * x1 + 2 * (1 - u) * u * cx + u * u * x2, (1 - u) * (1 - u) * y1 + 2 * (1 - u) * u * cy + u * u * y2]; }
const XY = [nN('x', 'Position X', -50, 150, 1, 50, '%'), nN('y', 'Position Y', -50, 150, 1, 50, '%')];

fxAdd('Product Highlight', 'spot', 'Spotlight', [...XY, nN('size', 'Size', 5, 150, 1, 30, '%'), nN('dim', 'Darkness', 0, 100, 1, 70, '%'), nN('soft', 'Edge softness', 0, 100, 1, 40, '%'), nN('pulse', 'Pulse', 0, 50, 1, 0, '%'), nN('sp', 'Pulse speed', 0.1, 8, 0.1, 1.5), ...hlTime], (A, v, e) => {
  const b = trBox(e), p = hlP(e, v), [cx, cy] = hlPt(b, v('x'), v('y')), R = Math.min(b.bw, b.bh) * v('size') / 100 * (1 + v('pulse') / 100 * Math.sin(hlT(e) * v('sp') * 6.283)), s = clamp(v('soft') / 100, 0.02, 1);
  A.save(); A.globalCompositeOperation = 'source-atop'; const gr = A.createRadialGradient(cx, cy, R * (1 - s), cx, cy, R); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,' + v('dim') / 100 * p + ')'); A.fillStyle = gr; A.fillRect(0, 0, A.canvas.width, A.canvas.height); A.restore();
});
fxAdd('Product Highlight', 'spotsweep', 'Spotlight Sweep', [nN('x', 'From X', -50, 150, 1, 20, '%'), nN('y', 'From Y', -50, 150, 1, 50, '%'), nN('x2', 'To X', -50, 150, 1, 80, '%'), nN('y2', 'To Y', -50, 150, 1, 50, '%'), nN('size', 'Size', 5, 150, 1, 28, '%'), nN('dim', 'Darkness', 0, 100, 1, 75, '%'), nN('soft', 'Edge softness', 0, 100, 1, 40, '%'), ...hlTime], (A, v, e) => {
  const b = trBox(e), p = hlP(e, v), x = v('x') + (v('x2') - v('x')) * p, y = v('y') + (v('y2') - v('y')) * p, [cx, cy] = hlPt(b, x, y), R = Math.min(b.bw, b.bh) * v('size') / 100, s = clamp(v('soft') / 100, 0.02, 1);
  A.save(); A.globalCompositeOperation = 'source-atop'; const gr = A.createRadialGradient(cx, cy, R * (1 - s), cx, cy, R); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,' + v('dim') / 100 + ')'); A.fillStyle = gr; A.fillRect(0, 0, A.canvas.width, A.canvas.height); A.restore();
});
fxAdd('Product Highlight', 'ring', 'Focus Ring (pulse)', [...XY, nN('size', 'Size', 2, 100, 1, 18, '%'), nN('wd', 'Line width', 1, 40, 1, 5), nC('col', 'Colour', '#facc15'), nN('n', 'Rings', 1, 5, 1, 2), nN('sp', 'Speed', 0.1, 5, 0.1, 0.8), nN('glow', 'Glow', 0, 60, 1, 14)], (A, v, e) => {
  const b = trBox(e), [cx, cy] = hlPt(b, v('x'), v('y')), R = Math.min(b.bw, b.bh) * v('size') / 100, n = Math.round(v('n')), s = e.s || 1;
  A.save(); A.strokeStyle = v('col'); A.shadowColor = v('col'); A.shadowBlur = v('glow') * s;
  for (let i = 0; i < n; i++) { const ph = ((hlT(e) * v('sp') + i / n) % 1), r = R * (0.4 + ph * 1.1); A.globalAlpha = 1 - ph; A.lineWidth = v('wd') * s * (1 - ph * 0.6); A.beginPath(); A.arc(cx, cy, r, 0, 7); A.stroke(); }
  A.restore();
});
fxAdd('Product Highlight', 'brackets', 'Focus Brackets', [nN('x', 'Centre X', -50, 150, 1, 50, '%'), nN('y', 'Centre Y', -50, 150, 1, 50, '%'), nN('w', 'Width', 5, 150, 1, 50, '%'), nN('h', 'Height', 5, 150, 1, 40, '%'), nN('len', 'Corner length', 2, 50, 1, 14, '%'), nN('wd', 'Line width', 1, 30, 1, 6), nC('col', 'Colour', '#ffffff'), nN('pulse', 'Breathing', 0, 20, 1, 4, '%'), ...hlTime], (A, v, e) => {
  const b = trBox(e), p = hlP(e, v), [cx, cy] = hlPt(b, v('x'), v('y')), s = e.s || 1, br = 1 + v('pulse') / 100 * Math.sin(hlT(e) * 4), k = (1.6 - 0.6 * p) * br, hw = b.bw * v('w') / 200 * k, hh = b.bh * v('h') / 200 * k, L = Math.min(hw, hh) * 2 * v('len') / 100 * 2;
  A.save(); A.globalAlpha = p; A.strokeStyle = v('col'); A.lineWidth = v('wd') * s; A.lineCap = 'round'; A.lineJoin = 'round';
  [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sy]) => { A.beginPath(); A.moveTo(cx + sx * hw, cy + sy * (hh - L)); A.lineTo(cx + sx * hw, cy + sy * hh); A.lineTo(cx + sx * (hw - L), cy + sy * hh); A.stroke(); }); A.restore();
});
fxAdd('Product Highlight', 'lens', 'Magnifier Lens', [...XY, nN('size', 'Lens size', 5, 100, 1, 24, '%'), nN('zoom', 'Zoom', 1, 6, 0.1, 2.2), nN('wd', 'Rim width', 0, 30, 1, 6), nC('col', 'Rim colour', '#ffffff'), nT('mv', 'Move around', 0), nN('sp', 'Move speed', 0.1, 4, 0.1, 0.6)], (A, v, e) => {
  const b = trBox(e), t = hlT(e); let x = v('x'), y = v('y'); if (v('mv')) { x += 20 * Math.sin(t * v('sp') * 2); y += 12 * Math.cos(t * v('sp') * 1.3); }
  const [cx, cy] = hlPt(b, x, y), R = Math.min(b.bw, b.bh) * v('size') / 100, T = fxCopy(A, 'fxt'), z = v('zoom'), s = e.s || 1;
  A.save(); A.beginPath(); A.arc(cx, cy, R, 0, 7); A.clip(); A.clearRect(cx - R, cy - R, R * 2, R * 2); A.translate(cx, cy); A.scale(z, z); A.translate(-cx, -cy); A.drawImage(T.canvas, 0, 0); A.restore();
  if (v('wd') > 0) { A.save(); A.strokeStyle = v('col'); A.lineWidth = v('wd') * s; A.shadowColor = 'rgba(0,0,0,.5)'; A.shadowBlur = 10 * s; A.beginPath(); A.arc(cx, cy, R, 0, 7); A.stroke(); A.restore(); }
});
fxAdd('Product Highlight', 'arrowp', 'Pointer Arrow', [...XY, nN('ang', 'Points from angle', 0, 360, 1, 225, '°'), nN('size', 'Size', 2, 60, 1, 14, '%'), nC('col', 'Colour', '#ef4444'), nN('bob', 'Bounce', 0, 100, 1, 25, '%'), nN('sp', 'Bounce speed', 0.2, 6, 0.1, 1.6), ...hlTime], (A, v, e) => {
  const b = trBox(e), p = hlP(e, v), [tx, ty] = hlPt(b, v('x'), v('y')), L = Math.min(b.bw, b.bh) * v('size') / 100, a = v('ang') * D2R, bob = (0.5 + 0.5 * Math.sin(hlT(e) * v('sp') * 6.283)) * L * v('bob') / 100;
  const d = L * (1 + (1 - p) * 1.5) + bob; A.save(); A.globalAlpha = p; A.translate(tx + Math.cos(a) * d, ty + Math.sin(a) * d); A.rotate(a + Math.PI); A.fillStyle = v('col'); A.shadowColor = 'rgba(0,0,0,.45)'; A.shadowBlur = 8 * (e.s || 1);
  A.beginPath(); A.moveTo(0, 0); A.lineTo(L * 0.55, -L * 0.42); A.lineTo(L * 0.55, -L * 0.14); A.lineTo(L * 1.3, -L * 0.14); A.lineTo(L * 1.3, L * 0.14); A.lineTo(L * 0.55, L * 0.14); A.lineTo(L * 0.55, L * 0.42); A.closePath(); A.fill(); A.restore();
});
fxAdd('Product Highlight', 'callout', 'Callout Line + Label', [nN('x', 'Point X', -50, 150, 1, 70, '%'), nN('y', 'Point Y', -50, 150, 1, 45, '%'), nN('lx', 'Label X', -50, 150, 1, 25, '%'), nN('ly', 'Label Y', -50, 150, 1, 70, '%'), nS('t1', 'Label line 1', 'Sector 28'), nS('t2', 'Label line 2', 'New street, Mumbai'), nN('fs', 'Text size', 4, 120, 1, 30), nC('tc', 'Text colour', '#facc15'), nC('col', 'Line colour', '#ffffff'), nN('wd', 'Line width', 1, 20, 1, 4), nT('dot', 'Dot at point', 1), ...hlTime], (A, v, e) => {
  const b = trBox(e), p = hlP(e, v), [px, py] = hlPt(b, v('x'), v('y')), [lx, ly] = hlPt(b, v('lx'), v('ly')), s = e.s || 1, fs = v('fs') * s, pl = Math.min(1, p * 1.6), pt = clamp((p - 0.45) / 0.55, 0, 1);
  A.save(); A.strokeStyle = v('col'); A.fillStyle = v('col'); A.lineWidth = v('wd') * s; A.lineCap = 'round'; A.shadowColor = 'rgba(0,0,0,.5)'; A.shadowBlur = 6 * s;
  const ex = lx + (px - lx) * pl, ey = ly + (py - ly) * pl; A.beginPath(); A.moveTo(lx, ly); A.lineTo(ex, ey); A.stroke(); if (v('dot')) { A.beginPath(); A.arc(px, py, v('wd') * s * 1.6 * pl, 0, 7); A.fill(); }
  A.globalAlpha = pt; A.shadowBlur = 4 * s; A.font = '800 ' + fs + 'px sans-serif'; A.fillStyle = v('tc'); A.textAlign = 'left'; A.textBaseline = 'top'; const ox = (1 - pt) * -20 * s; A.fillText(v('t1'), lx + ox, ly + 6 * s); A.fillText(v('t2'), lx + ox, ly + 6 * s + fs * 1.15); A.restore();
});
fxAdd('Product Highlight', 'areahi', 'Area Highlight (fill + outline)', [nC('fill', 'Fill colour', '#4ade80'), nN('fo', 'Fill amount', 0, 100, 1, 70, '%'), nC('oc', 'Outline colour', '#ffffff'), nN('ow', 'Outline strength', 0, 10, 0.1, 3), nN('pulse', 'Pulse', 0, 100, 1, 0, '%'), nN('sp', 'Pulse speed', 0.1, 6, 0.1, 1.2), ...hlTime], (A, v, e) => {
  const p = hlP(e, v), T = fxCopy(A, 'fxt'), pl = 1 + v('pulse') / 100 * 0.35 * Math.sin(hlT(e) * v('sp') * 6.283);
  fxClear(A); A.drawImage(T.canvas, 0, 0); A.save(); A.globalCompositeOperation = 'source-atop'; A.globalAlpha = clamp(v('fo') / 100 * p * pl, 0, 1); A.fillStyle = v('fill'); A.fillRect(0, 0, A.canvas.width, A.canvas.height); A.restore();
  if (v('ow') > 0) { const U = fxEdgeCanvas(T, v('oc'), v('ow') * 3); A.save(); A.globalAlpha = p; A.drawImage(U.canvas, 0, 0); A.restore(); }
});
fxAdd('Product Highlight', 'holedim', 'Dim Everything Except This', [nN('dim', 'Darkness', 0, 100, 1, 70, '%'), nC('col', 'Dim colour', '#000000'), nN('soft', 'Edge softness', 0, 60, 1, 6), ...hlTime], (A, v, e) => {
  const p = hlP(e, v), T = fxCopy(A, 'fxt'), W = A.canvas.width, H = A.canvas.height; fxClear(A); A.fillStyle = v('col'); A.globalAlpha = v('dim') / 100 * p; A.fillRect(0, 0, W, H); A.globalAlpha = 1; A.globalCompositeOperation = 'destination-out'; if (v('soft') > 0) A.filter = 'blur(' + v('soft') * (e.s || 1) + 'px)'; A.drawImage(T.canvas, 0, 0); A.filter = 'none'; A.globalCompositeOperation = 'source-over';
});
fxAdd('Product Highlight', 'ptag', 'Price Tag', [...XY, nS('t', 'Text', '₹499'), nN('fs', 'Text size', 6, 200, 1, 46), nC('bg', 'Tag colour', '#ef4444'), nC('tc', 'Text colour', '#ffffff'), nN('rot', 'Tilt', -45, 45, 1, -8, '°'), ...hlTime], (A, v, e) => {
  const b = trBox(e), p = hlP(e, v), [cx, cy] = hlPt(b, v('x'), v('y')), s = e.s || 1, fs = v('fs') * s; A.save(); A.translate(cx, cy); A.rotate(v('rot') * D2R); const z = Math.max(0.001, hlPop(p)); A.scale(z, z); A.globalAlpha = Math.min(1, p * 3);
  A.font = '900 ' + fs + 'px sans-serif'; const w = A.measureText(v('t')).width + fs * 0.9, h = fs * 1.5; A.fillStyle = v('bg'); A.shadowColor = 'rgba(0,0,0,.4)'; A.shadowBlur = 10 * s; A.beginPath(); A.moveTo(-w / 2 - h * 0.45, 0); A.lineTo(-w / 2, -h / 2); A.lineTo(w / 2, -h / 2); A.lineTo(w / 2, h / 2); A.lineTo(-w / 2, h / 2); A.closePath(); A.fill();
  A.shadowBlur = 0; A.fillStyle = '#ffffff'; A.beginPath(); A.arc(-w / 2 - h * 0.05, 0, h * 0.1, 0, 7); A.fill(); A.fillStyle = v('tc'); A.textAlign = 'center'; A.textBaseline = 'middle'; A.fillText(v('t'), 0, fs * 0.05); A.restore();
});
fxAdd('Product Highlight', 'burst', 'Badge Burst (NEW / SALE)', [...XY, nS('t', 'Text', 'NEW'), nN('size', 'Size', 4, 80, 1, 22, '%'), nC('bg', 'Badge colour', '#f59e0b'), nC('tc', 'Text colour', '#ffffff'), nN('pts', 'Spikes', 6, 30, 1, 16), nN('spin', 'Rotate speed', -3, 3, 0.1, 0.4), ...hlTime], (A, v, e) => {
  const b = trBox(e), p = hlP(e, v), [cx, cy] = hlPt(b, v('x'), v('y')), R = Math.min(b.bw, b.bh) * v('size') / 100, n = Math.round(v('pts')), s = e.s || 1; A.save(); A.translate(cx, cy); const z = Math.max(0.001, hlPop(p)); A.scale(z, z); A.globalAlpha = Math.min(1, p * 3);
  A.shadowColor = 'rgba(0,0,0,.4)'; A.shadowBlur = 10 * s; A.fillStyle = v('bg'); A.save(); A.rotate(hlT(e) * v('spin')); A.beginPath(); for (let i = 0; i < n * 2; i++) { const a = i / (n * 2) * Math.PI * 2, r = i % 2 ? R * 0.82 : R; A.lineTo(Math.cos(a) * r, Math.sin(a) * r); } A.closePath(); A.fill(); A.restore();
  A.shadowBlur = 0; A.fillStyle = v('tc'); A.font = '900 ' + R * 0.5 + 'px sans-serif'; A.textAlign = 'center'; A.textBaseline = 'middle'; A.fillText(v('t'), 0, R * 0.03); A.restore();
});
fxAdd('Product Highlight', 'scan', 'Scan Line', [nN('sp', 'Speed', 0.1, 4, 0.05, 0.7), nN('wd', 'Line width', 1, 40, 1, 6), nC('col', 'Colour', '#22d3ee'), nN('glow', 'Glow', 0, 80, 1, 24), nT('vert', 'Vertical', 0), nT('clip', 'Only on the layer', 1)], (A, v, e) => {
  const b = trBox(e), ph = (hlT(e) * v('sp')) % 1, s = e.s || 1; A.save(); if (v('clip')) A.globalCompositeOperation = 'source-atop'; A.strokeStyle = v('col'); A.lineWidth = v('wd') * s; A.shadowColor = v('col'); A.shadowBlur = v('glow') * s; A.beginPath();
  if (v('vert')) { const x = b.bx + b.bw * ph; A.moveTo(x, b.by); A.lineTo(x, b.by + b.bh); } else { const y = b.by + b.bh * ph; A.moveTo(b.bx, y); A.lineTo(b.bx + b.bw, y); } A.stroke(); A.restore();
});
fxAdd('Product Highlight', 'float', 'Float + Shadow', [nN('amp', 'Height', 0, 100, 1, 18), nN('sp', 'Speed', 0.1, 5, 0.1, 1), nN('tilt', 'Tilt', 0, 20, 0.5, 2, '°'), nN('sh', 'Shadow', 0, 100, 1, 50, '%')], (A, v, e) => {
  const b = trBox(e), s = e.s || 1, ph = Math.sin(hlT(e) * v('sp') * 2), T = fxCopy(A, 'fxt'); fxClear(A);
  if (v('sh') > 0) { A.save(); A.globalAlpha = v('sh') / 100 * (0.55 - 0.25 * ph); A.fillStyle = '#000'; A.filter = 'blur(' + 12 * s + 'px)'; A.beginPath(); A.ellipse(b.bx + b.bw / 2, b.by + b.bh + 10 * s, b.bw * (0.32 - 0.05 * ph), b.bh * 0.04, 0, 0, 7); A.fill(); A.restore(); }
  A.save(); A.translate(b.bx + b.bw / 2, b.by + b.bh / 2); A.rotate(Math.sin(hlT(e) * v('sp') * 1.3) * v('tilt') * D2R); A.translate(-b.bx - b.bw / 2, -b.by - b.bh / 2 - ph * v('amp') * s); A.drawImage(T.canvas, 0, 0); A.restore();
});
fxAdd('Product Highlight', 'glowp', 'Glow Pulse', [nC('col', 'Colour', '#a78bfa'), nN('size', 'Glow size', 2, 120, 1, 30), nN('sp', 'Pulse speed', 0, 6, 0.1, 1.5), nN('int', 'Intensity', 0, 100, 1, 80, '%')], (A, v, e) => {
  const T = fxCopy(A, 'fxt'), s = e.s || 1, k = 0.55 + 0.45 * Math.sin(hlT(e) * v('sp') * 6.283); fxClear(A); A.save(); A.shadowColor = v('col'); A.shadowBlur = v('size') * s * (0.6 + 0.8 * k);
  for (let i = 0; i < 2; i++) { A.globalAlpha = v('int') / 100 * (0.5 + 0.5 * k); A.drawImage(T.canvas, 0, 0); } A.restore(); A.drawImage(T.canvas, 0, 0);
});
// Map & Diagram
fxAdd('Map & Diagram', 'dashline', 'Dashed Line Draw', [nN('x', 'Start X', -50, 150, 1, 20, '%'), nN('y', 'Start Y', -50, 150, 1, 70, '%'), nN('x2', 'End X', -50, 150, 1, 80, '%'), nN('y2', 'End Y', -50, 150, 1, 30, '%'), nN('bend', 'Curve', -100, 100, 1, 30, '%'), nN('wd', 'Line width', 1, 30, 1, 5), nC('col', 'Colour', '#22d3ee'), nN('dash', 'Dash length', 0, 60, 1, 14), nN('gap', 'Gap', 0, 60, 1, 10), nN('glow', 'Glow', 0, 60, 1, 14), nT('arr', 'Arrow head', 0), nT('cap', 'Draw once and stay', 1), ...hlTime], (A, v, e) => {
  const b = trBox(e), p = hlP(e, v), [x1, y1] = hlPt(b, v('x'), v('y')), [x2, y2] = hlPt(b, v('x2'), v('y2')), s = e.s || 1, bend = Math.hypot(x2 - x1, y2 - y1) * v('bend') / 100;
  A.save(); A.strokeStyle = v('col'); A.fillStyle = v('col'); A.lineWidth = v('wd') * s; A.lineCap = 'round'; A.shadowColor = v('col'); A.shadowBlur = v('glow') * s; if (v('dash') > 0) A.setLineDash([v('dash') * s, Math.max(1, v('gap')) * s]);
  A.beginPath(); const N = 48; for (let i = 0; i <= N * p; i++) { const [px, py] = hlBez(x1, y1, x2, y2, bend, i / N); if (i) A.lineTo(px, py); else A.moveTo(px, py); } const [ex, ey] = hlBez(x1, y1, x2, y2, bend, p); A.lineTo(ex, ey); A.stroke(); A.setLineDash([]);
  if (v('arr') && p > 0.02) { const [qx, qy] = hlBez(x1, y1, x2, y2, bend, Math.max(0, p - 0.03)), a = Math.atan2(ey - qy, ex - qx), L = v('wd') * s * 3.2; A.translate(ex, ey); A.rotate(a); A.beginPath(); A.moveTo(L, 0); A.lineTo(-L * 0.6, -L * 0.7); A.lineTo(-L * 0.6, L * 0.7); A.closePath(); A.fill(); }
  A.restore();
});
fxAdd('Map & Diagram', 'nodepop', 'Glow Circle Pop (icon node)', [nC('glow', 'Glow colour', '#22d3ee'), nC('bg', 'Circle colour', '#ffffff'), nN('ring', 'Circle size', 60, 200, 1, 130, '%'), nN('gs', 'Glow size', 0, 80, 1, 24), nM('from', 'Comes from', ['Pop in place', 'Top', 'Bottom', 'Left', 'Right'], 0), ...hlTime], (A, v, e) => {
  const b = trBox(e), p = hlP(e, v), T = fxCopy(A, 'fxt'), s = e.s || 1, cx = b.bx + b.bw / 2, cy = b.by + b.bh / 2, R = Math.max(b.bw, b.bh) / 2 * v('ring') / 100, fr = Math.round(v('from')), z = Math.max(0.001, hlPop(p)), off = (1 - p) * Math.max(b.bw, b.bh) * 3, dx = fr === 3 ? -off : fr === 4 ? off : 0, dy = fr === 1 ? -off : fr === 2 ? off : 0;
  fxClear(A); A.save(); A.translate(cx + dx, cy + dy); A.scale(z, z); A.globalAlpha = Math.min(1, p * 4); A.shadowColor = v('glow'); A.shadowBlur = v('gs') * s; A.fillStyle = v('bg'); A.beginPath(); A.arc(0, 0, R, 0, 7); A.fill(); A.shadowBlur = 0; A.translate(-cx, -cy); A.drawImage(T.canvas, 0, 0); A.restore();
});
fxAdd('Map & Diagram', 'ripple', 'Location Ping', [...XY, nN('size', 'Size', 2, 60, 1, 14, '%'), nC('col', 'Colour', '#ef4444'), nN('sp', 'Speed', 0.1, 4, 0.1, 0.9), nN('n', 'Waves', 1, 5, 1, 3)], (A, v, e) => {
  const b = trBox(e), [cx, cy] = hlPt(b, v('x'), v('y')), R = Math.min(b.bw, b.bh) * v('size') / 100, s = e.s || 1, n = Math.round(v('n')); A.save(); A.fillStyle = A.strokeStyle = v('col');
  for (let i = 0; i < n; i++) { const ph = (hlT(e) * v('sp') + i / n) % 1; A.globalAlpha = (1 - ph) * 0.8; A.lineWidth = 4 * s; A.beginPath(); A.arc(cx, cy, R * ph, 0, 7); A.stroke(); }
  A.globalAlpha = 1; A.beginPath(); A.arc(cx, cy, R * 0.16, 0, 7); A.fill(); A.restore();
});
// Ken Burns (slow zoom / pan on a picture)
fxAdd('Move/Transform', 'kenburns', 'Slow Zoom / Pan (Ken Burns)', [nN('z0', 'Zoom start', 50, 300, 1, 100, '%'), nN('z1', 'Zoom end', 50, 300, 1, 125, '%'), nN('px0', 'Pan X start', -50, 50, 1, 0, '%'), nN('px1', 'Pan X end', -50, 50, 1, 0, '%'), nN('py0', 'Pan Y start', -50, 50, 1, 0, '%'), nN('py1', 'Pan Y end', -50, 50, 1, 0, '%'), nT('clip', 'Keep inside the picture frame', 1)], (A, v, e) => {
  const o = e.o, b = trBox(e), len = o ? Math.max(0.1, endOf(o) - o.t0) : 3, u = clamp(hlT(e) / len, 0, 1), L = (a, c) => a + (c - a) * u, z = L(v('z0'), v('z1')) / 100, T = fxCopy(A, 'fxt'); fxClear(A); A.save();
  if (v('clip')) { A.beginPath(); A.rect(b.bx, b.by, b.bw, b.bh); A.clip(); } A.translate(b.bx + b.bw / 2 + b.bw * L(v('px0'), v('px1')) / 100, b.by + b.bh / 2 + b.bh * L(v('py0'), v('py1')) / 100); A.scale(z, z); A.translate(-b.bx - b.bw / 2, -b.by - b.bh / 2); A.drawImage(T.canvas, 0, 0); A.restore();
});

/* ---- region (drawn with the finger) shared by Head Bob and Sway Part: e.reg = {pts:[[x,y]..] 0..1 inside the layer box, pin:[x,y]} ---- */
function regMask(e, softPct) {
  const R = e.reg, N = 64, key = JSON.stringify(R.pts) + '|' + softPct; if (e._rm && e._rm.key === key) return e._rm;
  const c = document.createElement('canvas'); c.width = c.height = N; const g = c.getContext('2d'); g.filter = 'blur(' + (softPct / 100 * N * 0.5) + 'px)'; g.fillStyle = '#fff'; g.beginPath();
  R.pts.forEach((p, k) => k ? g.lineTo(p[0] * N, p[1] * N) : g.moveTo(p[0] * N, p[1] * N)); g.closePath(); g.fill();
  const d = g.getImageData(0, 0, N, N).data, a = new Float32Array(N * N); for (let i = 0; i < N * N; i++) a[i] = d[i * 4 + 3] / 255;
  return (e._rm = { key, N, a, at(u, w) { if (u < 0 || u > 1 || w < 0 || w > 1) return 0; const fx = clamp(u * N - 0.5, 0, N - 1), fy = clamp(w * N - 0.5, 0, N - 1), ix = Math.min(N - 2, Math.floor(fx)), iy = Math.min(N - 2, Math.floor(fy)), tx = fx - ix, ty = fy - iy, q = iy * N + ix; return (a[q] * (1 - tx) + a[q + 1] * tx) * (1 - ty) + (a[q + N] * (1 - tx) + a[q + N + 1] * tx) * ty; } });
}
// move pixels inside the drawn region by fn(cx,cy,weight)->[dx,dy]; pixels outside stay (inverse sampling, no holes)
/* GPU mesh warp: one draw call, smooth (bilinear) -> no pixel blocks, no lag. Falls back to small cells if WebGL is missing */
let _gw;
function glWarpInit() {
  if (_gw !== undefined) return _gw;
  try {
    const c = document.createElement('canvas'), gl = c.getContext('webgl', { alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false }); if (!gl) throw 0;
    const sh = (t, src) => { const x = gl.createShader(t); gl.shaderSource(x, src); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw 0; return x; };
    const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, 'attribute vec2 a;attribute vec2 u;uniform vec2 S;varying vec2 v;void main(){gl_Position=vec4(a.x/S.x*2.0-1.0,1.0-a.y/S.y*2.0,0.0,1.0);v=u;}')); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, 'precision mediump float;uniform sampler2D t;varying vec2 v;void main(){gl_FragColor=texture2D(t,v);}')); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw 0;
    gl.useProgram(p); const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]].forEach(q => gl.texParameteri(gl.TEXTURE_2D, q[0], q[1]));
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); const la = gl.getAttribLocation(p, 'a'), lu = gl.getAttribLocation(p, 'u');
    gl.enableVertexAttribArray(la); gl.enableVertexAttribArray(lu); gl.vertexAttribPointer(la, 2, gl.FLOAT, false, 16, 0); gl.vertexAttribPointer(lu, 2, gl.FLOAT, false, 16, 8);
    gl.disable(gl.BLEND); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    _gw = { c, gl, p, buf, tex, su: gl.getUniformLocation(p, 'S') };
  } catch (er) { _gw = false; }
  return _gw;
}
function regWarp(A, e, b, soft, fn) {
  const R = e.reg, m = regMask(e, soft);
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; R.pts.forEach(p => { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); });
  const mg = soft / 100 * 0.5 + 0.03; x0 = clamp(x0 - mg, 0, 1); y0 = clamp(y0 - mg, 0, 1); x1 = clamp(x1 + mg, 0, 1); y1 = clamp(y1 + mg, 0, 1);
  const px0 = b.bx + x0 * b.bw, py0 = b.by + y0 * b.bh, px1 = b.bx + x1 * b.bw, py1 = b.by + y1 * b.bh, W = A.canvas.width, H = A.canvas.height;
  const G = glWarpInit();
  if (G) {
    const gl = G.gl; if (G.c.width !== W || G.c.height !== H) { G.c.width = W; G.c.height = H; }
    gl.viewport(0, 0, W, H); gl.uniform2f(G.su, W, H); gl.bindTexture(gl.TEXTURE_2D, G.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, A.canvas);
    const NX = 36, NY = 36, vx = new Float32Array((NX + 1) * (NY + 1) * 4), mw = px1 - px0, mh = py1 - py0;
    for (let j = 0; j <= NY; j++) for (let i = 0; i <= NX; i++) {
      const X = px0 + mw * i / NX, Y = py0 + mh * j / NY, wt = m.at((X - b.bx) / b.bw, (Y - b.by) / b.bh), d = wt > 0.003 ? fn(X, Y, wt) : [0, 0], k = (j * (NX + 1) + i) * 4;
      vx[k] = X; vx[k + 1] = Y; vx[k + 2] = (X - d[0]) / W; vx[k + 3] = (Y - d[1]) / H;
    }
    const tri = new Float32Array(NX * NY * 6 * 4 + 24); let n = 0;
    const put = (a, c2) => { for (let q = 0; q < 4; q++) tri[n++] = a[q]; };
    const full = [[0, 0, 0, 0], [W, 0, 1, 0], [0, H, 0, 1], [W, 0, 1, 0], [W, H, 1, 1], [0, H, 0, 1]]; full.forEach(f => put(f));
    const V = (i, j) => { const k = (j * (NX + 1) + i) * 4; return [vx[k], vx[k + 1], vx[k + 2], vx[k + 3]]; };
    for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) { const a = V(i, j), c2 = V(i + 1, j), d = V(i, j + 1), f = V(i + 1, j + 1); put(a); put(c2); put(d); put(c2); put(f); put(d); }
    gl.bufferData(gl.ARRAY_BUFFER, tri, gl.DYNAMIC_DRAW); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.TRIANGLES, 0, n / 4);
    A.setTransform(1, 0, 0, 1, 0, 0); A.globalCompositeOperation = 'copy'; A.globalAlpha = 1; A.drawImage(G.c, 0, 0); A.globalCompositeOperation = 'source-over';
    return;
  }
  const T = fxCopy(A, 'fxt'), cell = Math.max(3, Math.round(Math.max(px1 - px0, py1 - py0) / 40));
  for (let ty = py0; ty < py1; ty += cell) for (let tx = px0; tx < px1; tx += cell) {
    const cx = tx + cell / 2, cy = ty + cell / 2, wt = m.at((cx - b.bx) / b.bw, (cy - b.by) / b.bh); if (wt < 0.01) continue;
    const d = fn(cx, cy, wt); A.clearRect(tx, ty, cell + 1, cell + 1); A.drawImage(T.canvas, tx - d[0], ty - d[1], cell + 1, cell + 1, tx, ty, cell + 1, cell + 1);
  }
}
const REGP = [nN('soft', 'Region edge softness', 0, 60, 1, 12, '%')];
/* Head Bob: the drawn part (or the top of the picture) sways / nods / shakes like a living head. Pin = the neck / pivot */
fxAdd('Move/Transform', 'headbob', 'Head Bob (living sway)', [nM('style', 'Style', ['Natural', 'Sway', 'Nod (yes)', 'Shake (no)', 'Bounce (whole)'], 0), nN('sp', 'Speed', 0.1, 8, 0.1, 0.7), nN('amt', 'Strength', 0, 300, 1, 100, '%'), nN('tilt', 'Tilt', 0, 25, 0.1, 3, '°'), nN('shift', 'Side move', 0, 15, 0.1, 1.5, '%'), nN('nod', 'Up / down', 0, 15, 0.1, 1.2, '%'), nN('zm', 'Zoom pulse', 0, 15, 0.1, 1, '%'), nN('piv', 'Body stays at (from top)', 10, 100, 1, 88, '%'), nT('fill', 'Hide edge gaps (slight zoom)', 1)].concat(REGP), (A, v, e) => {
  if (e.e && e.e._ed) return;
  const b = trBox(e), ph = 2 * Math.PI * hlT(e) * v('sp'), k = v('amt') / 100, st = v('style'), N = 44, R = e.e && e.e.reg && e.e.reg.pts && e.e.reg.pts.length > 2 ? e.e.reg : null;
  let sx, sy, tl, zz;
  if (st === 1) { sx = Math.sin(ph); sy = 0; tl = Math.sin(ph); zz = 0; }
  else if (st === 2) { sx = 0.15 * Math.sin(ph * 0.5); sy = Math.sin(ph); tl = 0.2 * Math.sin(ph * 0.5); zz = 0.4 * Math.sin(ph); }
  else if (st === 3) { sx = Math.sin(ph); sy = 0; tl = 0.35 * Math.sin(ph); zz = 0; }
  else if (st === 4) { sx = 0; sy = Math.abs(Math.sin(ph / 2)) * 2 - 1; tl = 0; zz = sy; }
  else { sx = (Math.sin(ph) + 0.45 * Math.sin(ph * 1.73 + 1.3)) / 1.45; sy = (Math.sin(ph * 1.31 + 0.8) + 0.4 * Math.sin(ph * 2.2)) / 1.4; tl = (Math.sin(ph + 0.6) + 0.4 * Math.sin(ph * 1.5 + 2)) / 1.4; zz = 0.5 * Math.sin(ph * 0.9 + 2.1); }
  const th = tl * v('tilt') * k * Math.PI / 180, dx0 = sx * v('shift') / 100 * b.bw * k, dy0 = sy * v('nod') / 100 * b.bh * k, z = 1 + zz * v('zm') / 100 * k;
  if (R) { // only the drawn part moves, around the pin point
    let pn = R.pin; if (!pn) { let mx = 0, my = 0; R.pts.forEach(p => { mx += p[0]; my = Math.max(my, p[1]); }); pn = [mx / R.pts.length, my]; }
    const pxp = b.bx + pn[0] * b.bw, pyp = b.by + pn[1] * b.bh, cs = Math.cos(th), sn = Math.sin(th);
    regWarp(A, e.e, b, v('soft'), (cx, cy, wt) => { const rx = cx - pxp, ry = cy - pyp, fx = pxp + z * (rx * cs - ry * sn) + dx0, fy = pyp + z * (rx * sn + ry * cs) + dy0; return [(fx - cx) * wt, (fy - cy) * wt]; });
    return;
  }
  const T = fxCopy(A, 'fxt'), pv = b.by + b.bh * v('piv') / 100, W = A.canvas.width, H = A.canvas.height, y0 = Math.max(0, Math.floor(b.by)), y1 = Math.min(H, Math.ceil(b.by + b.bh));
  fxClear(A); const sh = Math.max(2, Math.ceil((y1 - y0) / N)), cx = b.bx + b.bw / 2;
  if (y0 > 0) A.drawImage(T.canvas, 0, 0, W, y0, 0, 0, W, y0);
  if (y1 < H) A.drawImage(T.canvas, 0, y1, W, H - y1, 0, y1, W, H - y1);
  A.save(); if (v('fill')) { const mx = Math.abs(dx0) + Math.abs(th) * (pv - b.by) + Math.abs(dy0) * 0.5, sc = 1 + 2 * mx / Math.max(1, b.bw) + Math.abs(z - 1); A.translate(cx, pv); A.scale(sc, sc); A.translate(-cx, -pv); }
  for (let y = y0; y < y1; y += sh) {
    const hh = Math.min(sh, y1 - y), f = clamp((pv - (y + hh / 2)) / Math.max(1, pv - b.by), 0, 1), w = st === 4 ? 1 : f * f * (3 - 2 * f);
    const dx = (dx0 + th * (pv - (y + hh / 2))) * w, dy = dy0 * w + (y + hh / 2 - pv) * (z - 1) * w, zw = 1 + (z - 1) * w;
    A.drawImage(T.canvas, 0, y, W, hh, cx - (cx) * zw + dx, y + dy, W * zw, hh * zw + 1);
  }
  A.restore();
});
FXD.headbob.reg = 1;
/* Sway Part: draw a region (skirt, hair, cape, scarf) + a pin → it waves in the wind, more the farther from the pin */
fxAdd('Move/Transform', 'sway', 'Sway Part (wind wave)', [nN('sp', 'Speed', 0.1, 8, 0.1, 0.8), nN('amt', 'Strength', 0, 300, 1, 100, '%'), nN('wave', 'Wave size (waves)', 0.2, 4, 0.1, 1.2), nN('dir', 'Wind direction', -180, 180, 1, 0, '°'), nN('rnd', 'Randomness', 0, 100, 1, 30, '%'), nN('ramp', 'Stiff near pin', 0, 100, 1, 50, '%')].concat(REGP), (A, v, e) => {
  const R = e.e && e.e.reg; if (!R || !R.pts || R.pts.length < 3 || (e.e && e.e._ed)) return;
  const b = trBox(e), t = hlT(e), pn = R.pin || [R.pts.reduce((s2, p) => s2 + p[0], 0) / R.pts.length, Math.min(...R.pts.map(p => p[1]))], pxp = b.bx + pn[0] * b.bw, pyp = b.by + pn[1] * b.bh;
  let Rm = 1; R.pts.forEach(p => { Rm = Math.max(Rm, Math.hypot(b.bx + p[0] * b.bw - pxp, b.by + p[1] * b.bh - pyp)); });
  const amp = v('amt') / 100 * Rm * 0.22, a = v('dir') * Math.PI / 180, ux = Math.cos(a), uy = Math.sin(a), rnd = v('rnd') / 100, wv = v('wave') * 2 * Math.PI, ph0 = 2 * Math.PI * v('sp') * t, pw = 0.6 + v('ramp') / 100 * 1.4;
  regWarp(A, e.e, b, v('soft'), (cx, cy, wt) => {
    const d = Math.min(1.3, Math.hypot(cx - pxp, cy - pyp) / Rm), k = Math.pow(d, pw), ph = ph0 - d * wv;
    const sg = Math.sin(ph) + rnd * 0.55 * Math.sin(ph * 1.9 + 1.7 + d * 3) + rnd * 0.3 * Math.sin(ph * 0.43 + 0.6), sp = 0.3 * Math.cos(ph * 0.8 + d * 2);
    return [(ux * sg - uy * sp) * amp * k * wt, (uy * sg + ux * sp) * amp * k * wt];
  });
});
FXD.sway.reg = 1;
/* ================= Documentary pack: Archive & Film + Map/Diagram extras ================= */
FXFOLD.push('Archive & Film');
const hsh = (i, k) => { const x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return x - Math.floor(x); };
const wrap1 = x => x - Math.floor(x);
const ovalPts = () => { const p = []; for (let i = 0; i < 24; i++) { const a = i / 24 * 6.2832; p.push([0.5 + 0.22 * Math.cos(a), 0.5 + 0.4 * Math.sin(a)]); } return p; };
function regPts(e) { const R = e.e && e.e.reg; return R && R.pts && R.pts.length > 2 ? R.pts : ovalPts(); }
function regCanvas(e, soft) { // soft mask of the drawn part, 128x128 in layer-box units (cached)
  const pts = regPts(e), key = JSON.stringify(pts) + '|' + soft, host = e.e || e; if (host._rc && host._rc.key === key) return host._rc.c;
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'); g.filter = 'blur(' + (soft / 100 * 64 * 0.5) + 'px)'; g.fillStyle = '#fff'; g.beginPath();
  pts.forEach((p, k) => k ? g.lineTo(p[0] * 128, p[1] * 128) : g.moveTo(p[0] * 128, p[1] * 128)); g.closePath(); g.fill(); host._rc = { key, c }; return c;
}
function boxClip(A, b) { A.beginPath(); A.rect(b.bx, b.by, b.bw, b.bh); A.clip(); }
function drawPin(A, x, y, r, col) {
  A.save(); A.fillStyle = col; A.shadowColor = 'rgba(0,0,0,.45)'; A.shadowBlur = r * 0.6; const cy = y - r * 1.8; A.beginPath(); A.moveTo(x, y); A.arc(x, cy, r, Math.PI / 2 + 0.95, Math.PI * 2.5 - 0.95, false); A.closePath(); A.fill();
  A.shadowBlur = 0; A.fillStyle = '#ffffff'; A.beginPath(); A.arc(x, cy, r * 0.38, 0, 7); A.fill(); A.restore();
}
function nameTag(A, txt, x, y, fs, col) {
  if (!txt) return; A.save(); A.font = '800 ' + fs + 'px sans-serif'; A.textAlign = 'center'; A.textBaseline = 'middle'; const w = A.measureText(txt).width + fs * 0.9, h = fs * 1.5;
  A.fillStyle = 'rgba(10,10,20,.78)'; A.beginPath(); if (A.roundRect) A.roundRect(x - w / 2, y - h / 2, w, h, h / 2); else A.rect(x - w / 2, y - h / 2, w, h); A.fill(); A.fillStyle = col || '#fff'; A.fillText(txt, x, y + fs * 0.04); A.restore();
}
function smoothPath(A, P, close) { // quadratic smoothing through polygon points
  const n = P.length; if (n < 3) return; A.moveTo((P[0][0] + P[n - 1][0]) / 2, (P[0][1] + P[n - 1][1]) / 2);
  for (let i = 0; i < n; i++) { const a = P[i], b2 = P[(i + 1) % n]; A.quadraticCurveTo(a[0], a[1], (a[0] + b2[0]) / 2, (a[1] + b2[1]) / 2); } if (close) A.closePath();
}

/* ---- 1. 2.5D Parallax ---- */
fxAdd('Move/Transform', 'parallax', '2.5D Parallax (depth)', [nM('path', 'Camera path', ['Left ↔ Right', 'Up ↔ Down', 'Circle', 'Push in'], 0), nN('sp', 'Speed', 0.05, 3, 0.05, 0.35), nN('amt', 'Camera move', 0, 20, 0.1, 5, '%'), nN('fg', 'Subject depth', 0, 300, 1, 100, '%'), nN('bg', 'Background depth', 0, 300, 1, 35, '%'), nN('zm', 'Extra zoom', 0, 30, 0.5, 4, '%'), nN('soft', 'Subject edge softness', 0, 60, 1, 10, '%')], (A, v, e) => {
  if (e.e && e.e._ed) return;
  const b = trBox(e), ph = 2 * Math.PI * hlT(e) * v('sp'), k = v('amt') / 100, pa = Math.round(v('path')), fg = v('fg') / 100, bg = v('bg') / 100, cx = b.bx + b.bw / 2, cy = b.by + b.bh / 2;
  let ux = 0, uy = 0, push = 0; if (pa === 0) ux = Math.sin(ph); else if (pa === 1) uy = Math.sin(ph); else if (pa === 2) { ux = Math.cos(ph); uy = Math.sin(ph); } else push = Math.sin(ph / 2) * 0.5 + 0.5;
  const sB = 1 + v('zm') / 100 + 2 * k * Math.max(fg, bg, 0.2), sF = sB + k * (fg - bg) * 0.5 + (pa === 3 ? push * k * fg * 1.5 : 0), sG = sB + (pa === 3 ? push * k * bg * 1.5 : 0);
  const tf = (g, d, sc) => { g.translate(cx - ux * k * b.bw * d, cy - uy * k * b.bh * d); g.scale(sc, sc); g.translate(-cx, -cy); };
  const T = fxCopy(A, 'fxt'), U = scratch('fxu', A.canvas), M = scratch('fxw', A.canvas); fxClear(A); fxClear(U); fxClear(M);
  A.save(); boxClip(A, b); tf(A, bg, sG); A.drawImage(T.canvas, 0, 0); A.restore();
  U.save(); tf(U, fg, sF); U.drawImage(T.canvas, 0, 0); U.restore();
  M.save(); tf(M, fg, sF); M.drawImage(regCanvas(e, v('soft')), b.bx, b.by, b.bw, b.bh); M.restore();
  U.globalCompositeOperation = 'destination-in'; U.drawImage(M.canvas, 0, 0); U.globalCompositeOperation = 'source-over';
  A.save(); boxClip(A, b); A.drawImage(U.canvas, 0, 0); A.restore();
});
FXD.parallax.reg = 1;

/* ---- 2. Old film / archive look ---- */
const _gr = [];
function grainTile(i) { if (_gr[i]) return _gr[i]; const c = document.createElement('canvas'); c.width = c.height = 192; const g = c.getContext('2d'), im = g.createImageData(192, 192), r = fxRand(77 + i * 13); for (let k = 0; k < 192 * 192; k++) { const n = r() * 255; im.data[k * 4] = im.data[k * 4 + 1] = im.data[k * 4 + 2] = n; im.data[k * 4 + 3] = 255; } g.putImageData(im, 0, 0); return (_gr[i] = c); }
function grainOver(A, b, amt, size, f) {
  if (amt <= 0) return; const r = fxRand(f * 7 + 1), pat = A.createPattern(grainTile(f % 6), 'repeat'); A.save(); A.globalCompositeOperation = 'source-atop'; A.globalAlpha = amt; A.translate(b.bx - r() * 192 * size, b.by - r() * 192 * size); A.scale(size, size); A.fillStyle = pat; A.fillRect(0, 0, b.bw / size + 384, b.bh / size + 384); A.restore();
}
fxAdd('Archive & Film', 'oldfilm', 'Old Film / Archive Look', [nM('look', 'Look', ['Sepia', 'Black & white', 'Faded colour', 'Colour'], 0), nN('grain', 'Film grain', 0, 100, 1, 30, '%'), nN('scr', 'Scratches', 0, 100, 1, 40, '%'), nN('dust', 'Dust & hair', 0, 100, 1, 40, '%'), nN('flk', 'Flicker', 0, 100, 1, 30, '%'), nN('jit', 'Gate shake', 0, 100, 1, 25, '%'), nN('vig', 'Dark corners', 0, 100, 1, 45, '%'), nN('rate', 'Film speed (fps)', 6, 24, 1, 16)], (A, v, e) => {
  const b = trBox(e), s = e.s || 1, f = Math.floor(hlT(e) * v('rate')), T = fxCopy(A, 'fxt'), cx = b.bx + b.bw / 2, cy = b.by + b.bh / 2, j = v('jit') / 100;
  const css = ['sepia(0.9) contrast(1.15) brightness(0.96)', 'grayscale(1) contrast(1.2) brightness(0.98)', 'sepia(0.35) saturate(0.6) contrast(0.9) brightness(1.05)', 'contrast(1.1) saturate(0.9)'][Math.round(v('look'))];
  const dx = ((hsh(f, 1) - 0.5) * 4 + Math.sin(f * 0.37) * 1.5) * j * s, dy = ((hsh(f, 2) - 0.5) * 3) * j * s, sc = 1 + 0.012 * (0.4 + j);
  fxClear(A); A.save(); boxClip(A, b); A.filter = css; A.translate(cx + dx, cy + dy); A.scale(sc, sc); A.translate(-cx, -cy); A.drawImage(T.canvas, 0, 0); A.restore(); A.filter = 'none';
  const vg = v('vig') / 100; if (vg > 0) { A.save(); A.globalCompositeOperation = 'source-atop'; const R = Math.hypot(b.bw, b.bh) / 2, gr = A.createRadialGradient(cx, cy, R * 0.35, cx, cy, R); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(10,5,0,' + vg * 0.85 + ')'); A.fillStyle = gr; A.fillRect(b.bx, b.by, b.bw, b.bh); A.restore(); }
  grainOver(A, b, v('grain') / 100 * 0.55, Math.max(1, s * 1.1), f);
  const r = fxRand(f * 53 + 9), sc2 = v('scr') / 100, du = v('dust') / 100; A.save(); A.globalCompositeOperation = 'source-atop'; boxClip(A, b);
  if (r() < sc2 * 0.9) { const n = 1 + Math.floor(r() * 3 * sc2); for (let i = 0; i < n; i++) { const x = b.bx + r() * b.bw, y0 = b.by + r() * b.bh * 0.5, y1 = y0 + b.bh * (0.3 + r() * 0.7); A.globalAlpha = 0.25 + r() * 0.4; A.strokeStyle = r() < 0.7 ? '#fff' : '#000'; A.lineWidth = (0.6 + r() * 1.4) * s; A.beginPath(); A.moveTo(x, y0); A.lineTo(x + (r() - 0.5) * 4 * s, y1); A.stroke(); } }
  const nd = Math.round(du * 14); for (let i = 0; i < nd; i++) { A.globalAlpha = 0.3 + r() * 0.5; A.fillStyle = r() < 0.5 ? '#fff' : '#120c06'; A.beginPath(); A.arc(b.bx + r() * b.bw, b.by + r() * b.bh, (0.5 + r() * 2.2) * s, 0, 7); A.fill(); }
  if (du > 0 && r() < du * 0.5) { A.globalAlpha = 0.55; A.strokeStyle = '#120c06'; A.lineWidth = 0.9 * s; const x = b.bx + r() * b.bw, y = b.by + r() * b.bh; A.beginPath(); A.moveTo(x, y); A.quadraticCurveTo(x + (r() - 0.5) * 30 * s, y + r() * 14 * s, x + (r() - 0.5) * 40 * s, y + (r() - 0.2) * 30 * s); A.stroke(); }
  const fl = (hsh(f, 3) - 0.5) * 2 * v('flk') / 100; A.globalAlpha = Math.abs(fl) * (fl > 0 ? 0.2 : 0.3); A.fillStyle = fl > 0 ? '#fff' : '#000'; A.fillRect(b.bx, b.by, b.bw, b.bh); A.restore();
});

/* ---- 3. Burnt / torn paper edge ---- */
function ragPts(b, dep, rg, seed, inset) {
  const pts = [], per = 2 * (b.bw + b.bh), n = Math.max(80, Math.min(260, Math.round(per / 9))), ph = [hsh(seed, 1) * 6, hsh(seed, 2) * 6, hsh(seed, 3) * 6];
  for (let i = 0; i < n; i++) {
    const u = i / n, d = u * per; let x, y, nx, ny;
    if (d < b.bw) { x = b.bx + d; y = b.by; nx = 0; ny = 1; } else if (d < b.bw + b.bh) { x = b.bx + b.bw; y = b.by + d - b.bw; nx = -1; ny = 0; } else if (d < 2 * b.bw + b.bh) { x = b.bx + b.bw - (d - b.bw - b.bh); y = b.by + b.bh; nx = 0; ny = -1; } else { x = b.bx; y = b.by + b.bh - (d - 2 * b.bw - b.bh); nx = 1; ny = 0; }
    const w = 0.5 + 0.5 * (0.5 * Math.sin(u * 40 + ph[0]) + 0.3 * Math.sin(u * 97 + ph[1]) + 0.2 * Math.sin(u * 211 + ph[2])), m = (1 - rg) * 0.5 + rg * (0.6 * w + 0.4 * hsh(i, seed)), k = inset + dep * m;
    pts.push([x + nx * k, y + ny * k]);
  }
  return pts;
}
fxAdd('Archive & Film', 'burnt', 'Burnt / Torn Paper Edge', [nM('st', 'Style', ['Torn paper (white edge)', 'Burnt (black + fire)', 'Old paper (yellow)'], 0), nN('dep', 'Edge depth', 1, 25, 0.5, 6, '%'), nN('rg', 'Roughness', 0, 100, 1, 60, '%'), nN('bw', 'Edge thickness', 0, 10, 0.1, 2.2, '%'), nN('glow', 'Fire glow', 0, 100, 1, 60, '%'), nN('seed', 'Pattern', 1, 50, 1, 7), nT('anim', 'Burn in over time', 0), ...hlTime], (A, v, e) => {
  const b = trBox(e), s = e.s || 1, T = fxCopy(A, 'fxt'), p = v('anim') ? hlP(e, v) : 1, mn = Math.min(b.bw, b.bh), dep = mn * v('dep') / 100 * p, th = mn * v('bw') / 100 * Math.min(1, p * 2), st = Math.round(v('st')), rg = v('rg') / 100, sd = Math.round(v('seed'));
  const P0 = ragPts(b, dep, rg, sd, 0), P1 = ragPts(b, dep, rg, sd, th);
  fxClear(A); A.save(); A.fillStyle = ['#f4efe4', '#1b0e06', '#d8bf86'][st];
  if (st === 1) { A.shadowColor = '#ff6a00'; A.shadowBlur = 22 * s * v('glow') / 100 * (0.75 + 0.25 * Math.sin(hlT(e) * 9)); } else { A.shadowColor = 'rgba(0,0,0,.45)'; A.shadowBlur = 8 * s; }
  A.beginPath(); P0.forEach((q, i) => i ? A.lineTo(q[0], q[1]) : A.moveTo(q[0], q[1])); A.closePath(); A.fill(); A.restore();
  A.save(); A.beginPath(); P1.forEach((q, i) => i ? A.lineTo(q[0], q[1]) : A.moveTo(q[0], q[1])); A.closePath(); A.clip(); A.drawImage(T.canvas, 0, 0);
  if (st === 1 && v('glow') > 0) { A.lineWidth = th * 0.9 + 2 * s; A.strokeStyle = 'rgba(255,110,10,' + (0.55 * v('glow') / 100) + ')'; A.stroke(); }
  A.restore();
});

/* ---- 4. Photo frame drop ---- */
fxAdd('Archive & Film', 'framedrop', 'Photo Frame Drop', [nM('st', 'Frame', ['Polaroid', 'Thin white', 'Wood', 'Gold', 'Black'], 0), nN('bd', 'Frame size', 1, 20, 0.5, 6, '%'), nN('tilt', 'Tilt', -30, 30, 0.5, -4, '°'), nN('sh', 'Shadow', 0, 100, 1, 60, '%'), nM('from', 'Drops from', ['Top', 'Left', 'Right', 'Bottom', 'Zoom in'], 0), nT('hold', 'Keep still after drop', 1), ...hlTime], (A, v, e) => {
  const b = trBox(e), s = e.s || 1, T = fxCopy(A, 'fxt'), p = hlP(e, v), q = fxBounce(p), st = Math.round(v('st')), fr = Math.round(v('from')), mn = Math.min(b.bw, b.bh), m = mn * v('bd') / 100, ex = st === 0 ? m * 2.2 : 0;
  const w = b.bw, h = b.bh, iw = w - 2 * m, ih = h - 2 * m - ex, dist = Math.max(b.bw, b.bh) * 1.3, off = (1 - q) * dist;
  const ox = fr === 1 ? -off : fr === 2 ? off : 0, oy = fr === 0 ? -off : fr === 3 ? off : 0, zs = fr === 4 ? 0.2 + 0.8 * q : 1, tl = (v('tilt') + (1 - p) * (v('tilt') >= 0 ? 10 : -10)) * D2R;
  fxClear(A); A.save(); A.translate(b.bx + w / 2 + ox, b.by + h / 2 + oy); A.rotate(tl); A.scale(zs, zs); A.globalAlpha = Math.min(1, p * 5);
  if (v('sh') > 0) { A.shadowColor = 'rgba(0,0,0,' + v('sh') / 100 * 0.6 + ')'; A.shadowBlur = 24 * s; A.shadowOffsetY = 8 * s; }
  if (st === 3) { const g = A.createLinearGradient(-w / 2, -h / 2, w / 2, h / 2); g.addColorStop(0, '#f7e08a'); g.addColorStop(0.5, '#b8862b'); g.addColorStop(1, '#f2d675'); A.fillStyle = g; } else A.fillStyle = ['#fbfaf5', '#ffffff', '#6b4423', '#c99a2e', '#111111'][st];
  A.fillRect(-w / 2, -h / 2, w, h); A.shadowColor = 'transparent'; A.shadowBlur = 0; A.shadowOffsetY = 0;
  const ar = iw / Math.max(1, ih); let sw = b.bw, sh2 = b.bw / ar; if (sh2 > b.bh) { sh2 = b.bh; sw = b.bh * ar; } A.drawImage(T.canvas, b.bx + (b.bw - sw) / 2, b.by + (b.bh - sh2) / 2, sw, sh2, -w / 2 + m, -h / 2 + m, iw, ih);
  if (st === 2 || st === 3) { A.strokeStyle = 'rgba(0,0,0,.35)'; A.lineWidth = 2 * s; A.strokeRect(-w / 2 + m, -h / 2 + m, iw, ih); }
  A.restore();
});

/* ---- 5. Dust & light leak ---- */
fxAdd('Archive & Film', 'dustleak', 'Dust & Light Leak', [nN('dust', 'Dust amount', 0, 100, 1, 50, '%'), nN('ds', 'Dust size', 0.3, 4, 0.1, 1.2), nN('dsp', 'Dust speed', 0, 100, 1, 20), nC('dc', 'Dust colour', '#fff3d6'), nN('leak', 'Light leak', 0, 100, 1, 55, '%'), nC('lc', 'Leak colour', '#ff9a3c'), nN('lsp', 'Leak speed', 0.05, 3, 0.05, 0.4), nM('lpos', 'Leak comes from', ['Left', 'Right', 'Top', 'Corner', 'Moves around'], 4)], (A, v, e) => {
  const b = trBox(e), s = e.s || 1, t = hlT(e); A.save(); boxClip(A, b); A.globalCompositeOperation = 'screen';
  const lk = v('leak') / 100; if (lk > 0) {
    const pa = Math.round(v('lpos')), ph = t * v('lsp') * 2 * Math.PI, pulse = 0.65 + 0.35 * Math.sin(ph * 1.3 + 1) * Math.sin(ph * 0.7), R = Math.max(b.bw, b.bh) * 0.75; let x, y;
    if (pa === 0) { x = b.bx; y = b.by + b.bh * (0.5 + 0.3 * Math.sin(ph)); } else if (pa === 1) { x = b.bx + b.bw; y = b.by + b.bh * (0.5 + 0.3 * Math.sin(ph)); } else if (pa === 2) { x = b.bx + b.bw * (0.5 + 0.3 * Math.sin(ph)); y = b.by; } else if (pa === 3) { x = b.bx + b.bw * 0.1; y = b.by + b.bh * 0.1; } else { x = b.bx + b.bw * (0.5 + 0.5 * Math.sin(ph * 0.6)); y = b.by + b.bh * (0.5 + 0.5 * Math.cos(ph * 0.45)); }
    const gr = A.createRadialGradient(x, y, 0, x, y, R); gr.addColorStop(0, v('lc')); gr.addColorStop(1, 'rgba(0,0,0,0)'); A.globalAlpha = clamp(lk * pulse * 0.85, 0, 1); A.fillStyle = gr; A.fillRect(b.bx, b.by, b.bw, b.bh);
  }
  const n = Math.round(v('dust') * 1.4); A.fillStyle = v('dc'); const t2 = t * v('dsp') / 100;
  for (let i = 0; i < n; i++) { const x = wrap1(hsh(i, 1) + t2 * 0.2 * (hsh(i, 3) - 0.3)), y = wrap1(hsh(i, 2) + t2 * 0.12 * (hsh(i, 4) + 0.2)); A.globalAlpha = (0.25 + 0.5 * hsh(i, 6)) * (0.6 + 0.4 * Math.sin(t * 3 + i)); A.beginPath(); A.arc(b.bx + x * b.bw, b.by + y * b.bh, (0.6 + hsh(i, 5) * 1.8) * v('ds') * s, 0, 7); A.fill(); }
  A.restore();
});

/* ---- 6. Animated map route ---- */
fxAdd('Map & Diagram', 'route', 'Map Route (line + pins + ship)', [nN('x1', 'Start X', -50, 150, 1, 20, '%'), nN('y1', 'Start Y', -50, 150, 1, 70, '%'), nT('mid', 'Use middle point (bend)', 1), nN('x2', 'Middle X', -50, 150, 1, 50, '%'), nN('y2', 'Middle Y', -50, 150, 1, 35, '%'), nN('x3', 'End X', -50, 150, 1, 80, '%'), nN('y3', 'End Y', -50, 150, 1, 60, '%'), nM('ls', 'Line style', ['Dashed', 'Solid', 'Dotted'], 0), nN('wd', 'Line width', 1, 30, 1, 5), nC('col', 'Line colour', '#ef4444'), nN('glow', 'Glow', 0, 60, 1, 12), nM('mk', 'Moving marker', ['Dot', 'Arrow', 'None'], 0), nT('pins', 'Pins at start and end', 1), nC('pc', 'Pin colour', '#f59e0b'), nS('n1', 'Start name', 'Start'), nS('n2', 'End name', 'End'), nN('fs', 'Name size', 8, 120, 1, 32), nN('delay', 'Delay (s)', 0, 60, 0.1, 0), nN('dur', 'Route time (s)', 0.2, 30, 0.1, 3)], (A, v, e) => {
  const b = trBox(e), s = e.s || 1, loc = hlT(e), p = clamp((loc - v('delay')) / Math.max(0.2, v('dur')), 0, 1), [x1, y1] = hlPt(b, v('x1'), v('y1')), [x2, y2] = hlPt(b, v('x2'), v('y2')), [x3, y3] = hlPt(b, v('x3'), v('y3'));
  const cxq = 2 * x2 - (x1 + x3) / 2, cyq = 2 * y2 - (y1 + y3) / 2, mid = v('mid'), pt = u => mid ? [(1 - u) * (1 - u) * x1 + 2 * (1 - u) * u * cxq + u * u * x3, (1 - u) * (1 - u) * y1 + 2 * (1 - u) * u * cyq + u * u * y3] : [x1 + (x3 - x1) * u, y1 + (y3 - y1) * u];
  const wd = v('wd') * s, col = v('col'), ls = Math.round(v('ls')); A.save(); A.strokeStyle = col; A.fillStyle = col; A.lineWidth = wd; A.lineCap = 'round'; A.lineJoin = 'round'; A.shadowColor = col; A.shadowBlur = v('glow') * s;
  A.setLineDash(ls === 0 ? [wd * 3.2, wd * 2.2] : ls === 2 ? [0.1, wd * 2.4] : []);
  if (p > 0) { A.beginPath(); const N = 90; for (let i = 0; i <= N * p; i++) { const q = pt(i / N); i ? A.lineTo(q[0], q[1]) : A.moveTo(q[0], q[1]); } const qe = pt(p); A.lineTo(qe[0], qe[1]); A.stroke(); } A.setLineDash([]);
  const mk = Math.round(v('mk')); if (mk < 2 && p > 0 && p < 1) { const [ex, ey] = pt(p), [qx, qy] = pt(Math.max(0, p - 0.02)); A.shadowBlur = 14 * s; if (mk === 0) { A.fillStyle = '#fff'; A.beginPath(); A.arc(ex, ey, wd * 1.5, 0, 7); A.fill(); A.fillStyle = col; A.beginPath(); A.arc(ex, ey, wd * 0.8, 0, 7); A.fill(); } else { A.translate(ex, ey); A.rotate(Math.atan2(ey - qy, ex - qx)); const L = wd * 3.4; A.fillStyle = '#fff'; A.beginPath(); A.moveTo(L, 0); A.lineTo(-L * 0.7, -L * 0.75); A.lineTo(-L * 0.3, 0); A.lineTo(-L * 0.7, L * 0.75); A.closePath(); A.fill(); } }
  A.restore();
  if (v('pins')) {
    const r = Math.max(6, Math.min(b.bw, b.bh) * 0.022) * (0.6 + v('wd') / 10) * s * 1.2, fs = v('fs') * s, q1 = fxBounce(clamp((loc - v('delay')) / 0.5, 0, 1)), q2 = fxBounce(clamp((loc - v('delay') - v('dur')) / 0.5, 0, 1));
    if (q1 > 0) { A.save(); A.globalAlpha = Math.min(1, q1 * 3); drawPin(A, x1, y1 - (1 - q1) * b.bh * 0.3, r, v('pc')); A.restore(); nameTag(A, v('n1'), x1, y1 + fs * 1.1, fs, '#fff'); }
    if (q2 > 0) { A.save(); A.globalAlpha = Math.min(1, q2 * 3); drawPin(A, x3, y3 - (1 - q2) * b.bh * 0.3, r, v('pc')); A.restore(); nameTag(A, v('n2'), x3, y3 + fs * 1.1, fs, '#fff'); }
  }
});

/* ---- 7. Region highlight on map (draw the region) ---- */
fxAdd('Map & Diagram', 'regionhi', 'Region Highlight (draw the area)', [nC('fill', 'Fill colour', '#22c55e'), nN('fo', 'Fill', 0, 100, 1, 35, '%'), nC('oc', 'Outline colour', '#ffffff'), nN('ow', 'Outline', 0, 20, 0.5, 3), nN('dim', 'Dim everything else', 0, 100, 1, 60, '%'), nN('bl', 'Blur everything else', 0, 20, 0.5, 0), nN('pulse', 'Pulse', 0, 100, 1, 25, '%'), nN('sp', 'Pulse speed', 0.1, 5, 0.1, 1.2), ...hlTime], (A, v, e) => {
  if (e.e && e.e._ed) return;
  const b = trBox(e), s = e.s || 1, p = hlP(e, v), T = fxCopy(A, 'fxt'), P = regPts(e).map(q => [b.bx + q[0] * b.bw, b.by + q[1] * b.bh]), dim = v('dim') / 100 * p, pl = 1 + v('pulse') / 100 * 0.5 * Math.sin(hlT(e) * v('sp') * 6.283);
  fxClear(A); A.filter = 'brightness(' + (1 - dim * 0.75) + ') saturate(' + (1 - dim * 0.5) + ')' + (v('bl') > 0 ? ' blur(' + v('bl') * p * s + 'px)' : ''); A.drawImage(T.canvas, 0, 0); A.filter = 'none';
  A.save(); A.beginPath(); smoothPath(A, P, true); A.save(); A.clip(); A.drawImage(T.canvas, 0, 0); A.globalAlpha = clamp(v('fo') / 100 * p * pl, 0, 1); A.fillStyle = v('fill'); A.fill(); A.restore();
  if (v('ow') > 0) { A.globalAlpha = p; A.strokeStyle = v('oc'); A.lineWidth = v('ow') * s; A.lineJoin = 'round'; A.shadowColor = v('fill'); A.shadowBlur = 14 * s * pl; A.stroke(); } A.restore();
});
FXD.regionhi.reg = 1;

/* ---- 8. Timeline bar ---- */
fxAdd('Map & Diagram', 'timebar', 'Timeline Bar (years + events)', [nN('y', 'Line height', 0, 100, 1, 55, '%'), nN('x1', 'Line start', 0, 100, 1, 8, '%'), nN('x2', 'Line end', 0, 100, 1, 92, '%'), nN('ys', 'Start year', 0, 3000, 1, 1000), nN('ye', 'End year', 0, 3000, 1, 1100), nN('y1', 'Event 1 year', 0, 3000, 1, 1014), nS('t1', 'Event 1 text', 'Chola power'), nN('y2', 'Event 2 year', 0, 3000, 1, 1025), nS('t2', 'Event 2 text', 'Sea expedition'), nN('y3', 'Event 3 year', 0, 3000, 1, 1044), nS('t3', 'Event 3 text', ''), nN('y4', 'Event 4 year', 0, 3000, 1, 0), nS('t4', 'Event 4 text', ''), nN('wd', 'Line width', 1, 30, 1, 6), nC('col', 'Line colour', '#ffffff'), nC('mc', 'Marker colour', '#facc15'), nC('tc', 'Text colour', '#ffffff'), nN('fs', 'Text size', 8, 100, 1, 30), nN('delay', 'Delay (s)', 0, 60, 0.1, 0), nN('dur', 'Draw time (s)', 0.3, 30, 0.1, 4)], (A, v, e) => {
  const b = trBox(e), s = e.s || 1, loc = hlT(e), p = trEase(clamp((loc - v('delay')) / Math.max(0.3, v('dur')), 0, 1)), [xa, ya] = hlPt(b, v('x1'), v('y')), xb = b.bx + b.bw * v('x2') / 100, fs = v('fs') * s, ys = v('ys'), ye = Math.max(ys + 1, v('ye'));
  A.save(); A.lineCap = 'round'; A.strokeStyle = v('col'); A.lineWidth = v('wd') * s; A.shadowColor = 'rgba(0,0,0,.5)'; A.shadowBlur = 6 * s; A.beginPath(); A.moveTo(xa, ya); A.lineTo(xa + (xb - xa) * p, ya); A.stroke(); A.shadowBlur = 0;
  A.fillStyle = v('tc'); A.font = '800 ' + fs * 0.8 + 'px sans-serif'; A.textAlign = 'center'; A.textBaseline = 'top'; if (p > 0.01) A.fillText(String(Math.round(ys)), xa, ya + v('wd') * s * 2); if (p > 0.99) A.fillText(String(Math.round(ye)), xb, ya + v('wd') * s * 2);
  let k = 0; for (let i = 1; i <= 4; i++) {
    const yr = v('y' + i); if (!yr || yr < ys || yr > ye) continue; const u = (yr - ys) / (ye - ys), x = xa + (xb - xa) * u; if (p < u) { k++; continue; }
    const q = Math.max(0.001, hlPop(clamp((p - u) / 0.08 + 0.001, 0, 1))), up = k % 2 === 0, dir = up ? -1 : 1, stem = fs * 2.2 * q;
    A.strokeStyle = v('mc'); A.lineWidth = 2.5 * s; A.beginPath(); A.moveTo(x, ya); A.lineTo(x, ya + dir * stem); A.stroke(); A.fillStyle = v('mc'); A.beginPath(); A.arc(x, ya, v('wd') * s * 1.5 * q, 0, 7); A.fill();
    const tx = v('t' + i) || '', by2 = ya + dir * (stem + fs * (tx ? 1.4 : 0.8)), lines = [String(Math.round(yr))].concat(tx ? [tx] : []); A.save(); A.globalAlpha = Math.min(1, q * 2); A.font = '900 ' + fs + 'px sans-serif'; const w = Math.max(...lines.map(l => A.measureText(l).width)) + fs, h = fs * (lines.length > 1 ? 2.5 : 1.6);
    A.fillStyle = 'rgba(12,14,28,.85)'; A.beginPath(); if (A.roundRect) A.roundRect(x - w / 2, by2 - h / 2, w, h, fs * 0.4); else A.rect(x - w / 2, by2 - h / 2, w, h); A.fill(); A.textBaseline = 'middle'; A.fillStyle = v('mc'); A.fillText(lines[0], x, by2 - (lines.length > 1 ? fs * 0.55 : 0)); if (lines.length > 1) { A.font = '600 ' + fs * 0.75 + 'px sans-serif'; A.fillStyle = v('tc'); A.fillText(lines[1], x, by2 + fs * 0.62); } A.restore(); k++;
  }
  A.restore();
});

/* ---- 9. Bar / Pie chart with counting numbers ---- */
const CH_COL = ['#22d3ee', '#a78bfa', '#f472b6', '#facc15', '#4ade80'];
fxAdd('Map & Diagram', 'chart', 'Chart (bars / pie / donut)', [nM('mode', 'Type', ['Bars', 'Pie', 'Donut'], 0), nN('x', 'Position X', -50, 150, 1, 50, '%'), nN('y', 'Position Y', -50, 150, 1, 50, '%'), nN('size', 'Size', 10, 100, 1, 70, '%'), nN('v1', 'Value 1', 0, 1000000, 1, 40), nS('l1', 'Name 1', 'A'), nN('v2', 'Value 2', 0, 1000000, 1, 70), nS('l2', 'Name 2', 'B'), nN('v3', 'Value 3', 0, 1000000, 1, 55), nS('l3', 'Name 3', 'C'), nN('v4', 'Value 4', 0, 1000000, 1, 0), nS('l4', 'Name 4', 'D'), nN('v5', 'Value 5', 0, 1000000, 1, 0), nS('l5', 'Name 5', 'E'), nM('cs', 'Colours', ['Colourful', 'One colour'], 0), nC('col', 'Colour (one colour)', '#22d3ee'), nS('unit', 'Unit after number', ''), nN('fs', 'Text size', 8, 100, 1, 30), nC('tc', 'Text colour', '#ffffff'), nN('delay', 'Delay (s)', 0, 60, 0.1, 0), nN('dur', 'Animation time (s)', 0.2, 20, 0.1, 1.8)], (A, v, e) => {
  const b = trBox(e), s = e.s || 1, p = clamp((hlT(e) - v('delay')) / Math.max(0.2, v('dur')), 0, 1), [cx, cy] = hlPt(b, v('x'), v('y')), sz = Math.min(b.bw, b.bh) * v('size') / 100, fs = v('fs') * s, mode = Math.round(v('mode'));
  const it = []; for (let i = 1; i <= 5; i++) if (v('v' + i) > 0) it.push({ val: v('v' + i), lab: v('l' + i) || '', col: v('cs') ? v('col') : CH_COL[(i - 1) % 5] }); if (!it.length) return;
  const fmt = x => Math.round(x).toLocaleString('en-US') + (v('unit') || ''); A.save(); A.textAlign = 'center'; A.fillStyle = v('tc');
  if (mode === 0) {
    const max = Math.max(...it.map(q => q.val)), n = it.length, cw = sz * 1.5, ch = sz * 0.9, bw = cw / (n * 1.5), gap = bw * 0.5, x0 = cx - (n * bw + (n - 1) * gap) / 2, base = cy + ch / 2;
    A.strokeStyle = 'rgba(255,255,255,.5)'; A.lineWidth = 2 * s; A.beginPath(); A.moveTo(x0 - gap, base); A.lineTo(x0 + n * bw + (n - 1) * gap + gap, base); A.stroke();
    it.forEach((q, i) => { const pp = trEase(clamp(p * (1 + 0.35 * n) - i * 0.35, 0, 1)), h = ch * q.val / max * pp, x = x0 + i * (bw + gap); A.fillStyle = q.col; A.beginPath(); if (A.roundRect) A.roundRect(x, base - h, bw, Math.max(0, h), Math.min(10 * s, bw / 3)); else A.rect(x, base - h, bw, h); A.fill(); A.fillStyle = v('tc'); A.font = '900 ' + fs + 'px sans-serif'; A.textBaseline = 'bottom'; if (pp > 0.02) A.fillText(fmt(q.val * pp), x + bw / 2, base - h - 6 * s); A.font = '700 ' + fs * 0.75 + 'px sans-serif'; A.textBaseline = 'top'; A.fillText(q.lab, x + bw / 2, base + 8 * s); });
  } else {
    const R = sz / 2, tot = it.reduce((a, q) => a + q.val, 0), end = -Math.PI / 2 + 2 * Math.PI * trEase(p); let a0 = -Math.PI / 2; A.lineWidth = 2 * s;
    it.forEach(q => { const a1 = a0 + 2 * Math.PI * q.val / tot, ae = Math.min(a1, end); if (ae > a0) { A.fillStyle = q.col; A.strokeStyle = 'rgba(10,10,20,.8)'; A.beginPath(); if (mode === 2) { A.arc(cx, cy, R, a0, ae); A.arc(cx, cy, R * 0.52, ae, a0, true); } else { A.moveTo(cx, cy); A.arc(cx, cy, R, a0, ae); } A.closePath(); A.fill(); A.stroke(); if (end >= a1 && p > 0.6) { const am = (a0 + a1) / 2, rr = R * (mode === 2 ? 0.78 : 0.62); A.fillStyle = v('tc'); A.font = '900 ' + fs * 0.8 + 'px sans-serif'; A.textBaseline = 'middle'; A.fillText(fmt(q.val), cx + Math.cos(am) * rr, cy + Math.sin(am) * rr); A.font = '700 ' + fs * 0.65 + 'px sans-serif'; A.fillText(q.lab, cx + Math.cos(am) * (R + fs * 0.9), cy + Math.sin(am) * (R + fs * 0.9)); } } a0 = a1; });
    if (mode === 2) { A.fillStyle = v('tc'); A.font = '900 ' + fs * 1.2 + 'px sans-serif'; A.textBaseline = 'middle'; A.fillText(fmt(tot * trEase(p)), cx, cy); }
  }
  A.restore();
});

/* ---- 10. Family tree / connection lines ---- */
fxAdd('Map & Diagram', 'tree', 'Family Tree / Connections', [nM('lay', 'Layout', ['Family tree', 'Chain (left to right)', 'Hub (centre + around)'], 0), nN('n', 'People', 2, 7, 1, 5), nS('n1', 'Name 1', 'Raja'), nS('n2', 'Name 2', 'Rani'), nS('n3', 'Name 3', 'Putra'), nS('n4', 'Name 4', 'Mantri'), nS('n5', 'Name 5', 'Senapati'), nS('n6', 'Name 6', 'Dost'), nS('n7', 'Name 7', 'Shatru'), nN('r', 'Circle size', 2, 20, 0.5, 7, '%'), nC('nc', 'Circle colour', '#a78bfa'), nC('lc', 'Line colour', '#ffffff'), nN('wd', 'Line width', 1, 20, 1, 4), nC('tc', 'Text colour', '#ffffff'), nN('fs', 'Text size', 8, 100, 1, 28), nN('delay', 'Delay (s)', 0, 60, 0.1, 0), nN('dur', 'Animation time (s)', 0.3, 30, 0.1, 3)], (A, v, e) => {
  const b = trBox(e), s = e.s || 1, p = clamp((hlT(e) - v('delay')) / Math.max(0.3, v('dur')), 0, 1), n = Math.round(v('n')), lay = Math.round(v('lay')), R = Math.min(b.bw, b.bh) * v('r') / 100, fs = v('fs') * s, pos = [], par = [];
  const TP = [[50, 16], [30, 44], [70, 44], [15, 74], [38, 74], [62, 74], [85, 74]];
  for (let i = 0; i < n; i++) {
    if (lay === 0) { pos.push(TP[i]); par.push(i ? Math.floor((i - 1) / 2) : -1); } else if (lay === 1) { pos.push([10 + 80 * i / Math.max(1, n - 1), 50 + (i % 2 ? 12 : -12)]); par.push(i - 1); } else { if (!i) pos.push([50, 50]); else { const a = (i - 1) / (n - 1) * 6.2832 - 1.5708; pos.push([50 + 34 * Math.cos(a) * (b.bh / b.bw > 0.8 ? 1 : 1.4), 50 + 34 * Math.sin(a)]); } par.push(i ? 0 : -1); }
  }
  const P = pos.map(q => hlPt(b, q[0], q[1])); A.save(); A.lineCap = 'round'; A.textAlign = 'center'; A.textBaseline = 'middle';
  for (let i = 0; i < n; i++) {
    const loc = clamp(p * n - i, 0, 1); if (loc <= 0) continue;
    if (par[i] >= 0) { const eu = trEase(clamp(loc / 0.6, 0, 1)), a = P[par[i]], c = P[i]; A.strokeStyle = v('lc'); A.lineWidth = v('wd') * s; A.beginPath(); A.moveTo(a[0], a[1]); A.lineTo(a[0] + (c[0] - a[0]) * eu, a[1] + (c[1] - a[1]) * eu); A.stroke(); }
  }
  for (let i = 0; i < n; i++) {
    const loc = clamp(p * n - i, 0, 1), q = par[i] < 0 ? hlPop(clamp(loc / 0.5, 0, 1)) : hlPop(clamp((loc - 0.4) / 0.6, 0, 1)); if (loc <= 0 || q <= 0.001) continue;
    const c = P[i]; A.save(); A.translate(c[0], c[1]); A.scale(q, q); A.shadowColor = 'rgba(0,0,0,.5)'; A.shadowBlur = 10 * s; A.fillStyle = v('nc'); A.beginPath(); A.arc(0, 0, R, 0, 7); A.fill(); A.shadowBlur = 0; A.strokeStyle = '#fff'; A.lineWidth = 2.5 * s; A.stroke();
    const nm = v('n' + (i + 1)) || ''; A.fillStyle = v('tc'); A.font = '900 ' + R * 0.9 + 'px sans-serif'; A.fillText(nm.charAt(0).toUpperCase(), 0, R * 0.05); if (nm) { A.font = '800 ' + fs + 'px sans-serif'; A.shadowColor = 'rgba(0,0,0,.8)'; A.shadowBlur = 6 * s; A.fillText(nm, 0, R + fs * 0.95); } A.restore();
  }
  A.restore();
});

/* ---- 11. Before / After slider ---- */
fxAdd('Map & Diagram', 'beforeafter', 'Before / After Slider', [nM('look', 'Other side looks', ['Black & white', 'Old sepia', 'Blurry', 'Dark', 'Faded'], 1), nM('dir', 'Slides', ['Left → right', 'Top → bottom'], 0), nM('mode', 'Motion', ['One way', 'Back & forth'], 1), nC('lc', 'Line colour', '#ffffff'), nN('wd', 'Line width', 1, 20, 1, 4), nT('hd', 'Handle', 1), ...hlTime.map(q => q.k === 'dur' ? nN('dur', 'One slide time (s)', 0.2, 20, 0.1, 2.5) : q)], (A, v, e) => {
  const b = trBox(e), s = e.s || 1, T = fxCopy(A, 'fxt'), vert = Math.round(v('dir')) === 1, loc = hlT(e) - v('delay'), d = Math.max(0.2, v('dur'));
  let u = Math.round(v('mode')) === 0 ? trEase(clamp(loc / d, 0, 1)) : 0.5 - 0.5 * Math.cos(clamp(loc, 0, 1e9) / d * Math.PI); if (loc < 0) u = 0;
  const css = ['grayscale(1) contrast(1.15)', 'sepia(1) contrast(1.1) brightness(0.95)', 'blur(' + 8 * s + 'px)', 'brightness(0.35) saturate(0.7)', 'sepia(0.3) saturate(0.5) brightness(1.15) contrast(0.85)'][Math.round(v('look'))];
  const pos = vert ? b.by + b.bh * u : b.bx + b.bw * u; A.save(); A.beginPath(); if (vert) A.rect(b.bx, b.by, b.bw, pos - b.by); else A.rect(b.bx, b.by, pos - b.bx, b.bh); A.clip(); fxClear(A); A.save(); A.filter = css; A.drawImage(T.canvas, 0, 0); A.restore(); A.restore();
  A.save(); A.beginPath(); if (vert) A.rect(b.bx, pos, b.bw, b.by + b.bh - pos); else A.rect(pos, b.by, b.bx + b.bw - pos, b.bh); A.clip(); A.drawImage(T.canvas, 0, 0); A.restore();
  A.save(); A.strokeStyle = v('lc'); A.lineWidth = v('wd') * s; A.shadowColor = 'rgba(0,0,0,.6)'; A.shadowBlur = 8 * s; A.beginPath(); if (vert) { A.moveTo(b.bx, pos); A.lineTo(b.bx + b.bw, pos); } else { A.moveTo(pos, b.by); A.lineTo(pos, b.by + b.bh); } A.stroke();
  if (v('hd')) { const hx = vert ? b.bx + b.bw / 2 : pos, hy = vert ? pos : b.by + b.bh / 2, r = Math.min(b.bw, b.bh) * 0.045; A.fillStyle = v('lc'); A.beginPath(); A.arc(hx, hy, r, 0, 7); A.fill(); A.shadowBlur = 0; A.fillStyle = '#111'; const a = r * 0.45; A.beginPath(); if (vert) { A.moveTo(hx - a, hy - a * 0.2); A.lineTo(hx, hy - a * 1.3); A.lineTo(hx + a, hy - a * 0.2); A.moveTo(hx - a, hy + a * 0.2); A.lineTo(hx, hy + a * 1.3); A.lineTo(hx + a, hy + a * 0.2); } else { A.moveTo(hx - a * 0.2, hy - a); A.lineTo(hx - a * 1.3, hy); A.lineTo(hx - a * 0.2, hy + a); A.moveTo(hx + a * 0.2, hy - a); A.lineTo(hx + a * 1.3, hy); A.lineTo(hx + a * 0.2, hy + a); } A.fill(); }
  A.restore();
});

/* ---- 12. Handwriting reveal ---- */
fxAdd('Documentary', 'handwrite', 'Handwriting Reveal', [nN('lines', 'Lines of text', 1, 6, 1, 1), nN('soft', 'Slant of the writing edge', 0, 100, 1, 30, '%'), nT('pen', 'Show pen dot', 1), nC('pc', 'Pen colour', '#facc15'), nN('delay', 'Delay (s)', 0, 60, 0.1, 0), nN('dur', 'Writing time (s)', 0.2, 30, 0.1, 2)], (A, v, e) => {
  const b = trBox(e), s = e.s || 1, T = fxCopy(A, 'fxt'), n = Math.round(v('lines')), p = clamp((hlT(e) - v('delay')) / Math.max(0.2, v('dur')), 0, 1), L = p * n, lh = b.bh / n, sl = lh * 0.3 * v('soft') / 100; fxClear(A); let px = null;
  for (let i = 0; i < n; i++) {
    const f = clamp(L - i, 0, 1); if (f <= 0) continue; const y0 = b.by + lh * i, y1 = y0 + lh, xr = b.bx + (b.bw + sl * 2) * f - sl; A.save(); A.beginPath(); A.moveTo(b.bx, y0); A.lineTo(xr + sl, y0); A.lineTo(xr - sl, y1); A.lineTo(b.bx, y1); A.closePath(); A.clip(); A.drawImage(T.canvas, 0, 0); A.restore();
    if (f < 1) px = [xr, y0 + lh * (0.55 + 0.25 * Math.sin(hlT(e) * 14)), lh];
  }
  if (v('pen') && px) { A.save(); A.fillStyle = v('pc'); A.shadowColor = v('pc'); A.shadowBlur = 12 * s; A.beginPath(); A.arc(px[0], px[1], Math.max(3 * s, px[2] * 0.06), 0, 7); A.fill(); A.restore(); }
});

/* ---- 13. Cinematic letterbox + colour grade ---- */
fxAdd('Archive & Film', 'cinema', 'Cinematic Bars + Colour Look', [nM('gr', 'Colour look', ['Teal & orange', 'Warm golden', 'Cold blue', 'Washed (bleach)', 'Black & white film', 'Dramatic dark'], 0), nN('gs', 'Look strength', 0, 100, 1, 70, '%'), nN('bars', 'Black bars (each side)', 0, 30, 0.5, 12, '%'), nN('vig', 'Dark corners', 0, 100, 1, 35, '%'), nT('anim', 'Bars slide in', 1), ...hlTime], (A, v, e) => {
  const b = trBox(e), T = fxCopy(A, 'fxt'), g = Math.round(v('gr')), gs = v('gs') / 100, p = v('anim') ? hlP(e, v) : 1;
  const css = ['contrast(1.12) saturate(1.15)', 'sepia(0.4) saturate(1.25) contrast(1.05)', 'hue-rotate(-12deg) saturate(0.85) contrast(1.08)', 'saturate(0.45) contrast(1.35) brightness(1.05)', 'grayscale(1) contrast(1.25)', 'contrast(1.35) brightness(0.8) saturate(0.9)'][g];
  fxClear(A); A.drawImage(T.canvas, 0, 0); A.save(); boxClip(A, b); A.globalAlpha = gs; A.filter = css; A.drawImage(T.canvas, 0, 0); A.filter = 'none'; A.globalAlpha = 1;
  if (g < 3 && gs > 0) { A.globalCompositeOperation = 'soft-light'; A.globalAlpha = gs * 0.9; const gr = A.createLinearGradient(0, b.by, 0, b.by + b.bh); if (g === 0) { gr.addColorStop(0, '#0e7490'); gr.addColorStop(1, '#fb923c'); } else if (g === 1) { gr.addColorStop(0, '#fbbf24'); gr.addColorStop(1, '#f97316'); } else { gr.addColorStop(0, '#60a5fa'); gr.addColorStop(1, '#1e3a8a'); } A.fillStyle = gr; A.fillRect(b.bx, b.by, b.bw, b.bh); }
  A.globalCompositeOperation = 'source-over'; A.globalAlpha = 1; const vg = v('vig') / 100; if (vg > 0) { const R = Math.hypot(b.bw, b.bh) / 2, cx = b.bx + b.bw / 2, cy = b.by + b.bh / 2, gr = A.createRadialGradient(cx, cy, R * 0.4, cx, cy, R); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,' + vg * 0.8 + ')'); A.fillStyle = gr; A.fillRect(b.bx, b.by, b.bw, b.bh); }
  const h = b.bh * v('bars') / 100 * p; if (h > 0.5) { A.fillStyle = '#000'; A.fillRect(b.bx, b.by, b.bw, h); A.fillRect(b.bx, b.by + b.bh - h, b.bw, h); } A.restore();
});

/* ---- 14. Rain / snow / fog / smoke / embers ---- */
fxAdd('Archive & Film', 'weather', 'Rain / Snow / Fog / Smoke / Embers', [nM('mode', 'Type', ['Rain', 'Snow', 'Fog', 'Smoke', 'Embers / sparks'], 0), nN('dens', 'Amount', 0, 100, 1, 50, '%'), nN('sp', 'Speed', 0.1, 4, 0.1, 1), nN('ang', 'Wind direction', -60, 60, 1, 15, '°'), nN('op', 'Strength', 0, 100, 1, 60, '%'), nC('col', 'Colour (auto if unchanged)', '#dfe9f3')], (A, v, e) => {
  const b = trBox(e), s = e.s || 1, t = hlT(e), m = Math.round(v('mode')), dn = v('dens') / 100, sp = v('sp'), tn = Math.tan(v('ang') * D2R), op = v('op') / 100, col = v('col') !== '#dfe9f3' ? v('col') : ['#bcd6ff', '#ffffff', '#dfe9f3', '#2f2f33', '#ff8a1f'][m];
  A.save(); boxClip(A, b);
  if (m === 0) { const n = Math.round(30 + dn * 300); A.strokeStyle = col; A.lineWidth = 1.3 * s; A.globalAlpha = op * 0.6; A.beginPath(); for (let i = 0; i < n; i++) { const y = wrap1(hsh(i, 2) + t * sp * (1.1 + hsh(i, 3) * 0.6)), x = wrap1(hsh(i, 1) + y * tn * b.bh / b.bw), ln = (0.035 + hsh(i, 4) * 0.045) * b.bh, X = b.bx + x * b.bw, Y = b.by + y * b.bh; A.moveTo(X, Y); A.lineTo(X + tn * ln, Y + ln); } A.stroke(); }
  else if (m === 1) { const n = Math.round(25 + dn * 220); A.fillStyle = col; for (let i = 0; i < n; i++) { const y = wrap1(hsh(i, 2) + t * sp * 0.1 * (0.5 + hsh(i, 3))), x = wrap1(hsh(i, 1) + Math.sin(t * 0.9 + i) * 0.02 + y * tn * 0.5); A.globalAlpha = op * (0.45 + 0.5 * hsh(i, 5)); A.beginPath(); A.arc(b.bx + x * b.bw, b.by + y * b.bh, (1 + hsh(i, 4) * 3.5) * s, 0, 7); A.fill(); } }
  else if (m === 2) { const n = 3 + Math.round(dn * 6); for (let i = 0; i < n; i++) { const x = wrap1(hsh(i, 1) + t * sp * 0.015 * (i % 2 ? 1 : -1)), y = 0.35 + 0.6 * hsh(i, 2), r = b.bw * (0.45 + hsh(i, 3) * 0.35), X = b.bx + x * b.bw, Y = b.by + y * b.bh, gr = A.createRadialGradient(X, Y, 0, X, Y, r); gr.addColorStop(0, col); gr.addColorStop(1, 'rgba(255,255,255,0)'); A.globalAlpha = op * 0.3; A.fillStyle = gr; A.fillRect(X - r, Y - r, r * 2, r * 2); } }
  else if (m === 3) { const n = 4 + Math.round(dn * 10); for (let i = 0; i < n; i++) { const u = wrap1(hsh(i, 2) + t * sp * 0.07), x = hsh(i, 1) + Math.sin(t * 0.5 + i * 2) * 0.05 + u * tn * 0.4, r = b.bw * (0.12 + u * 0.22), X = b.bx + x * b.bw, Y = b.by + b.bh * (1.05 - u * 1.15), gr = A.createRadialGradient(X, Y, 0, X, Y, r); gr.addColorStop(0, col); gr.addColorStop(1, 'rgba(0,0,0,0)'); A.globalAlpha = op * 0.55 * Math.sin(Math.min(1, u) * Math.PI); A.fillStyle = gr; A.fillRect(X - r, Y - r, r * 2, r * 2); } }
  else { const n = Math.round(15 + dn * 90); A.globalCompositeOperation = 'lighter'; A.fillStyle = col; A.shadowColor = col; A.shadowBlur = 8 * s; for (let i = 0; i < n; i++) { const u = wrap1(hsh(i, 2) + t * sp * 0.12 * (0.5 + hsh(i, 3))), x = hsh(i, 1) + Math.sin(t * 2 + i) * 0.015 + u * tn * 0.3; A.globalAlpha = op * (1 - u) * (0.5 + 0.5 * Math.sin(t * 9 + i * 5)); A.beginPath(); A.arc(b.bx + x * b.bw, b.by + b.bh * (1 - u), (1 + hsh(i, 4) * 2.2) * s, 0, 7); A.fill(); } }
  A.restore();
});

/* ---- 15. Impact shake (explosion / hit) ---- */
fxAdd('Move/Transform', 'impact', 'Impact Shake (blast / hit)', [nN('at', 'Hit time (s from start)', 0, 120, 0.05, 1), nN('rep', 'Repeat every (s, 0 = once)', 0, 30, 0.1, 0), nN('str', 'Strength', 0, 100, 1, 40), nN('dur', 'Shake time (s)', 0.1, 3, 0.05, 0.6), nN('fr', 'Shake speed', 5, 60, 1, 28), nN('rot', 'Tilt', 0, 20, 0.5, 2, '°'), nN('zoom', 'Zoom punch', 0, 30, 0.5, 6, '%'), nN('flash', 'White flash', 0, 100, 1, 30, '%')], (A, v, e) => {
  const b = trBox(e), s = e.s || 1; let loc = hlT(e) - v('at'); if (v('rep') > 0 && loc > 0) loc = loc % v('rep'); const dur = v('dur'); if (loc < 0 || loc > dur) return;
  const k = Math.pow(1 - loc / dur, 2), ph = loc * v('fr'), dx = (Math.sin(ph * 6.1) + 0.6 * Math.sin(ph * 11.3 + 1)) * v('str') * k * s * 0.8, dy = (Math.cos(ph * 5.3) + 0.6 * Math.sin(ph * 9.7 + 2)) * v('str') * k * s * 0.8, T = fxCopy(A, 'fxt'), cx = b.bx + b.bw / 2, cy = b.by + b.bh / 2;
  fxClear(A); A.save(); A.translate(cx + dx, cy + dy); A.rotate(Math.sin(ph * 4.7) * v('rot') * k * D2R); const z = 1 + v('zoom') / 100 * k; A.scale(z, z); A.translate(-cx, -cy); A.drawImage(T.canvas, 0, 0); A.restore();
  if (v('flash') > 0) { A.save(); A.globalCompositeOperation = 'source-atop'; A.globalAlpha = clamp(v('flash') / 100 * k * k, 0, 1); A.fillStyle = '#fff'; A.fillRect(0, 0, A.canvas.width, A.canvas.height); A.restore(); }
});

/* ---- 16. Data stream / soft glitch ---- */
let _scan = null;
fxAdd('Archive & Film', 'datastream', 'Data Stream (digital)', [nC('col', 'Colour', '#22ff88'), nN('dens', 'Streams', 0, 100, 1, 50, '%'), nN('sp', 'Speed', 0.2, 4, 0.1, 1), nN('size', 'Letter size', 8, 60, 1, 22), nN('trail', 'Trail length', 3, 24, 1, 10), nN('op', 'Strength', 0, 100, 1, 80, '%'), nN('gl', 'Soft glitch', 0, 100, 1, 25, '%'), nT('scan', 'Scan lines', 1)], (A, v, e) => {
  const b = trBox(e), s = e.s || 1, t = hlT(e), fs = v('size') * s, cw = fs * 0.7, nc = Math.min(48, Math.floor(b.bw / cw)), tr2 = Math.round(v('trail')), dn = v('dens') / 100, G = v('gl') / 100;
  if (G > 0) { const f = Math.floor(t * 12); if (hsh(f, 1) < G * 0.7) { const T = fxCopy(A, 'fxt'), n = 1 + Math.floor(hsh(f, 2) * 3); for (let i = 0; i < n; i++) { const y = b.by + hsh(f, 3 + i) * b.bh, h = (0.02 + hsh(f, 9 + i) * 0.06) * b.bh, dx = (hsh(f, 15 + i) - 0.5) * 0.08 * b.bw * G; A.save(); boxClip(A, b); A.clearRect(b.bx, y, b.bw, h); A.drawImage(T.canvas, b.bx, y, b.bw, h, b.bx + dx, y, b.bw, h); A.restore(); } } }
  A.save(); boxClip(A, b); A.font = '700 ' + fs + 'px monospace'; A.textAlign = 'center'; A.textBaseline = 'top'; A.fillStyle = v('col'); A.shadowColor = v('col'); A.shadowBlur = 8 * s; const GL = '01アイウエオカキクケコサシスセソ0123456789';
  for (let c = 0; c < nc; c++) {
    if (hsh(c, 1) > dn * 0.85 + 0.12) continue; const span = b.bh + tr2 * fs, head = wrap1(hsh(c, 2) + t * v('sp') * (0.18 + hsh(c, 3) * 0.3)) * span - tr2 * fs * 0.2, x = b.bx + (c + 0.5) * (b.bw / nc);
    for (let r = 0; r < tr2; r++) { const y = head - r * fs; if (y < b.by - fs || y > b.by + b.bh) continue; const ch = GL.charAt(Math.floor(hsh(c * 31 + r, Math.floor(t * (r ? 2 : 9))) * GL.length)); A.globalAlpha = v('op') / 100 * (1 - r / tr2); A.fillStyle = r === 0 ? '#ffffff' : v('col'); A.fillText(ch, x, y); }
  }
  A.restore();
  if (v('scan')) { if (!_scan) { const c = document.createElement('canvas'); c.width = 4; c.height = 4; const g = c.getContext('2d'); g.fillStyle = 'rgba(0,0,0,.22)'; g.fillRect(0, 0, 4, 1); _scan = c; } A.save(); A.globalCompositeOperation = 'source-atop'; A.translate(b.bx, b.by); A.scale(s, s); A.fillStyle = A.createPattern(_scan, 'repeat'); A.fillRect(0, 0, b.bw / s, b.bh / s); A.restore(); }
});
function fxMosaic(A, s) {
  s = Math.max(2, s); const W = A.canvas.width, H = A.canvas.height, T = fxCopy(A, 'fxt'), U = scratch('fxu', A.canvas), w = Math.max(1, Math.ceil(W / s)), h = Math.max(1, Math.ceil(H / s));
  fxClear(U); U.imageSmoothingEnabled = true; U.drawImage(T.canvas, 0, 0, W, H, 0, 0, w, h); fxClear(A); A.imageSmoothingEnabled = false; A.drawImage(U.canvas, 0, 0, w, h, 0, 0, w * s, h * s); A.imageSmoothingEnabled = true;
}
// parameter value at time t (keyframes in e.kf[k] = [{t,v}], else e.p[k], else default)
function efvN(e, k, t) {
  const kf = e.kf && e.kf[k];
  if (kf && kf.length) { if (t <= kf[0].t) return kf[0].v; const L = kf[kf.length - 1]; if (t >= L.t) return L.v; for (let i = 1; i < kf.length; i++) if (t <= kf[i].t) { const a = kf[i - 1], b = kf[i]; let u = (t - a.t) / Math.max(1e-6, b.t - a.t); if (a.a || a.e) u = easeOf(a)(u); return typeof a.v === 'number' ? a.v + (b.v - a.v) * u : a.v; } }
  if (e.p && e.p[k] != null) return e.p[k];
  const d = FXD[e.k], sp = d && d.P && d.P.find(q => q.k === k); return sp ? (sp.c != null ? sp.c : sp.b != null ? sp.b : sp.str != null ? sp.str : sp.d) : 0;
}
function efxActive(o) { return (o.efx || []).filter(e => e.on !== false && FXD[e.k] && FXD[e.k].fn); }
function textFxView(o, t) {
  let text = String(o.text == null ? ' ' : o.text), ls = o.ls || 0, vis = null, cur = false, hl = 0, hlc = '#facc15', roll = null;
  (o.efx || []).forEach(e => {
    if (e.on === false) return;
    if (e.k === 'count') {
      const s = efvN(e, 'from', t), en = efvN(e, 'to', t), dec = Math.round(efvN(e, 'dec', t)), u = clamp((t - o.t0) / Math.max(0.05, endOf(o) - o.t0), 0, 1);
      const v = Math.round(efvN(e, 'mode', t)) === 1 && s > 0 && en > 0 ? s * Math.pow(en / s, u) : s + (en - s) * u;
      let str = v.toFixed(dec); if (efvN(e, 'comma', t)) str = str.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
      text = /-?\d[\d,.]*/.test(text) ? text.replace(/-?\d[\d,.]*/, str) : str;
    } else if (e.k === 'tprog') {
      const ch = Array.from(text), n = ch.length, a = Math.round(n * efvN(e, 'start', t) / 100), b = Math.round(n * efvN(e, 'end', t) / 100);
      text = ch.slice(Math.min(a, b), Math.max(a, b)).join('');
      if (efvN(e, 'cur', t) && Math.floor(t * 2) % 2 === 0) text += '|'; else if (efvN(e, 'cur', t)) text += ' ';
      if (!text) text = ' ';
    } else if (e.k === 'timecode') {
      const sp = efvN(e, 'speed', t), st = efvN(e, 'start', t), el = Math.max(0, t - o.t0) * sp;
      let tt = Math.round(efvN(e, 'mode', t)) === 1 ? Math.max(0, st + (endOf(o) - o.t0) * sp - el) : st + el; const p2 = n => String(Math.floor(n)).padStart(2, '0');
      const m = Math.floor(tt / 60), sc = Math.floor(tt % 60), fr = Math.floor((tt % 1) * 30);
      text = p2(m) + ':' + p2(sc) + (efvN(e, 'fr', t) ? ':' + p2(fr) : '');
    } else if (e.k === 'typing') {
      const el = Math.max(0, t - (o.t0 || 0) - efvN(e, 'delay', t)), n = Math.floor(el * efvN(e, 'sp', t)), full = Array.from(text);
      let shown = full.length;
      if (Math.round(efvN(e, 'unit', t)) === 1) { let w = 0, k = 0, inW = false; shown = 0; for (; k < full.length; k++) { const sp = /\s/.test(full[k]); if (!sp && !inW) { if (w >= n) break; w++; inW = true; } else if (sp) inW = false; shown = k + 1; } if (w < n) shown = full.length; }
      else shown = Math.min(n, full.length);
      const done = shown >= full.length; cur = !!efvN(e, 'cur', t) && (!done || Math.floor(t * 2) % 2 === 0);
      if (efvN(e, 'keep', t)) vis = shown; else { text = full.slice(0, shown).join('') + (cur ? '|' : ''); if (!text) text = ' '; cur = false; }
    } else if (e.k === 'dscroll') {
      const m = /\d+/.exec(text);
      if (m) {
        const dg = m[0], N = Math.min(dg.length, Math.round(efvN(e, 'n', t)) + 1), fin = parseInt(dg.slice(-N), 10), mod = Math.pow(10, N), spins = Math.round(efvN(e, 'spins', t));
        const u = clamp((t - (o.t0 || 0) - efvN(e, 'delay', t)) / Math.max(0.05, efvN(e, 'dur', t)), 0, 1), ea = 1 - Math.pow(1 - u, 3), up = Math.round(efvN(e, 'dir', t)) === 0;
        const cv = up ? Math.floor((spins * mod + fin) * ea) % mod : (fin + Math.floor(spins * mod * (1 - ea))) % mod;
        text = text.slice(0, m.index) + dg.slice(0, dg.length - N) + String(cv).padStart(N, '0') + text.slice(m.index + dg.length);
      }
    } else if (e.k === 'odometer') { // car-meter style: every digit is a wheel that spins to its number
      const arr = Array.from(text), idx = []; arr.forEach((c, i) => { if (/\d/.test(c)) idx.push(i); });
      const n = idx.length, lim = Math.round(efvN(e, 'n', t)), el = t - (o.t0 || 0) - efvN(e, 'delay', t), du = Math.max(0.1, efvN(e, 'dur', t)), stg = efvN(e, 'stag', t), spins = Math.round(efvN(e, 'spins', t)), up = Math.round(efvN(e, 'dir', t)) === 0, ltr = Math.round(efvN(e, 'order', t)) === 1;
      roll = roll || [];
      idx.forEach((pos, k) => {
        const j = n - 1 - k; if (lim > 0 && j >= lim) return; // only the last `lim` digits roll
        const d = +arr[pos], rank = ltr ? k : j, u = clamp((el - rank * stg) / du, 0, 1), ea = 1 - Math.pow(1 - u, 3), tot = spins * 10 + (up ? d : (10 - d) % 10);
        roll[pos] = Math.round((up ? tot * ea : d + tot * (1 - ea)) * 200) / 200;
      });
    } else if (e.k === 'randnum') {
      const arr = Array.from(text), idx = []; arr.forEach((c, i) => { if (/\d/.test(c)) idx.push(i); });
      const n = idx.length, el = t - (o.t0 || 0) - efvN(e, 'delay', t), du = Math.max(0.05, efvN(e, 'dur', t)), mode = Math.round(efvN(e, 'mode', t)), fl = Math.floor(t * efvN(e, 'sp', t));
      idx.forEach((pos, k) => { const st = mode === 0 ? du * (k + 1) / n : mode === 1 ? du * (0.25 + 0.75 * fxRand(k * 977 + 3)()) : du; if (el < st) arr[pos] = String(Math.floor(fxRand(fl * 131 + k * 17 + 5)() * 10)); });
      text = arr.join('');
    } else if (e.k === 'wordbyword') {
      const el = Math.max(0, t - (o.t0 || 0) - efvN(e, 'delay', t)); vis = fxWordsVis(Array.from(text), Math.floor(el * efvN(e, 'sp', t)));
    } else if (e.k === 'letterreveal') {
      const el = Math.max(0, t - (o.t0 || 0) - efvN(e, 'delay', t)); vis = Math.min(Array.from(text).length, el * efvN(e, 'sp', t));
    } else if (e.k === 'datetitle') {
      const m = /\d+/.exec(text);
      if (m) {
        const dg = m[0], N = Math.min(dg.length, Math.round(efvN(e, 'n', t)) + 1), fin = parseInt(dg.slice(-N), 10), mod = Math.pow(10, N), spins = Math.round(efvN(e, 'spins', t)), dl = efvN(e, 'delay', t), du = Math.max(0.05, efvN(e, 'dur', t)), loc = t - (o.t0 || 0);
        const u = clamp((loc - dl) / du, 0, 1), ea = 1 - Math.pow(1 - u, 3), cv = Math.floor((spins * mod + fin) * ea) % mod, endIdx = Array.from(text.slice(0, m.index + dg.length)).length;
        text = text.slice(0, m.index) + dg.slice(0, dg.length - N) + String(cv).padStart(N, '0') + text.slice(m.index + dg.length);
        const el = Math.max(0, loc - dl - du - efvN(e, 'pause', t)); vis = Math.min(Array.from(text).length, endIdx + el * efvN(e, 'sp', t));
      }
    } else if (e.k === 'subtitle') {
      const el = Math.max(0, t - (o.t0 || 0) - efvN(e, 'delay', t)); hl = fxWordsVis(Array.from(text), Math.floor(el * efvN(e, 'sp', t))); hlc = efvN(e, 'col', t);
    } else if (e.k === 'tspace') ls += efvN(e, 'sp', t);
  });
  return { text, ls, vis, cur, hl, hlc, roll };
}
function drawLayer(g, o, t, cam, B, m) {
  const act = efxActive(o), go = c => { if (m) drawMasked(c, o, m, t, cam, B); else drawObj(c, o, t, cam, B); }, tj = trJoinU(o, t);
  if (!act.length && !tj) { go(g); return; }
  const A = scratch('fxA', g.canvas); fxClear(A); go(A); fxB = B;
  act.forEach(e => { try { const d = FXD[e.k]; d.fn(A, k => efvN(e, k, t), { W: A.canvas.width, H: A.canvas.height, s: B.a, t, o, e }); } catch (er) { } });
  if (tj) { try { trApply(A, tj.id, tj.u, tj.soft, { W: A.canvas.width, H: A.canvas.height, s: B.a, t, o }); } catch (er) { } }
  A.setTransform(1, 0, 0, 1, 0, 0); A.globalCompositeOperation = 'source-over'; A.globalAlpha = 1; A.filter = 'none';
  g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.filter = 'none'; g.drawImage(A.canvas, 0, 0); g.restore();
}
// extra text drawn on any layer + layer border
function ovTex(o) { const f = o._ov = o._ov || {}; Object.assign(f, o.txo, { id: o.id + '_ov', type: 'text', t0: o.t0, t1: endOf(o), speed: 1, efx: o.efx }); f.tk = o.txo.tk; const f2 = tkO(f); textTex(f2); f.w = f2.w; f.h = f2.h; return f2; }
/* text keyframes: o.tk = {fill|bw|bc: [{t,v,e,a}]} animate colour / border of a text (or of the extra text o.txo) */
const hexRGB = h => { h = String(h || '#000000'); if (h[0] !== '#') return [255, 255, 255]; if (h.length === 4) h = '#' + h[1] + h[1] + h[2] + h[2] + h[3] + h[3]; return [parseInt(h.slice(1, 3), 16) || 0, parseInt(h.slice(3, 5), 16) || 0, parseInt(h.slice(5, 7), 16) || 0]; };
function kfVal(L, t) {
  if (!L || !L.length) return undefined; if (t <= L[0].t) return L[0].v; const E2 = L[L.length - 1]; if (t >= E2.t) return E2.v;
  let i = 0; while (i < L.length - 2 && t >= L[i + 1].t) i++; const a = L[i], b = L[i + 1]; let u = (t - a.t) / Math.max(1e-6, b.t - a.t); if (a.a || a.e) u = easeOf(a)(u);
  if (typeof a.v === 'number') return a.v + (b.v - a.v) * u;
  const x = hexRGB(a.v), y = hexRGB(b.v); return '#' + [0, 1, 2].map(k => Math.round(x[k] + (y[k] - x[k]) * u).toString(16).padStart(2, '0')).join('');
}
function tkO(o) { if (!o.tk) return o; const r = Object.assign({}, o); for (const k in o.tk) { const v = kfVal(o.tk[k], CURT); if (v !== undefined) r[k] = v; } return r; }

/* ---------- main renderer ---------- */
function postFx(g, W, H, c, B) {
  g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1;
  if (c.cbl > 0.05 || c.cgl > 0.01) {
    const s = scratch('post', g.canvas); s.setTransform(1, 0, 0, 1, 0, 0); s.globalAlpha = 1; s.globalCompositeOperation = 'source-over'; s.filter = 'none'; s.clearRect(0, 0, W, H); s.drawImage(g.canvas, 0, 0);
    if (c.cbl > 0.05) { g.fillStyle = E.P.bg || '#000'; g.fillRect(0, 0, W, H); g.filter = 'blur(' + (c.cbl * B.a) + 'px)'; g.drawImage(s.canvas, 0, 0); g.filter = 'none'; }
    if (c.cgl > 0.01) { g.globalCompositeOperation = 'lighter'; g.globalAlpha = clamp(c.cgl, 0, 1); g.filter = 'blur(' + (22 * B.a) + 'px)'; g.drawImage(s.canvas, 0, 0); g.filter = 'none'; g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; }
  }
  if (c.vig > 0.01) {
    const r = Math.hypot(W, H) / 2 * (B.vz || 1), gr = g.createRadialGradient(W / 2, H / 2, r * 0.3, W / 2, H / 2, r);
    gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,' + clamp(c.vig, 0, 1) + ')'); g.fillStyle = gr; g.fillRect(0, 0, W, H);
  }
  if (c.tia > 0.01) { g.globalAlpha = clamp(c.tia, 0, 1) * 0.6; g.fillStyle = c.tintC; g.fillRect(0, 0, W, H); }
  g.restore();
}
function renderTo(g, W, H, t, opts) {
  opts = opts || {}; CURT = t;
  const P = E.P, sc = W / P.w, vz = opts.vz || 1;
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.filter = 'none'; g.globalCompositeOperation = 'source-over';
  g.fillStyle = P.bg || '#000'; g.fillRect(0, 0, W, H);
  const cam = opts.cam || camPose(t), B = { a: sc * vz, x: W / 2, y: H / 2, vz };
  const order = P.objects.slice(); // a clip that is joined with a transition is drawn right above the clip it fades in over
  P.objects.forEach(o => { if (o.tj && trJoinU(o, t)) { const ia = order.findIndex(q => q.id === o.tj.prev), ib = order.indexOf(o); if (ia >= 0 && ib < ia) { order.splice(ib, 1); order.splice(order.findIndex(q => q.id === o.tj.prev) + 1, 0, o); } } });
  order.forEach(o => {
    if (opts.only && opts.only.indexOf(o.id) < 0) return;
    if (!((visibleAt(o, t) || (o.tj && trJoinU(o, t))) && o.type !== 'null' && o.type !== 'camera' && o.type !== 'audio')) { o._q = null; return; }
    if (isMaskLayer(o)) { try { o._q = objQuad(o, wpose(o, t), cam); } catch (er) { o._q = null; } return; } // a mask is not drawn itself
    const m = o.mask && P.objects.find(q => q.id === o.mask.id);
    drawLayer(g, o, t, cam, B, m && visibleAt(m, t) ? m : null);
  });
  g.setTransform(1, 0, 0, 1, 0, 0);
  if (cam.cbl > 0.05 || cam.cgl > 0.01 || cam.vig > 0.01 || cam.tia > 0.01) postFx(g, W, H, cam, B);
  if (opts.overlay) overlay(g, t, cam, B, vz);
}
function zoomEff() { return (E.zoom || 1) * (E.vz || 1); }
// world positions of the on-screen handles of an object (corners + rotate knob)
const SIZABLE = { shape: 1, image: 1, video: 1, draw: 1 };
function handlePts(o) {
  const q = o._q; if (!q || q.length < 4) return null;
  const cx = (q[0].x + q[1].x + q[2].x + q[3].x) / 4, cy = (q[0].y + q[1].y + q[2].y + q[3].y) / 4;
  const mx = (q[0].x + q[1].x) / 2, my = (q[0].y + q[1].y) / 2;
  let dx = mx - cx, dy = my - cy; const L = Math.hypot(dx, dy) || 1; dx /= L; dy /= L;
  const off = 36 / zoomEff();
  const edges = [[0, 1, 'h', 2, 3], [1, 2, 'w', 3, 0], [2, 3, 'h', 0, 1], [3, 0, 'w', 1, 2]].map(([a, b, k, c, d]) => ({ x: (q[a].x + q[b].x) / 2, y: (q[a].y + q[b].y) / 2, k, ox: (q[c].x + q[d].x) / 2, oy: (q[c].y + q[d].y) / 2 }));
  return { c: { x: cx, y: cy }, edges, corners: q.map(p => ({ x: p.x, y: p.y })), rot: { x: mx + dx * off, y: my + dy * off }, top: { x: mx, y: my } };
}
function overlay(g, t, cam, B, vz) {
  const P = E.P, dpr = E.cv && E.cv.clientWidth ? E.cv.width / E.cv.clientWidth : 1;
  const P2 = (p) => [p.x * B.a + B.x, p.y * B.a + B.y];
  if (vz < 1) { // camera selected: show the real output frame, dim the rest
    const fw = P.w * B.a, fh = P.h * B.a;
    g.save(); g.fillStyle = 'rgba(4,5,12,.62)'; g.beginPath(); g.rect(0, 0, g.canvas.width, g.canvas.height); g.rect(B.x - fw / 2, B.y - fh / 2, fw, fh); g.fill('evenodd');
    g.strokeStyle = '#ffffff'; g.lineWidth = 2 * dpr; g.strokeRect(B.x - fw / 2, B.y - fh / 2, fw, fh); g.restore();
  }
  if (!E.cam) { // camera is off: show where the camera is looking (its focus frame), world is drawn untouched
    P.objects.forEach(c => {
      if (c.type !== 'camera' || !visibleAt(c, t)) return;
      const w = wpose(c, t), zf = Math.tan(30 * D2R) / Math.tan(clamp(w.fov, 8, 160) / 2 * D2R), D = Math.max(200, w.dist || FOC), dd = D + (w.z || 0), k = dd < D * 0.08 ? 1 : dd / (D * (w.sx || 1) * zf);
      const [cx, cy] = P2({ x: w.x, y: w.y }), hw = P.w / 2 * k * B.a, hh = P.h / 2 * k * B.a, sel = c.id === E.sel;
      g.save(); g.translate(cx, cy); g.rotate(w.rot * D2R); g.setLineDash([]);
      g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 5 * dpr; g.strokeRect(-hw, -hh, hw * 2, hh * 2);
      g.strokeStyle = '#4a2a12'; g.lineWidth = (sel ? 3.5 : 2.5) * dpr; g.strokeRect(-hw, -hh, hw * 2, hh * 2);
      const pl = 12 * dpr; g.beginPath(); g.moveTo(-pl, 0); g.lineTo(pl, 0); g.moveTo(0, -pl); g.lineTo(0, pl); g.stroke(); g.restore();
    });
  }
  if (E.playing) return; // while playing: only the camera frame (above) is shown, no handles
  P.objects.forEach(o => {
    if (!visibleAt(o, t)) return;
    const isSel = o.id === E.sel;
    if (o.type === 'null') {
      const w = wpose(o, t), p = proj(CAMD, w.x, w.y, w.z); if (!p) return;
      const [cx, cy] = P2(p);
      g.save(); g.translate(cx, cy); g.rotate(w.rot * D2R);
      g.strokeStyle = '#fbbf24'; g.lineWidth = isSel ? 2.5 : 1.5; g.setLineDash([6, 4]);
      g.strokeRect(-22, -22, 44, 44); g.setLineDash([]); g.beginPath(); g.moveTo(-14, 0); g.lineTo(14, 0); g.moveTo(0, -14); g.lineTo(0, 14); g.stroke();
      g.restore();
      o._q = [{ x: p.x - 28 / B.a, y: p.y - 28 / B.a }, { x: p.x + 28 / B.a, y: p.y - 28 / B.a }, { x: p.x + 28 / B.a, y: p.y + 28 / B.a }, { x: p.x - 28 / B.a, y: p.y + 28 / B.a }];
    } else if (o.type === 'camera') { o._q = null;
    } else if (isSel && o._q) {
      g.save(); g.strokeStyle = '#a78bfa'; g.lineWidth = 2 * dpr; g.fillStyle = '#fff';
      g.beginPath(); o._q.forEach((p, i) => { const [x, y] = P2(p); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.closePath(); g.stroke();
      if (!o.lock && !E.noHandles) {
        const h = handlePts(o);
        if (h) {
          const [tx, ty] = P2(h.top), [rx, ry] = P2(h.rot);
          g.beginPath(); g.moveTo(tx, ty); g.lineTo(rx, ry); g.stroke();
          g.lineWidth = 2 * dpr;
          h.corners.forEach(p => { const [x, y] = P2(p); g.beginPath(); g.arc(x, y, 7 * dpr, 0, 7); g.fill(); g.stroke(); });
          if (SIZABLE[o.type]) h.edges.forEach(p => { const [x, y] = P2(p); g.beginPath(); g.arc(x, y, 5.5 * dpr, 0, 7); g.fill(); g.stroke(); });
          g.beginPath(); g.arc(rx, ry, 8.5 * dpr, 0, 7); g.fillStyle = '#ec4899'; g.fill(); g.strokeStyle = '#fff'; g.stroke();
        }
      }
      g.restore();
    }
  });
  const gd = E.guides;
  if (gd) { // snap guide lines
    g.save(); g.strokeStyle = '#ffd84a'; g.lineWidth = 1.5 * dpr; g.setLineDash([]);
    const L = (x1, y1, x2, y2) => { g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); };
    const W = g.canvas.width, H = g.canvas.height, fx = P.w / 2 * B.a, fy = P.h / 2 * B.a;
    if (gd.vx) L(B.x, 0, B.x, H);
    if (gd.hy) L(0, B.y, W, B.y);
    if (gd.l) L(B.x - fx, 0, B.x - fx, H);
    if (gd.r) L(B.x + fx, 0, B.x + fx, H);
    if (gd.t) L(0, B.y - fy, W, B.y - fy);
    if (gd.b) L(0, B.y + fy, W, B.y + fy);
    g.restore();
  }
}
function hitTest(px, py, W, H) { // px,py in canvas-backing pixels
  const sc = W / E.P.w * (E.vz || 1), x = (px - W / 2) / sc, y = (py - H / 2) / sc;
  const L = E.P.objects;
  for (let i = L.length - 1; i >= 0; i--) {
    const o = L[i], q = o._q; if (!q || o.type === 'camera' || !visibleAt(o, E.t) || o.vis === false) continue;
    let ins = false;
    for (let a = 0, b = q.length - 1; a < q.length; b = a++) {
      if ((q[a].y > y) !== (q[b].y > y) && x < (q[b].x - q[a].x) * (y - q[a].y) / (q[b].y - q[a].y) + q[a].x) ins = !ins;
    }
    if (ins) return o;
  }
  return null;
}

/* ---------- canvas + preview ---------- */
function fitCanvas(stage) {
  const cv = E.cv, P = E.P, bw = stage.clientWidth - 16, bh = stage.clientHeight - 16;
  if (bw <= 0 || bh <= 0) return;
  const s = Math.min(bw / P.w, bh / P.h), cw = Math.floor(P.w * s), ch = Math.floor(P.h * s), dpr = Math.min(window.devicePixelRatio || 1, 2.25);
  cv.style.width = cw + 'px'; cv.style.height = ch + 'px';
  cv.width = Math.round(cw * dpr); cv.height = Math.round(ch * dpr);
  E.zoom = s; render();
}
function drawNow() {
  if (!E.P || !E.cv) return;
  const so = selObj(), tv = 1;
  if (E.vzc === undefined || E.playing) E.vzc = tv;
  else if (Math.abs(E.vzc - tv) > 0.004) E.vzc += (tv - E.vzc) * 0.35; else E.vzc = tv; // smooth zoom-out / zoom-in
  E.vz = E.vzc;
  renderTo(E.ctx, E.cv.width, E.cv.height, E.t, { overlay: true, vz: E.vz });
  if (E.vzc !== tv) render();
}
function render() { if (E.pend) return; E.pend = true; requestAnimationFrame(() => { E.pend = false; drawNow(); }); }
