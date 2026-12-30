// Откатывает Linux-эталоны визуальных снимков после --update-snapshots, когда
// новый снимок отличается от закоммиченного меньше, чем на порог maxDiffPixelRatio
// (0.002 в e2e/visual.spec.mjs): такой diff — шум рендеринга локальной VM, а не
// изменение интерфейса, и в коммит он попадать не должен. Снимки с реальными
// изменениями (доля выше порога или другой размер) остаются как есть.
// Использование: node infrastructure/checks/visual-prune.mjs [--dry-run]
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';

export const maxDiffPixelRatio = 0.002;
const root = resolve(import.meta.dirname, '../..');

function git(args, encoding = 'utf8') {
  return execFileSync('git', args, { cwd: root, encoding, maxBuffer: 16 * 1024 * 1024 });
}

export function changedRatio(committed, current) {
  const before = PNG.sync.read(committed);
  const after = PNG.sync.read(current);
  if (before.width !== after.width || before.height !== after.height) return Infinity;
  let changed = 0;
  for (let pixel = 0; pixel < before.data.length; pixel += 4) {
    if (
      before.data[pixel] !== after.data[pixel] ||
      before.data[pixel + 1] !== after.data[pixel + 1] ||
      before.data[pixel + 2] !== after.data[pixel + 2] ||
      before.data[pixel + 3] !== after.data[pixel + 3]
    )
      changed++;
  }
  return changed / (before.width * before.height);
}

function main() {
  const dryRun = process.argv.includes('--dry-run');
  const snapshots = git(['diff', '--name-only', 'HEAD', '--', 'e2e'])
    .split('\n')
    .filter((file) => file.endsWith('-linux.png'));

  const kept = [];
  const restored = [];
  for (const file of snapshots) {
    const committed = git(['show', `HEAD:${file}`], null);
    const ratio = changedRatio(committed, readFileSync(resolve(root, file)));
    const entry = { file, label: `${file} (${(ratio * 100).toFixed(4)}%)` };
    if (ratio < maxDiffPixelRatio) restored.push(entry);
    else
      kept.push({
        ...entry,
        label: `${file} (${Number.isFinite(ratio) ? (ratio * 100).toFixed(2) + '%' : 'размер изменился'})`,
      });
  }

  for (const { label } of kept) console.log(`оставлен  ${label}`);
  for (const { label } of restored) console.log(`откачен   ${label}`);
  if (restored.length && !dryRun) git(['checkout', '--', ...restored.map(({ file }) => file)]);
  console.log(
    dryRun
      ? `Итог: ${kept.length} оставлено, ${restored.length} будет откачено (dry-run).`
      : `Итог: ${kept.length} оставлено, ${restored.length} откачено.`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
