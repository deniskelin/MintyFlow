import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const archivePattern = /^(manual|auto|before-update)-\d{4}-\d{2}-\d{2}-\d{6}\.age$/;

export function selectLatestBackup(dir) {
  if (!existsSync(dir)) throw new Error(`Каталог резервных копий не найден: ${dir}`);
  const entries = readdirSync(dir)
    .filter((name) => archivePattern.test(name))
    .map((name) => {
      const path = resolve(dir, name);
      const stat = statSync(path);
      if (!stat.isFile() || stat.size === 0) throw new Error(`Архив повреждён или пуст: ${name}`);
      return { name, path, modifiedAt: stat.mtimeMs, size: stat.size };
    })
    .sort((left, right) => right.modifiedAt - left.modifiedAt);
  if (!entries.length) throw new Error(`В каталоге ${dir} нет архивов резервных копий`);
  return entries[0];
}

export function formatAge(hours) {
  if (hours < 1) return `${Math.round(hours * 60)} мин.`;
  if (hours < 48) return `${hours.toFixed(1)} ч.`;
  return `${(hours / 24).toFixed(1)} дн.`;
}

function parseArguments(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dir') options.dir = argv[++i];
    else if (arg === '--max-age-hours') options.maxAgeHours = Number(argv[++i]);
    else if (arg === '--help' || arg === '-h') options.help = true;
    else if (!arg.startsWith('-') && !options.archive) options.archive = arg;
    else throw new Error(`Неизвестный аргумент: ${arg}`);
  }
  return options;
}

function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    console.log(
      'Использование: node infrastructure/checks/backup-verify.mjs [имя-файла.age] [--dir каталог] [--max-age-hours N]',
    );
    return;
  }
  const dir = resolve(options.dir || process.env.MINTYFLOW_BACKUP_DIR || 'backups');
  let archive;
  if (options.archive) {
    if (!archivePattern.test(options.archive))
      throw new Error('Имя архива не соответствует формату резервной копии');
    const path = resolve(dir, options.archive);
    if (!existsSync(path)) throw new Error(`Архив не найден: ${path}`);
    const stat = statSync(path);
    if (!stat.isFile() || stat.size === 0) throw new Error(`Архив повреждён или пуст: ${options.archive}`);
    archive = { name: options.archive, path, modifiedAt: stat.mtimeMs, size: stat.size };
  } else {
    archive = selectLatestBackup(dir);
  }
  const ageHours = (Date.now() - archive.modifiedAt) / 3_600_000;
  console.log(
    `Проверка архива ${archive.name} (${(archive.size / 1024).toFixed(1)} КиБ, возраст ${formatAge(ageHours)})`,
  );
  if (Number.isFinite(options.maxAgeHours) && ageHours > options.maxAgeHours) {
    throw new Error(`Архив старше допустимого срока: ${formatAge(ageHours)} > ${options.maxAgeHours} ч.`);
  }
  const result = spawnSync('docker', ['compose', 'run', '--build', '--no-deps', '--rm', 'restore', archive.name], {
    cwd: resolve('.'),
    stdio: 'inherit',
    env: { ...process.env, MINTYFLOW_BACKUP_DIR: dir },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Восстановление архива завершилось с кодом ${result.status}`);
  console.log('Резервная копия расшифрована и восстановлена во временной базе.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`Ошибка backup-verify: ${error.message}`);
    process.exitCode = 1;
  }
}
