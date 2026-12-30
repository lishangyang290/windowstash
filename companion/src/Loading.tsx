import { LogoMark } from './icons';

export function WorkspaceSkeleton() {
  return <div className="skeleton-rows" aria-hidden="true">
    {[52, 36, 45, 58, 40].map(width => <div key={width} className="workspace-row">
      <i className="placeholder" />
      <span><i className="placeholder" style={{ width: width + '%' }} /><i className="placeholder" /></span>
    </div>)}
  </div>;
}

export function Loading({ compact = false }: { compact?: boolean }) {
  return <main className={compact ? 'compact-loading' : 'popover-shell'} role="status" aria-label="正在加载 WindowStash">
    <header className="launcher-header" aria-hidden="true">
      <div className="brand"><LogoMark /><span>WindowStash</span></div>
      {!compact && <div className="search-field placeholder" />}
    </header>
    {!compact && <>
      <section className="workspace-section" aria-hidden="true">
        <div className="section-title"><i className="placeholder" /></div>
        <WorkspaceSkeleton />
      </section>
      <div className="utility-bar" aria-hidden="true"><i className="placeholder" /><i className="placeholder" /><i className="placeholder" /></div>
    </>}
  </main>;
}
