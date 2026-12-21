import type { SpeciesId } from './species';

export type ToolGroup = 'read' | 'write' | 'shell' | 'test' | 'web' | 'delegate';
export type SandboxMode = 'read-only' | 'workspace-write' | 'danger-full-access';

export interface RolePolicy {
  allowedTools: ToolGroup[];
  sandboxMode: SandboxMode;
}

export type PermissionRiskTone = 'danger' | 'warning' | 'info';

export interface PermissionRisk {
  tone: PermissionRiskTone;
  title: string;
  detail: string;
}

export const TOOL_GROUP_OPTIONS: Array<{ value: ToolGroup; label: string; hint: string }> = [
  { value: 'read', label: '查看文件', hint: '读取、查找、查看图片' },
  { value: 'write', label: '改文件', hint: '写入、编辑、打补丁' },
  { value: 'shell', label: '运行命令', hint: 'PowerShell 命令与后台任务' },
  { value: 'test', label: '受控测试', hint: '通过工作台运行 npm test' },
  { value: 'web', label: '联网', hint: '网页搜索与抓取' },
  { value: 'delegate', label: '委派与技能', hint: '子代理、工作流、技能' },
];

export const SANDBOX_OPTIONS: Array<{ value: SandboxMode; label: string; hint: string }> = [
  { value: 'read-only', label: '只读', hint: '拒绝所有文件写入' },
  { value: 'workspace-write', label: '仅工作区', hint: '只能写入当前工作树' },
  { value: 'danger-full-access', label: '完全权限', hint: '不受沙箱限制' },
];

export const SANDBOX_WARNING =
  '「完全权限」不设置文件沙箱，Agent 可以访问工作区外的文件。仅在可信仓库、且需要运行会启动子进程的测试时使用；「只读」和「仅工作区」在 Windows 上可能无法运行需要子进程或管道的测试。';

/** Sensible, reviewable defaults per woodland species. */
export function defaultRolePolicy(species: SpeciesId): RolePolicy {
  switch (species) {
    case 'goose':
      return { allowedTools: ['read', 'shell'], sandboxMode: 'read-only' };
    case 'beaver':
      return { allowedTools: ['read', 'write', 'shell', 'test'], sandboxMode: 'workspace-write' };
    case 'bowerbird':
      return { allowedTools: ['read', 'write'], sandboxMode: 'workspace-write' };
    case 'woodpecker':
      return { allowedTools: ['read', 'write', 'shell', 'test'], sandboxMode: 'workspace-write' };
    case 'owl':
      return { allowedTools: ['read', 'shell'], sandboxMode: 'read-only' };
    case 'crow':
      return { allowedTools: ['read', 'web'], sandboxMode: 'read-only' };
    case 'bee':
      return { allowedTools: ['read', 'write', 'shell', 'test'], sandboxMode: 'workspace-write' };
    case 'squirrel':
      return { allowedTools: ['read', 'write'], sandboxMode: 'workspace-write' };
    default:
      return { allowedTools: ['read'], sandboxMode: 'read-only' };
  }
}

/**
 * Human-readable safety checks shared by the hiring and role-editing dialogs.
 * These do not replace runtime enforcement; they make the consequences of a
 * chosen role policy and runtime visible before a colleague starts working.
 */
export function permissionRisks(role: RolePolicy, runtime: string | null | undefined): PermissionRisk[] {
  const has = (tool: ToolGroup) => role.allowedTools.includes(tool);
  const shell = has('shell');
  const write = has('write');
  const test = has('test');

  if (runtime === 'dsh') {
    const risks: PermissionRisk[] = [];
    if (role.sandboxMode === 'danger-full-access' && (write || shell || test)) {
      risks.push({
        tone: 'danger',
        title: '完全权限：可以碰到工作树之外',
        detail: '这个岗位会绕过 DSH 文件沙箱，文件工具和命令可以访问工作树外的文件；只建议用于可信仓库，且只在确实需要时使用。',
      });
    } else if (role.sandboxMode === 'read-only' && shell) {
      risks.push({
        tone: 'warning',
        title: '只读 + 运行命令',
        detail: '文件写入会被 DSH 沙箱拒绝，但命令仍可启动进程、访问网络，并看到沙箱允许的进程与文件范围；这不是完全隔离。',
      });
    }
    if (role.sandboxMode === 'read-only' && write) {
      risks.push({
        tone: 'warning',
        title: '勾了“改文件”，但沙箱是只读',
        detail: 'DSH 会拒绝写入，任务运行时实际无法产文件。需要写文件时请改为「仅工作区」并保留「改文件」。',
      });
    }
    return risks;
  }

  if (runtime === 'claude') {
    if (shell) {
      return [{
        tone: 'danger',
        title: 'Claude Code：运行命令不受文件沙箱约束',
        detail: '当前岗位开放了“运行命令”。Claude Code 使用 bypassPermissions，没有 DSH 的文件沙箱；Bash 可以修改工作树内外的文件，也能访问网络。岗位里的“只读”设置对它无效，只建议用于可信仓库。',
      }];
    }
    if (write) {
      return [{
        tone: 'warning',
        title: 'Claude Code：改文件不在文件沙箱里',
        detail: '当前岗位开放了“改文件”。Claude Code 不套用 DSH 的文件沙箱，仅通过 --tools 按白名单提供工具；请只在可信仓库使用。',
      }];
    }
    return [{
      tone: 'info',
      title: 'Claude Code 使用工具白名单，但没有 DSH 文件沙箱',
      detail: '当前岗位只开放读取类工具，风险较低；如果以后开放“改文件”或“运行命令”，请重新检查。',
    }];
  }

  if (runtime === 'codex') {
    return [{
      tone: 'warning',
      title: 'Codex 不套用岗位工具白名单',
      detail: 'Codex 运行方式仍在实验阶段，不按这里的工具白名单或 DSH 文件沙箱限制工具。登录后使用前请自行确认风险。',
    }];
  }

  return [];
}
