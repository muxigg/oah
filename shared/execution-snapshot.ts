import type { ExecutionSnapshot } from './types';

/** Parse a stored snapshot defensively: corrupt or older unknown shapes are shown as missing. */
export function parseExecutionSnapshot(raw: unknown): ExecutionSnapshot | null {
  let parsed: any = raw;
  if (typeof raw === 'string') {
    if (!raw.trim()) return null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== 'object' || parsed.version !== 1) return null;
  const profile = parsed.profile;
  const permissions = parsed.permissions;
  if (!profile || typeof profile !== 'object' || !permissions || typeof permissions !== 'object') return null;
  if (typeof parsed.capturedAt !== 'string') return null;
  if (profile.id !== null && typeof profile.id !== 'string') return null;
  if (profile.name !== null && typeof profile.name !== 'string') return null;
  if (profile.revision !== null && !Number.isInteger(profile.revision)) return null;
  if (typeof profile.adapterId !== 'string') return null;
  if (profile.model !== null && typeof profile.model !== 'string') return null;
  if (profile.effectiveModel !== null && typeof profile.effectiveModel !== 'string') return null;
  if (typeof permissions.roleId !== 'string' || typeof permissions.roleTitle !== 'string') return null;
  if (typeof permissions.roleUpdatedAt !== 'string') return null;
  if (!Array.isArray(permissions.allowedTools) || !permissions.allowedTools.every((tool: unknown) => typeof tool === 'string')) return null;
  if (typeof permissions.sandboxMode !== 'string' || typeof permissions.adapterPolicy !== 'string') return null;
  return parsed as ExecutionSnapshot;
}

/**
 * A session may only continue when the next run uses the same configuration
 * revision, effective model, role revision and adapter permission policy.
 */
export function executionScopesMatch(previous: ExecutionSnapshot | null | undefined, next: ExecutionSnapshot | null | undefined): boolean {
  if (!previous || !next) return false;
  const a = previous.permissions;
  const b = next.permissions;
  return previous.profile.id === next.profile.id
    && previous.profile.revision === next.profile.revision
    && previous.profile.adapterId === next.profile.adapterId
    && previous.profile.effectiveModel === next.profile.effectiveModel
    && a.roleId === b.roleId
    && a.roleUpdatedAt === b.roleUpdatedAt
    && a.sandboxMode === b.sandboxMode
    && a.adapterPolicy === b.adapterPolicy
    && [...a.allowedTools].sort().join('\u0000') === [...b.allowedTools].sort().join('\u0000');
}
