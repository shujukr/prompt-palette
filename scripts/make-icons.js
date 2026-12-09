// 纯 Node 生成托盘/应用图标，避免引入图像库依赖
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

function crc32(buf) {
  let table = crc32.table;
  if (!table) {
    table = crc32.table = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
  }
  let crc = -1;
  for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xff];
  return (crc ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function png(size) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  const s = size;
  const radius = s * 0.22;

  for (let y = 0; y < s; y++) {
    const row = y * (s * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < s; x++) {
      const px = x + 0.5;
      const py = y + 0.5;

      const inside =
        px >= radius && px <= s - radius
          ? true
          : py >= radius && py <= s - radius
            ? true
            : corner(px, py, radius, radius, radius) ||
              corner(px, py, s - radius, radius, radius) ||
              corner(px, py, radius, s - radius, radius) ||
              corner(px, py, s - radius, s - radius, radius);

      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;

      if (inside) {
        const t = (px / s) * 0.65 + (py / s) * 0.35;
        r = Math.round(58 + 40 * t);
        g = Math.round(96 + 70 * (1 - t));
        b = Math.round(232 - 40 * t);
        a = 255;
      }

      // 三道斜杠，象征“快速插入”
      for (let i = 0; i < 3; i++) {
        const cx = s * (0.36 + i * 0.16);
        const halfWidth = s * 0.045;
        const top = s * 0.27;
        const bottom = s * 0.73;
        const skew = (py - top) * 0.28;
        if (py > top && py < bottom && Math.abs(px - cx - skew) < halfWidth) {
          r = 255;
          g = 255;
          b = 255;
          a = 255;
        }
      }

      const off = row + 1 + x * 4;
      raw[off] = r;
      raw[off + 1] = g;
      raw[off + 2] = b;
      raw[off + 3] = a;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(s, 0);
  ihdr.writeUInt32BE(s, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function corner(x, y, cx, cy, r) {
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

function ico(pngBuf, size) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);

  const entry = Buffer.alloc(16);
  entry[0] = size >= 256 ? 0 : size;
  entry[1] = size >= 256 ? 0 : size;
  entry[2] = 0;
  entry[3] = 0;
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(pngBuf.length, 8);
  entry.writeUInt32LE(22, 12);

  return Buffer.concat([header, entry, pngBuf]);
}

const root = path.resolve(__dirname, '..');
const assets = path.join(root, 'assets');
fs.mkdirSync(assets, { recursive: true });

const big = png(256);
fs.writeFileSync(path.join(assets, 'icon.png'), big);
fs.writeFileSync(path.join(assets, 'tray.png'), png(32));
fs.writeFileSync(path.join(assets, 'icon.ico'), ico(big, 256));

console.log('icons ->', assets);
