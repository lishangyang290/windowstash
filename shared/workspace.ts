export type WorkspaceStatus = 'active' | 'review' | 'revision' | 'archived';
export type SyncStatus = 'synced' | 'pending' | 'failed' | 'conflict';

export interface StoredTab {
  title: string;
  url: string;
  favIconUrl?: string;
  position: number;
  pinned: boolean;
}

export interface WorkspaceContent {
  id: string;
  name: string;
  status: WorkspaceStatus;
  tabs: StoredTab[];
  activeTabIndex: number;
  createdAt: string;
  updatedAt: string;
}

export interface SyncMetadata {
  syncStatus: SyncStatus;
  lastSyncedAt: string | null;
  lastSyncedHash: string | null;
  lastSyncedCloudUpdatedAt: string | null;
  localExpiresAt: string;
  lastSyncError: string | null;
}

export interface WorkspaceLocalRecord {
  accountStorageKey?: string;
  content: WorkspaceContent;
  sync: SyncMetadata;
}

export interface CloudWorkspaceRow {
  accountStorageKey?: string;
  id: string;
  user_id: string;
  name: string;
  status: WorkspaceStatus;
  tabs: StoredTab[];
  active_tab_index: number;
  content_hash: string;
  created_at: string;
  updated_at: string;
}

export async function workspaceHash(content: WorkspaceContent): Promise<string> {
  const stable = { name: content.name, status: content.status,
    tabs: [...content.tabs].sort((a, b) => a.position - b.position).map(({ title, url, position, pinned }) => ({ title, url, position, pinned })),
    activeTabIndex: content.activeTabIndex };
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(stable))))].map(b => b.toString(16).padStart(2, '0')).join('');
}
