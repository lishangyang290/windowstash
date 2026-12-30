export interface WorkspaceSummary {
  id: string;
  name: string;
  tabCount: number;
  updatedAt: string;
}

export type { SupabaseConfig } from '../../shared/supabaseConfig';
export type View = 'launcher' | 'settings';
