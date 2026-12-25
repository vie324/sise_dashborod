import { useCallback, useEffect, useRef, useState } from 'react';

// ============================================================
// ハッシュルーター: #/incentives など。?v=<token>（スタッフURL）とは干渉しない。
// ------------------------------------------------------------
//   - 画面の中の階層は #/mandala/review/2026-10-26 のようにパスで表す（basePath で画面を引く）
//   - 画面の中の状態（表示中の月・タブ・絞り込み）は #/cashbook?tab=entries のようにハッシュの ? より後に置く。
//     再読み込みや「戻る」でも同じ状態に戻り、ほかの画面から直接開ける
//   - 新しい画面へ移った時は先頭から、「戻る」で戻った時は前に見ていた位置から見せる
// ============================================================

export function currentPath() {
  const h = window.location.hash.replace(/^#/, '');
  return h.startsWith('/') ? h.split('?')[0] : '/';
}

/** ハッシュの ? より後（#/sales?focus=new → focus=new） */
export function currentQuery() {
  const h = window.location.hash;
  const i = h.indexOf('?');
  return new URLSearchParams(i >= 0 ? h.slice(i + 1) : '');
}

/** '/mandala/review/2026-10-26' → '/mandala' */
export function basePath(path) {
  const seg = String(path || '/').split('/')[1] || '';
  return `/${seg}`;
}

/**
 * 画面を移る。to には '/cashbook?tab=entries' のように状態も付けられる
 * モーダルの中から移る時は、モーダル用に積んだ履歴（ui/overlay.js）を行き先で置き換える（「戻る」で空の履歴に止まらない）
 */
export function navigate(to) {
  const hash = `#${to}`;
  if (window.location.hash === hash || (currentPath() === to && !window.location.hash.includes('?'))) return;
  if (window.history.state && window.history.state.siseOverlay) {
    window.history.replaceState({ ...window.history.state, siseOverlay: undefined, idx: undefined }, '', hash);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    return;
  }
  window.location.hash = to;
}

/** 今の画面のまま、ハッシュの ? より後だけを書き換える（履歴は増やさない）。値が null・'' のものは外す */
export function setQuery(patch) {
  const q = currentQuery();
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === undefined || v === '') q.delete(k);
    else q.set(k, String(v));
  }
  const s = q.toString();
  const next = `#${currentPath()}${s ? `?${s}` : ''}`;
  if (window.location.hash === next || (next === '#/' && !window.location.hash)) return;
  try { window.history.replaceState(window.history.state, '', next); } catch (_) { /* noop */ }
}

// ------------------------------------------------------------
// 見ていた位置（履歴の 1件ごと）
// ------------------------------------------------------------
const scrolls = new Map(); // idx → scrollY
let idx = 0;
let watching = false;

function stamp(i) {
  idx = i;
  try { window.history.replaceState({ ...(window.history.state || {}), idx: i }, ''); } catch (_) { /* noop */ }
}

/** 中身の読み込みで高さが足りないことがあるので、少しの間だけ試す */
function restoreScroll(y) {
  let tries = 0;
  const step = () => {
    window.scrollTo(0, y);
    tries += 1;
    if (Math.abs(window.scrollY - y) > 2 && tries < 30) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function startScrollMemory() {
  if (watching) return;
  watching = true;
  try { window.history.scrollRestoration = 'manual'; } catch (_) { /* noop */ }
  const st = window.history.state;
  stamp(st && Number.isFinite(st.idx) ? st.idx : 0);
}

export function useRoute() {
  const [path, setPath] = useState(currentPath);
  const pathRef = useRef(path);
  useEffect(() => {
    startScrollMemory();
    const on = () => {
      scrolls.set(idx, window.scrollY);
      const next = currentPath();
      const st = window.history.state;
      const visited = !!st && Number.isFinite(st.idx);
      // モーダルを閉じて、そのために積んだ履歴（ui/overlay.js）を外しただけの時は、見ている位置を動かさない
      // （閉じると同時に「その日の記録」などへ送る動きと、ぶつからないように）
      const stay = visited && st.idx === idx;
      if (visited) idx = st.idx;
      else stamp(idx + 1);
      const samePage = basePath(next) === basePath(pathRef.current) && next === pathRef.current;
      pathRef.current = next;
      setPath(next);
      if (stay) return;
      if (visited) restoreScroll(scrolls.get(idx) || 0);
      else if (!samePage) window.scrollTo({ top: 0 });
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return path;
}

// ------------------------------------------------------------
// 画面の中の状態を URL に残す
// ------------------------------------------------------------
const remembered = new Map(); // '/cashbook:tab' → 値（別の画面へ行って戻ってきた時に、同じ状態から始める）

/**
 * タブ・絞り込みなど。useState と同じ形で使う
 * @param {string} name      URL に出す名前（例: 'tab'）
 * @param {string} fallback  既定値（URL には出さない）
 * @param {{ values?:string[], remember?:boolean }} [opts] values: 受け付ける値（それ以外は既定値）。remember: 画面を離れても覚えておく
 */
export function useQueryState(name, fallback, { values, remember = true } = {}) {
  const page = useRef(basePath(currentPath())).current;
  const id = `${page}:${name}`;
  const read = () => {
    const v = currentQuery().get(name);
    return v != null && (!values || values.includes(v)) ? v : null;
  };
  const [value, setValue] = useState(() => read() ?? (remember && remembered.has(id) ? remembered.get(id) : fallback));
  const valueRef = useRef(value);
  valueRef.current = value;

  // 開いた時の値を URL にそろえる（覚えていた値で始めた時）
  useEffect(() => { if (basePath(currentPath()) === page) setQuery({ [name]: value === fallback ? null : value }); }, []);

  // 同じ画面のまま URL の値が変わった時（ほかの所からのリンク・「戻る」）
  useEffect(() => {
    const on = () => {
      if (basePath(currentPath()) !== page) return;
      const v = read();
      if (v != null) { remembered.set(id, v); setValue(v); }
      // 値の付いていないリンク（メニューなど）で同じ画面を開いた時は、今の状態のまま URL だけそろえる
      else if (valueRef.current !== fallback) setQuery({ [name]: valueRef.current });
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

  const set = useCallback((v) => {
    remembered.set(id, v);
    setValue(v);
    if (basePath(currentPath()) === page) setQuery({ [name]: v === fallback ? null : v });
  }, [id, name, page, fallback]);

  return [value, set];
}

/** URL の印を 1回だけ受け取る（#/leads?open=<rid> など。受け取ったら URL から外す） */
export function useQueryOnce(name, onValue) {
  const ref = useRef(onValue);
  ref.current = onValue;
  useEffect(() => {
    const page = basePath(currentPath());
    const take = () => {
      if (basePath(currentPath()) !== page) return;
      const v = currentQuery().get(name);
      if (v == null) return;
      setQuery({ [name]: null });
      ref.current(v);
    };
    take();
    window.addEventListener('hashchange', take);
    return () => window.removeEventListener('hashchange', take);
  }, [name]);
}
