import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import type { DiagnosticCheck, DiagnosticsReport } from '../shared/types';
import type { DB } from './db';
import { APP_VERSION } from './config';
import { listBackups } from './backups';
import { probeRuntimes } from './runtimes';
import { toWslPath } from './testRunner';

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

function versionAtLeast(current: string, target: string): boolean {
  const a = current.replace(/^v/, '').split('.').map((part) => Number(part) || 0);
  const b = target.split('.').map((part) => Number(part) || 0);
  for (let index = 0; index < 3; index += 1) {
    if ((a[index] || 0) !== (b[index] || 0)) return (a[index] || 0) > (b[index] || 0);
  }
  return true;
}

function dshNodeSupported(version: string): boolean {
  const clean = version.replace(/^v/, '');
  const major = Number(clean.split('.')[0]);
  if (major === 24) return versionAtLeast(clean, '24.22.3');
  if (major >= 26) return versionAtLeast(clean, '26.13.1');
  return false;
}

function runWslCheck(script: string, args: string[], timeout = 12_000) {
  const distro = (process.env.OAH_TEST_WSL_DISTRO || 'Ubuntu').trim();
  return spawnSync('wsl.exe', ['-d', distro, '--', 'bash', script, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    timeout,
  });
}

function firstLine(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean) || '';
}

