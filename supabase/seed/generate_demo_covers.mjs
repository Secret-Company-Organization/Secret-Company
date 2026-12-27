// Gera 20 PNGs abstratos (cor sólida + faixa diagonal), um por perfil TESTE NN — ilustrativos,
// não-fotográficos, sem qualquer semelhança com pessoa real. Sem dependências externas.
import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';

const OUT_DIR = process.argv[2];
if (!OUT_DIR) throw new Error('uso: node generate_demo_covers.mjs <dir_saida>');
fs.mkdirSync(OUT_DIR, { recursive: true });

const W = 480, H = 640;

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])));
  return Buffer.concat([len, typeBuf, data, crc]);
}
function encodePng(width, height, rgbRows) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8; ihdrData[9] = 2; ihdrData[10] = 0; ihdrData[11] = 0; ihdrData[12] = 0;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowOff = y * (width * 3 + 1);
    raw[rowOff] = 0;
    rgbRows(y, raw, rowOff + 1, width);
  }
  const idatData = zlib.deflateSync(raw);
  return Buffer.concat([sig, chunk('IHDR', ihdrData), chunk('IDAT', idatData), chunk('IEND', Buffer.alloc(0))]);
}

// 20 matizes distintos, espaçados no círculo de cor (HSL -> RGB simples).
function hslToRgb(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs((h / 60) % 2 - 1));
  const m = l - c / 2;
  let r = 0, g = 0, b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

for (let n = 1; n <= 20; n++) {
  const hue = Math.round(((n - 1) * 360) / 20);
  const [br, bg, bb] = hslToRgb(hue, 0.55, 0.42);
  const [sr, sg, sb] = hslToRgb((hue + 40) % 360, 0.55, 0.62);
  const png = encodePng(W, H, (y, buf, offset, width) => {
    for (let x = 0; x < width; x++) {
      const stripe = ((x + y) % 97) < 40; // faixa diagonal decorativa
      const [r, g, b] = stripe ? [sr, sg, sb] : [br, bg, bb];
      const o = offset + x * 3;
      buf[o] = r; buf[o + 1] = g; buf[o + 2] = b;
    }
  });
  const file = path.join(OUT_DIR, `teste-${String(n).padStart(2, '0')}.png`);
  fs.writeFileSync(file, png);
  console.log('[gerado]', file);
}
