import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../app/state.jsx';
import { useQueryOnce, useQueryState } from '../../app/router.js';
import { useSummary, useGoals } from '../../lib/hooks.js';
import { isManagerOrAbove } from '../../lib/access.js';
import { PageHeader, Segmented, Button, Card, Skeleton, EmptyState, Badge, cx } from '../../ui/primitives.jsx';
import { SearchInput, SortSelect, SortTh, useSort } from '../../ui/table.jsx';
import Icon from '../../ui/Icon.jsx';
import { yen } from '../../lib/format.js';
import { saveCsv } from '../../lib/csv.js';
import { matchesText, searchTerms } from '../../lib/search.js';
import { ScopeBar, DataWarnings } from '../shared/ScopeBar.jsx';
import StaffDetail from './StaffDetail.jsx';
import StaffModal from './StaffModal.jsx';
import RulesView from './RulesView.jsx';
import PeriodCloseBar from './PeriodClose.jsx';
import CrossStorePanel from './CrossStore.jsx';
import { INCENTIVE_META, periodAmount, salesLabel, salesGoal } from './parts.jsx';
import { INCENTIVE_RULES } from '../../../shared/incentive-rules.js';
import { takeFocusIncentive, scrollToIncentive } from './focus.js';

const ITEM_KEYS = ['sales', 'retention', 'newContract', 'sns', 'referral', 'crossStore'];
// 売上インセンティブの指標（所属店舗の設定。例: 大和店は入金売上）に合わせた目標
const goalOf = (goals, row) => salesGoal(goals && goals.staff && row.staffId ? goals.staff[row.staffId] : null, row.incentive.items[0]);

function Amount({ value, strong }) {
  return <span className={cx('num', value > 0 ? (strong ? 'font-bold text-ink' : 'text-ink') : 'text-muted')}>{yen(value)}</span>;
}

/** 支給期間の合計のセル（確定済みなら確定した金額。計算し直した金額が違う・確定の記録が無い時はその旨も） */
function PeriodCell({ summary, r }) {
  const value = periodAmount(summary, r);
  const note = summary.close && !r.closed ? `確定の記録なし・再計算 ${yen(r.period.total)}`
    : summary.close && r.closed.total !== r.period.total ? `再計算 ${yen(r.period.total)}` : null;
  return (
    <>
      {value == null ? <span className="text-muted">—</span> : <Amount value={value} strong />}
      {note ? <div className="text-[11px] text-muted">{note}</div> : null}
    </>
  );
}

const itemAmount = (r, key) => (r.incentive.items.find((i) => i.key === key) || {}).amount || 0;
const salesItem = (r) => r.incentive.items.find((i) => i.key === 'sales') || {};
const PHONE_ROWS = 12; // スマホで最初に出す人数

/**
 * スタッフ別の一覧。見出しで並べ替え、行を押すと内訳（一覧の並びのまま前後の人へ移れる）
 * @param {string} [scopeName] 表示中の店舗の名前（CSV のファイル名）
 */
