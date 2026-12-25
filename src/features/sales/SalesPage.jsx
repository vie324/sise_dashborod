// ============================================================
// 売上分析
// ------------------------------------------------------------
// 上の数字（KPI）を押すと、その数字の月ごとの推移が下のグラフに出る。
//   #/sales?metric=memberCount          推移のグラフに出す数字（URL に残る）
//   #/sales?focus=trend | focus=new     開いた時に送る場所（ホーム・すばやい移動から。1回だけ）
// ============================================================
import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../app/state.jsx';
import { useQueryOnce, useQueryState } from '../../app/router.js';
import { useGoals, useSummary, useTrend } from '../../lib/hooks.js';
import { PageHeader, Button, Card, Select, Skeleton, EmptyState, Badge, cx } from '../../ui/primitives.jsx';
import { Delta, StatTile } from '../../ui/stats.jsx';
import { ColumnChart, ChartTable } from '../../ui/charts.jsx';
import { SearchInput, ShowAll, SortTh, useSort } from '../../ui/table.jsx';
import Icon from '../../ui/Icon.jsx';
import { yen, yenShort, num, pct, changeRate, dateJa } from '../../lib/format.js';
import { saveCsv } from '../../lib/csv.js';
import { matchesText, searchTerms } from '../../lib/search.js';
import { addDays, addMonths, formatMonthJa, monthOf } from '../../../shared/dates.js';
import { forecastMonthEnd } from '../../../shared/metrics.js';
import { ScopeBar, DataWarnings, LoadError } from '../shared/ScopeBar.jsx';
import SectionNav, { scrollToSection } from '../shared/SectionNav.jsx';
import ConsumedBasisNote from '../shared/ConsumedBasisNote.jsx';
import StaffModal from '../incentives/StaffModal.jsx';
import NewBreakdownCard from './NewBreakdownCard.jsx';
import UpcomingNewCard from './UpcomingNewCard.jsx';
import StoreParts from '../shared/StoreParts.jsx';

const count = (unit) => (v) => (v == null ? '—' : `${num(v)}${unit}`);

// 月ごとの推移に出せる数字（/api/salonone trend の月ごとの項目）
const METRICS = {
  consumedSales: { label: '施術消化売上', text: yen, axis: yenShort },
  depositSales: { label: '入金売上', text: yen, axis: yenShort },
  treatmentCount: { label: '施術数', text: count('回') },
  newCount: { label: '新規数', text: count('名') },
  repeatCount: { label: '既存数', text: count('回') },
  customerCount: { label: '顧客数', text: count('名') },
  purchaseCount: { label: '契約数', text: count('件') },
  contractRatePct: { label: '契約率', text: (v) => pct(v), rate: true },
  memberCount: { label: '会員数', text: count('名') },
  churnRatePct: { label: '退会率', text: (v) => pct(v), rate: true, goodWhenUp: false },
};

// 日ごとの実績に出せる数字（サマリの store.daily の項目）
const DAY_METRICS = {
  consumedSales: { label: '施術消化売上', text: yen, axis: yenShort },
  treatmentCount: { label: '施術数', text: count('回') },
  newVisits: { label: '新規数', text: count('名') },
  depositSales: { label: '入金売上', text: yen, axis: yenShort },
  cashSales: { label: '現金売上', text: yen, axis: yenShort },
};

const axisOf = (m) => m.axis || (m.rate ? (v) => `${num(v)}%` : (v) => num(v));

function MetricSelect({ metrics, value, onChange, label }) {
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} className="h-9 w-auto !py-0 !text-[13px] font-semibold">
      {Object.entries(metrics).map(([id, m]) => <option key={id} value={id}>{m.label}</option>)}
    </Select>
  );
}

