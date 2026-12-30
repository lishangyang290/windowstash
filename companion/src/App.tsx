import { confirmBrowserLogin, acceptBrowserGrant, beginBrowserLogin, grantIdentity, readBrowserGrant, type BrowserGrant } from './lib/browserAuth';
import React from 'react';
import { Loading, WorkspaceSkeleton } from './Loading';
import { NativeHostStatus } from './NativeHostStatus';
import type { Session } from '@supabase/supabase-js';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { disable, enable, isEnabled } from '@tauri-apps/plugin-autostart';
import { accountOwner, cache, sortByRecent } from './lib/cache';
import { chromeBridge } from './lib/chromeBridge';
import { ChevronIcon, LogoMark, SearchIcon } from './icons';
import { WorkspaceMark } from '../../shared/WorkspaceMark';
import {
  CONNECTION_FAILED,
  getDevelopmentSupabaseConfig,
  getSupabaseClient,
  getSupabaseConfig,
  normalizeSupabaseConfig,
  saveSupabaseConfig,
  testSupabaseConnection,
  verifyWorkspaceSchema,
} from './lib/supabase';
import { workspaceService } from './features/workspaces';
import { startWorkspaceSync } from './features/sync';
import type { TraceContext } from '../../shared/diagnostics';
import { syncTrace } from '../../shared/syncDiagnostics';
import type { SupabaseConfig, View, WorkspaceSummary } from './types';
import { SuccessToast } from './SuccessToast';
import { VisibilityToggleInput } from './VisibilityToggleInput';
import { ChromeConnectionPanel, ChromeConnectionPage } from './ChromeConnectionPanel';

const REFRESH_INTERVAL = 7 * 60 * 1000;

function SupabaseConfigPanel({ config, setup, onSaved, onCancel }: {
  config?: SupabaseConfig | null;
  setup?: boolean;
  onSaved: (config: SupabaseConfig) => void;
  onCancel?: () => void;
}) {
  const developmentDefault = getDevelopmentSupabaseConfig();
  const [url, setUrl] = React.useState(config?.url ?? developmentDefault?.url ?? '');
  const [publishableKey, setPublishableKey] = React.useState(config?.publishableKey ?? developmentDefault?.publishableKey ?? '');
  const [message, setMessage] = React.useState('');
  const [success, setSuccess] = React.useState('');
  const [tested, setTested] = React.useState('');
  const [busy, setBusy] = React.useState<'test' | 'save' | null>(null);
  const signature = `${url.trim()}\n${publishableKey.trim()}`;

  const update = (setter: (value: string) => void, value: string) => {
    setter(value);
    setMessage('');
    setSuccess('');
    setTested('');
  };

  async function test() {
    try {
      normalizeSupabaseConfig({ url, publishableKey });
    } catch {
      setMessage(CONNECTION_FAILED);
      return;
    }
    setBusy('test');
    setMessage('');
    setSuccess('');
    const connected = await testSupabaseConnection({ url, publishableKey });
    setBusy(null);
    setTested(connected ? signature : '');
    setMessage(connected ? '' : CONNECTION_FAILED);
    setSuccess(connected ? '连接成功' : '');
  }

  async function save() {
    if (tested !== signature) return setMessage('请先测试连接');
    setBusy('save');
    try {
      onSaved(await saveSupabaseConfig({ url, publishableKey }));
    } catch {
      setMessage(CONNECTION_FAILED);
      setTested('');
    } finally {
      setBusy(null);
    }
  }

  return (
    <main className="config-shell">
      {success ? <SuccessToast message={success} onDismiss={() => setSuccess('')} /> : null}
      <header className="page-header">{onCancel ? <button className="back-button" onClick={onCancel} aria-label="返回">‹</button> : <span />}<h1>{setup ? '连接 Supabase' : '连接设置'}</h1><span /></header>
      <section className="supabase-form">
        {setup ? <div className="config-brand"><LogoMark /><strong>WindowStash</strong></div> : null}
        <p>WindowStash 使用你自己的 Supabase 项目保存 Workspace。</p>
        {!setup ? <aside>更换 Supabase 项目后，将切换到另一套 Workspace 数据。旧项目里的数据不会被删除。</aside> : null}
        <label><span>Project URL</span><input type="url" value={url} onChange={(event) => update(setUrl, event.target.value)} placeholder="https://your-project.supabase.co" autoFocus /></label>
        <label><span>Publishable Key</span><VisibilityToggleInput value={publishableKey} onChange={(value) => update(setPublishableKey, value)} showLabel="显示 Publishable Key" hideLabel="隐藏 Publishable Key" autoComplete="off" spellCheck={false} /></label>
        {message ? <small role="alert">{message}</small> : null}
        <div className="config-buttons"><button disabled={busy !== null} onClick={() => void test()}>{busy === 'test' ? '正在测试…' : '测试连接'}</button><button className="primary-button" disabled={busy !== null || tested !== signature} onClick={() => void save()}>{busy === 'save' ? '正在保存…' : setup ? '保存并继续' : '保存'}</button></div>
        {developmentDefault ? <button className="restore-button" onClick={() => { setUrl(developmentDefault.url); setPublishableKey(developmentDefault.publishableKey); setMessage(''); setSuccess(''); setTested(''); }}>恢复默认</button> : null}
      </section>
    </main>
  );
}

