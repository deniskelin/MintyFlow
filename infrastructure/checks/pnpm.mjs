import { spawnSync } from 'node:child_process';

function quote(value) {
  return /[\s"]/.test(value) ? `"${value.replaceAll('"', '\\"')}"` : value;
}

export function pnpmCommand(args) {
  return process.platform === 'win32' ? `pnpm ${args.map(quote).join(' ')}` : 'pnpm';
}

export function pnpmArgs(args) {
  return process.platform === 'win32' ? { shell: true } : { args };
}

export function runPnpm(args, options = {}) {
  if (process.platform === 'win32') {
    return spawnSync(`pnpm ${args.map(quote).join(' ')}`, { shell: true, ...options });
  }
  return spawnSync('pnpm', args, options);
}

export function installDependencies(cwd, run = runPnpm) {
  const args = ['install', '--frozen-lockfile', '--ignore-scripts'];
  const result = run(args, { cwd, stdio: ['ignore', 'inherit', 'inherit'] });
  if (result?.error || result?.status !== 0) {
    const reason = result?.error?.message || `код выхода ${result?.status}`;
    throw new Error(
      `Не удалось установить зависимости в ${cwd} (${reason}). Выполните вручную: pnpm ${args.join(' ')}`,
    );
  }
}
