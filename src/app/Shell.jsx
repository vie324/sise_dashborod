import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import Icon from '../ui/Icon.jsx';
import { cx, IconButton, Modal } from '../ui/primitives.jsx';
import { MonthGrid, StoreList } from '../ui/pickers.jsx';
import { useFocusTrap, useOverlay, useSwipeToClose } from '../ui/overlay.js';
import { visibleNav } from './nav.js';
import { navigate } from './router.js';
import { useScopeBar } from './scope.js';
import { FIRST_MONTH, useApp } from './state.jsx';
import { adminLogout } from './logout.js';
import QuickJump from './QuickJump.jsx';
import PullToRefresh from './PullToRefresh.jsx';
import { useAttention } from '../features/shared/attention.js';
import { ROLE_LABELS, currentRole, displayName } from '../lib/access.js';
import { useIsFetching } from '../lib/hooks.js';
import { useNewVersion } from '../lib/version.js';
import { addMonths, formatMonthJa } from '../../shared/dates.js';

// ロゴ画像は正方形の中央にワードマークがあるので、上下を切り取って横長に見せる。
// ダーク時は文字が黒のため反転＋色相を戻して緑を保つ。
function Logo({ compact = false }) {
  return (
    <div className="flex items-center gap-2">
      <div className={cx('overflow-hidden', compact ? 'h-7 w-[72px]' : 'h-9 w-[92px]')} aria-label="si'se">
        <img src="/images/logo.png" alt="si'se" className={cx('max-w-none dark:[filter:invert(1)_hue-rotate(180deg)]', compact ? '-mt-[22px] w-[72px]' : '-mt-[28px] w-[92px]')} />
      </div>
      {!compact ? <span className="mt-1 text-[10px] font-semibold tracking-[0.14em] text-muted">DASHBOARD</span> : null}
    </div>
  );
}

function UserChip() {
  const r = currentRole();
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-100 text-[13px] font-bold text-brand-800 dark:bg-brand-500/20 dark:text-brand-100">
        {displayName().slice(0, 1)}
      </div>
      <div className="min-w-0 leading-tight">
        <div className="truncate text-[13px] font-semibold text-ink">{displayName()}</div>
        <div className="text-[11px] text-muted">{ROLE_LABELS[r] || r}</div>
      </div>
    </div>
  );
}

export const THEME_NEXT = { system: 'light', light: 'dark', dark: 'system' };
export const THEME_LABEL = { system: '端末に合わせる', light: 'ライト', dark: 'ダーク' };

function ThemeToggle() {
  const { theme, setTheme } = useApp();
  const icon = theme === 'dark' ? 'moon' : theme === 'light' ? 'sun' : 'monitor';
  return <IconButton icon={icon} label={`表示: ${THEME_LABEL[theme] || THEME_LABEL.system}（クリックで切り替え）`} size="sm" onClick={() => setTheme(THEME_NEXT[theme] || 'light')} />;
}

/** 件数の印（やることの数） */
function CountBadge({ count, dot = false, className = '' }) {
  if (!count) return null;
  if (dot) return <span className={cx('h-2 w-2 rounded-full bg-[#d03b3b] ring-2 ring-surface', className)} aria-hidden="true" />;
  return (
    <span className={cx('inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#d03b3b] px-1 text-[10.5px] font-bold leading-none text-white num', className)}>
      {count > 99 ? '99+' : count}<span className="sr-only">件</span>
    </span>
  );
}

/** 読み込んでいる間、画面の上に出す細い線（すぐ終わる時は出さない） */
function LoadingLine() {
  const fetching = useIsFetching();
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!fetching) { setShow(false); return undefined; }
    const timer = setTimeout(() => setShow(true), 250);
    return () => clearTimeout(timer);
  }, [fetching]);
  if (!show) return null;
  return (
    <span className="pointer-events-none absolute inset-x-0 bottom-0 block h-0.5 translate-y-full overflow-hidden lg:translate-y-0" role="progressbar" aria-label="最新の数字を読み込んでいます">
      <span className="block h-full w-1/3 animate-loading-line rounded-full bg-brand-500" />
    </span>
  );
}

