import { useState } from 'react';
import Icon from '../../ui/Icon.jsx';
import { Badge, Button, Card, EmptyState, Skeleton, cx } from '../../ui/primitives.jsx';
import { dateJa, yen } from '../../lib/format.js';
import { formatMonthJa } from '../../../shared/dates.js';
import { CASH_TYPES } from './constants.js';
import { EMPTY_BALANCE } from './calc.js';
import { ClosedBadge, SignedAmount } from './parts.jsx';
import CloseCalendar from './CloseCalendar.jsx';

// ============================================================
// 残高・締めタブ: 締め忘れ / 現金残高（金庫・小口現金・レジ）/ 店舗別 / 締めのカレンダーと履歴
// ============================================================

const CLOSES_FIRST = 10; // 締めの履歴で最初に出す件数

const timeOf = (iso) => {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
  } catch (_) {
    return '';
  }
};

/** 締め忘れの日。押すと、その日の締めを開く */
function MissedNotice({ missed, showStore, storeName, onClose }) {
  if (!missed.length) return null;
  const total = missed.reduce((a, m) => a + m.days.length, 0);
  return (
    <section aria-label="締め忘れの日" className="card animate-fade-in border-[#f1d79a] bg-[#fffaeb] p-4 dark:border-[#fab219]/30 dark:bg-[#fab219]/10">
      <h2 className="flex items-center gap-2 text-[13px] font-bold text-[#6d4a00] dark:text-[#f6d68f]">
        <Icon name="triangle-alert" size={16} className="shrink-0" />日次締めをしていない日が {total}日 あります
      </h2>
      <div className="mt-2.5 space-y-2.5">
        {missed.map((m) => (
          <div key={m.storeId} className="flex flex-wrap items-center gap-1.5">
            {showStore ? <span className="mr-1 min-w-[4rem] text-xs font-semibold text-ink">{storeName(m.storeId)}</span> : null}
            {m.days.map((d) => (
              <button key={d} type="button" onClick={() => onClose(m.storeId, d)} aria-label={`${showStore ? `${storeName(m.storeId)} ` : ''}${dateJa(d)}を締める`}
                className="inline-flex h-9 items-center gap-1 rounded-full border border-[#e6c36f] bg-surface px-3 text-xs font-semibold text-ink hover:bg-surface-2 dark:border-[#fab219]/40">
                {dateJa(d)}<Icon name="chevron-right" size={13} className="-mr-1 text-muted" />
              </button>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}

function BalanceHero({ balance, scopeLabel, month, monthSummary, loading, onCashCheck, canCheck, single, close, onClose }) {
  return (
    <section className="card">
      <div className="flex flex-col gap-4 p-4 sm:p-5 lg:flex-row lg:items-stretch lg:gap-6">
        <div className="min-w-0 lg:w-[40%]">
          <div className="flex items-start justify-between gap-2">
            <h2 className="flex min-w-0 items-center gap-1.5 text-[13px] font-semibold text-ink-2">
              <Icon name="wallet" size={16} className="text-brand-600 dark:text-brand-300" />
              <span className="truncate">現金合計・{scopeLabel}</span>
            </h2>
            {single && close ? <ClosedBadge label="本日締め済み" /> : null}
          </div>
          {loading ? (
            <Skeleton className="mt-3 h-10 w-48" />
          ) : (
            <p className="mt-2 text-[34px] font-bold leading-none tracking-tight text-ink num sm:text-[40px]">{yen(balance.balance)}</p>
          )}
          <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-2">
            <span className="text-muted">{formatMonthJa(month)}の現金</span>
            <span className="inline-flex items-center gap-1">入金<SignedAmount type="income" amount={monthSummary.cashIn} /></span>
            <span className="inline-flex items-center gap-1">出金<SignedAmount type="expense" amount={monthSummary.cashOut} /></span>
          </p>
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <dl className="grid flex-1 grid-cols-3 divide-x divide-line rounded-xl border border-line bg-surface-2">
            {CASH_TYPES.map((ct) => (
              <div key={ct.value} className="min-w-0 px-2.5 py-3 sm:px-4 lg:flex lg:flex-col lg:justify-center">
                <dt className="flex items-center gap-1 text-xs font-semibold text-ink-2">
                  <Icon name={ct.icon} size={14} className="text-muted" />
                  <span className="truncate">{ct.label}</span>
                </dt>
                <dd className="mt-1 text-[15px] font-bold leading-tight text-ink num sm:text-lg">
                  {loading ? <Skeleton className="h-5 w-16" /> : yen(balance.byCashType[ct.value].balance)}
                </dd>
                <dd className="mt-0.5 truncate text-[11px] text-muted">{ct.note}</dd>
              </div>
            ))}
          </dl>
          {canCheck ? (
            <div className="flex flex-wrap items-center gap-2 lg:justify-end">
              <Button icon="calculator" onClick={onCashCheck} className="flex-1 lg:flex-none">レジ金チェック</Button>
              {single && !close ? <Button variant="primary" icon="lock" onClick={onClose} className="flex-1 lg:flex-none">本日を締める</Button> : null}
              {single && close ? <p className="flex-1 text-right text-xs text-muted lg:order-first lg:text-left">{close.closedBy || '不明'}が {timeOf(close.closedAt)} に締めました</p> : null}
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}

/** 店舗ごとの残高と、今日の締め（全店舗を見ている時） */
function StoreBalances({ stores, byStore, onSelect, closeOf, today, onCashCheck, onDailyClose, loading }) {
  return (
    <section aria-labelledby="cb-store-balances">
      <h2 id="cb-store-balances" className="mb-2 flex items-center gap-1.5 text-[13px] font-bold text-ink-2">
        <Icon name="store" size={15} className="text-muted" />店舗別の残高と本日の締め
      </h2>
      <div className={cx('grid gap-3 sm:grid-cols-2', stores.length > 2 ? 'lg:grid-cols-3' : '')}>
        {stores.map((s) => {
          const id = String(s.id);
          const b = byStore.get(id) || EMPTY_BALANCE;
          const close = closeOf(today, id);
          return (
            <div key={id} className="card flex flex-col transition-colors hover:border-line-strong">
              <button type="button" onClick={() => onSelect(id)} className="block w-full flex-1 !rounded-t-2xl px-4 pb-2.5 pt-3.5 text-left" title={`${s.name}だけを表示`}>
                <span className="flex items-center justify-between gap-2">
                  <span className="truncate text-[13px] font-semibold text-ink">{s.name}</span>
                  {close ? <ClosedBadge label="本日締め済み" /> : <Badge tone="neutral" icon="clock">本日未締め</Badge>}
                </span>
                <span className="mt-1.5 flex items-center justify-between gap-2">
                  <span className="text-xl font-bold text-ink num">{loading ? <Skeleton className="h-6 w-28" /> : yen(b.balance)}</span>
                  <Icon name="chevron-right" size={16} className="text-muted" />
                </span>
                <span className="mt-1 flex flex-wrap gap-x-3 text-[11px] text-muted">
                  {CASH_TYPES.map((ct) => <span key={ct.value}>{ct.short} <b className="font-semibold text-ink-2 num">{yen(b.byCashType[ct.value].balance)}</b></span>)}
                </span>
              </button>
              <div className="flex items-center justify-between gap-2 border-t border-line px-2 py-1.5">
                <Button size="sm" variant="ghost" icon="calculator" onClick={() => onCashCheck(id)}>レジ金チェック</Button>
                {close ? <span className="truncate pr-2 text-[11px] text-muted">{close.closedBy || '不明'}・{timeOf(close.closedAt)}</span> : <Button size="sm" variant="subtle" icon="lock" onClick={() => onDailyClose(id)}>締める</Button>}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function CloseHistory({ month, closes, showStore, storeName, onOpen, className = '' }) {
  const [all, setAll] = useState(false);
  const rows = all ? closes : closes.slice(0, CLOSES_FIRST);
  return (
    <Card title="締めた時の残高" subtitle={`${formatMonthJa(month)}・${closes.length}件`} icon="history" className={className} pad={false}>
      {closes.length === 0 ? (
        <EmptyState compact icon="calendar-check" title="この月に締めた日はありません" message="日次締めをすると、数えた残高がここに残ります。" />
      ) : (
        <>
          {/* スマホでは表だと右の列が画面外に出るので、1件ずつ縦に積む */}
          <ul className="divide-y divide-line border-t border-line sm:hidden">
            {rows.map((c) => (
              <li key={`${c.date}:${c.storeId}`}>
                <button type="button" onClick={() => onOpen(c)} className="block w-full px-4 py-2.5 text-left active:bg-surface-2">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="text-sm font-semibold text-ink">{dateJa(c.date)}{showStore ? <span className="ml-1.5 text-xs font-normal text-ink-2">{storeName(c.storeId)}</span> : null}</span>
                    <span className="flex items-center gap-1 truncate text-xs text-muted">{c.closedBy || '—'}<Icon name="chevron-right" size={13} className="self-center" /></span>
                  </span>
                  <span className="mt-1 grid grid-cols-3 gap-2 text-[11px] text-muted">
                    {[['レジ', c.registerBalance], ['小口', c.pettyCashBalance], ['金庫', c.safeBalance]].map(([label, v]) => <span key={label} className="truncate">{label} <b className="text-[13px] font-semibold text-ink num">{yen(v)}</b></span>)}
                  </span>
                  {c.notes ? <span className="mt-1 block truncate text-xs text-ink-2">{c.notes}</span> : null}
                </button>
              </li>
            ))}
          </ul>
          <div className="scroll-x hidden border-t border-line sm:block">
            <table className="data-table">
              <thead>
                <tr>
                  <th className="!pl-4">日付・締めた人</th>
                  {showStore ? <th>店舗</th> : null}
                  <th className="text-right">レジ</th>
                  <th className="text-right">小口</th>
                  <th className="!pr-4 text-right">金庫</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={`${c.date}:${c.storeId}`} onClick={() => onOpen(c)} className="cursor-pointer hover:bg-surface-2">
                    <td className="w-full min-w-[7.5rem] max-w-0 !pl-4">
                      <button type="button" onClick={(e) => { e.stopPropagation(); onOpen(c); }} className="whitespace-nowrap font-semibold text-ink num hover:underline">{dateJa(c.date)}</button>
                      <span className="block truncate text-[11px] text-muted">{[c.closedBy, timeOf(c.closedAt)].filter(Boolean).join('・')}{c.notes ? <span className="text-ink-2" title={c.notes}>　{c.notes}</span> : null}</span>
                    </td>
                    {showStore ? <td className="whitespace-nowrap text-ink-2">{storeName(c.storeId)}</td> : null}
                    <td className="num-cell font-semibold text-ink">{yen(c.registerBalance)}</td>
                    <td className="num-cell font-semibold text-ink">{yen(c.pettyCashBalance)}</td>
                    <td className="num-cell !pr-4 font-semibold text-ink">{yen(c.safeBalance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {closes.length > CLOSES_FIRST ? (
            <button type="button" onClick={() => setAll(!all)} className="flex h-11 w-full items-center justify-center gap-1 rounded-b-2xl border-t border-line text-xs font-semibold text-ink-2 hover:bg-surface-2">
              {all ? '閉じる' : `すべて見る（${closes.length}件）`}<Icon name={all ? 'chevron-up' : 'chevron-down'} size={14} />
            </button>
          ) : null}
        </>
      )}
    </Card>
  );
}

export default function OverviewTab({
  balances, scopeLabel, month, monthSummary, scopeStores, storeId, onSelectStore,
  today, closeOf, missed, monthCloses, days, storeName, onCashCheck, onDailyClose, onOpenClose, onPickDay, loading,
}) {
  const single = scopeStores.length === 1;
  const only = single ? String(scopeStores[0].id) : '';
  const stateOf = (date) => (closeOf(date, only) ? 'closed' : missed.some((m) => m.days.includes(date)) ? 'missed' : null);
  return (
    <div className="space-y-4">
      <MissedNotice missed={missed} showStore={!single} storeName={storeName} onClose={onDailyClose} />
      <BalanceHero
        balance={balances.scope}
        scopeLabel={scopeLabel}
        month={month}
        monthSummary={monthSummary}
        loading={loading}
        canCheck={single}
        single={single}
        close={single ? closeOf(today, only) : null}
        onCashCheck={() => onCashCheck(only)}
        onClose={() => onDailyClose(only)}
      />
      {!single && scopeStores.length ? (
        <StoreBalances stores={scopeStores} byStore={balances.byStore} onSelect={onSelectStore} closeOf={closeOf} today={today} onCashCheck={onCashCheck} onDailyClose={onDailyClose} loading={loading} />
      ) : null}
      {/* 表のカードが横に広がって画面からはみ出さないよう、グリッドの子は min-w-0 にする */}
      <div className={single ? 'grid items-start gap-4 lg:grid-cols-2' : ''}>
        {single ? <CloseCalendar month={month} today={today} days={days} stateOf={stateOf} onPick={onPickDay} className="min-w-0" /> : null}
        <CloseHistory key={`${storeId}:${month}`} month={month} closes={monthCloses} showStore={!single} storeName={storeName} onOpen={onOpenClose} className="min-w-0" />
      </div>
    </div>
  );
}
