import { useEffect, useRef } from 'react';

// ============================================================
// 重ねて出す画面（モーダル・下から出るシート・確認）の共通の動き
// ------------------------------------------------------------
//   - スマホの「戻る」（画面の端を払う・戻るボタン）で、画面を移らずに、いちばん手前の重なりだけを閉じる
//   - Escape も、いちばん手前だけを閉じる（確認を閉じたら後ろのモーダルまで閉じる、を防ぐ）
//   - 開いている間は、後ろの画面をスクロールさせない
//
// 「戻る」は、開いている間だけ履歴に目印（siseOverlay）を 1つ積んで受け取る。何枚重ねても目印は 1つ。
// 閉じた直後に別の重なりを開く（記帳 → メニュー管理 など）ことがあるので、履歴の操作は少し待ってまとめて行う。
// ============================================================

const stack = []; // { close }  後ろほど手前
let leaving = false; // 目印を外すために history.back() を呼んで、popstate を待っている間
let timer = null;
let installed = false;

const marked = () => !!(window.history.state && window.history.state.siseOverlay);

/** 重なりが開いているか（引っ張って更新 などを止める判断に使う） */
export const hasOverlay = () => stack.length > 0;

function sync() {
  timer = null;
  if (leaving) return;
  if (stack.length && !marked()) {
    window.history.pushState({ ...(window.history.state || {}), siseOverlay: true }, '');
  } else if (!stack.length && marked()) {
    leaving = true;
    window.history.back();
  }
}

function schedule() {
  if (timer == null) timer = setTimeout(sync, 0);
}

function onPopState() {
  if (leaving) {
    leaving = false;
    schedule();
    return;
  }
  if (marked()) {
    // 重なりを閉じた後の目印に「戻る」で着いた（開いたまま別の画面へ移った時）→ もう 1つ戻る
    if (!stack.length) {
      leaving = true;
      window.history.back();
    }
    return;
  }
  if (stack.length) {
    stack[stack.length - 1].close('back');
    // 閉じなかった時（入力の破棄を確かめている・まだ重なりが残っている）は、目印を積み直す
    schedule();
  }
}

function onKeyDown(e) {
  if (e.key !== 'Escape' || !stack.length || e.defaultPrevented) return;
  stack[stack.length - 1].close('escape');
}

function install() {
  if (installed) return;
  installed = true;
  // 重なりを開いたまま再読み込みした時に残った目印を消す
  if (marked()) window.history.replaceState({ ...window.history.state, siseOverlay: undefined }, '');
  window.addEventListener('popstate', onPopState);
  document.addEventListener('keydown', onKeyDown);
}

// 後ろの画面のスクロールを止める（重ねた数だけ数える）
let locks = 0;
let before = null;
function lockScroll() {
  if (locks === 0) {
    const { body, documentElement } = document;
    before = { overflow: body.style.overflow, paddingRight: body.style.paddingRight };
    // スクロールバーが消えた分だけ中身が横へずれないようにする（PC）
    const bar = window.innerWidth - documentElement.clientWidth;
    body.style.overflow = 'hidden';
    if (bar > 0) body.style.paddingRight = `${bar}px`;
  }
  locks += 1;
}
function unlockScroll() {
  locks -= 1;
  if (locks === 0 && before) Object.assign(document.body.style, before);
}

/**
 * 重なりとして登録する
 * @param {boolean} open
 * @param {(why:'back'|'escape') => void} onClose 「戻る」・Escape で呼ばれる（閉じるかどうかは呼び出し元が決める）
 */
export function useOverlay(open, onClose) {
  const ref = useRef(onClose);
  ref.current = onClose;
  useEffect(() => {
    if (!open) return undefined;
    install();
    const item = { close: (why) => { if (ref.current) ref.current(why); } };
    stack.push(item);
    document.documentElement.toggleAttribute('data-overlay', true); // お知らせの位置を変える（styles/app.css の .toaster）
    lockScroll();
    schedule();
    return () => {
      const i = stack.indexOf(item);
      if (i >= 0) stack.splice(i, 1);
      document.documentElement.toggleAttribute('data-overlay', stack.length > 0);
      unlockScroll();
      schedule();
    };
  }, [open]);
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

const visible = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);

/**
 * 重なりの中にフォーカスを置く: 開いた時に最初の入力へ、Tab は中だけを回り、閉じたら開いたボタンへ戻す。
 * 最初に置きたい所には data-autofocus、置きたくない所（閉じるボタン）には data-close を付ける
 */
