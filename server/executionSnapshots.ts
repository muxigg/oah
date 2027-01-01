import type { Agent, ExecutionSnapshot, Role, RuntimeProfile } from '../shared/types';
import { claudeToolsForAllowedTools, normalizeDshModel, runtimeMeta } from './runtimes';

function adapterPolicy(runtime: string, role: Role): string {
  if (runtime === 'dsh') {
    return `permission=${process.env.OAH_DSH_PERMISSION_MODE || role.sandboxMode}; approval=${process.env.OAH_DSH_APPROVAL_POLICY || 'never'}`;
  }
  if (runtime === 'claude') {
    const tools = claudeToolsForAllowedTools(role.allowedTools);
    return `permission=${process.env.OAH_CLAUDE_PERMISSION_MODE || 'bypassPermissions'}; tools=${tools.join(',') || '无'}`;
  }
  if (runtime === 'codex') return '--full-auto（未按岗位工具白名单收窄）';
  if (runtime === 'demo') return '彩排模式：不调用外部模型，不执行真实命令';
  if (runtime === 'cli-stdio') return '以当前系统用户启动 CLI，无文件沙箱';
  if (runtime === 'http-chat') return '只发送对话文本与模型名，不授予本地工具';
  if (runtime === 'acp-stdio') return 'ACP v1 stdio；文件读写按岗位工具白名单，未声明终端能力';
  return runtimeMeta(runtime)?.permissionNote || '由适配器自行声明并执行权限';
}

/**
 * Capture the execution context at the moment a run starts. This snapshot is
 * intentionally free of profile settings and credentials: it points to the
 * immutable profile revision and records the resolved model and permissions.
 */
export function captureExecutionSnapshot(
  agent: Agent,
  role: Role,
  profile: RuntimeProfile | null,
  capturedAt = new Date().toISOString(),
): ExecutionSnapshot {
  const configuredModel = agent.model?.trim() || null;
  const effectiveModel = agent.runtime === 'dsh'
    ? normalizeDshModel(configuredModel)
    : configuredModel || runtimeMeta(agent.runtime)?.defaultModel || null;
  return {
    version: 1,
    capturedAt,
    profile: {
      id: profile?.id ?? null,
      name: profile?.name ?? null,
      revision: profile?.revision ?? null,
      adapterId: agent.runtime,
      model: configuredModel,
      effectiveModel,
    },
    permissions: {
      roleId: role.id,
      roleTitle: role.title,
      roleUpdatedAt: role.updatedAt,
      allowedTools: [...role.allowedTools],
      sandboxMode: role.sandboxMode,
      adapterPolicy: adapterPolicy(agent.runtime, role),
    },
  };
}
