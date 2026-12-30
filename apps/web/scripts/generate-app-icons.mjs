import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(scriptDir, '..');
const repoRoot = resolve(webRoot, '../..');
const referencePath = resolve(webRoot, 'src/app-icons.ts');

export const ICON_SIZES = [16, 32, 48, 64, 96, 128, 144, 152, 180, 192, 256, 384, 512];
export const ICON_FILES = [
  ...ICON_SIZES.flatMap((size) => [`icon-${size}.png`, `icon-rounded-${size}.png`]),
  'icon-maskable.png',
];
export const ROOT_ICON_FILES = [...ICON_FILES];

// Эталонная геометрия хранится в app-icon-templates с фиксированными цветами Minty Light/Dark.
export const TEMPLATE_SOURCE = {
  light: { background: '#059669', foreground: '#ffffff', accent: '#90fadb' },
  dark: { background: '#56dfb4', foreground: '#0e1b1b', accent: '#167a60' },
};

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[index] = value;
  }
  return table;
})();

function crc32(buffer) {
  if (typeof zlib.crc32 === 'function') return zlib.crc32(buffer) >>> 0;
  let value = 0xffffffff;
  for (const byte of buffer) value = crcTable[(value ^ byte) & 0xff] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

export function decodePng(buffer) {
  if (buffer.readUInt32BE(0) !== 0x89504e47 || buffer.readUInt32BE(4) !== 0x0d0a1a0a) {
    throw new Error('Файл не является PNG.');
  }
  let position = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const chunks = [];
  while (position < buffer.length) {
    const length = buffer.readUInt32BE(position);
    const type = buffer.toString('ascii', position + 4, position + 8);
    const data = buffer.subarray(position + 8, position + 8 + length);
    position += 12 + length;
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') chunks.push(data);
    else if (type === 'IEND') break;
  }
  if (bitDepth !== 8 || colorType !== 6 || interlace !== 0) {
    throw new Error(`Неподдерживаемый PNG: bitDepth=${bitDepth}, colorType=${colorType}, interlace=${interlace}.`);
  }
  const raw = zlib.inflateSync(Buffer.concat(chunks));
  const stride = width * 4;
  const data = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const previous = y > 0 ? data.subarray((y - 1) * stride, y * stride) : null;
    const current = data.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x += 1) {
      const left = x >= 4 ? current[x - 4] : 0;
      const up = previous ? previous[x] : 0;
      const upLeft = previous && x >= 4 ? previous[x - 4] : 0;
      let value = line[x];
      if (filter === 1) value += left;
      else if (filter === 2) value += up;
      else if (filter === 3) value += (left + up) >> 1;
      else if (filter === 4) {
        const estimate = left + up - upLeft;
        const distanceLeft = Math.abs(estimate - left);
        const distanceUp = Math.abs(estimate - up);
        const distanceUpLeft = Math.abs(estimate - upLeft);
        value +=
          distanceLeft <= distanceUp && distanceLeft <= distanceUpLeft
            ? left
            : distanceUp <= distanceUpLeft
              ? up
              : upLeft;
      }
      current[x] = value & 0xff;
    }
  }
  return { width, height, data };
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const name = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([length, name, data, crc]);
}

export function encodePng({ width, height, data }) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    data.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

export function hexToRgb(hex) {
  const value = String(hex).replace('#', '');
  return [0, 2, 4].map((offset) => parseInt(value.slice(offset, offset + 2), 16));
}

function rgbToHex(rgb) {
  return '#' + rgb.map((value) => value.toString(16).padStart(2, '0')).join('');
}

