import { useMemo, useState } from 'react';
import { Button, Card, EmptyState, IconButton, Segmented, cx } from '../../ui/primitives.jsx';
import { SearchInput, SortSelect, SortTh, useSort } from '../../ui/table.jsx';
import { Meter, StatusPill } from '../../ui/stats.jsx';
import Icon from '../../ui/Icon.jsx';
import { num, pct, yen, yenShort } from '../../lib/format.js';
import { saveCsv } from '../../lib/csv.js';
import { matchesText, searchTerms } from '../../lib/search.js';
import { forecastMonthEnd } from '../../../shared/metrics.js';
import { INCENTIVE_RULES } from '../../../shared/incentive-rules.js';
import { GoalHeading, GoalRow, UnlinkedBadge, judge, tierOf } from './parts.jsx';

const PHONE_ROWS = 10; // スマホで最初に出す人数

// 絞り込み。達成の見込みは、一覧の状態（judge）と同じ判定
const FILTERS = [
  { value: 'all', label: 'すべて', hit: () => true },
  { value: 'none', label: '未設定', hit: (x) => !x.target },
  { value: 'behind', label: 'ペース不足', hit: (x) => x.status === 'behind' || x.status === 'close' || x.status === 'unmet' },
  { value: 'good', label: '順調・達成', hit: (x) => x.status === 'onTrack' || x.status === 'achieved' },
];

/**
 * スタッフの目標の一覧（単月・3ヶ月で共通）。PC は表、スマホはカード
 * @param {Array<{ row:Object, goal:Object|null, sales:number, deposit:number, prevSales?:number|null, canEdit:boolean, months?:Array<{label:string,value:number|null}> }>} items
 * @param {1|3} months     目標の月数（ランクは月あたりで見る）
 * @param {string} name    並べ替えを覚えておく名前
 * @param {string} prevLabel 前月の実績の見出し（まだ始まっていない月の参考）
 * @param {(row) => void} onEdit
 * @param {React.ReactNode} [actions] 見出しの右の操作
 */
