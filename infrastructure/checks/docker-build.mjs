import { spawn, spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = resolve(import.meta.dirname, '../..');

export function networkSummary(args) {
  for (const key of ['HTTP_PROXY', 'HTTPS_PROXY', 'NPM_REGISTRY', 'PRISMA_ENGINES_MIRROR']) {
    if (!args[key]) continue;
    const url = URL.parse(args[key]);
    const protocols = key.endsWith('_PROXY') ? ['https:', 'http:'] : ['https:'];
    if (!url || !protocols.includes(url.protocol) || url.username || url.password || url.search || url.hash)
      throw new Error(key + ' — нужен URL без авторизации, параметров и фрагмента, для зеркал обязателен HTTPS.');
  }
  if (!/^[a-zA-Z0-9._-]{1,64}$/.test(args.MINTYFLOW_CACHE_ID ?? ''))
    throw new Error('Проверьте MINTYFLOW_CACHE_ID (1–64 символа A-Z, a-z, 0-9, точка, дефис или подчёркивание).');
  const flag = (value) => (value ? 'да' : 'нет');
  return [
    'HTTP proxy ' + flag(args.HTTP_PROXY),
    'HTTPS proxy ' + flag(args.HTTPS_PROXY),
    'NO_PROXY ' + flag(args.NO_PROXY),
    'зеркало npm ' + flag(args.NPM_REGISTRY !== 'https://registry.npmjs.org'),
    'зеркало Prisma ' + flag(args.PRISMA_ENGINES_MIRROR !== 'https://binaries.prisma.sh'),
    'отдельный кэш ' + flag(args.MINTYFLOW_CACHE_ID !== 'mintyflow'),
  ].join(', ');
}

export function inspectBuild(compose = ['compose'], env = process.env) {
  const config = spawnSync('docker', [...compose, 'config', '--format', 'json'], {
    cwd: root,
    env,
    encoding: 'utf8',
  });
  if (config.error) throw config.error;
  if (config.status !== 0) throw new Error('Проверьте файлы Compose и переменные окружения.');
  const services = Object.values(JSON.parse(config.stdout).services);
  const builds = services.map((service) => service.build?.args).filter((args) => args?.MINTYFLOW_CACHE_ID != null);
  if (!builds.length) throw new Error('Compose не подключил infrastructure/compose/compose.build.yaml.');
  return [...new Set(builds.map(networkSummary))].join('\n');
}

function attempt(args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', args, { cwd: root, env, stdio: ['inherit', 'pipe', 'pipe'] });
    let tail = '';
    for (const stream of ['stdout', 'stderr']) {
      child[stream].setEncoding('utf8').on('data', (data) => {
        process[stream].write(data);
        tail = (tail + data).slice(-16384);
      });
    }
    child.on('error', reject);
    child.on('close', (status) => resolve({ status, tail }));
  });
}

export async function retryBuild(run, wait = sleep) {
  for (const delay of [2000, 8000, 0]) {
    const { status, tail } = await run();
    if (status !== 1 || !delay) return status ?? 1;
    if (
      /certificate|x509|unauthorized|forbidden|denied|integrity|checksum|lockfile is (?:outdated|broken)|ERR_PNPM_OUTDATED|ENOSPC|canceled|terminated|\b(?:401|403|407)\b/i.test(
        tail,
      )
    )
      return status;
    if (
      !/ECONNRESET|ETIMEDOUT|EAI_AGAIN|i\/o timeout|connection reset by peer|temporary failure resolving|TLS handshake timeout|(?:status(?: code)?[: ]+|HTTP(?:\/\S+)? )(?:502|503|504)\b/i.test(
        tail,
      )
    )
      return status;
    console.error('Сетевой сбой Docker. Повтор сборки через ' + delay / 1000 + ' с.');
    await wait(delay);
  }
}

export function build(compose, services = [], env = process.env) {
  console.log(inspectBuild(compose, env));
  return retryBuild(() => attempt([...compose, 'build', ...services], env));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await build(['compose']);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
