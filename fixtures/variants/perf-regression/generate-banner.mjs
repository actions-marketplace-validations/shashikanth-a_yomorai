#!/usr/bin/env node
// Regenerates overlay/public/images/seasonal-banner.png: a 1200 x 420 gradient
// with film grain, stored without compression so that it weighs about 1.5 MB.
// The output is deterministic (fixed seed), so re-running leaves the file
// byte-identical.
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const WIDTH = 1200;
const HEIGHT = 420;

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, tail]);
}

let seed = 0x1a2b3c4d;
function random() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 0x100000000;
}

const top = [58, 74, 159];
const bottom = [233, 198, 107];
const raw = Buffer.alloc(HEIGHT * (1 + WIDTH * 3));
let offset = 0;
for (let y = 0; y < HEIGHT; y += 1) {
  raw[offset] = 0; // filter type: none
  offset += 1;
  const t = y / (HEIGHT - 1);
  for (let x = 0; x < WIDTH; x += 1) {
    const grain = (random() - 0.5) * 36;
    for (let channel = 0; channel < 3; channel += 1) {
      const value = top[channel] + (bottom[channel] - top[channel]) * t + grain;
      raw[offset] = Math.max(0, Math.min(255, Math.round(value)));
      offset += 1;
    }
  }
}

const header = Buffer.alloc(13);
header.writeUInt32BE(WIDTH, 0);
header.writeUInt32BE(HEIGHT, 4);
header[8] = 8; // bit depth
header[9] = 2; // colour type: RGB
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', header),
  chunk('IDAT', deflateSync(raw, { level: 0 })),
  chunk('IEND', Buffer.alloc(0)),
]);

const target = new URL('./overlay/public/images/seasonal-banner.png', import.meta.url);
writeFileSync(target, png);
process.stdout.write(`Wrote ${png.length} bytes to ${target.pathname}\n`);
