import { initializeDiagnostics } from '@/lib/storage/diagnostics';
import { registerQuickSavePage } from '@/components/quickSavePage';
import { accountStorageKey, legacyDataSummary, selectDataAccount } from '@/lib/storage/accountScope';
import { SupabaseConfigForm } from '@/components/SupabaseConfigForm';
import { ShortcutSettings } from '@/components/ShortcutSettings';
import { SetupFlow, useSetupNavigation } from '@/components/SetupFlow';
import { FlowFooter } from '@/components/FlowFooter';
import { PageShell } from '@/components/PageShell';
import { WorkspaceMark } from '../../../shared/WorkspaceMark';
import { SyncBadge } from '@/components/SyncBadge';
import { EmailInput } from '@/components/EmailInput';
import { CompanionLogin } from '@/components/CompanionLogin';
import React from 'react';
import ReactDOM from 'react-dom/client';
import type { Session } from '@supabase/supabase-js';
import { browser } from 'wxt/browser';
import { SuccessToast } from '@/components/SuccessToast';
import { VisibilityToggleInput } from '@/components/VisibilityToggleInput';
import { deleteWorkspace, openWorkspaceTab, updateWorkspace } from '@/features/workspaces/workspaceService';
import { syncEngine } from '@/lib/sync/syncEngine';
import { workspaceRepository } from '@/lib/storage/workspaceRepository';
import { authService } from '@/lib/supabase/authService';
import { useVerifiedAccess } from '@/hooks/useVerifiedAccess';
import type { SupabaseConfig } from '@/lib/supabase/client';
import { isValidEmail, PASSWORD_REQUIREMENTS, passwordChangeErrorMessage, passwordRequirementsMet, registrationErrorMessage, validatePasswordChange, validateRegistration } from '@/lib/supabase/passwordPolicy';
import type { StoredTab, WorkspaceLocalRecord } from '@/types/workspace';
import '@/styles/base.css';
import './style.css';

type Filter = 'all' | 'archived';
type ManualSyncState = 'idle' | 'syncing' | 'success' | 'failed';
type PasswordState = 'idle' | 'saving';

async function requireManagerAccess(record?: WorkspaceLocalRecord) {
  await authService.requireSession();
  if (record?.accountStorageKey && record.accountStorageKey !== await accountStorageKey('workspaces')) throw new Error('账号已变化，请重新加载');
}

function formatSavedAt(value: string) {
  const date = new Date(value);
  const today = new Date();
  const time = date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  return date.toDateString() === today.toDateString()
    ? `今天 ${time}`
    : `${date.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })} ${time}`;
}

function faviconUrl(pageUrl: string) {
  const url = new URL('/_favicon/', browser.runtime.getURL('/options.html'));
  url.searchParams.set('pageUrl', pageUrl);
  url.searchParams.set('size', '32');
  return url.toString();
}

function siteFaviconUrl(pageUrl: string) {
  try {
    const url = new URL(pageUrl);
    return url.protocol === 'http:' || url.protocol === 'https:' ? `${url.origin}/favicon.ico` : null;
  } catch {
    return null;
  }
}

function faviconFallback(tab: StoredTab) {
  try {
    const host = new URL(tab.url).hostname.replace(/^www\./, '');
    if (host) return host.slice(0, 1).toUpperCase();
  } catch { /* Use the title for invalid or browser-internal URLs. */ }
  return tab.title.trim().slice(0, 1).toUpperCase() || '•';
}

function TabFavicon({ tab }: { tab: StoredTab }) {
  const sources = [tab.favIconUrl, faviconUrl(tab.url), siteFaviconUrl(tab.url)].filter((source): source is string => Boolean(source));
  const [sourceIndex, setSourceIndex] = React.useState(0);
  const source = sources[sourceIndex];

  React.useEffect(() => setSourceIndex(0), [tab.favIconUrl, tab.url]);

  return <span className="tab-favicon" aria-hidden="true">
    <span>{faviconFallback(tab)}</span>
    {source && <img key={source} src={source} alt="" onError={() => setSourceIndex((index) => index + 1)} />}
  </span>;
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const ref = React.useRef<HTMLDialogElement>(null);
  React.useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal?.();
    return () => dialog.close?.();
  }, []);
  return <dialog ref={ref} className="modal-layer" aria-label={title} onCancel={onClose}
    onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>{children}</dialog>;
}