export function dominantOpaqueColor(image) {
  const counts = new Map();
  for (let index = 0; index < image.data.length; index += 4) {
    if (image.data[index + 3] === 0) continue;
    const key = `${image.data[index]},${image.data[index + 1]},${image.data[index + 2]}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const [top] = [...counts.entries()].sort((left, right) => right[1] - left[1]);
  if (!top) throw new Error('В изображении нет непрозрачных пикселей.');
  return rgbToHex(top[0].split(',').map(Number));
}

export function triangleWeights(pixel, background, foreground, accent) {
  const sub = (left, right) => [left[0] - right[0], left[1] - right[1], left[2] - right[2]];
  const dot = (left, right) => left[0] * right[0] + left[1] * right[1] + left[2] * right[2];
  const lengthSquared = (vector) => dot(vector, vector);
  const edge0 = sub(foreground, background);
  const edge1 = sub(accent, background);
  const target = sub(pixel, background);
  const d00 = dot(edge0, edge0);
  const d01 = dot(edge0, edge1);
  const d11 = dot(edge1, edge1);
  const d20 = dot(target, edge0);
  const d21 = dot(target, edge1);
  const determinant = d00 * d11 - d01 * d01;
  const foregroundWeight = (d11 * d20 - d01 * d21) / determinant;
  const accentWeight = (d00 * d21 - d01 * d20) / determinant;
  const backgroundWeight = 1 - foregroundWeight - accentWeight;
  if (backgroundWeight >= 0 && foregroundWeight >= 0 && accentWeight >= 0) {
    return [backgroundWeight, foregroundWeight, accentWeight];
  }
  let best = null;
  for (let index = 0; index < 3; index += 1) {
    const start = [background, foreground, accent][index];
    const end = [foreground, accent, background][index];
    const edge = sub(end, start);
    const t = Math.max(0, Math.min(1, dot(sub(pixel, start), edge) / lengthSquared(edge)));
    const point = [start[0] + t * edge[0], start[1] + t * edge[1], start[2] + t * edge[2]];
    const distance = lengthSquared(sub(pixel, point));
    const weights = [0, 0, 0];
    if (index === 0) {
      weights[0] = 1 - t;
      weights[1] = t;
    } else if (index === 1) {
      weights[1] = 1 - t;
      weights[2] = t;
    } else {
      weights[2] = 1 - t;
      weights[0] = t;
    }
    if (!best || distance < best.distance) best = { distance, weights };
  }
  return best.weights;
}

export function recolor(template, source, target) {
  const from = [source.background, source.foreground, source.accent].map(hexToRgb);
  const to = [target.background, target.foreground, target.accent].map(hexToRgb);
  const data = Buffer.alloc(template.data.length);
  for (let index = 0; index < template.data.length; index += 4) {
    const alpha = template.data[index + 3];
    if (alpha === 0) continue;
    const weights = triangleWeights(
      [template.data[index], template.data[index + 1], template.data[index + 2]],
      from[0],
      from[1],
      from[2],
    );
    for (let channel = 0; channel < 3; channel += 1) {
      data[index + channel] = Math.round(
        weights[0] * to[0][channel] + weights[1] * to[1][channel] + weights[2] * to[2][channel],
      );
    }
    data[index + 3] = alpha;
  }
  return { width: template.width, height: template.height, data };
}

export function readReference(path = referencePath) {
  const source = readFileSync(path, 'utf8');
  const start = source.indexOf('export const APP_ICON_REFERENCE');
  const end = start >= 0 ? source.indexOf('\n};', start) : -1;
  if (start < 0 || end < 0) throw new Error('Не найден APP_ICON_REFERENCE в apps/web/src/app-icons.ts.');
  const reference = {};
  let current = null;
  for (const line of source.slice(start, end).split(/\r?\n/)) {
    const palette = /^ {2}([a-z]+): \{$/.exec(line);
    if (palette) {
      current = {};
      reference[palette[1]] = current;
      continue;
    }
    const theme =
      /^ {4}(light|dark): \{ background: '(#[0-9a-f]{6})', foreground: '(#[0-9a-f]{6})', accent: '(#[0-9a-f]{6})' \},$/.exec(
        line,
      );
    if (theme && current) {
      current[theme[1]] = { background: theme[2], foreground: theme[3], accent: theme[4] };
    }
  }
  if (!Object.keys(reference).length) {
    throw new Error('Не удалось разобрать APP_ICON_REFERENCE в apps/web/src/app-icons.ts.');
  }
  return reference;
}

export function validateReference(reference) {
  const failures = [];
  if (!reference || typeof reference !== 'object' || Array.isArray(reference)) {
    return ['Эталонные цвета иконок должны быть объектом палитр.'];
  }
  const palettes = Object.keys(reference);
  if (!palettes.length) failures.push('В эталонных цветах иконок нет палитр.');
  const colorPattern = /^#[0-9a-f]{6}$/i;
  for (const palette of palettes) {
    for (const theme of ['light', 'dark']) {
      const colors = reference[palette]?.[theme];
      if (!colors || typeof colors !== 'object') {
        failures.push(`${palette}.${theme}: нет набора цветов.`);
        continue;
      }
      for (const role of ['background', 'foreground', 'accent']) {
        if (!colorPattern.test(colors[role] ?? '')) {
          failures.push(`${palette}.${theme}.${role}: ожидается цвет #rrggbb.`);
        }
      }
    }
  }
  return failures;
}

function expectedSize(file) {
  if (file === 'icon-maskable.png') return 512;
  const match = /(\d+)\.png$/.exec(file);
  if (!match) throw new Error(`Неизвестное имя файла иконки: ${file}`);
  return Number(match[1]);
}

