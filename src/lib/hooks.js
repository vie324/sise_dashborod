import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { dbGet, dbPost, salonOne, salonOnePost } from './api.js';

// ============================================================
// データ取得フック（キャッシュ付き・再取得中も前の表示を保つ）
// ============================================================

const cache = new Map(); // key → { data, error, loadedAt, promise, force, asked, retryAt, retries }
const listeners = new Map(); // key → Set<fn>

function notify(key) {
  const set = listeners.get(key);
  if (set) set.forEach((fn) => fn());
}

function subscribe(key, fn) {
  if (!listeners.has(key)) listeners.set(key, new Set());
  listeners.get(key).add(fn);
  return () => listeners.get(key).delete(fn);
}

// SalonOne の利用上限に当たった時に、自動で読み直す回数（サーバーが返した秒数だけ待ってから。取れた分はサーバーに残っている）
const MAX_AUTO_RETRY = 5;

async function load(key, fetcher) {
  const entry = cache.get(key) || {};
  if (entry.promise) return entry.promise;
  const promise = (async () => {
    await null; // 下の cache.set の後で読み込む（読み込み中に捨てられたかを promise で見分けるため）
    let next;
    try {
      next = { data: await fetcher({ refresh: entry.force ? 1 : undefined }), error: null, loadedAt: Date.now(), promise: null };
    } catch (e) {
      const prev = cache.get(key) || {};
      const wait = e && e.body && e.body.code === 'rate_limited' ? Number(e.body.retryAfter) || 60 : 0;
      const retries = wait ? (prev.retries || 0) + 1 : 0;
      const retryAt = wait && retries <= MAX_AUTO_RETRY ? Date.now() + wait * 1000 : null;
      if (wait) e.retryAt = retryAt; // 画面の案内用（あと何秒で読み直すか）
      next = { ...prev, error: e, promise: null, retries, retryAt };
    }
    // 読み込み中に forget されたキーは戻さない（閉じた画面の古い結果を残さない）
    const cur = cache.get(key);
    if (!cur || cur.promise !== promise) return;
    // 読み込み中に invalidate された時（保存・「更新」ボタン）は、その前の内容かもしれないので、もう一度読み直す
    if ((cur.asked || 0) !== (entry.asked || 0)) next = { ...next, loadedAt: 0, asked: cur.asked + 1, force: !!cur.force };
    cache.set(key, next);
    notify(key);
  })();
  cache.set(key, { ...entry, force: false, promise });
  notify(key);
  return promise;
}

/**
 * キャッシュを無効化して読み直す（prefix 一致）
 * @param {{ force?: boolean }} [opts] force: 次の取得だけ fetcher に refresh: 1 を渡す（サーバー側のキャッシュも読み直す）
 */
export function invalidate(prefix, { force = false } = {}) {
  for (const key of [...cache.keys()]) if (key.startsWith(prefix)) {
    const e = cache.get(key);
    // asked: 取得に失敗したまま（loadedAt が変わらない）でも、押すたびに読み直すため
    cache.set(key, { ...e, loadedAt: 0, asked: (e.asked || 0) + 1, force: force || !!e.force, retries: 0 });
    notify(key);
  }
}

/** キャッシュを捨てる（次に開いた時は前の表示を出さずに読み直す。prefix 一致） */
export function forget(prefix) {
  for (const key of [...cache.keys()]) if (key.startsWith(prefix)) {
    cache.delete(key);
    notify(key);
  }
}

/**
 * @param {string|null} key     キャッシュキー（null なら取得しない）
 * @param {(opts:{ refresh?:1 }) => Promise<any>} fetcher refresh は「更新」ボタンの直後の取得だけ 1
 * @param {{ maxAge?: number }} [opts]
 * @returns shown: 表示するデータ。キー（月・店舗など）が変わった直後は、読み込みが済むまで前のキーのデータ（stale: true）。
 *   新しいキーの読み込みに失敗した時は null（前の月・店舗の数字を、選んだ月・店舗の数字のように見せない）
 */
