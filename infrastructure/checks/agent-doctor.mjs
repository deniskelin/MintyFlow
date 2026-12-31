import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { git, records } from './managed-worktree.mjs';

export function instructions(root, run = git) {
  const base = 'origin/main';
  const sha = run(root, 'rev-parse', '--verify', base);
  const changes = run(root, 'diff', '--name-only', 'HEAD', sha, '--', 'AGENTS.md', 'docs/agents/');
  return { sha, files: changes.split('\n').filter(Boolean) };
}

export function dependencyStatus(root) {
  return existsSync(join(root, 'node_modules'))
    ? 'установлены'
    : 'не установлены — выполните pnpm install --frozen-lockfile --ignore-scripts';
}

export function inspectSkills(roots) {
  const names = [
    'writing-for-agents',
    'retro',
    'tdd',
    'code-review',
    'codebase-design',
    'diagnosing-bugs',
    'domain-modeling',
    'grilling',
    'pr',
    'triage',
    'wayfinder',
  ];
  return names.map((name) => {
    const folder = roots.map((root) => join(root, name)).find((path) => existsSync(join(path, 'SKILL.md')));
    if (!folder) return { name, status: 'не найден' };
    const source = readFileSync(join(folder, 'SKILL.md'), 'utf8');
    const config = join(folder, 'agents', 'openai.yaml');
    const restricted =
      /^disable-model-invocation:\s*true\s*$/m.test(source.split(/^---\s*$/m)[1] ?? '') ||
      (existsSync(config) && /^\s*allow_implicit_invocation:\s*false\s*$/m.test(readFileSync(config, 'utf8')));
    return { name, status: restricted ? 'автовызов ограничен' : 'установлен' };
  });
}

function installed(name) {
  const extensions = process.platform === 'win32' ? ['.exe', '.cmd', '.bat'] : [''];
  return (process.env.PATH ?? '')
    .split(delimiter)
    .some((dir) => dir && extensions.some((ext) => existsSync(join(dir, name + ext))));
}

function doctor(root) {
  const trees = records(root);
  console.log('Node', process.version, '•', process.platform);
  for (const name of ['git', 'gh', 'mise', 'node', 'pnpm', 'docker', 'orca']) {
    console.log(name, installed(name) ? 'в PATH' : 'не найден в PATH');
  }
  console.log('Зависимости', dependencyStatus(root));
  console.log('Worktree', root, relative(root, trees[0].path) ? 'дополнительная' : 'основная');
  console.log(git(root, 'status', '--short', '--branch').split('\n')[0]);
  console.log(
    'Изменений в рабочей копии:',
    git(root, 'status', '--porcelain', '-z').split('\0').filter(Boolean).length,
  );
  try {
    const { sha, files } = instructions(root);
    console.log('Локальный origin/main', sha);
    if (files.length) {
      console.log('Отличаются инструкции. Сверьте через git diff HEAD origin/main -- AGENTS.md docs/agents/');
      for (const path of files) console.log(path);
    } else console.log('Инструкции HEAD совпадают с origin/main');
  } catch {
    console.log('Не удалось сравнить инструкции. Проверьте git fetch origin main');
    process.exitCode = 1;
  }
  const roots = [
    join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'skills'),
    join(homedir(), '.agents', 'skills'),
    join(homedir(), '.claude', 'skills'),
  ];
  console.log('Скиллы на диске. Доступность вызова проверяйте в текущей сессии.');
  for (const { name, status } of inspectSkills(roots)) console.log(name, status);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  doctor(resolve(import.meta.dirname, '../..'));
