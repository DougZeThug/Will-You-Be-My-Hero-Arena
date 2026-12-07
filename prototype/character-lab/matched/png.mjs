// Minimal 8-bit RGBA PNG codec (non-interlaced), so the matched-view tools need no image
// dependency. decode() returns { width, height, data: Uint8Array RGBA }.
import { deflateSync, inflateSync } from 'node:zlib';
import { readFileSync, writeFileSync } from 'node:fs';

export function decode(file) {
  const b = readFileSync(file);
  let o = 8,
    width = 0,
    height = 0,
    type = 6;
  const idat = [];
  while (o < b.length) {
    const len = b.readUInt32BE(o),
      tag = b.toString('latin1', o + 4, o + 8),
      body = b.subarray(o + 8, o + 8 + len);
    if (tag === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      type = body[9];
      if (body[8] !== 8 || (type !== 6 && type !== 2) || body[12] !== 0)
        throw new Error(`${file}: only 8-bit RGB/RGBA non-interlaced PNG is supported`);
    } else if (tag === 'IDAT') idat.push(body);
    o += 12 + len;
  }
  const n = type === 6 ? 4 : 3,
    raw = inflateSync(Buffer.concat(idat)),
    stride = width * n,
    px = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)],
      src = y * (stride + 1) + 1,
      dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= n ? px[dst + x - n] : 0,
        up = y ? px[dst + x - stride] : 0,
        c = x >= n && y ? px[dst + x - stride - n] : 0;
      let v = raw[src + x];
      if (f === 1) v += a;
      else if (f === 2) v += up;
      else if (f === 3) v += (a + up) >> 1;
      else if (f === 4) {
        const p = a + up - c,
          pa = Math.abs(p - a),
          pb = Math.abs(p - up),
          pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c;
      }
      px[dst + x] = v;
    }
  }
  if (n === 4) return { width, height, data: px };
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = px[i * 3];
    data[i * 4 + 1] = px[i * 3 + 1];
    data[i * 4 + 2] = px[i * 3 + 2];
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

const table = new Int32Array(256).map((_, i) => {
  let c = i;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc = (b) => {
  let c = -1;
  for (const v of b) c = table[(c ^ v) & 255] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
const chunk = (tag, body) => {
  const out = Buffer.alloc(12 + body.length);
  out.writeUInt32BE(body.length, 0);
  out.write(tag, 4, 'latin1');
  body.copy(out, 8);
  out.writeUInt32BE(crc(out.subarray(4, 8 + body.length)), 8 + body.length);
  return out;
};

export function encode(file, { width, height, data }) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++)
    Buffer.from(data.buffer, data.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 6, 0, 0, 0], 8);
  writeFileSync(
    file,
    Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk('IHDR', head),
      chunk('IDAT', deflateSync(raw, { level: 9 })),
      chunk('IEND', Buffer.alloc(0)),
    ]),
  );
}
