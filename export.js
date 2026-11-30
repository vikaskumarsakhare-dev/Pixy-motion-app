'use strict';
/* ===== Export: fast path = phone's hardware H.264 encoder (WebCodecs); fallback = JPEG frames -> native encoder ===== */
function u8b64(u8) {
  let s = ''; const C = 0x8000;
  for (let i = 0; i < u8.length; i += C) s += String.fromCharCode.apply(null, u8.subarray(i, i + C));
  return btoa(s);
}
// length-prefixed (AVC) -> Annex B, prepend SPS/PPS taken from avcC description
function avcToAnnexB(buf, desc, key) {
  const out = []; const SC = [0, 0, 0, 1];
  let lenSize = 4;
  if (desc) {
    const d = new Uint8Array(desc.buffer ? desc.buffer.slice(desc.byteOffset, desc.byteOffset + desc.byteLength) : desc);
    lenSize = (d[4] & 3) + 1;
    if (key) {
      let p = 5, n = d[p++] & 31;
      for (let i = 0; i < n; i++) { const l = (d[p] << 8) | d[p + 1]; p += 2; out.push(...SC, ...d.subarray(p, p + l)); p += l; }
      n = d[p++];
      for (let i = 0; i < n; i++) { const l = (d[p] << 8) | d[p + 1]; p += 2; out.push(...SC, ...d.subarray(p, p + l)); p += l; }
    }
  }
  let p = 0;
  while (p + lenSize <= buf.length) {
    let l = 0; for (let i = 0; i < lenSize; i++) l = (l * 256) + buf[p + i];
    p += lenSize; out.push(...SC); for (let i = 0; i < l; i++) out.push(buf[p + i]); p += l;
  }
  return new Uint8Array(out);
}

/* ===== Video decoding for export: read the MP4 ourselves and decode with the phone's hardware decoder, frame after frame.
   No seeking per frame -> every output frame is a new video frame, and it is much faster. Anything unusual falls back to the old way. ===== */