export default function StaffGoals({ title, items, months = 1, timing, progress, name, prevLabel, csvName, manager, ready, onEdit, actions }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [expanded, setExpanded] = useState(false);
  const all = useMemo(() => items.map((x) => {
    const target = (x.goal && x.goal.consumedSales) || null;
    const st = judge(x.sales, target, progress, timing, 'cumulative');
    const forecast = timing === 'current' ? forecastMonthEnd(x.sales, progress.elapsed, progress.total) : null;
    const gap = target ? target - x.sales : null;
    return {
      ...x, target, st, status: st.status, forecast, tier: tierOf(x.goal, x.row, months),
      rate: target && timing !== 'future' ? (x.sales / target) * 100 : null,
      perDay: timing === 'current' && gap > 0 ? Math.ceil(gap / Math.max(1, progress.remaining)) : null,
    };
  }), [items, months, timing, progress]);

  const columns = useMemo(() => ({
    name: { label: 'スタッフ', value: (x) => x.row.name, asc: true },
    ...(timing === 'future' && prevLabel ? { prev: { label: prevLabel, value: (x) => x.prevSales } } : {}),
    target: { label: '目標', value: (x) => x.target },
    ...(timing === 'future' ? {} : { sales: { label: '実績', value: (x) => x.sales }, rate: { label: '達成率', value: (x) => x.rate } }),
    ...(timing === 'current' ? { forecast: { label: months === 3 ? '期末の見込み' : '月末の見込み', value: (x) => x.forecast }, perDay: { label: '1日あたり', value: (x) => x.perDay } } : {}),
  }), [timing, months, prevLabel]);
  const sort = useSort(`goals.${name}.${timing}`, columns, timing === 'future' ? 'target' : 'sales');

  const counts = Object.fromEntries(FILTERS.map((f) => [f.value, all.filter(f.hit).length]));
  const active = FILTERS.find((f) => f.value === filter && (f.value === 'all' || counts[f.value])) || FILTERS[0];
  const rows = useMemo(() => {
    const terms = searchTerms(query);
    return sort.apply(all.filter((x) => active.hit(x) && matchesText(terms, [x.row.name, x.row.storeName])));
  }, [all, sort, query, active]);
  const set = all.length - counts.none;
  const hasDeposit = all.some((x) => x.goal && x.goal.depositSales);
  const many = manager && all.length > 6;
  const phone = expanded || query || !many ? rows : rows.slice(0, PHONE_ROWS);
  const perDayText = (v) => `${yen(v)}（${(v / INCENTIVE_RULES.unitPrice).toFixed(1)}回）`;

  const save = () => saveCsv(csvName, [
    ['スタッフ', '店舗', '施術消化売上の目標', '施術消化売上の実績', '達成率(%)', '入金売上の目標', '入金売上の実績', 'メモ'],
    ...rows.map((x) => [x.row.name, x.row.storeName || '', x.target || '', timing === 'future' ? '' : x.sales, x.rate == null ? '' : Math.round(x.rate * 10) / 10,
      (x.goal && x.goal.depositSales) || '', timing === 'future' ? '' : x.deposit, (x.goal && x.goal.memo) || '']),
  ]);
  return (
    <section aria-label={title}>
      <GoalHeading icon="users" title={title} count={manager && all.length ? `${set} / ${all.length}名 設定済み` : null}>{actions}</GoalHeading>
      {many ? (
        <div className="mb-2.5 flex flex-wrap items-center gap-2">
          <SearchInput value={query} onChange={setQuery} placeholder="名前・店舗で絞り込み" className="min-w-[9rem] flex-1 sm:max-w-xs" />
          <SortSelect sort={sort} className="w-40 md:hidden" />
          {timing === 'future' && !counts.none ? null : (
            <Segmented size="sm" value={active.value} onChange={setFilter} ariaLabel="スタッフの絞り込み" className="max-w-full"
              options={FILTERS.filter((f) => f.value === 'all' || f.value === 'none' || timing !== 'future').map((f) => ({ value: f.value, label: f.label, count: counts[f.value] }))} />
          )}
          <span className="hidden flex-1 md:block" />
          <IconButton icon="download" label="この表を CSV で保存（Excel で開けます）" variant="secondary" onClick={save} className="hidden !h-9 !w-9 md:inline-flex" />
        </div>
      ) : null}
      {rows.length === 0 ? <Card><EmptyState compact icon="search-x" title="当てはまるスタッフはいません" /></Card> : null}

      {/* PC: 表 */}
      {rows.length ? (
        <Card pad={false} className="hidden overflow-hidden md:block">
          <div className="scroll-x">
            <table className="data-table sticky-first">
              <thead>
                <tr>
                  <SortTh sort={sort} id="name" align="left" />
                  {columns.prev ? <SortTh sort={sort} id="prev" /> : null}
                  <SortTh sort={sort} id="target" />
                  {columns.sales ? <SortTh sort={sort} id="sales" /> : null}
                  {columns.rate ? <SortTh sort={sort} id="rate" align="left" /> : null}
                  {columns.forecast ? <SortTh sort={sort} id="forecast" /> : null}
                  {columns.perDay ? <SortTh sort={sort} id="perDay" /> : null}
                  {hasDeposit ? <th className="text-right">入金売上</th> : null}
                  <th><span className="sr-only">操作</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((x) => (
                  <tr key={x.row.key} className={x.canEdit && ready ? 'cursor-pointer hover:bg-surface-2' : ''} onClick={x.canEdit && ready ? () => onEdit(x.row) : undefined}>
                    <td className="whitespace-nowrap">
                      <div className="flex items-center gap-2 font-semibold text-ink">{x.row.name}<UnlinkedBadge row={x.row} /></div>
                      <div className="text-[11px] text-muted">{x.row.storeName}</div>
                    </td>
                    {columns.prev ? <td className="num-cell">{x.prevSales == null ? '—' : yen(x.prevSales)}</td> : null}
                    <td className="num-cell">
                      <div className="font-semibold">
                        {x.goal && x.goal.memo ? <Icon name="sticky-note" size={12} className="mr-1 inline text-muted" title={x.goal.memo} /> : null}
                        {x.target ? yen(x.target) : <span className="font-normal text-muted">未設定</span>}
                      </div>
                      {x.target ? <div className="text-[11px] text-muted">{x.tier ? `ランク ${yen(x.tier.amount)}${months === 3 ? '/月' : ''}` : 'ランク外'}</div> : null}
                    </td>
                    {columns.sales ? (
                      <td className="num-cell">
                        {yen(x.sales)}
                        {x.months ? <div className="text-[11px] text-muted">{x.months.map((m) => `${m.label} ${m.value == null ? '—' : yenShort(m.value)}`).join('・')}</div> : null}
                      </td>
                    ) : null}
                    {columns.rate ? (
                      <td className="min-w-[150px]">
                        {x.target ? (
                          <div className="flex items-center gap-2">
                            <Meter value={x.sales} max={x.target} height={6} marker={timing === 'current' ? x.target * progress.ratio : null}
                              tone={x.status === 'achieved' ? 'good' : x.status === 'behind' || x.status === 'unmet' ? 'warn' : 'brand'} label={`${x.row.name}の達成率`} className="min-w-[56px] flex-1" />
                            <span className="w-9 shrink-0 text-right text-xs font-semibold text-ink num">{pct(x.rate, 0)}</span>
                            <StatusPill {...x.st} className="w-[104px] justify-center" />
                          </div>
                        ) : <span className="text-muted">—</span>}
                      </td>
                    ) : null}
                    {columns.forecast ? <td className="num-cell">{x.forecast ? yenShort(x.forecast) : '—'}</td> : null}
                    {columns.perDay ? <td className="num-cell">{x.perDay ? <>{yen(x.perDay)}<div className="text-[11px] text-muted">{(x.perDay / INCENTIVE_RULES.unitPrice).toFixed(1)}回</div></> : '—'}</td> : null}
                    {hasDeposit ? (
                      <td className="num-cell">
                        {x.goal && x.goal.depositSales
                          ? <>{timing === 'future' ? yen(x.goal.depositSales) : yen(x.deposit)}{timing === 'future' ? null : <div className="text-[11px] text-muted">目標 {yen(x.goal.depositSales)}・{pct((x.deposit / x.goal.depositSales) * 100, 0)}</div>}</>
                          : <span className="text-muted">—</span>}
                      </td>
                    ) : null}
                    <td className="whitespace-nowrap !pl-0 text-right">
                      {x.canEdit ? (
                        <IconButton icon={x.goal ? 'pencil' : 'plus'} label={`${x.row.name}の目標を${x.goal ? '編集' : '設定'}`} size="sm" variant={x.goal ? 'ghost' : 'subtle'} disabled={!ready}
                          onClick={(e) => { e.stopPropagation(); onEdit(x.row); }} />
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}

      {/* スマホ: カード */}
      <ul className="space-y-2.5 md:hidden">
        {phone.map((x) => (
          <li key={x.row.key} className="card px-4 py-3.5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 font-semibold text-ink"><span className="truncate">{x.row.name}</span><UnlinkedBadge row={x.row} /></div>
                <div className="text-[11px] text-muted">{x.row.storeName}{x.tier ? ` ・ 目標のランク ${yen(x.tier.amount)}${months === 3 ? '/月' : ''}` : ''}</div>
              </div>
              {x.canEdit ? (
                <Button size="sm" variant={x.goal ? 'secondary' : 'subtle'} icon={x.goal ? 'pencil' : 'plus'} disabled={!ready} aria-label={`${x.row.name}の目標を${x.goal ? '編集' : '設定'}`}
                  onClick={() => onEdit(x.row)}>{x.goal ? '編集' : '目標を設定'}</Button>
              ) : null}
            </div>
            {x.target || timing !== 'future' ? (
              <div className="mt-2.5">
                <GoalRow label="施術消化売上" actual={x.sales} target={x.target} format={yen} progress={progress} timing={timing} perDayUnit={perDayText} />
              </div>
            ) : null}
            {timing === 'future' && x.prevSales != null ? <p className="mt-2 text-[11px] text-ink-2 num">{prevLabel} {yen(x.prevSales)}</p> : null}
            {x.goal && x.goal.depositSales ? (
              <div className="mt-3 border-t border-line pt-3">
                <GoalRow label="入金売上" actual={x.deposit} target={x.goal.depositSales} format={yen} progress={progress} timing={timing} perDayUnit={yen} />
              </div>
            ) : null}
            {x.months ? <p className="mt-2 flex flex-wrap gap-x-3 text-[11px] text-ink-2 num">{x.months.map((m) => <span key={m.label}>{m.label} {m.value == null ? '—' : yenShort(m.value)}</span>)}</p> : null}
            {x.goal && x.goal.memo ? <p className="mt-2 text-xs leading-relaxed text-ink-2"><Icon name="sticky-note" size={13} className="mr-1 inline text-muted" />{x.goal.memo}</p> : null}
          </li>
        ))}
      </ul>
      {phone.length < rows.length ? (
        <Button className="mt-2.5 w-full md:hidden" iconRight="chevron-down" onClick={() => setExpanded(true)}>すべて見る（{num(rows.length)}名）</Button>
      ) : null}
    </section>
  );
}
