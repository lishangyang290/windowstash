import type { SyncStatus, WorkspaceStatus } from '../../shared/workspace';
export type { CloudWorkspaceRow, StoredTab, SyncMetadata, SyncStatus, WorkspaceContent, WorkspaceLocalRecord, WorkspaceStatus } from '../../shared/workspace';

export interface SyncLogEntry {
  id: string;
  workspaceId: string | null;
  workspaceName: string;
  timestamp: string;
  action: string;
  result: 'success' | 'failed' | 'info';
  message: string;
}

export interface DeleteTombstone {
  cloudDeletedAt?: string;
  accountStorageKey?: string;
  workspaceId: string;
  workspaceName: string;
  deletedAt: string;
}

export const STATUS_LABELS: Record<WorkspaceStatus, string> = {
  active: '进行中',
  review: '待评审',
  revision: '待修改',
  archived: '已归档',
};

export const SYNC_LABELS: Record<SyncStatus, string> = {
  synced: '已同步',
  pending: '等待同步',
  failed: '同步失败',
  conflict: '同步冲突',
};
