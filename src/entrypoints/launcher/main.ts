import { browser } from 'wxt/browser';

const status = document.getElementById('status');
const workspaceId = new URLSearchParams(location.search).get('workspaceId');


async function launch() {
  if (!workspaceId) throw new Error('Missing workspace');
  await browser.runtime.sendMessage({ type: 'OPEN_OR_FOCUS_WORKSPACE', workspaceId });
  const current = await browser.tabs.getCurrent();
  if (current?.id != null) await browser.tabs.remove(current.id);
}

void launch().catch(() => {
  if (status) status.textContent = '无法打开工作区';
  const manager = document.querySelector('button')!;
  manager.hidden = false;
  manager.onclick = () => location.replace(browser.runtime.getURL('/options.html'));
});
