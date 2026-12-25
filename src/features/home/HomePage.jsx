import { useMemo, useState } from 'react';
import { useApp } from '../../app/state.jsx';
import { useSummary, useGoals, useTrend } from '../../lib/hooks.js';
import { currentAccess, currentRole, isManagerOrAbove } from '../../lib/access.js';
import { matchesText, searchTerms } from '../../lib/search.js';
import { Card, PageHeader, Skeleton, EmptyState, Badge, cx } from '../../ui/primitives.jsx';
import { SearchInput, ShowAll, SortSelect, SortTh, useSort } from '../../ui/table.jsx';
import { StatTile, StatusPill, Meter } from '../../ui/stats.jsx';
import { CumulativeChart, ChartTable } from '../../ui/charts.jsx';
import Icon from '../../ui/Icon.jsx';
import { yen, yenShort, num, pct, changeRate } from '../../lib/format.js';
import { forecastMonthEnd } from '../../../shared/metrics.js';
import { addDays, dayOfMonth, formatMonthJa, monthOf } from '../../../shared/dates.js';
import { ScopeBar, DataWarnings } from '../shared/ScopeBar.jsx';
import StaffModal from '../incentives/StaffModal.jsx';
import { ChartLegend, itemStatus, retentionSourceText } from '../incentives/parts.jsx';
import MyHome from './MyHome.jsx';
import TodayCard from './TodayCard.jsx';
import SpecialGoalStrip from '../goals/SpecialGoalStrip.jsx';
import MandalaHomeStrip from '../mandala/HomeStrip.jsx';
import StoreParts from '../shared/StoreParts.jsx';
import { navigate } from '../../app/router.js';

function greeting() {
  const h = new Date().getHours();
  if (h < 11) return 'おはようございます';
  if (h < 18) return 'こんにちは';
  return 'おつかれさまです';
}

function LoadingBlock() {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-[112px] rounded-2xl" />)}
      </div>
      <Skeleton className="h-[320px] rounded-2xl" />
    </div>
  );
}

// ============================================================
// 店舗（店舗責任者・本部・管理者）のホーム
// ============================================================
function StoreKpis({ summary, storeGoal }) {
  const s = summary.store;
  const p = summary.progress;
  const isCurrent = p.elapsed > 0 && p.remaining > 0;
  const forecast = isCurrent ? forecastMonthEnd(s.consumedSales, p.elapsed, p.total) : s.consumedSales;
  const prevTotal = s.prev ? s.prev.consumedSales : null;
  const ret = s.retention || {};
  const unit = s.treatmentCount > 0 ? s.consumedSales / s.treatmentCount : null;
  // どのタイルからも、売上分析の該当する所を開ける（売上分析を見られる人だけ）
  const openSales = (query) => (isManagerOrAbove() ? () => navigate(`/sales?${query}`) : undefined);
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatTile
        label="施術消化売上"
        icon="banknote"
        value={yen(s.consumedSales)}
        delta={changeRate(isCurrent ? forecast : s.consumedSales, prevTotal)}
        deltaSuffix={isCurrent ? '前月比(予測)' : '前月比'}
        sub={isCurrent ? `予測 ${yenShort(forecast)}` : null}
        onClick={openSales('focus=trend&metric=consumedSales')}
        openLabel="施術消化売上の推移を開く"
      >
        {storeGoal ? (
          <div className="mt-3">
            <Meter value={s.consumedSales} max={storeGoal} marker={isCurrent ? storeGoal * p.ratio : null} label="目標達成率" />
            <div className="mt-1 text-[11px] text-muted">目標 {yenShort(storeGoal)} の <span className="font-semibold text-ink-2">{pct((s.consumedSales / storeGoal) * 100, 0)}</span></div>
          </div>
        ) : (
          <button type="button" onClick={() => navigate('/goals')} className="relative mt-3 inline-flex items-center gap-1 self-start py-1 text-[11px] font-semibold text-brand-700 hover:underline dark:text-brand-300">
            <Icon name="target" size={12} />目標を設定
          </button>
        )}
      </StatTile>
      <StatTile label="施術数" icon="hand-heart" value={`${num(s.treatmentCount)}回`}
        delta={changeRate(isCurrent ? forecastMonthEnd(s.treatmentCount, p.elapsed, p.total) : s.treatmentCount, s.prev ? s.prev.treatmentCount : null)}
        deltaSuffix={isCurrent ? '前月比(予測)' : '前月比'}
        sub={unit ? `1回あたり ${yen(unit)}` : null}
        onClick={openSales('focus=trend&metric=treatmentCount')} openLabel="施術数の推移を開く" />
      <StatTile label="新規数" icon="user-plus" value={`${num(s.newCount)}名`}
        sub={(
          <>
            {s.purchaseCount != null ? <span className="whitespace-nowrap">契約 {num(s.purchaseCount)}件{s.newCount ? `（${pct((s.purchaseCount / s.newCount) * 100, 0)}）` : ''}</span> : null}{' '}
            <span className="whitespace-nowrap">3経路 {num(s.contract3ch.visits)}名</span>
          </>
        )}
        onClick={openSales('focus=new')} openLabel="新規の内訳と媒体別の契約率を開く">
        {summary.upcomingNew ? (
          <span className="mt-1 text-[11px] leading-snug text-ink-2">
            これからの予約 <span className="whitespace-nowrap font-semibold text-ink num">{num(summary.upcomingNew.total)}件</span>
            <span className="whitespace-nowrap text-muted">（3経路 {num(summary.upcomingNew.threeChannels)}件）</span>
          </span>
        ) : null}
      </StatTile>
      <StatTile label="会員数（サブスク）" icon="id-card" value={ret.memberCount != null ? `${num(ret.memberCount)}名` : '—'}
        sub={(
          <>
            <span className="whitespace-nowrap">退会率 {pct(ret.churnRatePct)}</span>{' '}
            {ret.avgTenureMonths != null ? <span className="whitespace-nowrap">平均継続 {num(ret.avgTenureMonths, 1)}ヶ月</span> : null}
          </>
        )}
        onClick={openSales('focus=trend&metric=memberCount')} openLabel="会員数の推移を開く" />
    </div>
  );
}

