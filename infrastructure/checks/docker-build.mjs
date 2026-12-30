import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = resolve(import.meta.dirname, '../..');
export const buildLogPath = resolve(root, '.local', 'docker-build.log');

function logLabel(path) {
  return relative(root, path).replaceAll('\\', '/');
}

export function captureBuildLog({
  logFile = buildLogPath,
  header = '',
  verbose = process.env.MINTYFLOW_BUILD_VERBOSE === '1',
  stdout = process.stdout,
  stderr = process.stderr,
} = {}) {
  mkdirSync(dirname(logFile), { recursive: true });
  writeFileSync(logFile, header);
  let tail = '';
  return {
    get tail() {
      return tail;
    },
    write(stream, data) {
      appendFileSync(logFile, data);
      tail = (tail + data).slice(-16384);
      if (verbose) (stream === 'stderr' ? stderr : stdout).write(data);
    },
    flush(status) {
      if (status === 0) return;
      const label = logLabel(logFile);
      if (verbose) {
        stderr.write(`Сборка Docker не удалась (статус ${status ?? 'signal'}); полный журнал: ${label}\n`);
      } else {
        stderr.write(`Сборка Docker не удалась (статус ${status ?? 'signal'}); хвост журнала ${label}:\n${tail}`);
        if (tail && !tail.endsWith('\n')) stderr.write('\n');
      }
    },
  };
}

export function networkSummary(args) {
  for (const key of ['HTTP_PROXY', 'HTTPS_PROXY', 'NPM_REGISTRY', 'PRISMA_ENGINES_MIRROR']) {
    if (!args[key]) continue;
    const url = URL.parse(args[key]);
    const protocols = key.endsWith('_PROXY') ? ['https:', 'http:'] : ['https:'];
    if (!url || !protocols.includes(url.protocol) || url.username || url.password || url.search || url.hash) {
      const hint = key.endsWith('_PROXY')
        ? ' Задайте документированный прокси, например http://18.11.11.2:7890 (docs/agents/diagnostics.md#сеть-прокси-и-docker).'
        : '';
      throw new Error(
        key + ' — нужен URL без авторизации, параметров и фрагмента, для зеркал обязателен HTTPS.' + hint,
      );
    }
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
    const capture = captureBuildLog({
      header: '$ docker ' + args.join(' ') + '\n',
      verbose: env.MINTYFLOW_BUILD_VERBOSE === '1',
    });
    const child = spawn('docker', args, { cwd: root, env, stdio: ['inherit', 'pipe', 'pipe'] });
    for (const stream of ['stdout', 'stderr']) {
      child[stream].setEncoding('utf8').on('data', (data) => capture.write(stream, data));
    }
    child.on('error', reject);
    child.on('close', (status) => {
      capture.flush(status);
      resolve({ status, tail: capture.tail });
    });
  });
}

export function buildxBuilderConfig(env = process.env) {
  const name = env.MINTYFLOW_BUILDX_BUILDER?.trim();
  if (!name) return null;
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(name))
    throw new Error('Проверьте MINTYFLOW_BUILDX_BUILDER (имя builder Buildx).');
  const image = env.MINTYFLOW_BUILDX_IMAGE?.trim();
  if (!image || !/^[^\s@]+@sha256:[0-9a-f]{64}$/i.test(image))
    throw new Error('Проверьте MINTYFLOW_BUILDX_IMAGE (образ BuildKit по дайджесту sha256).');
  return { name, image };
}

function commandFailure(result) {
  return (result.stderr || result.stdout || String(result.status ?? 'signal')).trim();
}

export function recreateBuildxBuilder({ name, image }, run = spawnSync) {
  const remove = run('docker', ['buildx', 'rm', name], { encoding: 'utf8' });
  if (remove.error) throw remove.error;
  if (remove.status !== 0 && !/no builder/i.test(commandFailure(remove)))
    throw new Error('Не удалось удалить buildx builder: ' + commandFailure(remove));
  const create = run(
    'docker',
    [
      'buildx',
      'create',
      '--name',
      name,
      '--driver',
      'docker-container',
      '--driver-opt',
      'default-load=true',
      '--driver-opt',
      'image=' + image,
      '--use',
      '--bootstrap',
    ],
    { encoding: 'utf8' },
  );
  if (create.error) throw create.error;
  if (create.status !== 0) throw new Error('Не удалось пересоздать buildx builder: ' + commandFailure(create));
}

function failureSignal(tail) {
  // Строки прогресса BuildKit вида `#26 CANCELED` остаются в журнале любого
  // прерванного билда и не описывают причину ошибки — убираем их из разбора,
  // чтобы случайный `canceled` не отменял повтор для временных сбоев.
  return tail
    .split('\n')
    .filter((line) => !/^#\d+\s+CANCELED\b/.test(line))
    .join('\n');
}

export async function retryBuild(run, wait = sleep, reset = null) {
  for (const delay of [2000, 8000, 16000, 0]) {
    const { status, tail } = await run();
    if (status !== 1 || !delay) return status ?? 1;
    const signal = failureSignal(tail);
    const leaseLost = /lease\s+"[^"]+"[:\s]+not found/i.test(signal);
    if (
      !leaseLost &&
      /certificate|x509|unauthorized|forbidden|denied|integrity|checksum|lockfile is (?:outdated|broken)|ERR_PNPM_OUTDATED|ENOSPC|canceled|terminated|\b(?:401|403|407)\b/i.test(
        signal,
      )
    )
      return status;
    if (
      !/ECONNRESET|ETIMEDOUT|EAI_AGAIN|i\/o timeout|connection reset by peer|temporary failure resolving|TLS handshake timeout|lease\s+"[^"]+"[:\s]+not found|(?:status(?: code)?[: ]+|HTTP(?:\/\S+)? )(?:502|503|504)\b/i.test(
        signal,
      )
    )
      return status;
    if (leaseLost && reset) {
      console.error('Потеря lease BuildKit. Пересоздаю builder перед повтором.');
      await reset();
    }
    console.error('Временный сбой Docker. Повтор сборки через ' + delay / 1000 + ' с.');
    await wait(delay);
  }
}

export async function build(compose, services = [], env = process.env) {
  if (env.MINTYFLOW_LAYER_CACHE === '1') {
    compose = [...compose, '-f', 'infrastructure/compose/compose.cache.yaml'];
    if (env.MINTYFLOW_EXPORT_CACHE === '1') compose.push('-f', 'infrastructure/compose/compose.export.yaml');
  }
  console.log(inspectBuild(compose, env));
  const builder = buildxBuilderConfig(env);
  const reset = builder ? () => recreateBuildxBuilder(builder) : null;
  const status = await retryBuild(() => attempt([...compose, 'build', ...services], env), sleep, reset);
  console.log(`Docker build ${status === 0 ? 'завершён' : 'не выполнен'}; журнал: ${logLabel(buildLogPath)}`);
  return status;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await build(['compose']);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
