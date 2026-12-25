import { useSyncExternalStore } from 'react';

// ============================================================
// 今の画面の絞り込み（月・店舗）の帯の様子を、上部バー（Shell）へ知らせる
// ------------------------------------------------------------
// スマホで下へ送って帯が見えなくなった時に、上部バーに「2026年12月・中央店」を出して、
// 先頭へ戻らなくても月・店舗を切り替えられるようにするため（登録するのは features/shared/ScopeBar.jsx）
// ============================================================

let bar = null; // { maxAhead, showStore, showMonth, hidden }
const listeners = new Set();

export function setScopeBar(next) {
  bar = next;
  listeners.forEach((fn) => fn());
}

export function useScopeBar() {
  return useSyncExternalStore((fn) => { listeners.add(fn); return () => listeners.delete(fn); }, () => bar);
}
