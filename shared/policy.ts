import type { SpeciesId } from './species';

export type ToolGroup = 'read' | 'write' | 'shell' | 'test' | 'web' | 'delegate';
export type SandboxMode = 'read-only' | 'workspace-write' | 'danger-full-access';

export interface RolePolicy {
  allowedTools: ToolGroup[];
  sandboxMode: SandboxMode;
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
