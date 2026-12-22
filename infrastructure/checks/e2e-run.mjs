import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runPnpm } from './pnpm.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export function slugify(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24)
    .replace(/-+$/g, '');
}

export function defaultBranch(repoRoot = root) {
  const result = spawnSync('git', ['-C', repoRoot, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8' });
  if (!result.error && result.status === 0) {
    const branch = result.stdout.trim();
    if (branch && branch !== 'HEAD') return branch;
  }
  return basename(repoRoot);
}

export function generateProjectName({
  root: repoRoot = root,
  branch,
  random = () => randomBytes(3).toString('hex'),
} = {}) {
  const label = branch && branch !== 'HEAD' ? branch : basename(repoRoot);
  const slug = slugify(label) || 'worktree';
  const suffix = String(random())
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 8);
  return `mintyflow-e2e-${slug}-${suffix || 'local'}`;
}

export function findFreePort() {
  return new Promise((resolvePort, rejectPort) => {
    const server = createServer();
    server.once('error', rejectPort);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close();
        rejectPort(new Error('Не удалось выбрать свободный порт'));
        return;
      }
      const { port } = address;
      server.close((error) => (error ? rejectPort(error) : resolvePort(port)));
    });
  });
}

export async function resolveE2eEnv({
  env = process.env,
  repoRoot = root,
  branch,
  findFreePort: findPort = findFreePort,
  random,
} = {}) {
  const configuredProject = typeof env.MINTYFLOW_E2E_PROJECT === 'string' ? env.MINTYFLOW_E2E_PROJECT.trim() : '';
  const project = configuredProject || generateProjectName({ root: repoRoot, branch, random });
  const rawPort = env.MINTYFLOW_E2E_PORT;
  const configuredPort = rawPort === undefined || rawPort === null ? '' : String(rawPort).trim();
  const port = configuredPort || String(await findPort());
  return {
    project,
    port,
    env: {
      ...env,
      MINTYFLOW_E2E_PROJECT: project,
      MINTYFLOW_E2E_PORT: port,
    },
  };
}

const defaultSpawn = (args, options) => runPnpm(args, options);

export async function runE2e({
  args = [],
  env = process.env,
  repoRoot = root,
  branch,
  spawn = defaultSpawn,
  findFreePort: findPort = findFreePort,
  random,
  log = (line) => console.log(line),
} = {}) {
  const resolved = await resolveE2eEnv({ env, repoRoot, branch, findFreePort: findPort, random });
  const commandArgs = ['exec', 'playwright', 'test', ...args];
  log(`E2E: проект ${resolved.project}, порт ${resolved.port}`);
  const result = spawn(commandArgs, { cwd: repoRoot, stdio: 'inherit', env: resolved.env });
  if (result?.error) log(`Ошибка запуска Playwright: ${result.error.message}`);
  const exitCode = result?.error ? 1 : (result?.status ?? 1);
  return { exitCode, ...resolved, args: commandArgs };
}

async function main() {
  const result = await runE2e({
    args: process.argv.slice(2),
    branch: defaultBranch(root),
  });
  process.exitCode = result.exitCode;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`Ошибка E2E: ${error.message}`);
    process.exitCode = 1;
  });
}