function TabOverview({ record, onClose }: { record: WorkspaceLocalRecord; onClose: () => void }) {
  const { content } = record;
  const [error, setError] = React.useState('');


  async function openTab(url: string) {
    setError('');
    try {
      await requireManagerAccess(record);
      await openWorkspaceTab(url);
    } catch {
      setError('这个标签页无法打开');
    }
  }

  return (
    <Modal title={content.name} onClose={onClose}>
      <section className="tab-overview">
        <header className="overview-header">
          <div><h2 id="overview-title">{content.name}</h2><p>{error || `${content.tabs.length} 个标签页`}</p></div>
          <button className="overview-close" onClick={onClose} aria-label="关闭标签页速览">×</button>
        </header>
        <div className="overview-grid" aria-label={`${content.name} 的标签页`}>
          {[...content.tabs].sort((a, b) => a.position - b.position).map((tab) => (
            <button className="overview-tab" key={`${tab.position}-${tab.url}`} title={`${tab.title}\n${tab.url}`} onClick={() => void openTab(tab.url)} aria-label={`打开标签页：${tab.title}`}>
              <TabFavicon tab={tab} />
              <span>{tab.title}</span>
            </button>
          ))}
        </div>
      </section>
    </Modal>
  );
}

function PasswordField({ label, value, onChange, autoComplete, disabled }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  disabled: boolean;
}) {
  const id = React.useId();

  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <VisibilityToggleInput id={id} value={value} onChange={onChange} autoComplete={autoComplete} disabled={disabled} />
    </div>
  );
}