function Login({ onSignedIn }: { onSignedIn: (session: Session) => void }) {
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const supabase = getSupabaseClient();
    if (!supabase) return setError('请先连接 Supabase');
    setBusy(true);
    setError('');
    const { data, error: signInError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (signInError || !data.session) return setError('邮箱或密码不正确');
    try {
      await verifyWorkspaceSchema(supabase);
    } catch (caught) {
      return setError(caught instanceof Error ? caught.message : '暂时无法读取 WindowStash 数据库');
    }
    onSignedIn(data.session);
  }

  return (
    <main className="auth-shell">
      <header className="brand"><LogoMark /><span>WindowStash</span></header>
      <form className="login-form" onSubmit={(event) => void submit(event)}>
        <h1>登录</h1>
        <label><span>邮箱</span><input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} autoFocus required /></label>
        <label><span>密码</span><input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required /></label>
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        <button className="primary-button" disabled={busy}>{busy ? '正在登录…' : '登录'}</button>
      </form>
    </main>
  );
}

function Settings({ config, onBack, onConfigChange, onSignOut, browserLogin }: {
  config: SupabaseConfig;
  onBack: () => void;
  onConfigChange: (config: SupabaseConfig) => void;
  onSignOut: () => void;
  browserLogin?: boolean;
}) {
  const [autostart, setAutostart] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [chromeOpen, setChromeOpen] = React.useState(false);
  const [canSwitchChrome, setCanSwitchChrome] = React.useState(false);
  const [connectionOpen, setConnectionOpen] = React.useState(false);

  React.useEffect(() => {
    void chromeBridge.connection().then((connection) => setCanSwitchChrome(connection.targets.length > 1 || !connection.selected)).catch(() => setCanSwitchChrome(true));
  }, []);

  React.useEffect(() => { void isEnabled().then(setAutostart).catch(() => setAutostart(false)); }, []);

  async function toggleAutostart() {
    setBusy(true);
    try {
      if (autostart) await disable(); else await enable();
      setAutostart(!autostart);
    } finally {
      setBusy(false);
    }
  }

  if (chromeOpen) return <ChromeConnectionPage onBack={() => setChromeOpen(false)} />;
  if (connectionOpen) return <SupabaseConfigPanel config={config} onCancel={() => setConnectionOpen(false)} onSaved={onConfigChange} />;

  return (
    <main className="popover-shell">
      <header className="page-header"><button className="back-button" onClick={onBack} aria-label="返回">‹</button><h1>设置</h1><span /></header>
      <section className="settings-list">
        <button className="setting-row" disabled={busy} onClick={() => void toggleAutostart()}><span><b>开机启动 WindowStash</b><small>登录电脑后自动显示菜单栏图标</small></span><i className={autostart ? 'switch on' : 'switch'} aria-hidden="true" /></button>
        {!browserLogin && <button className="setting-row" onClick={() => void beginBrowserLogin()}><span><b>改用浏览器登录</b><small>使用 Chrome 中的 WindowStash 账号</small></span><span className="row-chevron">›</span></button>}
        {!browserLogin && <button className="setting-row" onClick={() => setConnectionOpen(true)}><span><b>Supabase</b><small>连接设置</small></span><span className="row-chevron">›</span></button>}
        {canSwitchChrome && <button className="setting-row" onClick={() => setChromeOpen(true)}><span><b>切换 Chrome 用户</b><small>选择打开工作区的浏览器</small></span><span className="row-chevron">›</span></button>}
        <button className="setting-row" onClick={() => void invoke('open_diagnostics')}><span><b>诊断中心</b><small>查看同步记录、排查问题和导出日志</small></span><span className="row-chevron">›</span></button>
      </section>
      <footer className="settings-footer">{browserLogin ? <button className="account-manager" onClick={() => void chromeBridge.openManager()}>在浏览器中管理账号</button> : <button onClick={onSignOut}>退出登录</button>}</footer>
    </main>
  );
}

