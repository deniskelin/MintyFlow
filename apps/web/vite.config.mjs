import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

// В кэш попадают только файлы оболочки из конкретной сборки Vite.
export default {
  plugins: [
    {
      name: 'mintyflow-shell',
      apply: 'build',
      closeBundle() {
        const assets = readdirSync('dist/assets').map((file) => '/assets/' + file);
        const version = createHash('sha256').update(readFileSync('dist/index.html')).digest('hex');
        const config = JSON.stringify({ version, assets });
        writeFileSync('dist/sw.js', 'const shell = ' + config + ';\n' + readFileSync('sw.js', 'utf8'));
      },
    },
  ],
};
