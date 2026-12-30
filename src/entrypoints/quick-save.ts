import { browser } from 'wxt/browser';
import { showQuickSaveDialog } from '@/components/quickSaveDialog';

export default defineUnlistedScript(() => showQuickSaveDialog(message => browser.runtime.sendMessage(message)));