function AccountDialog({
  companion = false,
  flow = false,
  onPrevious,
  onBusyChange,
  session,
  onClose,
  onChanged,
  onSignedIn,
}: {
  companion?: boolean;
  flow?: boolean;
  onPrevious?: () => void;
  onBusyChange?: (busy: boolean) => void;
  session: Session | null;
  onClose: () => void;
  onChanged: () => Promise<void>;
  onSignedIn?: () => void;
}) {
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [registrationConfirmPassword, setRegistrationConfirmPassword] = React.useState('');
  const [authMode, setAuthMode] = React.useState<'login' | 'register'>('login');
  const [busy, setBusy] = React.useState(false);
  const formId = React.useId();
  React.useEffect(() => { onBusyChange?.(busy); }, [busy, onBusyChange]);
  const [message, setMessage] = React.useState('');
  const [success, setSuccess] = React.useState('');
  const [currentPassword, setCurrentPassword] = React.useState('');
  const [newPassword, setNewPassword] = React.useState('');
  const [confirmPassword, setConfirmPassword] = React.useState('');
  const [passwordState, setPasswordState] = React.useState<PasswordState>('idle');
  const newPasswordRequirementsMet = passwordRequirementsMet(newPassword);

  async function auth() {
    if (!isValidEmail(email)) return setMessage('请输入有效邮箱');
    if (authMode === 'register') {
      const validationError = validateRegistration(email, password, registrationConfirmPassword);
      if (validationError) return setMessage(validationError);
    }
    setBusy(true);
    setMessage('');
    setSuccess('');
    try {
      const next = authMode === 'login' ? await authService.signIn(email, password) : await authService.signUp(email, password);
      if (next) {
        if (authMode === 'login') onSignedIn?.();
        onClose();
        await onChanged();
        return;
      }
      await onChanged();
      setSuccess('注册成功，请查收验证邮件');
    } catch (error) {
      setMessage(authMode === 'register' ? registrationErrorMessage(error) : error instanceof Error ? error.message : '操作失败');
    } finally {
      setBusy(false);
    }
  }

  function passwordUpdated() {
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setPasswordState('idle');
    setSuccess('密码已修改');
  }

  async function savePassword() {
    const validationError = validatePasswordChange(currentPassword, newPassword, confirmPassword);
    if (validationError) return setMessage(validationError);
    setPasswordState('saving');
    setMessage('');
    try {
      await authService.updatePassword(currentPassword, newPassword);
      passwordUpdated();
    } catch (error) {
      setPasswordState('idle');
      setMessage(passwordChangeErrorMessage(error));
    }
  }

  const accountSwitch = <p className="auth-switch">{authMode === 'login' ? '还没有账号？' : '已有账号？'}<button type="button" disabled={busy} onClick={() => { setAuthMode((mode) => mode === 'login' ? 'register' : 'login'); setPassword(''); setRegistrationConfirmPassword(''); setMessage(''); }}>{authMode === 'login' ? '注册' : '登录'}</button></p>;
  return (
    <div className={flow ? "flow-account" : undefined}>
      {success && !flow ? companion ? <p className="authorization-feedback" role="status">{success}</p> : <SuccessToast message={success} onDismiss={() => setSuccess('')} /> : null}
      <section className={flow ? "flow-account-content" : "dialog"} aria-labelledby="account-title">
        {/* Companion 的详细说明暂时隐藏，管理器原有弹窗保持显示。 */}
        {!companion && <div className="dialog-head">
          <div><h2 id="account-title">{session ? '修改密码' : companion ? authMode === 'login' ? '登录到 Companion' : '创建账号' : authMode === 'login' ? '登录' : '注册'}</h2><p>{session ? '修改当前 WindowStash 账号的登录密码。' : companion ? authMode === 'login' ? '使用 WindowStash 账号登录，继续桌面端授权。' : '创建账号后，继续登录 Companion。' : authMode === 'login' ? '登录后可在其他设备使用已保存的窗口。' : '创建用于 WindowStash 同步的账号。'}</p></div>
          <button className="close-button" onClick={onClose} aria-label="关闭"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg></button>
        </div>}
        {session ? (
          <div className="account-settings">
            <div className="account-email"><span>邮箱</span><strong>{session.user.email}</strong></div>
            <form className="password-form" onSubmit={(event) => { event.preventDefault(); void savePassword(); }}>
              <PasswordField label="当前密码" value={currentPassword} onChange={(value) => { setCurrentPassword(value); setPasswordState('idle'); setMessage(''); }} autoComplete="current-password" disabled={passwordState === 'saving'} />
              <PasswordField label="新密码" value={newPassword} onChange={(value) => { setNewPassword(value); setPasswordState('idle'); setMessage(''); }} autoComplete="new-password" disabled={passwordState === 'saving'} />
              <div className="password-requirements">
                <strong>密码要求</strong>
                <ul>{PASSWORD_REQUIREMENTS.map(({ label, test }) => { const met = test(newPassword); return <li className={met ? 'met' : ''} key={label}><span>{met ? '✓' : '○'}</span>{label}</li>; })}</ul>
              </div>
              <PasswordField label="确认新密码" value={confirmPassword} onChange={(value) => { setConfirmPassword(value); setPasswordState('idle'); setMessage(''); }} autoComplete="new-password" disabled={passwordState === 'saving'} />
              <button className="button button-primary" type="submit" disabled={passwordState === 'saving' || !newPasswordRequirementsMet}>{passwordState === 'saving' ? '正在修改…' : '修改密码'}</button>
            </form>
          </div>
        ) : (
          <form id={formId} className="auth-form" noValidate onSubmit={(event) => { event.preventDefault(); void auth(); }}>
            {flow && <div className="account-heading config-guide"><h3 id="account-title">{authMode === 'login' ? '登录' : '注册'}</h3>{accountSwitch}</div>}
            <label className="field"><span className={companion && !flow ? 'sr-only' : undefined}>邮箱</span>{companion ? <EmailInput value={email} onChange={setEmail} /> : <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" />}</label>
            <label className="field"><span className={companion && !flow ? 'sr-only' : undefined}>密码</span><VisibilityToggleInput placeholder={companion ? '输入密码' : undefined} value={password} onChange={setPassword} autoComplete={authMode === 'login' ? 'current-password' : 'new-password'} /></label>
            {authMode === 'register' ? <>
              <label className="field"><span className={companion && !flow ? 'sr-only' : undefined}>确认密码</span><VisibilityToggleInput placeholder={companion ? '再次输入密码' : undefined} value={registrationConfirmPassword} onChange={setRegistrationConfirmPassword} autoComplete="new-password" /></label>
              <div className="password-requirements"><strong>密码需要：</strong><ul>{PASSWORD_REQUIREMENTS.map(({ label, test }) => { const met = test(password); return <li className={met ? 'met' : ''} key={label}><span>{met ? '✓' : '○'}</span>{label}</li>; })}</ul></div>
            </> : null}
            {!flow ? <button className="button button-primary" aria-busy={companion ? busy : undefined} disabled={busy || !email || !password || (authMode === 'register' && !registrationConfirmPassword)}>{busy ? authMode === 'login' ? '正在登录…' : '正在注册…' : authMode === 'login' ? '登录' : '注册'}</button> : null}
            {!flow && accountSwitch}
          </form>
        )}
        {!flow && message ? <p className="dialog-message" role="alert">{message}</p> : null}
        {flow ? <FlowFooter>
          {message ? <p className="config-message" role="alert">{message}</p> : null}
          {success ? <p className="config-feedback" role="status">{success}</p> : null}
          <div className="config-footer-actions">
            <button className="button" disabled={busy} onClick={onPrevious}>上一步 · 连接 Supabase</button>
            <button className="button button-primary" type="submit" form={formId} aria-busy={busy} disabled={busy || !email || !password || (authMode === 'register' && !registrationConfirmPassword)}>{busy ? authMode === 'login' ? '正在登录…' : '正在注册…' : authMode === 'login' ? '登录' : '注册'}</button>
          </div>
        </FlowFooter> : null}
      </section>
    </div>
  );
}


function WorkspaceRow({ record, recoveryMode, onRefresh, onDeleted }: { record: WorkspaceLocalRecord; recoveryMode: boolean; onRefresh: () => Promise<unknown>; onDeleted: (name: string) => void }) {
  const { content } = record;
  const [busy, setBusy] = React.useState<'open' | 'update' | null>(null);
  const [overviewOpen, setOverviewOpen] = React.useState(false);
  const [menuOpen, setMenuOpen] = React.useState(false);
  const [editing, setEditing] = React.useState(false);
  const [draftName, setDraftName] = React.useState(content.name);
  const [error, setError] = React.useState('');
  const deleteDialog = React.useRef<HTMLDialogElement>(null);
  const menuButton = React.useRef<HTMLButtonElement>(null);
  const deleteTitle = React.useId();

  async function run(task: () => Promise<void>, action: 'open' | 'update' = 'update') {
    setBusy(action);
    setMenuOpen(false);
    setError('');
    try {
      await requireManagerAccess(record);
      await task();
      await onRefresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作失败，请重试');
    } finally {
      setBusy(null);
    }
  }

  function saveName() {
    const name = draftName.trim();
    if (!name || name === content.name) return setEditing(false);
    void run(async () => {
      await updateWorkspace(content.id, { name }, record.accountStorageKey);
      setEditing(false);
    });
  }

  function remove() {
    if (busy) return;
    setMenuOpen(false);
    deleteDialog.current?.showModal();
  }

  function confirmDelete() {
    if (!deleteDialog.current?.open || busy) return;
    deleteDialog.current.close();
    void run(async () => {
      await deleteWorkspace(content.id, record.accountStorageKey);
      onDeleted(content.name);
    });
  }

  const archived = content.status === 'archived';
  const openMessage = recoveryMode
    ? { type: 'RESTORE_SAVED_WORKSPACE' as const, workspaceId: content.id, accountStorageKey: record.accountStorageKey }
    : { type: 'OPEN_OR_FOCUS_WORKSPACE' as const, workspaceId: content.id, accountStorageKey: record.accountStorageKey };
  return (
    <article className="workspace-row">
      <div className="workspace-row-main">
        <div className="workspace-leading">
          <WorkspaceMark workspaceId={content.id} />
          <div className="workspace-copy">
            {editing ? (
              <input
                className="rename-input"
                autoFocus
                value={draftName}
                onChange={(event) => setDraftName(event.target.value)}
                onBlur={saveName}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') saveName();
                  if (event.key === 'Escape') { setDraftName(content.name); setEditing(false); }
                }}
                aria-label="Workspace 名称"
              />
            ) : <button className="workspace-name" disabled={Boolean(busy)} onClick={() => setEditing(true)} title="点击重命名">{content.name}</button>}
            <p className="workspace-meta">{content.tabs.length} 个标签页 · {formatSavedAt(content.updatedAt)} 保存{record.sync.syncStatus !== 'synced' && <SyncBadge status={record.sync.syncStatus} />}</p>
            {error && <span className="row-error" role="alert">{error}</span>}
          </div>
        </div>
        <div className="workspace-actions">
          <button className="overview-button" onClick={() => setOverviewOpen(true)}>查看标签页</button>
          <button className="open-button" disabled={Boolean(busy)} onClick={() => void run(() => browser.runtime.sendMessage(openMessage).then(() => undefined), 'open')}>{busy === 'open' ? '正在恢复…' : recoveryMode ? '从保存版本恢复' : '打开'}</button>
          <div className="more-wrap" onBlur={event => {
            if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setMenuOpen(false);
          }} onKeyDown={event => {
            if (event.key === 'Escape') { setMenuOpen(false); menuButton.current?.focus(); }
          }}>
            <button ref={menuButton} className="more-button" aria-label={`更多操作：${content.name}`} aria-expanded={menuOpen} onClick={() => setMenuOpen((value) => !value)}>•••</button>
            {menuOpen && <div className="more-menu">
              <button onClick={() => void run(() => updateWorkspace(content.id, { status: archived ? 'active' : 'archived' }, record.accountStorageKey))}>{archived ? '取消归档' : '归档'}</button>
              <span />
              <button className="delete-action" onClick={remove}>删除</button>
            </div>}
          </div>
        </div>
      </div>
      {overviewOpen && <TabOverview record={record} onClose={() => setOverviewOpen(false)} />}
      <dialog ref={deleteDialog} className="dialog delete-dialog" aria-labelledby={deleteTitle} aria-describedby={`${deleteTitle}-description`} onClose={() => menuButton.current?.focus()}>
        <div className="dialog-head"><div><h2 id={deleteTitle}>删除工作区？</h2><p id={`${deleteTitle}-description`}>确定删除“{content.name}”？此操作无法撤销。</p></div></div>
        <div className="delete-dialog-actions">
          <button className="button" autoFocus onClick={() => deleteDialog.current?.close()}>取消</button>
          <button className="button button-primary" onClick={confirmDelete}>删除工作区</button>
        </div>
      </dialog>
    </article>
  );
}

