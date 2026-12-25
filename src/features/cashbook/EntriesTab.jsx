import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import Icon from '../../ui/Icon.jsx';
import { Badge, Button, Card, EmptyState, IconButton, Segmented, Select, Skeleton, cx } from '../../ui/primitives.jsx';
import { StatTile } from '../../ui/stats.jsx';
import { BarList } from '../../ui/charts.jsx';
import { SearchInput } from '../../ui/table.jsx';
import { saveCsv } from '../../lib/csv.js';
import { dateJa, num, signedYen, yen } from '../../lib/format.js';
import { formatMonthJa } from '../../../shared/dates.js';
import { isSalonOneCashEntry } from '../../../shared/cashbook.js';
import { CASH_TYPES, CASH_TYPE_LABEL, PAYMENT_LABEL, TYPE_LABEL, categoryIcon } from './constants.js';
import { balancesByDay, cashbookRows, filterEntries, groupByDate } from './calc.js';
import { ClosedBadge, SignedAmount, StoreTag } from './parts.jsx';

// ============================================================
// 入出金タブ: 月の KPI / 絞り込み / 日ごとの記録（通帳のように、その日の終わりの残高付き）/ カテゴリ別
// ------------------------------------------------------------
// 記録を押すと編集。締め済みの日・SalonOne から取り込んだ記録は、中身を見るだけ
// ============================================================

const CASH_TYPE_ICON = Object.fromEntries(CASH_TYPES.map((c) => [c.value, c.icon]));
const dayId = (date) => `cb-day-${date}`;

function EntryRow({ entry, closed, showStore, storeName, onOpen, onCopy, onDelete }) {
  const income = entry.type === 'income';
  const label = `${entry.category || '記録'} ${yen(entry.amount)}`;
  const cashType = entry.paymentMethod === 'CASH' && entry.cashType && entry.cashType !== 'register' ? entry.cashType : null;
  // SalonOne から取り込んだ記録は金額を SalonOne に合わせるので、ここでは編集させない（削除はできる）
  const fromSalonOne = isSalonOneCashEntry(entry);
  const viewOnly = closed || fromSalonOne;
  // 2行に収める: 1行目 = 摘要（無ければカテゴリ）と金額、2行目 = カテゴリ・お客様・記録者 など
  const sub = [entry.description ? entry.category : '', entry.recorder && !fromSalonOne ? entry.recorder : ''].filter(Boolean).join('・');
  return (
    <li className="relative -mx-2 px-2 transition-colors hover:bg-surface-2 active:bg-surface-2">
      <button type="button" onClick={() => onOpen(entry)} aria-label={`${label} ${viewOnly ? 'の内容を見る' : 'を編集'}`} className="absolute inset-0" />
      <div className="flex items-center gap-3 py-2.5">
        <span className={cx('flex h-9 w-9 shrink-0 items-center justify-center rounded-xl',
          income ? 'bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-200' : 'bg-[#fbe9e9] text-[#9b2525] dark:bg-[#d03b3b]/[0.18] dark:text-[#f3a3a3]')}>
          <Icon name={fromSalonOne ? 'plug' : categoryIcon(entry)} size={16} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-3">
            <p className="min-w-0 truncate text-sm font-semibold text-ink">{entry.description || entry.category || '（内容なし）'}</p>
            <SignedAmount type={entry.type} amount={entry.amount} className="text-[15px]" />
          </div>
          <div className="mt-0.5 flex min-h-[22px] flex-wrap items-center gap-x-1.5 gap-y-1">
            {sub ? <span className="min-w-0 truncate text-xs text-ink-2">{sub}</span> : null}
            {entry.customerName ? <Badge tone="neutral" icon="user">{entry.customerName}</Badge> : null}
            {income && Number(entry.treatmentCount) > 0 ? <Badge tone="info">{num(entry.treatmentCount)}回</Badge> : null}
            {showStore ? <StoreTag name={storeName(entry.store)} /> : null}
            {entry.paymentMethod && entry.paymentMethod !== 'CASH' ? (
              <Badge tone="gold" icon="credit-card">{PAYMENT_LABEL[entry.paymentMethod] || entry.paymentMethod}</Badge>
            ) : null}
            {cashType ? <Badge tone="neutral" icon={CASH_TYPE_ICON[cashType]}>{CASH_TYPE_LABEL[cashType] || cashType}</Badge> : null}
            <Icon name={closed ? 'lock' : fromSalonOne ? 'chevron-right' : 'pencil'} size={13} className="ml-auto text-muted sm:hidden" />
          </div>
        </div>
        <span className="relative hidden w-[68px] shrink-0 items-center justify-end sm:flex">
          {fromSalonOne ? null : <IconButton icon="copy" label={`${label} を複製して記帳`} size="sm" onClick={() => onCopy(entry)} />}
          {closed ? null : <IconButton icon="trash-2" label={`${label} を削除`} size="sm" onClick={() => onDelete(entry)} className="hover:!text-[var(--text-bad)]" />}
        </span>
      </div>
    </li>
  );
}

