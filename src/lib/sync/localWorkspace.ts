import { browser } from 'wxt/browser';
import { getNativeWorkspace, libraryStateKey, NativeWorkspaceDeletedError } from '@/lib/companion/workspaces';
import { STORAGE_KEYS } from '@/lib/constants';
import { tombstoneRepository } from '@/lib/storage/tombstoneRepository';
import { workspaceRepository } from '@/lib/storage/workspaceRepository';
import { pullNativeLibrary } from './nativeWatch';

export async function getLocalWorkspace(id: string, scope: string, preferNative = true) {
  const cached = await workspaceRepository.get(id, scope);
  if (await tombstoneRepository.has(id, scope.replace(/^workspaces/, STORAGE_KEYS.tombstones))) return null;
  let record;
  try { record = await getNativeWorkspace(id, scope); }
  catch (error) {
    if (error instanceof NativeWorkspaceDeletedError) { await pullNativeLibrary(scope); return null; }
    if (cached) return cached;
    throw error;
  }
  if (cached && record && ((await browser.storage.local.get(libraryStateKey(scope)))[libraryStateKey(scope)] as { pending?: boolean } | undefined)?.pending) return cached;
  // Save against the version the user edited; a newer native/cloud baseline must cause a conflict.
  if (cached && !preferNative) return cached;
  // Reading must not emit storage changes: popup refreshes read this path again.
  // Native watch/import owns cache updates; restore persists its expiry separately.
  return record ?? cached;
}