export function useResource(key, fetcher, { maxAge = 60 * 1000 } = {}) {
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const snapshot = useSyncExternalStore(
    useCallback((fn) => (key ? subscribe(key, fn) : () => {}), [key]),
    () => (key ? cache.get(key) : undefined),
  );
  // 最後に表示できたデータ（キーが変わっても読み込み中は前の表示を保つ）
  const lastData = useRef(null);
  if (snapshot && snapshot.data !== undefined) lastData.current = snapshot.data;

  useEffect(() => {
    if (!key) return;
    const e = cache.get(key);
    if (!e || (!e.promise && (!e.loadedAt || Date.now() - e.loadedAt > maxAge))) {
      load(key, (opts) => fetcherRef.current(opts));
    }
  }, [key, maxAge, snapshot && snapshot.loadedAt, snapshot && snapshot.asked]);

  // 利用上限に当たった時は、画面を開いている間だけ、時間を置いて読み直す
  const retryAt = snapshot && !snapshot.promise ? snapshot.retryAt || null : null;
  useEffect(() => {
    if (!key || !retryAt) return undefined;
    const timer = setTimeout(() => load(key, (opts) => fetcherRef.current(opts)), Math.max(0, retryAt - Date.now()));
    return () => clearTimeout(timer);
  }, [key, retryAt]);

  const reload = useCallback(() => (key ? load(key, (opts) => fetcherRef.current(opts)) : Promise.resolve()), [key]);
  const current = snapshot && snapshot.data !== undefined ? snapshot.data : null;
  const last = snapshot && snapshot.error ? null : lastData.current;
  return {
    data: current,
    shown: current || last,
    stale: !current && !!last,
    error: snapshot ? snapshot.error : null,
    loading: !!(snapshot && snapshot.promise) || (!!key && !snapshot),
    reload,
  };
}

// ------------------------------------------------------------
// SalonOne
// ------------------------------------------------------------
// 「更新」ボタンの直後の取得だけ refresh=1 を付け、サーバー側のキャッシュも読み直させる
export function useSummary(month, storeId) {
  const key = month ? `summary:${month}:${storeId || 'all'}` : null;
  return useResource(key, ({ refresh }) => salonOne('summary', { month, storeId, refresh }), { maxAge: 3 * 60 * 1000 });
}

/**
 * 月ごとの推移。同じ画面で useSummary も使う時は、サマリが読めてから取る（month に summary.data ? 月 : null を渡す）。
 * 同時に取ると SalonOne の呼び出しが重なり、1分 60回の利用上限に当たるため
 */
export function useTrend(month, storeId, months = 12) {
  const key = month ? `trend:${month}:${storeId || 'all'}:${months}` : null;
  return useResource(key, ({ refresh }) => salonOne('trend', { month, storeId, months, refresh }), { maxAge: 10 * 60 * 1000 });
}

/** 新規台帳（その月の新規のお客様と、契約できたかの記録） */
export function useLeads(month, storeId) {
  const key = month ? `leads:${month}:${storeId || 'all'}` : null;
  return useResource(key, ({ refresh }) => salonOne('leads', { month, storeId, refresh }), { maxAge: 2 * 60 * 1000 });
}

/** 未契約の理由の一覧（month までの months ヶ月。記録だけから作る） */
export function useLeadReasons(month, storeId, months = 1) {
  const key = month ? `leadReasons:${month}:${storeId || 'all'}:${months}` : null;
  return useResource(key, () => salonOne('leadReasons', { month, storeId, months }), { maxAge: 2 * 60 * 1000 });
}

/** 新規台帳の 1人の記録を保存する（outcome が空なら消す） */
export async function saveLeadRecord(body) {
  const r = await salonOnePost('saveLead', body);
  invalidate('leads:');
  invalidate('leadReasons:');
  return r;
}