function Kpis({ data, metric, onPick }) {
  const s = data.store;
  const prev = s.prev;
  const p = data.progress;
  const isCurrent = p.elapsed > 0 && p.remaining > 0;
  const fc = (v) => (isCurrent ? forecastMonthEnd(v, p.elapsed, p.total) : v);
  const suffix = isCurrent ? '前月比(予測)' : '前月比';
  const rate = s.newCount > 0 && s.purchaseCount != null ? (s.purchaseCount / s.newCount) * 100 : null;
  const pick = (id) => ({
    onClick: () => onPick(id), openIcon: 'chart-column', openLabel: `${METRICS[id].label}の推移をグラフに出す`,
    className: metric === id ? '!border-brand-400 dark:!border-brand-500' : '',
  });
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 2xl:grid-cols-6">
      <StatTile label="施術消化売上" icon="banknote" value={yen(s.consumedSales)} delta={changeRate(fc(s.consumedSales), prev && prev.consumedSales)} deltaSuffix={suffix}
        sub={s.salonOneConsumedSales != null ? `SalonOne の消化売上 ${yen(s.salonOneConsumedSales)}` : '施術 1回分の合計'} {...pick('consumedSales')} />
      <StatTile label="入金売上" icon="wallet" value={yen(s.depositSales)} delta={changeRate(fc(s.depositSales), prev && prev.depositSales)} deltaSuffix={suffix} {...pick('depositSales')} />
      <StatTile label="施術数" icon="hand-heart" value={`${num(s.treatmentCount)}回`} delta={changeRate(fc(s.treatmentCount), prev && prev.treatmentCount)} deltaSuffix={suffix}
        sub={s.treatmentCount ? `1回あたり ${yen(s.consumedSales / s.treatmentCount)}` : null} {...pick('treatmentCount')} />
      <StatTile label="新規数" icon="user-plus" value={`${num(s.newCount)}名`}
        sub={s.purchaseCount != null ? <><span className="whitespace-nowrap">契約数 {num(s.purchaseCount)}件</span>{' '}<span className="whitespace-nowrap">契約率 {pct(rate)}</span></> : null} {...pick('newCount')} />
      <StatTile label="既存数" icon="repeat" value={`${num(s.repeatCount)}回`} sub="2回目以降の来店" {...pick('repeatCount')} />
      <StatTile label="顧客数" icon="users" value={`${num(s.customerCount)}名`} sub={s.customerCount ? `1人あたり ${(s.treatmentCount / s.customerCount).toFixed(1)}回` : null} {...pick('customerCount')} />
    </div>
  );
}

/** グラフの下の「選んだ月・日の数字」 */
function Picked({ title, value, delta, note, detail, action }) {
  return (
    <div role="status" className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl bg-surface-2 px-3 py-2">
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-xs font-semibold text-ink-2">{title}</span>
          <span className="text-[15px] font-bold text-ink num">{value}</span>
          {delta}
          {note ? <span className="text-[11px] text-muted">{note}</span> : null}
        </div>
        {detail ? <div className="text-[11px] text-ink-2 num">{detail}</div> : null}
      </div>
      {action}
    </div>
  );
}

