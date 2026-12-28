import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { canonicalHash, canonicalJson, sha256Hex } from '../../src/data-archive/canonical.js';
import { ZipFormatError, readZip, writeZipFromFiles } from '../../src/data-archive/zip.js';

const limits = {
  maxEntries: 16,
  maxEntryBytes: 1024 * 1024,
  maxTotalBytes: 2 * 1024 * 1024,
  maxCompressionRatio: 200,
};

test('canonical JSON hashes ignore key order but detect value changes', () => {
  expect(canonicalJson({ b: 1, a: { d: [1, 2], c: null } })).toBe(
    '{"a":{"c":null,"d":[1,2]},"b":1}',
  );
  expect(canonicalHash({ a: 1, b: 2 })).toBe(canonicalHash({ b: 2, a: 1 }));
  expect(canonicalHash({ a: 1 })).not.toBe(canonicalHash({ a: 2 }));
  expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('ZIP writer and reader round-trip files and reject damaged archives', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mintyflow-archive-test-'));
  try {
    const first = join(dir, 'a.json');
    const second = join(dir, 'b.jsonl');
    const destination = join(dir, 'archive.zip');
    await writeFile(first, '{"ok":true}\n');
    await writeFile(second, '{"n":1}\n{"n":2}\n');
    await writeZipFromFiles(destination, [
      { name: 'manifest.json', path: first },
      { name: 'portfolios/1/operations.jsonl', path: second },
    ]);
    const buffer = await (await import('node:fs/promises')).readFile(destination);
    const files = readZip(buffer, limits);
    expect(files.get('manifest.json')!.toString('utf8')).toBe('{"ok":true}\n');
    expect(files.get('portfolios/1/operations.jsonl')!.toString('utf8')).toBe('{"n":1}\n{"n":2}\n');
    expect(() => readZip(buffer.subarray(0, buffer.length - 10), limits)).toThrow(ZipFormatError);
    expect(() => readZip(buffer, { ...limits, maxEntries: 1 })).toThrow(ZipFormatError);
    const corrupted = Buffer.from(buffer);
    corrupted[45] = corrupted[45]! ^ 0xff;
    expect(() => readZip(corrupted, limits)).toThrow(ZipFormatError);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
