import { createReadStream, promises as fs } from 'node:fs';
import { Transform } from 'node:stream';
import { createDeflateRaw, inflateRawSync } from 'node:zlib';

const localSignature = 0x04034b50;
const centralSignature = 0x02014b50;
const endSignature = 0x06054b50;
const dataDescriptorSignature = 0x08074b50;

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32Update(crc: number, data: Uint8Array): number {
  let value = crc ^ 0xffffffff;
  for (let index = 0; index < data.length; index++) {
    value = crcTable[(value ^ data[index]!) & 0xff]! ^ (value >>> 8);
  }
  return (value ^ 0xffffffff) >>> 0;
}

export function crc32(data: Uint8Array): number {
  return crc32Update(0, data);
}

function dosDateTime(date = new Date()) {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, day };
}

export type ZipEntrySource = {
  name: string;
  path: string;
};

type CentralEntry = {
  name: Buffer;
  crc: number;
  compressed: number;
  uncompressed: number;
  offset: number;
  time: number;
  day: number;
};

export async function writeZipFromFiles(destination: string, entries: readonly ZipEntrySource[]): Promise<void> {
  if (entries.length > 0xfffe) throw new Error('ZIP_TOO_MANY_ENTRIES');
  const temporary = `${destination}.tmp-${process.pid}-${Date.now()}`;
  const handle = await fs.open(temporary, 'w', 0o600);
  let offset = 0;
  const central: CentralEntry[] = [];
  const { time, day } = dosDateTime();

  async function write(data: Uint8Array) {
    if (!data.length) return;
    await handle.write(data, 0, data.length, offset);
    offset += data.length;
  }

  try {
    for (const entry of entries) {
      const name = Buffer.from(entry.name, 'utf8');
      if (name.length > 65535) throw new Error('ZIP_NAME_TOO_LONG');
      const localOffset = offset;
      const header = Buffer.alloc(30);
      header.writeUInt32LE(localSignature, 0);
      header.writeUInt16LE(20, 4);
      header.writeUInt16LE(0x0808, 6);
      header.writeUInt16LE(8, 8);
      header.writeUInt16LE(time, 10);
      header.writeUInt16LE(day, 12);
      header.writeUInt32LE(0, 14);
      header.writeUInt32LE(0, 18);
      header.writeUInt32LE(0, 22);
      header.writeUInt16LE(name.length, 26);
      header.writeUInt16LE(0, 28);
      await write(header);
      await write(name);

      let crc = 0;
      let uncompressed = 0;
      let compressed = 0;
      const meter = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          crc = crc32Update(crc, chunk);
          uncompressed += chunk.length;
          callback(null, chunk);
        },
      });
      const deflate = createDeflateRaw();
      const source = createReadStream(entry.path);
      source.on('error', (error) => deflate.destroy(error));
      meter.on('error', (error) => deflate.destroy(error));
      source.pipe(meter).pipe(deflate);
      for await (const chunk of deflate) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
        compressed += buffer.length;
        if (compressed > 0xffffffff || uncompressed > 0xffffffff) throw new Error('ZIP_TOO_LARGE');
        await write(buffer);
      }
      if (compressed > 0xffffffff || uncompressed > 0xffffffff) throw new Error('ZIP_TOO_LARGE');
      const descriptor = Buffer.alloc(16);
      descriptor.writeUInt32LE(dataDescriptorSignature, 0);
      descriptor.writeUInt32LE(crc >>> 0, 4);
      descriptor.writeUInt32LE(compressed, 8);
      descriptor.writeUInt32LE(uncompressed, 12);
      await write(descriptor);
      central.push({ name, crc: crc >>> 0, compressed, uncompressed, offset: localOffset, time, day });
    }

    const centralOffset = offset;
    for (const entry of central) {
      const header = Buffer.alloc(46);
      header.writeUInt32LE(centralSignature, 0);
      header.writeUInt16LE(20, 4);
      header.writeUInt16LE(20, 6);
      header.writeUInt16LE(0x0808, 8);
      header.writeUInt16LE(8, 10);
      header.writeUInt16LE(entry.time, 12);
      header.writeUInt16LE(entry.day, 14);
      header.writeUInt32LE(entry.crc, 16);
      header.writeUInt32LE(entry.compressed, 20);
      header.writeUInt32LE(entry.uncompressed, 24);
      header.writeUInt16LE(entry.name.length, 28);
      header.writeUInt16LE(0, 30);
      header.writeUInt16LE(0, 32);
      header.writeUInt16LE(0, 34);
      header.writeUInt16LE(0, 36);
      header.writeUInt32LE(0, 38);
      header.writeUInt32LE(entry.offset, 42);
      await write(header);
      await write(entry.name);
    }
    const centralSize = offset - centralOffset;
    const end = Buffer.alloc(22);
    end.writeUInt32LE(endSignature, 0);
    end.writeUInt16LE(0, 4);
    end.writeUInt16LE(0, 6);
    end.writeUInt16LE(central.length, 8);
    end.writeUInt16LE(central.length, 10);
    end.writeUInt32LE(centralSize, 12);
    end.writeUInt32LE(centralOffset, 16);
    end.writeUInt16LE(0, 20);
    await write(end);
  } catch (error) {
    await handle.close().catch(() => undefined);
    await fs.rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
  await handle.close();
  await fs.rename(temporary, destination);
}