const subscribeOnline = (fn) => {
  window.addEventListener('online', fn);
  window.addEventListener('offline', fn);
  return () => { window.removeEventListener('online', fn); window.removeEventListener('offline', fn); };
};
const useOnline = () => useSyncExternalStore(subscribeOnline, () => navigator.onLine !== false);

/** 通信できない・新しい版がある の案内 */
function Notices({ className = '' }) {
  const online = useOnline();
  const newVersion = useNewVersion();
  if (online && !newVersion) return null;
  return (
    <div className={cx('text-xs font-semibold', className)} role="status">
      {!online ? (
        <p className="flex items-center gap-2 bg-[#fff4d6] px-4 py-2 text-[#7a5300] dark:bg-[#3a2e10] dark:text-[#f9d27a]">
          <Icon name="wifi-off" size={14} className="shrink-0" /><span>オフラインです。前に読み込んだ内容を表示しています</span>
        </p>
      ) : (
        <button type="button" onClick={() => window.location.reload()}
          className="flex w-full items-center gap-2 bg-brand-600 px-4 py-2 text-left text-white hover:bg-brand-700">
          <Icon name="sparkles" size={14} className="shrink-0" /><span className="min-w-0 flex-1">新しい版があります</span>
          <span className="inline-flex items-center gap-1 rounded-md bg-white/20 px-2 py-0.5">更新する</span>
        </button>
      )}
    </div>
  );
}

/** 上部バーから月・店舗を選ぶ（スマホで、画面の絞り込みの帯が見えない時） */
function ScopeSheet({ open, onClose, bar }) {
  const { month, setMonth, storeId, setStoreId, stores, canSelectAll, allStoresLabel, thisMonth } = useApp();
  const pickMonth = !bar || bar.showMonth;
  const pickStore = bar && bar.showStore && (stores.length > 1 || canSelectAll);
  const done = () => { onClose(); window.scrollTo({ top: 0 }); };
  return (
    <Modal open={open} onClose={onClose} title={!pickMonth ? '表示する店舗' : pickStore ? '表示する月と店舗' : '表示する月'} size="sm">
      {pickMonth ? <MonthGrid value={month} min={FIRST_MONTH} max={addMonths(thisMonth, (bar && bar.maxAhead) || 0)} onPick={(m) => { setMonth(m); done(); }} /> : null}
      {pickStore ? (
        <div className={pickMonth ? 'mt-4 border-t border-line pt-4' : ''}>
          <StoreList value={storeId} stores={stores} allowAll={canSelectAll} allLabel={allStoresLabel} onPick={(id) => { setStoreId(id); done(); }} />
        </div>
      ) : null}
    </Modal>
  );
}

