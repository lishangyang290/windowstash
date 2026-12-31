import { expect, it } from 'vitest';
import { MAX_EVENTS, RETENTION_MS, retainEvents, type DiagnosticEvent } from '../../../../shared/diagnostics';
import { diagnosticPages } from '../diagnosticPages';

const event = (id: number, age = 0) => ({
  id: String(id), timestamp: new Date(Date.now() - age).toISOString(),
} as DiagnosticEvent);

it('migrates v1 in one write and only changes boundary pages while wrapping', () => {
  const key = 'fixture';
  let expected = Array.from({ length: MAX_EVENTS }, (_, i) => event(i));
  let data: Record<string, unknown> = { [key]: expected };
  for (let i = 0; i < 36; i++) {
    const batch = Array.from({ length: i < 3 ? 1 : 251 }, (_, j) => event(MAX_EVENTS + i * 251 + j));
    const changes = diagnosticPages(key).read(data).append(batch);
    if (!i) expect(data[key]).toHaveLength(MAX_EVENTS); // A failed set leaves v1 intact.
    else expect(Object.keys(changes).length).toBeLessThanOrEqual(i < 3 ? 3 : 19);
    data = structuredClone({ ...data, ...changes });
    expected = retainEvents([...expected, ...batch]);
    expect(diagnosticPages(key).read(data).events).toEqual(expected);
    expect(diagnosticPages('other').read(data).events).toEqual([]);
  }
});

it('retains the same seven-day and byte limits, including legacy writes after downgrade', () => {
  const pages = diagnosticPages('test');
  const legacy = [event(0, RETENTION_MS + 5000), event(1)];
  const data = { test: legacy, ...pages.read({ test: legacy }).append([event(2)]) };
  expect(pages.read(data).events).toEqual([legacy[1], expect.objectContaining({ id: '2' })]);
  data.test = [event(3)];
  const batch = Array.from({ length: 2400 }, (_, i) => ({ ...event(i + 4), source: 'x'.repeat(1000) }));
  const before = pages.read(data);
  expect(before.events.at(-1)?.id).toBe('3');
  expect(pages.read({ ...data, ...before.append(batch) }).events).toEqual(retainEvents([...before.events, ...batch]));
});