export class ZipFormatError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'ZipFormatError';
  }
}

export type ZipLimits = {
  maxEntries: number;
  maxEntryBytes: number;
  maxTotalBytes: number;
  maxCompressionRatio: number;
};

function safeEntryName(name: string) {
  if (!name || name.length > 300) throw new ZipFormatError('ZIP_NAME');
  if (name.includes('\\') || name.includes('\0')) throw new ZipFormatError('ZIP_NAME');
  if (name.startsWith('/') || /^[A-Za-z]:/.test(name)) throw new ZipFormatError('ZIP_PATH');
  const parts = name.split('/');
  if (parts.length > 5) throw new ZipFormatError('ZIP_DEPTH');
  for (const part of parts) {
    if (!part || part === '.' || part === '..') throw new ZipFormatError('ZIP_PATH');
  }
}

export function readZip(buffer: Buffer, limits: ZipLimits): Map<string, Buffer> {
  if (buffer.length < 22) throw new ZipFormatError('ZIP_TRUNCATED');
  if (buffer.length > 0xffffffff) throw new ZipFormatError('ZIP_TOO_LARGE');
  let endOffset = -1;
  const minimum = Math.max(0, buffer.length - 22 - 65535);
  for (let offset = buffer.length - 22; offset >= minimum; offset--) {
    if (
      buffer.readUInt32LE(offset) === endSignature &&
      buffer.readUInt16LE(offset + 20) === buffer.length - offset - 22
    ) {
      endOffset = offset;
      break;
    }
  }
  if (endOffset < 0) throw new ZipFormatError('ZIP_TRUNCATED');
  if (buffer.readUInt16LE(endOffset + 4) !== 0 || buffer.readUInt16LE(endOffset + 6) !== 0)
    throw new ZipFormatError('ZIP_MULTIDISK');
  const count = buffer.readUInt16LE(endOffset + 10);
  const centralSize = buffer.readUInt32LE(endOffset + 12);
  const centralOffset = buffer.readUInt32LE(endOffset + 16);
  if (count === 0xffff || centralOffset === 0xffffffff || centralSize === 0xffffffff)
    throw new ZipFormatError('ZIP64_UNSUPPORTED');
  if (count > limits.maxEntries) throw new ZipFormatError('ZIP_TOO_MANY_ENTRIES');
  if (centralOffset + centralSize > buffer.length) throw new ZipFormatError('ZIP_TRUNCATED');
  const entries: {
    name: string;
    method: number;
    flags: number;
    crc: number;
    compressed: number;
    uncompressed: number;
    localOffset: number;
  }[] = [];
  const names = new Set<string>();
  let total = 0;
  let cursor = centralOffset;
  for (let index = 0; index < count; index++) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== centralSignature)
      throw new ZipFormatError('ZIP_CENTRAL');
    const madeBy = buffer.readUInt16LE(cursor + 4);
    const flags = buffer.readUInt16LE(cursor + 8);
    const method = buffer.readUInt16LE(cursor + 10);
    const crc = buffer.readUInt32LE(cursor + 16);
    const compressed = buffer.readUInt32LE(cursor + 20);
    const uncompressed = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const external = buffer.readUInt32LE(cursor + 38);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    if (cursor + 46 + nameLength + extraLength + commentLength > buffer.length)
      throw new ZipFormatError('ZIP_TRUNCATED');
    const name = buffer.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8');
    cursor += 46 + nameLength + extraLength + commentLength;
    if (flags & 0x0001) throw new ZipFormatError('ZIP_ENCRYPTED');
    if ((flags & 0x0008) === 0 && (crc === 0 || compressed === 0) && uncompressed !== 0) {
      // still validated after reading local data
    }
    if (method !== 0 && method !== 8) throw new ZipFormatError('ZIP_METHOD');
    if (compressed === 0xffffffff || uncompressed === 0xffffffff) throw new ZipFormatError('ZIP64_UNSUPPORTED');
    if (((madeBy >> 8) === 3 && (external >>> 16) & 0o170000) === 0o120000) throw new ZipFormatError('ZIP_SYMLINK');
    safeEntryName(name);
    if (name.endsWith('/')) throw new ZipFormatError('ZIP_DIRECTORY');
    if (names.has(name)) throw new ZipFormatError('ZIP_DUPLICATE');
    names.add(name);
    if (uncompressed > limits.maxEntryBytes) throw new ZipFormatError('ZIP_ENTRY_TOO_LARGE');
    total += uncompressed;
    if (total > limits.maxTotalBytes) throw new ZipFormatError('ZIP_TOO_LARGE');
    if (uncompressed > 1024 * 1024 && uncompressed / Math.max(compressed, 1) > limits.maxCompressionRatio)
      throw new ZipFormatError('ZIP_BOMB');
    entries.push({ name, method, flags, crc, compressed, uncompressed, localOffset });
  }
  if (cursor > centralOffset + centralSize) throw new ZipFormatError('ZIP_CENTRAL');
  const result = new Map<string, Buffer>();
  for (const entry of entries) {
    const offset = entry.localOffset;
    if (offset + 30 > buffer.length || buffer.readUInt32LE(offset) !== localSignature)
      throw new ZipFormatError('ZIP_LOCAL_HEADER');
    const localFlags = buffer.readUInt16LE(offset + 6);
    const localMethod = buffer.readUInt16LE(offset + 8);
    if ((localFlags & 0x0001) !== 0 || localMethod !== entry.method) throw new ZipFormatError('ZIP_LOCAL_HEADER');
    const localNameLength = buffer.readUInt16LE(offset + 26);
    const localExtraLength = buffer.readUInt16LE(offset + 28);
    const dataStart = offset + 30 + localNameLength + localExtraLength;
    if (dataStart + entry.compressed > buffer.length) throw new ZipFormatError('ZIP_TRUNCATED');
    const raw = buffer.subarray(dataStart, dataStart + entry.compressed);
    let data: Buffer;
    if (entry.method === 0) {
      if (entry.compressed !== entry.uncompressed) throw new ZipFormatError('ZIP_SIZE');
      data = Buffer.from(raw);
    } else {
      try {
        data = inflateRawSync(raw, { maxOutputLength: Math.max(entry.uncompressed, 1) + 1 });
      } catch {
        throw new ZipFormatError('ZIP_INFLATE');
      }
      if (data.length !== entry.uncompressed) throw new ZipFormatError('ZIP_SIZE');
    }
    if (data.length !== entry.uncompressed) throw new ZipFormatError('ZIP_SIZE');
    if (crc32(data) !== entry.crc) throw new ZipFormatError('ZIP_CRC');
    result.set(entry.name, data);
  }
  return result;
}
