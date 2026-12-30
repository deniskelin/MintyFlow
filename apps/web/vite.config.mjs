import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { defineConfig } from 'vite';

const buildPlaceholder = '__MINTYFLOW_BUILD__';
const version = readFileSync(new URL('../../version.txt', import.meta.url), 'utf8').trim();

// В кэш попадают только файлы оболочки из конкретной сборки Vite.
export default defineConfig(({ command }) => ({
  // Для браузера Vite убирает неиспользуемые расчёты и схемы из исходных ES-модулей.
  build: { manifest: true },
  resolve: {
    alias: {
      '@mintyflow/contracts': fileURLToPath(new URL('../../packages/contracts/src/index.ts', import.meta.url)),
      '@mintyflow/core': fileURLToPath(new URL('../../packages/core/src/index.ts', import.meta.url)),
    },
  },
  define: {
    __APP_VERSION__: JSON.stringify(version),
    __APP_BUILD__: JSON.stringify(command === 'build' ? buildPlaceholder : 'dev'),
  },
  plugins: [
    {
      name: 'mintyflow-lucide-keys',
      apply: 'build',
      transform(code, id) {
        if (!id.includes('/lucide-react/dist/esm/icons/') || !id.endsWith('.mjs')) return;
        // Отдельное чтение поля литерала заставляет минификатор сохранять переменную для каждого значка.
        const source = code.replace(/^__iconData\.node;$/m, '');
        // У каждого значка свой неизменяемый список SVG-узлов. Позиция уникальна внутри него.
        let index = 0;
        return source.replace(/\bkey: "[a-z0-9]+"/g, () => 'key: "' + index++ + '"');
      },
    },
    {
      name: 'mintyflow-shell',
      apply: 'build',
      closeBundle() {
        const assets = readdirSync('dist/assets').map((file) => '/assets/' + file);
        const shellVersion = createHash('sha256').update(readFileSync('dist/index.html')).digest('hex');
        const build = shellVersion.slice(0, 8);
        for (const file of readdirSync('dist/assets')) {
          if (!file.endsWith('.js')) continue;
          const path = 'dist/assets/' + file;
          const source = readFileSync(path, 'utf8');
          if (source.includes(buildPlaceholder)) writeFileSync(path, source.replaceAll(buildPlaceholder, build));
        }
        const config = JSON.stringify({ version: shellVersion, assets });
        writeFileSync('dist/sw.js', 'const shell = ' + config + ';\n' + readFileSync('sw.js', 'utf8'));
      },
    },
  ],
}));
