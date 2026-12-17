const { load } = require('./studio_loader.cjs');
const S = load();
const levels = [1,2,3,4,5,6,8,10,12,16,20,24,32,40,48,64,96,128,192,255];
console.log('gray in      ', levels.join('\t'));
for (const [name, prof] of Object.entries(S.STUDIO_COLOR_PROFILES)) {
  const row = levels.map((v) => { const d = new Uint8ClampedArray([v, v, v, 255]); S.applyStudioColorProfile(d, prof); return d[0]; });
  console.log(name.padEnd(14), row.join('\t'));
}
console.log('\nneutral dark brown-ish hair (v, v*0.8, v*0.65):');
for (const [name, prof] of Object.entries(S.STUDIO_COLOR_PROFILES)) {
  const row = levels.slice(0, 14).map((v) => { const d = new Uint8ClampedArray([v, Math.round(v*.8), Math.round(v*.65), 255]); S.applyStudioColorProfile(d, prof); return `${d[0]},${d[1]},${d[2]}`; });
  console.log(name.padEnd(14), row.join(' | '));
}