/** 「更新」ボタン・連携の設定の変更: SalonOne の数字を、サーバー側のキャッシュも使わずに読み直す */
export function refreshSalonOne() {
  for (const prefix of ['leads:', 'summary:', 'trend:', 'cash:']) invalidate(prefix, { force: true });
}

/**
 * 1店舗・1ヶ月の SalonOne の日別の現金売上（出納帳の突合・レジ金チェック・日次締め用。売上分析の日別の現金だけを読む軽い取得）。
 * fresh: 開くたびに SalonOne から読み直す（レジ金チェック・締めのダイアログ。数分前の金額で差異を出さないため）
 */
export function useStoreCash(month, storeId, { fresh = false } = {}) {
  const [openedAt] = useState(() => Date.now());
  const ok = month && storeId && storeId !== 'all';
  const key = ok ? `cash:${month}:${storeId}${fresh ? `:fresh:${openedAt}` : ''}` : null;
  const res = useResource(key, ({ refresh }) => salonOne('cash', { month, storeId, refresh: fresh ? 1 : refresh }), { maxAge: 3 * 60 * 1000 });
  // 開くたびに読み直した結果は、閉じたら捨てる（開くたびにキャッシュが増えないように）
  useEffect(() => (fresh && key ? () => forget(key) : undefined), [fresh, key]);
  // 店舗や月を切り替えた直後は前の結果が残っているので、条件が一致するものだけ返す
  const match = (d) => (d && d.month === month && String(d.storeId) === String(storeId) ? d : null);
  return { ...res, data: match(res.data), shown: match(res.shown) };
}

/** インセンティブの確定・取り消し（オーナー・管理者） */
export async function closeIncentivePeriod(body) {
  const r = await salonOnePost('closePeriod', body);
  invalidate('summary:');
  invalidate('cross:');
  return r;
}

export async function reopenIncentivePeriod(body) {
  const r = await salonOnePost('reopenPeriod', body);
  invalidate('summary:');
  invalidate('cross:');
  return r;
}

/** 系列店での契約（月の登録と、店長以上は登録の画面で選ぶ店舗・スタッフ） */
export function useCrossStore(month, storeId) {
  const key = month ? `cross:${month}:${storeId || 'all'}` : null;
  return useResource(key, () => salonOne('cross', { month, storeId }), { maxAge: 60 * 1000 });
}

/** 契約した店舗・日の SalonOne の契約（登録の画面で選ぶ。開くたびに読み直す） */
export function crossStoreCandidates(storeId, date) {
  return salonOne('crossCandidates', { storeId, date });
}

/** 系列店での契約の登録・削除（店長以上）。インセンティブの数字も読み直す */
export async function saveCrossStore(action, body) {
  const r = await salonOnePost(action, body);
  invalidate('cross:');
  invalidate('summary:');
  return r;
}

// ------------------------------------------------------------
// Supabase（/api/db）
// ------------------------------------------------------------
async function unwrap(promise, field) {
  const r = await promise;
  if (!r || r.error) throw new Error((r && r.error) || '通信エラー');
  return field ? r[field] : r;
}

export function useStores(includeInactive = false) {
  return useResource(`stores:${includeInactive ? 'all' : 'active'}`, () => unwrap(dbGet('stores', includeInactive ? { includeInactive: 'true' } : {}), 'stores'), { maxAge: 5 * 60 * 1000 });
}

export function useStaffList(includeInactive = false) {
  return useResource(`staff:${includeInactive ? 'all' : 'active'}`, () => unwrap(dbGet('staff', includeInactive ? { includeInactive: 'true' } : {}), 'staff'), { maxAge: 5 * 60 * 1000 });
}

