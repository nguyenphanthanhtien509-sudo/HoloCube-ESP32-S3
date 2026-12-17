// Loads the real Studio colour functions from web/app.js (no copy, no DOM).
'use strict';
const fs = require('fs');
const path = require('path');
function load(appPath = path.resolve(__dirname, '../../web/app.js')) {
  const src = fs.readFileSync(appPath, 'utf8');
  const a = src.indexOf('function applyPostResizeSharpness');
  const b = src.indexOf('function renderSourceToContext');
  if (a < 0 || b < 0) throw new Error('markers not found in app.js');
  const body = src.slice(a, b);
  const fn = new Function('EDITOR_SIZE', 'studioLumaBuf', `${body}
    return { applyPostResizeSharpness, applyLocalClarity, makeStudioToneLut, STUDIO_COLOR_PROFILES, applyStudioColorProfile };`);
  return fn(240, new Float32Array(240 * 240));
}
module.exports = { load };
