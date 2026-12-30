import { browser } from 'wxt/browser';
import { requireDataAccount, withDataAccount } from '@/lib/storage/accountScope';
import { libraryStateKey, persistLibraryChange } from '@/lib/companion/workspaces';
import { bindingRepository } from '@/lib/storage/bindingRepository';
import { windowAssociationRepository } from '@/lib/storage/windowAssociationRepository';
import { notifyRemoteDeletion, restoreDeletionNotices } from '@/lib/browser/remoteDeletion';
import type { DeleteTombstone, WorkspaceLocalRecord } from '@/types/workspace';
import { readLibrary, type LocalExchange } from '../../../shared/workspaceSync';
import { syncTrace } from '../../../shared/syncDiagnostics';
import { diagnosticErrorCode, type TraceContext } from '../../../shared/diagnostics';
import { mergeNativeLibrary } from './mergeNativeLibrary';

let imports = Promise.resolve();
export function importNativeLibrary(scope: string, exchange: LocalExchange, diagnostic?: TraceContext): Promise<void> {
  const started = performance.now();
  const trace = syncTrace('native.import.start', { scope, trace: diagnostic });
  const task = imports.then(async () => {
    const library = await readLibrary(exchange), account = await requireDataAccount(scope);
    await withDataAccount(account, async () => {
      const tombstoneKey = scope.replace(/^workspaces/, 'deleteTombstones'), stateKey = libraryStateKey(scope);
      const recoveryKey = scope.replace(/^workspaces/, 'syncRecovery');
      const local = await browser.storage.local.get([scope, tombstoneKey, stateKey, recoveryKey]);
      const result = mergeNativeLibrary(library, {
        pending: (local[stateKey] as { pending?: boolean } | undefined)?.pending,
        records: local[scope] as Record<string, WorkspaceLocalRecord> ?? {},
        tombstones: local[tombstoneKey] as Record<string, DeleteTombstone> ?? {},
        recovery: local[recoveryKey] as Record<string, WorkspaceLocalRecord[]> ?? {},
      }, scope, tombstoneKey, new Date().toISOString());
      const boundIds = result.notices.length ? await bindingRepository.boundWorkspaceIds(scope) : null;
      await windowAssociationRepository.removeForWorkspaces(new Set(library.deleted), scope);
      for (const { id, deletedAt } of result.notices) {
        if (boundIds?.has(id)) await notifyRemoteDeletion(scope, id, deletedAt);
      }
      if (result.changed) {
        await persistLibraryChange(scope, { [scope]: result.records, [tombstoneKey]: result.tombstones, [recoveryKey]: result.recovery });
      }
    });
    await withDataAccount(account, () => restoreDeletionNotices(scope));
    syncTrace('native.import.done', { trace, scope, generation: library.generation, elapsedMs: performance.now() - started });
  });
  imports = task.catch(error => { syncTrace('native.import.failed', { trace, scope, errorCode: diagnosticErrorCode(error), elapsedMs: performance.now() - started }); }); return task;
}
