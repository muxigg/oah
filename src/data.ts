import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api } from './api';
import type {
  AgentDetail,
  BackupsReport,
  Bootstrap,
  DiagnosticsReport,
  GroupChatReport,
  ProjectBundle,
  RuntimeInfo,
  SchedulingReport,
  TaskDetail,
  UsageReport,
  WorkspaceReport,
} from '../shared/types';

export function useBootstrap() {
  return useQuery({
    queryKey: ['bootstrap'],
    queryFn: () => api<Bootstrap>('GET', '/api/bootstrap'),
    staleTime: 5_000,
  });
}

export function useProjectBundle(projectId: string | null) {
  return useQuery({
    queryKey: ['project', projectId],
    queryFn: () => api<ProjectBundle>('GET', `/api/projects/${projectId}`),
    enabled: Boolean(projectId),
  });
}

export function useTaskDetail(taskId: string | undefined) {
  return useQuery({
    queryKey: ['task', taskId],
    queryFn: () => api<TaskDetail>('GET', `/api/tasks/${taskId}`),
    enabled: Boolean(taskId),
  });
}

export function useAgentDetail(agentId: string | undefined) {
  return useQuery({
    queryKey: ['agent', agentId],
    queryFn: () => api<AgentDetail>('GET', `/api/agents/${agentId}`),
    enabled: Boolean(agentId),
  });
}

export function useUsageReport(projectId: string | null, range?: { from?: string; to?: string }) {
  const params = new URLSearchParams();
  if (range?.from) params.set('from', range.from);
  if (range?.to) params.set('to', range.to);
  const query = params.toString();
  return useQuery({
    queryKey: ['usage', projectId, range?.from ?? '', range?.to ?? ''],
    queryFn: () => api<UsageReport>('GET', `/api/projects/${projectId}/usage${query ? `?${query}` : ''}`),
    enabled: Boolean(projectId),
  });
}

export function useBackups() {
  return useQuery({
    queryKey: ['backups'],
    queryFn: () => api<BackupsReport>('GET', '/api/backups'),
    staleTime: 5_000,
  });
}

export function useWorkspaces(projectId: string | null) {
  return useQuery({
    queryKey: ['workspaces', projectId],
    queryFn: () => api<WorkspaceReport>('GET', `/api/projects/${projectId}/workspaces`),
    enabled: Boolean(projectId),
    staleTime: 5_000,
  });
}

export function useDiagnostics() {
  return useQuery({
    queryKey: ['diagnostics'],
    queryFn: () => api<DiagnosticsReport>('GET', '/api/diagnostics'),
    staleTime: 5_000,
  });
}

export function useScheduling(projectId: string | null) {
  return useQuery({
    queryKey: ['scheduling', projectId],
    queryFn: () => api<SchedulingReport>('GET', `/api/projects/${projectId}/scheduling`),
    enabled: Boolean(projectId),
  });
}

export function useGroupChat(projectId: string | null) {
  return useQuery({
    queryKey: ['group-chat', projectId],
    queryFn: () => api<GroupChatReport>('GET', `/api/projects/${projectId}/group-chat`),
    enabled: Boolean(projectId),
  });
}

export async function refreshRuntimes(): Promise<RuntimeInfo[]> {
  return api<RuntimeInfo[]>('GET', '/api/runtimes?refresh=1');
}

export function useDocumentTitle(title: string | undefined) {
  useEffect(() => {
    document.title = title ? `${title} · 林地` : '林地 · Woodland';
  }, [title]);
}
