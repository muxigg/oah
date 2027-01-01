import { randomUUID } from 'node:crypto';
import type { Agent, RuntimeId, RuntimeProfile, RuntimeProfileCredential, RuntimeProfileSettings, RuntimeProfileTemplate, RuntimeProfileVersion } from '../shared/types';
import {
  deleteRuntimeCredential,
  deleteRuntimeEnvCredentials,
  getRuntimeCredential,
  getRuntimeProfileEnv,
  listRuntimeProfileCredentials,
} from './credentialVault';
import { nowIso, type DB } from './db';
import { HttpError } from './errors';
import { agentAdapterSettingsNormalizer, runtimeMeta } from './runtimes';

const PROFILE_SELECT = `
  SELECT p.*, (SELECT COUNT(*) FROM agents a WHERE a.default_profile_id = p.id) AS agent_count
  FROM runtime_profiles p`;

function mapProfile(row: any, credentials: RuntimeProfileCredential[] = []): RuntimeProfile {
  let settings: RuntimeProfileSettings = {};
  try {
    const parsed = JSON.parse(row.config_json || '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) settings = parsed;
  } catch { /* legacy rows default to empty settings */ }
  return {
    id: row.id,
    name: row.name,
    adapterId: row.adapter_id as RuntimeId,
    model: row.model ?? null,
    settings,
    credentials,
    enabled: Boolean(row.enabled),
    revision: Number(row.revision) || 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    agentCount: Number(row.agent_count) || 0,
  };
}

function mapVersion(row: any): RuntimeProfileVersion {
  let settings: RuntimeProfileSettings = {};
  try {
    const parsed = JSON.parse(row.settings_json || '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) settings = parsed;
  } catch { /* keep empty settings */ }
  return {
    profileId: row.profile_id,
    revision: Number(row.revision),
    name: row.name,
    adapterId: row.adapter_id as RuntimeId,
    model: row.model ?? null,
    settings,
    enabled: Boolean(row.enabled),
    createdAt: row.created_at,
  };
}

function snapshotProfile(db: DB, id: string): void {
  // Snapshots are append-only. A collision means the revision bookkeeping is
  // wrong, so fail the surrounding transaction instead of overwriting history.
  db.prepare(
    `INSERT INTO runtime_profile_versions (profile_id, revision, name, adapter_id, model, settings_json, enabled, created_at)
     SELECT id, revision, name, adapter_id, model, config_json, enabled, updated_at FROM runtime_profiles WHERE id = ?`,
  ).run(id);
}

export function listRuntimeProfileVersions(db: DB, profileId: string): RuntimeProfileVersion[] {
  return (db.prepare('SELECT * FROM runtime_profile_versions WHERE profile_id = ? ORDER BY revision DESC').all(profileId) as any[]).map(mapVersion);
}

export function listRuntimeProfiles(db: DB): RuntimeProfile[] {
  return (db.prepare(`${PROFILE_SELECT} ORDER BY p.created_at ASC, p.rowid ASC`).all() as any[])
    .map((row) => mapProfile(row, listRuntimeProfileCredentials(db, row.id)));
}

export function getRuntimeProfile(db: DB, id: string): RuntimeProfile | null {
  const row = db.prepare(`${PROFILE_SELECT} WHERE p.id = ?`).get(id) as any;
  return row ? mapProfile(row, listRuntimeProfileCredentials(db, row.id)) : null;
}

function checkedAdapter(adapterId: string): RuntimeId {
  const adapter = runtimeMeta(adapterId as RuntimeId);
  if (!adapter) throw new HttpError(400, `没有找到运行方式「${adapterId}」。`);
  return adapter.id;
}

export interface RuntimeProfileInput {
  name: string;
  adapterId: string;
  model?: string | null;
  enabled?: boolean;
  settings?: unknown;
}

function normalizeSettings(adapterId: RuntimeId, raw: unknown, allowIncomplete = false): RuntimeProfileSettings {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  if (allowIncomplete && Object.keys(source).length === 0) return {};
  if (runtimeMeta(adapterId)?.plugin) {
    try {
      const normalizer = agentAdapterSettingsNormalizer(adapterId);
      const normalized = normalizer ? normalizer(raw) : (raw ?? {});
      if (!normalized || typeof normalized !== 'object' || Array.isArray(normalized)) {
        throw new Error('设置必须是一个对象。');
      }
      const serialized = JSON.stringify(normalized);
      if (!serialized || Buffer.byteLength(serialized, 'utf8') > 16 * 1024) throw new Error('扩展设置不能超过 16 KB。');
      const parsed = JSON.parse(serialized);
      delete parsed.__proto__;
      delete parsed.constructor;
      delete parsed.prototype;
      return parsed as RuntimeProfileSettings;
    } catch (error) {
      throw new HttpError(400, `外部适配器的扩展设置无效：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (adapterId === 'cli-stdio' || adapterId === 'acp-stdio') {
    const command = String(source.command || '').trim();
    if (!command) throw new HttpError(400, 'CLI / ACP 适配器需要填写可执行程序路径。');
    const args = Array.isArray(source.args)
      ? source.args.filter((value): value is string => typeof value === 'string' && Boolean(value.trim())).map((value) => value.trim()).slice(0, 64)
      : [];
    return { command, args };
  }
  if (adapterId === 'http-chat') {
    const endpoint = String(source.endpoint || '').trim();
    if (!endpoint) throw new HttpError(400, 'HTTP 适配器需要填写接口地址。');
    let url: URL;
    try {
      url = new URL(endpoint);
    } catch {
      throw new HttpError(400, '接口地址不是有效的 URL。');
    }
    const loopback = ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
      throw new HttpError(400, '接口地址必须使用 HTTPS；只有本机回环地址可以使用 HTTP。');
    }
    const apiKeyEnv = String(source.apiKeyEnv || '').trim();
    if (apiKeyEnv && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(apiKeyEnv)) throw new HttpError(400, 'API Key 环境变量名只能使用字母、数字和下划线。');
    return { endpoint, ...(apiKeyEnv ? { apiKeyEnv } : {}) };
  }
  return {};
}

export function createRuntimeProfile(db: DB, input: RuntimeProfileInput): RuntimeProfile {
  const name = input.name.trim();
  if (!name) throw new HttpError(400, '请给 Agent 配置起个名字。');
  const adapterId = checkedAdapter(input.adapterId);
  const supportsModel = Boolean(runtimeMeta(adapterId)?.supportsModel);
  const model = supportsModel ? input.model?.trim() || null : null;
  const settings = normalizeSettings(adapterId, input.settings);
  const id = randomUUID();
  const stamp = nowIso();
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      `INSERT INTO runtime_profiles (id, name, adapter_id, model, config_json, enabled, revision, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    ).run(id, name, adapterId, model, JSON.stringify(settings), input.enabled === false ? 0 : 1, stamp, stamp);
    snapshotProfile(db, id);
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* already closed */ }
    throw error;
  }
  return getRuntimeProfile(db, id)!;
}

export function updateRuntimeProfile(db: DB, id: string, input: Partial<RuntimeProfileInput>, allowIncomplete = false): RuntimeProfile {
  const existing = getRuntimeProfile(db, id);
  if (!existing) throw new HttpError(404, '没有找到这份 Agent 配置。');
  const name = input.name === undefined ? existing.name : input.name.trim();
  if (!name) throw new HttpError(400, '请给 Agent 配置起个名字。');
  const adapterId = input.adapterId === undefined ? existing.adapterId : checkedAdapter(input.adapterId);
  const supportsModel = Boolean(runtimeMeta(adapterId)?.supportsModel);
  const requestedModel = input.model === undefined ? existing.model : input.model;
  const model = supportsModel ? requestedModel?.trim() || null : null;
  const enabled = input.enabled === undefined ? existing.enabled : input.enabled;
  const settings = normalizeSettings(adapterId, input.settings === undefined ? existing.settings : input.settings, allowIncomplete);
  const stamp = nowIso();
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      `UPDATE runtime_profiles SET name = ?, adapter_id = ?, model = ?, config_json = ?, enabled = ?, revision = revision + 1, updated_at = ?
       WHERE id = ?`,
    ).run(name, adapterId, model, JSON.stringify(settings), enabled ? 1 : 0, stamp, id);
    // Keep the legacy display fields on assigned agents in sync. The source of
    // truth for their next run remains the profile.
    db.prepare('UPDATE agents SET runtime = ?, model = ? WHERE default_profile_id = ?').run(adapterId, model, id);
    // A stored key is only valid for the endpoint it was entered for. Changing
    // the adapter or endpoint must not silently forward that key elsewhere.
    const supportsApiKey = adapterId === 'http-chat';
    const supportsEnv = adapterId === 'cli-stdio' || adapterId === 'acp-stdio' || Boolean(runtimeMeta(adapterId)?.plugin);
    const sameAdapter = existing.adapterId === adapterId;
    const pluginSettingsChanged = Boolean(runtimeMeta(adapterId)?.plugin) && sameAdapter
      && JSON.stringify(settings) !== JSON.stringify(existing.settings);
    if (!supportsApiKey || !sameAdapter || (settings.endpoint || '') !== (existing.settings.endpoint || '')) {
      deleteRuntimeCredential(db, id, 'apiKey');
    }
    if (!supportsEnv || !sameAdapter || ((adapterId === 'cli-stdio' || adapterId === 'acp-stdio') && (settings.command || '') !== (existing.settings.command || '')) || pluginSettingsChanged) {
      deleteRuntimeEnvCredentials(db, id);
    }
    snapshotProfile(db, id);
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* already closed */ }
    throw error;
  }
  return getRuntimeProfile(db, id)!;
}