export function Launcher({ config, session, onConfigChange, onSignOut, browserLogin = false }: { config: SupabaseConfig; session: Pick<Session, 'user'>; onConfigChange: (config: SupabaseConfig) => void; onSignOut: () => void; browserLogin?: boolean }) {
  const [chromeOpen, setChromeOpen] = React.useState(false);
  const [view, setView] = React.useState<View>('launcher');
  const [items, setItems] = React.useState<WorkspaceSummary[]>(() => workspaceService.cached());
  const [initialLoad, setInitialLoad] = React.useState(!items.length);
  const [query, setQuery] = React.useState('');
  const [selected, setSelected] = React.useState(0);
  const [opening, setOpening] = React.useState('');
  const [failedId, setFailedId] = React.useState('');
  const [error, setError] = React.useState('');
  const searchRef = React.useRef<HTMLInputElement>(null);
  const listRef = React.useRef<HTMLDivElement>(null);
  const refreshRevision = React.useRef(0);
  const refreshTrace = React.useRef<TraceContext | undefined>(undefined);

  const refresh = React.useCallback(async () => {
    const revision = ++refreshRevision.current;
    const started = performance.now();
    const trace = syncTrace('ui.refresh.start', { revision });
    const scope = cache.currentScope();
    try {
      const next = await workspaceService.refresh();
      if (revision !== refreshRevision.current || scope !== cache.currentScope()) return;
      setInitialLoad(false);
      refreshTrace.current = trace;
      setItems(next);
      syncTrace('ui.refresh.done', { trace, revision, count: next.length, elapsedMs: performance.now() - started });
      setError('');
    } catch (caught) {
      syncTrace('ui.refresh.failed', { trace, revision, elapsedMs: performance.now() - started });
      if (revision !== refreshRevision.current || scope !== cache.currentScope()) return;
      setInitialLoad(false);
      if (!cache.workspaces().length) setError(caught instanceof Error ? caught.message : '暂时无法刷新工作区');
    }
  }, []);

  React.useEffect(() => {
    syncTrace('ui.committed', { trace: refreshTrace.current, count: items.length });
    for (const item of items) syncTrace('ui.committed', { trace: refreshTrace.current, workspace: item.id, serverAt: item.updatedAt });
  }, [items]);

  React.useEffect(() => {
    void refresh();
    const sync = browserLogin ? startWorkspaceSync() : null;
    const online = () => { syncTrace('lifecycle.online'); sync?.kick('manual'); };
    window.addEventListener('online', online);
    let followup: number | undefined;
    const timer = window.setInterval(() => void refresh(), REFRESH_INTERVAL);
    const unlistenLocal = listen('local-workspaces-changed', () => { syncTrace('native.changed'); void refresh(); sync?.kick('native-change'); });
    const unlistenResume = listen('system-resumed', () => { syncTrace('lifecycle.resume'); sync?.kick('startup'); });
    const unlisten = listen('popover-opened', () => {
      syncTrace('lifecycle.open');
      setQuery('');
      setSelected(0);
      setOpening('');
      searchRef.current?.focus();
      void refresh();
      sync?.kick();
      window.clearTimeout(followup);
      followup = window.setTimeout(() => void refresh(), 2_000);
    });
    searchRef.current?.focus();
    return () => { sync?.stop(); window.removeEventListener('online', online); refreshRevision.current++; window.clearTimeout(followup); window.clearInterval(timer); void unlisten.then((stop) => stop()); void unlistenLocal.then((stop) => stop()); void unlistenResume.then((stop) => stop()); };
  }, [refresh, session.user.id, config.url, browserLogin]);

  const filtered = React.useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase();
    const sorted = sortByRecent(items);
    return normalized ? sorted.filter((item) => item.name.toLocaleLowerCase().includes(normalized)) : sorted;
  }, [items, query]);

  React.useEffect(() => setSelected((value) => Math.min(value, Math.max(0, filtered.length - 1))), [filtered.length]);

  async function openWorkspace(item: WorkspaceSummary) {
    if (opening) return;
    setOpening(item.id);
    setFailedId('');
    setError('');
    try {
      await chromeBridge.openWorkspace(item.id);
      cache.markOpened(item.id);
      setItems((current) => sortByRecent(current));
      setOpening('');
      await invoke('hide_popover');
    } catch (caught) {
      setError(typeof caught === 'string' ? caught : caught instanceof Error ? caught.message : '无法打开工作区');
      setFailedId(item.id);
      setOpening('');
    }
  }

  function handleKeys(event: React.KeyboardEvent) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') { void invoke('hide_popover'); return; }
    if (event.target !== searchRef.current || !filtered.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = Math.max(0, Math.min(filtered.length - 1, selected + (event.key === 'ArrowDown' ? 1 : -1)));
      setSelected(next);
      listRef.current?.children[next]?.scrollIntoView?.({ block: 'nearest' });
    }
    if (event.key === 'Enter' && filtered[selected]) { event.preventDefault(); void openWorkspace(filtered[selected]); }
  }

  if (chromeOpen) return <ChromeConnectionPage onBack={() => setChromeOpen(false)} />;
  if (view === 'settings') return <Settings config={config} onBack={() => setView('launcher')} onConfigChange={onConfigChange} onSignOut={onSignOut} browserLogin={browserLogin} />;

  return (
    <main className="popover-shell" onKeyDown={handleKeys}>
      <header className="launcher-header">
        <div className="brand"><LogoMark /><span>WindowStash</span></div>
        <label className="search-field"><SearchIcon /><input ref={searchRef} role="combobox" aria-expanded="true" aria-controls="workspace-options" aria-activedescendant={filtered[selected] ? `workspace-${selected}` : undefined} value={query} onChange={(event) => { setQuery(event.target.value); setSelected(0); if (listRef.current) listRef.current.scrollTop = 0; }} placeholder="搜索工作区..." aria-label="搜索工作区" /></label>
      </header>
      <section className="workspace-section">
        <div className="section-title"><h1>{query ? '搜索结果' : '最近使用'}</h1>{!initialLoad && <span>{filtered.length}</span>}</div>
        <ChromeConnectionPanel compact onManage={() => setChromeOpen(true)} />
        {error ? <div className="inline-error" role="alert"><span>{error}</span><button onClick={() => { const failed = items.find((item) => item.id === failedId); if (failed) void openWorkspace(failed); else void refresh(); }}>{failedId ? '重试' : '刷新'}</button></div> : null}
        <div className="workspace-list" ref={listRef} id="workspace-options" role="listbox" aria-label="工作区" aria-busy={initialLoad}>
          {initialLoad && <WorkspaceSkeleton />}
          {filtered.map((item, index) => (
            <button key={item.id} id={`workspace-${index}`} tabIndex={-1} className={selected === index ? 'workspace-row selected' : 'workspace-row'} role="option" aria-selected={selected === index} onMouseMove={() => setSelected(index)} onClick={() => void openWorkspace(item)}>
              <WorkspaceMark workspaceId={item.id} />
              <span><b>{item.name}</b><small>{item.tabCount} 个标签页</small></span>
              {opening === item.id ? <em>正在打开…</em> : <ChevronIcon />}
            </button>
          ))}
          {!initialLoad && !filtered.length && !error ? <p className="empty-state">{query ? '没有匹配的工作区' : '还没有可打开的工作区'}</p> : null}
        </div>
      </section>
      <footer className="utility-bar">
        <button onClick={() => void chromeBridge.openManager().catch((caught: unknown) => setError(typeof caught === 'string' ? caught : caught instanceof Error ? caught.message : '无法打开管理器'))}>打开管理器</button>
        <button onClick={() => setView('settings')}>设置</button>
        <button onClick={() => void invoke('quit_app')}>退出</button>
      </footer>
    </main>
  );
}

