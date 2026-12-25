import { currentAccess } from '../lib/access.js';
import { dbPost } from '../lib/api.js';
import { clearAllData } from '../lib/hooks.js';
import { confirmDialog } from '../ui/confirm.js';

/** この端末に残した数字・出納帳の控えを消す（ログアウト・ログイン切れの時） */
export function clearDevice() {
  clearAllData();
  try { localStorage.removeItem('sise_cashbook_cache'); } catch (_) { /* noop */ }
}

/** 管理者のログアウト。スタッフURL・ログインの要らない環境では null */
export function adminLogout(adminSession) {
  if (currentAccess || !adminSession || !adminSession.authenticated) return null;
  return async () => {
    const ok = await confirmDialog({ title: 'ログアウト', message: '管理者としてログアウトしますか？', confirmLabel: 'ログアウト', variant: 'danger' });
    if (!ok) return;
    await dbPost('auth', { action: 'logout' });
    clearDevice();
    window.location.reload();
  };
}