function DayGroup({ group, balance, isDayClosed, canClose, onCloseDay, showStore, storeName, onOpen, onCopy, onDelete }) {
  const storeIds = [...new Set(group.entries.map((e) => String(e.store || '')).filter(Boolean))];
  const closedCount = storeIds.filter((id) => isDayClosed(group.date, id)).length;
  return (
    <section id={dayId(group.date)} className="scroll-mb-24 scroll-mt-20 border-t border-line pt-3 first:border-t-0 first:pt-0">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="text-sm font-bold text-ink">{dateJa(group.date)}</h3>
        {closedCount > 0 && closedCount === storeIds.length ? <ClosedBadge /> : null}
        {closedCount > 0 && closedCount < storeIds.length ? <Badge tone="neutral" icon="lock">一部締め済み</Badge> : null}
        {canClose ? (
          <button type="button" onClick={() => onCloseDay(group.date)} className="-my-1 inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-brand-700 hover:bg-brand-50 dark:text-brand-200 dark:hover:bg-brand-500/15">
            <Icon name="lock" size={13} />この日を締める
          </button>
        ) : null}
        <p className="ml-auto flex flex-wrap items-center justify-end gap-x-3 text-xs">
          {group.income > 0 ? <SignedAmount type="income" amount={group.income} /> : null}
          {group.expense > 0 ? <SignedAmount type="expense" amount={group.expense} /> : null}
          {balance != null ? <span className="whitespace-nowrap text-muted">残高 <b className="font-bold text-ink-2 num">{yen(balance)}</b></span> : null}
        </p>
      </header>
      <ul className="mt-1 divide-y divide-line">
        {group.entries.map((e) => (
          <EntryRow key={e.id} entry={e} closed={isDayClosed(e.date, e.store)} showStore={showStore} storeName={storeName} onOpen={onOpen} onCopy={onCopy} onDelete={onDelete} />
        ))}
      </ul>
    </section>
  );
}

/** カテゴリ別の内訳。押すと一覧をそのカテゴリだけにする（スマホでは畳んでおく） */
function CategoryPanel({ summary, filter, onPick }) {
  const [open, setOpen] = useState(false);
  const columns = [
    { type: 'income', items: summary.categories.income, total: summary.income, color: undefined },
    { type: 'expense', items: summary.categories.expense, total: summary.expense, color: 'var(--status-serious)' },
  ].filter((c) => c.items.length);
  if (!columns.length) return null;
  return (
    <section className="card min-w-0 lg:order-2" aria-label="カテゴリ別の内訳">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex min-h-[48px] w-full items-center gap-2 !rounded-2xl px-4 text-left text-[13px] font-bold text-ink lg:hidden">
        <Icon name="chart-pie" size={16} className="text-brand-600 dark:text-brand-300" />カテゴリ別の内訳
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={16} className="ml-auto text-muted" />
      </button>
      <h2 className="hidden items-center gap-2 px-4 pt-4 text-[15px] font-bold text-ink lg:flex"><Icon name="chart-pie" size={17} className="text-brand-600 dark:text-brand-300" />カテゴリ別</h2>
      <div className={cx('space-y-5 px-4 pb-4 pt-1 lg:block lg:pt-3', open ? '' : 'hidden')}>
        {columns.map((c) => (
          <div key={c.type}>
            <h3 className="mb-1.5 flex items-baseline justify-between text-xs font-bold text-ink-2">{TYPE_LABEL[c.type]}<span className="text-[13px] text-ink num">{yen(c.total)}</span></h3>
            <BarList
              items={c.items.map((x) => ({ key: x.category, label: x.category, value: x.amount, sub: c.total > 0 ? `${Math.round((x.amount / c.total) * 100)}%` : undefined, color: c.color }))}
              format={yen}
              selected={filter.type === c.type ? filter.category : ''}
              onSelect={(it) => onPick(c.type, it.key)}
            />
          </div>
        ))}
      </div>
    </section>
  );
}

const NO_FILTER = { type: 'all', category: '' };

