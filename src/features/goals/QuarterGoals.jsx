import { useMemo, useState } from 'react';
import { useApp } from '../../app/state.jsx';
import { useSummary, useGoals, useQuarterGoals } from '../../lib/hooks.js';
import { isManagerOrAbove } from '../../lib/access.js';
import { Card, Button, EmptyState, Skeleton, cx } from '../../ui/primitives.jsx';
import { StorePicker } from '../../ui/pickers.jsx';
import { showToast, confirmDialog } from '../../ui/feedback.jsx';
import Icon from '../../ui/Icon.jsx';
import { yen, signedYen } from '../../lib/format.js';
import { addMonths, monthOf, monthsBetween, quarterStart, quarterMonths, quarterProgress, formatQuarterJa } from '../../../shared/dates.js';
import { DataStamp, DataWarnings } from '../shared/ScopeBar.jsx';
import { NO_GOALS, STAFF_FIELDS, STORE_FIELDS, StoreGoalModal, StaffGoalModal, UnsetNotice, canEditStaff, canEditStore, copyGoals } from './parts.jsx';
import StoreGoals from './StoreGoals.jsx';
import StaffGoals from './StaffGoals.jsx';
import GoalBulk from './GoalBulk.jsx';

// ============================================================
// 3ヶ月の目標（1〜3月・4〜6月・7〜9月・10〜12月）
// ------------------------------------------------------------
// 実績は 3ヶ月それぞれの集計（/api/salonone summary）を足し合わせる。
// 契約率は 3ヶ月の通算、会員数はいちばん新しい月の人数。
// ============================================================

function QuarterPicker({ value, onChange, min, max }) {
  const canPrev = !min || monthsBetween(min, value) > 0;
  const canNext = !max || monthsBetween(value, max) > 0;
  return (
    <div className="inline-flex h-10 items-center rounded-xl border border-line bg-surface shadow-card">
      <button type="button" className="flex h-full w-9 items-center justify-center rounded-l-xl text-ink-2 hover:bg-surface-2 disabled:opacity-30"
        onClick={() => onChange(addMonths(value, -3))} disabled={!canPrev} aria-label="前の 3ヶ月">
        <Icon name="chevron-left" size={16} />
      </button>
      <span className="min-w-[128px] px-1 text-center text-sm font-bold text-ink num" aria-live="polite">{formatQuarterJa(value)}</span>
      <button type="button" className="flex h-full w-9 items-center justify-center rounded-r-xl text-ink-2 hover:bg-surface-2 disabled:opacity-30"
        onClick={() => onChange(addMonths(value, 3))} disabled={!canNext} aria-label="次の 3ヶ月">
        <Icon name="chevron-right" size={16} />
      </button>
    </div>
  );
}

const mLabel = (m) => `${Number(m.slice(5))}月`;

/** 店舗の 3ヶ月の実績 */
function storeTotals(monthData, sid) {
  const out = { consumedSales: 0, depositSales: 0, visits: 0, contracts: 0, memberCount: null, byMonth: {} };
  for (const d of monthData) {
    if (!d) continue;
    const row = d.stores.find((s) => s.storeId === sid);
    if (!row) continue;
    out.consumedSales += row.consumedSales || 0;
    out.depositSales += row.depositSales || 0;
    out.visits += (row.contract3ch && row.contract3ch.visits) || 0;
    out.contracts += (row.contract3ch && row.contract3ch.contracts) || 0;
    if (row.retention && row.retention.memberCount != null) out.memberCount = row.retention.memberCount;
    out.byMonth[d.month] = row.consumedSales || 0;
  }
  out.ratePct = out.visits > 0 ? (out.contracts / out.visits) * 100 : 0;
  return out;
}

/** スタッフの 3ヶ月の実績（SalonOne のスタッフごと） */
function staffTotals(monthData) {
  const map = new Map();
  for (const d of monthData) {
    if (!d) continue;
    for (const row of d.staff) {
      const acc = map.get(row.key) || { row, consumedSales: 0, depositSales: 0, byMonth: {} };
      acc.row = row; // 名前・連携はいちばん新しい月のもの
      acc.consumedSales += row.metrics.consumedSales || 0;
      acc.depositSales += row.metrics.depositSales || 0;
      acc.byMonth[d.month] = row.metrics.consumedSales || 0;
      map.set(row.key, acc);
    }
  }
  return Array.from(map.values()).sort((a, b) => b.consumedSales - a.consumedSales || a.row.name.localeCompare(b.row.name, 'ja'));
}

