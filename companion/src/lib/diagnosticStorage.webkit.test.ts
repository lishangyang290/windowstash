import { execFile, execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { build } from 'vite';
import { expect, it } from 'vitest';

// Opt-in: real macOS WebKit, synthetic data, all website data under mkdtemp.
it.skipIf(process.env.WINDOWSTASH_WEBKIT_STORAGE_TEST !== '1')('measures diagnostic write amplification and survives restart/crash in isolated WebKit', async () => {
  const root = mkdtempSync(join(tmpdir(), 'windowstash-storage-'));
  const executable = join(root, 'storage-test');
  try {
    execFileSync('clang', ['-fobjc-arc', '-w', '-framework', 'Cocoa', '-framework', 'WebKit', resolve('src/lib/diagnosticStorage.webkit.m'), '-o', executable], { timeout: 30_000 });
    const entry = join(root, 'entry.ts');
    writeFileSync(entry, `export * from ${JSON.stringify(resolve('src/lib/diagnosticStorage.ts'))};\nexport { retainEvents } from ${JSON.stringify(resolve('../shared/diagnostics.ts'))};\nexport { diagnosticWriter } from ${JSON.stringify(resolve('../shared/diagnosticStore.ts'))};`, 'utf8');
    const output = await build({ configFile: false, logLevel: 'silent', build: { write: false, minify: false, lib: {
      entry, name: 'diagnostics', formats: ['iife'],
    } } });
    const bundle = (Array.isArray(output) ? output[0] : output) as { output: { code?: string }[] };
    const code = bundle.output.find(chunk => chunk.code)?.code;
    expect(code).toBeTruthy();
    const page = join(root, 'index.html'); writeFileSync(page, '<!doctype html><title>Isolated storage test</title>', 'utf8');
    const prelude = `${code}\n
      const key = 'windowstash-diagnostics:v1:isolated-fixture';
      const report = value => window.webkit.messageHandlers.result.postMessage(value);
      const check = (value, name) => { if (!value) throw new Error(name); };
      const fingerprint = async rows => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(rows)))),b=>b.toString(16).padStart(2,'0')).join('');
      // macOS may suspend timers in an unattached WebView. Native test events wake
      // it without modifying production timers, storage settings or checkpointing.
      const nativePause = ms => new Promise(resolve => { window.__storageResume = resolve; window.webkit.messageHandlers.pause.postMessage(ms); });
      const pause = ms => new Promise(resolve => setTimeout(resolve,ms));
      const event = (i, at = Date.now()) => ({ id: '11111111-1111-4111-8111-' + String(i).padStart(12, '0'), timestamp: new Date(at).toISOString(),
        operationId: '22222222-2222-4222-8222-222222222222', parentEventId: '33333333-3333-4333-8333-333333333333',
        component: 'companion', level: 'INFO', event: 'ui.committed', result: 'observed', source: 'companion/src/App.tsx',
        deviceId: 'a'.repeat(64), deviceSource: 'app', devicePlatform: 'macos', processId: '44444444-4444-4444-8444-444444444444',
        buildId: '0.6.3', workspaceRef: 'b'.repeat(64), cloudVersion: '2026-12-31T00:00:00.000000000Z', state: { count: 100, revision: 1 } });
      const retained = diagnostics.retainEvents;
      const seed = retained(Array.from({length: 4000}, (_, i) => event(i)));
      const dbName = key.replace('diagnostics:v1:', 'diagnostics:v2:');
      const openDB = () => new Promise((resolve, reject) => { const r = indexedDB.open(dbName, 1); r.onupgradeneeded = () => r.result.createObjectStore('events', {keyPath:'id'}); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
      const putSeed = async () => { const db = await openDB(); await new Promise((resolve,reject) => { const tx = db.transaction('events','readwrite'); for (const e of seed) tx.objectStore('events').add(e); tx.oncomplete = resolve; tx.onabort = reject; }); db.close(); };
    `;
    let sequence = 0;
    const script = (body: string) => {
      const path = join(root, `script-${sequence++}.js`);
      writeFileSync(path, `${prelude}\n(async () => { ${body} })().catch(error => report({done:true,ok:false,error:error.message})); void 0;`, 'utf8');
      return path;
    };
    const run = async (directory: string, body: string) => {
      const flag = directory === 'probe' ? ['--suspend-probe'] : directory === 'tauri' ? ['--tauri-probe'] : [];
      const pending = promisify(execFile)(executable, [join(root, directory), page, script(body), ...flag], { timeout: 60_000 });
      pending.child.stdout?.on('data', chunk => process.stdout.write(`[webkit:${directory}] ${chunk}`));
      pending.child.stderr?.on('data', chunk => { if (String(chunk).includes('[storage-test]')) process.stdout.write(String(chunk)); });
      const { stdout } = await pending;
      return stdout.trim().split('\n').map(line => JSON.parse(line));
    };
    await run('probe', `
      report({stage:'javascript-started'});
      const started = performance.now(); await pause(100);
      report({stage:'timer-finished',elapsedMs:performance.now()-started});
      report({stage:'indexeddb-opening'}); const db = await openDB(); db.close();
      let browserTimerAt = null; const comparisonStart = performance.now();
      const timer = setTimeout(() => { browserTimerAt = performance.now() - comparisonStart; }, 6000);
      await nativePause(8000); clearTimeout(timer);
      report({stage:'background-timer-comparison',nativeElapsedMs:performance.now()-comparisonStart,browserTimerElapsedMs:browserTimerAt});
      report({done:true,ok:true,stage:'indexeddb-opened'});
    `);
    const measurements = [];
    for (const mode of ['before', 'after']) {
      const result = await run(mode, `
        const rows = seed; let serializedBytes = 0, writes = 0, minWaitMs = Infinity, snapshotHash = null;
        if ('${mode}' === 'before') localStorage.setItem(key, JSON.stringify(rows)); else await putSeed();
        const old = diagnostics.diagnosticWriter({read:async()=>JSON.parse(localStorage.getItem(key)),write:async entries=>{const raw=JSON.stringify(entries);serializedBytes+=raw.length;writes++;localStorage.setItem(key,raw);}});
        await pause(750); report({stage:'seed',mode:'${mode}',events:rows.length,logicalBytes:JSON.stringify(rows).length});
        const add = IDBObjectStore.prototype.add;
        IDBObjectStore.prototype.add = function(value) { serializedBytes += JSON.stringify(value).length; writes++; return add.call(this,value); };
        for (let i = 0; i < 52; i++) {
          const next = event(5000+i);
          if (i % 13 === 0) report({stage:'append-start',iteration:i});
          if ('${mode}' === 'before') await old.append(next);
          else await diagnostics.appendDiagnostic(key,next);
          if (i % 13 === 0) report({stage:'append-finished',iteration:i});
          const waitStart = performance.now(); await pause(550); minWaitMs = Math.min(minWaitMs,performance.now()-waitStart);
          if (i % 13 === 0) report({stage:'wait-finished',iteration:i});
        }
        if ('${mode}' === 'after') {
          const snapshot = await diagnostics.readDiagnostics(key);
          check(snapshot.some(e => e.id === event(5051).id),'latest'); snapshotHash = await fingerprint(snapshot);
          check(localStorage.getItem(key) === null,'no-v1-rewrite');
        }
        check(minWaitMs >= 549,'waits-not-skipped');
        report({done:true,ok:true,mode:'${mode}',writes,serializedBytes,minWaitMs,snapshotHash});
      `);
      measurements.push(result);
      expect(result.at(-1)?.ok).toBe(true);
    }
    expect(measurements[0].at(-1).serializedBytes / measurements[1].at(-1).serializedBytes).toBeGreaterThan(1000);
    const growth = measurements.map(rows => rows.at(-1).diskBytes - rows[0].diskBytes);
    expect(growth[0]).toBeGreaterThan(150 * 1024 * 1024);
    expect(growth[1]).toBeLessThan(10 * 1024 * 1024);
    expect(growth[0] / Math.max(1, growth[1])).toBeGreaterThan(20);
    const allocationGrowth = measurements.map(rows => rows.at(-1).allocatedBytes - rows[0].allocatedBytes);
    expect(allocationGrowth[0]).toBeGreaterThan(150 * 1024 * 1024);
    expect(allocationGrowth[1]).toBeLessThan(10 * 1024 * 1024);
    console.info('Isolated WebKit storage measurements', JSON.stringify(measurements));

    const restart = await run('after', `
      const before = await diagnostics.readDiagnostics(key); check(before.some(e => e.id === event(5051).id),'restart');
      check(await fingerprint(before) === '${measurements[1].at(-1).snapshotHash}','restart-full-snapshot');
      localStorage.setItem(key, JSON.stringify([event(9000)]));
      const legacy = localStorage.getItem(key);
      await Promise.all(Array.from({length:64}, (_, i) => diagnostics.appendDiagnostic(key,event(10000+i))));
      await diagnostics.appendDiagnostic(key,event(10000));
      const rows = await diagnostics.readDiagnostics(key);
      check(rows.some(e => e.id === event(9000).id),'legacy-compatible');
      check(new Set(rows.map(e=>e.id)).size === rows.length,'dedup');
      check(rows.filter(e=>Number(e.id.slice(-12)) >= 10000).length === 64,'concurrent-appends');
      check(JSON.stringify(rows).length <= 2*1024*1024 && rows.length <= 4000,'bounds');
      check(localStorage.getItem(key) === legacy,'legacy-untouched');
      check((await diagnostics.readDiagnostics(key+'-other')).length === 0,'account-isolation');
      const db = await openDB();
      await new Promise(resolve => { const tx = db.transaction('events','readwrite'); tx.objectStore('events').clear(); tx.onabort = resolve; tx.abort(); }); db.close();
      check(await fingerprint(await diagnostics.readDiagnostics(key)) === await fingerprint(rows),'aborted-transaction-full-snapshot');
      report({done:true,ok:true});
    `);
    expect(restart.at(-1)?.ok).toBe(true);

    // Kill with a deliberately live write transaction; no uncommitted event may survive.
    const child = spawn(executable, [join(root,'after'), page, script(`
      await diagnostics.appendDiagnostic(key,event(20000));
      const snapshotHash = await fingerprint(await diagnostics.readDiagnostics(key));
      const db = await openDB(); const tx = db.transaction('events','readwrite'), store = tx.objectStore('events');
      store.add(event(20001)); const keepAlive = () => { store.get(event(20001).id).onsuccess = keepAlive; }; keepAlive();
      report({hold:true,committed:true,snapshotHash});
    `)], { stdio: ['ignore','pipe','pipe'] });
    const exited = new Promise(resolve => child.once('exit', resolve));
    let committedHash = '';
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('crash fixture timeout')); }, 15_000);
      let buffer = '';
      child.stdout.on('data', chunk => {
        buffer += chunk;
        if (!buffer.includes('\n')) return;
        const result = JSON.parse(buffer.split('\n')[0]);
        if (!result.hold || !result.committed) { clearTimeout(timeout); reject(new Error('crash fixture did not reach live transaction')); return; }
        committedHash = result.snapshotHash;
        process.stdout.write('[webkit:crash] committed snapshot captured; killing owner with uncommitted transaction\n');
        clearTimeout(timeout); child.kill('SIGKILL'); resolve();
      });
      child.once('error', reject);
    });
    await exited;
    const recovered = await run('after', `
      const rows = await diagnostics.readDiagnostics(key);
      check(rows.some(e=>e.id === event(20000).id),'committed-survives');
      check(!rows.some(e=>e.id === event(20001).id),'uncommitted-rolled-back');
      check(await fingerprint(rows) === '${committedHash}','crash-recovery-full-snapshot');
      const clock = Date.now; let simulated = clock(); Date.now = () => simulated;
      for (let i = 0; i < 206; i++) { simulated += 7*60*1000; await diagnostics.appendDiagnostic(key,event(21000+i,simulated)); }
      const day = await diagnostics.readDiagnostics(key);
      check(day.some(e=>e.id === event(21205).id),'24-hours-of-refreshes');
      check(JSON.stringify(day).length <= 2*1024*1024 && day.length <= 4000,'long-run-bounds');
      simulated += 8*86400000;
      await diagnostics.appendDiagnostic(key,event(30000,Date.now()));
      const expired = await diagnostics.readDiagnostics(key); Date.now = clock;
      check(expired.length === 1 && expired[0].id === event(30000).id,'retention-after-long-run');
      report({done:true,ok:true,simulatedRefreshes:206,simulatedHours:24,retentionDays:8});
    `);
    expect(recovered.at(-1)?.ok).toBe(true);
    await run('tauri', `
      check(location.protocol === 'tauri:', 'production-protocol');
      await diagnostics.appendDiagnostic(key,event(40000));
      check((await diagnostics.readDiagnostics(key))[0]?.id === event(40000).id,'tauri-idb-write');
      report({done:true,ok:true});
    `);
    await run('tauri', `
      check((await diagnostics.readDiagnostics(key))[0]?.id === event(40000).id,'tauri-idb-restart');
      report({done:true,ok:true});
    `);
  } finally { rmSync(root, { recursive: true, force: true }); }
}, 150_000);