function SyncIssues({ records, onRefresh, onClose }: { records: WorkspaceLocalRecord[]; onRefresh: () => Promise<unknown>; onClose: () => void }) {
  const [busyId, setBusyId] = React.useState<string | null>(null);

  async function resolve(id: string, choice: 'local' | 'cloud') {
    setBusyId(id);
    try {
      await requireManagerAccess(records.find(({ content }) => content.id === id));
      await syncEngine.resolveConflict(id, choice);
      await onRefresh();
      if (records.length === 1) onClose();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="sync-issues" aria-label="同步问题处理">
      <div className="sync-issues-head"><div><h2>需要处理的工作区</h2><p>选择要保留的内容。</p></div><button onClick={onClose}>关闭</button></div>
      {records.map(({ content }) => <div className="sync-issue-row" key={content.id}><strong>{content.name}</strong><div><button className="button" disabled={busyId === content.id} onClick={() => void resolve(content.id, 'local')}>保留本机内容</button><button className="button button-primary" disabled={busyId === content.id} onClick={() => void resolve(content.id, 'cloud')}>保留云端内容</button></div></div>)}
    </section>
  );
}

function Dashboard({ session, config, recoveryMode, onAuthChanged, onSignedOut }: { session: Session; config: SupabaseConfig; recoveryMode: boolean; onAuthChanged: () => Promise<void>; onSignedOut: () => void }) {
  const [records, setRecords] = React.useState<WorkspaceLocalRecord[]>([]);
  const [filter, setFilter] = React.useState<Filter>('all');
  const [query, setQuery] = React.useState('');
  const [accountOpen, setAccountOpen] = React.useState(false);
  const [configOpen, setConfigOpen] = React.useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = React.useState(false);
  const [issuesOpen, setIssuesOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [legacy, setLegacy] = React.useState({ workspaces: 0, tombstones: 0 });
  const [legacyError, setLegacyError] = React.useState('');
  const [manualSyncState, setManualSyncState] = React.useState<ManualSyncState>('idle');
  const [deleted, setDeleted] = React.useState<{ name: string; key: number } | null>(null);
  const refreshRevision = React.useRef(0);

  const refresh = React.useCallback(async () => {
    const revision = ++refreshRevision.current;
    if ((await authService.session())?.user.id !== session.user.id) {
      await onAuthChanged();
      return { records: [], session: null };
    }
    const [nextRecords, nextLegacy] = await Promise.all([workspaceRepository.list(), legacyDataSummary()]);
    if (revision !== refreshRevision.current) return { records: [], session: null };
    setLegacy(nextLegacy);
    setRecords(nextRecords);
    setLoading(false);
    return { records: nextRecords, session };
  }, [session.user.id, onAuthChanged]);

  React.useEffect(() => {
    void refresh();
    void browser.runtime.sendMessage({ type: 'SYNC_ALL' });
    const listener = (changes: Record<string, unknown>) => {
      if (Object.keys(changes).some((key) => key.startsWith('workspaces:') || key.startsWith('deleteTombstones:') || key.startsWith('windowstash-unowned-'))) void refresh();
    };
    browser.storage.onChanged.addListener(listener);
    return () => {
      refreshRevision.current++;
      browser.storage.onChanged.removeListener(listener);
    };
  }, [refresh]);

  const normalRecords = records.filter(({ content }) => content.status !== 'archived');
  const archivedRecords = records.filter(({ content }) => content.status === 'archived');
  const conflicts = records.filter(({ sync }) => sync.syncStatus === 'conflict');
  const unsyncedRecords = records.filter(({ sync }) => sync.syncStatus === 'pending' || sync.syncStatus === 'failed');
  const baseRecords = filter === 'archived' ? archivedRecords : normalRecords;
  const filtered = baseRecords.filter(({ content }) => content.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));

  async function restoreLegacy() {
    if (!window.confirm(`请确认这份旧版数据属于当前 Supabase 项目 ${config.url} 的当前账号 ${session.user.email ?? session.user.id}。恢复后，未同步内容和删除记录将按正常规则同步；已有记录与旧副本都会保留。若不是原账号，请取消并切回原账号。`)) return;
    try {
      await requireManagerAccess();
      await selectDataAccount(config.url, session.user.id, true);
      setLegacyError('');
      await refresh();
    } catch (error) { setLegacyError(error instanceof Error ? error.message : '暂时无法恢复旧版数据'); }
  }

  async function authChanged() {
    const next = await refresh();
    if (next.session) {
      await syncEngine.syncAll();
      await refresh();
    }
  }

  async function syncNow() {
    if (manualSyncState === 'syncing') return;
    if (!session) {
      setAccountOpen(true);
      return;
    }
    setManualSyncState('syncing');
    try {
      await syncEngine.syncAll();
      const next = await refresh();
      const remaining = next.records.filter(({ sync }) => sync.syncStatus === 'pending' || sync.syncStatus === 'failed');
      if (remaining.length > 0) {
        setManualSyncState('failed');
        return;
      }
      setManualSyncState('success');
    } catch {
      setManualSyncState('failed');
      await refresh();
    }
  }

  async function logout() {
    setAccountMenuOpen(false);
    try { await authService.signOut(); onSignedOut(); } finally { await onAuthChanged(); }
  }

  const unsyncedMessage = unsyncedRecords.length > 1 || manualSyncState === 'failed'
    ? `${unsyncedRecords.length} 个工作区暂未同步，数据已保存在本机。`
    : '云端暂未同步，数据已保存在本机。';

  return (
    <PageShell manager actions={
      <div className="header-actions">
        <button className="header-sync-button" onClick={() => setConfigOpen(true)}>
          <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.65"><ellipse cx="12" cy="5.5" rx="8" ry="3.5"/><path d="M4 5.5v13a8 3.5 0 0 0 16 0v-13M4 12a8 3.5 0 0 0 16 0"/></svg>
          数据存储</button>
        <div className="account-wrap" onKeyDown={event => {
          if (event.key === 'Escape') { setAccountMenuOpen(false); event.currentTarget.querySelector('button')?.focus(); }
        }} onBlur={(event) => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setAccountMenuOpen(false); }}>
          <button className="account-button" aria-haspopup={session ? 'menu' : undefined} aria-expanded={session ? accountMenuOpen : undefined} onClick={() => session ? setAccountMenuOpen((open) => !open) : setAccountOpen(true)}><span className="avatar">{session?.user.email?.[0]?.toUpperCase() ?? '?'}</span><span title={session?.user.email}>{session?.user.email ?? '登录'}</span><svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="m6 9 6 6 6-6" /></svg></button>
          {session && accountMenuOpen && <div className="account-menu" role="menu">
            <ShortcutSettings onOpened={() => setAccountMenuOpen(false)} />
            <button role="menuitem" onClick={event => { event.currentTarget.closest('.account-wrap')?.querySelector('button')?.focus(); setAccountMenuOpen(false); setAccountOpen(true); }}>修改密码</button>
            <button role="menuitem" onClick={() => { setAccountMenuOpen(false); void browser.tabs.create({ url: browser.runtime.getURL('/diagnostics.html') }); }}>诊断与反馈</button>
            <button role="menuitem" onClick={() => void logout()}>退出登录</button>
          </div>}
        </div>
      </div>
    }>
      <main className="dashboard">
        <header className="dashboard-heading">
          <h1>工作区</h1>
          <label className="search-wrap"><span aria-hidden="true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 4.5 4.5" /></svg></span><span className="sr-only">搜索工作区</span><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索工作区" /></label>
          <button className="header-sync-button" disabled={manualSyncState === 'syncing'} onClick={() => void syncNow()}>
            <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d="M20 4v6h-6M4 20v-6h6M4 10a8.2 8.2 0 0 1 15.9-1M20 14a8.2 8.2 0 0 1-15.9 1"/></svg>
            {manualSyncState === 'syncing' ? '正在同步…' : manualSyncState === 'failed' ? '重试同步' : '立即同步'}
          </button>
        </header>

        {recoveryMode && <div className="notices"><div className="quiet-notice"><span aria-hidden="true">↗</span><p>选择一个已保存工作区恢复到新窗口；当前异常窗口会保留。</p></div></div>}

        {(legacy.workspaces > 0 || legacy.tombstones > 0) && <div className="notices"><div className="quiet-notice"><p>旧版数据仍保留：{legacy.workspaces} 个工作区、{legacy.tombstones} 条待同步删除记录。无法自动确认归属，请先登录原项目的原账号，再恢复。</p><button className="notice-button" onClick={() => void restoreLegacy()}>恢复旧版数据</button></div>{legacyError && <p role="alert">{legacyError}</p>}</div>}

        {(unsyncedRecords.length > 0 || conflicts.length > 0) && <div className="notices" aria-live="polite">
          {unsyncedRecords.length > 0 && <div className="quiet-notice sync-notice">
            <span aria-hidden="true">↗</span>
            <p>{session ? unsyncedMessage : '云端同步需要登录'}</p>
            {!session && <button className="notice-button" onClick={() => setAccountOpen(true)}>登录</button>}
          </div>}
          {conflicts.length > 0 && <button className="quiet-notice notice-action" onClick={() => setIssuesOpen(true)}><span aria-hidden="true">•</span><p>有 {conflicts.length} 个工作区需要处理同步问题</p><strong>处理</strong></button>}
        </div>}

        {issuesOpen && <SyncIssues records={conflicts} onRefresh={refresh} onClose={() => setIssuesOpen(false)} />}

        <nav className="filterbar" aria-label="工作区筛选">
          <button aria-pressed={filter === 'all'} className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}>全部 <span>{normalRecords.length}</span></button>
          <button aria-pressed={filter === 'archived'} className={filter === 'archived' ? 'active' : ''} onClick={() => setFilter('archived')}>已归档 <span>{archivedRecords.length}</span></button>
        </nav>

        <section className="workspace-list" aria-live="polite">
          {loading ? <div className="loading-list">{[0, 1, 2].map((item) => <div key={item}><span /><p /><button /></div>)}</div> : filtered.length ? filtered.map((record) => <WorkspaceRow key={record.content.id} record={record} recoveryMode={recoveryMode} onRefresh={refresh} onDeleted={(name) => setDeleted((previous) => ({ name, key: (previous?.key ?? 0) + 1 }))} />) : <div className="empty-state"><WorkspaceMark /><h2>{query ? '没有找到工作区' : filter === 'archived' ? '没有已归档的工作区' : '还没有工作区'}</h2><p>{query ? '试试其他名称。' : filter === 'archived' ? '归档的工作区会显示在这里。' : '点击 Chrome 工具栏里的 WindowStash，选择「保存当前状态」。'}</p></div>}
        </section>
      </main>
      {deleted ? <SuccessToast key={deleted.key} message={`「${deleted.name}」已删除`} onDismiss={() => setDeleted(null)} /> : manualSyncState === 'success' ? <SuccessToast message="已同步到云端" onDismiss={() => setManualSyncState('idle')} /> : null}
      {configOpen && <Modal title="数据存储" onClose={() => setConfigOpen(false)}>
        <SupabaseConfigForm settings initialConfig={config} onCancel={() => setConfigOpen(false)} onSaved={() => { setConfigOpen(false); void onAuthChanged(); }} />
      </Modal>}
      {accountOpen && <Modal title="修改密码" onClose={() => setAccountOpen(false)}>
        <AccountDialog session={session} onClose={() => setAccountOpen(false)} onChanged={authChanged} />
      </Modal>}
    </PageShell>
  );
}

