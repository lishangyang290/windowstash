import type { DeleteTombstone, WorkspaceLocalRecord } from '@/types/workspace';
import type { NativeLibrary } from '../../../shared/workspaceSync';

interface LocalSnapshot {
  records: Record<string, WorkspaceLocalRecord>;
  tombstones: Record<string, DeleteTombstone>;
  recovery: Record<string, WorkspaceLocalRecord[]>;
  pending?: boolean;
}

// Chrome storage and Rust serialize object fields in different orders.
const serialized = (value: unknown) => JSON.stringify(value, (_key, item) =>
  item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);

export function mergeNativeLibrary(library: NativeLibrary, local: LocalSnapshot, scope: string, tombstoneKey: string, now: string) {
  const { records, pending } = local;
  const tombstones = structuredClone(local.tombstones);
  const notices: { id: string; deletedAt: string }[] = [];
  // Never infer deletion from missing records. Only explicit native markers remove cached IDs.
  const next = pending ? { ...records } : {
    ...records,
    ...Object.fromEntries(Object.entries(library.records).map(([id, record]) => [id, { ...record, accountStorageKey: scope }])),
  };
  const recovery = structuredClone(local.recovery);
  for (const [id, versions] of Object.entries(recovery)) {
    recovery[id] = [...new Map(versions.map(record => [serialized(record.content), record])).values()];
  }
  for (const [id, versions] of Object.entries(library.conflicts)) {
    const copies = recovery[id] ??= [];
    const known = new Set(copies.map(copy => serialized(copy.content)));
    for (const version of versions) {
      const key = serialized(version.content);
      if (!known.has(key)) { copies.push(version); known.add(key); }
    }
  }
  for (const id of library.deleted) {
    const previous = records[id];
    const deletedAt = library.remote_deleted[id];
    if (deletedAt && previous && previous.sync.syncStatus !== 'synced') {
      const versions = recovery[id] ??= [];
      if (!versions.some(record => serialized(record.content) === serialized(previous.content))) versions.push(previous);
    }
    if (deletedAt && !tombstones[id]) notices.push({ id, deletedAt });
    tombstones[id] ??= { workspaceId: id, workspaceName: previous?.content.name ?? '', deletedAt: deletedAt ?? now, accountStorageKey: tombstoneKey };
    if (library.delete_ack.includes(id)) tombstones[id].cloudDeletedAt ??= deletedAt ?? now;
    delete next[id];
  }
  const changed = serialized(next) !== serialized(records) || serialized(tombstones) !== serialized(local.tombstones)
    || serialized(recovery) !== serialized(local.recovery);
  return { changed, records: next, tombstones, recovery, notices };
}
