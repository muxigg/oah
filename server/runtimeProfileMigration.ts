import { randomUUID } from 'node:crypto';
import type { DB } from './db';

const LEGACY_LABELS: Record<string, string> = {
  dsh: 'DSH',
  claude: 'Claude',
  codex: 'Codex',
  demo: '彩排',
};

/**
 * Existing agents predate reusable Agent profiles. On upgrade, group them by
 * runtime + model into a default profile, then bind each agent to it. The
 * original runtime/model columns stay intact for older readers.
 */
export function migrateLegacyAgentsToRuntimeProfiles(db: DB): number {
  const agents = db
    .prepare('SELECT id, runtime, model FROM agents WHERE default_profile_id IS NULL')
    .all() as Array<{ id: string; runtime: string; model: string | null }>;
  if (agents.length === 0) return 0;
  const findProfile = db.prepare("SELECT id FROM runtime_profiles WHERE adapter_id = ? AND COALESCE(model, '') = ? ORDER BY created_at ASC LIMIT 1");
  const insertProfile = db.prepare(
    `INSERT INTO runtime_profiles (id, name, adapter_id, model, enabled, revision, created_at, updated_at)
     VALUES (?, ?, ?, ?, 1, 1, ?, ?)`,
  );
  const assign = db.prepare('UPDATE agents SET default_profile_id = ? WHERE id = ?');
  const byPair = new Map<string, string>();
  let migrated = 0;
  const stamp = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const agent of agents) {
      const label = LEGACY_LABELS[agent.runtime];
      if (!label) continue;
      const model = agent.runtime === 'demo' ? null : agent.model?.trim() || null;
      const key = `${agent.runtime}\u0000${model ?? ''}`;
      let profileId = byPair.get(key);
      if (!profileId) {
        profileId = (findProfile.get(agent.runtime, model ?? '') as { id?: string } | undefined)?.id;
        if (!profileId) {
          profileId = randomUUID();
          insertProfile.run(profileId, `默认 · ${label}${model ? ` · ${model}` : ''}`.slice(0, 40), agent.runtime, model, stamp, stamp);
        }
        byPair.set(key, profileId);
      }
      assign.run(profileId, agent.id);
      migrated += 1;
    }
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* already closed */ }
    throw error;
  }
  return migrated;
}
