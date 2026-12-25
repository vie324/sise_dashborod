import { useMemo, useState } from 'react';
import { useApp } from '../../app/state.jsx';
import { useQueryOnce, useQueryState } from '../../app/router.js';
import { Banner, Button, Card, EmptyState, PageHeader, Segmented } from '../../ui/primitives.jsx';
import Icon from '../../ui/Icon.jsx';
import { confirmDialog, showToast } from '../../ui/feedback.jsx';
import { isAdminLike, isManagerOrAbove, isStoreIdAllowed } from '../../lib/access.js';
import { useStoreCash } from '../../lib/hooks.js';
import { dateJa, yen } from '../../lib/format.js';
import { monthOf, todayJst } from '../../../shared/dates.js';
import { isSalonOneCashEntry, unclosedDays } from '../../../shared/cashbook.js';
import { ScopeBar } from '../shared/ScopeBar.jsx';
import { useCashbook } from './useCashbook.js';
import { useMenuItems } from './useMenuItems.js';
import { EMPTY_BALANCE, cashBalanceAt, cashBalanceByStore, cashBalanceOf, monthSummaryOf, recentCustomerNames, reconcileDaily } from './calc.js';
import { SyncStatus } from './parts.jsx';
import OverviewTab from './OverviewTab.jsx';
import EntriesTab from './EntriesTab.jsx';
import AuditLogTab from './AuditLogTab.jsx';
import ReconcileTab, { announceImport } from './ReconcileTab.jsx';
import EntryForm from './EntryForm.jsx';
import EntryDetail from './EntryDetail.jsx';
import MenuManager from './MenuManager.jsx';
import { CashCheckModal, CloseDetailModal, DailyCloseModal } from './CashModals.jsx';

// ============================================================
// 出納帳: 現金の入出金・残高・日次締め・操作ログ・SalonOne との突合
// ------------------------------------------------------------
// 表示する月・店舗は画面共通の選択（useApp）を使う。管理者・本部は「全店舗」も選べる。
// ほかの画面から: #/cashbook?tab=entries（タブ）、#/cashbook?new=income・expense（記帳を開く）
// ============================================================

const TABS = ['overview', 'entries', 'reconcile', 'audit'];
const UNDO_MS = 8000;

/**
 * SalonOne の現金売上でまだ出納帳に取り込んでいない日があれば知らせ、その場で取り込めるようにする
 * （1店舗を選んでいて、SalonOne が接続済みのときだけ）。
 */
function SalonOneImportNotice({ entries, month, storeId, isDayClosed, onImport, onOpen }) {
  const data = useStoreCash(month, storeId).shown;
  const [busy, setBusy] = useState(false);
  const pending = useMemo(() => {
    if (!data || data.mode !== 'live' || !data.linked) return null;
    const r = reconcileDaily({ entries, storeId, month, salonDaily: data.days || [], asOf: data.asOf });
    // 当日分は締めの時に取り込むので、ここでは前日までを数える
    const days = r.rows.filter((x) => x.canImport && x.date < data.asOf && !isDayClosed(x.date, storeId));
    return days.length ? { days: days.map((x) => x.date), amount: days.reduce((a, x) => a + x.salon, 0) } : null;
  }, [data, entries, storeId, month, isDayClosed]);
  if (!pending) return null;
  const run = async () => {
    setBusy(true);
    const r = await onImport(storeId, pending.days);
    setBusy(false);
    if (r) announceImport(r);
  };
  return (
    <section className="card mb-4 flex flex-col gap-2.5 border-brand-200 bg-brand-50 px-4 py-3 dark:border-brand-500/30 dark:bg-brand-500/10 sm:flex-row sm:items-center">
      <p className="flex min-w-0 flex-1 items-start gap-2 text-[13px] leading-relaxed text-ink">
        <Icon name="plug" size={16} className="mt-0.5 shrink-0 text-brand-600 dark:text-brand-300" />
        <span>SalonOne の現金売上のうち、<b>{pending.days.length}日分・{yen(pending.amount)}</b> がまだ出納帳に反映されていません。</span>
      </p>
      <div className="flex shrink-0 items-center justify-end gap-1">
        <Button size="sm" variant="ghost" onClick={onOpen}>内訳を見る</Button>
        <Button size="sm" variant="primary" icon="download" onClick={run} loading={busy}>取り込む</Button>
      </div>
    </section>
  );
}