/** 今日・昨日の実績と、目標に届くための 1日の金額（今月を見ている時だけ） */
function RecentDays({ summary, storeGoal }) {
  const s = summary.store;
  const p = summary.progress;
  if (summary.month !== monthOf(summary.asOf)) return null;
  const by = new Map(s.daily.map((d) => [d.date, d]));
  const yesterday = addDays(summary.asOf, -1);
  // 営業した日（施術があった日）の平均。今日はまだ途中なので入れない
  const past = s.daily.filter((d) => d.date < summary.asOf && d.treatmentCount > 0);
  const average = past.length ? past.reduce((a, d) => a + d.consumedSales, 0) / past.length : null;
  const gap = storeGoal ? storeGoal - s.consumedSales : null;
  const day = (d) => ({ value: yen(d ? d.consumedSales : 0), sub: `施術 ${num(d ? d.treatmentCount : 0)}回` });
  const cells = [
    { label: '今日ここまで', ...day(by.get(summary.asOf)) },
    monthOf(yesterday) === summary.month ? { label: '昨日', ...day(by.get(yesterday)) } : null,
    average != null ? { label: '1日の平均', value: yen(average), sub: `営業した ${past.length}日` } : null,
    gap != null ? { label: '目標まで', value: gap > 0 ? `あと ${yenShort(gap)}` : '達成', sub: gap > 0 ? `残り${p.remaining}日・1日 ${yenShort(gap / Math.max(1, p.remaining))}` : `目標 ${yenShort(storeGoal)}`, good: gap <= 0 } : null,
  ].filter(Boolean);
  return (
    <dl className={cx('mb-4 grid gap-2', cells.length === 4 ? 'grid-cols-2 sm:grid-cols-4' : cells.length === 3 ? 'grid-cols-3' : 'grid-cols-2')}>
      {cells.map((c) => (
        <div key={c.label} className="min-w-0 rounded-xl bg-surface-2 px-3 py-2">
          <dt className="truncate text-[11px] font-semibold text-muted">{c.label}</dt>
          <dd className={cx('truncate text-[14px] font-bold num sm:text-[15px]', c.good ? 'text-[var(--text-good)]' : 'text-ink')}>{c.value}</dd>
          <dd className="truncate text-[11px] text-ink-2 num">{c.sub}</dd>
        </div>
      ))}
    </dl>
  );
}

