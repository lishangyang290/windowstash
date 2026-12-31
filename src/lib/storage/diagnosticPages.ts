import { MAX_EVENTS, retainEvents, type DiagnosticEvent } from '../../../shared/diagnostics';

// Leave room for partial pages at both ends of the ring.
const size = 32;
const capacity = Math.ceil(MAX_EVENTS / size) + 1;

export function diagnosticPages(key: string) {
  const index = key + ':start';
  const pages = Array.from({ length: capacity }, (_, i) => key + ':' + i);
  const page = (offset: number) => pages[Math.floor(offset / size) % capacity]!;
  return {
    keys: [key, index, ...pages],
    read(data: Record<string, unknown>) {
      const start = Number(data[index] ?? 0);
      const rows = (name: string) => Array.isArray(data[name]) ? data[name] as DiagnosticEvent[] : [];
      const history = pages.flatMap((_, i) => rows(page(start + i * size)));
      // Older builds may have appended to v1 after a downgrade.
      const events = [...history, ...rows(key)];
      return {
        events,
        append(batch: DiagnosticEvent[]) {
          const all = [...events, ...batch];
          const kept = retainEvents(all);
          const first = kept.length ? all.indexOf(kept[0]!) : 0;
          const offset = (start + first) % (capacity * size);
          const changes: Record<string, unknown> = {};
          if (offset !== start) changes[index] = offset;
          if (rows(key).length) changes[key] = [];
          const next = new Map<string, DiagnosticEvent[]>();
          for (let i = 0; i < kept.length;) {
            const count = size - (offset + i) % size;
            next.set(page(offset + i), kept.slice(i, i + count));
            i += count;
          }
          for (const name of pages) {
            const before = rows(name), after = next.get(name) ?? [];
            if (before.length !== after.length || before.some((event, i) => event !== after[i])) changes[name] = after;
          }
          return changes;
        },
      };
    },
  };
}
