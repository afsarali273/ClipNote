'use strict';
// Fast export: decode the recording with WebCodecs, draw every output frame straight away and encode it
// with the hardware H.264 encoder, instead of playing the video through once in real time.
//
//   demux (MediaRecorder MP4 or WebM) -> VideoDecoder -> FrameSource.at(t) -> [editor draws the frame]
//   -> VideoEncoder (H.264) + AudioEncoder (AAC) -> Mp4Writer (one non-fragmented MP4, index at the front)
//
// Anything this module cannot handle throws, and the editor falls back to the real-time export.
(function () {
  // container colour info (ISO 23091 codes) -> VideoColorSpaceInit; decoding without it can shift the colours
  function colorSpace(prim, trc, mat, full) {
    const P = { 1: 'bt709', 5: 'bt470bg', 6: 'smpte170m', 9: 'bt2020' }, T = { 1: 'bt709', 6: 'smpte170m', 8: 'linear', 13: 'iec61966-2-1' }, M = { 0: 'rgb', 1: 'bt709', 5: 'bt470bg', 6: 'smpte170m', 9: 'bt2020-ncl' };
    const cs = {}; if (P[prim]) cs.primaries = P[prim]; if (T[trc]) cs.transfer = T[trc]; if (M[mat]) cs.matrix = M[mat]; if (full != null) cs.fullRange = !!full;
    return Object.keys(cs).length ? cs : undefined;
  }

  // ------------------------------------------------------------------ demux: MediaRecorder MP4 (fragmented)
  function demuxMp4(buf) {
    const b = new Uint8Array(buf), dv = new DataView(buf);
    const u32 = (o) => dv.getUint32(o), u64 = (o) => dv.getUint32(o) * 4294967296 + dv.getUint32(o + 4);
    const type = (o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
    function* boxes(o, end) {
      while (o + 8 <= end) {
        let size = u32(o), h = 8; const t = type(o + 4);
        if (size === 1) { size = u64(o + 8); h = 16; } else if (size === 0) size = end - o;
        if (size < h) return;
        yield { t, o, c: o + h, end: Math.min(end, o + size) }; o += size;
      }
    }
    const find = (o, end, t) => { for (const x of boxes(o, end)) if (x.t === t) return x; return null; };
    const tracks = {}; // id -> track
    let trex = {};
    const moov = find(0, b.length, 'moov'); if (!moov) throw new Error('no moov');
    for (const x of boxes(moov.c, moov.end)) {
      if (x.t === 'mvex') for (const y of boxes(x.c, x.end)) if (y.t === 'trex') trex[u32(y.c + 4)] = { dur: u32(y.c + 12), size: u32(y.c + 16), flags: u32(y.c + 20) };
      if (x.t !== 'trak') continue;
      const tkhd = find(x.c, x.end, 'tkhd'), mdia = find(x.c, x.end, 'mdia');
      const id = u32(tkhd.c + (b[tkhd.c] === 1 ? 20 : 12));
      const mdhd = find(mdia.c, mdia.end, 'mdhd'), hdlr = find(mdia.c, mdia.end, 'hdlr');
      const ts = u32(mdhd.c + (b[mdhd.c] === 1 ? 20 : 12)), kind = type(hdlr.c + 8);
      if (kind !== 'vide') continue;
      const minf = find(mdia.c, mdia.end, 'minf'), stbl = find(minf.c, minf.end, 'stbl');
      const stsd = find(stbl.c, stbl.end, 'stsd'), e = boxes(stsd.c + 8, stsd.end).next().value;
      const width = dv.getUint16(e.c + 24), height = dv.getUint16(e.c + 26);
      let codec = null, description;
      if (e.t === 'avc1' || e.t === 'avc3') {
        const avcC = find(e.c + 78, e.end, 'avcC'); if (!avcC) throw new Error('no avcC');
        description = b.slice(avcC.c, avcC.end);
        codec = e.t + '.' + [1, 2, 3].map(i => description[i].toString(16).padStart(2, '0')).join('');
      } else throw new Error('unsupported MP4 video codec ' + e.t);
      const tr = tracks[id] = { codec, description, width, height, timescale: ts, samples: [] };
      const colr = find(e.c + 78, e.end, 'colr');
      if (colr && type(colr.c) === 'nclx') tr.colorSpace = colorSpace(dv.getUint16(colr.c + 4), dv.getUint16(colr.c + 6), dv.getUint16(colr.c + 8), b[colr.c + 10] >> 7);
      // a regular (non-fragmented) file, e.g. an earlier export, keeps its samples in the sample tables
      const stsz = find(stbl.c, stbl.end, 'stsz');
      const n = stsz ? u32(stsz.c + 8) : 0;
      if (n > 0) {
        const fixed = u32(stsz.c + 4), size = (i) => fixed || u32(stsz.c + 12 + i * 4);
        const co = find(stbl.c, stbl.end, 'stco'), c64 = find(stbl.c, stbl.end, 'co64');
        const chunkOff = (i) => co ? u32(co.c + 8 + i * 4) : u64(c64.c + 8 + i * 8), nChunks = co ? u32(co.c + 4) : u32(c64.c + 4);
        const stsc = find(stbl.c, stbl.end, 'stsc'), sc = []; for (let i = 0, m = u32(stsc.c + 4); i < m; i++) sc.push([u32(stsc.c + 8 + i * 12) - 1, u32(stsc.c + 12 + i * 12)]);
        const stts = find(stbl.c, stbl.end, 'stts'), durs = []; for (let i = 0, m = u32(stts.c + 4); i < m; i++) for (let k = u32(stts.c + 8 + i * 8); k > 0; k--) durs.push(u32(stts.c + 12 + i * 8));
        const ctts = find(stbl.c, stbl.end, 'ctts'), cts = []; if (ctts) for (let i = 0, m = u32(ctts.c + 4); i < m; i++) for (let k = u32(ctts.c + 8 + i * 8); k > 0; k--) cts.push(dv.getInt32(ctts.c + 12 + i * 8));
        const stss = find(stbl.c, stbl.end, 'stss'), sync = stss ? new Set(Array.from({ length: u32(stss.c + 4) }, (_, i) => u32(stss.c + 8 + i * 4) - 1)) : null;
        let s = 0, time = 0;
        for (let ch = 0, e = 0; ch < nChunks && s < n; ch++) {
          while (e + 1 < sc.length && sc[e + 1][0] <= ch) e++;
          let off = chunkOff(ch);
          for (let k = 0; k < sc[e][1] && s < n; k++, s++) {
            const sz = size(s);
            tr.samples.push({ ts: (time + (cts[s] || 0)) / ts * 1e6, key: sync ? sync.has(s) : true, data: b.subarray(off, off + sz) });
            off += sz; time += durs[s] || 0;
          }
        }
      }
    }
    const ids = Object.keys(tracks); if (!ids.length) throw new Error('no video track');
    for (const moof of boxes(0, b.length)) {
      if (moof.t !== 'moof') continue;
      for (const traf of boxes(moof.c, moof.end)) {
        if (traf.t !== 'traf') continue;
        let tr = null, base = moof.o, dDur, dSize, dFlags, time = 0;
        for (const x of boxes(traf.c, traf.end)) {
          const fl = u32(x.c) & 0xffffff;
          if (x.t === 'tfhd') {
            const id = u32(x.c + 4); tr = tracks[id]; const d = trex[id] || {}; dDur = d.dur; dSize = d.size; dFlags = d.flags;
            let p = x.c + 8;
            if (fl & 1) { base = u64(p); p += 8; }
            if (fl & 2) p += 4;
            if (fl & 8) { dDur = u32(p); p += 4; }
            if (fl & 0x10) { dSize = u32(p); p += 4; }
            if (fl & 0x20) { dFlags = u32(p); p += 4; }
          } else if (x.t === 'tfdt') time = b[x.c] === 1 ? u64(x.c + 4) : u32(x.c + 4);
          else if (x.t === 'trun' && tr) {
            const n = u32(x.c + 4); let p = x.c + 8, off = base, first = null;
            if (fl & 1) { off = base + dv.getInt32(p); p += 4; }
            if (fl & 4) { first = u32(p); p += 4; }
            for (let i = 0; i < n; i++) {
              let dur = dDur, size = dSize, flags = i === 0 && first != null ? first : dFlags, cts = 0;
              if (fl & 0x100) { dur = u32(p); p += 4; }
              if (fl & 0x200) { size = u32(p); p += 4; }
              if (fl & 0x400) { flags = u32(p); p += 4; }
              if (fl & 0x800) { cts = dv.getInt32(p); p += 4; }
              tr.samples.push({ ts: (time + cts) / tr.timescale * 1e6, key: !(flags & 0x10000), data: b.subarray(off, off + size) });
              off += size; time += dur;
            }
          }
        }
      }
    }
    const tr = tracks[ids[0]]; if (!tr.samples.length) throw new Error('empty video track');
    return tr;
  }

  // ------------------------------------------------------------------ demux: MediaRecorder WebM
  function demuxWebm(buf) {
    const b = new Uint8Array(buf);
    let p = 0;
    const vint = (keepMarker) => {
      const x = b[p]; let len = 1, m = 0x80; while (len <= 8 && !(x & m)) { len++; m >>= 1; }
      if (len > 8) throw new Error('bad EBML');
      let v = keepMarker ? x : x & (m - 1), all1 = v === m - 1;
      for (let i = 1; i < len; i++) { v = v * 256 + b[p + i]; if (b[p + i] !== 0xff) all1 = false; }
      p += len; return keepMarker ? v : (all1 ? -1 : v);
    };
    const uint = (o, n) => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + b[o + i]; return v; };
    const MASTER = new Set([0x18538067, 0x1654AE6B, 0xAE, 0xE0, 0x55B0, 0x1F43B675, 0xA0, 0x1549A966]);
    const tracks = {}; let cur = null, scale = 1e6, cluster = 0;
    while (p < b.length - 2) {
      const id = vint(true), size = vint(false), c = p;
      if (MASTER.has(id)) { if (id === 0xAE) cur = {}; continue; } // step inside (works for unknown sizes too)
      if (size < 0) throw new Error('unknown-size leaf');
      const end = c + size;
      switch (id) {
        case 0xD7: cur.num = uint(c, size); tracks[cur.num] = cur; break;
        case 0x83: cur.type = uint(c, size); break;
        case 0x86: cur.codecId = new TextDecoder().decode(b.subarray(c, end)); break;
        case 0x63A2: cur.priv = b.slice(c, end); break;
        case 0xB0: cur.width = uint(c, size); break;
        case 0xBA: cur.height = uint(c, size); break;
        case 0x55B1: cur.mat = uint(c, size); break;
        case 0x55B9: cur.range = uint(c, size); break;
        case 0x55BA: cur.trc = uint(c, size); break;
        case 0x55BB: cur.prim = uint(c, size); break;
        case 0x2AD7B1: scale = uint(c, size); break;
        case 0xE7: cluster = uint(c, size); break;
        case 0xA3: case 0xA1: {
          p = c; const num = vint(false), tr = tracks[num];
          if (tr && tr.type === 1) {
            const rel = (b[p] << 24 >> 16) | b[p + 1], flags = b[p + 2];
            if (flags & 0x06) throw new Error('laced video block');
            (tr.samples || (tr.samples = [])).push({ ts: (cluster + rel) * scale / 1000, key: id === 0xA3 ? !!(flags & 0x80) : false, data: b.subarray(p + 3, end) });
          }
          break;
        }
      }
      p = end;
    }
    const tr = Object.values(tracks).find(t => t.type === 1 && t.samples && t.samples.length);
    if (!tr) throw new Error('no video track');
    const codec = { V_VP8: 'vp8', V_VP9: 'vp09.00.10.08', V_AV1: 'av01.0.08M.08', 'V_MPEG4/ISO/AVC': null }[tr.codecId];
    if (codec === undefined) throw new Error('unsupported WebM codec ' + tr.codecId);
    let out = { codec, width: tr.width, height: tr.height, samples: tr.samples, colorSpace: colorSpace(tr.prim, tr.trc, tr.mat, tr.range === 2 ? 1 : tr.range === 1 ? 0 : null) };
    if (tr.codecId === 'V_MPEG4/ISO/AVC') out = { ...out, description: tr.priv, codec: 'avc1.' + [1, 2, 3].map(i => tr.priv[i].toString(16).padStart(2, '0')).join('') };
    if (!out.samples[0].key) out.samples[0].key = true; // the first block is always a key frame
    return out;
  }

  function demux(buf) {
    const h = new Uint8Array(buf, 0, 12), tag = String.fromCharCode(...h.subarray(4, 8));
    const tr = tag === 'ftyp' ? demuxMp4(buf) : (h[0] === 0x1A && h[1] === 0x45 ? demuxWebm(buf) : null);
    if (!tr) throw new Error('unknown container');
    const t0 = Math.min(...tr.samples.slice(0, 8).map(s => s.ts)); // timeline starts at the first frame, like <video>
    for (const s of tr.samples) s.ts -= t0;
    return tr;
  }

  // ------------------------------------------------------------------ decoding: frame at time t
  class FrameSource {
    constructor(track) { this.tr = track; this.i = 0; this.q = []; this.cur = null; this.err = null; this.done = false; this.flushing = null; this.wake = null; }
    async open(startUs) {
      const tr = this.tr, cfg = { codec: tr.codec, codedWidth: tr.width, codedHeight: tr.height, optimizeForLatency: false };
      if (tr.description) cfg.description = tr.description;
      if (tr.colorSpace) cfg.colorSpace = tr.colorSpace;
      const sup = await VideoDecoder.isConfigSupported(cfg).catch(() => ({ supported: false }));
      if (!sup.supported) throw new Error('cannot decode ' + tr.codec);
      const ping = () => { const w = this.wake; this.wake = null; if (w) w(); };
      this.dec = new VideoDecoder({ output: (f) => { this.q.push(f); ping(); }, error: (e) => { this.err = e; ping(); } });
      this.dec.addEventListener('dequeue', ping);
      this.dec.configure(cfg);
      this.ping = ping;
      // start decoding at the last key frame at or before the start
      let k = 0; for (let i = 0; i < tr.samples.length && tr.samples[i].ts <= startUs + 1; i++) if (tr.samples[i].key) k = i;
      this.i = k;
    }
    pump() {
      const s = this.tr.samples;
      while (this.i < s.length && this.dec.decodeQueueSize < 8 && this.q.length < 8) {
        const x = s[this.i++]; this.dec.decode(new EncodedVideoChunk({ type: x.key ? 'key' : 'delta', timestamp: Math.round(x.ts), data: x.data }));
      }
      if (this.i >= s.length && !this.flushing) this.flushing = this.dec.flush().then(() => { this.done = true; this.ping(); }, (e) => { this.err = this.err || e; this.ping(); });
    }
    // the frame on screen at time t (µs): the last one that starts at or before t (the first frame before it starts)
    async at(t) {
      for (;;) {
        if (this.err) throw this.err;
        while (this.q.length && (!this.cur || this.q[0].timestamp <= t + 500)) { if (this.cur) this.cur.close(); this.cur = this.q.shift(); }
        if (this.q.length || (this.done && this.cur)) return this.cur;
        if (this.done) throw new Error('no frames decoded');
        const wait = new Promise(r => { this.wake = r; });
        this.pump();
        await wait;
      }
    }
    close() { try { this.cur && this.cur.close(); } catch { } this.q.forEach(f => f.close()); this.q = []; try { this.dec && this.dec.state !== 'closed' && this.dec.close(); } catch { } }
  }

  // ------------------------------------------------------------------ encoders
  const bytes = (d) => ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength).slice() : new Uint8Array(d).slice();
  async function videoEncoderConfig(w, h, bitrate) {
    const mbs = Math.ceil(w / 16) * Math.ceil(h / 16);
    const level = mbs <= 8192 ? '28' : mbs <= 22080 ? '32' : mbs <= 36864 ? '33' : '34';
    for (const prof of ['6400', '4d00', '4200']) for (const hw of ['prefer-hardware', 'no-preference']) {
      const cfg = { codec: 'avc1.' + prof + level, width: w, height: h, bitrate, framerate: 30, hardwareAcceleration: hw, avc: { format: 'avc' }, latencyMode: 'quality', bitrateMode: 'variable' };
      const r = await VideoEncoder.isConfigSupported(cfg).catch(() => null);
      if (r && r.supported) return cfg;
    }
    throw new Error('no H.264 encoder for ' + w + 'x' + h);
  }
  async function audioEncoderConfig(sampleRate, numberOfChannels) {
    const cfg = { codec: 'mp4a.40.2', sampleRate, numberOfChannels, bitrate: 128000 };
    const r = await AudioEncoder.isConfigSupported(cfg).catch(() => null);
    if (!r || !r.supported) throw new Error('no AAC encoder');
    return cfg;
  }
  // encode a whole AudioBuffer; returns { chunks: [{ts, dur, data}], description }
  async function encodeAudio(ab, cfg) {
    const chunks = []; let description = null, err = null;
    const enc = new AudioEncoder({ output: (c, meta) => { if (meta && meta.decoderConfig && meta.decoderConfig.description) description = bytes(meta.decoderConfig.description); const d = new Uint8Array(c.byteLength); c.copyTo(d); chunks.push({ ts: c.timestamp, dur: c.duration, data: d, key: true }); }, error: (e) => { err = e; } });
    enc.configure(cfg);
    const sr = ab.sampleRate, ch = cfg.numberOfChannels, N = ab.length, step = 4096;
    const chans = []; for (let c = 0; c < ch; c++) chans.push(ab.getChannelData(Math.min(c, ab.numberOfChannels - 1)));
    for (let i = 0; i < N; i += step) {
      if (err) throw err;
      const n = Math.min(step, N - i), data = new Float32Array(n * ch);
      for (let c = 0; c < ch; c++) data.set(chans[c].subarray(i, i + n), c * n);
      enc.encode(new AudioData({ format: 'f32-planar', sampleRate: sr, numberOfFrames: n, numberOfChannels: ch, timestamp: Math.round(i / sr * 1e6), data }));
      if (enc.encodeQueueSize > 32) await new Promise(r => enc.addEventListener('dequeue', r, { once: true }));
    }
    await enc.flush(); enc.close();
    if (err) throw err;
    if (!description) throw new Error('AAC encoder gave no config');
    return { chunks, description };
  }

  // ------------------------------------------------------------------ MP4 writer (ftyp, moov, mdat: plays and streams everywhere)
  const enc8 = new TextEncoder();
  function box(t, ...parts) {
    let n = 8; for (const p of parts) n += p.length;
    const o = new Uint8Array(n), dv = new DataView(o.buffer); dv.setUint32(0, n); o.set(enc8.encode(t), 4);
    let i = 8; for (const p of parts) { o.set(p, i); i += p.length; } return o;
  }
  const full = (t, v, f, ...parts) => box(t, u8(v), u24(f), ...parts);
  const u8 = (v) => Uint8Array.of(v & 255), u16 = (v) => Uint8Array.of(v >> 8 & 255, v & 255), u24 = (v) => Uint8Array.of(v >> 16 & 255, v >> 8 & 255, v & 255);
  const u32 = (v) => { const o = new Uint8Array(4); new DataView(o.buffer).setUint32(0, v >>> 0); return o; };
  const i32 = (v) => { const o = new Uint8Array(4); new DataView(o.buffer).setInt32(0, v); return o; };
  const u64 = (v) => { const o = new Uint8Array(8), d = new DataView(o.buffer); d.setUint32(0, Math.floor(v / 4294967296)); d.setUint32(4, v >>> 0); return o; };
  const zeros = (n) => new Uint8Array(n);
  const cat = (arrs) => { let n = 0; for (const a of arrs) n += a.length; const o = new Uint8Array(n); let i = 0; for (const a of arrs) { o.set(a, i); i += a.length; } return o; };
  const MATRIX = cat([u32(0x10000), u32(0), u32(0), u32(0), u32(0x10000), u32(0), u32(0), u32(0), u32(0x40000000)]);
  function desc(tag, body) { const n = body.length; return cat([u8(tag), Uint8Array.of(0x80 | (n >> 21 & 127), 0x80 | (n >> 14 & 127), 0x80 | (n >> 7 & 127), n & 127), body]); }

  // tracks: [{ kind: 'video'|'audio', timescale, samples: [{ ts (µs), data, key }], description, width, height, sampleRate, channels }]
  function writeMp4(tracks) {
    // per-track timing in the track's timescale
    for (const t of tracks) {
      const s = t.samples, ts = t.timescale;
      const pts = s.map(x => Math.round(x.ts * ts / 1e6));
      const sorted = [...pts].sort((a, b) => a - b);
      let D = 0; for (let i = 0; i < pts.length; i++) D = Math.max(D, sorted[i] - pts[i]);
      t.dts = sorted.map(v => v - D); t.pts = pts; t.shift = D;
      const last = s.length > 1 ? t.dts[s.length - 1] - t.dts[s.length - 2] : Math.round(ts / 30);
      t.durs = t.dts.map((v, i) => i + 1 < t.dts.length ? t.dts[i + 1] - v : (t.lastDur || last));
      t.total = t.durs.reduce((a, b) => a + b, 0);
    }
    // interleave samples by time into one mdat
    const order = []; tracks.forEach((t, k) => t.samples.forEach((x, i) => order.push([x.ts, k, i])));
    order.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const ftyp = box('ftyp', enc8.encode('isom'), u32(0x200), enc8.encode('isomiso2avc1mp41'));
    const build = (offs) => {
      const movieDur = Math.max(...tracks.map(t => t.total / t.timescale * 1000));
      const traks = tracks.map((t, k) => {
        const id = k + 1, vid = t.kind === 'video', n = t.samples.length;
        const dur = Math.round(t.total / t.timescale * 1000);
        const tkhd = full('tkhd', 0, 3, u32(0), u32(0), u32(id), u32(0), u32(dur), zeros(8), u16(0), u16(vid ? 0 : 1), u16(vid ? 0 : 0x100), u16(0), MATRIX, u32(vid ? t.width << 16 : 0), u32(vid ? t.height << 16 : 0));
        let edts = new Uint8Array(0);
        if (t.shift) edts = box('edts', full('elst', 0, 0, u32(1), u32(dur), u32(t.shift), u16(1), u16(0)));
        const mdhd = full('mdhd', 0, 0, u32(0), u32(0), u32(t.timescale), u32(t.total), u16(0x55c4), u16(0));
        const hdlr = full('hdlr', 0, 0, u32(0), enc8.encode(vid ? 'vide' : 'soun'), zeros(12), enc8.encode(vid ? 'VideoHandler\0' : 'SoundHandler\0'));
        const mh = vid ? full('vmhd', 0, 1, zeros(8)) : full('smhd', 0, 0, zeros(4));
        const dinf = box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1)));
        let entry;
        if (vid) entry = box('avc1', zeros(6), u16(1), zeros(16), u16(t.width), u16(t.height), u32(0x480000), u32(0x480000), u32(0), u16(1), zeros(32), u16(0x18), u16(0xffff), box('avcC', t.description));
        else {
          const dsi = desc(5, t.description);
          const dcd = desc(4, cat([u8(0x40), u8(0x15), u24(0), u32(128000), u32(128000), dsi]));
          const esd = desc(3, cat([u16(id), u8(0), dcd, desc(6, u8(2))]));
          entry = box('mp4a', zeros(6), u16(1), zeros(8), u16(t.channels), u16(16), u16(0), u16(0), u32(t.sampleRate << 16 >>> 0), full('esds', 0, 0, esd));
        }
        const stsd = full('stsd', 0, 0, u32(1), entry);
        // stts: run-length of sample durations
        const runs = []; for (const d of t.durs) { const l = runs[runs.length - 1]; if (l && l[1] === d) l[0]++; else runs.push([1, d]); }
        const stts = full('stts', 0, 0, u32(runs.length), ...runs.map(([c, d]) => cat([u32(c), u32(d)])));
        const parts = [stsd, stts];
        if (vid && t.samples.some(x => !x.key)) { const keys = []; t.samples.forEach((x, i) => x.key && keys.push(i + 1)); parts.push(full('stss', 0, 0, u32(keys.length), ...keys.map(u32))); }
        if (t.shift || t.pts.some((p, i) => p !== t.dts[i])) { parts.push(full('ctts', 1, 0, u32(n), ...t.pts.map((p, i) => cat([u32(1), i32(p - t.dts[i])])))); }
        parts.push(full('stsc', 0, 0, u32(1), u32(1), u32(1), u32(1)));
        parts.push(full('stsz', 0, 0, u32(0), u32(n), ...t.samples.map(x => u32(x.data.length))));
        parts.push(full('co64', 0, 0, u32(n), ...offs[k].map(u64)));
        const stbl = box('stbl', ...parts);
        return box('trak', tkhd, edts, box('mdia', mdhd, hdlr, box('minf', mh, dinf, stbl)));
      });
      const mvhd = full('mvhd', 0, 0, u32(0), u32(0), u32(1000), u32(Math.round(movieDur)), u32(0x10000), u16(0x100), zeros(10), MATRIX, zeros(24), u32(tracks.length + 1));
      return box('moov', mvhd, ...traks);
    };
    // the moov size does not depend on the offset values: build once to measure, then for real
    const dummy = tracks.map(t => t.samples.map(() => 0));
    const moovLen = build(dummy).length;
    let mdatSize = 16; for (const t of tracks) for (const x of t.samples) mdatSize += x.data.length;
    const offs = tracks.map(t => new Array(t.samples.length));
    let o = ftyp.length + moovLen + 16;
    for (const [, k, i] of order) { offs[k][i] = o; o += tracks[k].samples[i].data.length; }
    const moov = build(offs);
    const out = new Uint8Array(ftyp.length + moov.length + mdatSize);
    out.set(ftyp, 0); out.set(moov, ftyp.length);
    let p = ftyp.length + moov.length; const dv = new DataView(out.buffer);
    dv.setUint32(p, 1); out.set(enc8.encode('mdat'), p + 4); dv.setUint32(p + 8, Math.floor(mdatSize / 4294967296)); dv.setUint32(p + 12, mdatSize >>> 0); p += 16;
    for (const [, k, i] of order) { const d = tracks[k].samples[i].data; out.set(d, p); p += d.length; }
    return out;
  }

  const supported = () => typeof VideoEncoder === 'function' && typeof VideoDecoder === 'function' && typeof AudioEncoder === 'function' && typeof OfflineAudioContext === 'function';

  window.FastExport = { supported, bytes, demux, FrameSource, videoEncoderConfig, audioEncoderConfig, encodeAudio, writeMp4 };
})();
