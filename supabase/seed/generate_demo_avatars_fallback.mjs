// Ordem 26 (issue #66) — gerador alternativo, sem dependências externas e sem rede, de avatares
// ilustrativos para os perfis TESTE 08..20 (fallback ao conector de IA, que ficou instável após a
// 7a imagem). Mesma técnica de encodePng de generate_demo_covers.mjs (PNG RGB cru, zlib), mas
// desenhando um busto estilizado (rosto + cabelo + ombros com roupa), nunca listras/silhueta
// uniforme: cada perfil tem tom de pele, cabelo e cor de roupa distintos, com olhos e boca
// simples para não ser uma silhueta genérica. Ilustrativo, não-fotorrealista, sem semelhança com
// pessoa real, sem conteúdo sexual.
import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';

const OUT_DIR = process.argv[2];
const FROM = Number(process.argv[3] || '8');
const TO = Number(process.argv[4] || '20');
if (!OUT_DIR) throw new Error('uso: node generate_demo_avatars_fallback.mjs <dir_saida> [de] [ate]');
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
function encodePng(width, height, setPixel) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8; ihdrData[9] = 2; ihdrData[10] = 0; ihdrData[11] = 0; ihdrData[12] = 0;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowOff = y * (width * 3 + 1);
    raw[rowOff] = 0;
    for (let x = 0; x < width; x++) {
      const [r, g, b] = setPixel(x, y);
      const o = rowOff + 1 + x * 3;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b;
    }
  }
  const idatData = zlib.deflateSync(raw);
  return Buffer.concat([sig, chunk('IHDR', ihdrData), chunk('IDAT', idatData), chunk('IEND', Buffer.alloc(0))]);
}

// Paletas variadas (tons de pele, cabelo, roupa, fundo) — ilustrativas, não ligadas a pessoa real.
const SKIN = ['#f1c7a0', '#e8b088', '#d99a6c', '#c48653', '#a8693f', '#8a5636', '#6b4027', '#4a2c1a'];
const HAIR = ['#2b2118', '#4a3222', '#6b4a2b', '#8a6a3a', '#1c1c1c', '#3a2a1a', '#5a4a3a', '#c9a876'];
const SHIRT = ['#2d4a63', '#5a3d5c', '#3d5c4a', '#6b4a2b', '#4a4a6b', '#2d6355', '#6b2d3d', '#3d4a6b'];
const BG = ['#bfe3e0', '#f2d9b8', '#d9c9f2', '#f2c9c0', '#c9e0f2', '#e0f2c9', '#f2e0c9', '#d0d9e8'];
const HAIRSTYLE = ['short', 'side-part', 'curly', 'bald', 'wavy'];

function hex(c) { return [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)]; }
function mix(a, b, t) { return a.map((v, i) => Math.round(v + (b[i] - v) * t)); }

for (let n = FROM; n <= TO; n++) {
  const i = n - 1;
  const skin = hex(SKIN[i % SKIN.length]);
  const hair = hex(HAIR[(i * 3 + 1) % HAIR.length]);
  const shirt = hex(SHIRT[(i * 5 + 2) % SHIRT.length]);
  const bg = hex(BG[(i * 7 + 3) % BG.length]);
  const style = HAIRSTYLE[i % HAIRSTYLE.length];
  const beard = i % 3 === 0;

  const cx = W / 2, cy = 300, headR = 128;
  const shoulderTopY = 470, shoulderW = 300;

  const png = encodePng(W, H, (x, y) => {
    const dx = x - cx, dy = y - cy;
    const distHead = Math.sqrt(dx * dx + dy * dy * 1.05);

    // ombros/roupa: trapézio a partir de shoulderTopY, mais largo embaixo
    if (y >= shoulderTopY) {
      const t = (y - shoulderTopY) / (H - shoulderTopY);
      const halfW = (shoulderW / 2) * (0.55 + 0.45 * t);
      if (Math.abs(x - cx) <= halfW) {
        // colarinho claro em V perto do pescoço
        const collarT = Math.max(0, 1 - t * 2.2);
        const collar = Math.abs(x - cx) < halfW * 0.25 * collarT;
        return collar ? mix(shirt, [255, 255, 255], 0.75) : shirt;
      }
      return bg;
    }

    // cabelo: arco acima/ao redor do topo da cabeça
    if (style !== 'bald') {
      const hairR = headR * (style === 'curly' ? 1.14 : 1.06);
      const hairCy = cy - headR * (style === 'wavy' ? 0.42 : 0.5);
      const hdx = x - cx, hdy = y - hairCy;
      const distHair = Math.sqrt(hdx * hdx + hdy * hdy);
      if (distHair < hairR && y < cy + headR * 0.15) {
        if (distHead < headR) {
          // franja/topo só na parte de cima do rosto
          if (y < cy - headR * 0.25) return hair;
        } else {
          return distHead < headR * 1.3 ? hair : bg;
        }
      }
    }

    if (distHead < headR) {
      // olhos
      const eyeY = cy - 10, eyeDx = 46;
      const leftEye = Math.hypot(x - (cx - eyeDx), y - eyeY) < 11;
      const rightEye = Math.hypot(x - (cx + eyeDx), y - eyeY) < 11;
      if (leftEye || rightEye) return [40, 30, 25];
      // sobrancelhas
      const browY = eyeY - 22;
      if (Math.abs(y - browY) < 5 && (Math.abs(x - (cx - eyeDx)) < 22 || Math.abs(x - (cx + eyeDx)) < 22)) {
        return mix(hair, [0, 0, 0], 0.2);
      }
      // boca (sorriso simples)
      const mouthY = cy + 58;
      if (Math.abs(x - cx) < 34 && Math.abs(y - mouthY) < 7) {
        return mix(skin, [120, 50, 50], 0.5);
      }
      // barba (opcional): metade inferior do rosto mais escura
      if (beard && y > cy + 20 && distHead < headR * 0.98) {
        return mix(skin, hair, 0.55);
      }
      return skin;
    }

    return bg;
  });

  const file = path.join(OUT_DIR, `teste-${String(n).padStart(2, '0')}.png`);
  fs.writeFileSync(file, png);
  console.log('[gerado]', file, '| pele', SKIN[i % SKIN.length], '| cabelo', style);
}
