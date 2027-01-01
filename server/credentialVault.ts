import { spawnSync } from 'node:child_process';
import path from 'node:path';
import type { RuntimeCredentialKind, RuntimeProfileCredential } from '../shared/types';
import { connectedDesktopCredentialBridge, type DesktopCredentialBridge } from './desktopCredentialBridge';
import { nowIso, type DB } from './db';
import { HttpError } from './errors';

export const CREDENTIAL_SCHEME = 'dpapi-current-user-v1';
export const SAFE_STORAGE_SCHEME = 'electron-safe-storage-v1';
const ENTROPY = 'Woodland.Credentials.v1';

const PROTECT_SCRIPT = [
  'Add-Type -AssemblyName System.Security',
  '$bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())',
  `$entropy = [Text.Encoding]::UTF8.GetBytes('${ENTROPY}')`,
  '$protected = [Security.Cryptography.ProtectedData]::Protect($bytes, $entropy, [Security.Cryptography.DataProtectionScope]::CurrentUser)',
  '[Console]::Out.Write([Convert]::ToBase64String($protected))',
].join('\n');

const UNPROTECT_SCRIPT = [
  'Add-Type -AssemblyName System.Security',
  '$bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())',
  `$entropy = [Text.Encoding]::UTF8.GetBytes('${ENTROPY}')`,
  '$plain = [Security.Cryptography.ProtectedData]::Unprotect($bytes, $entropy, [Security.Cryptography.DataProtectionScope]::CurrentUser)',
  '[Console]::Out.Write([Convert]::ToBase64String($plain))',
].join('\n');

const credentialCache = new Map<string, { ciphertext: string; value: string }>();
const credentialErrors = new Map<string, string>();
const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

function cacheKey(profileId: string, kind: RuntimeCredentialKind): string {
  return `${profileId}\u0000${kind}`;
}

export function envCredentialKind(name: string): RuntimeCredentialKind {
  const trimmed = name.trim();
  if (!ENV_NAME_RE.test(trimmed)) throw new HttpError(400, '环境变量名只能使用字母、数字和下划线，且不能以数字开头。');
  if (trimmed.startsWith('OAH_')) throw new HttpError(400, 'OAH_ 开头的环境变量由林地保留，不能保存。');
  return `env:${trimmed}`;
}

export function isValidCredentialKind(kind: string): kind is RuntimeCredentialKind {
  if (kind === 'apiKey') return true;
  if (!kind.startsWith('env:')) return false;
  const name = kind.slice(4);
  return ENV_NAME_RE.test(name) && !name.startsWith('OAH_');
}

export function credentialKindForAdapter(adapterId: string, rawKind: string, allowEnv = adapterId === 'cli-stdio'): RuntimeCredentialKind {
  if (rawKind === 'apiKey') {
    if (adapterId !== 'http-chat') throw new HttpError(400, '只有 HTTP Chat 配置支持保存本机 API Key。');
    return 'apiKey';
  }
  if (rawKind.startsWith('env:')) {
    if (!allowEnv) throw new HttpError(400, '只有 CLI 或外部适配器配置支持保存本机环境变量。');
    return envCredentialKind(rawKind.slice(4));
  }
  throw new HttpError(400, '不支持的凭据类型。');
}

function powershellPath(): string {
  const root = process.env.SystemRoot || 'C:\\Windows';
  return path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

function runDpapi(script: string, input: string, action: 'save' | 'read'): string {
  if (process.platform !== 'win32') {
    throw new HttpError(501, '本机凭据存储需要使用 Windows DPAPI；当前系统只能使用未加密的环境变量回退。');
  }
  const result = spawnSync(
    powershellPath(),
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
    {
      input,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 15_000,
      maxBuffer: 1024 * 1024,
    },
  );
  if (result.error) {
    throw new HttpError(
      500,
      action === 'save'
        ? `无法调用 Windows DPAPI 保存凭据：${result.error.message}`
        : `无法调用 Windows DPAPI 读取凭据：${result.error.message}`,
    );
  }
  if (result.status !== 0) {
    throw new HttpError(
      action === 'save' ? 500 : 409,
      action === 'save'
        ? 'Windows DPAPI 没有完成凭据加密，请检查系统安全组件后重试。'
        : '已保存的凭据无法被当前 Windows 用户解密，请重新保存。',
    );
  }
  const output = String(result.stdout || '').trim();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(output)) {
    throw new HttpError(action === 'save' ? 500 : 409, action === 'save' ? 'Windows DPAPI 返回了无法识别的加密结果。' : '保存的凭据已损坏，请重新保存。');
  }
  return output;
}