function LegacyApp() {
  const [config, setConfig] = React.useState<SupabaseConfig | null | undefined>(undefined);
  const [session, setSession] = React.useState<Session | null | undefined>(undefined);

  React.useEffect(() => {
    const next = getSupabaseConfig();
    setConfig(next);
    if (!next) void invoke('show_popover');
  }, []);

  React.useEffect(() => {
    if (!config) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;
    let active = true, revision = 0;
    setSession(undefined);
    void supabase.auth.getSession().then(({ data }) => {
      if (!active || revision) return;
      cache.scope(data.session ? accountOwner(config.url, data.session.user.id) : 'signed-out', Boolean(data.session));
      setSession(data.session);
      if (!data.session) void invoke('show_popover');
    });
    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      if (!active) return;
      revision += 1;
      cache.scope(next ? accountOwner(config.url, next.user.id) : 'signed-out', event === 'INITIAL_SESSION' && Boolean(next));
      setSession(next);
    });
    return () => { active = false; data.subscription.unsubscribe(); };
  }, [config]);

  async function signOut() {
    const supabase = getSupabaseClient();
    cache.scope('signed-out');
    await supabase?.auth.signOut();
    setSession(null);
  }

  if (config === null) return <SupabaseConfigPanel setup onSaved={setConfig} />;
  if (config === undefined || session === undefined) return <Loading />;
  if (!session) return <Login onSignedIn={setSession} />;
  return <Launcher key={accountOwner(config.url, session.user.id)} config={config} session={session} onConfigChange={setConfig} onSignOut={() => void signOut()} />;
}