function TrendCard({ id, res, month, metric, onMetric }) {
  const { setMonth, thisMonth } = useApp();
  const [picked, setPicked] = useState(null);
  useEffect(() => { setPicked(null); }, [month]); // 月を変えたら、その月を選んだ状態に
  const trend = res.shown;
  const m = METRICS[metric];
  const head = { id, title: `${m.label}の推移`, icon: 'chart-column', actions: <MetricSelect metrics={METRICS} value={metric} onChange={onMetric} label="推移に出す数字" /> };
  if (!trend) {
    return res.error
      ? <Card {...head}><LoadError error={res.error} title="推移を取得できませんでした" className="" /></Card>
      : <Card {...head}><Skeleton className="h-[280px] rounded-xl" /></Card>;
  }
  const rows = trend.months.filter((x) => !x.future);
  // 施術消化売上の記録が無い月（SalonOne の売上分析の消化売上で埋めた月）
  const oldBasis = rows.filter((x) => x.consumedBasis === 'salonone');
  const data = rows.map((x) => ({ key: x.month, label: `${Number(x.month.slice(5))}月`, title: formatMonthJa(x.month), value: x[metric], text: m.text(x[metric]) }));
  const sel = rows.find((x) => x.month === picked) || rows.find((x) => x.month === month) || rows[rows.length - 1];
  const before = sel ? rows.find((x) => x.month === addMonths(sel.month, -1)) : null;
  const partial = !!sel && sel.month === thisMonth;
  return (
    <Card {...head} subtitle={`月ごと・直近${rows.length}ヶ月`} className="scroll-mb-24 scroll-mt-20" bodyClassName={cx('transition-opacity', res.stale ? 'opacity-60' : '')}>
      <ColumnChart data={data} highlightKey={sel ? sel.month : month} onSelect={setPicked} format={axisOf(m)} height={210} ariaLabel={`月ごとの${m.label}`} />
      {sel ? (
        <Picked title={formatMonthJa(sel.month)} value={m.text(sel[metric])} note={partial && !m.rate ? '途中まで' : null}
          delta={partial || !before ? null : m.rate
            ? (sel[metric] != null && before[metric] != null ? <PointDelta value={sel[metric] - before[metric]} goodWhenUp={m.goodWhenUp !== false} /> : null)
            : <Delta value={changeRate(sel[metric], before[metric])} />}
          detail={metric === 'consumedSales' || metric === 'treatmentCount' ? `施術 ${num(sel.treatmentCount)}回・1回あたり ${sel.treatmentCount ? yen(sel.consumedSales / sel.treatmentCount) : '—'}`
            : ['newCount', 'purchaseCount', 'contractRatePct'].includes(metric) ? `新規 ${num(sel.newCount)}名・契約 ${num(sel.purchaseCount)}件（${pct(sel.contractRatePct, 0)}）` : null}
          action={sel.month !== month ? <Button size="sm" iconRight="chevron-right" onClick={() => setMonth(sel.month)}>この月を見る</Button> : null} />
      ) : null}
      <ChartTable
        columns={[
          { key: 'month', label: '月', render: (r) => <span className="whitespace-nowrap">{formatMonthJa(r.month)}</span> },
          { key: 'consumedSales', label: '施術消化売上', align: 'right', render: (r) => yen(r.consumedSales) },
          { key: 'depositSales', label: '入金売上', align: 'right', render: (r) => yen(r.depositSales) },
          { key: 'treatmentCount', label: '施術数', align: 'right', render: (r) => num(r.treatmentCount) },
          { key: 'newCount', label: '新規数', align: 'right', render: (r) => num(r.newCount) },
          { key: 'repeatCount', label: '既存数', align: 'right', render: (r) => num(r.repeatCount) },
          { key: 'purchaseCount', label: '契約数', align: 'right', render: (r) => (r.purchaseCount != null ? `${num(r.purchaseCount)}（${pct(r.contractRatePct, 0)}）` : '—') },
          { key: 'memberCount', label: '会員数', align: 'right', render: (r) => num(r.memberCount) },
          { key: 'churnRatePct', label: '退会率', align: 'right', render: (r) => (r.churnRatePct != null ? pct(r.churnRatePct) : '—') },
        ]}
        rows={rows}
      />
      {metric === 'consumedSales' && oldBasis.length ? <ConsumedBasisNote months={oldBasis.map((x) => x.month)} /> : null}
    </Card>
  );
}

/** 率の前月との差（ポイント） */
function PointDelta({ value, goodWhenUp }) {
  const flat = Math.abs(value) < 0.05;
  const good = value > 0 ? goodWhenUp : !goodWhenUp;
  return (
    <span className={cx('inline-flex items-center gap-0.5 whitespace-nowrap text-xs font-semibold', flat ? 'text-muted' : good ? 'text-[var(--text-good)]' : 'text-[var(--text-bad)]')}>
      <Icon name={flat ? 'minus' : value > 0 ? 'trending-up' : 'trending-down'} size={13} strokeWidth={2.2} />
      {value > 0 ? '+' : value < 0 ? '−' : '±'}{Math.abs(value).toFixed(1)}ポイント<span className="ml-0.5 font-medium text-muted">前月比</span>
    </span>
  );
}

