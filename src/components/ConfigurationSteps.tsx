import React from 'react';

export const setupSteps = ['创建项目', '初始化数据库', '连接 Supabase', '注册 / 登录'];

export function ConfigurationSteps({ step, completed, busy = false, quick = false, canLogin = step === 3, onSelect }: {
  step: number; completed: number; busy?: boolean; quick?: boolean; canLogin?: boolean; onSelect: (step: number) => void;
}) {
  const start = quick ? 2 : 0;
  return (
    <nav className="config-steps" aria-label="配置步骤">
      <span className="config-step-count" aria-live="polite">第 {step - start + 1} 步，共 {setupSteps.length - start} 步</span>
      {setupSteps.map((title, index) => index >= start && (
        <button key={title} disabled={(index === 3 && !canLogin) || busy}
          data-state={index === step ? 'current' : index < completed ? 'complete' : 'upcoming'}
          title={index === 3 && !canLogin ? '验证并保存连接后继续' : undefined}
          aria-current={step === index ? 'step' : undefined} onClick={() => onSelect(index)}>
          <span className="config-step-icon" aria-hidden="true" data-number={index - start + 1} />
          {title}
          {index < completed && index !== step && <span className="sr-only">已完成</span>}
        </button>
      ))}
    </nav>
  );
}
