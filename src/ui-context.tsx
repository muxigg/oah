import { createContext, useContext } from 'react';
import type { RuntimeId } from '../shared/types';

export type DialogState =
  | { type: 'new-task'; assigneeId?: string }
  | { type: 'edit-task'; taskId: string }
  | { type: 'hire'; roleId?: string; runtimeId?: RuntimeId; invite?: boolean; profileId?: string }
  | { type: 'agent-profile'; profileId?: string }
  | { type: 'runtime-profile-history'; profileId: string }
  | { type: 'runtime-profile-credential'; profileId: string }
  | { type: 'runtime-profile-import' }
  | { type: 'add-project' }
  | { type: 'delete-project'; projectId: string }
  | { type: 'edit-role'; roleId: string }
  | { type: 'new-role' }
  | { type: 'edit-agent'; agentId: string }
  | null;

export interface ToastItem {
  id: number;
  message: string;
  tone: 'success' | 'error' | 'info';
}

export interface UiContextValue {
  currentProjectId: string | null;
  setCurrentProjectId: (id: string | null) => void;
  dialog: DialogState;
  openDialog: (dialog: Exclude<DialogState, null>) => void;
  closeDialog: () => void;
  toast: (message: string, tone?: ToastItem['tone']) => void;
  toasts: ToastItem[];
  dismissToast: (id: number) => void;
}

export const UiContext = createContext<UiContextValue | null>(null);

export function useUi(): UiContextValue {
  const value = useContext(UiContext);
  if (!value) throw new Error('useUi must be used inside UiContext.Provider');
  return value;
}