function DailyCard({ id, data }) {
  const [metric, setMetric] = useState('consumedSales');
  const [picked, setPicked] = useState(null);
  useEffect(() => { setPicked(null); }, [data.month]);
  const m = DAY_METRICS[metric];
  const byDate = new Map(data.store.daily.map((d) => [d.date, d]));
  const blank = { consumedSales: 0, depositSales: 0, treatmentCount: 0, newVisits: 0, cashSales: 0 };
  const series = Array.from({ length: data.progress.total }, (_, i) => {
    const date = `${data.month}-${String(i + 1).padStart(2, '0')}`;
    const d = byDate.get(date) || blank;
    return { key: date, label: `${i + 1}`, title: dateJa(date), value: d[metric], text: m.text(d[metric]) };
  });
  // 選んでいない時は、今日（過ぎた月はいちばん多い日）
  const worked = data.store.daily.filter((d) => d.treatmentCount > 0);
  const best = worked.length ? worked.reduce((a, d) => ((d[metric] || 0) > (a[metric] || 0) ? d : a)) : null;
  const date = picked || (monthOf(data.asOf) === data.month ? data.asOf : best ? best.date : `${data.month}-01`);
  const d = byDate.get(date) || blank;
  const lastWeek = monthOf(addDays(date, -7)) === data.month ? byDate.get(addDays(date, -7)) || blank : null;
  const future = date > data.asOf;
  return (
    <Card id={id} className="scroll-mb-24 scroll-mt-20" title={`日ごとの${m.label}`} icon="calendar-days" subtitle={formatMonthJa(data.month)}
      actions={<MetricSelect metrics={DAY_METRICS} value={metric} onChange={setMetric} label="日ごとに出す数字" />}>
      <ColumnChart data={series} highlightKey={date} onSelect={setPicked} format={axisOf(m)} height={210} labelEvery={5} ariaLabel={`日ごとの${m.label}`} />
      <Picked title={dateJa(date)} value={future ? '—' : m.text(d[metric])}
        note={future ? 'これから' : date === data.asOf ? '今日ここまで' : !picked && best && best.date === date ? 'いちばん多い日' : null}
        detail={future ? null : [`施術 ${num(d.treatmentCount)}回・新規 ${num(d.newVisits)}名`, metric !== 'consumedSales' ? `消化 ${yenShort(d.consumedSales)}` : null, lastWeek ? `前の週 ${m.text(lastWeek[metric])}` : null].filter(Boolean).join('・')} />
      <ChartTable
        columns={[
          { key: 'date', label: '日付', render: (r) => <span className="whitespace-nowrap">{dateJa(r.date)}</span> },
          { key: 'consumedSales', label: '施術消化売上', align: 'right', render: (r) => yen(r.consumedSales) },
          { key: 'depositSales', label: '入金売上', align: 'right', render: (r) => yen(r.depositSales) },
          { key: 'treatmentCount', label: '施術数', align: 'right', render: (r) => num(r.treatmentCount) },
          { key: 'newVisits', label: '新規数', align: 'right', render: (r) => num(r.newVisits) },
          { key: 'cashSales', label: '現金売上', align: 'right', render: (r) => yen(r.cashSales) },
        ]}
        rows={data.store.daily}
      />
    </Card>
  );
}

const rateOf = (m) => (m.newCount > 0 && m.purchaseCount != null ? (m.purchaseCount / m.newCount) * 100 : null);
const unitOf = (m) => (m.treatmentCount ? m.consumedSales / m.treatmentCount : null);
const STAFF_COLUMNS = {
  name: { label: 'スタッフ', value: (r) => r.name, asc: true },
  consumedSales: { label: '施術消化売上', value: (r) => r.metrics.consumedSales, text: yen },
  newCount: { label: '新規数', value: (r) => r.metrics.newCount, text: num },
  repeatCount: { label: '既存数', value: (r) => r.metrics.repeatCount, text: num },
  purchaseCount: { label: '契約数', value: (r) => r.metrics.purchaseCount, text: num },
  rate: { label: '契約率', value: (r) => rateOf(r.metrics), text: (v) => (v == null ? '—' : pct(v, 0)) },
  treatmentCount: { label: '施術数', value: (r) => r.metrics.treatmentCount, text: num },
  customerCount: { label: '顧客数', value: (r) => r.metrics.customerCount, text: num },
  depositSales: { label: '入金売上', value: (r) => r.metrics.depositSales, text: yen },
  existing: { label: 'うち既存顧客', value: (r) => r.metrics.existingConsumedSales, text: yen },
  unit: { label: '1回あたり', value: (r) => unitOf(r.metrics), text: (v) => (v == null ? '—' : yen(v)) },
};
const NUMBERS = Object.keys(STAFF_COLUMNS).filter((id) => id !== 'name');
const TOP = 15; // 最初に出す人数

