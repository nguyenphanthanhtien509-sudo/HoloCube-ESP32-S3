// Prints markdown tables from compare.json (+ extra_clips.json). node summarize.cjs <dir>
'use strict';
const fs = require('fs');
const path = require('path');
const dir = process.argv[2];
const cmp = JSON.parse(fs.readFileSync(path.join(dir, 'compare.json'), 'utf8'));
const extraPath = path.join(dir, 'extra_clips.json');
const extra = fs.existsSync(extraPath) ? JSON.parse(fs.readFileSync(extraPath, 'utf8')) : [];
const f = (v, d = 2) => (v === null || v === undefined ? '-' : v.toFixed(d));
const by = (p, v) => cmp.rows.find((r) => r.preset === p && r.variant === v);
const presets = [...new Set(cmp.rows.map((r) => r.preset))];

console.log(`identical classic mode: ${cmp.identical}, frames ${cmp.frames}\n`);
console.log('| Preset | Pipeline | Tóc ×sáng | Vải ×sáng | Tóc/vải đen bệt % | Tóc chi tiết | Tay ΔE | Mặt ΔE | Nền đen giữ % | Thang xám: mức đầu thấy được | KB/frame | CPU giải mã ước lượng (ms) |');
console.log('|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const p of presets) {
  for (const v of ['B_legacy', 'C_detail+comp']) {
    const r = by(p, v);
    if (!r) continue;
    const m = r.m565;
    console.log(`| ${p} | ${v === 'B_legacy' ? 'Cũ' : 'Mới'} | ${f(m.hair.lumaRatio)} | ${f(m.cloth.lumaRatio)} | ${f(m.hair.blackClipPct, 1)} / ${f(m.cloth.blackClipPct, 1)} | ${f(m.hair.detailRetention)} | ${f(m.hand.dE)} | ${f(m.face.dE)} | ${f(m.bg.blackKeepPct)} | ${r.ramp.firstVisibleSrcLevel} | ${(r.bytesPerFrame / 1024).toFixed(1)} | ${r.cpuMs ? f(r.cpuMs.med, 1) : '-'} |`);
  }
}
console.log('\n| Preset | Pipeline | PSNR tóc | PSNR vải | ΔE tóc | Hue tóc ° | Chroma tóc % | Nhiễu thêm theo thời gian (tóc / vải / nền đen nhiễu) | Nền đen rò (mức) | Pixel đen nhiễu giữ % |');
console.log('|---|---|---|---|---|---|---|---|---|---|');
for (const p of presets) {
  for (const v of ['B_legacy', 'C_detail+comp']) {
    const r = by(p, v);
    if (!r) continue;
    const m = r.m565;
    console.log(`| ${p} | ${v === 'B_legacy' ? 'Cũ' : 'Mới'} | ${f(m.hair.psnr)} | ${f(m.cloth.psnr)} | ${f(m.hair.dE)} | ${f(m.hair.hueErr, 1)} | ${f(m.hair.chromaPct, 1)} | ${f(m.hair.excessFlicker)} / ${f(m.cloth.excessFlicker)} / ${f(m.noisyBlack.excessFlicker)} | ${f(m.bg.blackLeak, 3)} | ${f(m.noisyBlack.blackKeepPct)} |`);
  }
}
console.log('\nRGB888 (trước JPEG/RGB565): tóc ×sáng cũ → mới');
for (const p of presets) {
  const b = by(p, 'B_legacy'), c = by(p, 'C_detail+comp');
  if (b && c) console.log(`- ${p}: ${f(b.m888.hair.lumaRatio)} → ${f(c.m888.hair.lumaRatio)} (vải ${f(b.m888.cloth.lumaRatio)} → ${f(c.m888.cloth.lumaRatio)}); đen bệt tóc ${f(b.m888.hair.blackClipPct, 1)}% → ${f(c.m888.hair.blackClipPct, 1)}%`);
}
if (extra.length) {
  console.log('\n| Clip | Preset | Pipeline | KB/frame | nonzero AC | CPU ước lượng ms | PSNR | SSIM | ΔE | Hue ° | Chroma % | Đen giữ % | Highlight PSNR | Flicker |');
  console.log('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const r of extra) console.log(`| ${r.clip} | ${r.preset} | ${r.variant === 'B_legacy' ? 'Cũ' : 'Mới'} | ${f(r.kbPerFrame, 1)} | ${f(r.nz, 0)} | ${f(r.cpuMs, 1)} | ${f(r.psnr)} | ${f(r.ssim, 4)} | ${f(r.dE)} | ${f(r.hueErr)} | ${f(r.chromaPct, 1)} | ${f(r.blackPct)} | ${f(r.highlightPsnr, 1)} | ${f(r.flicker)} |`);
}