function checkIconFile(file, referenceColors, { rounded = false } = {}) {
  const failures = [];
  if (!existsSync(file)) return [`Нет файла ${file}.`];
  let image;
  try {
    image = decodePng(readFileSync(file));
  } catch (error) {
    return [`${file}: ${error.message}`];
  }
  const size = expectedSize(file.split(/[\\/]/).pop());
  if (image.width !== size || image.height !== size) {
    failures.push(`${file}: размер ${image.width}×${image.height}, ожидается ${size}×${size}.`);
  }
  if (rounded && image.data[3] !== 0) failures.push(`${file}: прозрачный угол ожидается у скруглённой иконки.`);
  try {
    const dominant = dominantOpaqueColor(image);
    if (dominant !== referenceColors.background.toLowerCase()) {
      failures.push(`${file}: фон ${dominant}, ожидается ${referenceColors.background}.`);
    }
  } catch (error) {
    failures.push(`${file}: ${error.message}`);
  }
  return failures;
}

export function validateAppIcons({ rootDir = repoRoot, reference = readReference() } = {}) {
  const failures = validateReference(reference);
  if (failures.length) return failures;
  const iconsDir = resolve(rootDir, 'apps/web/public/icons');
  for (const [palette, themes] of Object.entries(reference)) {
    for (const theme of ['light', 'dark']) {
      const directory = resolve(iconsDir, palette, theme);
      if (!existsSync(directory)) {
        failures.push(`Нет каталога ${directory}.`);
        continue;
      }
      const actual = readdirSync(directory)
        .filter((file) => file.endsWith('.png'))
        .sort();
      const expected = [...ICON_FILES].sort();
      if (JSON.stringify(actual) !== JSON.stringify(expected)) {
        failures.push(`${palette}/${theme}: состав иконок ${actual.join(', ')} не совпадает с эталонным.`);
      }
      for (const file of ICON_FILES) {
        failures.push(
          ...checkIconFile(resolve(directory, file), themes[theme], {
            rounded: file.startsWith('icon-rounded-'),
          }),
        );
      }
    }
  }
  const mint = reference.mint;
  if (!mint) failures.push('В эталонных цветах нет палитры mint для корневых иконок.');
  else {
    for (const file of ROOT_ICON_FILES) {
      failures.push(
        ...checkIconFile(resolve(iconsDir, file), mint.light, {
          rounded: file.startsWith('icon-rounded-'),
        }),
      );
    }
  }
  return failures;
}

export function generateAppIcons({ rootDir = repoRoot, reference = readReference() } = {}) {
  const failures = validateReference(reference);
  if (failures.length) throw new Error(failures.join('\n'));
  const templates = new Map();
  for (const theme of ['light', 'dark']) {
    for (const file of ICON_FILES) {
      const templatePath = resolve(rootDir, 'apps/web/scripts/app-icon-templates', theme, file);
      const template = decodePng(readFileSync(templatePath));
      const dominant = dominantOpaqueColor(template);
      if (dominant !== TEMPLATE_SOURCE[theme].background) {
        throw new Error(
          `Шаблон ${theme}/${file} имеет фон ${dominant}, ожидается ${TEMPLATE_SOURCE[theme].background}.`,
        );
      }
      templates.set(`${theme}/${file}`, template);
    }
  }
  let written = 0;
  for (const [palette, themes] of Object.entries(reference)) {
    for (const theme of ['light', 'dark']) {
      const directory = resolve(rootDir, 'apps/web/public/icons', palette, theme);
      mkdirSync(directory, { recursive: true });
      for (const file of ICON_FILES) {
        const template = templates.get(`${theme}/${file}`);
        const image = recolor(template, TEMPLATE_SOURCE[theme], themes[theme]);
        writeFileSync(resolve(directory, file), encodePng(image));
        written += 1;
      }
    }
  }
  const mint = reference.mint;
  if (!mint) throw new Error('В эталонных цветах нет палитры mint.');
  const rootDirectory = resolve(rootDir, 'apps/web/public/icons');
  for (const file of ROOT_ICON_FILES) {
    const image = recolor(templates.get(`light/${file}`), TEMPLATE_SOURCE.light, mint.light);
    writeFileSync(resolve(rootDirectory, file), encodePng(image));
    written += 1;
  }
  return written;
}

function main() {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    const written = generateAppIcons();
    console.log(`Сгенерировано PNG-иконок: ${written}.`);
    return;
  }
  if (args.length === 1 && args[0] === '--check') {
    const failures = validateAppIcons();
    for (const failure of failures) console.error(failure);
    if (failures.length) {
      process.exitCode = 1;
      return;
    }
    const palettes = Object.keys(readReference()).length;
    console.log(`Проверено иконок: ${palettes} палитр × 2 темы × ${ICON_FILES.length} файлов и корневые.`);
    return;
  }
  console.error('Использование: node scripts/generate-app-icons.mjs [--check]');
  process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