function StoreTrendCard({ summary, storeGoal }) {
  const s = summary.store;
  const p = summary.progress;
  const isCurrent = p.elapsed > 0 && p.remaining > 0;
  const forecast = isCurrent ? forecastMonthEnd(s.consumedSales, p.elapsed, p.total) : null;
  const daily = s.daily.map((d) => ({ day: dayOfMonth(d.date), value: d.consumedSales }));
  let acc = 0;
  const rows = s.daily.map((d) => { acc += d.consumedSales; return { date: d.date, day: d.consumedSales, cum: acc, n: d.treatmentCount }; });
  return (
    <Card title="施術消化売上の推移" icon="chart-line" subtitle={`${formatMonthJa(summary.month)}・日ごとの累計`} className="lg:col-span-2">
      <RecentDays summary={summary} storeGoal={storeGoal} />
      <CumulativeChart days={p.total} elapsed={p.elapsed || p.total} daily={daily} target={storeGoal || undefined} forecast={forecast || undefined}
        format={yenShort} height={240} ariaLabel="店舗の施術消化売上の累計推移" />
      <ChartLegend items={[
        { label: '実績（累計）', color: 'var(--chart-sales)' },
        storeGoal ? { label: '目標ペース', color: 'var(--chart-target)' } : null,
        forecast ? { label: '月末予測', color: 'var(--chart-sales)', dashed: true } : null,
      ].filter(Boolean)} />
      <ChartTable
        columns={[
          { key: 'date', label: '日付' },
          { key: 'day', label: '消化売上', align: 'right', render: (r) => yen(r.day) },
          { key: 'cum', label: '累計', align: 'right', render: (r) => yen(r.cum) },
          { key: 'n', label: '施術数', align: 'right', render: (r) => num(r.n) },
        ]}
        rows={rows}
      />
    </Card>
  );
}

/** 上位 3名はメダルの色、それ以外は番号 */
function RankNumber({ index }) {
  const medal = ['from-gold-300 to-gold-500 text-white', 'from-[#d9dde1] to-[#a9b1b8] text-white', 'from-[#e3b48a] to-[#b77a46] text-white'][index];
  if (medal) {
    return (
      <span className={cx('flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-xs font-bold shadow-card num', medal)}
        aria-label={`${index + 1}位`}>{index + 1}</span>
    );
  }
  return <span className="flex h-7 w-7 shrink-0 items-center justify-center text-xs font-semibold text-muted num" aria-label={`${index + 1}位`}>{index + 1}</span>;
}

function RankChip({ item }) {
  return item.tierIndex >= 0
    ? <Badge tone="gold" icon="award">ランク{item.tierIndex + 1}</Badge>
    : <Badge tone="neutral">ランク外</Badge>;
}

/**
 * チームの状況: 見込み合計・ランクの分布・「あと少し」のスタッフ。
 * 店長・マネージャーが声をかける相手が一目で分かるようにする。
 */
