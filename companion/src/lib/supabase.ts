import { currentBrowserGrant, browserAccessToken, grantIdentity } from './browserAuth';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { cache } from './cache';
import { configKey, CONNECTION_FAILED, friendlySupabaseError, normalizeSupabaseConfig, type SupabaseConfig } from '../../../shared/supabaseConfig';

export { CONNECTION_FAILED, DATABASE_NOT_INITIALIZED, friendlySupabaseError, isSchemaMissingError, normalizeSupabaseConfig } from '../../../shared/supabaseConfig';

let client: SupabaseClient | null = null;
let clientConfig = '';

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

export function getStoredSupabaseConfig(): SupabaseConfig | null {
  try {
    const config = cache.supabaseConfig();
    return config ? normalizeSupabaseConfig(config) : null;
  } catch {
    return null;
  }
}

export function resolveSupabaseConfig(): SupabaseConfig | null {
  return getStoredSupabaseConfig();
}

export const getSupabaseConfig = resolveSupabaseConfig;

export async function testSupabaseConnection(value: SupabaseConfig): Promise<boolean> {
  try {
    const config = normalizeSupabaseConfig(value);
    const response = await fetch(new URL('/auth/v1/settings', `${config.url}/`), {
      headers: { apikey: config.publishableKey },
    });
    return response.ok;
  } catch {
    return false;
  }
}

function clearAuthStorage() {
  for (let index = localStorage.length - 1; index >= 0; index -= 1) {
    const key = localStorage.key(index);
    if (key?.startsWith('sb-') && key.includes('-auth-token')) localStorage.removeItem(key);
  }
}

export async function saveSupabaseConfig(value: SupabaseConfig): Promise<SupabaseConfig> {
  const config = normalizeSupabaseConfig(value);
  if (!(await testSupabaseConnection(config))) throw new Error(CONNECTION_FAILED);
  const previous = getSupabaseConfig();
  if (!previous || configKey(previous) !== configKey(config)) {
    cache.scope('signed-out');
    try {
      await client?.auth.signOut({ scope: 'local' });
    } finally {
      clearAuthStorage();
      client = null;
      clientConfig = '';
    }
  }
  cache.saveSupabaseConfig(config);
  return config;
}

export function getSupabaseClient(): SupabaseClient | null {
  const grant = currentBrowserGrant();
  if (grant) {
    const identity = grantIdentity(grant);
    if (client && clientConfig === identity) return client;
    client = createClient(grant.config.url, grant.config.publishable_key, {
      accessToken: () => browserAccessToken(identity),
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    clientConfig = identity;
    return client;
  }
  const config = getSupabaseConfig();
  if (!config) {
    client = null;
    clientConfig = '';
    return null;
  }
  const key = configKey(config);
  if (client && clientConfig === key) return client;
  client = createClient(config.url, config.publishableKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  });
  clientConfig = key;
  return client;
}

export function getAccountClient(config: SupabaseConfig, accessToken: string): SupabaseClient {
  return createClient(config.url, config.publishableKey, {
    accessToken: async () => accessToken,
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

export async function verifyWorkspaceSchema(client: SupabaseClient): Promise<void> {
  const { error } = await client.from('workspaces').select('id').limit(1);
  if (error) throw friendlySupabaseError(error);
}