/** 月ごとの実績と単月の目標（3ヶ月の目標との差も） */
function MonthBreakdown({ months, actual, monthlyGoals, quarterTarget, thisMonth }) {
  const goalSum = months.reduce((s, m) => s + (monthlyGoals[m] || 0), 0);
  const allSet = months.every((m) => monthlyGoals[m]);
  const diff = quarterTarget && goalSum ? goalSum - quarterTarget : null;
  return (
    <div className="mt-3 rounded-xl border border-line">
      <table className="data-table text-xs">
        <thead>
          <tr><th>月</th><th className="text-right">実績</th><th className="text-right">単月の目標</th></tr>
        </thead>
        <tbody>
          {months.map((m) => (
            <tr key={m}>
              <td>{mLabel(m)}{m === thisMonth ? <span className="ml-1 text-[10px] text-muted">今月</span> : null}</td>
              <td className="num-cell">{monthsBetween(m, thisMonth) >= 0 ? yen(actual[m] || 0) : '—'}</td>
              <td className="num-cell">{monthlyGoals[m] ? yen(monthlyGoals[m]) : <span className="text-muted">未設定</span>}</td>
            </tr>
          ))}
          <tr>
            <td className="font-semibold">合計</td>
            <td className="num-cell font-semibold">{yen(months.reduce((s, m) => s + (actual[m] || 0), 0))}</td>
            <td className="num-cell font-semibold">{goalSum ? yen(goalSum) : '—'}</td>
          </tr>
        </tbody>
      </table>
      {diff != null && allSet && Math.abs(diff) >= 1000 ? (
        <p className="border-t border-line px-3 py-2 text-[11px] text-ink-2">
          単月の目標の合計が 3ヶ月の目標より <span className="font-semibold num">{signedYen(diff)}</span>{diff < 0 ? '（足りません）' : ''}
        </p>
      ) : null}
    </div>
  );
}