export function protectCredential(value: string): string {
  const encoded = Buffer.from(value, 'utf8').toString('base64');
  return runDpapi(PROTECT_SCRIPT, encoded, 'save');
}

export function unprotectCredential(ciphertext: string): string {
  const decoded = runDpapi(UNPROTECT_SCRIPT, ciphertext, 'read');
  try {
    return Buffer.from(decoded, 'base64').toString('utf8');
  } catch {
    throw new HttpError(409, '已保存的凭据已损坏，请重新保存。');
  }
}

export function listRuntimeProfileCredentials(db: DB, profileId: string): RuntimeProfileCredential[] {
  return (db.prepare('SELECT kind, created_at, updated_at FROM runtime_profile_credentials WHERE profile_id = ? ORDER BY kind').all(profileId) as any[])
    .filter((row) => isValidCredentialKind(row.kind))
    .map((row) => ({ kind: row.kind, createdAt: row.created_at, updatedAt: row.updated_at }));
}

function normalizeCredentialValue(value: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new HttpError(400, '凭据值不能为空。');
  if (value.length > 8192) throw new HttpError(400, '凭据值不能超过 8192 个字符。');
  return value.trim();
}

function storeEncryptedCredential(
  db: DB,
  profileId: string,
  kind: RuntimeCredentialKind,
  plaintext: string,
  scheme: string,
  ciphertext: string,
): void {
  const stamp = nowIso();
  db.prepare(
    `INSERT INTO runtime_profile_credentials (profile_id, kind, scheme, ciphertext, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(profile_id, kind) DO UPDATE SET scheme = excluded.scheme, ciphertext = excluded.ciphertext, updated_at = excluded.updated_at`,
  ).run(profileId, kind, scheme, ciphertext, stamp, stamp);
  const key = cacheKey(profileId, kind);
  credentialCache.set(key, { ciphertext, value: plaintext });
  credentialErrors.delete(key);
}

export function setRuntimeCredential(db: DB, profileId: string, kind: RuntimeCredentialKind, value: string): void {
  const plaintext = normalizeCredentialValue(value);
  const ciphertext = protectCredential(plaintext);
  storeEncryptedCredential(db, profileId, kind, plaintext, CREDENTIAL_SCHEME, ciphertext);
}

/** Desktop mode encrypts through Electron main-process safeStorage. */
export async function saveRuntimeCredential(db: DB, profileId: string, kind: RuntimeCredentialKind, value: string): Promise<void> {
  const plaintext = normalizeCredentialValue(value);
  const bridge = connectedDesktopCredentialBridge();
  if (!bridge) {
    setRuntimeCredential(db, profileId, kind, plaintext);
    return;
  }
  let ciphertext: string;
  try {
    ciphertext = await bridge.encrypt(plaintext);
  } catch (error) {
    throw new HttpError(500, `Electron 安全存储未能加密凭据：${error instanceof Error ? error.message : String(error)}`);
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(ciphertext)) {
    throw new HttpError(500, 'Electron 安全存储返回了无法识别的加密结果。');
  }
  storeEncryptedCredential(db, profileId, kind, plaintext, SAFE_STORAGE_SCHEME, ciphertext);
}

/**
 * Decrypt credentials before the desktop engine starts serving requests. Rows
 * written by the Web-mode DPAPI path are re-encrypted with safeStorage during
 * the same pass. A single unreadable row must not prevent the app from booting.
 */
