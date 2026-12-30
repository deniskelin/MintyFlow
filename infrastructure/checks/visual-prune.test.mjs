import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PNG } from 'pngjs';
import { changedRatio, maxDiffPixelRatio } from './visual-prune.mjs';

function snapshot(width, height, changedPixels = []) {
  const png = new PNG({ width, height });
  for (let pixel = 0; pixel < width * height; pixel++) {
    const offset = pixel * 4;
    png.data[offset] = 32;
    png.data[offset + 1] = 64;
    png.data[offset + 2] = 96;
    png.data[offset + 3] = 255;
  }
  for (const pixel of changedPixels) png.data[pixel * 4] = 200;
  return PNG.sync.write(png);
}

test('visual-prune compares decoded pixels and keeps only changes above the threshold', () => {
  const committed = snapshot(100, 10);
  assert.equal(changedRatio(committed, snapshot(100, 10)), 0);
  const noise = changedRatio(committed, snapshot(100, 10, [0]));
  assert.equal(noise, 0.001);
  assert.ok(noise < maxDiffPixelRatio);
  const changed = changedRatio(committed, snapshot(100, 10, [0, 1]));
  assert.equal(changed, 0.002);
  assert.ok(changed >= maxDiffPixelRatio);
  assert.equal(changedRatio(committed, snapshot(20, 10)), Infinity);
});