function StaffTable({ summary, goals, openKey, onOpen, scopeName }) {
  const all = summary.staff;
  // 売上インセンティブを入金売上で判定しているスタッフ（所属店舗の設定）がいれば、見出しを「売上」にして行に指標を出す
  const mixedSales = all.some((r) => salesItem(r).metric === 'depositSales');
  const header = (k) => (k === 'sales' && mixedSales ? '売上' : INCENTIVE_META[k].column || INCENTIVE_META[k].title);
  const columns = useMemo(() => ({
    name: { label: 'スタッフ', value: (r) => r.name, asc: true },
    ...Object.fromEntries(ITEM_KEYS.map((k) => [k, { label: header(k), value: (r) => itemAmount(r, k) }])),
    total: { label: '今月合計', value: (r) => r.incentive.total },
    period: { label: `支給期間の合計${summary.close ? '（確定）' : ''}`, value: (r) => periodAmount(summary, r) },
  }), [summary]);
  const sort = useSort('incentives.staff', columns, 'total');
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(false);
  const rows = useMemo(() => {
    const terms = searchTerms(query);
    return sort.apply(all.filter((r) => matchesText(terms, [r.name, r.storeName])));
  }, [all, sort, query]);

  if (all.length === 0) return <Card><EmptyState icon="users" title="この範囲のスタッフ実績はまだありません" /></Card>;
  const total = (fn) => rows.reduce((a, r) => a + fn(r), 0);
  // 確定済みの期間の合計は確定の記録の合計（一覧に出ていないスタッフの確定分があれば、その旨も出す）
  const narrowed = rows.length < all.length;
  const closedShown = total((r) => (r.closed ? r.closed.total : 0));
  const closedTotal = summary.close ? (narrowed ? closedShown : summary.close.total) : null;
  const hiddenClosed = summary.close ? closedTotal - closedShown : 0;
  const save = () => saveCsv(['インセンティブ', summary.month, scopeName], [
    ['スタッフ', '店舗', ...ITEM_KEYS.map((k) => columns[k].label), '今月合計', columns.period.label],
    ...rows.map((r) => [r.name, r.storeName || '', ...ITEM_KEYS.map((k) => itemAmount(r, k)), r.incentive.total, periodAmount(summary, r)]),
  ]);
  const phone = expanded || query ? rows : rows.slice(0, PHONE_ROWS);

  return (
    <>
      <div className="mb-2.5 flex flex-wrap items-center gap-2">
        {all.length > 6 ? <SearchInput value={query} onChange={setQuery} placeholder="名前・店舗で絞り込み" className="min-w-[9rem] flex-1 sm:max-w-xs" /> : null}
        <SortSelect sort={sort} className="w-44 md:hidden" />
        <span className="hidden flex-1 md:block" />
        <Button size="sm" icon="download" onClick={save} title="この表を CSV で保存（Excel で開けます）" className="hidden h-9 md:inline-flex">CSV</Button>
      </div>
      {rows.length === 0 ? <Card><EmptyState compact icon="search-x" title={`「${query}」に当たるスタッフはいません`} /></Card> : null}
      {/* PC: 表 */}
      {rows.length ? (
        <Card pad={false} className="hidden overflow-hidden md:block">
          <div className="scroll-x">
            <table className="data-table sticky-first">
              <thead>
                <tr>
                  <SortTh sort={sort} id="name" align="left" />
                  {ITEM_KEYS.map((k) => <SortTh key={k} sort={sort} id={k} />)}
                  <SortTh sort={sort} id="total" />
                  <SortTh sort={sort} id="period" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key} className="cursor-pointer hover:bg-surface-2" onClick={() => onOpen(r.key)}>
                    <td className="whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <button type="button" onClick={(e) => { e.stopPropagation(); onOpen(r.key); }} aria-label={`${r.name}の内訳`} className="font-semibold text-ink hover:underline">{r.name}</button>
                        {!r.linked ? <Badge tone="warn">未連携</Badge> : null}
                      </div>
                      <div className="text-[11px] text-muted">{r.storeName}</div>
                    </td>
                    {ITEM_KEYS.map((k) => (
                      <td key={k} className="num-cell">
                        <Amount value={itemAmount(r, k)} />
                        {k === 'sales' && mixedSales ? <div className="text-[11px] text-muted">{salesLabel(salesItem(r))}</div> : null}
                      </td>
                    ))}
                    <td className="num-cell"><Amount value={r.incentive.total} strong /></td>
                    <td className="num-cell"><PeriodCell summary={summary} r={r} /></td>
                  </tr>
                ))}
                <tr className="is-total bg-surface-2">
                  <td className="whitespace-nowrap font-semibold text-ink-2">合計{narrowed ? `（${rows.length}名）` : ''}</td>
                  {ITEM_KEYS.map((k) => <td key={k} className="num-cell font-semibold"><Amount value={total((r) => itemAmount(r, k))} /></td>)}
                  <td className="num-cell"><Amount value={total((r) => r.incentive.total)} strong /></td>
                  <td className="num-cell">
                    <Amount value={summary.close ? closedTotal : total((r) => r.period.total)} strong />
                    {hiddenClosed ? <div className="text-[11px] text-muted">一覧にいないスタッフの確定分 {yen(hiddenClosed)} を含む</div> : null}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}
      {/* スマホ: カード */}
      <ul className="space-y-2 md:hidden">
        {phone.map((r) => (
          <li key={r.key}>
            <button type="button" onClick={() => onOpen(r.key)} className="card flex w-full flex-col gap-2 px-4 py-3 text-left active:bg-surface-2">
              <span className="flex w-full items-center justify-between gap-2">
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5"><span className="truncate font-semibold text-ink">{r.name}</span>{!r.linked ? <Badge tone="warn">未連携</Badge> : null}</span>
                  <span className="block text-[11px] text-muted">
                    {r.storeName} ・ 期間合計{summary.close ? (r.closed ? `（確定） ${yen(r.closed.total)}` : '（確定の記録なし）') : ` ${yen(r.period.total)}`}
                  </span>
                </span>
                <span className="flex items-center gap-1 text-lg font-bold text-ink num">{yen(r.incentive.total)}<Icon name="chevron-right" size={16} className="text-muted" /></span>
              </span>
              <span className="flex flex-wrap gap-1.5">
                {r.incentive.items.filter((i) => i.amount > 0).map((i) => (
                  <Badge key={i.key} tone="gold" icon={INCENTIVE_META[i.key].icon}>{yen(i.amount)}</Badge>
                ))}
                {r.incentive.items.every((i) => i.amount === 0) ? <span className="text-xs text-muted">まだ支給対象の項目はありません</span> : null}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {phone.length < rows.length ? (
        <Button className="mt-2 w-full md:hidden" iconRight="chevron-down" onClick={() => setExpanded(true)}>すべて見る（{rows.length}名）</Button>
      ) : null}
      {rows.length ? (
        <p className="mt-2 flex justify-between gap-2 px-1 text-xs text-ink-2 md:hidden">
          <span>合計{narrowed ? `（${rows.length}名）` : ''}</span>
          <span className="num">今月 <strong className="text-ink">{yen(total((r) => r.incentive.total))}</strong>・期間 <strong className="text-ink">{yen(summary.close ? closedTotal : total((r) => r.period.total))}</strong></span>
        </p>
      ) : null}
      <StaffModal summary={summary} rows={rows} openKey={openKey} onChange={onOpen} goals={goals} />
    </>
  );
}

export default function IncentivesPage() {
  const { month, storeId, today, storeName, allStoresLabel } = useApp();
  const summary = useSummary(month, storeId);
  const goals = useGoals(month);
  const data = summary.shown;
  const manager = isManagerOrAbove();
  const hasMe = !!(data && data.me);
  const [tab, setTab] = useQueryState('tab', manager ? 'staff' : 'mine', { values: manager ? ['staff', 'mine', 'rules'] : ['mine', 'rules'] });
  // ホームのミッションから来た時は「あなたの内訳」の該当カードを開く
  const [focus, setFocus] = useState(() => takeFocusIncentive());
  const [openKey, setOpenKey] = useState(null);
  useEffect(() => { if (focus) setTab('mine'); }, []);
  // すばやい移動でスタッフを選んだ時（#/incentives?who=<key>）は、その人の内訳を開く
  useQueryOnce('who', (key) => { if (manager) { setTab('staff'); setOpenKey(key); } });

  useEffect(() => {
    if (!focus || tab !== 'mine' || !data || !data.me) return undefined;
    const t = setTimeout(() => { scrollToIncentive(focus); setFocus(null); }, 80);
    return () => clearTimeout(t);
  }, [focus, tab, data]);

  useEffect(() => {
    if (tab === 'mine' && data && !data.me && manager) setTab('staff');
  }, [tab, data, manager]);

  const tabs = [
    ...(manager ? [{ value: 'staff', label: 'スタッフ別', icon: 'users' }] : []),
    ...(!manager || hasMe ? [{ value: 'mine', label: 'あなたの内訳', icon: 'user' }] : []),
    { value: 'rules', label: '制度の内容', icon: 'book-open' },
  ];

  return (
    <div>
      <PageHeader inBar title="インセンティブ" subtitle="制度（2026年11月〜・2ヶ月ごと支給）に沿って、SalonOne の実績から自動計算しています" />
      <Segmented value={tab} onChange={setTab} options={tabs} className="mb-3" ariaLabel="表示の切り替え" />
      {tab === 'rules' ? (
        <RulesView rules={(data && data.rules) || INCENTIVE_RULES} salesRules={data && data.salesRules} />
      ) : (
        <>
          <ScopeBar data={data} loading={summary.loading} />
          <DataWarnings data={data} error={summary.error} preview />
          {!data ? (summary.error ? null : <Skeleton className="h-[360px] rounded-2xl" />) : (
            <div className={cx('transition-opacity', summary.stale ? 'opacity-60' : '')}>
              {tab === 'staff' ? (
                <>
                  <PeriodCloseBar summary={data} />
                  <StaffTable summary={data} goals={goals.shown} openKey={openKey} onOpen={setOpenKey} scopeName={storeId === 'all' ? allStoresLabel : storeName(storeId)} />
                  <p className="mt-2.5 text-xs leading-relaxed text-muted">行を選ぶと「次のランクまで」などの内訳を表示します。ヘルプで入った他店舗の分も含めて、スタッフごとに全店舗の実績で計算しています。</p>
                  {!data.period.preview ? <CrossStorePanel month={month} storeId={storeId} today={today} /> : null}
                </>
              ) : data.me ? (
                <StaffDetail row={data.me} summary={data} goal={goalOf(goals.shown, data.me)} anchors />
              ) : (
                <Card><EmptyState icon="user-x" title="あなたの実績を表示できません" message="SalonOne のスタッフと連携されていません。管理者に連携を依頼してください。" /></Card>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
