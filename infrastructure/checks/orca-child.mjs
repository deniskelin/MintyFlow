import { spawnSync } from 'node:child_process';
import { realpathSync, statSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { git } from './managed-worktree.mjs';
import { installDependencies } from './pnpm.mjs';

function cli(args) {
  const binary =
    process.env.ORCA_CLI_COMMAND ||
    (process.env.ORCA_DEV_REPO_ROOT ? 'orca-dev' : process.platform === 'linux' ? 'orca-ide' : 'orca');
  const result = spawnSync(binary, [...args, '--environment', 'local', '--json'], {
    encoding: 'utf8',
    windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.stderr) process.stderr.write(result.stderr);
  const response = JSON.parse(result.stdout);
  if (result.status !== 0 || !response.ok) throw new Error(JSON.stringify(response.error ?? response));
  return response.result;
}

export function startChild(
  args,
  { root = process.cwd(), call = cli, run = git, install = installDependencies } = {},
) {
  const strings = ['branch', 'agent', 'model', 'effort', 'spec-file', 'parent'];
  const { values: v } = parseArgs({
    args,
    options: {
      ...Object.fromEntries(strings.map((key) => [key, { type: 'string' }])),
      'allow-stale-base': { type: 'boolean' },
      'dry-run': { type: 'boolean' },
    },
  });
  if (
    !/^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/.test(v.branch ?? '') ||
    !v.agent ||
    !v['spec-file'] ||
    strings.some((key) => v[key] !== undefined && (!v[key].trim() || v[key].startsWith('-')))
  )
    throw new Error(
      'orca-child --branch <харнесс>/<задача> --agent <id> --spec-file <путь> [--model <id>] [--effort <уровень>] [--parent <task_id>] [--allow-stale-base] [--dry-run]',
    );
  const spec = resolve(root, v['spec-file']);
  if (!statSync(spec).isFile() || !statSync(spec).size) throw new Error('Нужен непустой файл спецификации');
  run(root, 'check-ref-format', '--branch', v.branch);
  const show = (selector) => call(['worktree', 'show', '--worktree', selector]).worktree;
  const parent = show('active');
  const sha = run(root, 'rev-parse', 'HEAD');
  if (
    !parent?.id ||
    !parent.repoId ||
    parent.parentWorktreeId ||
    relative(realpathSync.native(root), realpathSync.native(parent.path)) ||
    parent.head !== sha ||
    parent.branch !== run(root, 'symbolic-ref', 'HEAD')
  )
    throw new Error('Запускайте из корня главной сессии Orca. Проверьте путь, родителя и HEAD.');
  if (run(root, 'status', '--porcelain', '--untracked-files=no'))
    throw new Error('Сначала зафиксируйте изменения родителя. Воркеры получают только коммиты.');
  if (!v['allow-stale-base']) {
    run(root, 'fetch', 'origin', 'main');
    const behindText = String(run(root, 'rev-list', '--count', 'HEAD..origin/main')).trim();
    if (!/^\d+$/.test(behindText)) throw new Error('Не удалось определить отставание координатора от origin/main.');
    const behind = Number(behindText);
    if (behind > 0)
      throw new Error(
        `Координатор отстаёт от origin/main на ${behind} коммит(ов). ` +
          'Обновите базу координатора (git fetch origin main и git pull --ff-only или rebase) ' +
          'или передайте --allow-stale-base для намеренной фиксированной базы.',
      );
  }
  const create = [
    'worktree',
    'create',
    '--name',
    v.branch.split('/')[1],
    '--branch',
    v.branch,
    '--parent-worktree',
    'id:' + parent.id,
    '--base-branch',
    sha,
    '--setup',
    'skip',
  ];
  const worker = ['orchestration', 'worker-start', '--agent', v.agent, '--spec-file', spec];
  for (const key of ['model', 'effort', 'parent']) if (v[key]) worker.push('--' + key, v[key]);
  if (v['dry-run']) return { parent: parent.id, sha, create, worker };
  const created = call(create).worktree;
  if (!created?.id || created.id === parent.id)
    throw new Error('Orca не вернула отдельную копию. Сверьте worktree list.');
  const selector = 'id:' + created.id;
  const child = show(selector);
  if (
    child.id !== created.id ||
    child.repoId !== parent.repoId ||
    child.parentWorktreeId !== parent.id ||
    child.branch !== 'refs/heads/' + v.branch ||
    child.head !== sha ||
    run(child.path, 'rev-parse', 'HEAD') !== sha ||
    run(child.path, 'symbolic-ref', 'HEAD') !== child.branch ||
    run(root, 'rev-parse', 'HEAD') !== sha ||
    show('active').id !== parent.id
  )
    throw new Error('Связь или HEAD изменились. Воркер не запущен. Проверьте ' + selector);
  install(created.path);
  const dispatch = call([...worker, '--worktree', selector]);
  return { parent: parent.id, sha, branch: v.branch, child: created.id, dispatch };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(JSON.stringify(startChild(process.argv.slice(2)), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