export async function prepareRuntimeCredentials(
  db: DB,
  bridgeOverride?: DesktopCredentialBridge | null,
): Promise<void> {
  const bridge = bridgeOverride === undefined ? connectedDesktopCredentialBridge() : bridgeOverride;
  if (!bridge) return;
  const rows = db.prepare('SELECT profile_id, kind, scheme, ciphertext FROM runtime_profile_credentials').all() as Array<{
    profile_id: string;
    kind: string;
    scheme: string;
    ciphertext: string;
  }>;
  for (const row of rows) {
    if (!isValidCredentialKind(row.kind)) continue;
    const key = cacheKey(row.profile_id, row.kind as RuntimeCredentialKind);
    try {
      if (row.scheme === SAFE_STORAGE_SCHEME) {
        const value = await bridge.decrypt(row.ciphertext);
        credentialCache.set(key, { ciphertext: row.ciphertext, value });
        credentialErrors.delete(key);
        continue;
      }
      if (row.scheme === CREDENTIAL_SCHEME) {
        const value = unprotectCredential(row.ciphertext);
        const ciphertext = await bridge.encrypt(value);
        db.prepare(
          'UPDATE runtime_profile_credentials SET scheme = ?, ciphertext = ? WHERE profile_id = ? AND kind = ? AND ciphertext = ?',
        ).run(SAFE_STORAGE_SCHEME, ciphertext, row.profile_id, row.kind, row.ciphertext);
        credentialCache.set(key, { ciphertext, value });
        credentialErrors.delete(key);
        continue;
      }
      throw new Error('保存的凭据使用了无法识别的保护方式。');
    } catch (error) {
      credentialCache.delete(key);
      credentialErrors.set(key, error instanceof Error ? error.message : String(error));
    }
  }
}

export function deleteRuntimeCredential(db: DB, profileId: string, kind: RuntimeCredentialKind): boolean {
  const key = cacheKey(profileId, kind);
  credentialCache.delete(key);
  credentialErrors.delete(key);
  return Number((db.prepare('DELETE FROM runtime_profile_credentials WHERE profile_id = ? AND kind = ?').run(profileId, kind) as any).changes) > 0;
}

export function deleteRuntimeEnvCredentials(db: DB, profileId: string): number {
  const rows = db.prepare("SELECT kind FROM runtime_profile_credentials WHERE profile_id = ? AND kind LIKE 'env:%'").all(profileId) as Array<{ kind: string }>;
  let removed = 0;
  for (const row of rows) {
    if (!isValidCredentialKind(row.kind)) continue;
    if (deleteRuntimeCredential(db, profileId, row.kind)) removed += 1;
  }
  return removed;
}

export function getRuntimeProfileEnv(db: DB, profileId: string): Record<string, string> {
  const rows = db.prepare("SELECT kind FROM runtime_profile_credentials WHERE profile_id = ? AND kind LIKE 'env:%' ORDER BY kind").all(profileId) as Array<{ kind: string }>;
  const env: Record<string, string> = {};
  for (const row of rows) {
    if (!isValidCredentialKind(row.kind)) continue;
    const value = getRuntimeCredential(db, profileId, row.kind);
    if (value !== null) env[row.kind.slice(4)] = value;
  }
  return env;
}

export function getRuntimeCredential(db: DB, profileId: string, kind: RuntimeCredentialKind): string | null {
  const row = db.prepare('SELECT scheme, ciphertext FROM runtime_profile_credentials WHERE profile_id = ? AND kind = ?').get(profileId, kind) as
    | { scheme: string; ciphertext: string }
    | undefined;
  if (!row) return null;
  const key = cacheKey(profileId, kind);
  const cached = credentialCache.get(key);
  if (cached?.ciphertext === row.ciphertext) return cached.value;
  if (row.scheme === CREDENTIAL_SCHEME) {
    const value = unprotectCredential(row.ciphertext);
    credentialCache.set(key, { ciphertext: row.ciphertext, value });
    return value;
  }
  if (row.scheme === SAFE_STORAGE_SCHEME) {
    const error = credentialErrors.get(key);
    if (error) throw new HttpError(409, `已保存的凭据无法读取：${error}`);
    throw new HttpError(409, '这份凭据由 Electron 安全存储保护，但当前进程还没有解密它。请重新打开桌面应用。');
  }
  throw new HttpError(409, '保存的凭据使用了无法识别的保护方式，请重新保存。');
}