function BrowserLogin({ externalError = '' }: { externalError?: string }) {
  const [busy, setBusy] = React.useState(false);
  const [waiting, setWaiting] = React.useState(false);
  const [choose, setChoose] = React.useState(false);
  const [error, setError] = React.useState('');
  async function login() {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const connection = await chromeBridge.connection();
      if (!connection.selected && connection.targets.length > 1) { setChoose(true); return; }
      await beginBrowserLogin(); setWaiting(true);
    } catch (caught) { setError(caught instanceof Error ? caught.message : String(caught)); }
    finally { setBusy(false); }
  }
  if (choose) return <main className="popover-shell chrome-settings-shell"><header className="page-header"><button className="back-button" aria-label="返回" onClick={() => setChoose(false)}>‹</button><h1>选择浏览器</h1><span /></header><section className="settings-list"><ChromeConnectionPanel /><button className="primary-button" onClick={() => { setChoose(false); void login(); }}>继续登录</button></section></main>;
  return <main className="auth-shell browser-login-shell"><div className="brand"><LogoMark /><span>WindowStash</span></div><section className="login-form"><WorkspaceMark /><h1>登录 WindowStash</h1><p>在浏览器中登录，即可在这里快速打开工作区。</p><button className="primary-button" disabled={busy} onClick={() => void login()}>{busy ? '正在打开浏览器…' : '在浏览器中登录'}</button>{waiting && <p role="status">请在 Chrome 中完成登录，授权后会自动进入。</p>}{(error || externalError) && <p className="form-error" role="alert">{error || externalError}</p>}</section></main>;
}

function AccountApp() {
  const [grant, setGrant] = React.useState<BrowserGrant | null | undefined>(undefined);
  const [error, setError] = React.useState('');
  const [legacy, setLegacy] = React.useState(false);
  React.useEffect(() => {
    let stopped = false, running = false, confirmed = '';
    async function refresh() {
      if (running) return; running = true;
      try {
        const next = await readBrowserGrant();
        if (stopped) return;
        acceptBrowserGrant(next);
        setGrant((current) => current && next && grantIdentity(current) === grantIdentity(next) ? current : null);
        if (next?.login_request && confirmed !== `${next.login_request}:${next.revision}`) {
          setLegacy(false);
          setGrant((current) => current && grantIdentity(current) === grantIdentity(next) ? current : null);
          try {
            await workspaceService.refresh();
            if (stopped) return;
            await confirmBrowserLogin(next, true);
            confirmed = `${next.login_request}:${next.revision}`;
          } catch (failure) {
            await confirmBrowserLogin(next, false);
            throw failure;
          }
        }
        setGrant(next); setError('');
        if (next) localStorage.setItem('windowstash-browser-login-used', '1');
        if (!next && !localStorage.getItem('windowstash-browser-login-used')) {
          const client = getSupabaseClient();
          const session = client ? (await client.auth.getSession()).data.session : null;
          if (!stopped) setLegacy(Boolean(session));
          if (session) {
            const config = getSupabaseConfig();
            if (config) cache.scope(accountOwner(config.url, session.user.id), true);
          }
        } else setLegacy(false);
      } catch (caught) {
        if (!stopped) { setError(caught instanceof Error ? caught.message : '暂时无法读取工作区，请检查网络后重试'); acceptBrowserGrant(null); setGrant(null); setLegacy(false); }
      } finally { running = false; }
    }
    void refresh(); const timer = window.setInterval(() => void refresh(), 2000);
    return () => { stopped = true; window.clearInterval(timer); };
  }, []);
  if (grant === undefined) return <Loading />;
  if (!grant) return legacy ? <LegacyApp /> : <BrowserLogin externalError={error} />;
  const config = { url: grant.config.url, publishableKey: grant.config.publishable_key };
  // Launcher uses only user identity; no refresh token ever reaches the WebView.
  return <Launcher key={`${grantIdentity(grant)}:${grant.login_request}`} browserLogin config={config} session={grant.session} onConfigChange={() => {}} onSignOut={() => {}} />;
}

export default function App() {
  return <NativeHostStatus><AccountApp /></NativeHostStatus>;
}
