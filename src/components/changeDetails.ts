import type { TabChangeKind } from '@/features/workspaces/tabDiff';

export const changeLabels = { added: '新增', removed: '移除', updated: '更新' };
export const changeKinds = Object.keys(changeLabels) as TabChangeKind[];