export default function CashbookPage() {
  const { month, setMonth, storeId, setStoreId, stores, storesLoading, storeName } = useApp();
  const cb = useCashbook();
  const menu = useMenuItems();
  const [tab, setTab] = useQueryState('tab', 'overview', { values: TABS });
  const [form, setForm] = useState(null); // 記帳フォーム { key, entry? | copy? | type?, date? }
  const [detail, setDetail] = useState(null); // 見るだけの記録
  const [menuOpen, setMenuOpen] = useState(false);
  const [cashCheck, setCashCheck] = useState(null); // { key, storeId }
  const [closing, setClosing] = useState(null); // 締める日 { key, storeId, date }
  const [closeView, setCloseView] = useState(null); // 締めた内容
  const [focusDay, setFocusDay] = useState(null); // 入出金の一覧で見せる日 { date }
  // メニューと価格の変更は店長以上（サーバーでも確認している）
  const openMenu = isManagerOrAbove() ? () => setMenuOpen(true) : null;

  // 日付をまたいで開きっぱなしでも「本日」がずれないよう、描画のたびに求める（60秒ごとの同期でも再描画される）
  const today = todayJst();
  const past = month < monthOf(today);
  const scopeLabel = storeId === 'all' ? '全店舗' : storeName(storeId);
  const scopeStores = useMemo(() => (storeId === 'all' ? stores : stores.filter((s) => String(s.id) === storeId)), [stores, storeId]);
  const only = scopeStores.length === 1 ? String(scopeStores[0].id) : '';
  const showStore = storeId === 'all' && stores.length > 1;
  // 記帳フォームの店舗の初期値: 選択中の店舗 → 店舗が1つだけならそれ → 未選択
  const defaultStoreId = only || (stores.length === 1 ? String(stores[0].id) : '');

  // 権限のある店舗の記録だけ（サーバーでも絞っているが、端末のキャッシュ由来の行もあるので画面でも確かめる）
  const visibleEntries = useMemo(
    () => cb.entries.filter((e) => !e.deleted && (!e.store || isStoreIdAllowed(e.store))),
    [cb.entries],
  );
  const scopeEntries = useMemo(
    () => (storeId === 'all' ? visibleEntries : visibleEntries.filter((e) => String(e.store) === storeId)),
    [visibleEntries, storeId],
  );
  const monthEntries = useMemo(() => scopeEntries.filter((e) => e.date && String(e.date).startsWith(month)), [scopeEntries, month]);
  const monthSummary = useMemo(() => monthSummaryOf(monthEntries), [monthEntries]);
  const customerNames = useMemo(() => recentCustomerNames(visibleEntries), [visibleEntries]);

  const balances = useMemo(() => {
    const byStore = cashBalanceByStore(visibleEntries);
    const scope = storeId === 'all' ? cashBalanceOf(visibleEntries) : (byStore.get(storeId) || EMPTY_BALANCE);
    return { byStore, scope };
  }, [visibleEntries, storeId]);
  const monthEndBalance = useMemo(
    () => (past ? cashBalanceAt(scopeEntries, `${month}-31`).balance : balances.scope.balance),
    [past, month, scopeEntries, balances],
  );

  // 締め（表示中の店舗）
  const scopeCloses = useMemo(() => cb.dailyCloses
    .filter((c) => c.locked !== false && (storeId === 'all' ? isStoreIdAllowed(c.storeId) : String(c.storeId) === storeId))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.closedAt || '').localeCompare(String(a.closedAt || ''))), [cb.dailyCloses, storeId]);
  const monthCloses = useMemo(() => scopeCloses.filter((c) => String(c.date).startsWith(month)), [scopeCloses, month]);
  const missed = useMemo(() => {
    const order = new Map(stores.map((s, i) => [String(s.id), i]));
    return unclosedDays({ entries: scopeEntries, closes: scopeCloses, today }).sort((a, b) => (order.get(a.storeId) ?? 99) - (order.get(b.storeId) ?? 99));
  }, [scopeEntries, scopeCloses, today, stores]);
  const missedCount = missed.reduce((a, m) => a + m.days.length, 0);
  // 日ごとの現金の入出金（カレンダー用）
  const days = useMemo(() => {
    const map = new Map();
    for (const e of monthEntries) {
      const d = map.get(e.date) || { income: 0, expense: 0, count: 0 };
      d.count += 1;
      if (e.paymentMethod === 'CASH' && (e.type === 'income' || e.type === 'expense')) d[e.type] += Number(e.amount) || 0;
      map.set(e.date, d);
    }
    return map;
  }, [monthEntries]);

  const loading = cb.loading && cb.entries.length === 0;
  // 一度も読めず端末のキャッシュも無いときは、残高を ¥0 と誤解されないよう数字を出さない
  const unavailable = !cb.loading && !!cb.syncError && cb.lastSynced == null && cb.entries.length === 0;
  const noStores = !storesLoading && stores.length === 0;

  // ---- 記帳 ----
  const openForm = (session) => {
    if (noStores) {
      showToast('記帳できる店舗がありません。管理者に確認してください', 'error');
      return;
    }
    setDetail(null);
    setForm({ key: Date.now(), ...session });
  };
  const openNew = (type, date) => openForm({ type, date });
  useQueryOnce('new', (v) => openNew(v === 'expense' ? 'expense' : 'income'));

  // 記録を押した時: 書き換えられるものは編集、それ以外は中身を見せる
  const openEntry = (entry) => {
    if (isSalonOneCashEntry(entry) || cb.isDayClosed(entry.date, entry.store)) setDetail(entry);
    else openForm({ entry });
  };

  const restore = async (entry) => {
    if (await cb.restoreEntry(entry)) showToast('記録を元に戻しました', 'success');
  };
  // 削除は確認を出さずにすぐ行い、少しの間「元に戻す」を出す（後からでも操作ログから戻せる）
  const removeEntry = async (entry) => {
    if (cb.isDayClosed(entry.date, entry.store)) {
      showToast('この日は締め済みのため削除できません', 'error');
      return;
    }
    setForm(null);
    setDetail(null);
    if (!(await cb.deleteEntry(entry.id))) return;
    showToast(`${entry.description || entry.category || '記録'}（${yen(entry.amount)}）を削除しました`, 'success', { duration: UNDO_MS, action: { label: '元に戻す', onClick: () => restore(entry) } });
  };

  // 別の月・店舗の記録として保存したら、その月・店舗を開いて結果が見えるようにする
  const reveal = (payload) => {
    if (monthOf(payload.date) !== month) setMonth(monthOf(payload.date));
    if (storeId !== 'all' && payload.store !== storeId) setStoreId(payload.store);
  };

  /** quiet: 続けて記帳する時（結果はフォームの中に出す） */
  const submitEntry = async (payload, editing, { quiet = false } = {}) => {
    const done = editing ? await cb.updateEntry(editing.id, payload) : await cb.addEntry(payload);
    if (!done) return false;
    if (!quiet) showToast(editing ? '記録を更新しました' : `${payload.type === 'income' ? '入金' : '出金'} ${yen(payload.amount)} を記録しました`, 'success');
    reveal(payload);
    return true;
  };

  // ---- 締め ----
  const openClosing = (id, date = today) => {
    if (cb.isDayClosed(date, id)) {
      showToast(`${date === today ? '本日' : dateJa(date)}は締め済みです`, 'info');
      return;
    }
    setClosing({ key: Date.now(), storeId: id, date });
  };
  const closingBalance = useMemo(
    () => (closing ? cashBalanceAt(visibleEntries.filter((e) => String(e.store) === closing.storeId), closing.date) : null),
    [closing, visibleEntries],
  );
  const confirmClosing = async (values, notes) => {
    const { storeId: id, date } = closing;
    if (!(await cb.closeDay(date, id, values, notes))) return false;
    const rest = (missed.find((m) => m.storeId === id) || { days: [] }).days.filter((d) => d !== date);
    showToast(`${storeName(id)}：${dateJa(date)}を締めました`, 'success', rest.length ? { duration: UNDO_MS, action: { label: `${dateJa(rest[0], { weekday: false })}も締める`, onClick: () => openClosing(id, rest[0]) } } : {});
    return true;
  };
  const viewTheory = useMemo(
    () => (closeView ? cashBalanceAt(visibleEntries.filter((e) => String(e.store) === String(closeView.storeId)), closeView.date) : null),
    [closeView, visibleEntries],
  );
  const reopen = async (close) => {
    const ok = await confirmDialog({
      title: '締めを取り消しますか？',
      message: `${storeName(close.storeId)}・${dateJa(close.date)}\nこの日の記録を、追加・編集・削除できるようになります。直したら、もう一度締めてください。`,
      confirmLabel: '締めを取り消す',
      variant: 'danger',
    });
    if (!ok || !(await cb.reopenDay(close.date, close.storeId))) return;
    setCloseView(null);
    showToast(`${dateJa(close.date)}の締めを取り消しました`, 'success', { duration: UNDO_MS, action: { label: '締め直す', onClick: () => openClosing(String(close.storeId), close.date) } });
  };

  const showDay = (date) => {
    setCloseView(null);
    setTab('entries');
    setFocusDay({ date });
  };
  // カレンダーの日を押した時（1店舗）: 締めた内容 → 締め忘れ・本日の締め → その日の記録 → 新しく記帳
  const pickDay = (date) => {
    const close = cb.closeOf(date, only);
    if (close) setCloseView(close);
    else if (missed.some((m) => m.days.includes(date)) || (date === today && days.has(date))) openClosing(only, date);
    else if (days.has(date)) showDay(date);
    else openNew('income', date);
  };
  // 一覧の日の見出しから締められる日（締めを使っている店舗の、まだ締めていない日。使っていなければ本日だけ）
  const canCloseDay = (date) => !!only && date <= today && !cb.isDayClosed(date, only) && (date === today || scopeCloses.length > 0);

  const tabs = [
    { value: 'overview', label: '残高・締め', count: missedCount || null },
    { value: 'entries', label: '入出金' },
    { value: 'reconcile', label: 'SalonOne突合' },
    { value: 'audit', label: '操作ログ' },
  ];

  return (
    <div>
      <PageHeader
        inBar
        title="出納帳"
        subtitle="現金の入出金・残高・日次締めを管理します"
        actions={(
          <div className="hidden gap-2 sm:flex">
            <Button icon="minus" onClick={() => openNew('expense')} disabled={noStores}>出金</Button>
            <Button variant="primary" icon="plus" onClick={() => openNew('income')} disabled={noStores}>入金</Button>
          </div>
        )}
      />

      <Segmented value={tab} onChange={setTab} options={tabs} ariaLabel="出納帳の表示切り替え" className="mb-3" />
      {/* スマホでは、同期できていない時だけ出す（更新は上部バーのボタン・引っ張って更新） */}
      <ScopeBar showMonth={tab !== 'audit'} rightClassName={cb.syncError ? 'flex' : 'hidden sm:flex'} right={(
        <SyncStatus lastSynced={cb.lastSynced} syncing={cb.syncing} saving={cb.saving} syncError={cb.syncError} onRefresh={() => { cb.refresh(); menu.refresh(); }} />
      )} />

      {cb.syncError && cb.lastSynced == null && !cb.loading && !unavailable ? (
        <Banner tone="warn" title="出納帳を読み込めませんでした" className="mb-4"
          action={<Button size="sm" variant="secondary" icon="refresh-cw" onClick={cb.refresh}>再試行</Button>}>
          この端末に保存されていた内容を表示しています。
        </Banner>
      ) : null}
      {noStores ? (
        <Banner tone="warn" className="mb-4">アクセスできる店舗がありません。管理者に確認してください。</Banner>
      ) : null}

      {storeId !== 'all' && (tab === 'overview' || tab === 'entries') && !unavailable && !loading ? (
        <SalonOneImportNotice entries={visibleEntries} month={month} storeId={storeId} isDayClosed={cb.isDayClosed} onImport={cb.importSalonOneCash} onOpen={() => setTab('reconcile')} />
      ) : null}

      {unavailable ? (
        <Card>
          <EmptyState
            icon="wifi-off"
            title="出納帳を表示できません"
            message={`${cb.syncError} 通信状況を確認して、もう一度お試しください。`}
            action={<Button variant="secondary" icon="refresh-cw" onClick={cb.refresh} loading={cb.syncing}>再試行</Button>}
          />
        </Card>
      ) : null}
      {!unavailable && tab === 'overview' ? (
        <OverviewTab
          balances={balances} scopeLabel={scopeLabel} month={month} monthSummary={monthSummary}
          scopeStores={scopeStores} storeId={storeId} storeName={storeName} today={today} loading={loading}
          closeOf={cb.closeOf} missed={missed} monthCloses={monthCloses} days={days}
          onSelectStore={(id) => setStoreId(id)}
          onCashCheck={(id) => setCashCheck({ key: Date.now(), storeId: id || '' })}
          onDailyClose={openClosing}
          onOpenClose={setCloseView}
          onPickDay={pickDay}
        />
      ) : null}
      {!unavailable && tab === 'entries' ? (
        <EntriesTab
          key={storeId}
          month={month} monthEntries={monthEntries} scopeEntries={scopeEntries} monthSummary={monthSummary} monthEndBalance={monthEndBalance} past={past}
          loading={loading} isDayClosed={cb.isDayClosed} canCloseDay={canCloseDay} onCloseDay={(date) => openClosing(only, date)}
          showStore={showStore} storeName={storeName} scopeLabel={scopeLabel}
          onOpen={openEntry} onCopy={(copy) => openForm({ copy })} onDelete={removeEntry} onAdd={noStores ? null : openNew}
          onOpenMenu={openMenu} canExport={isManagerOrAbove()} onShowBalance={() => setTab('overview')} focus={focusDay} onFocused={() => setFocusDay(null)}
        />
      ) : null}
      {!unavailable && tab === 'audit' ? (
        <AuditLogTab logs={cb.logs} storeId={storeId} storeName={storeName} showStore={showStore} loading={cb.loading}
          isDayClosed={cb.isDayClosed} exists={(id) => cb.entries.some((e) => e.id === id)} onRestore={(id) => restore({ id })} />
      ) : null}
      {!unavailable && tab === 'reconcile' ? (
        <ReconcileTab entries={visibleEntries} month={month} storeId={storeId} stores={stores} storeName={storeName} onChooseStore={setStoreId}
          isDayClosed={cb.isDayClosed} onImport={cb.importSalonOneCash} />
      ) : null}

      {/* スマホは片手で押せる位置に記帳ボタンを置く（下のタブの上） */}
      {tab === 'overview' || tab === 'entries' ? (
        <>
          <div className="h-14 sm:hidden" aria-hidden="true" />
          <div className="fixed right-4 z-30 flex overflow-hidden rounded-full bg-brand-600 text-[15px] font-bold text-white shadow-pop sm:hidden" style={{ bottom: 'calc(76px + env(safe-area-inset-bottom))' }}>
            {[['income', 'plus', '入金'], ['expense', 'minus', '出金']].map(([type, icon, label]) => (
              <button key={type} type="button" onClick={() => openNew(type)} disabled={noStores} aria-label={`${label}を記帳`}
                className="flex h-[50px] items-center gap-1 !rounded-none pl-4 pr-[18px] active:bg-brand-700 disabled:opacity-50 [&+&]:border-l [&+&]:border-white/30">
                <Icon name={icon} size={17} strokeWidth={2.6} />{label}
              </button>
            ))}
          </div>
        </>
      ) : null}

      {/* ほかの画面から直接開いた時は、店舗の一覧を読み終えてから出す（店舗の初期値を決めるため） */}
      {form && stores.length ? (
        <EntryForm
          key={form.key} session={form} onClose={() => setForm(null)}
          stores={stores} defaultStoreId={defaultStoreId} today={today} menu={menu} customerNames={customerNames} entries={visibleEntries}
          isDayClosed={cb.isDayClosed} storeName={storeName}
          onSubmit={submitEntry} onCopy={(copy) => openForm({ copy })} onDelete={removeEntry} onOpenMenuManager={openMenu}
        />
      ) : null}
      {detail ? (
        <EntryDetail
          entry={detail} closed={cb.isDayClosed(detail.date, detail.store)} storeName={storeName} onClose={() => setDetail(null)}
          onCopy={(copy) => openForm({ copy })} onDelete={removeEntry}
          onReconcile={() => { if (detail.store && storeId === 'all') setStoreId(String(detail.store)); setDetail(null); setTab('reconcile'); }}
        />
      ) : null}
      <MenuManager open={menuOpen} onClose={() => setMenuOpen(false)} menu={menu} />
      {cashCheck ? (
        <CashCheckModal
          key={cashCheck.key} initialStoreId={cashCheck.storeId} stores={stores} byStore={balances.byStore} today={today} entries={visibleEntries}
          isDayClosed={cb.isDayClosed} storeName={storeName} onRecord={cb.addEntry} onImport={cb.importSalonOneCash} onClose={() => setCashCheck(null)}
        />
      ) : null}
      {closing ? (
        <DailyCloseModal
          key={closing.key} date={closing.date} today={today} storeId={closing.storeId} storeName={storeName} balance={closingBalance} entries={visibleEntries}
          onImport={cb.importSalonOneCash} onRecord={cb.addEntry} onConfirm={confirmClosing} onClose={() => setClosing(null)}
        />
      ) : null}
      {closeView ? (
        <CloseDetailModal close={closeView} theory={viewTheory} storeName={storeName} canReopen={isAdminLike()} onReopen={reopen} onShowEntries={showDay} onClose={() => setCloseView(null)} />
      ) : null}
    </div>
  );
}
