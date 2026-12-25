import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../app/state.jsx';
import { useGoals, useLeads, useSummary, useUnclosed } from '../../lib/hooks.js';
import { isAdminLike, isManagerOrAbove } from '../../lib/access.js';
import { addMonths, dayOfMonth } from '../../../shared/dates.js';
import { unrecordedLeads } from '../../../shared/leads.js';

// ============================================================
// やること（ホームの「今日やること」・メニューの件数の印）
// ------------------------------------------------------------
// 表示中の店舗の、今月と先月の分。画面で読んだ内容から数えるだけで、このために SalonOne へは取りに行かない。
// まだ使っていない機能のことは出さない（新規台帳に 1件も記録していない店舗・日次締めをしていない店舗 など）
// ============================================================

const md = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const listStores = (rows, storeName, unit) => rows.map((r) => `${storeName(r.storeId)} ${r.count}${unit}`).join('・');

/** 新規台帳の一覧の行から、店舗ごとの人数（まとめの leads と同じ形） */
function countRows(rows) {
  const by = new Map();
  for (const r of rows) {
    const s = by.get(r.storeId) || { storeId: r.storeId, total: 0, unrecorded: 0 };
    s.total += 1;
    if (!r.record) s.unrecorded += 1;
    by.set(r.storeId, s);
  }
  return [...by.values()];
}

export function useAttention() {
  const { today, thisMonth, storeId, storeName } = useApp();
  const summary = useSummary(thisMonth, storeId, { enabled: false }).data;
  const leads = useLeads(thisMonth, storeId, { enabled: false }).data;
  const leadsBefore = useLeads(addMonths(thisMonth, -1), storeId, { enabled: false }).data;
  const goals = useGoals(thisMonth, { enabled: false }).data;
  // 最初の数字の読み込みと重ならないように、少し待ってから読む
  const [later, setLater] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLater(true), 1500);
    return () => clearTimeout(timer);
  }, []);
  const unclosed = useUnclosed({ enabled: later }).data;

  return useMemo(() => {
    const items = [];
    const counts = {};
    const manager = isManagerOrAbove();
    const inScope = (id) => storeId === 'all' || String(id) === String(storeId);

    // 新規台帳の未記録。台帳を開いた後は、台帳の方が新しい
    const months = new Map(((summary && summary.leads) || []).map((m) => [m.month, m]));
    for (const l of [leadsBefore, leads]) {
      if (l && (!summary || Date.parse(l.generatedAt) > Date.parse(summary.generatedAt))) months.set(l.month, { month: l.month, stores: countRows(l.rows) });
    }
    for (const m of unrecordedLeads([...months.values()])) {
      if (!m.count) continue;
      const past = m.month !== thisMonth;
      counts['/leads'] = (counts['/leads'] || 0) + m.count;
      items.push({
        key: `leads-${m.month}`, icon: 'clipboard-list', count: m.count, unit: '名',
        title: `${past ? `${Number(m.month.slice(5))}月の` : ''}新規台帳が未記録`,
        sub: storeId === 'all' ? listStores(m.stores, storeName, '名') : '契約できたか・できなかった理由を記録しましょう',
        to: '/leads?f=open', month: past ? m.month : null,
      });
    }

    // 会計が済んでいないまま日が過ぎた新規（SalonOne の直し忘れ。新規数・契約率がずれる）
    const openNew = manager && summary ? (summary.openNew || []).filter((x) => x.month === thisMonth || x.month === addMonths(thisMonth, -1)) : [];
    if (openNew.length) {
      const count = openNew.reduce((s, x) => s + x.dates.length, 0);
      const month = openNew[openNew.length - 1].month;
      items.push({
        key: 'openNew', icon: 'circle-help', count, unit: '名',
        title: '会計が済んでいない新規',
        sub: `${openNew.map((x) => `${x.storeName} ${x.dates.map(md).join('・')}`).join('、')}（SalonOne で会計かキャンセルに）`,
        to: '/leads?f=unsettled', month: month === thisMonth ? null : month,
      });
    }

    // 出納帳の締め忘れ
    const missed = (unclosed || []).filter((s) => inScope(s.storeId));
    if (missed.length) {
      const count = missed.reduce((s, x) => s + x.days.length, 0);
      counts['/cashbook'] = count;
      items.push({
        key: 'unclosed', icon: 'lock-keyhole-open', count, unit: '日',
        title: '出納帳の締め忘れ',
        sub: missed.map((x) => `${storeId === 'all' ? `${storeName(x.storeId)} ` : ''}${x.days.map(md).join('・')}`).join('、'),
        to: '/cashbook?tab=overview', storeId: missed.length === 1 ? missed[0].storeId : null,
      });
    }

    // 支給期間が終わったのに、まだ確定していない
    if (isAdminLike() && summary && summary.pendingClose) {
      counts['/incentives'] = 1;
      items.push({
        key: 'pendingClose', icon: 'stamp', count: null,
        title: `${summary.pendingClose.label}のインセンティブが未確定`,
        sub: '金額を確かめて確定すると、支給額として記録されます',
        to: '/incentives', month: summary.pendingClose.month,
      });
    }

    // 今月の目標（決め始めているのに残りがある時と、月の初め）
    if (manager && summary && goals) {
      const noStore = summary.scope.storeIds.filter((id) => !(goals.stores && goals.stores[id]));
      const staff = summary.staff.filter((r) => r.staffId);
      const noStaff = staff.filter((r) => !(goals.staff && goals.staff[r.staffId]));
      const started = noStore.length < summary.scope.storeIds.length || noStaff.length < staff.length;
      if ((noStore.length || noStaff.length) && (started || dayOfMonth(today) <= 10)) {
        items.push({
          key: 'goals', icon: 'target', count: null,
          title: started ? '今月の目標が未設定の所があります' : '今月の目標を決めましょう',
          sub: [noStore.length ? `店舗 ${noStore.length}` : null, noStaff.length ? `スタッフ ${noStaff.length}名` : null].filter(Boolean).join('・'),
          to: '/goals?tab=month',
        });
      }
    }
    return { items, counts };
  }, [today, thisMonth, storeId, storeName, summary, leads, leadsBefore, goals, unclosed]);
}
