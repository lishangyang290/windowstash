export interface SupabaseConfig {
  url: string;
  publishableKey: string;
}

export const DATABASE_NOT_INITIALIZED = 'WindowStash 数据库尚未初始化，请查看开始使用.html';
export const CONNECTION_FAILED = '无法连接到 Supabase，请检查地址和 Key';

export const accountOwner = (url: string, userId: string) => JSON.stringify([new URL(url).href.replace(/\/+$/, ''), userId]);

export function configKey(config: SupabaseConfig): string {
  return `${config.url}\n${config.publishableKey}`;
}

function isServiceRoleKey(key: string): boolean {
  if (key.startsWith('sb_secret_')) return true;
  try {
    const payload = key.split('.')[1];
    if (!payload) return false;
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='))).role === 'service_role';
  } catch {
    return false;
  }
}

export function normalizeSupabaseConfig(value: SupabaseConfig): SupabaseConfig {
  const url = value.url.trim().replace(/\/+$/, '');
  const publishableKey = value.publishableKey.trim();
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('请输入有效的 http/https Project URL');
  }
  if (!url || !['http:', 'https:'].includes(parsed.protocol)) throw new Error('请输入有效的 http/https Project URL');
  if (!publishableKey) throw new Error('请输入 Publishable Key');
  if (isServiceRoleKey(publishableKey)) throw new Error('请使用 Publishable Key，不要使用 service_role key');
  return { url, publishableKey };
}

export function isSchemaMissingError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const value = error as { code?: string; message?: string };
  return ['42P01', 'PGRST205'].includes(value.code ?? '')
    || /(?:relation|table).*workspaces.*(?:does not exist|schema cache)/i.test(value.message ?? '');
}

export function friendlySupabaseError(error: unknown): unknown {
  return isSchemaMissingError(error) ? new Error(DATABASE_NOT_INITIALIZED) : error;
}