export function useGoals(month) {
  const res = useResource(month ? `goals:${month}` : null, () => unwrap(dbGet('goals', { month })), { maxAge: 60 * 1000 });
  const save = useCallback(async (scope, targetId, values) => {
    const r = await dbPost('goals', { action: 'set', month, scope, targetId, values });
    if (!r || r.error) throw new Error((r && r.error) || '保存に失敗しました');
    invalidate(`goals:${month}`);
    return r;
  }, [month]);
  const copyFrom = useCallback(async (fromMonth) => {
    const r = await dbPost('goals', { action: 'copyFrom', month, fromMonth });
    if (!r || r.error) throw new Error((r && r.error) || 'コピーに失敗しました');
    invalidate(`goals:${month}`);
    return r;
  }, [month]);
  return { ...res, save, copyFrom };
}

/** 3ヶ月の目標（start = 期の最初の月） */
export function useQuarterGoals(start) {
  const res = useResource(start ? `goals:q:${start}` : null, () => unwrap(dbGet('goals', { period: 'quarter', month: start })), { maxAge: 60 * 1000 });
  const save = useCallback(async (scope, targetId, values) => {
    const r = await dbPost('goals', { action: 'set', period: 'quarter', month: start, scope, targetId, values });
    if (!r || r.error) throw new Error((r && r.error) || '保存に失敗しました');
    invalidate(`goals:q:${start}`);
    return r;
  }, [start]);
  const copyFrom = useCallback(async (fromStart) => {
    const r = await dbPost('goals', { action: 'copyFrom', period: 'quarter', month: start, fromMonth: fromStart });
    if (!r || r.error) throw new Error((r && r.error) || 'コピーに失敗しました');
    invalidate(`goals:q:${start}`);
    return r;
  }, [start]);
  // 3ヶ月の目標を、まだ決めていない単月の目標に振り分ける
  const splitToMonths = useCallback(async () => {
    const r = await dbPost('goals', { action: 'splitQuarter', period: 'quarter', month: start });
    if (!r || r.error) throw new Error((r && r.error) || '振り分けに失敗しました');
    invalidate('goals:');
    return r;
  }, [start]);
  return { ...res, save, copyFrom, splitToMonths };
}

/** 特別目標（店舗ごとの期限付きの目標。設定はオーナーのみ） */
export function useSpecialGoals() {
  const res = useResource('goals:special', () => unwrap(dbGet('goals', { period: 'special' }), 'items'), { maxAge: 60 * 1000 });
  const save = useCallback(async (goal) => {
    const r = await dbPost('goals', { action: 'specialSet', goal });
    if (!r || r.error) throw new Error((r && r.error) || '保存に失敗しました');
    invalidate('goals:special');
    return r;
  }, []);
  const remove = useCallback(async (id) => {
    const r = await dbPost('goals', { action: 'specialDelete', id });
    if (!r || r.error) throw new Error((r && r.error) || '削除に失敗しました');
    invalidate('goals:special');
    return r;
  }, []);
  return { ...res, save, remove };
}

export function useDashConfig() {
  return useResource('dashConfig', () => unwrap(dbGet('dashConfig'), 'config'), { maxAge: 5 * 60 * 1000 });
}

export async function saveDashConfig(key, value) {
  const r = await dbPost('dashConfig', { action: 'set', key, value });
  if (!r || r.error) throw new Error((r && r.error) || '保存に失敗しました');
  invalidate('dashConfig');
  return r;
}

// ------------------------------------------------------------
// 画面幅
// ------------------------------------------------------------
export function useMediaQuery(query) {
  const get = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(query).matches : false);
  const [matches, setMatches] = useState(get);
  useEffect(() => {
    if (!window.matchMedia) return undefined;
    const mql = window.matchMedia(query);
    const on = () => setMatches(mql.matches);
    on();
    if (mql.addEventListener) mql.addEventListener('change', on);
    else mql.addListener(on);
    return () => (mql.removeEventListener ? mql.removeEventListener('change', on) : mql.removeListener(on));
  }, [query]);
  return matches;
}
