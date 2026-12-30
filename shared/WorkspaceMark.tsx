import { useId } from 'react';

const colors = ['#5269b2', '#237e79', '#b56a38', '#815eb1', '#3379a6', '#ad536b'];

export function WorkspaceMark({ workspaceId = '' }: { workspaceId?: string }) {
  const gradient = useId();
  const index = [...workspaceId].reduce((sum, char) => sum + char.charCodeAt(0), 0) % colors.length;
  return <svg className="workspace-mark" viewBox="0 0 56 56" color={workspaceId ? colors[index] : 'var(--ws-ink)'} aria-hidden="true">
    <defs><linearGradient id={gradient} x2="0" y2="1">
      <stop stopColor="currentColor" stopOpacity=".72" />
      <stop offset="1" stopColor="currentColor" />
    </linearGradient></defs>
    <rect x="10" y="9" width="38" height="30" rx="7" transform="rotate(10 29 24)" fill="currentColor" opacity=".25" />
    <rect x="12" y="12" width="38" height="30" rx="7" fill="currentColor" opacity=".52" />
    <g transform="rotate(-6 24 32)">
      <rect x="4" y="16" width="40" height="32" rx="7" fill="white" />
      <rect x="4" y="16" width="40" height="32" rx="7" fill={`url(#${gradient})`} stroke="#fff" strokeWidth="1.6" />
      <path d="M11 23h.1m4.5 0h.1m4.5 0h.1" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
      <rect x="8" y="28" width="32" height="16" rx="3.5" fill="#fff" opacity=".83" />
    </g>
  </svg>;
}
