// Usage: node tools/jpeg_bench/bench.cjs --decoder <jpegdec_host> --calib <dir> --out <dir>
//        [--set final] [--frames 84] [--timing 3]
// --refdecoder <exe>: same harness linked against a JPEGDEC copy with the missing
// bit refill added; pixels that differ from the stock decoder are corruption.
// <calib> holds bc8a.mjpeg and dd6c.mjpeg (the two clips measured on hardware).
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const S = require('./jpeg_stats.cjs');
const M = require('./cost_model.cjs');
const { evaluate, percentile } = require('./metrics.cjs');
const sources = require('./sources.cjs');
const variants = require('./variants.cjs');

const args = Object.fromEntries(process.argv.slice(2).join(' ').split('--').filter(Boolean).map((a) => {
  const [k, ...v] = a.trim().split(' ');
  return [k, v.join(' ') || '1'];
}));
const frames = Number(args.frames || sources.FRAMES);
fs.mkdirSync(args.out, { recursive: true });

const calib = Object.fromEntries(['bc8a', 'dd6c'].map((n) => [n, S.analyzeStream(fs.readFileSync(path.join(args.calib, `${n}.mjpeg`)))]));
const models = M.ensemble(calib);

global.window = {};
eval(fs.readFileSync(path.join(__dirname, '../../web/media-encoder.js'), 'utf8'));
const encoder = (v) => (rgba) => window.HoloCubeEncoder.canvasToJpegBytes(
  { width: 240, height: 240 }, v.quality, { getImageData: () => ({ data: rgba }) }, true, v.profile);

async function run() {
  const list = variants[args.set || 'final'];
  const clips = (args.clips ? args.clips.split(',') : sources.names);
  const results = [];
  for (const clipName of clips) {
    const src = sources.clip(clipName, frames);
    for (const v of list) {
      const encode = encoder(v);
      const jpgs = [];
      const t0 = process.hrtime.bigint();
      for (const rgba of src) jpgs.push(await encode(rgba));
      const encodeMs = Number(process.hrtime.bigint() - t0) / 1e6 / src.length;
      const stream = Buffer.concat(jpgs.map((j) => Buffer.from(j)));
      const base = path.join(args.out, `${clipName}.${v.name}`);
      fs.writeFileSync(`${base}.mjpeg`, stream);
      const info = JSON.parse(execFileSync(args.decoder, [`${base}.mjpeg`, `${base}.rgb565`, args.timing || '0']).toString());
      const decoded = fs.readFileSync(`${base}.rgb565`);
      const stats = S.analyzeStream(stream);
      const quality = evaluate(src, decoded);
      let corruptPx = null;
      if (args.refdecoder) {
        execFileSync(args.refdecoder, [`${base}.mjpeg`, `${base}.ref.rgb565`]);
        const ref = fs.readFileSync(`${base}.ref.rgb565`);
        corruptPx = 0;
        for (let i = 0; i < ref.length; i += 2) if (ref[i] !== decoded[i] || ref[i + 1] !== decoded[i + 1]) corruptPx++;
        corruptPx /= src.length;
        fs.unlinkSync(`${base}.ref.rgb565`);
      }
      if (!args.keep) fs.unlinkSync(`${base}.rgb565`);
      const sizes = stats.map((s) => s.bytes);
      const per = models.map((m) => {
        const t = stats.map((s) => M.predict(m, s));
        return { avg: t.reduce((a, b) => a + b, 0) / t.length, p95: percentile(t, 0.95), max: Math.max(...t) };
      });
      const sum = (k) => stats.reduce((a, s) => a + s[k], 0) / stats.length;
      const r = {
        clip: clipName, variant: v.name, totalBytes: stream.length, avgBytes: stream.length / src.length,
        p95Bytes: percentile(sizes, 0.95), maxBytes: Math.max(...sizes),
        nonzero: sum('acNonzero'), symbols: sum('acSymbols'), flatBlocks: sum('flatBlocks'), blocks: sum('blocks'),
        cpuMs: per[0], modelRuns: per.map((p) => p.avg), hostUs: info.hostDecodeUs, encodeMs, corruptPx, ...quality
      };
      results.push(r);
      console.log([clipName, v.name, `${(r.avgBytes / 1024).toFixed(1)}KB`, `nz=${r.nonzero.toFixed(0)}`, `cpu~${r.cpuMs.avg.toFixed(1)}ms`,
        `psnr=${r.psnr.toFixed(2)}`, `ssim=${r.ssim.toFixed(4)}`, `dE=${r.dE.toFixed(2)}/${r.dEp95.toFixed(2)}`, `hue=${r.hueErr.toFixed(1)}`,
        `chr=${r.chromaPct.toFixed(1)}`, `blk=${r.blackPct === null ? '-' : r.blackPct.toFixed(2)}`,
        `hi=${r.highlightPsnr === null ? '-' : r.highlightPsnr.toFixed(1)}`, `flk=${r.flicker === null ? '-' : r.flicker.toFixed(2)}`,
        `enc=${r.encodeMs.toFixed(0)}ms`, `bad=${corruptPx === null ? '-' : corruptPx.toFixed(0)}`].join(' '));
    }
  }
  fs.writeFileSync(path.join(args.out, `${args.set || 'final'}.json`), JSON.stringify({ frames, results }, null, 1));
}
run().catch((e) => { console.error(e); process.exit(1); });