export function restoreRuntimeProfileVersion(db: DB, id: string, revision: number): RuntimeProfile {
  const version = db.prepare('SELECT * FROM runtime_profile_versions WHERE profile_id = ? AND revision = ?').get(id, revision);
  if (!version) throw new HttpError(404, '没有找到这份 Agent 配置的这个历史版本。');
  const item = mapVersion(version);
  return updateRuntimeProfile(db, id, {
    name: item.name,
    adapterId: item.adapterId,
    model: item.model,
    enabled: item.enabled,
    settings: item.settings,
  }, !item.enabled);
}

export function exportRuntimeProfileTemplate(profile: RuntimeProfile): RuntimeProfileTemplate {
  return {
    format: 'woodland-agent-profile',
    version: 1,
    name: profile.name,
    adapterId: profile.adapterId,
    model: profile.model,
  };
}

/** Import a portable template as a disabled local draft; connection settings and credentials are never imported. */
export function importRuntimeProfileTemplate(db: DB, template: RuntimeProfileTemplate): RuntimeProfile {
  const name = template.name.trim();
  if (!name) throw new HttpError(400, '模板里的配置名不能为空。');
  const adapterId = checkedAdapter(template.adapterId);
  const supportsModel = Boolean(runtimeMeta(adapterId)?.supportsModel);
  if (template.model && !supportsModel) throw new HttpError(400, `运行方式「${adapterId}」不使用模型，模板里的 model 应留空。`);
  const model = supportsModel ? template.model?.trim() || null : null;
  const id = randomUUID();
  const stamp = nowIso();
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      `INSERT INTO runtime_profiles (id, name, adapter_id, model, config_json, enabled, revision, created_at, updated_at)
       VALUES (?, ?, ?, ?, '{}', 0, 1, ?, ?)`,
    ).run(id, name, adapterId, model, stamp, stamp);
    snapshotProfile(db, id);
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* already closed */ }
    throw error;
  }
  return getRuntimeProfile(db, id)!;
}