/** 「その他」のメニュー（スマホ） */
function MoreSheet({ open, onClose, items, isActive, counts, logout, onSearch }) {
  const panelRef = useRef(null);
  useOverlay(open, onClose);
  useFocusTrap(open, panelRef);
  const swipe = useSwipeToClose(panelRef, onClose);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="その他のメニュー">
      <div className="absolute inset-0 animate-fade-in bg-black/40" onClick={onClose} />
      <div ref={panelRef} className="absolute inset-x-0 bottom-0 animate-sheet-up rounded-t-2xl bg-surface p-4 shadow-pop safe-bottom">
        <div {...swipe} className="-mx-4 -mt-4 touch-none px-4 pb-4 pt-3">
          <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-line-strong" />
          <div className="flex items-center justify-between">
            <UserChip />
            <div className="flex items-center gap-1">
              <ThemeToggle />
              {logout ? <IconButton icon="log-out" label="ログアウト" size="sm" onClick={logout} /> : null}
            </div>
          </div>
        </div>
        <button type="button" onClick={onSearch} className="mb-3 flex h-11 w-full items-center gap-2 rounded-xl border border-line bg-surface-2 px-3 text-left text-[13px] text-muted">
          <Icon name="search" size={16} />画面・店舗・スタッフ・月を探す
        </button>
        <div className="grid grid-cols-3 gap-2 pb-2">
          {items.map((n) => (
            <button key={n.path} type="button" onClick={() => { onClose(); navigate(n.path); }}
              className={cx('relative flex flex-col items-center gap-2 rounded-xl border px-2 py-3.5 text-xs font-semibold',
                isActive(n.path) ? 'border-brand-300 bg-brand-50 text-brand-800 dark:border-brand-500/40 dark:bg-brand-500/15 dark:text-brand-100' : 'border-line text-ink-2')}>
              <Icon name={n.icon} size={22} />
              {n.label}
              <CountBadge count={counts[n.path]} className="absolute right-1.5 top-1.5" />
            </button>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default function Shell({ path, title, adminSession, children }) {
  const { month, storeId, storeName, refresh, refreshing } = useApp();
  const nav = visibleNav();
  const counts = useAttention().counts;
  const bar = useScopeBar();
  const [moreOpen, setMoreOpen] = useState(false);
  const [scopeOpen, setScopeOpen] = useState(false);
  const [jumpOpen, setJumpOpen] = useState(false);
  const logout = adminLogout(adminSession);
  const isActive = (p) => (p === '/' ? path === '/' : path.startsWith(p));
  const mobileItems = nav.filter((n) => n.mobile);
  const moreItems = nav.filter((n) => !n.mobile);
  const moreActive = moreItems.some((n) => isActive(n.path));
  const showScope = !!bar && bar.hidden;

  // Ctrl（Command）+ K ですばやい移動
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setJumpOpen(true);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="min-h-screen lg:pl-60 print:pl-0">
      {/* サイドバー（デスクトップ） */}
      <aside className="no-print fixed inset-y-0 left-0 z-40 hidden w-60 flex-col border-r border-line bg-surface lg:flex">
        <div className="px-5 pb-3 pt-5"><Logo /></div>
        <div className="px-3 pb-3">
          <button type="button" onClick={() => setJumpOpen(true)}
            className="flex h-9 w-full items-center gap-2 rounded-xl border border-line bg-surface-2 px-3 text-left text-[13px] text-muted transition-colors hover:border-line-strong hover:text-ink-2">
            <Icon name="search" size={15} />
            <span className="flex-1">検索・移動</span>
            <kbd className="rounded border border-line bg-surface px-1.5 text-[10px] font-semibold leading-5">{/Mac|iPhone|iPad/.test(navigator.platform || '') ? '⌘' : 'Ctrl'} K</kbd>
          </button>
        </div>
        <nav className="flex-1 space-y-0.5 overflow-y-auto px-3" aria-label="メインメニュー">
          {nav.map((n) => (
            <a
              key={n.path}
              href={`#${n.path}`}
              aria-current={isActive(n.path) ? 'page' : undefined}
              className={cx(
                'flex items-center gap-3 rounded-xl px-3 py-2.5 text-[14px] font-semibold transition-colors',
                isActive(n.path) ? 'bg-brand-50 text-brand-800 dark:bg-brand-500/15 dark:text-brand-100' : 'text-ink-2 hover:bg-surface-2 hover:text-ink',
              )}
            >
              <Icon name={n.icon} size={18} className={isActive(n.path) ? 'text-brand-600 dark:text-brand-300' : 'text-muted'} />
              <span className="flex-1">{n.label}</span>
              <CountBadge count={counts[n.path]} />
            </a>
          ))}
        </nav>
        <Notices className="mx-3 mb-3 overflow-hidden rounded-xl" />
        <div className="border-t border-line p-4">
          <UserChip />
          <div className="mt-3 flex items-center gap-1">
            <ThemeToggle />
            <IconButton icon="refresh-cw" label="最新のデータに更新" size="sm" onClick={refresh} disabled={refreshing} className={refreshing ? 'animate-spin' : ''} />
            {logout ? <IconButton icon="log-out" label="ログアウト" size="sm" onClick={logout} /> : null}
          </div>
        </div>
      </aside>

      {/* 上部バー（モバイル）。絞り込みの帯が見えない時は、画面名の代わりに月・店舗を出す */}
      <header className="no-print sticky top-0 z-30 border-b border-line bg-surface/95 backdrop-blur safe-top lg:hidden">
        <div className="flex h-14 items-center justify-between gap-2 pl-4 pr-2">
          {showScope ? (
            <button type="button" onClick={() => setScopeOpen(true)} aria-haspopup="dialog"
              className="-ml-2 flex h-10 min-w-0 animate-fade-in items-center gap-1 rounded-xl px-2 text-left active:bg-surface-2">
              <span className="min-w-0 truncate text-[15px] font-bold text-ink num">
                {bar.showMonth ? formatMonthJa(month) : null}{bar.showStore ? <span className={bar.showMonth ? 'text-[13px] font-semibold text-ink-2' : ''}>{bar.showMonth ? '・' : ''}{storeName(storeId)}</span> : null}
              </span>
              <Icon name="chevron-down" size={16} className="shrink-0 text-muted" />
            </button>
          ) : (
            <div className="flex min-w-0 items-center gap-2.5">
              <Logo compact />
              <span className="truncate text-[15px] font-bold text-ink">{title}</span>
            </div>
          )}
          <div className="flex shrink-0 items-center">
            <IconButton icon="search" label="検索・移動" onClick={() => setJumpOpen(true)} />
            <IconButton icon="refresh-cw" label="最新のデータに更新" onClick={refresh} disabled={refreshing} className={refreshing ? 'animate-spin' : ''} />
          </div>
        </div>
        <Notices />
        <LoadingLine />
      </header>

      {/* 読み込み中の線（デスクトップ） */}
      <div className="no-print pointer-events-none fixed inset-x-0 left-60 top-0 z-30 hidden h-0.5 lg:block"><LoadingLine /></div>

      <main className="mx-auto w-full max-w-[1200px] px-4 pb-28 pt-4 sm:px-6 sm:pt-6 lg:px-8 lg:pb-12 lg:pt-8">
        {children}
      </main>

      {/* 下部タブ（モバイル）。今いる画面はアイコンの後ろの帯で示す。今いる画面をもう一度押すと先頭へ */}
      <nav className="no-print fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 shadow-[0_-4px_16px_-8px_rgb(16_24_20/0.12)] backdrop-blur safe-bottom lg:hidden" aria-label="メインメニュー">
        <div className="mx-auto grid max-w-lg" style={{ gridTemplateColumns: `repeat(${mobileItems.length + 1}, minmax(0, 1fr))` }}>
          {mobileItems.map((n) => {
            const active = isActive(n.path);
            return (
              <a key={n.path} href={`#${n.path}`} aria-current={active ? 'page' : undefined}
                onClick={(e) => { if (path === n.path) { e.preventDefault(); window.scrollTo({ top: 0, behavior: 'smooth' }); } }}
                className={cx('flex h-16 flex-col items-center justify-center gap-1 whitespace-nowrap text-[10.5px] font-semibold tracking-tight transition-colors',
                  active ? 'text-brand-800 dark:text-brand-100' : 'text-muted active:text-ink-2')}>
                <span className={cx('relative flex h-8 w-14 items-center justify-center rounded-full transition-colors', active ? 'bg-brand-100 dark:bg-brand-500/25' : '')}>
                  <Icon name={n.icon} size={20} strokeWidth={active ? 2.2 : 1.8} />
                  <CountBadge count={counts[n.path]} className="absolute -top-0.5 right-1.5" />
                </span>
                {n.label}
              </a>
            );
          })}
          <button type="button" onClick={() => setMoreOpen(true)} aria-haspopup="dialog"
            className={cx('flex h-16 flex-col items-center justify-center gap-1 whitespace-nowrap text-[10.5px] font-semibold tracking-tight', moreActive ? 'text-brand-800 dark:text-brand-100' : 'text-muted')}>
            <span className={cx('relative flex h-8 w-14 items-center justify-center rounded-full', moreActive ? 'bg-brand-100 dark:bg-brand-500/25' : '')}>
              <Icon name="ellipsis" size={20} />
              <CountBadge dot count={moreItems.reduce((s, n) => s + (counts[n.path] || 0), 0)} className="absolute right-3 top-0.5" />
            </span>
            その他
          </button>
        </div>
      </nav>

      <MoreSheet open={moreOpen} onClose={() => setMoreOpen(false)} items={moreItems} isActive={isActive} counts={counts} logout={logout}
        onSearch={() => { setMoreOpen(false); setJumpOpen(true); }} />
      <ScopeSheet open={scopeOpen} onClose={() => setScopeOpen(false)} bar={bar} />
      <QuickJump open={jumpOpen} onClose={() => setJumpOpen(false)} path={path} logout={logout} />
      <PullToRefresh onRefresh={refresh} refreshing={refreshing} />
    </div>
  );
}
