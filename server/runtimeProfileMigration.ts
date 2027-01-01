import { randomUUID } from 'node:crypto';
import type { DB } from './db';

const LEGACY_LABELS: Record<string, string> = {
  dsh: 'DSH',
  claude: 'Claude',
  codex: 'Codex',
  demo: '彩排',
};

export const LEGACY_AGENT_MIGRATION_KEY = 'legacy_agent_profiles_v1';

/**
 * Existing agents predate reusable Agent profiles. On upgrade, group them by
 * runtime + model into a default profile, then bind each agent to it. The
 * original runtime/model columns stay intact for older readers. This is a
 * one-time upgrade: later unbound agents may be an intentional user choice and
 * must not be rebound when the database is opened again.
 */
export function migrateLegacyAgentsToRuntimeProfiles(db: DB): number {
  db.exec('BEGIN IMMEDIATE');
  try {
    if (db.prepare('SELECT 1 FROM app_meta WHERE key = ?').get(LEGACY_AGENT_MIGRATION_KEY)) {
      db.exec('COMMIT');
      return 0;
    }
    const stamp = new Date().toISOString();
    const existingProfile = db.prepare('SELECT 1 FROM runtime_profiles LIMIT 1').get();
    // Builds before this migration check already ran the upgrade. If profiles
    // exist, treat it as done so an intentional unbinding is preserved.
    if (existingProfile) {
      db.prepare('INSERT INTO app_meta (key, value) VALUES (?, ?)').run(LEGACY_AGENT_MIGRATION_KEY, stamp);
      db.exec('COMMIT');
      return 0;
    }

    const agents = db
      .prepare('SELECT id, runtime, model FROM agents WHERE default_profile_id IS NULL')
      .all() as Array<{ id: string; runtime: string; model: string | null }>;
    const findProfile = db.prepare("SELECT id FROM runtime_profiles WHERE adapter_id = ? AND COALESCE(model, '') = ? ORDER BY created_at ASC LIMIT 1");
    const insertProfile = db.prepare(
      `INSERT INTO runtime_profiles (id, name, adapter_id, model, enabled, revision, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, 1, ?, ?)`,
    );
    const assign = db.prepare('UPDATE agents SET default_profile_id = ? WHERE id = ?');
    const byPair = new Map<string, string>();
    let migrated = 0;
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
    db.prepare('INSERT INTO app_meta (key, value) VALUES (?, ?)').run(LEGACY_AGENT_MIGRATION_KEY, stamp);
    db.exec('COMMIT');
    return migrated;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* already closed */ }
    throw error;
  }
}