export function useFocusTrap(open, panelRef) {
  useEffect(() => {
    if (!open) return undefined;
    const before = document.activeElement;
    const timerId = setTimeout(() => {
      const panel = panelRef.current;
      if (!panel || panel.contains(document.activeElement)) return;
      const el = panel.querySelector('[data-autofocus]')
        || panel.querySelector('input:not([type="hidden"]), select, textarea, button:not([data-close])')
        || panel.querySelector(FOCUSABLE);
      if (el) el.focus({ preventScroll: true });
    }, 30);
    const onKey = (e) => {
      const panel = panelRef.current;
      if (e.key !== 'Tab' || !panel) return;
      // 手前に別の重なりがある時は、そちらに任せる
      if (!panel.contains(document.activeElement) && document.activeElement !== document.body) return;
      const items = [...panel.querySelectorAll(FOCUSABLE)].filter(visible);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === document.body)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (document.activeElement === last || document.activeElement === document.body)) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(timerId);
      document.removeEventListener('keydown', onKey);
      if (before && before !== document.body && document.contains(before) && typeof before.focus === 'function') before.focus({ preventScroll: true });
    };
  }, [open, panelRef]);
}

/**
 * 下から出るシートを、つまみ・見出しを下へ払って閉じる（スマホの幅の時だけ）。
 * 返す handlers を見出しに付ける（見出しの中のボタンの上から始めた時は何もしない）
 */
export function useSwipeToClose(panelRef, onClose) {
  const drag = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const reset = () => {
    const panel = panelRef.current;
    drag.current = null;
    if (!panel) return;
    panel.style.transition = 'transform .2s ease-out';
    panel.style.transform = '';
  };
  return {
    onPointerDown: (e) => {
      if (window.innerWidth >= 640 || (e.pointerType === 'mouse' && e.button !== 0)) return;
      if (e.target.closest('button, a, input, select, textarea')) return;
      drag.current = { y: e.clientY, at: Date.now(), dy: 0 };
      const panel = panelRef.current;
      if (panel) {
        panel.style.animation = 'none'; // 出てくる動き（fill-mode: both）が transform を上書きしないように
        panel.style.transition = 'none';
      }
      if (e.currentTarget.setPointerCapture) e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove: (e) => {
      const d = drag.current;
      const panel = panelRef.current;
      if (!d || !panel) return;
      d.dy = Math.max(0, e.clientY - d.y);
      panel.style.transform = d.dy ? `translateY(${d.dy}px)` : '';
    },
    onPointerUp: () => {
      const d = drag.current;
      if (!d) return;
      const fast = d.dy > 24 && d.dy / Math.max(1, Date.now() - d.at) > 0.6;
      const close = d.dy > 110 || fast;
      reset();
      if (close && closeRef.current) closeRef.current('swipe');
    },
    onPointerCancel: reset,
  };
}

/**
 * スマホのキーボードが出ている間、シートをキーボードの上の見えている範囲に収める（保存ボタンが隠れないように）。
 * iPhone も Android も、キーボードは画面の大きさを変えずに上に重なるので、重なった分を測って下に余白を取る
 * @param {React.RefObject} boxRef   画面いっぱいに広げた入れ物（position: fixed; inset: 0）
 * @param {React.RefObject} panelRef 中のシート
 */
export function useKeyboardInset(open, boxRef, panelRef) {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!open || !vv) return undefined;
    let last = 0;
    const fit = () => {
      const box = boxRef.current;
      const panel = panelRef.current;
      if (!box || !panel) return;
      const hidden = Math.round(box.getBoundingClientRect().bottom - (vv.offsetTop + vv.height));
      // 画面を拡大して見ている時と、アドレスバーの出入りくらいの差は、キーボードではない
      const keyboard = vv.scale > 1.05 || hidden < 100 ? 0 : hidden;
      if (keyboard === last) return;
      last = keyboard;
      box.style.paddingBottom = keyboard ? `${keyboard}px` : '';
      panel.style.maxHeight = keyboard ? `${Math.round(vv.height - 12)}px` : '';
      const el = document.activeElement;
      if (keyboard && el && panel.contains(el)) el.scrollIntoView({ block: 'nearest' });
    };
    vv.addEventListener('resize', fit);
    vv.addEventListener('scroll', fit);
    return () => {
      vv.removeEventListener('resize', fit);
      vv.removeEventListener('scroll', fit);
    };
  }, [open, boxRef, panelRef]);
}
