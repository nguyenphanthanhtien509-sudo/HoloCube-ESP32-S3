// Builds the two host decoders used by the benchmark.
//   node build.cjs <JPEGDEC/src> <out dir> [g++]
// jpegdec_host:  the unmodified library, i.e. what the firmware runs.
// jpegdec_ref:   a copy in <out dir> with one added bit-register refill before the
//                AC extra bits. Pixels that differ between the two are corrupted by
//                the library. The installed library itself is never modified.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const [, , library, out, compiler = 'g++'] = process.argv;
const copy = path.join(out, 'jpegdec_ref_src');
fs.mkdirSync(copy, { recursive: true });
for (const f of fs.readdirSync(library)) fs.copyFileSync(path.join(library, f), path.join(copy, f));
const inl = path.join(copy, 'jpeg.inl');
let patched = 0;
fs.writeFileSync(inl, fs.readFileSync(inl, 'utf8').replace(
  /( {12}if \(pZig < pEnd2 && usHuff\)\r?\n {12}\{\r?\n)( {16}ulCode = ulBits << ulBitOff;)/g,
  (m, head, body) => {
    patched++;
    return `${head}                if (ulBitOff + usHuff > REGISTER_WIDTH) { pBuf += (ulBitOff >> 3); ulBitOff &= 7; ulBits = MOTOLONG(pBuf); }\n${body}`;
  }));
if (patched !== 2) throw new Error(`expected 2 AC decode sites, patched ${patched}; check the JPEGDEC version`);

for (const [name, include] of [['jpegdec_host', library], ['jpegdec_ref', copy]]) {
  execFileSync(compiler, ['-O2', '-std=gnu++17', '-D__LINUX__', '-DNO_SIMD', '-w', `-I${include}`,
    path.join(__dirname, 'jpegdec_host.cpp'), '-o', path.join(out, name)], { stdio: 'inherit' });
  console.log('built', path.join(out, name));
}
