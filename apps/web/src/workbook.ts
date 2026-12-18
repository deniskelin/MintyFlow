// Поддерживаем табличные значения XLSX без макросов, внешних ссылок и вычисления формул.
const xml = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const pkg = 'http://schemas.openxmlformats.org/package/2006/relationships';
const encoder = new TextEncoder(),
  decoder = new TextDecoder('utf-8', { fatal: true });
const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let j = 0; j < 8; j++) i = i & 1 ? (i >>> 1) ^ 0xedb88320 : i >>> 1;
  return i;
});
function checksum(bytes: Uint8Array) {
  let n = 0xffffffff;
  for (const b of bytes) n = (n >>> 8) ^ crcTable[(n ^ b) & 255]!;
  return ~n >>> 0;
}
function archive(files: Record<string, string>) {
  const parts: BlobPart[] = [],
    directory: BlobPart[] = [];
  let offset = 0,
    size = 0;
  for (const [path, text] of Object.entries(files)) {
    const name = encoder.encode(path),
      data = encoder.encode(text);
    const head = new DataView(new ArrayBuffer(30)),
      entry = new DataView(new ArrayBuffer(46));
    head.setUint32(0, 0x04034b50, true);
    head.setUint16(4, 20, true);
    head.setUint16(12, 33, true);
    head.setUint32(14, checksum(data), true);
    head.setUint32(18, data.length, true);
    head.setUint32(22, data.length, true);
    head.setUint16(26, name.length, true);
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    new Uint8Array(entry.buffer).set(new Uint8Array(head.buffer, 4, 26), 6);
    entry.setUint32(42, offset, true);
    parts.push(head.buffer, name, data);
    directory.push(entry.buffer, name);
    size += 46 + name.length;
    offset += 30 + name.length + data.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, directory.length / 2, true);
  end.setUint16(10, directory.length / 2, true);
  end.setUint32(12, size, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...directory, end.buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}
function escapeXml(s: string) {
  return s
    .replace(/\p{Cc}/gu, (c) => (c === '\t' || c === '\r' || c === '\n' ? c : ''))
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll('\r', '&#13;');
}
export function workbook(rows: string[][], name: string) {
  const sheet = rows
    .map(
      (row, i) =>
        '<row r="' +
        (i + 1) +
        '">' +
        row
          .map((v, j) => {
            const ref = String.fromCharCode(65 + j) + (i + 1);
            if (i > 0 && j === 1 && v.replace(/\D/g, '').length <= 15)
              return '<c r="' + ref + '"><v>' + v.replace(',', '.') + '</v></c>';
            return '<c r="' + ref + '" t="inlineStr"><is><t xml:space="preserve">' + escapeXml(v) + '</t></is></c>';
          })
          .join('') +
        '</row>',
    )
    .join('');
  const link = (type: string, target: string) =>
    '<Relationships xmlns="' +
    pkg +
    '"><Relationship Id="rId1" Type="' +
    rel +
    '/' +
    type +
    '" Target="' +
    target +
    '"/></Relationships>';
  return archive({
    '[Content_Types].xml':
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    '_rels/.rels': link('officeDocument', 'xl/workbook.xml'),
    'xl/workbook.xml':
      '<workbook xmlns="' +
      xml +
      '" xmlns:r="' +
      rel +
      '"><sheets><sheet name="' +
      escapeXml(name) +
      '" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': link('worksheet', 'worksheets/sheet1.xml'),
    'xl/worksheets/sheet1.xml':
      '<worksheet xmlns="' +
      xml +
      '"><cols><col min="1" max="12" width="23" customWidth="1"/></cols><sheetData>' +
      sheet +
      '</sheetData><autoFilter ref="A1:' +
      String.fromCharCode(64 + rows[0]!.length) +
      rows.length +
      '"/></worksheet>',
  });
}
function zip(bytes: ArrayBuffer) {
  const view = new DataView(bytes);
  const u16 = (i: number) => view.getUint16(i, true),
    u32 = (i: number) => view.getUint32(i, true);
  let tail = bytes.byteLength - 22;
  while (tail >= 0 && tail > bytes.byteLength - 65558 && u32(tail) !== 0x06054b50) tail--;
  if (tail < 0 || u32(tail) !== 0x06054b50 || u16(tail + 10) > 2048) throw Error();
  const entries = new Map<string, number>();
  let pos = u32(tail + 16);
  for (let i = 0; i < u16(tail + 10); i++) {
    if (u32(pos) !== 0x02014b50) throw Error();
    const length = u16(pos + 28);
    entries.set(decoder.decode(new Uint8Array(bytes, pos + 46, length)), pos);
    pos += 46 + length + u16(pos + 30) + u16(pos + 32);
  }
  return async (path: string) => {
    const p = entries.get(path);
    if (p === undefined) throw Error();
    const start = u32(p + 42),
      method = u16(p + 10),
      size = u32(p + 24);
    if (size > 12 * 1024 * 1024 || u32(start) !== 0x04034b50 || u16(p + 8) & 1) throw Error();
    const offset = start + 30 + u16(start + 26) + u16(start + 28);
    let data = new Uint8Array(bytes, offset, u32(p + 20));
    if (method === 8) {
      const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
      data = new Uint8Array(size);
      let at = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (at + value.length > size) {
          await reader.cancel();
          throw Error();
        }
        data.set(value, at);
        at += value.length;
      }
      if (at !== size) throw Error();
    } else if (method !== 0) throw Error();
    if (data.length !== size || checksum(data) !== u32(p + 16)) throw Error();
    const raw = decoder.decode(data);
    if (/<!DOCTYPE|<!ENTITY/i.test(raw)) throw Error();
    const doc = new DOMParser().parseFromString(raw, 'application/xml');
    if (doc.querySelector('parsererror')) throw Error();
    return doc;
  };
}
const nodes = (root: Document | Element, tag: string) => Array.from(root.getElementsByTagNameNS('*', tag));
const text = (root: Element) =>
  nodes(root, 't')
    .map((t) => t.textContent)
    .join('');
