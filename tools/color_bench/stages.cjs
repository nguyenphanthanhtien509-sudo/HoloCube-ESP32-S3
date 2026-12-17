// Stage attribution: which step removes shadow detail?  node stages.cjs [frames]
'use strict';
const fs = require('fs');
const scene = require('./scene.cjs');
const P = require('./pipeline.cjs');
const M = require('./roi_metrics.cjs');

(async () => {
  const frames = scene.clip(Number(process.argv[2] || 84));
  const presets = ['none', 'natural', 'vivid', 'holo', 'holo_deep', 'holo_rich', 'lcd_calibrated'];
  const rows = [];
  const f = (v, d = 2) => (v === null || v === undefined ? '-' : v.toFixed(d));
  const report = (label, outs) => {
    const m = M.evaluate(frames, outs);
    const ramp = M.rampReport(frames, outs);
    rows.push({ label, m, ramp });
    console.log(label.padEnd(28), ['hair', 'cloth', 'hand', 'face'].map((k) => `${k} lum×${f(m[k].lumaRatio)} clip${f(m[k].blackClipPct, 1)}% det${f(m[k].detailRetention)} dE${f(m[k].dE)}`).join(' | '),
      `| bg0 clip ${f(m.bg.blackClipPct)} | ramp ${ramp.distinctOutputLevels}/${ramp.sourceLevels} first>=1:${ramp.firstVisibleSrcLevel}`);
  };
  report('S0 source (identity)', frames.map((fr) => P.rgbOf(fr.rgba)));
  report('565 truncation only', frames.map((fr) => P.trunc565(P.rgbOf(fr.rgba))));
  for (const p of presets) {
    const pf = frames.map((fr) => P.applyPreset(fr.rgba, p));
    if (p !== 'none') report(`${p}: preset only`, pf.map(P.rgbOf));
    report(`${p}: preset+565`, pf.map((d) => P.trunc565(P.rgbOf(d))));
    const j = await P.jpeg(pf, `stage_${p}`);
    report(`${p}: +JPEG+565 (real)`, j.outs);
  }
  fs.writeFileSync(`${__dirname}/results/stages_84f.json`, JSON.stringify(rows, null, 1));
})().catch((e) => { console.error(e); process.exit(1); });
