import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../app/state.jsx';
import { useQueryState } from '../../app/router.js';
import { useSummary, useGoals, useSpecialGoals } from '../../lib/hooks.js';
import { isManagerOrAbove } from '../../lib/access.js';
import { PageHeader, Card, Button, EmptyState, Skeleton, Segmented, cx } from '../../ui/primitives.jsx';
import Icon from '../../ui/Icon.jsx';
import { addMonths, formatMonthJa, monthsBetween, monthOf } from '../../../shared/dates.js';
import { ScopeBar, DataWarnings } from '../shared/ScopeBar.jsx';
import { NO_GOALS, STAFF_FIELDS, STORE_FIELDS, StoreGoalModal, StaffGoalModal, UnsetNotice, canEditStaff, canEditStore, copyGoals } from './parts.jsx';
import StoreGoals from './StoreGoals.jsx';
import StaffGoals from './StaffGoals.jsx';
import GoalBulk from './GoalBulk.jsx';
import QuarterGoals from './QuarterGoals.jsx';
import SpecialGoals from './SpecialGoals.jsx';

// 前に開いていたタブ（この端末）。ほかの画面からは #/goals?tab=special のように開く
const GOALS_TAB_KEY = 'sise_goals_tab';
const TABS = ['month', 'quarter', 'special'];
const mLabel = (m) => `${Number(m.slice(5))}月`;

