import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function renderIconRGBA(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;
  const maxR = size * 0.46;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x - cx + 0.5;
      const dy = y - cy + 0.5;
      const dist = Math.hypot(dx, dy);
      const idx = (y * size + x) * 4;

      // Rounded square dark background (#090b10)
      const rx = Math.max(0, Math.abs(dx) - size * 0.34);
      const ry = Math.max(0, Math.abs(dy) - size * 0.34);
      const cornerDist = Math.hypot(rx, ry);
      const bgAlpha = Math.max(0, Math.min(1, size * 0.14 - cornerDist));

      let r = 9;
      let g = 11;
      let b = 16;
      let a = Math.round(bgAlpha * 255);

      if (a > 0) {
        // Outer subtle approach ring (#38bdf8 @ 45%)
        const outerRingDist = Math.abs(dist - maxR * 0.84);
        if (outerRingDist < size * 0.025) {
          const blend = 1 - outerRingDist / (size * 0.025);
          r = Math.round(r * (1 - blend * 0.55) + 56 * blend * 0.55);
          g = Math.round(g * (1 - blend * 0.55) + 189 * blend * 0.55);
          b = Math.round(b * (1 - blend * 0.55) + 248 * blend * 0.55);
        }

        // Main crisp circle fill (#111621)
        const mainR = maxR * 0.58;
        if (dist <= mainR) {
          r = 17;
          g = 22;
          b = 33;
        }

        // Cyan accent ring (#38bdf8)
        const accentDist = Math.abs(dist - mainR * 0.96);
        if (accentDist < size * 0.045) {
          const blend = Math.max(0, Math.min(1, 1 - accentDist / (size * 0.045)));
          r = Math.round(r * (1 - blend) + 56 * blend);
          g = Math.round(g * (1 - blend) + 189 * blend);
          b = Math.round(b * (1 - blend) + 248 * blend);
        }

        // Crisp outer white rim
        const whiteDist = Math.abs(dist - mainR * 1.06);
        if (whiteDist < size * 0.018) {
          const blend = Math.max(0, Math.min(1, 1 - whiteDist / (size * 0.018)));
          r = Math.round(r * (1 - blend) + 248 * blend);
          g = Math.round(g * (1 - blend) + 250 * blend);
          b = Math.round(b * (1 - blend) + 252 * blend);
        }

        // Center bright pulse dot
        if (dist < mainR * 0.28) {
          const blend = Math.max(0, Math.min(1, (mainR * 0.28 - dist) / 2 + 0.5));
          r = Math.round(r * (1 - blend) + 255 * blend);
          g = Math.round(g * (1 - blend) + 255 * blend);
          b = Math.round(b * (1 - blend) + 255 * blend);
        }
      }

      rgba[idx] = r;
      rgba[idx + 1] = g;
      rgba[idx + 2] = b;
      rgba[idx + 3] = a;
    }
  }
  return rgba;
}

function encodePNG(size, rgba) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filter None
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function wrapPngInIco(pngBuf) {
  // Modern Windows ICO format directly embeds 256x256 PNG
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // ICO type
  header.writeUInt16LE(1, 4); // 1 image

  const entry = Buffer.alloc(16);
  entry[0] = 0; // 256px width
  entry[1] = 0; // 256px height
  entry[2] = 0; // color palette
  entry[3] = 0;
  entry.writeUInt16LE(1, 4); // color planes
  entry.writeUInt16LE(32, 6); // bpp
  entry.writeUInt32LE(pngBuf.length, 8); // image size
  entry.writeUInt32LE(22, 12); // offset (6 + 16)

  return Buffer.concat([header, entry, pngBuf]);
}

const outDir = path.resolve('build-resources');
fs.mkdirSync(outDir, { recursive: true });

const png256 = encodePNG(256, renderIconRGBA(256));
fs.writeFileSync(path.join(outDir, 'icon.png'), png256);
fs.writeFileSync(path.join(outDir, 'icon.ico'), wrapPngInIco(png256));
console.log('[generate-icons] Generated build-resources/icon.png & icon.ico');
