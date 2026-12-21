import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { BackupCounts, BackupInfo, BackupKind, BackupsReport } from '../shared/types';
import type { DB } from './db';

const BACKUP_TABLES = ['projects', 'roles', 'agents', 'tasks', 'runs', 'events', 'activity'] as const;
const BACKUP_NAME_RE = /^oah-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z-(manual|auto|pre-restore)\.sqlite$/;

export const AUTO_BACKUP_RETENTION = 14;
export const PRE_RESTORE_BACKUP_RETENTION = 5;

function emptyCounts(): BackupCounts {
  return { projects: 0, roles: 0, agents: 0, tasks: 0, runs: 0, events: 0, activity: 0 };
}

export function isBackupName(name: string): boolean {
  return BACKUP_NAME_RE.test(name);
}

function stampFromDate(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.(\d{3})Z$/, '$1Z');
}

function createdAtFromName(name: string): string {
  const match = name.match(BACKUP_NAME_RE);
  if (!match) throw new Error('备份文件名不符合林地格式。');
  const [, year, month, day, hour, minute, second, ms] = match;
  return `${year}-${month}-${day}T${hour}:${minute}:${second}.${ms}Z`;
}

function kindFromName(name: string): BackupKind {
  const match = name.match(BACKUP_NAME_RE);
  if (!match) throw new Error('备份文件名不符合林地格式。');
  return match[8] as BackupKind;
}

function localDayKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function backupsDir(dataDir: string): string {
  return path.join(dataDir, 'backups');
}

export function backupFilePath(dataDir: string, name: string): string {
  if (!isBackupName(name)) throw new Error('备份文件名不符合林地格式。');
  return path.join(backupsDir(dataDir), name);
}

function readCounts(database: DatabaseSync): BackupCounts {
  const counts = emptyCounts();
  for (const table of BACKUP_TABLES) {
    counts[table] = Number((database.prepare(`SELECT COUNT(*) AS count FROM "${table}"`).get() as { count: number }).count);
  }
  return counts;
}

function readIntegrity(database: DatabaseSync): boolean {
  const result = database.prepare('PRAGMA integrity_check').all() as Array<{ integrity_check?: string }>;
  return result.length === 1 && result[0].integrity_check === 'ok';
}

function readBackupInfo(dataDir: string, name: string): BackupInfo {
  const file = backupFilePath(dataDir, name);
  const stat = fs.statSync(file);
  let valid = false;
  let counts = emptyCounts();
  let database: DatabaseSync | null = null;
  try {
    database = new DatabaseSync(file, { readOnly: true });
    valid = readIntegrity(database);
    if (valid) counts = readCounts(database);
  } catch {
    valid = false;
  } finally {
    try {
      database?.close();
    } catch {
      /* ignore close failures while inspecting a damaged file */
    }
  }
  return {
    name,
    kind: kindFromName(name),
    createdAt: createdAtFromName(name),
    sizeBytes: stat.size,
    valid,
    counts,
  };
}

export function listBackups(dataDir: string): BackupInfo[] {
  const dir = backupsDir(dataDir);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter(isBackupName)
    .map((name) => {
      try {
        return readBackupInfo(dataDir, name);
      } catch {
        return null;
      }
    })
    .filter((item): item is BackupInfo => Boolean(item))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function backupsReport(dataDir: string): BackupsReport {
  return {
    backups: listBackups(dataDir),
    autoEnabled: process.env.OAH_BACKUP_AUTO !== '0',
    autoRetention: AUTO_BACKUP_RETENTION,
    preRestoreRetention: PRE_RESTORE_BACKUP_RETENTION,
  };
}

export function createBackup(db: DB, dataDir: string, kind: BackupKind = 'manual', now = new Date()): BackupInfo {
  const dir = backupsDir(dataDir);
  fs.mkdirSync(dir, { recursive: true });
  let at = new Date(now.getTime());
  let name = '';
  let file = '';
  // Millisecond timestamps are normally unique; step forward if two snapshots
  // are requested within the same millisecond.
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    name = `oah-${stampFromDate(at)}-${kind}.sqlite`;
    file = path.join(dir, name);
    if (!fs.existsSync(file)) break;
    at = new Date(at.getTime() + 1);
  }
  if (fs.existsSync(file)) throw new Error('无法为备份生成唯一的文件名。');
  const temp = path.join(dir, `.${name}.tmp`);
  try {
    db.exec(`VACUUM INTO '${temp.replace(/'/g, "''")}'`);
    fs.renameSync(temp, file);
  } catch (error) {
    try {
      fs.rmSync(temp, { force: true });
    } catch {
      /* ignore cleanup failure */
    }
    throw error;
  }
  const info = readBackupInfo(dataDir, name);
  if (!info.valid) throw new Error('备份文件创建后校验失败。');
  return info;
}