export default function QuarterGoals() {
  const { month, setMonth, storeId, setStoreId, stores, canSelectAll, allStoresLabel, today, storeName } = useApp();
  const thisMonth = monthOf(today);
  const start = quarterStart(month);
  const months = useMemo(() => quarterMonths(start), [start]);
  // 期を移ったら、表示中の月もその期に合わせる（今月を含む期なら今月）
  const setStart = (s) => setMonth(quarterMonths(s).includes(thisMonth) ? thisMonth : s);
  const maxStart = quarterStart(addMonths(thisMonth, 3));

  // 3ヶ月それぞれの実績（まだ来ていない月は取らない。1ヶ月目はスタッフの一覧のため未来でも取る）
  const shownMonths = months.map((m, i) => (i === 0 || monthsBetween(m, thisMonth) >= 0 ? m : null));
  const s0 = useSummary(shownMonths[0], storeId);
  const s1 = useSummary(shownMonths[1], storeId);
  const s2 = useSummary(shownMonths[2], storeId);
  const sums = [s0, s1, s2];
  const monthData = shownMonths.map((m, i) => (m ? sums[i].data : null));
  const loading = shownMonths.some((m, i) => m && !sums[i].data && !sums[i].error);
  const updating = shownMonths.some((m, i) => m && sums[i].loading);
  const latest = [...monthData].reverse().find(Boolean) || null;
  // 読めなかった月（その月の分が合計に入っていないので、ほかの月が読めていても知らせる）
  const failed = shownMonths.map((m, i) => (m && !sums[i].data ? sums[i].error : null)).find(Boolean);

  // 単月の目標（内訳の表示用）
  const g0 = useGoals(months[0]);
  const g1 = useGoals(months[1]);
  const g2 = useGoals(months[2]);
  const monthlyDocs = [g0, g1, g2].map((g) => g.shown || NO_GOALS);
  const qRes = useQuarterGoals(start);
  const goals = qRes.shown || NO_GOALS;
  const ready = qRes.ready && !qRes.stale;

  const [editStore, setEditStore] = useState(null);
  const [editStaff, setEditStaff] = useState(null);
  const [bulk, setBulk] = useState(null); // 'store' | 'staff'
  const [busy, setBusy] = useState('');
  const manager = isManagerOrAbove();
  // 参考に出す前の 3ヶ月の目標（入力の画面を開いた時だけ読む）
  const prevGoals = useQuarterGoals(addMonths(start, -3), { enabled: !!(editStore || editStaff || bulk) }).data || NO_GOALS;

  const diffStart = monthsBetween(quarterStart(thisMonth), start);
  const timing = diffStart > 0 ? 'future' : diffStart < 0 ? 'past' : 'current';
  const asOf = latest ? latest.asOf : today;
  const progress = useMemo(() => quarterProgress(start, asOf), [start, asOf]);
  const periodLabel = formatQuarterJa(start);

  const storeRows = latest ? latest.stores : (storeId === 'all' ? stores : stores.filter((s) => String(s.id) === storeId)).map((s) => ({ storeId: String(s.id), name: s.name }));
  const storeItems = storeRows.map((s) => {
    const goal = goals.stores[s.storeId] || null;
    const t = storeTotals(monthData, s.storeId);
    const monthlyGoals = Object.fromEntries(months.map((m, i) => [m, monthlyDocs[i].stores[s.storeId] && monthlyDocs[i].stores[s.storeId].consumedSales]));
    return {
      store: { storeId: s.storeId, name: s.name || storeName(s.storeId) }, goal,
      actual: { consumedSales: t.consumedSales, depositSales: t.depositSales, newVisits: t.visits, contractRatePct: t.ratePct, memberCount: t.memberCount },
      canEdit: canEditStore(s.storeId),
      extra: goal || Object.values(monthlyGoals).some(Boolean)
        ? <MonthBreakdown months={months} actual={t.byMonth} monthlyGoals={monthlyGoals} quarterTarget={goal && goal.consumedSales} thisMonth={thisMonth} /> : null,
    };
  });
  const staffItems = staffTotals(monthData).map(({ row, consumedSales, depositSales, byMonth }) => ({
    row, goal: (row.staffId && goals.staff[row.staffId]) || null, canEdit: canEditStaff(row), sales: consumedSales, deposit: depositSales,
    months: timing === 'future' ? null : months.map((m) => ({ label: mLabel(m), value: monthsBetween(m, thisMonth) >= 0 ? byMonth[m] || 0 : null })),
  }));
  const editableStores = storeItems.filter((x) => x.canEdit);
  const editableStaff = staffItems.filter((x) => x.canEdit);
  const unset = manager && ready && latest && timing !== 'past'
    ? { stores: editableStores.filter((x) => !x.goal).length, staff: editableStaff.filter((x) => !x.goal).length } : { stores: 0, staff: 0 };
  const hasGoals = Object.keys(goals.stores).length + Object.keys(goals.staff).length > 0;

  const split = async () => {
    const ok = await confirmDialog({
      title: '単月の目標に振り分けますか？',
      message: `${periodLabel}の目標を 3等分して、まだ目標を決めていない月に入れます（売上は 1,000円単位、端数は 3ヶ月目）。契約率は毎月同じ、会員数は 3ヶ月目の目標になります。決めてある単月の目標は変えません。`,
      confirmLabel: '振り分ける',
    });
    if (!ok) return;
    setBusy('split');
    try {
      const r = await qRes.splitToMonths();
      showToast(r.filled > 0
        ? `単月の目標を ${r.filled}件入れました${r.skipped ? `（決めてあった ${r.skipped}件はそのまま）` : ''}`
        : (r.skipped ? '単月の目標はすでに決めてあります' : '振り分けられる 3ヶ月の目標がありません'), r.filled > 0 ? 'success' : 'info');
    } catch (e) {
      showToast(e.message, 'error');
    } finally {
      setBusy('');
    }
  };
  const refsOf = (goal) => [{ label: '前の 3ヶ月の目標', values: goal }];
  const sources = [{ label: '前の 3ヶ月の目標', short: '前の期の目標', of: (id) => prevGoals[bulk === 'staff' ? 'staff' : 'stores'][id] || null }];
  const bulkButton = (scope, list) => (manager && list.length > 1 ? <Button size="sm" icon="table-2" disabled={!ready} onClick={() => setBulk(scope)}>まとめて入力</Button> : null);

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2 sm:mb-4">
        <QuarterPicker value={start} onChange={setStart} min="2025-01" max={maxStart} />
        <StorePicker value={storeId} onChange={setStoreId} stores={stores} allowAll={canSelectAll} allLabel={allStoresLabel} className="flex-1 sm:flex-none" />
        <div className="flex min-w-0 grow basis-full flex-wrap items-center justify-between gap-2 sm:basis-0 sm:justify-end">
          {latest ? <DataStamp data={latest} loading={updating} /> : <span />}
          {manager && hasGoals ? <Button size="sm" icon="split" onClick={split} loading={busy === 'split'} disabled={!ready}>単月の目標に振り分け</Button> : null}
        </div>
      </div>
      <DataWarnings data={failed ? null : latest} error={failed} />
      {timing === 'future' ? (
        <div className="mb-4 flex items-center gap-2 rounded-xl border border-line bg-surface px-3.5 py-2.5 text-[13px] text-ink-2">
          <Icon name="calendar-clock" size={16} className="shrink-0 text-muted" />{periodLabel}はまだ始まっていません。先に目標を決めておけます。
        </div>
      ) : null}
      <UnsetNotice stores={unset.stores} staff={unset.staff} period={periodLabel} copyLabel="前の 3ヶ月をコピー" copying={busy === 'copy'} disabled={!ready}
        onCopy={async () => { setBusy('copy'); await copyGoals(() => qRes.copyFrom(addMonths(start, -3)), '前の 3ヶ月'); setBusy(''); }}
        onBulk={() => setBulk(unset.stores && editableStores.length > 1 ? 'store' : 'staff')} />

      <div className={cx('transition-opacity', (loading && latest) || qRes.stale ? 'opacity-60' : '')}>
        {(loading && !latest) || !qRes.shown ? (qRes.error ? null : <Skeleton className="mb-6 h-48 rounded-2xl" />) : (
          <StoreGoals title="店舗の 3ヶ月の目標" items={storeItems} timing={timing} progress={progress} quarter ready={ready} onEdit={setEditStore} actions={bulkButton('store', editableStores)} />
        )}
        {(loading && !latest) || !qRes.shown ? (qRes.error ? null : <Skeleton className="h-48 rounded-2xl" />) : staffItems.length === 0 ? (
          <Card><EmptyState icon="users" title="表示できるスタッフがいません" message={timing === 'future' ? 'この 3ヶ月が始まると実績が表示されます' : manager ? 'SalonOne のスタッフとダッシュボードのスタッフを連携してください（設定 > SalonOne連携）' : 'SalonOne のスタッフと連携されていません'} /></Card>
        ) : (
          <StaffGoals title={manager ? 'スタッフの 3ヶ月の目標' : 'あなたの 3ヶ月の目標'} items={staffItems} months={3} timing={timing} progress={progress} name="quarter" manager={manager} ready={ready}
            csvName={['目標', `${months[0]}から3ヶ月`]} onEdit={setEditStaff} actions={bulkButton('staff', editableStaff)} />
        )}
      </div>

      <StoreGoalModal open={!!editStore} onClose={() => setEditStore(null)} store={editStore} period="quarter" periodLabel={periodLabel}
        goal={editStore ? goals.stores[editStore.storeId] : null} refs={editStore ? refsOf(prevGoals.stores[editStore.storeId]) : null}
        onSave={(values) => qRes.save('store', editStore.storeId, values)} />
      <StaffGoalModal open={!!editStaff} onClose={() => setEditStaff(null)} row={editStaff} period="quarter" periodLabel={periodLabel}
        goal={editStaff && editStaff.staffId ? goals.staff[editStaff.staffId] : null} refs={editStaff ? refsOf(prevGoals.staff[editStaff.staffId]) : null}
        onSave={(values) => qRes.save('staff', editStaff.staffId, values)} />
      {bulk && ready ? (
        <GoalBulk key={bulk} scope={bulk} months={3} fields={bulk === 'staff' ? STAFF_FIELDS : STORE_FIELDS} sources={sources} periodLabel={`${periodLabel}の合計`}
          title={bulk === 'staff' ? 'スタッフの 3ヶ月の目標をまとめて入力' : '店舗の 3ヶ月の目標をまとめて入力'}
          rows={bulk === 'staff'
            ? editableStaff.map((x) => ({ id: x.row.staffId, name: x.row.name, group: x.row.storeName || '所属なし', storeId: x.row.storeId, goal: x.goal, row: x.row }))
            : editableStores.map((x) => ({ id: x.store.storeId, name: x.store.name, group: '', storeId: x.store.storeId, goal: x.goal }))}
          storeGoal={(id) => goals.stores[id] || null} onSave={qRes.saveMany} onClose={() => setBulk(null)} />
      ) : null}
    </div>
  );
}