export interface ResolvedAgentForRun {
  agent: Agent;
  profile: RuntimeProfile | null;
  credentials: { apiKey?: string; env?: Record<string, string> };
}

export function resolveAgentForRunSnapshot(db: DB, agent: Agent): ResolvedAgentForRun {
  if (!agent.defaultProfileId) return { agent, profile: null, credentials: {} };
  const profile = getRuntimeProfile(db, agent.defaultProfileId);
  if (!profile) throw new HttpError(409, '这位同事使用的 Agent 配置已经不存在了，请重新选择配置。');
  if (!profile.enabled) throw new HttpError(409, `Agent 配置「${profile.name}」已停用，请先启用或换一个配置。`);
  if (!runtimeMeta(profile.adapterId)) throw new HttpError(409, `Agent 配置「${profile.name}」的运行方式不可用。`);
  const credentials: { apiKey?: string; env?: Record<string, string> } = {};
  if (profile.adapterId === 'http-chat') {
    const apiKey = getRuntimeCredential(db, profile.id, 'apiKey');
    if (apiKey) credentials.apiKey = apiKey;
  } else if (profile.adapterId === 'cli-stdio' || profile.adapterId === 'acp-stdio' || runtimeMeta(profile.adapterId)?.plugin) {
    const env = getRuntimeProfileEnv(db, profile.id);
    if (Object.keys(env).length > 0) credentials.env = env;
  }
  return {
    agent: { ...agent, runtime: profile.adapterId, model: profile.model, profileSettings: profile.settings },
    profile,
    credentials,
  };
}

export function resolveAgentForRun(db: DB, agent: Agent): Agent {
  return resolveAgentForRunSnapshot(db, agent).agent;
}
