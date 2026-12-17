// Read-only LittleFS v2 file extractor for an offline partition dump.
//   node lfs_extract.cjs <dump.bin> <empty output dir>
// The cost model needs media/bc8a014efd6eafb4.bin and dd6ca873b95b9b14.bin (the
// clips timed on hardware). Dumps can contain personal media: keep them local.
const fs = require('fs');
const path = require('path');
const [, , image, outDir] = process.argv;
const BS = 4096;
const img = fs.readFileSync(image);

function parseBlock(b) {
  const base = b * BS;
  if (base + BS > img.length) return null;
  const rev = img.readUInt32LE(base);
  let off = 4, ptag = 0xffffffff, entries = [], tail = null;
  let pending = [], commits = 0;
  while (off + 4 <= BS) {
    const tag = (img.readUInt32BE(base + off) ^ ptag) >>> 0;
    if (tag & 0x80000000) break;
    const type = (tag >>> 20) & 0x7ff, id = (tag >>> 10) & 0x3ff;
    const len = tag & 0x3ff, dlen = len === 0x3ff ? 0 : len;
    if (off + 4 + dlen > BS) break;
    const data = img.subarray(base + off + 4, base + off + 4 + dlen);
    ptag = tag;
    if ((type >>> 8) === 5 && type !== 0x5ff) {
      ptag = (tag ^ (((type & 1) << 31) >>> 0)) >>> 0;
      for (const p of pending) apply(p);
      pending = [];
      commits++;
    } else pending.push({ type, id, len, data });
    off += 4 + dlen;
  }
  function apply({ type, id, len, data }) {
    const t1 = type >>> 8;
    if (t1 === 4) {
      if (type === 0x401) entries.splice(id, 0, {});
      else if (type === 0x4ff) entries.splice(id, 1);
    } else if (t1 === 0) {
      (entries[id] ||= {}).name = data.toString('utf8');
      entries[id].kind = type & 0xff;
    } else if (t1 === 2) {
      const e = (entries[id] ||= {});
      if (len === 0x3ff) return;
      if (type === 0x200) e.dir = [data.readUInt32LE(0), data.readUInt32LE(4)];
      else if (type === 0x201) e.inline = Buffer.from(data);
      else if (type === 0x202) e.ctz = { head: data.readUInt32LE(0), size: data.readUInt32LE(4) };
    } else if (t1 === 6) tail = { hard: type & 1, pair: [data.readUInt32LE(0), data.readUInt32LE(4)] };
  }
  return commits ? { rev, entries, tail } : null;
}
function fetchPair(pair) {
  const c = pair.map(parseBlock).filter(Boolean);
  if (!c.length) return null;
  c.sort((a, b) => (b.rev - a.rev) | 0);
  return c[0];
}
const ctz = (n) => 31 - Math.clz32(n & -n);
function readCtz({ head, size }) {
  if (!size) return Buffer.alloc(0);
  let index = 0, remaining = size;
  for (;;) {
    const cap = index === 0 ? BS : BS - 4 * (ctz(index) + 1);
    if (remaining <= cap) break;
    remaining -= cap;
    index++;
  }
  const chunks = [];
  let block = head, take = remaining;
  for (let i = index; i >= 0; i--) {
    const hdr = i === 0 ? 0 : 4 * (ctz(i) + 1);
    const n = i === index ? take : BS - hdr;
    chunks.unshift(img.subarray(block * BS + hdr, block * BS + hdr + n));
    if (i) block = img.readUInt32LE(block * BS);
  }
  return Buffer.concat(chunks);
}
const seen = new Set();
function walk(pair, prefix) {
  let p = pair;
  while (p) {
    const key = p.join(',');
    if (seen.has(key)) return;
    seen.add(key);
    const m = fetchPair(p);
    if (!m) return;
    for (const e of m.entries) {
      if (!e || !e.name || e.kind === 0xff) continue;
      const full = path.posix.join(prefix, e.name);
      if (e.kind === 2 && e.dir) walk(e.dir, full);
      else if (e.kind === 1) {
        let data; try { data = e.inline || (e.ctz && readCtz(e.ctz)); } catch (err) { console.log("FAIL", full, JSON.stringify(e.ctz)); continue; }
        if (!data) continue;
        const dest = path.join(outDir, ...full.split('/').map((s) => s.replace(/[^\w.\-]/g, '_')).filter((s) => s && s !== '..'));
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, data);
        console.log(data.length, full);
      }
    }
    p = m.tail && m.tail.hard ? m.tail.pair : null;
  }
}
walk([0, 1], '/');
