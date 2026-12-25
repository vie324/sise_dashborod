import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from '../ui/Icon.jsx';
import { cx } from '../ui/primitives.jsx';
import { useFocusTrap, useOverlay } from '../ui/overlay.js';
import { visibleNav } from './nav.js';
import { basePath, navigate } from './router.js';
import { FIRST_MONTH, useApp } from './state.jsx';
import { isAdmin, isAdminLike, isManagerOrAbove } from '../lib/access.js';
import { loadedData } from '../lib/hooks.js';
import { matchesText, monthsFromQuery, searchTerms } from '../lib/search.js';
import { formatMonthJa, monthsBetween } from '../../shared/dates.js';

// ============================================================
// すばやい移動（Ctrl / Command + K、スマホは上部バーの検索ボタン）
// ------------------------------------------------------------
// 画面・画面の中のタブ・操作・店舗・スタッフ・月 を 1つの入力から探して開く。
// 候補は手元にあるものから作る（このために読み込みはしない）
// ============================================================

// 画面の中のタブなど（メニューには出していない行き先）。words: 読み・言い換え
const DEEP_LINKS = [
  { path: '/leads?view=reasons', label: '未契約の理由', parent: '新規台帳', icon: 'message-circle-question', words: 'みけいやく りゆう ことわり' },
  { path: '/leads?f=open', label: '未記録の新規だけ見る', parent: '新規台帳', icon: 'clipboard-list', words: 'みきろく しんき' },
  { path: '/sales?focus=new', label: '新規の内訳と媒体別の契約率', parent: '売上分析', icon: 'chart-column', show: isManagerOrAbove, words: 'しんき ばいたい ほっとぺっぱー めた ほーむぺーじ けいやくりつ HPB ホットペッパー' },
  { path: '/incentives?tab=rules', label: 'インセンティブ制度のルール', parent: 'インセンティブ', icon: 'book-open', words: 'せいど るーる じょうけん らんく' },
  { path: '/incentives?tab=mine', label: '自分のインセンティブ', parent: 'インセンティブ', icon: 'award', show: () => !isAdmin(), words: 'じぶん' },
  { path: '/goals?tab=month', label: '単月の目標', parent: '目標', icon: 'target', words: 'もくひょう こんげつ' },
  { path: '/goals?tab=quarter', label: '3ヶ月の目標', parent: '目標', icon: 'target', words: 'もくひょう しはんき' },
  { path: '/goals?tab=special', label: '特別目標', parent: '目標', icon: 'flag', words: 'もくひょう とくべつ' },
  { path: '/cashbook?tab=entries', label: '記録の一覧', parent: '出納帳', icon: 'list', words: 'すいとうちょう きろく いちらん' },
  { path: '/cashbook?tab=reconcile', label: 'SalonOne 突合', parent: '出納帳', icon: 'arrow-left-right', words: 'とつごう さろんわん げんきん' },
  { path: '/mandala/review', label: '週報', parent: 'マンダラ', icon: 'calendar-check', words: 'しゅうほう ふりかえり' },
  { path: '/mandala/daily', label: '日報', parent: 'マンダラ', icon: 'notebook-pen', words: 'にっぽう' },
];
const NAV_WORDS = {
  '/': 'ほーむ とっぷ だっしゅぼーど', '/incentives': 'いんせんてぃぶ ほうしゅう', '/goals': 'もくひょう', '/mandala': 'まんだら ちゃーと',
  '/sales': 'うりあげ ぶんせき', '/leads': 'しんき だいちょう けいやく', '/cashbook': 'すいとうちょう げんきん れじ', '/care': 'せじゅつ つーる しせい かうんせりんぐ', '/settings': 'せってい すたっふ てんぽ',
};
// 月・店舗の絞り込みがある画面（それ以外から店舗・月を選んだ時はホームを開く）
const SCOPED = new Set(['/', '/incentives', '/goals', '/sales', '/leads', '/cashbook']);

