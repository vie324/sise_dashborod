import { useEffect } from 'react';
import { useApp } from '../../app/state.jsx';
import { useSummary, useTrend } from '../../lib/hooks.js';
import { PageHeader, Card, Skeleton, EmptyState, Badge, cx } from '../../ui/primitives.jsx';
import { StatTile } from '../../ui/stats.jsx';
import { ColumnChart, ChartTable } from '../../ui/charts.jsx';
import Icon from '../../ui/Icon.jsx';
import { yen, yenShort, num, pct, changeRate } from '../../lib/format.js';
import { formatMonthJa, dayOfMonth, weekdayOf } from '../../../shared/dates.js';
import { forecastMonthEnd } from '../../../shared/metrics.js';
import { ScopeBar, DataWarnings, LoadError } from '../shared/ScopeBar.jsx';
import ConsumedBasisNote from '../shared/ConsumedBasisNote.jsx';
import { currentQuery } from '../../app/router.js';
import NewBreakdownCard from './NewBreakdownCard.jsx';
import UpcomingNewCard from './UpcomingNewCard.jsx';
import StoreParts from '../shared/StoreParts.jsx';

const WD = ['日', '月', '火', '水', '木', '金', '土'];

function Kpis({ data }) {
  const s = data.store;
  const prev = s.prev;
  const p = data.progress;
  const isCurrent = p.elapsed > 0 && p.remaining > 0;
  const fc = (v) => (isCurrent ? forecastMonthEnd(v, p.elapsed, p.total) : v);
  const suffix = isCurrent ? '前月比(予測)' : '前月比';
  const rate = s.newCount > 0 && s.purchaseCount != null ? (s.purchaseCount / s.newCount) * 100 : null;
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
      <StatTile label="施術消化売上" icon="banknote" value={yen(s.consumedSales)} delta={changeRate(fc(s.consumedSales), prev && prev.consumedSales)} deltaSuffix={suffix}
        sub={s.salonOneConsumedSales != null ? `SalonOne の消化売上 ${yen(s.salonOneConsumedSales)}` : '施術 1回分の合計'} />
      <StatTile label="入金売上" icon="wallet" value={yen(s.depositSales)} delta={changeRate(fc(s.depositSales), prev && prev.depositSales)} deltaSuffix={suffix} />
      <StatTile label="施術数" icon="hand-heart" value={`${num(s.treatmentCount)}回`} delta={changeRate(fc(s.treatmentCount), prev && prev.treatmentCount)} deltaSuffix={suffix}
        sub={s.treatmentCount ? `1回あたり ${yen(s.consumedSales / s.treatmentCount)}` : null} />
      <StatTile label="新規数" icon="user-plus" value={`${num(s.newCount)}名`}
        sub={s.purchaseCount != null ? `契約数 ${num(s.purchaseCount)}件・契約率 ${pct(rate)}` : null} />
      <StatTile label="既存数" icon="repeat" value={`${num(s.repeatCount)}回`} sub="2回目以降の来店" />
      <StatTile label="顧客数" icon="users" value={`${num(s.customerCount)}名`} sub={s.customerCount ? `1人あたり ${(s.treatmentCount / s.customerCount).toFixed(1)}回` : null} />
    </div>
  );
}

