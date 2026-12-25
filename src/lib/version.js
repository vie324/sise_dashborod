import { useEffect, useState } from 'react';
import { BUILD_ID } from './persist.js';

// ============================================================
// 新しい版が公開されたかを調べる
// ------------------------------------------------------------
// スマホのホーム画面から開いていると何日も同じ画面のままになり、直したことが反映されない。
// 画面に戻ってきた時（10分に 1回まで）に public/assets/version.json を見て、番号が違えば案内を出す。
// ============================================================

const CHECK_EVERY_MS = 10 * 60 * 1000;

async function fetchVersion() {
  try {
    const r = await fetch('/assets/version.json', { cache: 'no-store' });
    if (!r.ok) return null;
    const body = await r.json();
    return body && typeof body.id === 'string' ? body.id : null;
  } catch (_) {
    return null; // 通信できない時は、次に戻ってきた時に調べる
  }
}

/** 新しい版があれば true */
export function useNewVersion() {
  const [found, setFound] = useState(false);
  useEffect(() => {
    if (BUILD_ID === 'dev') return undefined;
    let last = Date.now(); // 開いた直後は最新
    let stopped = false;
    const check = async () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < CHECK_EVERY_MS) return;
      last = Date.now();
      const id = await fetchVersion();
      if (!stopped && id && id !== BUILD_ID) setFound(true);
    };
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    const timer = setInterval(check, CHECK_EVERY_MS);
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
      clearInterval(timer);
    };
  }, []);
  return found;
}

// 分割ファイル（出納帳・設定など）は公開のたびに名前が変わる。開いたままの古い画面から開くと読めないので、1回だけ開き直す
const RELOADED_KEY = 'sise_reloaded_at';

export function isMissingChunk(error) {
  const m = String((error && error.message) || error || '');
  return /dynamically imported module|Importing a module script failed|error loading dynamically imported|ChunkLoadError|Failed to load module script/i.test(m);
}

/** @returns {boolean} 開き直し始めたか（直前に開き直したばかりなら false = 案内を出す） */
export function reloadOnce() {
  try {
    const last = Number(sessionStorage.getItem(RELOADED_KEY)) || 0;
    if (Date.now() - last < 60 * 1000) return false;
    sessionStorage.setItem(RELOADED_KEY, String(Date.now()));
  } catch (_) {
    return false;
  }
  window.location.reload();
  return true;
}