export async function readWorkbook(bytes: ArrayBuffer) {
  const read = zip(bytes),
    book = await read('xl/workbook.xml'),
    links = await read('xl/_rels/workbook.xml.rels');
  const paths = new Map(
    nodes(links, 'Relationship')
      .filter((r) => r.getAttribute('TargetMode') !== 'External')
      .map((r) => [
        r.getAttribute('Id'),
        new URL(r.getAttribute('Target')!, 'https://xlsx.invalid/xl/').pathname.slice(1),
      ]),
  );
  const sheets = nodes(book, 'sheet').map((s) => ({
    name: s.getAttribute('name')!,
    path: paths.get(s.getAttributeNS(rel, 'id') ?? s.getAttribute('r:id')),
  }));
  if (!sheets.length) throw Error();
  const strings = nodes(links, 'Relationship').find((r) => r.getAttribute('Type')?.endsWith('/sharedStrings'));
  const shared = strings ? nodes(await read(paths.get(strings.getAttribute('Id'))!), 'si').map(text) : [];
  const old = ['1', 'true'].includes(nodes(book, 'workbookPr')[0]?.getAttribute('date1904') ?? '');
  return {
    sheets,
    old,
    load: async (index: number) => {
      const sheet = await read(sheets[index]!.path!);
      const result: string[][] = [];
      for (const node of nodes(sheet, 'row')) {
        if (result.length > 301) break;
        const row: string[] = [];
        for (const c of nodes(node, 'c')) {
          const col = c.getAttribute('r')?.match(/^[A-Z]+/)?.[0];
          const j = col ? [...col].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : row.length;
          if (j > 255) throw Error();
          const t = c.getAttribute('t'),
            v = nodes(c, 'v')[0]?.textContent ?? '';
          if (nodes(c, 'f').length || t === 'e') throw Error();
          row[j] = t === 'inlineStr' ? text(c) : t === 's' ? (shared[Number(v)] ?? '') : v;
        }
        if (row.some((v) => v.trim())) result.push(Array.from(row, (v) => v ?? ''));
      }
      return result;
    },
  };
}
