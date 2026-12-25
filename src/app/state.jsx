import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { currentAccess, hasFullStoreAccess, isStoreIdAllowed } from '../lib/access.js';
import { hasActiveError, invalidate, refreshSalonOne, refreshStale, useStores, whenIdle } from '../lib/hooks.js';
import { currentQuery, navigate, setQuery } from './router.js';
import { showToast } from '../ui/feedback.jsx';
import { todayJst, monthOf, isMonth } from '../../shared/dates.js';

// ============================================================
// 画面全体の状態: 今日・表示中の月と店舗・テーマ・更新
// ------------------------------------------------------------
//   - 表示中の月は URL（#/sales?m=2026-11）にも残す。再読み込み・「戻る」でも同じ月に戻る（今月の時は付けない）
//   - 開いたまま日付が変わったら「今日」を進める。今月を見ていた時は、新しい月に切り替える
//   - 画面に戻ってきた時は、表示中の数字のうち古くなったものだけ読み直す
// ============================================================

const AppContext = createContext(null);

const STORE_KEY = 'sise_selected_store';
const THEME_KEY = 'sise_theme';

export const FIRST_MONTH = '2025-01'; // 選べるいちばん古い月

// 担当店舗が 2つ以上（マネージャーなど）なら「担当の全店舗」をまとめて見られる
const hasManyStores = () => !!currentAccess && currentAccess.storeIds.length > 1;
const canSeeStore = (id) => (id === 'all' ? hasFullStoreAccess() || hasManyStores() : isStoreIdAllowed(id));

function initialStore() {
  const asked = currentQuery().get('s');
  if (asked && canSeeStore(asked)) return asked;
  try {
    const saved = localStorage.getItem(STORE_KEY);
    if (saved && canSeeStore(saved)) return saved;
  } catch (_) { /* noop */ }
  if (currentAccess && !hasFullStoreAccess() && currentAccess.storeIds.length > 0) {
    return hasManyStores() ? 'all' : currentAccess.storeIds[0];
  }
  return 'all';
}

const monthInUrl = () => {
  const m = currentQuery().get('m');
  return isMonth(m) && m >= FIRST_MONTH ? m : null;
};

