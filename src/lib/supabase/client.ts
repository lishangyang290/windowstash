import { hideDataAccount, selectDataAccount } from '@/lib/storage/accountScope';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { browser } from 'wxt/browser';
import { STORAGE_KEYS } from '@/lib/constants';
import { authLink, authLock, LINK_KEY, nativeAuth, NativeAuthError } from '@/lib/companion/auth';
import { measurePopupStage } from '@/lib/popupPerformance';
import { configKey, CONNECTION_FAILED, normalizeSupabaseConfig, type SupabaseConfig } from '../../../shared/supabaseConfig';

export { CONNECTION_FAILED, DATABASE_NOT_INITIALIZED, friendlySupabaseError, isSchemaMissingError, normalizeSupabaseConfig, type SupabaseConfig } from '../../../shared/supabaseConfig';

const SESSION_PREFIX = 'windowstash-auth:';

const extensionStorage = {
  async getItem(key: string): Promise<string | null> {
    if (key.endsWith('-auth-token') && await authLink()) {
      const reply = await nativeAuth('read');
      const projectKey = `sb-${new URL(reply.config.url).hostname.split('.')[0]}-auth-token`;
      return key === projectKey && reply.session ? JSON.stringify(reply.session) : null;
    }
    const result = await browser.storage.local.get(`${SESSION_PREFIX}${key}`);
    return (result[`${SESSION_PREFIX}${key}`] as string | undefined) ?? null;
  },
  async setItem(key: string, value: string): Promise<void> {
    await browser.storage.local.set({ [`${SESSION_PREFIX}${key}`]: value });
  },
  async removeItem(key: string): Promise<void> {
    await browser.storage.local.remove(`${SESSION_PREFIX}${key}`);
  },
};

let client: SupabaseClient | null = null;
let clientConfig = '';

/** Explicit recovery only after the Host confirms that its grant is missing. */
export async function resetMissingCompanionLink(): Promise<void> {
  await authLock(async () => {
    const config = await getSupabaseConfig();
    if (!config || !await authLink()) throw new Error('登录状态已变化，请重试');
    try {
      await nativeAuth('read');
      throw new Error('桌面关联已恢复，请重试');
    } catch (error) {
      if (!(error instanceof NativeAuthError) || error.code !== 'not_linked') throw error;
    }
    if (JSON.stringify(config) !== JSON.stringify(await getSupabaseConfig())) throw new Error('账号配置已变化，请重试');
    await hideDataAccount();
    await client?.auth.stopAutoRefresh();
    const sessionKey = `${SESSION_PREFIX}sb-${new URL(config.url).hostname.split('.')[0]}-auth-token`;
    await browser.storage.local.remove([LINK_KEY, sessionKey]);
    client = null;
    clientConfig = '';
  });
}

export function getDevelopmentSupabaseConfig(): SupabaseConfig | null {
  if (!import.meta.env.DEV) return null;
  try {
    return normalizeSupabaseConfig({
      url: import.meta.env.VITE_SUPABASE_URL ?? '',
      publishableKey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '',
    });
  } catch {
    return null;
  }
}

export async function getStoredSupabaseConfig(): Promise<SupabaseConfig | null> {
  const result = await measurePopupStage('config-storage', () => browser.storage.local.get(STORAGE_KEYS.supabaseConfig));
  try {
    return result[STORAGE_KEYS.supabaseConfig]
      ? normalizeSupabaseConfig(result[STORAGE_KEYS.supabaseConfig] as SupabaseConfig)
      : null;
  } catch {
    return null;
  }
}

export async function resolveSupabaseConfig(): Promise<SupabaseConfig | null> {
  return getStoredSupabaseConfig();
}

export const getSupabaseConfig = resolveSupabaseConfig;

async function ensureHostPermission(config: SupabaseConfig): Promise<boolean> {
  const origins = [`${new URL(config.url).origin}/*`];
  return browser.permissions.request({ origins });
}