export function OptionsRoot() {
  const navigation = useSetupNavigation();
  const { access, checking, message, refresh } = useVerifiedAccess();
  const [authNotice, setAuthNotice] = React.useState('');
  const recoveryMode = new URLSearchParams(window.location.search).get('recover') === '1';
  const notice = authNotice ? <SuccessToast key={authNotice} message={authNotice} onDismiss={() => setAuthNotice('')} /> : null;
  if (!access) return <><PageShell><section className="supabase-config setup setup-check" role="status"><span>正在检查登录状态…</span></section></PageShell>{notice}</>;
  const { config, session } = access;
  if (!config || !session || navigation.editing) return <><SetupFlow config={config} navigation={navigation}
    login={(previous, onBusyChange) => <AccountDialog companion flow onPrevious={previous} onBusyChange={onBusyChange} session={null} onClose={() => {}} onChanged={refresh} onSignedIn={() => setAuthNotice('登录成功')} />} onSaved={refresh} message={message} />{notice}</>;
  return <><div inert={checking}><Dashboard key={`${config.url}\n${config.publishableKey}\n${session.user.id}`} session={session} config={config} recoveryMode={recoveryMode} onAuthChanged={refresh} onSignedOut={() => setAuthNotice('已退出登录')} /></div>{notice}</>;
}

const authorizationPage = new URLSearchParams(window.location.search).has('companionLogin') || window.location.pathname?.endsWith('/authorize.html');
if (authorizationPage) document.body.classList.add('authorization-page');
ReactDOM.createRoot(document.getElementById('root')!).render(authorizationPage
  ? <CompanionLogin login={(refresh, previous, onBusyChange) => <AccountDialog companion flow onPrevious={previous} onBusyChange={onBusyChange} session={null} onClose={() => void refresh()} onChanged={refresh} />} />
  : <React.StrictMode><OptionsRoot /></React.StrictMode>);

initializeDiagnostics();
if (!authorizationPage) void registerQuickSavePage().catch(error => console.error('WindowStash 管理页快捷保存初始化失败', error));
