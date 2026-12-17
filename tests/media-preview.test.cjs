const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

global.window = {};
require('../web/media-encoder.js');
const { parseHoloCubeHeader, parseMjpegFrames } = window.HoloCubeEncoder;
const fixtureDir = path.join(__dirname, '../samples/bench');
const fixtureNames = fs.readdirSync(fixtureDir).filter(name => name.endsWith('.mjpeg'));
const fixture = fs.readFileSync(path.join(fixtureDir, 'bench-blackmotion-20fps-q75.mjpeg'));
const firstFrame = parseMjpegFrames(fixture)[0];

test('benchmark clips retain all frames from their HOLOCUBE metadata', () => {
  assert.ok(fixtureNames.length > 0);
  for (const name of fixtureNames) {
    const bytes = fs.readFileSync(path.join(fixtureDir, name));
    const header = parseHoloCubeHeader(bytes);
    assert.equal(header.w, 240, name);
    assert.equal(header.h, 240, name);
    assert.equal(parseMjpegFrames(bytes).length, header.frames, name);
  }
});

test('ignores FF D9 in a length-prefixed JPEG segment', () => {
  const appSegment = Buffer.from([0xff, 0xe2, 0x00, 0x04, 0xff, 0xd9]);
  const decorated = Buffer.concat([firstFrame.subarray(0, 2), appSegment, firstFrame.subarray(2)]);
  const frames = parseMjpegFrames(Buffer.concat([decorated, firstFrame]));
  assert.deepEqual(frames, [decorated, firstFrame]);
});

test('drops a truncated trailing frame', () => {
  const truncated = firstFrame.subarray(0, firstFrame.length - 2);
  assert.deepEqual(parseMjpegFrames(Buffer.concat([firstFrame, truncated])), [firstFrame]);
});