// ------------------------------------------------------------
// 単月
// ------------------------------------------------------------
function MonthlyGoals() {
  const { month, storeId, today, stores, storeName, thisMonth } = useApp();
  const summary = useSummary(month, storeId);
  const goalsRes = useGoals(month);
  const data = summary.shown;
  const goals = goalsRes.shown || NO_GOALS;
  // 編集は、この月の目標をサーバーから読めてから（前の月の内容を上書きしないように）
  const ready = goalsRes.ready && !goalsRes.stale;
  const manager = isManagerOrAbove();
  const [editStore, setEditStore] = useState(null);
  const [editStaff, setEditStaff] = useState(null);
  const [bulk, setBulk] = useState(null); // 'store' | 'staff'
  const [copying, setCopying] = useState(false);
  // 参考に出す前月の目標（入力の画面を開いた時だけ読む）
  const prevMonth = addMonths(month, -1);
  const prevGoals = useGoals(prevMonth, { enabled: !!(editStore || editStaff || bulk) }).data || NO_GOALS;

  const diff = monthsBetween(monthOf(today), month);
  const timing = diff > 0 ? 'future' : diff < 0 ? 'past' : 'current';
  const progress = useMemo(() => (data && data.progress) || { total: 30, elapsed: 0, remaining: 30, ratio: 0 }, [data]);
  const prevLabel = `${mLabel(prevMonth)}の実績${prevMonth === thisMonth ? '（途中）' : ''}`;

  const storeRows = data ? data.stores : (storeId === 'all' ? stores : stores.filter((s) => String(s.id) === storeId)).map((s) => ({ storeId: String(s.id), name: s.name }));
  const storeItems = storeRows.map((s) => ({
    store: { storeId: s.storeId, name: s.name || storeName(s.storeId), prev: s.prev || null },
    goal: goals.stores[s.storeId] || null,
    actual: {
      consumedSales: s.consumedSales || 0, depositSales: s.depositSales || 0,
      newVisits: (s.contract3ch && s.contract3ch.visits) || 0,
      contractRatePct: s.contract3ch && s.contract3ch.ratePct != null ? s.contract3ch.ratePct : 0,
      memberCount: s.retention && s.retention.memberCount != null ? s.retention.memberCount : null,
    },
    canEdit: canEditStore(s.storeId),
  }));
  const staffItems = useMemo(() => (data ? data.staff : []).map((row) => ({
    row, goal: (row.staffId && goals.staff[row.staffId]) || null, canEdit: canEditStaff(row),
    sales: row.metrics.consumedSales, deposit: row.metrics.depositSales, prevSales: row.prevConsumedSales,
  })), [data, goals]);

  const editableStores = storeItems.filter((x) => x.canEdit);
  const editableStaff = staffItems.filter((x) => x.canEdit);
  const unset = manager && ready && data && timing !== 'past'
    ? { stores: editableStores.filter((x) => !x.goal).length, staff: editableStaff.filter((x) => !x.goal).length } : { stores: 0, staff: 0 };

  const refsOf = (actual, goal) => [{ label: prevLabel, values: actual }, { label: `${mLabel(prevMonth)}の目標`, values: goal }];
  const staffPrev = (id) => { const x = staffItems.find((i) => i.row.staffId === id); return x ? { consumedSales: x.row.prevConsumedSales, depositSales: x.row.prevDepositSales } : null; };
  const sources = [
    { label: `${mLabel(prevMonth)}の目標`, short: '前月目標', of: (id) => prevGoals[bulk === 'staff' ? 'staff' : 'stores'][id] || null },
    { label: prevLabel, short: '前月実績', of: (id) => (bulk === 'staff' ? staffPrev(id) : (storeItems.find((x) => x.store.storeId === id) || { store: {} }).store.prev) },
  ];
  const bulkButton = (scope, list) => (manager && list.length > 1 ? <Button size="sm" icon="table-2" disabled={!ready} onClick={() => setBulk(scope)}>まとめて入力</Button> : null);

  return (
    <div>
      <ScopeBar data={data} loading={summary.loading} maxAhead={3} />
      <DataWarnings data={data} error={summary.error} />
      {goalsRes.error && !goalsRes.shown ? <Card className="mb-4"><EmptyState compact icon="circle-alert" title="目標を読み込めませんでした" message={goalsRes.error.message} action={<Button size="sm" icon="refresh-cw" onClick={goalsRes.reload}>もう一度読み込む</Button>} /></Card> : null}
      {timing === 'future' ? (
        <div className="mb-4 flex items-center gap-2 rounded-xl border border-line bg-surface px-3.5 py-2.5 text-[13px] text-ink-2">
          <Icon name="calendar-clock" size={16} className="shrink-0 text-muted" />{formatMonthJa(month)}はまだ始まっていません。先に目標を決めておけます。
        </div>
      ) : null}
      <UnsetNotice stores={unset.stores} staff={unset.staff} period={mLabel(month)} copyLabel="前月の目標をコピー" copying={copying} disabled={!ready}
        onCopy={async () => { setCopying(true); await copyGoals(() => goalsRes.copyFrom(prevMonth), '前月'); setCopying(false); }}
        onBulk={() => setBulk(unset.stores && editableStores.length > 1 ? 'store' : 'staff')} />

      <div className={cx('transition-opacity', summary.stale || goalsRes.stale ? 'opacity-60' : '')}>
        {(!data && summary.loading) || !goalsRes.shown ? (goalsRes.error ? null : <Skeleton className="mb-6 h-48 rounded-2xl" />) : (
          <StoreGoals title="店舗の目標" items={storeItems} timing={timing} progress={progress} ready={ready} onEdit={setEditStore} actions={bulkButton('store', editableStores)} />
        )}
        {!data || !goalsRes.shown ? (summary.error || goalsRes.error ? null : <Skeleton className="h-48 rounded-2xl" />) : data.staff.length === 0 ? (
          <Card><EmptyState icon="users" title="表示できるスタッフがいません" message={manager ? 'SalonOne のスタッフとダッシュボードのスタッフを連携してください（設定 > SalonOne連携）' : 'SalonOne のスタッフと連携されていません'} /></Card>
        ) : (
          <StaffGoals title={manager ? 'スタッフの目標' : 'あなたの目標'} items={staffItems} timing={timing} progress={progress} name="month" manager={manager} ready={ready}
            prevLabel={prevLabel} csvName={['目標', month]} onEdit={setEditStaff} actions={bulkButton('staff', editableStaff)} />
        )}
      </div>

      <StoreGoalModal open={!!editStore} onClose={() => setEditStore(null)} store={editStore} periodLabel={formatMonthJa(month)}
        goal={editStore ? goals.stores[editStore.storeId] : null} refs={editStore ? refsOf(editStore.prev, prevGoals.stores[editStore.storeId]) : null}
        onSave={(values) => goalsRes.save('store', editStore.storeId, values)} />
      <StaffGoalModal open={!!editStaff} onClose={() => setEditStaff(null)} row={editStaff} periodLabel={formatMonthJa(month)}
        goal={editStaff && editStaff.staffId ? goals.staff[editStaff.staffId] : null} refs={editStaff ? refsOf(staffPrev(editStaff.staffId), prevGoals.staff[editStaff.staffId]) : null}
        onSave={(values) => goalsRes.save('staff', editStaff.staffId, values)} />
      {bulk && ready ? (
        <GoalBulk key={bulk} scope={bulk} fields={bulk === 'staff' ? STAFF_FIELDS : STORE_FIELDS} sources={sources} periodLabel={formatMonthJa(month)}
          title={bulk === 'staff' ? 'スタッフの目標をまとめて入力' : '店舗の目標をまとめて入力'}
          rows={bulk === 'staff'
            ? editableStaff.map((x) => ({ id: x.row.staffId, name: x.row.name, group: x.row.storeName || '所属なし', storeId: x.row.storeId, goal: x.goal, row: x.row }))
            : editableStores.map((x) => ({ id: x.store.storeId, name: x.store.name, group: '', storeId: x.store.storeId, goal: x.goal }))}
          storeGoal={(id) => goals.stores[id] || null} onSave={goalsRes.saveMany} onClose={() => setBulk(null)} />
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------
// ページ（単月・3ヶ月・特別目標）
// ------------------------------------------------------------
export default function GoalsPage() {
  const { today, stores } = useApp();
  const [first] = useState(() => {
    try { const t = localStorage.getItem(GOALS_TAB_KEY); return TABS.includes(t) ? t : 'month'; } catch (_) { return 'month'; }
  });
  const [tab, setTab] = useQueryState('tab', first, { values: TABS });
  useEffect(() => { try { localStorage.setItem(GOALS_TAB_KEY, tab); } catch (_) { /* noop */ } }, [tab]);
  // 期限が来ていない特別目標の数（見られる店舗のぶん）
  const special = useSpecialGoals();
  const thisMonth = monthOf(today);
  const visible = new Set(stores.map((s) => String(s.id)));
  const activeSpecial = (special.shown || []).filter((g) => visible.has(String(g.storeId)) && monthsBetween(thisMonth, g.deadline) >= 0).length;
  return (
    <div>
      <PageHeader inBar title="目標" subtitle="単月・3ヶ月の目標と、店舗ごとの特別目標を決めて、進み具合と必要なペースを確認します" />
      <Segmented
        className="mb-3"
        value={tab}
        onChange={setTab}
        ariaLabel="目標の期間"
        options={[
          { value: 'month', label: '単月', icon: 'calendar' },
          { value: 'quarter', label: '3ヶ月', icon: 'calendar-range' },
          { value: 'special', label: '特別目標', icon: 'trophy', count: activeSpecial || null },
        ]}
      />
      {tab === 'quarter' ? <QuarterGoals /> : tab === 'special' ? <SpecialGoals goalsRes={special} /> : <MonthlyGoals />}
    </div>
  );
}
