import React from 'react';

export function FlowFooter({ children, inline = false }: { children: React.ReactNode; inline?: boolean }) {
  return <footer className={`config-footer${inline ? '' : ' flow-footer'}`} aria-label="当前步骤操作">{children}</footer>;
}
