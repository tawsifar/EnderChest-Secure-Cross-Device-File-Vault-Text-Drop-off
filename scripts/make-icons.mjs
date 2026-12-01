// Renders the 16x16 EnderChest pixel-art icon to PNG/SVG files. Run: npm run icons
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';

const GRID = [
  '................',
  '..KKKKKKKKKKKK..',
  '.KLLLLLLLLLLLLK.',
  '.KLMMMMMMMMMMLK.',
  '.KMMMMMMMMMMMMK.',
  '.KMMMMMMMMMMMMK.',
  '.KDDDDDDDDDDDDK.',
  '.KKKKKKTTKKKKKK.',
  '.KLLLLLTGLLLLLK.',
  '.KMMMMMTTMMMMMK.',
  '.KMMMMMMMMMMMMK.',
  '.KMMMMMMMMMMMMK.',
  '.KMMMMMMMMMMMMK.',
  '.KDDDDDDDDDDDDK.',
  '..KKKKKKKKKKKK..',
  '................',
];
const COLORS = { K: '#05070c', D: '#1e1b2e', M: '#2e2a4a', L: '#4a4486', T: '#2dd4bf', G: '#ccfbf1' };
const BG = '#0b0f17';

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};

function png(size) {
  const scale = Math.floor(size / 16);
  const offset = Math.floor((size - scale * 16) / 2);
  const bg = hex(BG);
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      const gx = Math.floor((x - offset) / scale);
      const gy = Math.floor((y - offset) / scale);
      const key = GRID[gy]?.[gx];
      const rgb = key && COLORS[key] ? hex(COLORS[key]) : bg;
      raw.set([...rgb, 255], y * (size * 4 + 1) + 1 + x * 4);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 6, 0, 0, 0], 8); // 8-bit RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function svg() {
  const rects = GRID.flatMap((row, y) =>
    [...row].map((k, x) => (COLORS[k] ? `<rect x="${x}" y="${y}" width="1" height="1" fill="${COLORS[k]}"/>` : '')),
  ).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" shape-rendering="crispEdges">${rects}</svg>\n`;
}

writeFileSync('public/icon-192.png', png(192));
writeFileSync('public/icon-512.png', png(512));
writeFileSync('public/apple-icon.png', png(180));
writeFileSync('public/icon.svg', svg());
writeFileSync('public/chest.svg', svg());
console.log('Icons written.');
