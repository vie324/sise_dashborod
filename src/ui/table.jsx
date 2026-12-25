import { useMemo, useState } from 'react';
import Icon from './Icon.jsx';
import { cx, Input, Select } from './primitives.jsx';
import { compareBy } from '../lib/sort.js';

// ============================================================
// 表の並べ替え・絞り込み
// ------------------------------------------------------------
//   const sort = useSort('home.staff', COLUMNS, 'sales');
//   <SortTh sort={sort} id="sales" />   見出しを押すと並べ替え（PC の表）
//   <SortSelect sort={sort} />          スマホのカードの一覧用
//   sort.apply(rows)                    並べ替えた行
// COLUMNS: { [id]: { label, value: (row) => number|string|null, asc?: 小さい順・あいうえお順から始める列 } }
// 値が無い行（— と出す所）は、どちらの向きでも最後に置く
// ============================================================

const remembered = new Map(); // 一覧の名前 → { id, desc }（別の画面から戻っても、並べ替えたまま）

/**
 * @param {string} name 一覧の名前
 * @param {string} initial 最初に並べる列（空なら元の順のまま）
 */
export function useSort(name, columns, initial = '') {
  const first = { id: initial, desc: !!(initial && !columns[initial].asc) };
  const [state, setState] = useState(() => remembered.get(name) || first);
  const cur = columns[state.id] ? state : first;
  return useMemo(() => {
    const set = (next) => { remembered.set(name, next); setState(next); };
    return {
      columns,
      id: cur.id,
      desc: cur.desc,
      isInitial: cur.id === initial && cur.desc === first.desc,
      set,
      // 同じ列をもう一度押すと逆順。最初の向きは列ごと（数字は大きい順、名前はあいうえお順から）
      toggle: (id) => set({ id, desc: cur.id === id ? !cur.desc : !columns[id].asc }),
      apply: (rows) => (cur.id ? [...rows].sort(compareBy(columns[cur.id].value, cur.desc)) : rows),
    };
  }, [name, columns, cur.id, cur.desc, initial]);
}

/** 並べ替えられる見出し */
export function SortTh({ sort, id, align = 'right', className = '', children }) {
  const on = sort.id === id;
  return (
    <th className={cx(align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : '', className)}
      aria-sort={on ? (sort.desc ? 'descending' : 'ascending') : undefined}>
      <button type="button" onClick={() => sort.toggle(id)} title={`${sort.columns[id].label}で並べ替え`}
        className={cx('-mx-1 inline-flex items-center gap-0.5 rounded px-1 py-0.5 hover:text-ink', align === 'right' ? 'flex-row-reverse' : '', on ? 'text-ink' : '')}>
        {children || sort.columns[id].label}
        <Icon name={on ? (sort.desc ? 'arrow-down' : 'arrow-up') : 'chevrons-up-down'} size={12} className={on ? 'text-brand-600 dark:text-brand-300' : 'opacity-40'} />
      </button>
    </th>
  );
}

/** 並べ替えの選択（スマホのカードの一覧用。向きは右のボタンで逆にする） */
export function SortSelect({ sort, className = '' }) {
  return (
    <div className={cx('flex min-w-0 items-center gap-1', className)}>
      <Select value={sort.id} onChange={(e) => sort.set({ id: e.target.value, desc: !sort.columns[e.target.value].asc })}
        aria-label="並べ替え" className="h-9 !py-0 !text-[13px] font-semibold">
        {Object.entries(sort.columns).map(([id, c]) => <option key={id} value={id}>{c.label}順</option>)}
      </Select>
      <button type="button" onClick={() => sort.set({ id: sort.id, desc: !sort.desc })} aria-label={sort.desc ? '小さい順にする' : '大きい順にする'} title={sort.desc ? '大きい順' : '小さい順'}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line bg-surface text-ink-2">
        <Icon name={sort.desc ? 'arrow-down-wide-narrow' : 'arrow-up-narrow-wide'} size={16} />
      </button>
    </div>
  );
}

/** 一覧の絞り込み（入力中の文字を消すボタン付き） */
export function SearchInput({ value, onChange, placeholder = '名前で絞り込み', label, className = '' }) {
  return (
    <div className={cx('relative min-w-0', className)}>
      <Icon name="search" size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
      <Input type="text" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={label || placeholder} enterKeyHint="search" autoComplete="off"
        onKeyDown={(e) => { if (e.key === 'Escape' && value) { e.stopPropagation(); e.nativeEvent.stopImmediatePropagation(); onChange(''); } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur(); }}
        className="h-9 !py-0 !pl-9 !pr-9" />
      {value ? (
        <button type="button" onClick={() => onChange('')} aria-label="絞り込みを消す" className="absolute right-1 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-muted hover:text-ink">
          <Icon name="circle-x" size={15} />
        </button>
      ) : null}
    </div>
  );
}

/** 長い一覧を最初は上から top 件だけにする時の「すべて見る」 */
export function ShowAll({ total, top, all, onToggle, unit = '名', className = '' }) {
  if (total <= top) return null;
  return (
    <div className={cx('border-t border-line px-4 py-2 text-center', className)}>
      <button type="button" onClick={onToggle} className="inline-flex h-9 items-center gap-1 rounded-lg px-3 text-[13px] font-semibold text-brand-700 hover:bg-brand-50 dark:text-brand-200 dark:hover:bg-brand-500/15">
        {all ? `上から ${top}${unit}だけにする` : `すべて見る（${total}${unit}）`}<Icon name={all ? 'chevron-up' : 'chevron-down'} size={14} />
      </button>
    </div>
  );
}