function mkReader(f) {
  return blobOf(f).then(() => {
    const b = BLOBO.get(f);
    if (b) return { size: b.size, read: (s, l) => b.slice(s, s + l).arrayBuffer() };
    return fetch(mediaURL(f), { headers: { Range: 'bytes=0-1' } }).then(r => {
      const m = /\/(\d+)$/.exec(r.headers.get('content-range') || ''); if (!m) throw 0; const size = +m[1];
      return { size, read: (s, l) => fetch(mediaURL(f), { headers: { Range: 'bytes=' + s + '-' + (Math.min(size, s + l) - 1) } }).then(x => x.arrayBuffer()) };
    });
  });
}
async function parseMp4(rd) {
  const tag = (d, p) => String.fromCharCode(d.getUint8(p), d.getUint8(p + 1), d.getUint8(p + 2), d.getUint8(p + 3));
  let pos = 0, moov = null;
  while (pos < rd.size - 8) {
    const h = new DataView(await rd.read(pos, 16)); let sz = h.getUint32(0), hl = 8; const ty = tag(h, 4);
    if (sz === 1) { sz = h.getUint32(8) * 4294967296 + h.getUint32(12); hl = 16; } else if (sz === 0) sz = rd.size - pos;
    if (sz < 8) break;
    if (ty === 'moov') { moov = await rd.read(pos + hl, sz - hl); break; }
    pos += sz;
  }
  if (!moov) return null;
  const D = new DataView(moov), U8 = new Uint8Array(moov);
  const kids = (s, e) => { const r = []; let p = s; while (p + 8 <= e) { let sz = D.getUint32(p), hl = 8; if (sz === 1) { sz = D.getUint32(p + 8) * 4294967296 + D.getUint32(p + 12); hl = 16; } if (sz < 8 || p + sz > e) break; r.push({ t: tag(D, p + 4), s: p + hl, e: p + sz }); p += sz; } return r; };
  const find = (l, t) => l.find(x => x.t === t);
  let trak = null;
  for (const k of kids(0, moov.byteLength)) {
    if (k.t !== 'trak') continue; const md = find(kids(k.s, k.e), 'mdia'); if (!md) continue; const hd = find(kids(md.s, md.e), 'hdlr');
    if (hd && tag(D, hd.s + 8) === 'vide') { trak = k; break; }
  }
  if (!trak) return null;
  const tk = kids(trak.s, trak.e), tkhd = find(tk, 'tkhd'), mdia = find(tk, 'mdia'), mk = kids(mdia.s, mdia.e), mdhd = find(mk, 'mdhd'), minf = find(mk, 'minf');
  if (!tkhd || !mdhd || !minf) return null;
  const stbl = find(kids(minf.s, minf.e), 'stbl'); if (!stbl) return null; const sb = kids(stbl.s, stbl.e);
  const mo = tkhd.s + (D.getUint8(tkhd.s) === 1 ? 52 : 40), ma = D.getInt32(mo) / 65536, mb = D.getInt32(mo + 4) / 65536;
  if (Math.abs(mb) > 0.1 || ma < 0.9) return null; // rotated / mirrored clips: old way
  const ts = D.getUint32(mdhd.s + (D.getUint8(mdhd.s) === 1 ? 20 : 12));
  const sd = find(sb, 'stsd'); if (!sd) return null;
  const es = sd.s + 8, esz = D.getUint32(es), et = tag(D, es + 4), cs = es + 8;
  if (et !== 'avc1' && et !== 'avc3') return null;
  const W = D.getUint16(cs + 24), H = D.getUint16(cs + 26), avcC = find(kids(cs + 78, es + esz), 'avcC'); if (!avcC) return null;
  const desc = U8.slice(avcC.s, avcC.e), hx = n => (n < 16 ? '0' : '') + n.toString(16), codec = 'avc1.' + hx(desc[1]) + hx(desc[2]) + hx(desc[3]);
  const stts = find(sb, 'stts'), stsz = find(sb, 'stsz'), stsc = find(sb, 'stsc'), stco = find(sb, 'stco') || find(sb, 'co64'), stss = find(sb, 'stss'), ctts = find(sb, 'ctts');
  if (!stts || !stsz || !stsc || !stco) return null;
  const n = D.getUint32(stsz.s + 8), fixed = D.getUint32(stsz.s + 4), size = new Uint32Array(n);
  for (let i = 0; i < n; i++) size[i] = fixed || D.getUint32(stsz.s + 12 + i * 4);
  const dts = new Float64Array(n); { let p = stts.s + 8, c = D.getUint32(stts.s + 4), i = 0, t = 0; while (c-- > 0 && i < n) { let cnt = D.getUint32(p), dl = D.getUint32(p + 4); p += 8; while (cnt-- > 0 && i < n) { dts[i++] = t; t += dl; } } }
  const cto = new Float64Array(n); if (ctts) { let p = ctts.s + 8, c = D.getUint32(ctts.s + 4), i = 0; while (c-- > 0 && i < n) { let cnt = D.getUint32(p); const of = D.getInt32(p + 4); p += 8; while (cnt-- > 0 && i < n) cto[i++] = of; } }
  let shift = 0; { const ed = find(tk, 'edts'), el = ed && find(kids(ed.s, ed.e), 'elst'); if (el) { const v = D.getUint8(el.s), c = D.getUint32(el.s + 4); let p = el.s + 8; for (let i = 0; i < c; i++) { const mt = v === 1 ? D.getInt32(p + 12) : D.getInt32(p + 4); p += v === 1 ? 20 : 12; if (mt >= 0) { shift = mt; break; } } } }
  const off = new Float64Array(n); { const cn = D.getUint32(stco.s + 4), c64 = stco.t === 'co64', sc = D.getUint32(stsc.s + 4); let si = 0, ci = 0, ri = 0;
    const run = k => ({ first: D.getUint32(stsc.s + 8 + k * 12), per: D.getUint32(stsc.s + 12 + k * 12) });
    for (ci = 0; ci < cn && si < n; ci++) { while (ri + 1 < sc && run(ri + 1).first <= ci + 1) ri++; const per = run(ri).per; let o = c64 ? D.getUint32(stco.s + 8 + ci * 8) * 4294967296 + D.getUint32(stco.s + 12 + ci * 8) : D.getUint32(stco.s + 8 + ci * 4); for (let k = 0; k < per && si < n; k++) { off[si] = o; o += size[si]; si++; } } if (si < n) return null; }
  const key = new Uint8Array(n); if (stss) { const c = D.getUint32(stss.s + 4); for (let i = 0; i < c; i++) { const x = D.getUint32(stss.s + 8 + i * 4) - 1; if (x >= 0 && x < n) key[x] = 1; } } else key.fill(1);
  if (!key[0]) return null;
  const pts = new Float64Array(n); let mn = 1e18; for (let i = 0; i < n; i++) { pts[i] = (dts[i] + cto[i] - shift) * 1e6 / ts; if (pts[i] < mn) mn = pts[i]; }
  const off0 = mn < 0 ? -mn : 0; for (let i = 0; i < n; i++) pts[i] = Math.round(pts[i] + off0);
  const order = Int32Array.from({ length: n }, (_, i) => i).sort((a, b) => pts[a] - pts[b]), tsS = new Float64Array(n); for (let i = 0; i < n; i++) tsS[i] = pts[order[i]];
  for (let i = 1; i < n; i++) if (tsS[i] === tsS[i - 1]) return null;
  const keys = []; for (let i = 0; i < n; i++) if (key[i]) keys.push(i);
  return { codec, desc, w: W, h: H, n, off, size, pts, key, order, tsS, keys, off0 };
}
class VDec {
  constructor(rd, m) { this.rd = rd; this.m = m; this.q = []; this.next = 0; this.cur = null; this.err = null; this.buf = null; this.skipTo = null; this.fresh = true; this.mk(); }
  mk() {
    this.dec = new VideoDecoder({ output: f => { if (this.skipTo != null && f.timestamp < this.skipTo) f.close(); else this.q.push(f); }, error: e => { this.err = e; } });
    this.dec.configure({ codec: this.m.codec, description: this.m.desc, codedWidth: this.m.w, codedHeight: this.m.h, hardwareAcceleration: this.m.hw || 'no-preference' });
  }
  drop() { this.q.forEach(f => f.close()); this.q = []; }
  async seek(k, T) { this.drop(); try { this.dec.reset(); } catch (e) {} this.mk(); this.next = k; this.skipTo = T; this.buf = null; this.flushed = false; }
  async bytes(i) {
    const m = this.m, b = this.buf;
    if (!b || m.off[i] < b.s || m.off[i] + m.size[i] > b.s + b.ab.byteLength) { const l = Math.max(3e6, m.size[i]); this.buf = { s: m.off[i], ab: new Uint8Array(await this.rd.read(m.off[i], l)) }; }
    const bb = this.buf, st = m.off[i] - bb.s; return bb.ab.subarray(st, st + m.size[i]);
  }
  async frameAt(sec) {
    const m = this.m, p = sec * 1e6 + m.off0 + 1500; let lo = 0, hi = m.n - 1, k = 0;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (m.tsS[mid] <= p) { k = mid; lo = mid + 1; } else hi = mid - 1; }
    const T = m.tsS[k], J = m.order[k]; if (this.cur && this.cur.timestamp === T) return this.cur;
    let kk = 0; { let a = 0, b = m.keys.length - 1; while (a <= b) { const mid = (a + b) >> 1; if (m.keys[mid] <= J) { kk = m.keys[mid]; a = mid + 1; } else b = mid - 1; } }
    if (this.fresh || (this.cur && this.cur.timestamp > T) || kk > this.next + 2) { this.fresh = false; if (this.cur) { this.cur.close(); this.cur = null; } await this.seek(kk, T); }
    const F = Math.min(m.n - 1, J + 8);
    while (this.next <= F) {
      if (this.err) throw this.err; const i = this.next++, d = await this.bytes(i);
      this.dec.decode(new EncodedVideoChunk({ type: m.key[i] ? 'key' : 'delta', timestamp: m.pts[i], data: d }));
      while (this.dec.decodeQueueSize > 12) { await new Promise(r => setTimeout(r, 1)); if (this.err) throw this.err; }
    }
    if (F === m.n - 1 && !this.flushed) { this.flushed = true; await this.dec.flush(); }
    const t0 = performance.now();
    while (!this.q.some(f => f.timestamp >= T) && !this.flushed && performance.now() - t0 < 4000) { if (this.err) throw this.err; await new Promise(r => setTimeout(r, 1)); }
    let pick = null; while (this.q.length && this.q[0].timestamp <= T) { if (pick) pick.close(); pick = this.q.shift(); }
    if (!pick) return this.cur;
    if (this.cur) this.cur.close(); this.cur = pick; return pick;
  }
  close() { try { this.drop(); if (this.cur) this.cur.close(); this.cur = null; this.dec.close(); } catch (e) {} }
}
async function vdecOpen(o) {
  if (o._vd !== undefined) return o._vd || null;
  o._vd = false;
  try {
    if (!window.VideoDecoder || !window.EncodedVideoChunk) return null;
    const rd = await mkReader(o.file), m = await parseMp4(rd); if (!m) return null;
    const base = { codec: m.codec, description: m.desc, codedWidth: m.w, codedHeight: m.h };
    let sup = await VideoDecoder.isConfigSupported(Object.assign({ hardwareAcceleration: 'prefer-hardware' }, base)); m.hw = 'prefer-hardware';
    if (!sup || !sup.supported) { sup = await VideoDecoder.isConfigSupported(base); m.hw = 'no-preference'; }
    if (!sup || !sup.supported) return null;
    o._vd = new VDec(rd, m);
  } catch (er) { o._vd = false; }
  return o._vd || null;
}

