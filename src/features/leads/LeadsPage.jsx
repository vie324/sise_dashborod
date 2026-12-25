// ============================================================
// 新規台帳
// ------------------------------------------------------------
// SalonOne の新規のお客様（その月に初めて来店した人）を並べ、
// 「契約できた（プラン）／できなかった（理由のタブ・メモ）」とメニューを記録する（api/_lib/salonone/leads.js）。
// 媒体・担当・SalonOne でのプランの購入も出す。インセンティブ・新規契約の数は SalonOne のデータのまま。
//   LeadCard.jsx   1人分のカード（まだ記録していない人は、押すだけで記録できるボタン付き）
//   LeadEditor.jsx 記録する画面（保存して次の未記録の人へ）
//   LeadBulk.jsx   SalonOne で購入済みの人をまとめて記録
//   LeadReasons.jsx「未契約の理由」のタブ
// 表示（view）・絞り込み（f）は URL に残る。ホームの「今日やること」は #/leads?f=open を開く
// ============================================================
import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../app/state.jsx';
import { useQueryState } from '../../app/router.js';
import { useLeads, saveLeadRecord } from '../../lib/hooks.js';
import { PageHeader, Button, Card, Select, Segmented, EmptyState, Skeleton, cx } from '../../ui/primitives.jsx';
import { SearchInput } from '../../ui/table.jsx';
import { showToast } from '../../ui/feedback.jsx';
import Icon from '../../ui/Icon.jsx';
import { num } from '../../lib/format.js';
import { matchesText, searchTerms } from '../../lib/search.js';
import { ScopeBar, DataWarnings } from '../shared/ScopeBar.jsx';
import LeadBulk from './LeadBulk.jsx';
import LeadCard from './LeadCard.jsx';
import LeadEditor from './LeadEditor.jsx';
import LeadReasons from './LeadReasons.jsx';
import { boughtPlan, facets, leadKey, leadName } from './parts.jsx';

const VIEWS = [{ value: 'list', label: 'お客様', icon: 'users' }, { value: 'reasons', label: '未契約の理由', icon: 'chart-bar-decreasing' }];
const PAGE = 30; // 一度に出す人数（続きは「さらに表示」）

const FILTERS = {
  all: { label: '新規', icon: 'user-plus', test: () => true },
  open: { label: '未記録', icon: 'circle-dashed', test: (r) => !r.record },
  contracted: { label: '契約', icon: 'circle-check', test: (r) => !!r.record && r.record.outcome === 'contracted' },
  lost: { label: '契約なし', icon: 'circle-x', test: (r) => !!r.record && r.record.outcome === 'lost' },
  // 日が過ぎても会計が済んでいない初回の来店（当日はこれから会計するので含めない）
  unsettled: { label: '会計が済んでいない', icon: 'clock', test: (r, data) => !r.settled && r.date < data.asOf },
};

export default function LeadsPage() {
  const { month, storeId } = useApp();
  const [view, setView] = useQueryState('view', 'list', { values: ['list', 'reasons'] });
  return (
    <div>
      <PageHeader inBar title="新規台帳" subtitle="SalonOne の新規のお客様に、契約できたか・プラン・できなかった理由を記録します（インセンティブの数字は SalonOne のまま）" />
      <Segmented value={view} onChange={setView} options={VIEWS} ariaLabel="新規台帳の表示" className="mb-3" />
      {view === 'reasons' ? <LeadReasons month={month} storeId={storeId} /> : <LeadList month={month} storeId={storeId} />}
    </div>
  );
}

/** 人数のタイル。押すと、その人たちだけに絞り込む */
function FilterTiles({ value, onChange, counts }) {
  const done = counts.all ? Math.round(((counts.all - counts.open) / counts.all) * 100) : 0;
  return (
    <div>
      <div role="tablist" aria-label="絞り込み" className="grid grid-cols-4 gap-2 sm:gap-3">
        {['all', 'open', 'contracted', 'lost'].map((id) => {
          const f = FILTERS[id];
          const on = value === id;
          return (
            <button key={id} type="button" role="tab" aria-selected={on} onClick={() => onChange(on && id !== 'all' ? 'all' : id)}
              className={cx('card min-w-0 px-2 py-2.5 text-left transition-colors sm:p-3.5', on ? '!border-brand-500 bg-brand-50/70 ring-1 ring-brand-500 dark:bg-brand-500/15' : 'hover:border-line-strong')}>
              <span className="flex items-center gap-1 text-[11px] font-semibold text-ink-2 sm:text-xs"><Icon name={f.icon} size={14} className={cx('hidden sm:block', on ? 'text-brand-600 dark:text-brand-300' : 'text-muted')} /><span className="truncate">{f.label}</span></span>
              <span className={cx('mt-0.5 block text-[20px] font-bold num sm:text-[22px]', id === 'open' && counts.open ? 'text-[#9a5b00] dark:text-[#f9d27a]' : 'text-ink')}>{num(counts[id])}<span className="ml-0.5 text-xs font-semibold sm:text-sm">名</span></span>
            </button>
          );
        })}
      </div>
      {counts.all ? (
        <div className="mt-2.5 flex items-center gap-2.5 text-[11px] text-muted">
          <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-3"><span className="block h-full rounded-full bg-brand-500 transition-[width] duration-500" style={{ width: `${done}%` }} /></span>
          <span className="shrink-0 num">{counts.open ? `記録済み ${num(counts.all - counts.open)} / ${num(counts.all)}名` : 'すべて記録済み'}</span>
        </div>
      ) : null}
    </div>
  );
}

