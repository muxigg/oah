import { randomUUID } from 'node:crypto';
import type { Agent, RuntimeId, RuntimeProfile } from '../shared/types';
import { nowIso, type DB } from './db';
import { HttpError } from './errors';
import { runtimeMeta } from './runtimes';

const PROFILE_SELECT = `
  SELECT p.*, (SELECT COUNT(*) FROM agents a WHERE a.default_profile_id = p.id) AS agent_count
  FROM runtime_profiles p`;

function mapProfile(row: any): RuntimeProfile {
  return {
    id: row.id,
    name: row.name,
    adapterId: row.adapter_id as RuntimeId,
    model: row.model ?? null,
    enabled: Boolean(row.enabled),
    revision: Number(row.revision) || 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    agentCount: Number(row.agent_count) || 0,
  };
}

export function listRuntimeProfiles(db: DB): RuntimeProfile[] {
  return (db.prepare(`${PROFILE_SELECT} ORDER BY p.created_at ASC, p.rowid ASC`).all() as any[]).map(mapProfile);
}

export function getRuntimeProfile(db: DB, id: string): RuntimeProfile | null {
  const row = db.prepare(`${PROFILE_SELECT} WHERE p.id = ?`).get(id) as any;
  return row ? mapProfile(row) : null;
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
}

export function createRuntimeProfile(db: DB, input: RuntimeProfileInput): RuntimeProfile {
  const name = input.name.trim();
  if (!name) throw new HttpError(400, '请给 Agent 配置起个名字。');
  const adapterId = checkedAdapter(input.adapterId);
  const supportsModel = Boolean(runtimeMeta(adapterId)?.supportsModel);
  const model = supportsModel ? input.model?.trim() || null : null;
  const id = randomUUID();
  const stamp = nowIso();
  db.prepare(
    `INSERT INTO runtime_profiles (id, name, adapter_id, model, enabled, revision, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
  ).run(id, name, adapterId, model, input.enabled === false ? 0 : 1, stamp, stamp);
  return getRuntimeProfile(db, id)!;
}

export function updateRuntimeProfile(db: DB, id: string, input: Partial<RuntimeProfileInput>): RuntimeProfile {
  const existing = getRuntimeProfile(db, id);
  if (!existing) throw new HttpError(404, '没有找到这份 Agent 配置。');
  const name = input.name === undefined ? existing.name : input.name.trim();
  if (!name) throw new HttpError(400, '请给 Agent 配置起个名字。');
  const adapterId = input.adapterId === undefined ? existing.adapterId : checkedAdapter(input.adapterId);
  const supportsModel = Boolean(runtimeMeta(adapterId)?.supportsModel);
  const requestedModel = input.model === undefined ? existing.model : input.model;
  const model = supportsModel ? requestedModel?.trim() || null : null;
  const enabled = input.enabled === undefined ? existing.enabled : input.enabled;
  const stamp = nowIso();
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      `UPDATE runtime_profiles SET name = ?, adapter_id = ?, model = ?, enabled = ?, revision = revision + 1, updated_at = ?
       WHERE id = ?`,
    ).run(name, adapterId, model, enabled ? 1 : 0, stamp, id);
    // Keep the legacy display fields on assigned agents in sync. The source of
    // truth for their next run remains the profile.
    db.prepare('UPDATE agents SET runtime = ?, model = ? WHERE default_profile_id = ?').run(adapterId, model, id);
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* already closed */ }
    throw error;
  }
  return getRuntimeProfile(db, id)!;
}

export function resolveAgentForRun(db: DB, agent: Agent): Agent {
  if (!agent.defaultProfileId) return agent;
  const profile = getRuntimeProfile(db, agent.defaultProfileId);
  if (!profile) throw new HttpError(409, '这位同事使用的 Agent 配置已经不存在了，请重新选择配置。');
  if (!profile.enabled) throw new HttpError(409, `Agent 配置「${profile.name}」已停用，请先启用或换一个配置。`);
  if (!runtimeMeta(profile.adapterId)) throw new HttpError(409, `Agent 配置「${profile.name}」的运行方式不可用。`);
  return { ...agent, runtime: profile.adapterId, model: profile.model };
}
