'use strict';
// Regenerates the macOS-only assets (pure Node, no dependencies):
//   build/icon.icns                      app icon (PNG-based ic08 256px + ic09 512px)
//   src/assets/trayTemplate.png / @2x    monochrome menu-bar "template" icon (18px / 36px)
// Usage: node scripts/make-mac-assets.js
const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const root = path.join(__dirname, '..');

// ---- .icns
const chunk = (type, data) => { const h = Buffer.alloc(8); h.write(type, 0, 'ascii'); h.writeUInt32BE(data.length + 8, 4); return Buffer.concat([h, data]); };
const png256 = fs.readFileSync(path.join(root, 'src/assets/icon.png'));
const png512 = fs.readFileSync(path.join(root, 'build/icon.png'));
const body = Buffer.concat([chunk('ic08', png256), chunk('ic09', png512)]);
const head = Buffer.alloc(8); head.write('icns', 0, 'ascii'); head.writeUInt32BE(body.length + 8, 4);
fs.writeFileSync(path.join(root, 'build/icon.icns'), Buffer.concat([head, body]));

// ---- tray template PNG (black + alpha; macOS tints it for light/dark menu bars)
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const pngChunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t, 'ascii'), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([l, td, c]); };
function trayPng(size) {
  const s = size / 18; // design on an 18px grid
  const alpha = (x, y) => { // x,y in 18-grid units
    const arm = 5, t = 1.6, lo = 2, hi = 16;
    for (const cx of [lo, hi]) for (const cy of [lo, hi]) {
      const sx = cx === lo ? 1 : -1, sy = cy === lo ? 1 : -1;
      const ex = cx + sx * arm, ey = cy + sy * arm;
      if (Math.abs(y - cy) <= t / 2 && x >= Math.min(cx, ex) - t / 2 && x <= Math.max(cx, ex) + t / 2) return 255; // horizontal arm
      if (Math.abs(x - cx) <= t / 2 && y >= Math.min(cy, ey) - t / 2 && y <= Math.max(cy, ey) + t / 2) return 255; // vertical arm
    }
    return (x - 9) ** 2 + (y - 9) ** 2 <= 3.2 ** 2 ? 255 : 0; // record dot
  };
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let py = 0; py < size; py++) {
    raw[py * (size * 4 + 1)] = 0;
    for (let px = 0; px < size; px++) {
      // 3x3 supersampling for smooth edges
      let a = 0; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) a += alpha((px + (i + .5) / 3) / s, (py + (j + .5) / 3) / s);
      const o = py * (size * 4 + 1) + 1 + px * 4; raw[o] = raw[o + 1] = raw[o + 2] = 0; raw[o + 3] = Math.round(a / 9);
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', ihdr), pngChunk('IDAT', zlib.deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0))]);
}
fs.writeFileSync(path.join(root, 'src/assets/trayTemplate.png'), trayPng(18));
fs.writeFileSync(path.join(root, 'src/assets/trayTemplate@2x.png'), trayPng(36));
console.log('wrote build/icon.icns, src/assets/trayTemplate.png, trayTemplate@2x.png');