function validateBackupForRestore(db: DB, file: string): void {
  let backup: DatabaseSync | null = null;
  try {
    backup = new DatabaseSync(file, { readOnly: true });
    if (!readIntegrity(backup)) throw new Error('备份完整性检查没有通过。');
    for (const table of BACKUP_TABLES) {
      const liveColumns = (db.prepare(`PRAGMA main.table_info("${table}")`).all() as Array<{ name: string }>).map((c) => c.name);
      const backupColumns = (backup.prepare(`PRAGMA main.table_info("${table}")`).all() as Array<{ name: string }>).map((c) => c.name);
      if (liveColumns.length === 0 || backupColumns.length === 0) {
        throw new Error(`备份里缺少数据表：${table}。`);
      }
      if (liveColumns.join('\0') !== backupColumns.join('\0')) {
        throw new Error('这个备份与当前版本的数据结构不兼容，无法直接恢复。');
      }
    }
  } finally {
    try {
      backup?.close();
    } catch {
      /* ignore */
    }
  }
}

function tableCounts(database: DB, prefix: 'main' | 'restore'): BackupCounts {
  const counts = emptyCounts();
  for (const table of BACKUP_TABLES) {
    counts[table] = Number((database.prepare(`SELECT COUNT(*) AS count FROM ${prefix}."${table}"`).get() as { count: number }).count);
  }
  return counts;
}

export function restoreBackup(
  db: DB,
  dataDir: string,
  name: string,
  now = new Date(),
): { restored: BackupInfo; safetyBackup: BackupInfo } {
  if (!isBackupName(name)) throw new Error('备份文件名不符合林地格式。');
  const file = backupFilePath(dataDir, name);
  if (!fs.existsSync(file)) throw new Error('找不到这份备份。');
  validateBackupForRestore(db, file);

  const safetyBackup = createBackup(db, dataDir, 'pre-restore', now);
  let attached = false;
  let inTransaction = false;
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.prepare('ATTACH DATABASE ? AS restore').run(file);
    attached = true;
    db.exec('BEGIN IMMEDIATE');
    inTransaction = true;
    for (const table of [...BACKUP_TABLES].reverse()) {
      db.exec(`DELETE FROM main."${table}"`);
    }
    for (const table of BACKUP_TABLES) {
      db.exec(`INSERT INTO main."${table}" SELECT * FROM restore."${table}"`);
    }
    const expected = tableCounts(db, 'restore');
    const actual = tableCounts(db, 'main');
    if (JSON.stringify(expected) !== JSON.stringify(actual)) {
      throw new Error('恢复后的数据行数与备份不一致，已撤销。');
    }
    const violations = db.prepare('PRAGMA main.foreign_key_check').all();
    if (violations.length > 0) throw new Error('备份包含不符合当前数据关系的数据，无法恢复。');
    db.exec("DELETE FROM main.sqlite_sequence WHERE name IN ('events','activity')");
    db.exec("INSERT INTO main.sqlite_sequence (name, seq) SELECT 'events', COALESCE(MAX(id), 0) FROM main.events");
    db.exec("INSERT INTO main.sqlite_sequence (name, seq) SELECT 'activity', COALESCE(MAX(id), 0) FROM main.activity");
    db.exec('COMMIT');
    inTransaction = false;
    db.exec('DETACH DATABASE restore');
    attached = false;
  } catch (error) {
    if (inTransaction) {
      try {
        db.exec('ROLLBACK');
      } catch {
        /* ignore rollback failure */
      }
    }
    if (attached) {
      try {
        db.exec('DETACH DATABASE restore');
      } catch {
        /* ignore */
      }
    }
    throw error;
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
  return { restored: readBackupInfo(dataDir, name), safetyBackup };
}

export function deleteBackup(dataDir: string, name: string): void {
  const file = backupFilePath(dataDir, name);
  if (!fs.existsSync(file)) throw new Error('找不到这份备份。');
  fs.unlinkSync(file);
}

function pruneKind(dataDir: string, kind: BackupKind, keep: number): void {
  const candidates = listBackups(dataDir)
    .filter((backup) => backup.kind === kind)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  for (const backup of candidates.slice(keep)) {
    try {
      fs.rmSync(backupFilePath(dataDir, backup.name), { force: true });
    } catch {
      /* prune is best-effort; a failed delete should not break a backup run */
    }
  }
}

export function pruneBackups(dataDir: string): void {
  pruneKind(dataDir, 'auto', AUTO_BACKUP_RETENTION);
  pruneKind(dataDir, 'pre-restore', PRE_RESTORE_BACKUP_RETENTION);
}

export function maybeCreateDailyBackup(db: DB, dataDir: string, now = new Date()): BackupInfo | null {
  const today = localDayKey(now);
  const already = listBackups(dataDir).some(
    (backup) => backup.kind === 'auto' && localDayKey(new Date(backup.createdAt)) === today,
  );
  if (already) return null;
  const created = createBackup(db, dataDir, 'auto', now);
  pruneBackups(dataDir);
  return created;
}

export function startDailyBackupSchedule(db: DB, dataDir: string): () => void {
  const run = () => {
    try {
      const created = maybeCreateDailyBackup(db, dataDir);
      if (created) console.log(`[woodland] 已生成每日自动备份：${created.name}`);
    } catch (error) {
      console.error('[woodland] 每日自动备份失败', error);
    }
  };
  run();
  const timer = setInterval(run, 60 * 60 * 1000);
  timer.unref();
  return () => clearInterval(timer);
}