export async function testSupabaseConnection(value: SupabaseConfig): Promise<boolean> {
  let config: SupabaseConfig;
  try {
    config = normalizeSupabaseConfig(value);
    if (!(await ensureHostPermission(config))) return false;
    const response = await fetch(new URL('/auth/v1/settings', `${config.url}/`), {
      headers: { apikey: config.publishableKey },
    });
    return response.ok;
  } catch {
    return false;
  }
}

async function clearAuthStorage(): Promise<void> {
  const values = await browser.storage.local.get(null);
  const keys = Object.keys(values).filter((key) => key.startsWith(SESSION_PREFIX));
  if (keys.length) await browser.storage.local.remove(keys);
}

export async function saveSupabaseConfig(value: SupabaseConfig, verifiedConfig?: SupabaseConfig): Promise<SupabaseConfig> {
  const config = normalizeSupabaseConfig(value);
  if ((!verifiedConfig || configKey(normalizeSupabaseConfig(verifiedConfig)) !== configKey(config))
    && !(await testSupabaseConnection(config))) throw new Error(CONNECTION_FAILED);
  const previous = await getSupabaseConfig();
  if (!previous || configKey(previous) !== configKey(config)) {
    // Bind legacy pending data to the previous account before changing projects.
    if (previous) {
      const key = `windowstash-auth:sb-${new URL(previous.url).hostname.split('.')[0]}-auth-token`;
      const stored = await authLink() ? await nativeAuth('read').then((reply) => reply.config.url === previous.url && reply.session ? JSON.stringify(reply.session) : null) : (await browser.storage.local.get(key))[key];
      let userId: string | undefined;
      try { userId = typeof stored === 'string' ? JSON.parse(stored).user?.id as string | undefined : undefined; } catch { /* No usable legacy session. */ }
      if (userId) await selectDataAccount(previous.url, userId, true);
    }
    await hideDataAccount();
    if (await authLink()) await nativeAuth('clear');
    try {
      await client?.auth.signOut({ scope: 'local' });
    } finally {
      await clearAuthStorage();
      client = null;
      clientConfig = '';
    }
  }
  await browser.storage.local.set({ [STORAGE_KEYS.supabaseConfig]: config });
  return config;
}

export async function getSupabaseClient(knownConfig?: SupabaseConfig | null): Promise<SupabaseClient | null> {
  const config = knownConfig === undefined ? await getSupabaseConfig() : knownConfig;
  if (!config) {
    client = null;
    clientConfig = '';
    return null;
  }
  const key = configKey(config);
  if (client && clientConfig === key) return client;
  client = createClient(config.url, config.publishableKey, {
    auth: {
      storage: extensionStorage,
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
    global: { fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/auth/v1/logout?scope=local') && await authLink()) return new Response(null, { status: 204 });
      if (url.includes('/auth/v1/token?grant_type=refresh_token')) {
        if (await authLink()) {
          // The Host serializes rotations. Never hold the browser mutation lock across network I/O.
          const reply = await nativeAuth('refresh');
          if (reply.config.url !== config.url) throw new Error('账号配置已变化，请重试');
          if (!reply.session) return new Response(JSON.stringify({ error: 'invalid_grant', error_description: '账号已退出或授权已撤销' }), { status: 401 });
          return new Response(JSON.stringify(reply.session), { headers: { 'Content-Type': 'application/json' } });
        }
        return authLock(async () => {
          const response = await fetch(input, init);
          if (response.ok) {
            const session = await response.clone().json();
            const key = `windowstash-auth:sb-${new URL(config.url).hostname.split('.')[0]}-auth-token`;
            await browser.storage.local.set({ [key]: JSON.stringify(session) });
          }
          return response;
        });
      }
      return fetch(input, init);
    }) as typeof fetch },
  });
  clientConfig = key;
  return client;
}