export default function EntriesTab({
  month, monthEntries, scopeEntries, monthSummary, monthEndBalance, past, loading, isDayClosed, canCloseDay, onCloseDay, showStore, storeName, scopeLabel,
  onOpen, onCopy, onDelete, onAdd, onOpenMenu, canExport, onShowBalance, focus, onFocused,
}) {
  const s = monthSummary;
  const net = s.cashIn - s.cashOut;
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState(NO_FILTER);
  const slowQuery = useDeferredValue(query);
  const filtering = !!query.trim() || filter.type !== 'all' || !!filter.category;
  const clear = () => { setQuery(''); setFilter(NO_FILTER); };

  const rows = useMemo(() => filterEntries(monthEntries, { query: slowQuery, ...filter }, storeName), [monthEntries, slowQuery, filter, storeName]);
  const groups = useMemo(() => groupByDate(rows), [rows]);
  // 絞り込み中は残高を出さない（見えている記録と合わなくなるため）
  const balances = useMemo(() => balancesByDay(scopeEntries, groups.map((g) => g.date)), [scopeEntries, groups]);
  const sums = useMemo(() => rows.reduce((a, e) => { a[e.type] = (a[e.type] || 0) + (Number(e.amount) || 0); return a; }, { income: 0, expense: 0 }), [rows]);

  const counts = useMemo(() => ({
    income: monthEntries.filter((e) => e.type === 'income').length,
    expense: monthEntries.filter((e) => e.type === 'expense').length,
  }), [monthEntries]);
  const categories = [...(filter.type !== 'expense' ? s.categories.income : []), ...(filter.type !== 'income' ? s.categories.expense : [])]
    .map((c) => c.category).filter((c, i, all) => all.indexOf(c) === i);
  const pickType = (type) => setFilter((f) => ({ type, category: type === 'all' || s.categories[type].some((c) => c.category === f.category) ? f.category : '' }));
  const toggleType = (type) => { setQuery(''); setFilter(filter.type === type && !filter.category ? NO_FILTER : { type, category: '' }); };

  // 月を替えたら、その月に無いカテゴリでの絞り込みは外す
  useEffect(() => { if (filter.category && !categories.includes(filter.category)) setFilter((f) => ({ ...f, category: '' })); }, [month]);

  // カレンダーなどから、その日の記録へ
  useEffect(() => {
    if (!focus) return undefined;
    clear();
    const timer = setTimeout(() => {
      onFocused(); // 一度きり（別のタブから戻った時に、また送られないように）
      const el = document.getElementById(dayId(focus.date));
      if (!el) return;
      el.scrollIntoView({ block: 'start', behavior: 'smooth' });
      el.classList.remove('focus-flash');
      void el.offsetWidth;
      el.classList.add('focus-flash');
    }, 80);
    return () => clearTimeout(timer);
  }, [focus]);

  const exportCsv = () => saveCsv(['出納帳', month, scopeLabel, filtering ? '絞り込み' : ''], cashbookRows(rows, {
    storeName, showStore, balances: filtering ? null : balances,
  }));

  return (
    <div className="space-y-4">
      {/* スマホ: 記録がすぐ見えるように、1行にまとめる */}
      <div className="card grid grid-cols-3 divide-x divide-line overflow-hidden sm:hidden">
        {[
          { key: 'income', label: '入金', value: yen(s.cashIn), sub: `${num(counts.income)}件`, icon: 'list-filter', onClick: () => toggleType('income'), aria: '入金の記録だけを表示' },
          { key: 'expense', label: '出金', value: yen(s.cashOut), sub: `${num(counts.expense)}件`, icon: 'list-filter', onClick: () => toggleType('expense'), aria: '出金の記録だけを表示' },
          { key: 'balance', label: past ? '月末の残高' : '残高', value: yen(monthEndBalance), sub: net === 0 ? '増減なし' : `${Number(month.slice(5))}月 ${signedYen(net)}`, icon: 'chevron-right', onClick: onShowBalance, aria: '残高・締めを開く' },
        ].map((k) => (
          <button key={k.key} type="button" onClick={k.onClick} aria-label={`${k.label} ${k.value}。${k.aria}`} aria-pressed={k.key === 'balance' ? undefined : filter.type === k.key}
            className={cx('min-w-0 !rounded-none px-2.5 py-2.5 text-left active:bg-surface-2', filter.type === k.key ? 'bg-surface-2' : '')}>
            <span className="flex items-center justify-between text-[11px] font-semibold text-ink-2">{k.label}<Icon name={k.icon} size={12} className="text-muted" /></span>
            {loading ? <Skeleton className="mt-1.5 h-5 w-16" /> : <span className="mt-0.5 block truncate text-[15px] font-bold text-ink num">{k.value}</span>}
            <span className="block truncate text-[11px] text-muted num">{k.sub}</span>
          </button>
        ))}
      </div>
      <div className="hidden grid-cols-2 gap-3 sm:grid lg:grid-cols-4">
        <StatTile label="入金（現金）" icon="arrow-down-left" value={yen(s.cashIn)} sub={s.income !== s.cashIn ? `現金以外も入れて ${yen(s.income)}` : `${num(counts.income)}件`} loading={loading}
          onClick={() => toggleType('income')} openLabel="入金の記録だけを表示" openIcon="list-filter" />
        <StatTile label="出金（現金）" icon="arrow-up-right" value={yen(s.cashOut)} sub={s.expense !== s.cashOut ? `現金以外も入れて ${yen(s.expense)}` : `${num(counts.expense)}件`} loading={loading}
          onClick={() => toggleType('expense')} openLabel="出金の記録だけを表示" openIcon="list-filter" />
        <StatTile label="差し引き" icon="scale" value={net === 0 ? yen(0) : signedYen(net)} sub={s.treatments ? `施術 ${num(s.treatments)}回` : `${num(s.count)}件の記録`} loading={loading} />
        <StatTile label={past ? '月末の現金残高' : '現金残高'} icon="wallet" value={yen(monthEndBalance)} sub={scopeLabel} loading={loading} onClick={onShowBalance} openLabel="残高・締めを開く" />
      </div>

      <div className="space-y-4 lg:grid lg:grid-cols-[minmax(0,1fr)_300px] lg:items-start lg:gap-4 lg:space-y-0">
        <CategoryPanel summary={s} filter={filter} onPick={(type, category) => {
          setQuery('');
          setFilter(filter.type === type && filter.category === category ? NO_FILTER : { type, category });
        }} />
        <Card className="min-w-0 lg:order-1" title={`${Number(month.slice(5))}月の記録`} icon="list"
          actions={(
            <div className="-my-1 flex items-center">
              {onOpenMenu ? <Button size="sm" variant="ghost" icon="clipboard-list" onClick={onOpenMenu}>メニュー登録</Button> : null}
              {canExport && rows.length ? <Button size="sm" variant="ghost" icon="download" onClick={exportCsv} title="表示中の記録を CSV で保存（お客様のお名前は入りません）">CSV</Button> : null}
            </div>
          )}>
          {monthEntries.length ? (
            <div className="mb-3 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <SearchInput value={query} onChange={setQuery} placeholder="内容・お客様・金額で探す" className="grow basis-full sm:basis-52" />
                <Segmented size="sm" value={filter.type} onChange={pickType} ariaLabel="入金か出金か" options={[
                  { value: 'all', label: 'すべて' }, { value: 'income', label: '入金', count: counts.income }, { value: 'expense', label: '出金', count: counts.expense },
                ]} />
                {categories.length > 1 ? (
                  <Select value={filter.category} onChange={(e) => setFilter((f) => ({ ...f, category: e.target.value }))} aria-label="カテゴリで絞り込み" className="h-9 !w-auto min-w-0 flex-1 !py-0 !text-[13px] sm:max-w-[11rem]">
                    <option value="">すべてのカテゴリ</option>
                    {categories.map((c) => <option key={c} value={c}>{c}</option>)}
                  </Select>
                ) : null}
              </div>
              {filtering ? (
                <div className="flex animate-fade-in flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-surface-2 px-3 py-1.5 text-xs" aria-live="polite">
                  <span className="font-semibold text-ink">{num(rows.length)}件</span>
                  {sums.income ? <SignedAmount type="income" amount={sums.income} /> : null}
                  {sums.expense ? <SignedAmount type="expense" amount={sums.expense} /> : null}
                  <button type="button" onClick={clear} className="-mr-1.5 ml-auto inline-flex h-7 items-center gap-1 rounded-lg px-1.5 font-semibold text-brand-700 hover:bg-brand-50 dark:text-brand-200 dark:hover:bg-brand-500/15"><Icon name="x" size={13} />絞り込みを外す</button>
                </div>
              ) : null}
            </div>
          ) : null}

          {loading && monthEntries.length === 0 ? (
            <div className="space-y-3" aria-busy="true">
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
            </div>
          ) : monthEntries.length === 0 ? (
            <EmptyState icon="book-open" title={`${formatMonthJa(month)}の記録はありません`} message="入金・出金を記録すると、ここに日ごとに並びます。"
              action={onAdd ? <div className="flex gap-2"><Button variant="primary" size="sm" icon="plus" onClick={() => onAdd('income')}>入金</Button><Button size="sm" icon="minus" onClick={() => onAdd('expense')}>出金</Button></div> : null} />
          ) : groups.length === 0 ? (
            <EmptyState compact icon="search" title="当てはまる記録がありません" action={<Button size="sm" onClick={clear}>絞り込みを外す</Button>} />
          ) : (
            <div className="space-y-3">
              {groups.map((g) => (
                <DayGroup key={g.date} group={g} balance={filtering ? null : balances.get(g.date)} isDayClosed={isDayClosed} canClose={!filtering && canCloseDay(g.date)} onCloseDay={onCloseDay}
                  showStore={showStore} storeName={storeName} onOpen={onOpen} onCopy={onCopy} onDelete={onDelete} />
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