function StaffTable({ id, data, storeName }) {
  const goals = useGoals(data.month, { enabled: false }).data;
  const sort = useSort('sales.staff', STAFF_COLUMNS, 'consumedSales');
  const [query, setQuery] = useState('');
  const [every, setEvery] = useState(false);
  const [openKey, setOpenKey] = useState(null);
  // 表示中の店舗での実績（SalonOne の売上分析で店舗を絞った時と同じ）。インセンティブは全店舗の実績で計算する
  const all = data.staffInScope || data.staff;
  const rows = useMemo(() => {
    const terms = searchTerms(query);
    return sort.apply(all.filter((r) => matchesText(terms, [r.name, r.storeName])));
  }, [all, sort, query]);
  if (all.length === 0) return null;
  const helpers = all.some((r) => r.home === false);
  // 内訳を開けるのは、表示中の店舗に所属するスタッフ（ヘルプの人のインセンティブは所属の店舗で見る）
  const detail = new Map(data.staff.map((r) => [r.key, r]));
  const save = () => saveCsv(['売上分析', data.month, storeName, 'スタッフ別'], [
    ['スタッフ', '店舗', ...NUMBERS.map((c) => STAFF_COLUMNS[c].label)],
    ...rows.map((r) => [r.name, r.storeName || '', ...NUMBERS.map((c) => {
      const v = STAFF_COLUMNS[c].value(r);
      return v == null ? '' : c === 'rate' ? Math.round(v * 10) / 10 : Math.round(v);
    })]),
  ]);
  return (
    <Card id={id} className="scroll-mt-20" title="スタッフ別" icon="users" pad={false}
      subtitle={helpers ? '表示中の店舗での実績。ヘルプのスタッフも含みます（インセンティブはスタッフごとに全店舗の実績で計算）' : '表示中の店舗での実績'}
      actions={<Button size="sm" icon="download" onClick={save} title="この表を CSV で保存（Excel で開けます）">CSV</Button>}>
      {all.length > 8 ? <div className="px-4 pb-3"><SearchInput value={query} onChange={setQuery} placeholder="名前・店舗で絞り込み" className="sm:max-w-xs" /></div> : null}
      {rows.length === 0 ? <p className="border-t border-line px-4 py-6 text-center text-[13px] text-muted">「{query}」に当たるスタッフはいません</p> : (
        <div className="scroll-x">
          <table className="data-table sticky-first">
            <thead>
              <tr>
                <SortTh sort={sort} id="name" align="left" />
                {NUMBERS.map((c) => <SortTh key={c} sort={sort} id={c} />)}
              </tr>
            </thead>
            <tbody>
              {(every || query ? rows : rows.slice(0, TOP)).map((r) => {
                const open = detail.has(r.key) ? () => setOpenKey(r.key) : undefined;
                return (
                  <tr key={r.key} onClick={open} className={open ? 'cursor-pointer' : ''}>
                    <td className="max-w-[40vw] sm:max-w-none">
                      {open ? (
                        <button type="button" onClick={(e) => { e.stopPropagation(); open(); }} aria-label={`${r.name}のインセンティブの内訳`} className="block max-w-full text-left hover:underline">
                          <span className="block truncate font-semibold text-ink">{r.name}</span>
                        </button>
                      ) : <span className="flex items-center gap-1.5"><span className="truncate font-semibold text-ink">{r.name}</span>{r.home === false ? <Badge tone="neutral">ヘルプ</Badge> : null}</span>}
                      <div className="truncate text-[11px] text-muted">{r.storeName}</div>
                    </td>
                    {NUMBERS.map((c) => <td key={c} className={cx('num-cell', sort.id === c ? 'font-semibold text-ink' : '')}>{STAFF_COLUMNS[c].text(STAFF_COLUMNS[c].value(r))}</td>)}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {query ? null : <ShowAll total={rows.length} top={TOP} all={every} onToggle={() => setEvery(!every)} />}
      <StaffModal summary={data} rows={rows.map((r) => detail.get(r.key)).filter(Boolean)} openKey={openKey} onChange={setOpenKey} goals={goals} />
    </Card>
  );
}

export default function SalesPage() {
  const { month, storeId, storeName, allStoresLabel } = useApp();
  const [metric, setMetric] = useQueryState('metric', 'consumedSales', { values: Object.keys(METRICS) });
  const summary = useSummary(month, storeId);
  // 推移（6ヶ月）は、その月の数字を読めてから取る（同時に取ると SalonOne の 1分 60回の上限に当たる）
  const trend = useTrend(month, storeId, 6, { enabled: summary.ready });
  const data = summary.shown;
  const [focus, setFocus] = useState(null);
  useQueryOnce('focus', setFocus);
  const ready = !!data;
  useEffect(() => {
    if (!ready || !focus) return undefined;
    // 開いた直後は上のカードの高さが決まっていないので、少し待ってから送る
    const timer = setTimeout(() => { scrollToSection(focus === 'new' ? 'new-breakdown' : 'trend', { block: focus === 'new' ? 'start' : 'nearest' }); setFocus(null); }, 80);
    return () => clearTimeout(timer);
  }, [ready, focus]);
  const pick = (id) => { setMetric(id); scrollToSection('trend', { block: 'nearest' }); };
  const scopeName = storeId === 'all' ? allStoresLabel : storeName(storeId);

  return (
    <div>
      <PageHeader inBar title="売上分析" subtitle="施術消化売上は施術 1回分の金額の合計、入金売上・施術数・新規数・既存数・契約数は SalonOne の売上分析と同じ数字です" />
      <ScopeBar data={data} loading={summary.loading} />
      <DataWarnings data={data} error={summary.error} />
      {!data ? (summary.error ? null : <Skeleton className="h-[480px] rounded-2xl" />) : (
        <>
          <SectionNav items={[
            { id: 'trend', label: '月ごと', icon: 'chart-column' }, { id: 'daily', label: '日ごと', icon: 'calendar-days' },
            data.store.parts && data.store.parts.length > 1 && { id: 'parts', label: '合算の内訳', icon: 'combine' },
            { id: 'new-breakdown', label: '新規・契約率', icon: 'user-plus' }, data.upcomingNew && { id: 'upcoming', label: 'これからの新規', icon: 'calendar-clock' },
            (data.staffInScope || data.staff).length > 0 && { id: 'staff', label: 'スタッフ別', icon: 'users' },
          ]} />
          <div className={cx('space-y-4 transition-opacity', summary.stale ? 'opacity-60' : '')}>
            <Kpis data={data} metric={metric} onPick={pick} />
            <div className="grid gap-4 lg:grid-cols-2">
              <TrendCard id="trend" res={trend} month={month} metric={metric} onMetric={setMetric} />
              <DailyCard id="daily" data={data} />
            </div>
            <div id="parts" className="scroll-mt-20 empty:hidden"><StoreParts parts={data.store.parts} total={data.store} storeName={data.stores.length === 1 ? data.stores[0].name : ''} /></div>
            <NewBreakdownCard data={data} id="new-breakdown" />
            <div id="upcoming" className="scroll-mt-20 empty:hidden"><UpcomingNewCard data={data} /></div>
            <StaffTable id="staff" data={data} storeName={scopeName} />
            {data.store.treatmentCount === 0 ? (
              <Card><EmptyState icon="calendar-x" title={`${formatMonthJa(month)}の実績はまだありません`} /></Card>
            ) : null}
            <details className="group text-xs leading-relaxed text-muted">
              <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded py-1 font-semibold hover:text-ink-2 [&::-webkit-details-marker]:hidden"><Icon name="info" size={13} className="shrink-0" />この画面の数字の数え方<Icon name="chevron-down" size={13} className="transition-transform group-open:rotate-180" /></summary>
              <p className="mt-1 pl-5">
                施術消化売上は施術 1回分の金額の合計です（都度・初回は払った施術代、サブスクは月額 ÷ 月の回数、回数券は購入額 ÷ 回数。プランの購入・失効・物販は含めません）。入金売上（返金を差し引いた金額）・施術数・新規数（来店した日で数えます）・既存数（2回目以降の来店）・契約数（新規のお客様のうち回数券・サブスクを契約した人数。後の月の契約も含む）は SalonOne の売上分析と同じ数字、新規の内訳・媒体別の契約率は受付履歴から集計しています。
              </p>
            </details>
          </div>
        </>
      )}
    </div>
  );
}