function TrendCard({ res, month }) {
  const trend = res.shown;
  if (!trend) {
    return res.error
      ? <Card title="施術消化売上の推移（月別）" icon="chart-column"><LoadError error={res.error} title="推移を取得できませんでした" className="" /></Card>
      : <Skeleton className="h-[320px] rounded-2xl" />;
  }
  const rows = trend.months.filter((m) => !m.future);
  // 施術消化売上の記録が無い月（SalonOne の売上分析の消化売上で埋めた月）
  const oldBasis = rows.filter((m) => m.consumedBasis === 'salonone');
  const data = rows.map((m) => ({ key: m.month, label: `${Number(m.month.slice(5))}月`, value: m.consumedSales, sub: `施術 ${num(m.treatmentCount)}回・新規 ${num(m.newCount)}名` }));
  return (
    <Card title="施術消化売上の推移（月別）" icon="chart-column" subtitle={`直近${rows.length}ヶ月・${formatMonthJa(month)}を強調`} className={cx('transition-opacity', res.stale ? 'opacity-60' : '')}>
      <ColumnChart data={data} highlightKey={month} format={yenShort} height={220} ariaLabel="月別の施術消化売上" />
      <ChartTable
        columns={[
          { key: 'month', label: '月', render: (r) => formatMonthJa(r.month) },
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
      {oldBasis.length ? <ConsumedBasisNote months={oldBasis.map((m) => m.month)} /> : null}
    </Card>
  );
}

function DailyCard({ data }) {
  const days = data.progress.total;
  const byDay = new Map(data.store.daily.map((d) => [dayOfMonth(d.date), d]));
  const series = Array.from({ length: days }, (_, i) => {
    const d = byDay.get(i + 1);
    const date = `${data.month}-${String(i + 1).padStart(2, '0')}`;
    return { key: date, label: `${i + 1}`, value: d ? d.consumedSales : 0, sub: `${WD[weekdayOf(date)]}曜・施術 ${d ? d.treatmentCount : 0}回` };
  });
  return (
    <Card title="日別の施術消化売上" icon="calendar-days" subtitle={formatMonthJa(data.month)}>
      <ColumnChart data={series} format={yenShort} height={200} labelEvery={5} ariaLabel="日別の施術消化売上" />
      <ChartTable
        columns={[
          { key: 'date', label: '日付' },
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

function StaffTable({ data }) {
  // 表示中の店舗での実績（SalonOne の売上分析で店舗を絞った時と同じ）。インセンティブは全店舗の実績で計算する
  const rows = data.staffInScope || data.staff;
  if (rows.length === 0) return null;
  const helpers = rows.some((r) => r.home === false);
  return (
    <Card title="スタッフ別" icon="users" pad={false}
      subtitle={helpers ? '表示中の店舗での実績。ヘルプのスタッフも含みます（インセンティブはスタッフごとに全店舗の実績で計算）' : '表示中の店舗での実績'}>
      <div className="scroll-x">
        <table className="data-table">
          <thead>
            <tr>
              <th>スタッフ</th>
              <th className="text-right">施術消化売上</th>
              <th className="text-right">新規数</th>
              <th className="text-right">既存数</th>
              <th className="text-right">契約数</th>
              <th className="text-right">契約率</th>
              <th className="text-right">施術数</th>
              <th className="text-right">顧客数</th>
              <th className="text-right">入金売上</th>
              <th className="text-right">うち既存顧客</th>
              <th className="text-right">1回あたり</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const m = r.metrics;
              return (
                <tr key={r.key}>
                  <td className="whitespace-nowrap">
                    <div className="flex items-center gap-1.5 font-semibold text-ink">{r.name}{r.home === false ? <Badge tone="neutral">ヘルプ</Badge> : null}</div>
                    <div className="text-[11px] text-muted">{r.storeName}</div>
                  </td>
                  <td className="num-cell font-semibold text-ink">{yen(m.consumedSales)}</td>
                  <td className="num-cell">{num(m.newCount)}</td>
                  <td className="num-cell">{num(m.repeatCount)}</td>
                  <td className="num-cell">{num(m.purchaseCount)}</td>
                  <td className="num-cell">{m.newCount > 0 && m.purchaseCount != null ? pct((m.purchaseCount / m.newCount) * 100, 0) : '—'}</td>
                  <td className="num-cell">{num(m.treatmentCount)}</td>
                  <td className="num-cell">{num(m.customerCount)}</td>
                  <td className="num-cell">{yen(m.depositSales)}</td>
                  <td className="num-cell">{yen(m.existingConsumedSales)}</td>
                  <td className="num-cell">{m.treatmentCount ? yen(m.consumedSales / m.treatmentCount) : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

export default function SalesPage() {
  const { month, storeId } = useApp();
  const summary = useSummary(month, storeId);
  // 推移（6ヶ月）は、その月の数字を読めてから取る（同時に取ると SalonOne の 1分 60回の上限に当たる）
  const trend = useTrend(summary.data ? month : null, storeId, 6);
  const data = summary.shown;
  // ホームの「新規数」から来たとき（#/sales?focus=new）は、新規の内訳までスクロールする
  const ready = !!data;
  useEffect(() => {
    if (!ready || currentQuery().get('focus') !== 'new') return;
    const el = document.getElementById('new-breakdown');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [ready]);
  return (
    <div>
      <PageHeader title="売上分析" subtitle="施術消化売上は施術 1回分の金額の合計、入金売上・施術数・新規数・既存数・契約数は SalonOne の売上分析と同じ数字です" />
      <ScopeBar data={data} />
      <DataWarnings data={data} error={summary.error} />
      {!data ? <Skeleton className="h-[480px] rounded-2xl" /> : (
        <div className={cx('space-y-4 transition-opacity', summary.stale || summary.loading ? 'opacity-60' : '')}>
          <Kpis data={data} />
          <StoreParts parts={data.store.parts} total={data.store} storeName={data.stores.length === 1 ? data.stores[0].name : ''} />
          <NewBreakdownCard data={data} id="new-breakdown" />
          <UpcomingNewCard data={data} />
          <div className="grid gap-4 lg:grid-cols-2">
            <TrendCard res={trend} month={month} />
            <DailyCard data={data} />
          </div>
          <StaffTable data={data} />
          {data.store.treatmentCount === 0 ? (
            <Card><EmptyState icon="calendar-x" title={`${formatMonthJa(month)}の実績はまだありません`} /></Card>
          ) : null}
          <p className="flex items-start gap-1.5 text-xs leading-relaxed text-muted">
            <Icon name="info" size={13} className="mt-0.5 shrink-0" />
            施術消化売上は施術 1回分の金額の合計です（都度・初回は払った施術代、サブスクは月額 ÷ 月の回数、回数券は購入額 ÷ 回数。プランの購入・失効・物販は含めません）。入金売上（返金を差し引いた金額）・施術数・新規数（来店した日で数えます）・既存数（2回目以降の来店）・契約数（新規のお客様のうち回数券・サブスクを契約した人数。後の月の契約も含む）は SalonOne の売上分析と同じ数字、新規の内訳・媒体別の契約率は受付履歴から集計しています。
          </p>
        </div>
      )}
    </div>
  );
}
