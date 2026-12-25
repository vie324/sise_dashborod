import { useEffect, useRef, useState } from 'react';
import { FIRST_MONTH, useApp } from '../../app/state.jsx';
import { navigate } from '../../app/router.js';
import { setScopeBar } from '../../app/scope.js';
import { MonthPicker, StorePicker } from '../../ui/pickers.jsx';
import { Badge, Banner, Spinner, cx } from '../../ui/primitives.jsx';
import Icon from '../../ui/Icon.jsx';
import { isAdminLike } from '../../lib/access.js';
import { addMonths, formatMonthJa, monthsBetween } from '../../../shared/dates.js';
import { agoJa, dateJa, dateTimeJa } from '../../lib/format.js';

/**
 * 画面上部の絞り込み（月・店舗）。下のすべての数字がこの範囲で計算される。
 * PC では上に貼り付く。スマホでは下へ送って見えなくなると、上部バーに月・店舗が出る（app/Shell.jsx）
 * @param {object} [data]  サマリなど（いつの数字かを出す）
 * @param {boolean} [loading] 読み直している間（いつの数字かの所に「更新中」と出す）
 * @param {number} [maxAhead] 当月から何ヶ月先まで選べるか（目標設定用）
 * @param {boolean} [showMonth] false なら月を出さない（月で分けない内容の時）
 * @param {string} [rightClassName] 右側の段（data・right）に付けるクラス（スマホでは出さない時など）
 */
export function ScopeBar({ data, loading = false, maxAhead = 0, showMonth = true, showStore = true, right, rightClassName = 'flex', className = '' }) {
  const { month, setMonth, storeId, setStoreId, storeName, stores, canSelectAll, allStoresLabel, thisMonth } = useApp();
  const ref = useRef(null);
  const max = addMonths(thisMonth, maxAhead);

  useEffect(() => {
    const base = { maxAhead, showMonth, showStore };
    setScopeBar({ ...base, hidden: false });
    const el = ref.current;
    if (!el || !window.IntersectionObserver) return () => setScopeBar(null);
    const io = new IntersectionObserver(([e]) => setScopeBar({ ...base, hidden: !e.isIntersecting && e.boundingClientRect.top < 80 }), { rootMargin: '-64px 0px 0px 0px' });
    io.observe(el);
    return () => { io.disconnect(); setScopeBar(null); };
  }, [maxAhead, showMonth, showStore]);

  // 目標の画面で先の月を見た後にほかの画面へ移った時など、この画面で選べない月なら今月にする
  useEffect(() => {
    if (monthsBetween(max, month) > 0) setMonth(max);
  }, [max, month, setMonth]);

  return (
    <>
      {/* 紙に出した時は、選ぶ欄の代わりに月・店舗の名前を出す */}
      <p className="mb-3 hidden text-sm font-bold text-ink print:block">{[showMonth ? formatMonthJa(month) : '', showStore ? (storeId === 'all' ? allStoresLabel : storeName(storeId)) : ''].filter(Boolean).join('・')}</p>
      <div ref={ref} className={cx('no-print mb-3 flex flex-wrap items-center gap-2 sm:mb-4',
        'lg:sticky lg:top-0 lg:z-20 lg:-mx-8 lg:bg-canvas/95 lg:px-8 lg:py-2.5 lg:backdrop-blur', className)}>
        {showMonth ? <MonthPicker value={month} onChange={setMonth} min={FIRST_MONTH} max={max} /> : null}
        {showStore ? <StorePicker value={storeId} onChange={setStoreId} stores={stores} allowAll={canSelectAll} allLabel={allStoresLabel} className="flex-1 sm:flex-none" /> : null}
        {showMonth && month !== thisMonth ? (
          <button type="button" onClick={() => setMonth(thisMonth)}
            className="order-2 inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-brand-700 hover:bg-brand-50 dark:text-brand-200 dark:hover:bg-brand-500/15 sm:order-none">
            <Icon name="undo-2" size={13} />今月へ
          </button>
        ) : null}
        {data || right ? (
          <div className={cx('order-1 min-w-0 grow basis-full flex-wrap items-center justify-between gap-2 sm:order-none sm:basis-0 sm:justify-end', rightClassName)}>
            {data ? <DataStamp data={data} loading={loading} /> : <span />}
            {right}
          </div>
        ) : null}
      </div>
    </>
  );
}

/** 1分ごとに描き直す（「3分前」の表示用） */
function useMinute() {
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((x) => x + 1), 30 * 1000);
    return () => clearInterval(timer);
  }, []);
}

/** いつの数字か。押すと最新にする */
export function DataStamp({ data, loading = false }) {
  const { refresh, refreshing } = useApp();
  useMinute();
  if (!data) return null;
  const busy = loading || refreshing;
  return (
    <span className="flex min-w-0 items-center gap-2 text-xs text-muted">
      {data.mode === 'demo' ? <Badge tone="gold" icon="flask-conical">デモ</Badge> : <span className="hidden sm:inline-flex"><Badge tone="brand" icon="plug">SalonOne</Badge></span>}
      <button type="button" onClick={refresh} disabled={refreshing} title={`${dateJa(data.asOf)}時点の数字（${dateTimeJa(data.generatedAt)} に更新）。押すと最新にします`}
        className="-mx-1.5 inline-flex h-8 min-w-0 items-center gap-1.5 rounded-lg px-1.5 hover:bg-surface-3 hover:text-ink-2">
        {busy ? <Spinner size={12} /> : <Icon name="refresh-cw" size={12} />}
        <span className="truncate">{busy ? `更新中…（${agoJa(data.generatedAt)}の数字）` : `${agoJa(data.generatedAt)}に更新`}</span>
      </button>
    </span>
  );
}

