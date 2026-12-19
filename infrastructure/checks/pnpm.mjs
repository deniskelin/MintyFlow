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
