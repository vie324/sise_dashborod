import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icon.jsx';
import { Button, cx } from './primitives.jsx';
import { useFocusTrap, useOverlay } from './overlay.js';
import { answerConfirm, confirmDialog, currentConfirm, subscribeConfirm } from './confirm.js';

export { confirmDialog };

// ============================================================
// トースト通知: showToast('保存しました', 'success')
//   取り消せる操作: showToast('記録を削除しました', 'success', { duration: 8000, action: { label: '元に戻す', onClick } })
// ============================================================
let toasts = [];
const toastListeners = new Set();
const emitToasts = () => toastListeners.forEach((fn) => fn([...toasts]));

/**
 * @param {string} message
 * @param {'info'|'success'|'warning'|'error'} [type]
 * @param {number|{ duration?:number, action?:{ label:string, onClick:() => void } }} [opts] 数だけなら表示する時間（ミリ秒）
 */
export function showToast(message, type = 'info', opts = {}) {
  const { duration, action = null } = typeof opts === 'number' ? { duration: opts } : opts;
  const id = Date.now() + Math.random();
  // エラーと押せるものは、読んで押すまでの時間を長めにとる
  const ms = duration || (action ? 7000 : type === 'error' ? 5200 : 3200);
  // 「保存しました」などが続いた時は、新しいものだけを残す（押せるもの・エラーは残す）
  const rest = type === 'success' ? toasts.filter((t) => t.type !== 'success' || t.action) : toasts;
  toasts = [...rest, { id, message: String(message || ''), type, action }].slice(-4);
  emitToasts();
  setTimeout(() => dismissToast(id), ms);
  return id;
}

export function dismissToast(id) {
  if (!toasts.some((t) => t.id === id)) return;
  toasts = toasts.filter((t) => t.id !== id);
  emitToasts();
}

export const TOAST_STYLE = {
  success: { icon: 'circle-check', cls: 'text-[#0f7a14] dark:text-[#5fd36a]' },
  error: { icon: 'circle-alert', cls: 'text-[#c43434] dark:text-[#f08a8a]' },
  warning: { icon: 'triangle-alert', cls: 'text-[#b07a00] dark:text-[#f6c75a]' },
  info: { icon: 'info', cls: 'text-brand-600 dark:text-brand-300' },
};

export function Toaster() {
  const [list, setList] = useState(toasts);
  useEffect(() => {
    toastListeners.add(setList);
    return () => toastListeners.delete(setList);
  }, []);
  return createPortal(
    <div className="toaster no-print pointer-events-none fixed inset-x-0 z-[70] flex flex-col items-center gap-2 px-4" aria-live="polite">
      {list.map((t) => {
        const s = TOAST_STYLE[t.type] || TOAST_STYLE.info;
        return (
          <div key={t.id} role={t.type === 'error' ? 'alert' : undefined}
            className="pointer-events-auto flex max-w-md animate-rise-in items-start gap-2.5 rounded-xl border border-line bg-surface px-3.5 py-2.5 text-[13px] font-medium text-ink shadow-pop">
            <Icon name={s.icon} size={17} className={cx('mt-px', s.cls)} />
            <span className="min-w-0 flex-1 leading-relaxed">{t.message}</span>
            {t.action ? (
              <button type="button" onClick={() => { dismissToast(t.id); t.action.onClick(); }}
                className="-my-1 shrink-0 rounded-lg px-2.5 py-1.5 text-[13px] font-bold text-brand-700 hover:bg-brand-50 dark:text-brand-200 dark:hover:bg-brand-500/15">
                {t.action.label}
              </button>
            ) : null}
            <button type="button" className="-mr-1 rounded p-0.5 text-muted hover:text-ink" onClick={() => dismissToast(t.id)} aria-label="閉じる">
              <Icon name="x" size={14} />
            </button>
          </div>
        );
      })}
    </div>,
    document.body,
  );
}

// ============================================================
// 確認ダイアログ（呼ぶのは ui/confirm.js の confirmDialog）
// ============================================================
export function ConfirmHost() {
  const [state, setState] = useState(currentConfirm);
  const panelRef = useRef(null);
  useEffect(() => subscribeConfirm(setState), []);
  useOverlay(!!state, () => answerConfirm(false));
  useFocusTrap(!!state, panelRef);
  if (!state) return null;
  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4" role="alertdialog" aria-modal="true" aria-label={state.title}>
      <div className="absolute inset-0 animate-fade-in bg-black/40" onClick={() => answerConfirm(false)} />
      <div ref={panelRef} className="relative w-full max-w-sm animate-rise-in rounded-2xl bg-surface p-5 shadow-pop">
        <h2 className="text-[15px] font-bold text-ink">{state.title}</h2>
        {state.message ? <p className="mt-2 max-h-[50vh] overflow-y-auto whitespace-pre-line text-[13px] leading-relaxed text-ink-2">{state.message}</p> : null}
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => answerConfirm(false)}>{state.cancelLabel}</Button>
          <Button variant={state.variant === 'danger' ? 'danger' : 'primary'} onClick={() => answerConfirm(true)} data-autofocus>
            {state.confirmLabel}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
