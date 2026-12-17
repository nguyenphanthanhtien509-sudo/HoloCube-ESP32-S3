// Ranks variants that are no worse than a reference encoder setting on every
// quality metric in every clip. Usage: node select.cjs <results.json> [reference...]
'use strict';
const fs = require('fs');
const { results } = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const refs = process.argv.slice(3).length ? process.argv.slice(3) : ['classic_q95', 'classic_q90', 'classic_q85', 'classic_q75'];
// Allowed shortfall per metric: [key, direction, tolerance].
// "strict": effectively never worse. "visual": small, stated tolerances.
const SETS = {
  strict: [['psnr', 1, 0], ['ssim', 1, 0.001], ['dE', -1, 0.02], ['dEp95', -1, 0.08], ['hueErr', -1, 0.15],
    ['blackPct', 1, 0.05], ['highlightPsnr', 1, 0.3], ['flicker', -1, 0.1], ['chromaPct', 0, 2]],
  visual: [['psnr', 1, 0.25], ['ssim', 1, 0.003], ['dE', -1, 0.06], ['dEp95', -1, 0.2], ['hueErr', -1, 0.35],
    ['blackPct', 1, 0.05], ['highlightPsnr', 1, 0.8], ['flicker', -1, 0.1], ['chromaPct', 0, 2]]
};
const RULES = SETS[process.env.RULES || 'strict'];
const by = new Map(results.map((r) => [`${r.clip}|${r.variant}`, r]));
const clips = [...new Set(results.map((r) => r.clip))];
const variants = [...new Set(results.map((r) => r.variant))];
for (const ref of refs) {
  const passing = [];
  for (const v of variants) {
    if (v.startsWith('classic_')) continue;
    let ok = true;
    let cpu = 0, bytes = 0;
    for (const c of clips) {
      const a = by.get(`${c}|${v}`), b = by.get(`${c}|${ref}`);
      for (const [k, dir, tol] of RULES) {
        if (a[k] === null || b[k] === null) continue;
        // direction 0: closeness to 100 %.
        const worse = dir === 0 ? Math.abs(a[k] - 100) - Math.abs(b[k] - 100) : dir * (b[k] - a[k]);
        if (worse > tol) ok = false;
      }
      cpu += a.cpuMs.avg / b.cpuMs.avg;
      bytes += a.totalBytes / b.totalBytes;
    }
    if (ok) passing.push({ v, cpu: cpu / clips.length, bytes: bytes / clips.length });
  }
  passing.sort((a, b) => a.cpu + a.bytes - (b.cpu + b.bytes));
  console.log(`vs ${ref}: ${passing.length} pass`);
  for (const p of passing.slice(0, 8)) console.log(`  ${p.v}  bytes ${(100 * (p.bytes - 1)).toFixed(1)}%  cpu(est) ${(100 * (p.cpu - 1)).toFixed(1)}%`);
}