export function AppProvider({ children }) {
  const [today, setToday] = useState(() => todayJst());
  const thisMonth = monthOf(today);
  const [month, setMonthState] = useState(() => monthInUrl() || thisMonth);
  const [storeId, setStoreIdState] = useState(initialStore);
  const [refreshing, setRefreshing] = useState(false);
  const [theme, setThemeState] = useState(() => {
    try { return localStorage.getItem(THEME_KEY) || 'system'; } catch (_) { return 'system'; }
  });
  const storesRes = useStores();

  const now = useRef({});
  now.current = { month, thisMonth, storeId };

  const setMonth = useCallback((m) => {
    setMonthState(m);
    setQuery({ m: m === now.current.thisMonth ? null : m });
  }, []);

  const setStoreId = useCallback((id) => {
    setStoreIdState(id);
    // URL に店舗が付いている時（一覧から店舗を開いた時）だけ、URL も合わせる
    if (currentQuery().has('s')) setQuery({ s: id });
    try { localStorage.setItem(STORE_KEY, id); } catch (_) { /* noop */ }
  }, []);

  /**
   * 月・店舗を指定して画面を開く（店舗別の行・推移の棒・「今日やること」から）。
   * 「戻る」で元の月・店舗に戻れるように、今の画面にも今の月・店舗を付けてから移る
   */
  const openScope = useCallback((path, { month: m, storeId: s } = {}) => {
    const cur = now.current;
    setQuery({ m: cur.month === cur.thisMonth && !m ? null : cur.month, s: s ? cur.storeId : null });
    const [base, rest = ''] = String(path).split('?');
    const q = new URLSearchParams(rest);
    if (m || cur.month !== cur.thisMonth) q.set('m', m || cur.month);
    if (s) q.set('s', s);
    navigate(q.toString() ? `${base}?${q}` : base);
  }, []);

  // URL の月・店舗（「戻る」・ほかの画面からのリンク）に合わせる。付いていない時は今の月・店舗のまま
  useEffect(() => {
    const on = () => {
      const m = monthInUrl();
      const s = currentQuery().get('s');
      if (m) setMonthState(m);
      else if (now.current.month !== now.current.thisMonth) setQuery({ m: now.current.month });
      if (s && canSeeStore(s)) setStoreIdState(s);
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

  // 日付またぎ・画面に戻ってきた時・通信が戻った時
  useEffect(() => {
    const tick = () => {
      const d = todayJst();
      setToday((prev) => {
        if (prev === d) return prev;
        if (monthOf(prev) !== monthOf(d) && now.current.month === monthOf(prev)) setMonthState(monthOf(d));
        return d;
      });
    };
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      tick();
      if (navigator.onLine !== false) refreshStale();
    };
    const timer = setInterval(tick, 60 * 1000);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);
    window.addEventListener('pageshow', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onVisible);
      window.removeEventListener('pageshow', onVisible);
    };
  }, []);

  /** 「更新」: SalonOne の数字も店舗・目標なども、サーバー側のキャッシュを使わずに読み直す */
  const refresh = useCallback(async () => {
    setRefreshing(true);
    refreshSalonOne();
    for (const prefix of ['stores:', 'staff:', 'goals:', 'mandala:', 'leadReasons:', 'cashbook:']) invalidate(prefix);
    // 出納帳など独自に同期している画面にも知らせる
    window.dispatchEvent(new Event('sise:refresh'));
    await whenIdle();
    setRefreshing(false);
    if (navigator.onLine === false) showToast('通信できませんでした。電波の良い所でもう一度お試しください', 'error');
    else if (hasActiveError()) showToast('一部のデータを読み直せませんでした', 'warning');
    else showToast('最新の数字にしました', 'success', 1800);
  }, []);

  // 見られる店舗（スタッフ・店長・マネージャーは所属・管轄店舗だけ）
  const stores = useMemo(() => {
    const all = storesRes.shown || [];
    if (hasFullStoreAccess()) return all;
    const mine = new Set((currentAccess && currentAccess.storeIds) || []);
    return all.filter((s) => mine.has(String(s.id)));
  }, [storesRes.shown]);

  const canSelectAll = hasFullStoreAccess() || stores.length > 1;

  // 保存されていた店舗が無くなっていたら先頭に戻す（担当が 1店舗なら「全店舗」もその店舗にする）
  useEffect(() => {
    if (!storesRes.data) return;
    if (storeId === 'all' ? canSelectAll : stores.some((s) => String(s.id) === storeId)) return;
    setStoreIdState(canSelectAll ? 'all' : (stores[0] ? String(stores[0].id) : 'all'));
  }, [storesRes.data, stores, storeId, canSelectAll]);

  const setTheme = useCallback((t) => {
    setThemeState(t);
    try { localStorage.setItem(THEME_KEY, t); } catch (_) { /* noop */ }
    if (window.__siseApplyTheme) window.__siseApplyTheme();
  }, []);

  const storeName = useCallback((id) => {
    if (!id || id === 'all') return hasFullStoreAccess() ? '全店舗' : '担当の全店舗';
    const s = (storesRes.shown || []).find((x) => String(x.id) === String(id));
    return s ? s.name : id;
  }, [storesRes.shown]);

  const value = useMemo(() => ({
    today,
    thisMonth,
    month,
    setMonth,
    storeId,
    setStoreId,
    openScope,
    stores,
    storesLoading: storesRes.loading && !storesRes.shown,
    storeName,
    canSelectAll,
    // オーナー・管理者は「全店舗」、それ以外は担当店舗をまとめた「担当の全店舗」
    allStoresLabel: hasFullStoreAccess() ? '全店舗' : '担当の全店舗',
    theme,
    setTheme,
    refresh,
    refreshing,
  }), [today, thisMonth, month, setMonth, storeId, setStoreId, openScope, stores, storesRes.loading, storesRes.shown, storeName, canSelectAll, theme, setTheme, refresh, refreshing]);

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
