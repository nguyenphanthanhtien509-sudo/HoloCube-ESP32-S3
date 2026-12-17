// Runs the real video/GIF segment encoders with stubbed DOM media elements.
const fs = require('fs');
const assert = require('assert');
const repo = require('path').resolve(__dirname, '../..').split(require('path').sep).join('/');
const { clip } = require(`${repo}/tools/jpeg_bench/sources.cjs`);
const S = require(`${repo}/tools/jpeg_bench/jpeg_stats.cjs`);
const frames = clip('holo_object', 8);
let current = frames[0];
const ctx = { getImageData: () => ({ data: current }) };
const window = {
  HoloCubeGif: { createGifCompositor: () => ({ seekToMs: (ms) => { current = frames[Math.floor(ms / 25) % 8]; return {}; }, dispose() {} }) }
};
const document = {
  createElement(tag) {
    if (tag === 'canvas') return { width: 0, height: 0, getContext: () => ctx };
    const listeners = {};
    let time = -1;
    return {
      readyState: 2, duration: 10, seeking: false,
      addEventListener: (n, f) => { listeners[n] = f; }, removeEventListener: (n) => { delete listeners[n]; },
      get currentTime() { return time; },
      set currentTime(t) { time = t; current = frames[Math.floor(t * 40) % 8]; setTimeout(() => listeners.seeked?.(), 0); },
      pause() {}, removeAttribute() {}, load() {}
    };
  }
};
new Function('window', 'document', fs.readFileSync(`${repo}/web/media-encoder.js`, 'utf8'))(window, document);
const E = window.HoloCubeEncoder;
(async () => {
  for (const kind of ['Video', 'Gif']) {
    for (const [profile, sampling] of [[undefined, 0x11], ['classic', 0x11], ['aware444', 0x11], ['aware420', 0x22]]) {
      const args = { objectUrl: 'x', gif: {}, trimStart: 0, trimEnd: 0.2, fps: 40, quality: 0.95, encoderProfile: profile, renderFrame: () => {} };
      const out = await E[`encode${kind}Segment`](args);
      const parsed = E.parseMjpegFrames(out.bytes);
      assert.equal(parsed.length, 8);
      assert.equal(E.parseHoloCubeHeader(out.bytes).frames, 8);
      assert.ok(S.analyzeStream(Buffer.from(out.bytes)).every((s) => s.sampling === sampling));
      const estimate = await E[`estimate${kind}Size`](args);
      const error = estimate.estimatedBytes / out.sizeBytes - 1;
      assert.ok(Math.abs(error) < 0.05, `estimate off ${error}`);
      console.log('PASS', kind, profile || '(default)', out.sizeBytes, 'estimate error', (100 * error).toFixed(1) + '%');
    }
  }
})().catch((e) => { console.error(e); process.exit(1); });