function Panel({ onClose, path, logout }) {
  const { stores, canSelectAll, allStoresLabel, storeId, setStoreId, month, setMonth, thisMonth, theme, setTheme, refresh, openScope } = useApp();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const panelRef = useRef(null);
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const opener = useRef(document.activeElement);
  useOverlay(true, onClose);
  useFocusTrap(true, panelRef);
  // 開いたらすぐ打てるように、描いた直後に入力へ移す（iPhone はボタンを押した流れの中でないとキーボードが出ない）
  useLayoutEffect(() => {
    if (inputRef.current) inputRef.current.focus({ preventScroll: true });
    return () => { if (opener.current && opener.current.focus && document.contains(opener.current)) opener.current.focus({ preventScroll: true }); };
  }, []);

  const groups = useMemo(() => {
    const terms = searchTerms(query);
    const here = SCOPED.has(basePath(path)) ? path : '/';
    const nav = visibleNav();
    const allowed = new Set(nav.map((n) => n.path));
    const hit = (item) => matchesText(terms, [item.label, item.sub || '', item.words || '']);
    const go = (to) => () => navigate(to);
    const applyStore = (id) => (here === path ? () => setStoreId(id) : () => { setStoreId(id); navigate(here); });
    const applyMonth = (m) => (here === path ? () => setMonth(m) : () => { setMonth(m); navigate(here); });

    const actions = [
      { id: 'a-in', label: '入金を記帳する', sub: '出納帳', icon: 'plus', words: 'きちょう にゅうきん すいとうちょう 記帳', run: go('/cashbook?new=income') },
      { id: 'a-out', label: '出金を記帳する', sub: '出納帳', icon: 'minus', words: 'きちょう しゅっきん すいとうちょう 記帳 経費 けいひ', run: go('/cashbook?new=expense') },
      { id: 'a-refresh', label: '最新のデータに更新', icon: 'refresh-cw', words: 'こうしん さいしん りろーど', run: refresh },
      month !== thisMonth ? { id: 'a-month', label: '今月に戻す', sub: formatMonthJa(thisMonth), icon: 'undo-2', words: 'こんげつ', run: applyMonth(thisMonth) } : null,
      { id: 'a-theme', label: theme === 'dark' ? 'ライト表示にする' : 'ダーク表示にする', icon: theme === 'dark' ? 'sun' : 'moon', words: 'てーま だーく らいと くらい あかるい', run: () => setTheme(theme === 'dark' ? 'light' : 'dark') },
      logout ? { id: 'a-logout', label: 'ログアウト', icon: 'log-out', words: 'ろぐあうと', run: logout } : null,
    ].filter(Boolean);

    const pages = nav.map((n) => ({ id: `p-${n.path}`, label: n.label, icon: n.icon, words: NAV_WORDS[n.path], run: go(n.path) }));
    const deep = DEEP_LINKS.filter((d) => allowed.has(basePath(d.path.split('?')[0])) && (!d.show || d.show()))
      .map((d) => ({ id: `d-${d.path}`, label: d.label, sub: d.parent, icon: d.icon, words: `${d.words} ${d.parent}`, run: go(d.path) }));

    const months = monthsFromQuery(query, thisMonth).filter((m) => monthsBetween(FIRST_MONTH, m) >= 0 && monthsBetween(m, thisMonth) >= 0)
      .map((m) => ({ id: `m-${m}`, label: `${formatMonthJa(m)}を見る`, sub: visibleNav().find((n) => n.path === basePath(here))?.label, icon: 'calendar', run: applyMonth(m) }));

    const storeRows = stores.length > 1 || canSelectAll
      ? [...(canSelectAll ? [{ id: 'all', name: allStoresLabel }] : []), ...stores.map((s) => ({ id: String(s.id), name: s.name }))]
        .map((s) => ({ id: `s-${s.id}`, label: s.name, sub: s.id === storeId ? '表示中' : 'この店舗に切り替え', icon: 'store', run: applyStore(s.id) }))
      : [];

    // スタッフ: 読み込み済みのまとめに出ている人（店長以上）
    const people = new Map();
    if (terms.length && isManagerOrAbove()) {
      for (const d of loadedData('summary:')) for (const r of d.staff || []) if (!people.has(r.key)) people.set(r.key, r);
    }
    const staff = [...people.values()].map((r) => ({
      id: `w-${r.key}`, label: r.name, sub: `${r.storeName || ''}・インセンティブの内訳`, icon: 'user-round',
      run: () => openScope(`/incentives?who=${encodeURIComponent(r.key)}`, storeId !== 'all' && r.storeId !== storeId && isAdminLike() ? { storeId: 'all' } : {}),
    }));

    if (!terms.length) {
      return [
        { title: '操作', items: actions.slice(0, 3) },
        { title: '画面', items: pages },
        storeRows.length ? { title: '店舗', items: storeRows } : null,
      ].filter(Boolean);
    }
    return [
      { title: '月', items: months },
      { title: 'スタッフ', items: staff.filter(hit).slice(0, 8) },
      { title: '店舗', items: storeRows.filter(hit).slice(0, 8) },
      { title: '画面', items: [...pages, ...deep].filter(hit) },
      { title: '操作', items: actions.filter(hit) },
    ].filter((g) => g.items.length);
  }, [query, path, stores, canSelectAll, allStoresLabel, storeId, setStoreId, month, setMonth, thisMonth, theme, setTheme, refresh, openScope, logout]);

  const flat = groups.flatMap((g) => g.items);
  const current = flat[Math.min(active, flat.length - 1)] || null;
  useEffect(() => { setActive(0); }, [query]);
  useEffect(() => {
    const el = listRef.current && listRef.current.querySelector('[aria-selected="true"]');
    if (el) el.scrollIntoView({ block: 'nearest' });
  }, [current && current.id]);

  const pick = (item) => {
    onClose();
    // 閉じる時の履歴の後始末（ui/overlay.js）と重ならないよう、閉じてから移る
    setTimeout(item.run, 0);
  };
  const onKeyDown = (e) => {
    if (e.nativeEvent.isComposing) return; // 変換中の Enter・矢印は候補の操作にしない
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(flat.length - 1, i + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(0, i - 1)); }
    else if (e.key === 'Enter' && current) { e.preventDefault(); pick(current); }
  };

  return createPortal(
    <div className="no-print fixed inset-0 z-[60] flex justify-center sm:p-4 sm:pt-[12vh]" role="dialog" aria-modal="true" aria-label="検索・移動">
      <div className="absolute inset-0 animate-fade-in bg-black/40" onClick={onClose} />
      <div ref={panelRef} className="relative flex max-h-full w-full max-w-xl animate-fade-in flex-col self-start bg-surface shadow-pop safe-top sm:max-h-[70vh] sm:rounded-2xl">
        <div className="flex items-center gap-2 border-b border-line px-4">
          <Icon name="search" size={18} className="shrink-0 text-muted" />
          <input ref={inputRef} type="text" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={onKeyDown}
            role="combobox" aria-expanded="true" aria-controls="quick-jump-list" aria-activedescendant={current ? `qj-${current.id}` : undefined}
            aria-label="画面・店舗・スタッフ・月を探す" placeholder="画面・店舗・スタッフ・「11月」など" autoComplete="off" enterKeyHint="go"
            className="h-14 min-w-0 flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-muted" />
          <button type="button" onClick={onClose} className="shrink-0 rounded-lg px-2 py-1.5 text-xs font-semibold text-ink-2 hover:bg-surface-3">閉じる</button>
        </div>
        <div id="quick-jump-list" ref={listRef} role="listbox" aria-label="候補" className="flex-1 overflow-y-auto overscroll-contain p-2">
          {groups.length === 0 ? <p className="px-3 py-8 text-center text-[13px] text-muted">「{query}」に当たるものはありません</p> : null}
          {groups.map((g) => (
            <div key={g.title} role="group" aria-label={g.title} className="mb-1">
              <div className="px-3 pb-1 pt-2 text-[11px] font-semibold text-muted">{g.title}</div>
              {g.items.map((item) => {
                const on = current && current.id === item.id;
                return (
                  <div key={item.id} id={`qj-${item.id}`} role="option" aria-selected={!!on}
                    onClick={() => pick(item)} onPointerMove={() => { const i = flat.indexOf(item); if (i !== active) setActive(i); }}
                    className={cx('flex min-h-[44px] cursor-pointer items-center gap-3 rounded-xl px-3 py-2', on ? 'bg-brand-50 dark:bg-brand-500/15' : '')}>
                    <Icon name={item.icon} size={17} className={cx('shrink-0', on ? 'text-brand-600 dark:text-brand-300' : 'text-muted')} />
                    <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-ink">{item.label}</span>
                    {item.sub ? <span className="shrink-0 truncate text-xs text-muted">{item.sub}</span> : null}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        <p className="hidden border-t border-line px-4 py-2 text-[11px] text-muted sm:block">↑↓ で選ぶ・Enter で開く・Esc で閉じる</p>
      </div>
    </div>,
    document.body,
  );
}

export default function QuickJump({ open, onClose, path, logout }) {
  return open ? <Panel onClose={onClose} path={path} logout={logout} /> : null;
}