const Exp = {
  cancel: false,
  async decodeFrames(t) {
    for (const o of E.P.objects) {
      if (o.type !== 'video') continue;
      if (!visibleAt(o, t)) { o._vf = null; if (o._vd && t > endOf(o)) { o._vd.close(); o._vd = false; } continue; }
      const d = await vdecOpen(o); if (!d) { o._vf = null; continue; }
      try { o._vf = await d.frameAt(Math.max(0, vidTime(o, t))); } catch (er) { d.close(); o._vd = false; o._vf = null; }
    }
  },
  closeDecoders() { (E.P ? E.P.objects : []).forEach(o => { if (o._vd) { try { o._vd.close(); } catch (er) {} } o._vd = undefined; o._vf = null; }); },
  seekVideos(t) {
    const jobs = [];
    E.P.objects.forEach(o => {
      if (o.type !== 'video' || !visibleAt(o, t) || o._vf) return;
      const v = vidOf(o), want = Math.min(vidTime(o, t), (v.duration || 1e9) - 0.01);
      if (v.readyState < 1) return;
      if (Math.abs(v.currentTime - want) < 0.001 && v.readyState >= 2) return;
      jobs.push(new Promise(res => {
        const done = () => { v.removeEventListener('seeked', done); res(); };
        v.addEventListener('seeked', done); v.currentTime = want; setTimeout(done, 1500);
      }));
    });
    return jobs.length ? Promise.all(jobs) : Promise.resolve();
  },
  prepVideos() {
    const jobs = [];
    E.P.objects.forEach(o => {
      if (o.type !== 'video') return;
      const v = vidOf(o); if (v.readyState >= 2) return;
      jobs.push(new Promise(res => { const d = () => { v.removeEventListener('loadeddata', d); res(); }; v.addEventListener('loadeddata', d); setTimeout(d, 20000); }));
    });
    return Promise.all(jobs);
  },
  // Mix every sound (audio layers + the sound of videos) into one stereo track and hand it to the native AAC encoder.
  async prepAudio(prog) {
    const N = window.PixyNative, P = E.P;
    if (!N || !N.audioStart) return false;
    try { N.audioClear(); } catch (e) {}
    const src = P.objects.filter(o => (o.type === 'audio' || (o.type === 'video' && !o.mute)) && o.vis !== false && !o.mute && o.t0 < P.dur);
    if (!src.length) return false;
    const SR = 44100, total = Math.ceil(P.dur * SR), Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!Ctx) return false;
    const ctx = new Ctx(2, total, SR); let used = 0;
    for (let i = 0; i < src.length; i++) {
      const o = src[i]; if (this.cancel) return false;
      try {
        const buf = await (await fetch(mediaURL(o.file))).arrayBuffer();
        const ab = await new Promise((res, rej) => { const p = ctx.decodeAudioData(buf, res, rej); if (p && p.catch) p.catch(rej); });
        const s = ctx.createBufferSource(); s.buffer = ab; const sp = clamp(o.speed || 1, 0.25, 4); s.playbackRate.value = sp;
        const g = ctx.createGain(), t0 = o.t0, t1 = Math.min(endOf(o), P.dur), len = t1 - t0, vol = o.type === 'audio' && o.vol != null ? o.vol : 1;
        const fi = Math.min(o.fin || 0, len / 2), fo = Math.min(o.fout || 0, len / 2);
        g.gain.setValueAtTime(fi > 0 ? 0 : vol, t0); if (fi > 0) g.gain.linearRampToValueAtTime(vol, t0 + fi);
        if (fo > 0) { g.gain.setValueAtTime(vol, t1 - fo); g.gain.linearRampToValueAtTime(0, t1); }
        s.connect(g); g.connect(ctx.destination); s.start(t0, Math.min(o.vo || 0, Math.max(0, ab.duration - 0.01))); s.stop(t1); used++;
      } catch (e) { /* this file has no sound or cannot be read: skip it */ }
      prog && prog((i + 1) / src.length * 0.5);
    }
    if (!used) return false;
    const out = await ctx.startRendering(), L = out.getChannelData(0), R = out.numberOfChannels > 1 ? out.getChannelData(1) : L;
    if (!N.audioStart(SR, 2)) return false;
    const CH = 16384, pcm = new Int16Array(CH * 2);
    for (let p = 0; p < total; p += CH) {
      if (this.cancel) { N.audioClear(); return false; }
      const n = Math.min(CH, total - p);
      for (let k = 0; k < n; k++) { pcm[2 * k] = Math.max(-1, Math.min(1, L[p + k])) * 32767; pcm[2 * k + 1] = Math.max(-1, Math.min(1, R[p + k])) * 32767; }
      if (!N.audioChunk(u8b64(new Uint8Array(pcm.buffer, 0, n * 4)))) { N.audioClear(); return false; }
      if ((p / CH) % 8 === 0) { prog && prog(0.5 + 0.5 * p / total); await new Promise(r => setTimeout(r, 0)); }
    }
    const ok = N.audioFinish(); if (!ok) N.audioClear();
    return !!ok;
  },
  size(q) {
    const P = E.P, asp = P.w / P.h; let w, h;
    if (asp >= 1) { h = q; w = Math.round(q * asp); } else { w = q; h = Math.round(q / asp); }
    return [w - (w % 2), h - (h % 2)];
  },
  // Fast path. Returns the saved path, null if cancelled, or throws 'nofast' when this phone cannot do it.
  async runFast(q, name, prog) {
    const N = window.PixyNative, P = E.P, fps = P.fps || 30, [W, H] = this.size(q);
    if (!window.VideoEncoder || !window.VideoFrame || !N.exportStartRaw) throw new Error('nofast');
    await this.prepVideos();
    const cfg = { codec: 'avc1.42002a', width: W, height: H, bitrate: Math.round(Math.min(W * H * fps * 0.12, 16e6)), framerate: fps, hardwareAcceleration: 'prefer-hardware', avc: { format: 'annexb' } };
    let sup; try { sup = await VideoEncoder.isConfigSupported(cfg); } catch (e) { throw new Error('nofast'); }
    if (!sup || !sup.supported) throw new Error('nofast');
    if (!N.exportStartRaw(W, H, fps, name)) throw new Error('nofast');
    let err = null, sent = 0;
    const enc = new VideoEncoder({
      output: (chunk, meta) => {
        try {
          const buf = new Uint8Array(chunk.byteLength); chunk.copyTo(buf);
          const desc = meta && meta.decoderConfig && meta.decoderConfig.description;
          const key = chunk.type === 'key', data = desc ? avcToAnnexB(buf, desc, key) : buf;
          if (!N.exportChunk(u8b64(data), key, Math.round(chunk.timestamp))) err = new Error('chunk'); else sent++;
        } catch (e) { err = e; }
      },
      error: e => { err = e; }
    });
    try {
      enc.configure(cfg);
      const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
      const g = cv.getContext('2d'), total = Math.max(1, Math.round(P.dur * fps));
      N.keepAwake(true); pauseVideos(); E.playing = false;
      for (let i = 0; i < total; i++) {
        if (this.cancel) { try { enc.close(); } catch (e) {} N.exportCancel(); N.keepAwake(false); return null; }
        if (err) throw err;
        const t = i / fps;
        await this.decodeFrames(t); await this.seekVideos(t);
        renderTo(g, W, H, t, {});
        const vf = new VideoFrame(cv, { timestamp: Math.round(i * 1e6 / fps) });
        enc.encode(vf, { keyFrame: i % 30 === 0 }); vf.close();
        while (enc.encodeQueueSize > 4) await new Promise(r => setTimeout(r, 2));
        if (i % 4 === 0) { prog(i / total); await new Promise(r => setTimeout(r, 0)); }
      }
      await enc.flush(); enc.close();
      if (err || sent === 0) throw err || new Error('empty');
      const out = N.exportFinishRaw(); N.keepAwake(false);
      if (!out) throw new Error('finish');
      return out;
    } catch (e) {
      try { enc.close(); } catch (x) {}
      try { N.exportCancel(); } catch (x) {}
      N.keepAwake(false);
      throw new Error('nofast');
    }
  },
  // Safe path: every frame as JPEG -> native encoder
  async runSlow(q, name, prog) {
    const N = window.PixyNative, P = E.P, fps = P.fps || 30, [W, H] = this.size(q);
    await this.prepVideos();
    if (!N || !N.exportStart(W, H, fps, name)) throw new Error('start');
    N.keepAwake(true); pauseVideos(); E.playing = false;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const g = cv.getContext('2d'), total = Math.max(1, Math.round(P.dur * fps));
    try {
      for (let i = 0; i < total; i++) {
        if (this.cancel) { N.exportCancel(); N.keepAwake(false); return null; }
        const t = i / fps;
        await this.decodeFrames(t); await this.seekVideos(t);
        renderTo(g, W, H, t, {});
        const d = cv.toDataURL('image/jpeg', 0.88);
        if (!N.exportFrame(d.slice(d.indexOf(',') + 1))) throw new Error('frame');
        if (i % 4 === 0) { prog(i / total); await new Promise(r => setTimeout(r, 0)); }
      }
      const out = N.exportFinish(); N.keepAwake(false);
      if (!out) throw new Error('finish');
      return out;
    } catch (e) { try { N.exportCancel(); } catch (x) {} N.keepAwake(false); throw e; }
  },
  async run(q, name, prog) {
    this.cancel = false;
    const em = document.getElementById('exmsg'), eb = document.getElementById('exbar');
    try { if (em) em.textContent = tr('audmix') + '…'; await this.prepAudio(p => { if (eb) eb.style.width = Math.round(p * 100) + '%'; }); } catch (e) { try { window.PixyNative.audioClear(); } catch (x) {} }
    if (this.cancel) { try { window.PixyNative.audioClear(); } catch (x) {} return null; }
    try {
      try { return await this.runFast(q, name, prog); }
      catch (e) { if (this.cancel) return null; if (e.message !== 'nofast') throw e; }
      this.closeDecoders();
      return await this.runSlow(q, name, prog);
    } finally { this.closeDecoders(); }
  }
};
