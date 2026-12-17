import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const workflowDir = join(root, '.github/workflows');
const pinned = /^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/[^@\s]+)?)@([0-9a-f]{40})$/;

export function extractActions(source, file = 'workflow') {
  const references = [];
  for (const line of source.split(/\r?\n/)) {
    const match = /^\s*(?:-\s*)?uses:\s*['"]?([^'"\s#]+)['"]?\s*(?:#.*)?$/.exec(line);
    if (!match) continue;
    const reference = match[1];
    if (reference.startsWith('./')) continue;
    const pinnedMatch = pinned.exec(reference);
    if (!pinnedMatch) {
      throw new Error(
        `${file}: действие «${reference}» должно быть закреплено полным 40-символьным SHA коммита (например, owner/action@0123... # v1.0.0).`,
      );
    }
    references.push({ action: pinnedMatch[1], revision: pinnedMatch[2], file });
  }
  return references;
}

export async function verifyActions(references, options = {}) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const token = options.token ?? process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN;
  const unique = new Map();
  for (const reference of references) {
    unique.set(`${reference.action}@${reference.revision}`, reference);
  }
  const failures = [];
  for (const reference of unique.values()) {
    const [owner, repository] = reference.action.split('/');
    let response;
    try {
      response = await fetchImpl(
        `https://api.github.com/repos/${owner}/${repository}/commits/${reference.revision}`,
        {
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': 'mintyflow-actions-check',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          signal: AbortSignal.timeout(options.timeout ?? 15_000),
        },
      );
    } catch {
      failures.push(`${reference.action}@${reference.revision} (${reference.file}): GitHub API недоступен`);
      continue;
    }
    if (!response.ok) {
      failures.push(
        `${reference.action}@${reference.revision} (${reference.file}): HTTP ${response.status}, коммит действия не найден`,
      );
    }
  }
  if (failures.length) throw new Error(`Недействительные ссылки на действия GitHub:\n${failures.join('\n')}`);
  return unique.size;
}

export function workflowFiles(dir = workflowDir) {
  return readdirSync(dir)
    .filter((name) => /\.ya?ml$/.test(name))
    .sort()
    .map((name) => join(dir, name));
}

async function main() {
  const references = workflowFiles().flatMap((file) =>
    extractActions(readFileSync(file, 'utf8'), file.slice(root.length + 1)),
  );
  const count = await verifyActions(references);
  console.log(`Проверено уникальных закреплённых действий GitHub Actions: ${count}.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`Ошибка проверки действий: ${error.message}`);
    process.exitCode = 1;
  });
}