function TeamStatusCard({ summary, onOpen, onShowClose }) {
  const rows = summary.staff;
  // 店舗ごとの設定で段階の数が違うスタッフがいれば、いちばん多い段階の数で並べる
  const tiers = rows.reduce((longest, r) => {
    const t = r.incentive.items[0].tiers;
    return t && t.length > longest.length ? t : longest;
  }, summary.rules.sales.tiers);
  const mixedSales = rows.some((r) => r.incentive.items[0].metric === 'depositSales');
  const totalMonth = rows.reduce((a, r) => a + r.incentive.total, 0);
  // 確定済みの支給期間は確定の記録の合計（表示中の店舗のスタッフ）
  const totalPeriod = summary.close ? summary.close.total : rows.reduce((a, r) => a + r.period.total, 0);
  const dist = [-1, ...tiers.map((_, i) => i)].map((ti) => ({ ti, count: rows.filter((r) => r.incentive.items[0].tierIndex === ti).length }));
  const near = rows
    .filter((r) => r.incentive.items[0].nextTier && r.incentive.items[0].nextTier.sessions <= 5)
    .sort((a, b) => a.incentive.items[0].nextTier.gap - b.incentive.items[0].nextTier.gap);
  const close = near.slice(0, 3);
  const single = summary.stores.length === 1 ? summary.stores[0] : null;
  return (
    <Card title="チームの状況" icon="users-round" subtitle={summary.period.preview ? '制度開始前の試算' : `支給期間 ${summary.period.label}`}
      actions={<button type="button" onClick={() => navigate('/incentives')} className="inline-flex items-center gap-0.5 text-xs font-semibold text-brand-700 hover:underline dark:text-brand-300">内訳<Icon name="chevron-right" size={14} /></button>}>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <div className="text-xs font-semibold text-ink-2">今月の見込み合計</div>
          <div className="mt-1 text-[22px] font-bold text-ink num">{yen(totalMonth)}</div>
        </div>
        <div>
          <div className="text-xs font-semibold text-ink-2">支給期間の合計{summary.close ? '（確定）' : ''}</div>
          <div className="mt-1 text-[22px] font-bold text-ink num">{yen(totalPeriod)}</div>
        </div>
      </div>

      <div className="mt-4">
        <div className="mb-1.5 text-xs font-semibold text-ink-2">{mixedSales ? '売上' : '施術消化売上'}のランク分布</div>
        <div className={cx('grid gap-1', dist.length === 6 ? 'grid-cols-6' : dist.length <= 4 ? 'grid-cols-4' : dist.length === 5 ? 'grid-cols-5' : 'grid-cols-6')}>
          {dist.map((d) => (
            <div key={d.ti} className={cx('rounded-lg py-1.5 text-center', d.count > 0 ? (d.ti >= 0 ? 'bg-gold-50 dark:bg-gold-500/15' : 'bg-surface-3') : 'bg-surface-2')}>
              <div className={cx('text-[15px] font-bold leading-tight num', d.count > 0 ? 'text-ink' : 'text-muted')}>{d.count}</div>
              <div className="whitespace-nowrap text-[10px] leading-tight tracking-tighter text-muted">{d.ti >= 0 ? `ランク${d.ti + 1}` : 'ランク外'}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="mt-4">
        <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-ink-2">
          <Icon name="flag" size={13} className="text-gold-600 dark:text-gold-300" />次のランクまであと少し
        </div>
        {close.length === 0 ? (
          <p className="rounded-xl bg-surface-2 px-3 py-2.5 text-xs text-muted">あと 5回以内で次のランクに届くスタッフはいません</p>
        ) : (
          <ul className="space-y-1.5">
            {close.map((r) => {
              const nt = r.incentive.items[0].nextTier;
              return (
                <li key={r.key}>
                  <button type="button" onClick={() => onOpen(r.key)} className="flex w-full items-center justify-between gap-2 rounded-xl border border-line px-3 py-2 text-left hover:bg-surface-2">
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] font-semibold text-ink">{r.name}</span>
                      <span className="block text-[11px] text-muted">あと{yen(nt.gap)}・約{nt.sessions}回</span>
                    </span>
                    <Badge tone="gold" icon="arrow-up-right">{yen(nt.amount)}へ</Badge>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {near.length > close.length ? (
          <button type="button" onClick={onShowClose} className="mt-1.5 inline-flex items-center gap-0.5 py-1 text-xs font-semibold text-brand-700 hover:underline dark:text-brand-300">
            ほか {near.length - close.length}名を近い順に見る<Icon name="chevron-right" size={13} />
          </button>
        ) : null}
      </div>

      {single ? (
        <div className="mt-4 border-t border-line pt-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold text-ink-2">継続率インセンティブ（{single.name}）</span>
            <StatusPill {...itemStatus(single.retentionIncentive)} />
          </div>
          <ul className="space-y-1 text-xs text-ink-2">
            {single.retentionIncentive.conditions.map((c) => (
              <li key={c.key} className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5">
                  <Icon name={c.current == null ? 'circle-help' : c.met ? 'circle-check' : 'circle-x'} size={14}
                    className={c.current == null ? 'text-muted' : c.met ? 'text-[var(--status-good)]' : 'text-[var(--status-critical)]'} />
                  {c.label}
                </span>
                <span className="font-semibold text-ink num">
                  {c.current == null ? '—' : c.unit === '%' ? pct(c.current) : c.unit === 'ヶ月' ? `${num(c.current, 1)}ヶ月` : `${num(c.current)}${c.unit}`}
                </span>
              </li>
            ))}
          </ul>
          {retentionSourceText(single.retention) ? <p className="mt-2 text-[11px] leading-relaxed text-muted">{retentionSourceText(single.retention)}</p> : null}
        </div>
      ) : null}
    </Card>
  );
}

const nextTierOf = (r) => r.incentive.items[0].nextTier;
const contractOf = (r) => r.incentive.items[2];
const STAFF_COLUMNS = {
  sales: { label: '施術消化売上', value: (r) => r.metrics.consumedSales },
  next: { label: '次のランクまで', value: (r) => (nextTierOf(r) ? nextTierOf(r).gap : null), asc: true },
  rate: { label: '契約率（3経路）', value: (r) => (contractOf(r).visits > 0 ? contractOf(r).ratePct : null) },
  total: { label: '今月見込み', value: (r) => r.incentive.total },
  name: { label: '名前', value: (r) => r.name, asc: true },
};
const TOP = 10; // 最初に出す人数

/** スタッフの一覧の並べ替え・絞り込み（ランキングと、内訳のモーダルの前後の人で同じ並びを使う） */
function useStaffList(summary) {
  const sort = useSort('home.staff', STAFF_COLUMNS, 'sales');
  const [query, setQuery] = useState('');
  const [all, setAll] = useState(false);
  // 順位は、並べ替えても施術消化売上の順位のまま
  const rank = useMemo(() => new Map([...summary.staff].sort((a, b) => b.metrics.consumedSales - a.metrics.consumedSales).map((r, i) => [r.key, i])), [summary.staff]);
  const rows = useMemo(() => {
    const terms = searchTerms(query);
    return sort.apply(summary.staff.filter((r) => matchesText(terms, [r.name, r.storeName])));
  }, [summary.staff, query, sort]);
  return { sort, query, setQuery, all, setAll, rank, rows, shown: all || query ? rows : rows.slice(0, TOP) };
}

function StaffRanking({ summary, goals, list, onOpen }) {
  const { sort, query, setQuery, all, setAll, rank, rows, shown } = list;
  if (summary.staff.length === 0) {
    return <Card title="スタッフ別" icon="users"><EmptyState compact icon="users" title="この範囲のスタッフ実績はまだありません" /></Card>;
  }
  const goalOf = (r) => (goals && goals.staff && r.staffId && goals.staff[r.staffId] ? goals.staff[r.staffId].consumedSales : null);
  const many = summary.staff.length > 5;
  return (
    <Card title="スタッフ別ランキング" icon="trophy" subtitle="選ぶとインセンティブの内訳を表示します" pad={false} id="staff-ranking" className="scroll-mt-16"
      actions={many ? <SearchInput value={query} onChange={setQuery} placeholder="名前・店舗で絞り込み" className="hidden w-56 md:block" /> : null}>
      {/* PC: 表 */}
      <div className="scroll-x hidden md:block">
        <table className="data-table">
          <thead>
            <tr>
              <th className="w-12 text-center">順位</th>
              <SortTh sort={sort} id="name" align="left">スタッフ</SortTh>
              <SortTh sort={sort} id="sales" />
              <SortTh sort={sort} id="next" align="left" className="w-44" />
              <SortTh sort={sort} id="rate" />
              <SortTh sort={sort} id="total" />
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const sales = r.incentive.items[0];
              const nc = contractOf(r);
              const goal = goalOf(r);
              return (
                <tr key={r.key} className="cursor-pointer hover:bg-surface-2" onClick={() => onOpen(r.key)}>
                  <td><div className="flex justify-center"><RankNumber index={rank.get(r.key)} /></div></td>
                  <td className="whitespace-nowrap">
                    <div className="flex items-center gap-2">
                      <button type="button" onClick={(e) => { e.stopPropagation(); onOpen(r.key); }} className="font-semibold text-ink hover:underline">{r.name}</button>
                      <RankChip item={sales} />
                      {!r.linked ? <Badge tone="warn" icon="link-2-off">未連携</Badge> : null}
                    </div>
                    <div className="text-[11px] text-muted">{r.storeName}{goal ? `・目標 ${yenShort(goal)}（${pct((r.metrics.consumedSales / goal) * 100, 0)}）` : ''}</div>
                  </td>
                  <td className="num-cell"><span className="font-semibold text-ink">{yen(r.metrics.consumedSales)}</span></td>
                  <td>
                    <Meter value={sales.current} max={sales.nextTier ? sales.nextTier.min : sales.current || 1} height={6}
                      tone={sales.tierIndex >= 0 ? 'gold' : 'brand'} label={`${r.name}さんの次のランクまでの進み具合`} />
                    <div className="mt-1 flex items-baseline justify-between gap-2 text-[11px] text-muted num">
                      {sales.nextTier ? <><span>あと{yen(sales.nextTier.gap)}</span><span>約{sales.nextTier.sessions}回</span></> : <span className="text-ink-2">最上位ランク</span>}
                    </div>
                    {/* 所属店舗の設定で施術消化売上以外（入金売上）で判定している時は、判定に使った金額を出す */}
                    {sales.metric && sales.metric !== 'consumedSales' ? (
                      <div className="mt-0.5 text-[11px] text-ink-2 num">{sales.label} {yen(sales.current)} で判定</div>
                    ) : null}
                  </td>
                  <td className="num-cell">
                    {nc.visits > 0 ? <><div className="text-ink">{pct(nc.ratePct)}</div><div className="text-[11px] text-muted">{nc.contracts}/{nc.visits}名</div></> : <span className="text-muted">—</span>}
                  </td>
                  <td className="num-cell"><span className="font-bold text-ink">{yen(r.incentive.total)}</span></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {/* スマホ: カード */}
      <div className="px-4 pb-4 md:hidden">
        {summary.staff.length > 1 ? (
          <div className="mb-2 flex gap-2">
            {many ? <SearchInput value={query} onChange={setQuery} placeholder="名前・店舗" label="名前・店舗で絞り込み" className="flex-1" /> : null}
            <SortSelect sort={sort} className={many ? 'w-[52%] shrink-0' : 'flex-1'} />
          </div>
        ) : null}
        <ul className="space-y-2">
          {shown.map((r) => {
            const sales = r.incentive.items[0];
            const nc = contractOf(r);
            return (
              <li key={r.key}>
                <button type="button" onClick={() => onOpen(r.key)} className="flex w-full items-start gap-3 rounded-2xl border border-line p-3 text-left active:bg-surface-2">
                  <RankNumber index={rank.get(r.key)} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate text-[14px] font-bold text-ink">{r.name}</span>
                        <RankChip item={sales} />
                      </span>
                      <span className="shrink-0 text-[15px] font-bold text-ink num">{yen(r.incentive.total)}</span>
                    </span>
                    <span className="mt-0.5 flex items-center justify-between gap-2 text-[11px] text-muted">
                      <span className="truncate">{r.storeName}{!r.linked ? '・未連携' : ''}</span>
                      <span className="shrink-0 num">{sort.id === 'rate' && nc.visits > 0 ? `契約率 ${pct(nc.ratePct)}（${nc.contracts}/${nc.visits}名）` : `消化 ${yen(r.metrics.consumedSales)}`}</span>
                    </span>
                    <Meter className="mt-2" value={sales.current} max={sales.nextTier ? sales.nextTier.min : sales.current || 1} height={6}
                      tone={sales.tierIndex >= 0 ? 'gold' : 'brand'} label={`${r.name}さんの次のランクまでの進み具合`} />
                    <span className="mt-1 block text-[11px] text-ink-2 num">
                      {sales.nextTier ? `次のランクまで あと${yen(sales.nextTier.gap)}（約${sales.nextTier.sessions}回）` : '最上位ランクに到達'}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
      {rows.length === 0 ? <p className="px-4 pb-6 pt-2 text-center text-[13px] text-muted md:pt-6">「{query}」に当たるスタッフはいません</p> : null}
      {query ? null : <ShowAll total={rows.length} top={TOP} all={all} onToggle={() => setAll(!all)} />}
    </Card>
  );
}

const STORE_COLUMNS = {
  name: { label: '店舗', value: (s) => s.name, asc: true },
  sales: { label: '施術消化売上', value: (s) => s.consumedSales },
  treatments: { label: '施術数', value: (s) => s.treatmentCount },
  visits: { label: '新規（3経路）', value: (s) => s.contract3ch.visits },
  rate: { label: '契約率', value: (s) => s.contract3ch.ratePct },
  members: { label: '会員数', value: (s) => (s.retention ? s.retention.memberCount : null) },
  churn: { label: '退会率', value: (s) => (s.retention ? s.retention.churnRatePct : null), asc: true },
};

function StoresTable({ summary }) {
  const { openScope } = useApp();
  const sort = useSort('home.stores', STORE_COLUMNS, 'sales');
  if (summary.stores.length < 2) return null;
  const rows = sort.apply(summary.stores);
  const open = (s) => openScope('/', { storeId: String(s.storeId) });
  const merged = (s) => (s.parts ? <Badge tone="neutral" icon="combine" className="ml-2">合算</Badge> : null);
  return (
    <Card title="店舗別" icon="store" subtitle="選ぶとその店舗だけの表示に切り替わります" pad={false}>
      <div className="scroll-x hidden md:block">
        <table className="data-table">
          <thead>
            <tr>
              <SortTh sort={sort} id="name" align="left" />
              {['sales', 'treatments', 'visits', 'rate', 'members', 'churn'].map((id) => <SortTh key={id} sort={sort} id={id} />)}
              <th>継続率インセン</th>
              <th className="w-8"><span className="sr-only">開く</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.storeId} className="cursor-pointer hover:bg-surface-2" onClick={() => open(s)}>
                <td className="whitespace-nowrap font-semibold text-ink">
                  <button type="button" onClick={(e) => { e.stopPropagation(); open(s); }} className="hover:underline">{s.name}</button>
                  {merged(s)}{!s.linked ? <Badge tone="warn" className="ml-2">未連携</Badge> : null}
                </td>
                <td className="num-cell">{yen(s.consumedSales)}</td>
                <td className="num-cell">{num(s.treatmentCount)}</td>
                <td className="num-cell">{num(s.contract3ch.visits)}</td>
                <td className="num-cell">{s.contract3ch.ratePct != null ? pct(s.contract3ch.ratePct) : '—'}</td>
                <td className="num-cell">{s.retention ? num(s.retention.memberCount) : '—'}</td>
                <td className="num-cell">{s.retention && s.retention.churnRatePct != null ? pct(s.retention.churnRatePct) : '—'}</td>
                <td><StatusPill {...itemStatus(s.retentionIncentive)} /></td>
                <td className="!pl-0"><Icon name="chevron-right" size={15} className="text-muted" /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="px-4 pb-4 md:hidden">
        <SortSelect sort={sort} className="mb-2" />
        <ul className="grid gap-2">
          {rows.map((s) => (
            <li key={s.storeId}>
              <button type="button" onClick={() => open(s)} className="w-full rounded-2xl border border-line p-3 text-left active:bg-surface-2">
                <span className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-[14px] font-bold text-ink">{s.name}</span>
                    {s.parts ? <Badge tone="neutral" icon="combine">合算</Badge> : null}{!s.linked ? <Badge tone="warn">未連携</Badge> : null}
                  </span>
                  <span className="flex shrink-0 items-center gap-1 text-[15px] font-bold text-ink num">{yen(s.consumedSales)}<Icon name="chevron-right" size={15} className="text-muted" /></span>
                </span>
                <span className="mt-1.5 flex items-center justify-between gap-2">
                  <span className="flex min-w-0 flex-wrap gap-x-2.5 gap-y-0.5 text-[11px] text-muted num">
                    {[
                      ['施術', num(s.treatmentCount)],
                      ['新規', num(s.contract3ch.visits)],
                      ['契約率', s.contract3ch.ratePct != null ? pct(s.contract3ch.ratePct, 0) : '—'],
                      ['会員', s.retention ? num(s.retention.memberCount) : '—'],
                      ['退会率', s.retention && s.retention.churnRatePct != null ? pct(s.retention.churnRatePct) : '—'],
                    ].map(([label, value]) => <span key={label} className="whitespace-nowrap">{label} <span className="font-semibold text-ink-2">{value}</span></span>)}
                  </span>
                  <StatusPill {...itemStatus(s.retentionIncentive)} className="shrink-0" />
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </Card>
  );
}

function StoreHome({ summary, goals }) {
  const { storeId } = useApp();
  const [open, setOpen] = useState(null); // 内訳を開いているスタッフの key
  const list = useStaffList(summary);
  const storeGoal = useMemo(() => {
    if (!goals || !goals.stores) return null;
    const ids = storeId === 'all' ? summary.scope.storeIds : [storeId];
    const vals = ids.map((id) => goals.stores[id] && goals.stores[id].consumedSales).filter((v) => v > 0);
    // 全店舗表示では、全店舗に目標がある時だけ合計を目標として扱う（一部だけだと達成率が過大になる）
    return vals.length && vals.length === ids.length ? vals.reduce((a, b) => a + b, 0) : null;
  }, [goals, storeId, summary.scope.storeIds]);
  const me = summary.me;
  // 「次のランクまであと少し」の続き: ランキングを近い順にして、そこまで送る
  const showClose = () => {
    list.sort.set({ id: 'next', desc: false });
    list.setQuery('');
    const el = document.getElementById('staff-ranking');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="space-y-4">
      {me ? (
        <button type="button" onClick={() => setOpen(me.key)}
          className="relative flex w-full items-center gap-3 overflow-hidden rounded-[18px] bg-[linear-gradient(140deg,#21633f_0%,#184b33_60%,#0d2f20_100%)] px-4 py-3.5 text-left text-white shadow-card transition-transform active:scale-[0.995]">
          <span className="pointer-events-none absolute -right-10 -top-14 h-36 w-36 rounded-full bg-white/[0.06]" aria-hidden="true" />
          <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gold-400/20 text-gold-300"><Icon name="award" size={20} /></span>
          <span className="relative min-w-0 flex-1">
            <span className="block text-xs font-semibold text-white/70">あなたの今月のインセンティブ{summary.period.preview ? '（試算）' : ''}</span>
            <span className="block text-xl font-bold num">{yen(me.incentive.total)}</span>
            <span className="block text-[11px] text-white/70 num">{me.incentive.items[0].label || '施術消化売上'} {yen(me.incentive.items[0].current)}・施術 {num(me.metrics.treatmentCount)}回</span>
          </span>
          {me.incentive.items[0].nextTier ? (
            <span className="relative hidden text-right text-xs text-white/70 sm:block">
              次のランクまで<span className="block text-[13px] font-bold text-gold-200 num">あと{yen(me.incentive.items[0].nextTier.gap)}</span>
            </span>
          ) : null}
          <Icon name="chevron-right" size={18} className="relative shrink-0 text-white/60" />
        </button>
      ) : null}
      <StoreKpis summary={summary} storeGoal={storeGoal} />
      {/* 店舗の合算をしている店舗（例: 大和店 = si'se 大和店 + titi 大和店）の内訳 */}
      <StoreParts parts={summary.store.parts} total={summary.store} storeName={summary.stores.length === 1 ? summary.stores[0].name : ''} />
      <div className="grid gap-4 lg:grid-cols-3">
        <StoreTrendCard summary={summary} storeGoal={storeGoal} />
        <TeamStatusCard summary={summary} onOpen={setOpen} onShowClose={showClose} />
      </div>
      <StoresTable summary={summary} />
      <StaffRanking summary={summary} goals={goals} list={list} onOpen={setOpen} />
      <StaffModal summary={summary} rows={list.rows} openKey={open} onChange={setOpen} goals={goals} />
    </div>
  );
}

export default function HomePage() {
  const { month, storeId } = useApp();
  const summary = useSummary(month, storeId);
  const goals = useGoals(month);
  const data = summary.shown;
  const isStaff = currentRole() === 'staff';
  // 自己ベストの比較用（スタッフ本人のときだけ。この月の数字を読めてから取る）
  const trend = useTrend(isStaff ? month : null, storeId, 6, { enabled: summary.ready });
  const title = currentAccess ? `${greeting()}、${currentAccess.name}さん` : 'ダッシュボード';

  return (
    <div>
      <PageHeader inBar={!currentAccess} title={title} subtitle={isStaff ? null : 'SalonOne の実績から、店舗とスタッフの売上・インセンティブを表示しています'} />
      <ScopeBar data={data} loading={summary.loading} />
      <DataWarnings data={data} error={summary.error} preview />
      <TodayCard />
      {/* マンダラ（今週の振り返り・今日の日報）。SalonOne の読み込みを待たずに出す */}
      <MandalaHomeStrip />
      {!data ? <LoadingBlock /> : (
        <div className={cx('transition-opacity', summary.stale ? 'opacity-60' : '')}>
          <SpecialGoalStrip summary={data} />
          {isStaff
            ? <MyHome summary={data} goals={goals.shown} trend={trend.shown} stale={summary.stale} />
            : <StoreHome summary={data} goals={goals.shown} />}
        </div>
      )}
    </div>
  );
}