function openSalonOneSettings() {
  try { localStorage.setItem('sise_settings_tab', 'salonone'); } catch (_) { /* noop */ }
  navigate('/settings');
}

const NOTE_TONES = {
  demo: 'border-gold-200 bg-gold-50 text-gold-800 dark:border-gold-500/25 dark:bg-gold-500/10 dark:text-gold-200',
  info: 'border-line bg-surface text-ink-2',
  warn: 'border-[#f1d79a] bg-[#fffaeb] text-[#6d4a00] dark:border-[#fab219]/25 dark:bg-[#fab219]/10 dark:text-[#f6d68f]',
  bad: 'border-[#efc0c0] bg-[#fdf2f2] text-[#8f2121] dark:border-[#d03b3b]/30 dark:bg-[#d03b3b]/10 dark:text-[#f2b0b0]',
};

/** 自動で読み直すまでの秒数（読み上げでは秒数を毎秒読まないよう、最初の文だけ） */
function RetryCountdown({ at }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const left = Math.ceil((at - now) / 1000);
  return <span aria-hidden="true" className="num">{left > 0 ? `（あと ${left}秒）` : '（読み込んでいます）'}</span>;
}

/**
 * SalonOne のデータを読めなかった時の案内。1分あたりの利用上限に当たった時は、自動で読み直すまでの時間を出す（src/lib/hooks.js）
 * @param {Error} error useSummary・useTrend などの error
 */
export function LoadError({ error, title = 'SalonOne のデータを取得できませんでした', className = 'mb-4' }) {
  if (error.retryAt) {
    return (
      <Banner tone="warn" title="SalonOne から 1分間に読み込める回数の上限に達しました" className={className}>
        読み込めた分は残っています。続きを自動で読み込むので、このままお待ちください<RetryCountdown at={error.retryAt} />
      </Banner>
    );
  }
  return <Banner tone="bad" title={title} className={className}>{error.message || String(error)}</Banner>;
}

/**
 * サーバーから返った注意事項（デモ・未連携など）と制度開始前の「試算」の注意。
 * 毎回目に入るものなので 1行に収め、数字の邪魔をしないようにする。
 * @param {boolean} [preview] 制度開始前の月なら「試算」の注意も出す
 */
export function DataWarnings({ data, error, preview = false }) {
  if (error && !data) return <LoadError error={error} />;
  if (!data) return null;
  const admin = isAdminLike();
  const notes = [];
  (data.warnings || []).forEach((w, i) => {
    const key = `${w.code}-${i}`;
    if (w.code === 'demo') {
      notes.push({ key, tone: 'demo', icon: 'flask-conical', text: admin ? 'デモデータを表示中（SalonOne 未接続）' : 'デモデータを表示しています（実際の数字ではありません）', action: admin ? { label: '接続する', onClick: openSalonOneSettings } : null });
    } else if (w.code === 'db' || w.code === 'close') {
      notes.push({ key, tone: 'bad', icon: 'circle-alert', text: w.message });
    } else if (w.code === 'stale') {
      notes.push({ key, tone: 'warn', icon: 'history', text: w.message });
    } else if (w.code === 'splitStaff') {
      notes.push({ key, tone: 'warn', icon: 'users-round', text: w.message.replace(/（設定 > SalonOne連携）。?$/, ''), action: admin ? { label: '合算する', onClick: openSalonOneSettings } : null });
    } else if (w.code === 'unmappedStore' || w.code === 'unmappedShop' || w.code === 'duplicateShop' || w.code === 'unmappedMe') {
      notes.push({ key, tone: 'warn', icon: 'link-2-off', text: w.message.replace(/（設定 > SalonOne連携）。?$/, ''), action: admin && w.code !== 'unmappedMe' ? { label: '対応付ける', onClick: openSalonOneSettings } : null });
    } else {
      // 継続管理・売上分析・他の店舗の実績が取れなかった など
      notes.push({ key, tone: 'warn', icon: 'circle-alert', text: w.message, action: admin ? { label: '接続テスト', onClick: openSalonOneSettings } : null });
    }
  });
  if (preview && data.period && data.period.preview && data.rules) {
    const start = data.rules.startMonth;
    notes.push({ key: 'preview', tone: 'info', icon: 'info', text: `制度開始（${Number(start.slice(0, 4))}年${Number(start.slice(5))}月）前のため、金額は試算です` });
  }
  if (notes.length === 0) return null;
  return (
    <div className="mb-4 flex flex-col gap-1.5 lg:flex-row lg:flex-wrap">
      {notes.map((n) => (
        <div key={n.key} role={n.tone === 'bad' ? 'alert' : 'status'}
          className={cx('flex min-w-0 items-center gap-2 rounded-xl border px-3 py-2 text-xs leading-snug', NOTE_TONES[n.tone])}>
          <Icon name={n.icon} size={14} className="shrink-0" />
          <span className="min-w-0 flex-1">{n.text}</span>
          {n.action ? (
            <button type="button" onClick={n.action.onClick} className="inline-flex shrink-0 items-center gap-0.5 font-semibold underline-offset-2 hover:underline">
              {n.action.label}<Icon name="chevron-right" size={13} />
            </button>
          ) : null}
        </div>
      ))}
    </div>
  );
}
