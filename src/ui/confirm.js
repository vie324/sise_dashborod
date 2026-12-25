// ============================================================
// 確認ダイアログを呼ぶ側: if (await confirmDialog({ title, message })) { ... }
// 画面に出すのは ui/feedback.jsx の ConfirmHost（App に 1つだけ置く）。
// Modal（ui/primitives.jsx）からも呼ぶので、部品に依存しないここに分けている。
// ============================================================

let current = null;
const listeners = new Set();
const emit = () => listeners.forEach((fn) => fn(current));

/**
 * @param {{ title?:string, message?:string, confirmLabel?:string, cancelLabel?:string, variant?:'primary'|'danger' }} opts
 * @returns {Promise<boolean>}
 */
export function confirmDialog({ title = '確認', message = '', confirmLabel = 'OK', cancelLabel = 'キャンセル', variant = 'primary' } = {}) {
  return new Promise((resolve) => {
    // 前の確認が残っていたら「いいえ」で閉じてから出す（答えを待ったままにしない）
    if (current) current.resolve(false);
    current = { title, message, confirmLabel, cancelLabel, variant, resolve };
    emit();
  });
}

export const currentConfirm = () => current;

export function subscribeConfirm(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function answerConfirm(result) {
  const s = current;
  if (!s) return;
  current = null;
  emit();
  s.resolve(result);
}
