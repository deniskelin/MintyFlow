import { chmod, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';

function numberEnv(name: string, fallback: number) {
  const value = Number(process.env[name] ?? '');
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export function archiveConfig() {
  const root = resolve(process.env.MINTYFLOW_DATA_ARCHIVE_DIR || join(tmpdir(), 'mintyflow-data-archive'));
  return {
    root,
    previewTtlMs: numberEnv('MINTYFLOW_DATA_ARCHIVE_PREVIEW_TTL_MS', 60 * 60 * 1000),
    exportTtlMs: numberEnv('MINTYFLOW_DATA_ARCHIVE_EXPORT_TTL_MS', 60 * 60 * 1000),
    retentionMs: numberEnv('MINTYFLOW_DATA_ARCHIVE_RETENTION_MS', 7 * 24 * 60 * 60 * 1000),
    maxZipBytes: numberEnv('MINTYFLOW_DATA_ARCHIVE_MAX_ZIP_BYTES', 64 * 1024 * 1024),
    maxUnzippedBytes: numberEnv('MINTYFLOW_DATA_ARCHIVE_MAX_UNZIPPED_BYTES', 256 * 1024 * 1024),
    maxEntryBytes: numberEnv('MINTYFLOW_DATA_ARCHIVE_MAX_ENTRY_BYTES', 128 * 1024 * 1024),
    maxEntries: numberEnv('MINTYFLOW_DATA_ARCHIVE_MAX_ENTRIES', 2048),
    maxCompressionRatio: numberEnv('MINTYFLOW_DATA_ARCHIVE_MAX_RATIO', 200),
    exportLimitMs: numberEnv('MINTYFLOW_DATA_ARCHIVE_EXPORT_LIMIT_MS', 5 * 60 * 1000),
    importLimitMs: numberEnv('MINTYFLOW_DATA_ARCHIVE_IMPORT_LIMIT_MS', 5 * 60 * 1000),
    maxRecordsPerPortfolio: numberEnv('MINTYFLOW_DATA_ARCHIVE_MAX_RECORDS_PER_PORTFOLIO', 50000),
  };
}

export function archiveRoot() {
  return archiveConfig().root;
}

export function safeArchivePath(relative: string) {
  const root = archiveRoot();
  const full = resolve(root, relative);
  if (full !== root && !full.startsWith(root + sep)) throw new Error('INVALID_ARCHIVE_PATH');
  return full;
}

export async function ensureArchiveDir() {
  const root = archiveRoot();
  await mkdir(root, { recursive: true, mode: 0o700 });
  await chmod(root, 0o700).catch(() => undefined);
  return root;
}

export function newStorageRelative(prefix: string, extension: string) {
  return join(prefix, `${randomUUID()}${extension}`);
}

export async function writeArchiveFile(relative: string, data: Buffer | string) {
  const path = safeArchivePath(relative);
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, data, { mode: 0o600 });
  return path;
}

export async function readArchiveFile(relative: string) {
  return fsRead(safeArchivePath(relative));
}

async function fsRead(path: string) {
  return readFile(path);
}

export async function archiveFileExists(relative: string | null | undefined) {
  if (!relative) return false;
  try {
    return (await stat(safeArchivePath(relative))).isFile();
  } catch {
    return false;
  }
}

export async function removeArchivePath(relative: string | null | undefined) {
  if (!relative) return;
  try {
    const path = safeArchivePath(relative);
    await rm(path, { force: true });
  } catch {
    // Cleanup ignores absent or stale files.
  }
}

export async function removeArchiveDir(relative: string | null | undefined) {
  if (!relative) return;
  try {
    const path = safeArchivePath(relative);
    if (path !== archiveRoot()) await rm(path, { recursive: true, force: true });
  } catch {
    // Cleanup ignores absent or stale directories.
  }
}

export function storagePath(relative: string) {
  return safeArchivePath(relative);
}

export async function removeOrphanArchiveDirs(
  prefix: 'imports' | 'exports',
  knownJobIds: Set<string>,
  olderThan: Date,
) {
  const root = archiveRoot();
  const entries = await readdir(join(root, prefix), { withFileTypes: true }).catch(() => null);
  if (!entries) return;
  for (const entry of entries) {
    if (!entry.isDirectory() || knownJobIds.has(entry.name)) continue;
    const path = join(root, prefix, entry.name);
    try {
      const info = await stat(path);
      if (info.mtime <= olderThan) await rm(path, { recursive: true, force: true });
    } catch {
      // Очистка игнорирует уже удалённые или недоступные каталоги.
    }
  }
}