function LeadList({ month, storeId }) {
  const res = useLeads(month, storeId);
  const data = res.shown;
  const [filter, setFilter] = useQueryState('f', 'all', { values: Object.keys(FILTERS) });
  const [query, setQuery] = useState('');
  const [staff, setStaff] = useState('');
  const [source, setSource] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [edit, setEdit] = useState({ key: null, queue: [], preset: null });
  const [bulk, setBulk] = useState(false);
  const [saving, setSaving] = useState(null); // 押すだけの記録を保存している人

  // 月・店舗を変えたら、担当・媒体の絞り込みは外す（居ない人で絞り込んだままにしない）
  useEffect(() => { setStaff(''); setSource(''); }, [month, storeId]);
  useEffect(() => { setLimit(PAGE); }, [month, storeId, filter, query, staff, source]);

  const rows = data ? data.rows : [];
  const counts = useMemo(() => Object.fromEntries(Object.entries(FILTERS).map(([id, f]) => [id, rows.filter((r) => f.test(r, data)).length])), [rows, data]);
  const staffs = useMemo(() => facets(rows, (r) => r.staffName), [rows]);
  const sources = useMemo(() => facets(rows, (r) => r.sourceName || '媒体なし'), [rows]);
  const shown = useMemo(() => {
    const terms = searchTerms(query);
    return rows.filter((r) => FILTERS[filter].test(r, data) && (!staff || r.staffName === staff) && (!source || (r.sourceName || '媒体なし') === source)
      && matchesText(terms, [r.customerName, r.customerNumber, r.staffName, r.sourceName, r.storeName, r.shopName, r.menus.join(' '), r.salonOne.plans.map((p) => p.name).join(' '),
        ...(r.record ? [r.record.plan, r.record.menu, r.record.reason, r.record.reasons.join(' ')] : [])]));
  }, [rows, data, filter, query, staff, source]);
  const buyers = useMemo(() => rows.filter((r) => !r.record && boughtPlan(r)), [rows]);
  const showStore = !!data && data.storeIds.length > 1;
  const canEdit = !!data && data.canEdit && !res.stale;
  const narrowed = !!(query || staff || source);

  const open = (row, preset = null) => setEdit({ key: leadKey(row), queue: shown.map(leadKey), preset });
  const quick = async (row) => {
    const body = { month, storeId: row.storeId, rid: row.rid, menu: row.menus.join('・') };
    setSaving(leadKey(row));
    try {
      await saveLeadRecord({ ...body, outcome: 'contracted', plan: boughtPlan(row) });
      showToast(`${leadName(row)}を「${boughtPlan(row)}」で記録しました`, 'success', {
        action: { label: '元に戻す', onClick: () => saveLeadRecord({ ...body, outcome: '' }).catch((e) => showToast(e.message, 'error')) },
      });
    } catch (e) {
      showToast(e.message, 'error');
    } finally {
      setSaving(null);
    }
  };
  const reset = () => { setFilter('all'); setQuery(''); setStaff(''); setSource(''); };

  return (
    <div>
      <ScopeBar data={data} loading={res.loading} />
      <DataWarnings data={data} error={res.error} />
      {!data ? (res.error ? null : <Skeleton className="h-[420px] rounded-2xl" />) : (
        <div className={cx('space-y-3.5 transition-opacity', res.stale ? 'opacity-60' : '')}>
          <FilterTiles value={filter} onChange={setFilter} counts={counts} />

          {canEdit && buyers.length >= 2 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-brand-200 bg-brand-50/70 px-3.5 py-2.5 dark:border-brand-500/30 dark:bg-brand-500/10">
              <p className="flex min-w-0 items-center gap-2 text-[13px] text-ink"><Icon name="badge-check" size={17} className="shrink-0 text-brand-600 dark:text-brand-300" /><span>未記録のうち <strong className="num">{num(buyers.length)}名</strong>は、SalonOne でプランを購入しています</span></p>
              <Button size="sm" variant="primary" icon="list-checks" onClick={() => setBulk(true)}>まとめて記録</Button>
            </div>
          ) : null}
          {counts.unsettled && filter !== 'unsettled' ? (
            <button type="button" onClick={() => setFilter('unsettled')}
              className="flex w-full items-center gap-2 rounded-2xl border border-[#f1d79a] bg-[#fffaeb] px-3.5 py-2.5 text-left text-[13px] text-[#6d4a00] dark:border-[#fab219]/25 dark:bg-[#fab219]/10 dark:text-[#f6d68f]">
              <Icon name="clock" size={16} className="shrink-0" />
              <span className="min-w-0 flex-1">会計前のまま日が過ぎた方が <strong className="num">{num(counts.unsettled)}名</strong>います<span className="hidden sm:inline">。来店が無ければ、SalonOne でキャンセルにすると新規から外れます</span></span>
              <Icon name="chevron-right" size={16} className="shrink-0" />
            </button>
          ) : null}

          {rows.length > 6 || narrowed ? (
            <div className="flex flex-wrap items-center gap-2">
              <SearchInput value={query} onChange={setQuery} placeholder="名前・番号・メニュー・メモ" label="お客様を絞り込み" className="basis-full sm:basis-auto sm:flex-1" />
              <Select value={staff} onChange={(e) => setStaff(e.target.value)} aria-label="担当で絞り込み" className={cx('h-9 min-w-0 flex-1 !py-0 !text-[13px] sm:w-44 sm:flex-none', staff ? '!border-brand-500 font-semibold' : '')}>
                <option value="">担当: すべて</option>
                {staffs.map((x) => <option key={x.value} value={x.value}>{x.value}（{x.count}）</option>)}
              </Select>
              <Select value={source} onChange={(e) => setSource(e.target.value)} aria-label="媒体で絞り込み" className={cx('h-9 min-w-0 flex-1 !py-0 !text-[13px] sm:w-44 sm:flex-none', source ? '!border-brand-500 font-semibold' : '')}>
                <option value="">媒体: すべて</option>
                {sources.map((x) => <option key={x.value} value={x.value}>{x.value}（{x.count}）</option>)}
              </Select>
            </div>
          ) : null}
          {narrowed || filter !== 'all' ? (
            <p className="flex items-center justify-between gap-2 text-xs text-ink-2">
              <span><strong className="font-bold text-ink">{filter === 'all' ? '絞り込み' : FILTERS[filter].label}</strong> <span className="num">{num(shown.length)}名</span></span>
              <button type="button" onClick={reset} className="inline-flex h-8 items-center gap-1 rounded-lg px-2 font-semibold text-brand-700 hover:bg-brand-50 dark:text-brand-200 dark:hover:bg-brand-500/15"><Icon name="x" size={13} />絞り込みをやめる</button>
            </p>
          ) : null}

          {filter === 'unsettled' && shown.length ? <p className="text-xs leading-relaxed text-muted">来店していないお客様は、SalonOne でキャンセルにすると新規から外れます。来店した方は、SalonOne で会計すると「会計前」が消えます。</p> : null}

          {shown.length === 0 ? (
            <Card>
              {filter === 'open' && rows.length && !narrowed ? (
                <EmptyState icon="circle-check" title="すべて記録済みです" message="この月の新規のお客様は、全員の記録が済んでいます" action={<Button onClick={reset}>全員を見る</Button>} />
              ) : (
                <EmptyState icon="user-plus" title={rows.length ? '当てはまるお客様はいません' : 'この月の新規のお客様はまだいません'}
                  message={rows.length ? null : 'SalonOne の初回の来店が、ここに並びます'} action={rows.length ? <Button onClick={reset}>全員を見る</Button> : null} />
              )}
            </Card>
          ) : (
            <ul className="grid gap-2.5 md:grid-cols-2 xl:grid-cols-3">
              {shown.slice(0, limit).map((r) => <LeadCard key={leadKey(r)} row={r} showStore={showStore} onOpen={canEdit ? open : undefined} onQuick={quick} busy={saving === leadKey(r)} />)}
            </ul>
          )}
          {shown.length > limit ? (
            <Button className="w-full" icon="chevron-down" onClick={() => setLimit((n) => n + PAGE)}>さらに表示（あと {num(shown.length - limit)}名）</Button>
          ) : null}

          <details className="group text-xs leading-relaxed text-muted">
            <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded py-1 font-semibold hover:text-ink-2 [&::-webkit-details-marker]:hidden"><Icon name="info" size={13} className="shrink-0" />この一覧の数え方<Icon name="chevron-down" size={13} className="transition-transform group-open:rotate-180" /></summary>
            <p className="mt-1 pl-5">
              新規は SalonOne の「初回来店」のお客様で、来店した日の月に並べます（売上分析の新規数と同じ。SalonOne の「新規管理」は予約を受け付けた月なので、人数が違います）。来店の時刻を過ぎた初回の予約は、会計が済んでいなくても SalonOne が新規に数えるので「会計前」と出して並べます。
              媒体は SalonOne の来店経由、メニューは SalonOne から届く時はそのまま、届かない時は記録で選べます。
              SalonOne でのプランの購入は、初回の来店とそのあとの来店の分です（この月は {num(data.counts.salonOneContracted)}名）。この記録はインセンティブの計算には使いません。
            </p>
          </details>
        </div>
      )}
      {data ? <LeadEditor data={data} month={month} queue={edit.queue} openKey={edit.key} preset={edit.preset} showStore={showStore} onMove={(key) => setEdit((e) => ({ ...e, key }))} /> : null}
      {bulk && data ? <LeadBulk open rows={buyers} month={month} showStore={showStore} onClose={() => setBulk(false)} /> : null}
    </div>
  );
}
