import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icon.jsx';
import { cx, IconButton, Modal, Select } from './primitives.jsx';
import { useFocusTrap, useOverlay } from './overlay.js';
import { addMonths, formatMonthJa, monthOf, monthsBetween, todayJst } from '../../shared/dates.js';

const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

/** 1年分の月の一覧。選べない月は押せない。今月には印を付ける */
export function MonthGrid({ value, onPick, min, max, today = monthOf(todayJst()) }) {
  const [year, setYear] = useState(() => Number(value.slice(0, 4)));
  const minYear = min ? Number(min.slice(0, 4)) : year - 1;
  const maxYear = max ? Number(max.slice(0, 4)) : year + 1;
  const allowed = (m) => (!min || monthsBetween(min, m) >= 0) && (!max || monthsBetween(m, max) >= 0);
  const quick = [
    { label: '今月', month: today },
    { label: '先月', month: addMonths(today, -1) },
    { label: '来月', month: addMonths(today, 1) },
  ].filter((q) => allowed(q.month));
  return (
    <div>
      <div className="flex items-center justify-between">
        <IconButton icon="chevron-left" label="前の年" size="sm" disabled={year <= minYear} onClick={() => setYear(year - 1)} />
        <span className="text-sm font-bold text-ink num" aria-live="polite">{year}年</span>
        <IconButton icon="chevron-right" label="次の年" size="sm" disabled={year >= maxYear} onClick={() => setYear(year + 1)} />
      </div>
      <div className="mt-2 grid grid-cols-4 gap-1.5">
        {MONTHS.map((n) => {
          const m = `${year}-${String(n).padStart(2, '0')}`;
          const on = m === value;
          return (
            <button key={m} type="button" disabled={!allowed(m)} onClick={() => onPick(m)} aria-pressed={on} aria-label={formatMonthJa(m)}
              {...(on ? { 'data-autofocus': true } : {})}
              className={cx('relative flex h-11 items-center justify-center rounded-xl text-sm font-semibold transition-colors num disabled:opacity-30',
                on ? 'bg-brand-600 text-white dark:bg-brand-500' : 'text-ink hover:bg-surface-3 disabled:hover:bg-transparent')}>
              {n}月
              {m === today ? <span className={cx('absolute bottom-1 h-1 w-1 rounded-full', on ? 'bg-white' : 'bg-brand-500')} aria-hidden="true" /> : null}
            </button>
          );
        })}
      </div>
      {quick.length ? (
        <div className="mt-3 flex flex-wrap gap-1.5 border-t border-line pt-3">
          {quick.map((q) => (
            <button key={q.label} type="button" onClick={() => onPick(q.month)}
              className="inline-flex h-8 items-center rounded-lg bg-surface-3 px-3 text-xs font-semibold text-ink-2 hover:text-ink">
              {q.label}<span className="ml-1 font-normal text-muted num">{Number(q.month.slice(5))}月</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** ボタンのすぐ下に出す小さな窓（PC）。置き場所は開いた時のボタンの位置から決める */
export function Popover({ anchorRef, onClose, children, label, width = 288 }) {
  const panelRef = useRef(null);
  const [pos, setPos] = useState(null);
  useOverlay(true, onClose);
  useFocusTrap(true, panelRef);
  useLayoutEffect(() => {
    const a = anchorRef.current;
    const p = panelRef.current;
    if (!a || !p) return;
    const r = a.getBoundingClientRect();
    const h = p.offsetHeight;
    const below = r.bottom + 6 + h <= window.innerHeight;
    setPos({
      left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)),
      top: below ? r.bottom + 6 : Math.max(8, r.top - h - 6),
    });
  }, [anchorRef, width]);
  // 画面の大きさが変わったら置き場所がずれるので閉じる
  useEffect(() => {
    window.addEventListener('resize', onClose);
    return () => window.removeEventListener('resize', onClose);
  }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-[65]" role="dialog" aria-modal="true" aria-label={label}>
      <div className="absolute inset-0" onClick={onClose} />
      <div ref={panelRef} style={{ width, ...(pos || { visibility: 'hidden', left: 0, top: 0 }) }}
        className={cx('absolute rounded-2xl border border-line bg-surface p-3 shadow-pop', pos ? 'animate-rise-in' : '')}>
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function MonthPicker({ value, onChange, min, max, className = '' }) {
  const canPrev = !min || monthsBetween(min, value) > 0;
  const canNext = !max || monthsBetween(value, max) > 0;
  const [open, setOpen] = useState(null); // null | 'sheet' | 'popover'
  const anchorRef = useRef(null);
  const close = () => setOpen(null);
  const grid = <MonthGrid value={value} min={min} max={max} onPick={(m) => { close(); if (m !== value) onChange(m); }} />;
  return (
    <div className={cx('inline-flex h-10 shrink-0 items-center rounded-xl border border-line bg-surface shadow-card', className)}>
      <button type="button" className="flex h-full w-9 items-center justify-center rounded-l-xl text-ink-2 hover:bg-surface-2 disabled:opacity-30"
        onClick={() => onChange(addMonths(value, -1))} disabled={!canPrev} aria-label="前の月">
        <Icon name="chevron-left" size={16} />
      </button>
      <button type="button" ref={anchorRef} onClick={() => setOpen(window.innerWidth >= 640 ? 'popover' : 'sheet')} aria-haspopup="dialog" title="月を選ぶ"
        className="flex h-full min-w-[96px] items-center justify-center gap-0.5 px-1 text-sm font-bold text-ink num hover:bg-surface-2">
        <span aria-live="polite">{formatMonthJa(value)}</span>
        <Icon name="chevron-down" size={13} className="text-muted" />
      </button>
      <button type="button" className="flex h-full w-9 items-center justify-center rounded-r-xl text-ink-2 hover:bg-surface-2 disabled:opacity-30"
        onClick={() => onChange(addMonths(value, 1))} disabled={!canNext} aria-label="次の月">
        <Icon name="chevron-right" size={16} />
      </button>
      {open === 'popover' ? <Popover anchorRef={anchorRef} onClose={close} label="月を選ぶ">{grid}</Popover> : null}
      <Modal open={open === 'sheet'} onClose={close} title="月を選ぶ" size="sm">{grid}</Modal>
    </div>
  );
}

export function StorePicker({ value, onChange, stores, allowAll, allLabel = '全店舗', className = '' }) {
  if (!stores || (stores.length <= 1 && !allowAll)) {
    const only = stores && stores[0];
    return only ? (
      <span className={cx('inline-flex h-10 min-w-0 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-sm font-semibold text-ink shadow-card', className)}>
        <Icon name="store" size={15} className="shrink-0 text-muted" /><span className="truncate">{only.name}</span>
      </span>
    ) : null;
  }
  return (
    <div className={cx('relative min-w-0', className)}>
      <Icon name="store" size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
      <Select value={value} onChange={(e) => onChange(e.target.value)} className="h-10 !py-0 pl-9 font-semibold shadow-card" aria-label="店舗">
        {allowAll ? <option value="all">{allLabel}</option> : null}
        {stores.map((s) => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
      </Select>
    </div>
  );
}

/** 店舗を一覧から選ぶ（上部バーから開くシート・すばやい移動用） */
export function StoreList({ value, onPick, stores, allowAll, allLabel = '全店舗' }) {
  const rows = [...(allowAll ? [{ id: 'all', name: allLabel }] : []), ...stores.map((s) => ({ id: String(s.id), name: s.name }))];
  return (
    <div className="grid grid-cols-2 gap-1.5">
      {rows.map((s) => {
        const on = s.id === value;
        return (
          <button key={s.id} type="button" onClick={() => onPick(s.id)} aria-pressed={on}
            className={cx('flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 py-2 text-left text-[13px] font-semibold',
              on ? 'border-brand-600 bg-brand-50 text-brand-800 dark:border-brand-400 dark:bg-brand-500/15 dark:text-brand-100' : 'border-line text-ink hover:bg-surface-2')}>
            <span className="min-w-0 flex-1 truncate">{s.name}</span>
            {on ? <Icon name="check" size={15} className="shrink-0" /> : null}
          </button>
        );
      })}
    </div>
  );
}
