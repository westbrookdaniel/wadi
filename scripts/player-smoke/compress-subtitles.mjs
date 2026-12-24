// Copies a small MKV with its subtitles compressed and the length of every cluster left open, neither of which FFmpeg writes.
// node scripts/player-smoke/compress-subtitles.mjs <in.mkv> <out.mkv>
import { readFile, writeFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';

const file = await readFile(process.argv[2]);
const length = first => Math.clz32(first) - 23;
function* parts(from, to) {
  for (let at = from; at < to;) {
    const name = length(file[at]), size = length(file[at + name]), body = at + name + size;
    let value = file[at + name] & (1 << 8 - size) - 1;
    for (let index = 1; index < size; index++) value = value * 256 + file[at + name + index];
    yield { id: file.readUIntBE(at, name), at, body, end: Math.min(body + value, to) };
    at = body + value;
  }
}
const id = value => Buffer.from(value.toString(16).padStart(value > 0xffff ? value > 0xffffff ? 8 : 6 : value > 0xff ? 4 : 2, '0'), 'hex');
const make = (name, ...inside) => { const body = Buffer.concat(inside), size = Buffer.alloc(4); size.writeUInt32BE(body.length + 0x10000000); return Buffer.concat([id(name), size, body]); };
const uint = (value, bytes = 4) => { const out = Buffer.alloc(bytes); out.writeUIntBE(value, 0, bytes); return out; };
const number = part => file.readUIntBE(part.body, part.end - part.body), open = Buffer.from('01ffffffffffffff', 'hex');

const [header, segment] = parts(0, file.length), squeezed = new Set(), front = [], clusters = [];
for (const part of parts(segment.body, segment.end)) {
  if (part.id === 0x1549a966) front.push(file.subarray(part.at, part.end));
  if (part.id === 0x1654ae6b) front.push(make(part.id, ...[...parts(part.body, part.end)].map(track => {
    const inside = [...parts(track.body, track.end)], type = inside.find(item => item.id === 0x83);
    if (!type || number(type) !== 17) return file.subarray(track.at, track.end);
    squeezed.add(number(inside.find(item => item.id === 0xd7)));
    return make(track.id, file.subarray(track.body, track.end), make(0x6d80, make(0x6240, make(0x5034, make(0x4254, uint(0, 1))))));
  })));
  if (part.id !== 0x1f43b675) continue;
  let time = 0, key = null;
  clusters.push({ body: Buffer.concat([id(part.id), open, ...[...parts(part.body, part.end)].map(item => {
    if (item.id === 0xe7) time = number(item);
    if (item.id === 0xa3 && file[item.body] === 0x81 && file[item.body + 3] & 0x80) key ??= time + file.readInt16BE(item.body + 1);
    if (item.id !== 0xa0) return file.subarray(item.at, item.end);
    return make(item.id, ...[...parts(item.body, item.end)].map(inner => inner.id === 0xa1 && squeezed.has(file[inner.body] & 0x7f)
      ? make(inner.id, file.subarray(inner.body, inner.body + 4), deflateSync(file.subarray(inner.body + 4, inner.end))) : file.subarray(inner.at, inner.end)));
  })]), get key() { return key; } });
}
const index = begin => { let at = begin; return make(0x1c53bb6b, ...clusters.flatMap(({ body, key }) => { const point = make(0xbb, make(0xb3, uint(key ?? 0)), make(0xb7, make(0xf7, uint(1, 1)), make(0xf1, uint(at)))); at += body.length; return key === null ? [] : [point]; })); };
const before = Buffer.concat(front), cues = index(before.length + index(0).length);
await writeFile(process.argv[3], Buffer.concat([file.subarray(header.at, header.end), id(segment.id), open, before, cues, ...clusters.map(cluster => cluster.body)]));
