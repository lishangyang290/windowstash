import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const f = vi.hoisted(() => ({
  grant: null as null | { instance_id: string; config: { url: string }; session: { user: { id: string } } },
  storage: new Map<string, string>(), append: vi.fn(), read: vi.fn(), invoke: vi.fn(),
}));
vi.mock('./diagnosticStorage', () => ({ appendDiagnostic: f.append, readDiagnostics: f.read }));
vi.mock('./browserAuth', () => ({ currentBrowserGrant: () => f.grant, grantIdentity: () => 'fixture-scope', readBrowserGrant: async () => f.grant }));
vi.mock('./cache', () => ({ cache: { currentScope: () => 'fixture-scope' }, accountOwner: () => 'fixture-scope' }));
vi.mock('./supabase', () => ({ getSupabaseClient: () => null, getSupabaseConfig: () => null }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: f.invoke }));
beforeEach(() => {
  vi.resetModules(); vi.clearAllMocks(); f.storage.clear(); f.grant = null;
  f.append.mockResolvedValue(undefined); f.read.mockResolvedValue([]); f.invoke.mockResolvedValue({ dropped: 0 });
  vi.stubGlobal('localStorage', { getItem: (key: string) => f.storage.get(key) ?? null, setItem: (key: string, value: string) => f.storage.set(key, value) });
});
afterEach(() => vi.unstubAllGlobals());

it('routes repeated refresh diagnostics to incremental storage without rewriting legacy localStorage', async () => {
  const { initializeDiagnostics } = await import('./diagnostics');
  const { syncTrace, flushDiagnostics } = await import('../../../shared/syncDiagnostics');
  initializeDiagnostics(); await flushDiagnostics(); f.append.mockClear();
  f.storage.set('windowstash-diagnostics:v1:legacy-fixture', 'unchanged');
  for (let i = 0; i < 52; i++) {
    const trace = syncTrace('ui.refresh.start');
    syncTrace('ui.refresh.done', { trace, count: 100 });
    syncTrace('ui.committed', { trace, count: 100 });
    await flushDiagnostics();
  }
  expect(f.append).toHaveBeenCalledTimes(156);
  expect([...f.storage.keys()].filter(key => key.startsWith('windowstash-diagnostics:v1:'))).toEqual(['windowstash-diagnostics:v1:legacy-fixture']);
  expect(f.storage.get('windowstash-diagnostics:v1:legacy-fixture')).toBe('unchanged');
  expect(f.invoke).not.toHaveBeenCalled();
});

it('still forwards native diagnostics when incremental storage fails, without failing sync execution', async () => {
  f.grant = { instance_id: 'fixture', config: { url: 'https://fixture.invalid' }, session: { user: { id: 'fixture' } } };
  f.append.mockRejectedValue(new Error('fixture disk failure'));
  const { initializeDiagnostics } = await import('./diagnostics');
  const { syncTrace, flushDiagnostics } = await import('../../../shared/syncDiagnostics');
  initializeDiagnostics(); syncTrace('sync.done'); await flushDiagnostics();
  expect(f.invoke).toHaveBeenCalledWith('diagnostic_records', expect.objectContaining({ entries: expect.arrayContaining([expect.objectContaining({ event: 'sync.done' })]) }));
});

it('reproduces the v0.6.3 whole-record amplification with synthetic saturated diagnostics', async () => {
  const { initializeDiagnostics } = await import('./diagnostics');
  const { flushDiagnostics } = await import('../../../shared/syncDiagnostics');
  const { retainEvents } = await import('../../../shared/diagnostics');
  const { diagnosticWriter } = await import('../../../shared/diagnosticStore');
  initializeDiagnostics(); await flushDiagnostics();
  const base = f.append.mock.calls[0][1];
  let raw = JSON.stringify(retainEvents(Array.from({ length: 4000 }, () => ({ ...base, id: crypto.randomUUID() }))));
  let bytes = 0, writes = 0;
  const writer = diagnosticWriter({ read: async () => JSON.parse(raw), write: async entries => {
    raw = JSON.stringify(entries); bytes += new TextEncoder().encode(raw).length; writes++;
  } });
  for (let i = 0; i < 52; i++) await writer.append({ ...base, id: crypto.randomUUID() });
  expect(writes).toBe(52); expect(bytes).toBeGreaterThan(100 * 1024 * 1024);
  console.info('v0.6.3 logical diagnostic writes (synthetic; not WAL bytes)', JSON.stringify({ writes, bytes, finalRecordBytes: new TextEncoder().encode(raw).length }));
});
