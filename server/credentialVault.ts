import { spawnSync } from 'node:child_process';
import path from 'node:path';
import type { RuntimeCredentialKind, RuntimeProfileCredential } from '../shared/types';
import { nowIso, type DB } from './db';
import { HttpError } from './errors';

export const CREDENTIAL_SCHEME = 'dpapi-current-user-v1';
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

function cacheKey(profileId: string, kind: RuntimeCredentialKind): string {
  return `${profileId}\u0000${kind}`;
}

function powershellPath(): string {
  const root = process.env.SystemRoot || 'C:\\Windows';
  return path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

function runDpapi(script: string, input: string, action: 'save' | 'read'): string {
  if (process.platform !== 'win32') {
    throw new HttpError(501, '本机凭据存储需要使用 Windows DPAPI；当前系统只能使用 API Key 环境变量。');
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
        ? `无法调用 Windows DPAPI 保存 API Key：${result.error.message}`
        : `无法调用 Windows DPAPI 读取 API Key：${result.error.message}`,
    );
  }
  if (result.status !== 0) {
    throw new HttpError(
      action === 'save' ? 500 : 409,
      action === 'save'
        ? 'Windows DPAPI 没有完成 API Key 加密，请检查系统安全组件后重试。'
        : '已保存的 API Key 无法被当前 Windows 用户解密，请重新保存。',
    );
  }
  const output = String(result.stdout || '').trim();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(output)) {
    throw new HttpError(action === 'save' ? 500 : 409, action === 'save' ? 'Windows DPAPI 返回了无法识别的加密结果。' : '保存的 API Key 已损坏，请重新保存。');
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
    throw new HttpError(409, '已保存的 API Key 已损坏，请重新保存。');
  }
}

export function listRuntimeProfileCredentials(db: DB, profileId: string): RuntimeProfileCredential[] {
  return (db.prepare('SELECT kind, created_at, updated_at FROM runtime_profile_credentials WHERE profile_id = ? ORDER BY kind').all(profileId) as any[])
    .filter((row) => row.kind === 'apiKey')
    .map((row) => ({ kind: row.kind, createdAt: row.created_at, updatedAt: row.updated_at }));
}

export function setRuntimeCredential(db: DB, profileId: string, kind: RuntimeCredentialKind, value: string): void {
  if (typeof value !== 'string' || !value.trim()) throw new HttpError(400, 'API Key 不能为空。');
  if (value.length > 8192) throw new HttpError(400, 'API Key 不能超过 8192 个字符。');
  const plaintext = value.trim();
  const ciphertext = protectCredential(plaintext);
  const stamp = nowIso();
  db.prepare(
    `INSERT INTO runtime_profile_credentials (profile_id, kind, scheme, ciphertext, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(profile_id, kind) DO UPDATE SET scheme = excluded.scheme, ciphertext = excluded.ciphertext, updated_at = excluded.updated_at`,
  ).run(profileId, kind, CREDENTIAL_SCHEME, ciphertext, stamp, stamp);
  credentialCache.set(cacheKey(profileId, kind), { ciphertext, value: plaintext });
}

export function deleteRuntimeCredential(db: DB, profileId: string, kind: RuntimeCredentialKind): boolean {
  credentialCache.delete(cacheKey(profileId, kind));
  return Number((db.prepare('DELETE FROM runtime_profile_credentials WHERE profile_id = ? AND kind = ?').run(profileId, kind) as any).changes) > 0;
}

export function getRuntimeCredential(db: DB, profileId: string, kind: RuntimeCredentialKind): string | null {
  const row = db.prepare('SELECT scheme, ciphertext FROM runtime_profile_credentials WHERE profile_id = ? AND kind = ?').get(profileId, kind) as
    | { scheme: string; ciphertext: string }
    | undefined;
  if (!row) return null;
  if (row.scheme !== CREDENTIAL_SCHEME) throw new HttpError(409, '保存的 API Key 使用了无法识别的保护方式，请重新保存。');
  const key = cacheKey(profileId, kind);
  const cached = credentialCache.get(key);
  if (cached?.ciphertext === row.ciphertext) return cached.value;
  const value = unprotectCredential(row.ciphertext);
  credentialCache.set(key, { ciphertext: row.ciphertext, value });
  return value;
}