export async function getDiagnostics(db: DB, dataDir: string): Promise<DiagnosticsReport> {
  const checks: DiagnosticCheck[] = [];
  const nodeVersion = process.version;
  checks.push({
    id: 'node',
    label: 'Windows Node',
    status: dshNodeSupported(nodeVersion) ? 'ok' : 'warn',
    detail: dshNodeSupported(nodeVersion)
      ? `${nodeVersion} · 满足 DSH 的 Node ^24.22.3 || >=26.13.1`
      : `${nodeVersion} · 低于 DSH 要求；建议升级到 24.22.3+ 或 26.13.1+`,
  });

  const runtimes = await probeRuntimes(true);
  for (const runtime of runtimes.filter((item) => item.id !== 'demo')) {
    checks.push({
      id: `runtime-${runtime.id}`,
      label: runtime.label,
      status: runtime.available ? 'ok' : runtime.id === 'codex' ? 'info' : 'warn',
      detail: `${runtime.statusLabel} · ${runtime.detail}`,
    });
  }

  const databaseFile = path.join(dataDir, 'oah.sqlite');
  let databaseBytes = 0;
  try {
    databaseBytes += fs.statSync(databaseFile).size;
    for (const suffix of ['-wal', '-shm']) {
      try {
        databaseBytes += fs.statSync(databaseFile + suffix).size;
      } catch {
        /* optional WAL sidecars */
      }
    }
    const integrity = db.prepare('PRAGMA integrity_check').all() as Array<{ integrity_check?: string }>;
    const sqliteVersion = (db.prepare('SELECT sqlite_version() AS version').get() as { version: string }).version;
    const ok = integrity.length === 1 && integrity[0].integrity_check === 'ok';
    checks.push({
      id: 'database',
      label: 'SQLite 数据库',
      status: ok ? 'ok' : 'error',
      detail: `${ok ? '完整性检查通过' : '完整性检查失败'} · SQLite ${sqliteVersion} · ${formatBytes(databaseBytes)}`,
    });
  } catch (error) {
    checks.push({
      id: 'database',
      label: 'SQLite 数据库',
      status: 'error',
      detail: `无法读取数据库：${error instanceof Error ? error.message : String(error)}`,
    });
  }

  const backups = listBackups(dataDir);
  const autoEnabled = process.env.OAH_BACKUP_AUTO !== '0';
  const latest = backups[0];
  checks.push({
    id: 'backups',
    label: '备份与恢复',
    status: backups.length === 0 ? 'warn' : autoEnabled ? 'ok' : 'warn',
    detail: backups.length === 0
      ? '还没有备份快照'
      : `${backups.length} 份快照 · 最近 ${latest.createdAt} · 自动备份${autoEnabled ? '已开启' : '已关闭'}`,
  });

  try {
    fs.accessSync(dataDir, fs.constants.R_OK | fs.constants.W_OK);
    checks.push({
      id: 'data-dir',
      label: '数据目录',
      status: 'ok',
      detail: `${dataDir} · 可读写`,
    });
  } catch {
    checks.push({ id: 'data-dir', label: '数据目录', status: 'error', detail: `${dataDir} · 无法读写` });
  }

  try {
    const stat = fs.statfsSync(dataDir);
    const freeBytes = Number(stat.bavail) * Number(stat.bsize);
    checks.push({
      id: 'disk',
      label: '磁盘空间',
      status: freeBytes > 2 * 1024 ** 3 ? 'ok' : 'warn',
      detail: `数据目录所在盘可用 ${formatBytes(freeBytes)}`,
    });
  } catch {
    checks.push({ id: 'disk', label: '磁盘空间', status: 'info', detail: '当前平台无法读取剩余空间' });
  }

  if (process.platform !== 'win32') {
    checks.push({ id: 'wsl-node', label: 'WSL 便携 Node', status: 'info', detail: '当前不是 Windows 平台，受控测试会使用本机工作树' });
    checks.push({ id: 'wsl-pnpm', label: 'WSL pnpm', status: 'info', detail: '当前不是 Windows 平台' });
  } else if (process.env.OAH_TEST_WSL_DISABLE === '1') {
    checks.push({ id: 'wsl-node', label: 'WSL 便携 Node', status: 'warn', detail: '已通过 OAH_TEST_WSL_DISABLE 关闭，受控测试会回退本机工作树' });
    checks.push({ id: 'wsl-pnpm', label: 'WSL pnpm', status: 'info', detail: 'WSL 测试已关闭' });
  } else {
    const script = fileURLToPath(new URL('./wsl-test-runner.sh', import.meta.url));
    const scriptWsl = toWslPath(script);
    if (!scriptWsl) {
      checks.push({ id: 'wsl-node', label: 'WSL 便携 Node', status: 'warn', detail: '测试脚本不在 WSL 可挂载的盘符下' });
      checks.push({ id: 'wsl-pnpm', label: 'WSL pnpm', status: 'info', detail: '测试脚本不在 WSL 可挂载的盘符下' });
      return {
        generatedAt: new Date().toISOString(),
        appVersion: APP_VERSION,
        nodeVersion,
        platform: `${process.platform}-${process.arch}`,
        dataDir,
        checks,
      };
    }
    const nodeDir = process.env.OAH_WSL_NODE_DIR || '';
    const nodeResult = runWslCheck(scriptWsl, ['--check', nodeDir]);
    if (nodeResult.error) {
      checks.push({ id: 'wsl-node', label: 'WSL 便携 Node', status: 'warn', detail: `WSL 无法启动：${nodeResult.error.message}；受控测试会回退本机工作树` });
    } else if (nodeResult.status !== 0) {
      checks.push({ id: 'wsl-node', label: 'WSL 便携 Node', status: 'warn', detail: `${firstLine(nodeResult.stderr) || '未找到便携 Node'}；受控测试会回退本机工作树` });
    } else {
      checks.push({ id: 'wsl-node', label: 'WSL 便携 Node', status: 'ok', detail: `${firstLine(nodeResult.stdout) || '可用'} · 可在临时副本中运行受控测试` });
    }

    const pnpmResult = runWslCheck(scriptWsl, ['--check-pnpm', nodeDir]);
    if (pnpmResult.status === 0) {
      checks.push({ id: 'wsl-pnpm', label: 'WSL pnpm', status: 'ok', detail: `${firstLine(pnpmResult.stdout) || '可用'} · 可自动安装 pnpm 项目依赖` });
    } else {
      checks.push({
        id: 'wsl-pnpm',
        label: 'WSL pnpm',
        status: 'warn',
        detail: `${firstLine(pnpmResult.stderr) || 'WSL 中没有 pnpm'}；pnpm 项目需要在 WSL 安装 pnpm 后才能自动安装依赖`,
      });
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    appVersion: APP_VERSION,
    nodeVersion,
    platform: `${process.platform}-${process.arch}`,
    dataDir,
    checks,
  };
}
