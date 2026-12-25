// 出納帳と SalonOne の現金売上（突合・取り込み）のテスト
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createMockClient } from '../scripts/dev/supabase-mock.mjs';
import {
  balancesByDay, cashBalanceAt, cashbookRows, countsTreatment, filterEntries, frequentEntries, reconcileDaily,
} from '../src/features/cashbook/calc.js';
import { salonOneCashEntryId, isManualSalesCash, isSalonOneCashEntry, unclosedDays } from '../shared/cashbook.js';
import { addDays, todayJst } from '../shared/dates.js';

let db;
let cashbookGet;
let cashbookPost;
let menuItemsPost;

before(async () => {
  delete process.env.SALONONE_API_KEY; // デモデータ（取り込みは拒否される）
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sise-cb-')), 'db.json');
  db = createMockClient(file);
  globalThis.__SISE_SUPABASE_MOCK__ = db;
  ({ cashbookGet, cashbookPost } = await import('../api/_lib/db-handlers-cashbook.js'));
  ({ menuItemsPost } = await import('../api/_lib/db-handlers-master.js'));
});

const entry = (o) => ({ type: 'income', paymentMethod: 'CASH', cashType: 'register', store: 'store-1', category: '施術売上', amount: 0, ...o });

test('取り込んだ記録と手入力の売上を見分ける', () => {
  const imported = entry({ id: salonOneCashEntryId('store-1', '2026-10-05'), amount: 1000 });
  assert.equal(isSalonOneCashEntry(imported), true);
  assert.equal(isManualSalesCash(imported), false);
  assert.equal(isManualSalesCash(entry({ id: 'cb_1', amount: 1000 })), true);
  // 売上でない入金・現金以外・出金は手入力の売上に数えない
  assert.equal(isManualSalesCash(entry({ id: 'cb_2', category: 'その他収入' })), false);
  assert.equal(isManualSalesCash(entry({ id: 'cb_3', paymentMethod: 'CARD' })), false);
  assert.equal(isManualSalesCash(entry({ id: 'cb_4', type: 'expense', category: '消耗品' })), false);
});

test('突合: 売上だけを比べ、取り込める日を出す', () => {
  const entries = [
    entry({ id: salonOneCashEntryId('store-1', '2026-10-01'), date: '2026-10-01', amount: 5000 }), // 取り込み済み・一致
    entry({ id: salonOneCashEntryId('store-1', '2026-10-02'), date: '2026-10-02', amount: 3000 }), // 取り込み済み・SalonOne 側が変わった
    entry({ id: 'cb_a', date: '2026-10-03', amount: 7000 }), // 手入力（取り込まない）
    entry({ id: 'cb_b', date: '2026-10-04', category: 'その他収入', amount: 9999 }), // 釣銭補充などは比べない
    entry({ id: 'cb_c', date: '2026-10-04', store: 'store-2', amount: 1234 }), // 別の店舗
  ];
  const salonDaily = [
    { date: '2026-10-01', cashSales: 5000 },
    { date: '2026-10-02', cashSales: 4000 },
    { date: '2026-10-03', cashSales: 8000 },
    { date: '2026-10-04', cashSales: 2000 },
    { date: '2026-10-20', cashSales: 1000 }, // 集計日より後
  ];
  const r = reconcileDaily({ entries, storeId: 'store-1', month: '2026-10', salonDaily, asOf: '2026-10-10' });
  const day = (d) => r.rows.find((x) => x.date === d);
  assert.equal(r.rows.length, 31);
  assert.deepEqual([day('2026-10-01').source, day('2026-10-01').status, day('2026-10-01').canImport], ['imported', 'match', false]);
  assert.deepEqual([day('2026-10-02').source, day('2026-10-02').diff, day('2026-10-02').canImport], ['imported', -1000, true]);
  assert.deepEqual([day('2026-10-03').source, day('2026-10-03').diff, day('2026-10-03').canImport], ['manual', -1000, false]);
  assert.deepEqual([day('2026-10-04').source, day('2026-10-04').cashbook, day('2026-10-04').canImport], ['none', 0, true]);
  assert.deepEqual([day('2026-10-20').status, day('2026-10-20').canImport], ['pending', false]);
  assert.deepEqual(r.importable, ['2026-10-02', '2026-10-04']);
  // 集計日より後は合計に入れない
  assert.equal(r.total.salon, 19000);
  assert.equal(r.total.cashbook, 15000);
});

test('取り込み: デモデータは出納帳へ書き込まない', async () => {
  const r = await cashbookPost({ action: 'importSalonOneCash', storeId: 'store-1', dates: ['2026-10-05'] }, null);
  assert.match(r.error, /未接続/);
  assert.equal(r.demo, true);
});

test('取り込み: 入力と権限の確認', async () => {
  assert.match((await cashbookPost({ action: 'importSalonOneCash', storeId: 'store-1', dates: [] }, null)).error, /必要/);
  assert.match((await cashbookPost({ action: 'importSalonOneCash', storeId: 'store-1', dates: ['10/05'] }, null)).error, /形式/);
  const tanaka = { valid: true, staffId: 'st-tanaka', role: 'staff', storeIds: ['store-2'], name: '田中' };
  assert.match((await cashbookPost({ action: 'importSalonOneCash', storeId: 'store-1', dates: ['2026-10-05'] }, tanaka)).error, /権限/);
});

test('メニューの変更は店舗責任者以上', async () => {
  const sato = { valid: true, staffId: 'st-sato', role: 'staff', storeIds: ['store-1'], name: '佐藤' };
  const takahashi = { valid: true, staffId: 'st-takahashi', role: 'manager', storeIds: ['store-1'], name: '高橋' };
  assert.match((await menuItemsPost({ action: 'addItem', item: { name: 'テスト', price: 1000 } }, sato)).error, /店舗責任者/);
  assert.equal((await menuItemsPost({ action: 'addItem', item: { name: 'テスト', price: 1000 } }, takahashi)).success, true);
  assert.equal((await menuItemsPost({ action: 'addItem', item: { name: '管理者', price: 1000 } }, null)).success, true);
});

// ------------------------------------------------------------
// 画面の計算
// ------------------------------------------------------------
const BOOK = [
  entry({ id: 'e1', date: '2026-12-01', amount: 10000, createdAt: '2026-12-01T01:00:00Z', customerName: '秘密 花子', treatmentCount: 1, recorder: '佐藤' }),
  entry({ id: 'e2', date: '2026-12-01', type: 'expense', category: '消耗品', description: 'クリーニング代', amount: 1500, createdAt: '2026-12-01T09:00:00Z', recorder: '佐藤' }),
  entry({ id: 'e3', date: '2026-12-03', amount: 8000, paymentMethod: 'CARD', createdAt: '2026-12-03T01:00:00Z' }),
  entry({ id: 'e4', date: '2026-12-05', type: 'expense', category: '消耗品', description: 'クリーニング代', amount: 1800, cashType: 'pettyCash', createdAt: '2026-12-05T01:00:00Z' }),
  entry({ id: 'e5', date: '2026-12-08', type: 'expense', category: '消耗品', description: 'クリーニング代', amount: 1600, createdAt: '2026-12-08T01:00:00Z' }),
  entry({ id: 'e6', date: '2026-12-08', type: 'expense', category: '家賃', description: '12月分', amount: 200000, paymentMethod: 'TRANSFER', store: 'store-2', createdAt: '2026-12-08T02:00:00Z' }),
];
const nameOf = (id) => ({ 'store-1': '中央店', 'store-2': '駅前店' }[id] || id);

test('その日の終わりの現金残高: 現金だけを、その日まで数える', () => {
  const day = cashBalanceAt(BOOK, '2026-12-05');
  assert.equal(day.balance, 10000 - 1500 - 1800);
  assert.equal(day.byCashType.register.balance, 8500);
  assert.equal(day.byCashType.pettyCash.balance, -1800);
  // 記録の無い日・最初の記録より前の日も出せる。並び順は問わない
  const b = balancesByDay(BOOK, ['2026-12-08', '2026-11-30', '2026-12-04', '2026-12-01']);
  assert.deepEqual([...b].sort(), [['2026-11-30', 0], ['2026-12-01', 8500], ['2026-12-04', 8500], ['2026-12-08', 5100]]);
});

test('一覧の絞り込み: 言葉（ひらがなでも・店舗名・金額・記録者）・入金/出金・カテゴリ', () => {
  const ids = (f) => filterEntries(BOOK, f, nameOf).map((e) => e.id);
  assert.deepEqual(ids({ query: 'くりーにんぐ' }), ['e2', 'e4', 'e5']);
  assert.deepEqual(ids({ query: 'くりーにんぐ 小口' }), ['e4']);
  assert.deepEqual(ids({ query: '駅前' }), ['e6']);
  assert.deepEqual(ids({ query: '1,500' }), ['e2']);
  assert.deepEqual(ids({ type: 'income' }), ['e1', 'e3']);
  assert.deepEqual(ids({ type: 'expense', category: '家賃' }), ['e6']);
  assert.equal(ids({}).length, BOOK.length);
});

test('よく使う記録: くり返しの多い順に、いちばん新しい金額で。お客様ごとの売上・取り込み・差額の記録は出さない', () => {
  const list = [
    ...BOOK,
    entry({ id: salonOneCashEntryId('store-1', '2026-12-02'), date: '2026-12-02', amount: 5000 }),
    entry({ id: 'e8', date: '2026-12-02', type: 'expense', category: 'その他支出', description: 'レジ金チェック差異（実際 ¥9,000）', amount: 100 }),
    entry({ id: 'e9', date: '2026-12-04', type: 'expense', category: '交通費', description: '銀行まで', amount: 440 }),
    entry({ id: 'e10', date: '2026-01-04', type: 'expense', category: '交通費', description: '古い記録', amount: 440 }),
  ];
  const f = frequentEntries(list, { type: 'expense', store: 'store-1', today: '2026-12-10' });
  assert.deepEqual(f.map((x) => [x.label, x.amount, x.cashType]), [['クリーニング代', 1600, 'register'], ['クリーニング代', 1800, 'pettyCash'], ['銀行まで', 440, 'register']]);
  assert.deepEqual(frequentEntries(list, { type: 'income', store: 'store-1', today: '2026-12-10' }).map((x) => x.amount), [8000]);
});

test('施術回数を付けるのは施術の売上だけ', () => {
  assert.deepEqual(['施術売上', 'サブスク月額', '回数券販売', '物販', 'その他収入'].map(countsTreatment), [true, true, true, false, false]);
});

test('CSV の表: 古い日から。お客様のお名前は出さず、残高は日の最後の行にだけ出す', () => {
  const one = BOOK.filter((e) => e.store === 'store-1');
  const rows = cashbookRows(one, { storeName: nameOf, showStore: false, balances: balancesByDay(one, one.map((e) => e.date)) });
  assert.ok(!JSON.stringify(rows).includes('秘密'));
  assert.deepEqual(rows[0], ['日付', '区分', 'カテゴリ', '摘要', '入金', '出金', '支払い', '現金区分', 'その日の終わりの現金残高', '記録者']);
  assert.deepEqual(rows[1], ['2026-12-01', '入金', '施術売上', '', 10000, '', '現金', 'レジ', '', '佐藤']);
  assert.deepEqual(rows[2].slice(5, 9), [1500, '現金', 'レジ', 8500]);
  assert.equal(rows.length, one.length + 1);
  // 複数の店舗を並べる時は店舗の列を足し、残高は出さない
  assert.deepEqual(cashbookRows(BOOK, { storeName: nameOf, showStore: true })[0].slice(0, 3), ['日付', '店舗', '区分']);
  assert.ok(rows.every((r) => r.length === rows[0].length));
});

test('締め忘れ: 日次締めを使っている店舗の、記帳があるのに締めていない昨日までの 14日', () => {
  const r = unclosedDays({
    today: '2026-12-20',
    closes: [
      { date: '2026-12-15', storeId: 'a' }, { date: '2026-12-16', storeId: 'a', locked: false },
      { date: '2026-11-01', storeId: 'b' }, // 前に使っていただけの店舗
    ],
    entries: [
      { date: '2026-12-18', store: 'a' }, { date: '2026-12-16', store: 'a' }, { date: '2026-12-16', store: 'a' },
      { date: '2026-12-15', store: 'a' }, // 締め済み
      { date: '2026-12-20', store: 'a' }, // 今日
      { date: '2026-12-01', store: 'a' }, // 14日より前
      { date: '2026-12-18', store: 'b' }, { date: '2026-12-18', store: 'c' },
    ],
  });
  assert.deepEqual(r, [{ storeId: 'a', days: ['2026-12-16', '2026-12-18'] }]);
});

// ------------------------------------------------------------
// サーバー: 削除を戻す・締めの取り消し・移動先の締め・締め忘れ・件数の多い店舗
// ------------------------------------------------------------
const STAFF1 = { valid: true, staffId: 'st-sato', role: 'staff', storeIds: ['store-1'], name: '佐藤' };
const STAFF2 = { valid: true, staffId: 'st-tanaka', role: 'staff', storeIds: ['store-2'], name: '田中' };
const MANAGER1 = { valid: true, staffId: 'st-takahashi', role: 'manager', storeIds: ['store-1'], name: '高橋' };
const OWNER = { valid: true, staffId: 'st-yamada', role: 'owner', storeIds: [], name: '山田' };
const add = async (o, ctx = null) => {
  const r = await cashbookPost({ action: 'addEntry', operator: '管理者', entry: { type: 'income', category: 'その他収入', amount: 1000, store: 'store-1', ...o } }, ctx);
  assert.equal(r.success, true, JSON.stringify(r));
  return r.entry.id;
};
const close = (date, storeId, ctx = null) => cashbookPost({ action: 'dailyClose', date, storeId, safeBalance: 1, pettyCashBalance: 2, registerBalance: 3, closedBy: '管理者' }, ctx);
const rowOf = async (id) => (await db.from('cashbook').select('*').eq('id', id).maybeSingle()).data;
const logsOf = async (id) => ((await db.from('cashbook_log').select('*').eq('entry_id', id)).data || []).map((l) => l.action);

test('削除した記録を元に戻す: 同じ記録のまま戻り、操作ログに残る。ほかの店舗・締め済みの日は戻せない', async () => {
  const id = await add({ date: '2026-08-03', description: '消してしまった記録', amount: 4321 });
  assert.match((await cashbookPost({ action: 'deleteEntry', entryId: id, operator: '田中' }, STAFF2)).error, /権限/);
  assert.equal((await cashbookPost({ action: 'deleteEntry', entryId: id, operator: '佐藤' }, STAFF1)).success, true);
  const listed = async () => (await cashbookGet({ store: 'store-1', month: '2026-08' }, null)).entries.some((e) => e.id === id);
  assert.equal(await listed(), false);
  assert.match((await cashbookPost({ action: 'updateEntry', entryId: id, updates: { amount: 1 } }, null)).error, /削除済み/);

  assert.match((await cashbookPost({ action: 'restoreEntry', entryId: id, operator: '田中' }, STAFF2)).error, /権限/);
  assert.equal((await cashbookPost({ action: 'restoreEntry', entryId: id, operator: '佐藤' }, STAFF1)).success, true);
  assert.equal(await listed(), true);
  assert.deepEqual([(await rowOf(id)).amount, (await rowOf(id)).updated_by], [4321, '佐藤']);
  assert.deepEqual(await logsOf(id), ['create', 'delete', 'restore']);
  // もう戻っている時は何もしない（二重に押しても記録は増えない）
  assert.equal((await cashbookPost({ action: 'restoreEntry', entryId: id }, STAFF1)).success, true);
  assert.equal((await logsOf(id)).length, 3);

  await cashbookPost({ action: 'deleteEntry', entryId: id }, null);
  await close('2026-08-03', 'store-1');
  const locked = await cashbookPost({ action: 'restoreEntry', entryId: id }, null);
  assert.deepEqual([locked.closed, /締め済み/.test(locked.error)], [true, true]);
  assert.equal((await rowOf(id)).deleted, true);
  assert.match((await cashbookPost({ action: 'restoreEntry', entryId: 'no-such' }, null)).error, /見つかりません/);
  assert.match((await cashbookPost({ action: 'restoreEntry' }, null)).error, /必要/);
});

test('日次締めの取り消し: 管理者・オーナーだけ。締めた時の残高をログに残し、直してもう一度締められる', async () => {
  const date = '2026-08-10';
  const id = await add({ date });
  await close(date, 'store-1');
  for (const ctx of [STAFF1, MANAGER1]) assert.match((await cashbookPost({ action: 'reopenDay', date, storeId: 'store-1' }, ctx)).error, /管理者・オーナー/);
  assert.equal((await cashbookPost({ action: 'updateEntry', entryId: id, updates: { amount: 5 } }, MANAGER1)).closed, true);

  assert.equal((await cashbookPost({ action: 'reopenDay', date, storeId: 'store-1', operator: '山田' }, OWNER)).success, true);
  const log = (await db.from('cashbook_log').select('*').eq('entry_id', `close_store-1_${date}`)).data.find((l) => l.action === 'reopenDay');
  assert.deepEqual([log.operator, log.before.safe_balance, log.before.petty_balance, log.before.register_balance], ['山田', 1, 2, 3]);
  assert.match((await cashbookPost({ action: 'reopenDay', date, storeId: 'store-1' }, null)).error, /締められていません/);
  assert.equal((await cashbookPost({ action: 'updateEntry', entryId: id, updates: { amount: 5 } }, MANAGER1)).success, true);
  assert.equal((await close(date, 'store-1', MANAGER1)).success, true);
  assert.match((await close(date, 'store-1')).error, /既に締め済み/);
  // 締めていない日・指定の無い時
  assert.match((await cashbookPost({ action: 'reopenDay', date: '2026-08-11', storeId: 'store-1' }, null)).error, /締められていません/);
  assert.match((await cashbookPost({ action: 'reopenDay', date }, null)).error, /必要/);
});

test('編集で日付・店舗を変える時、移動先の日が締め済みなら変えない（締めた残高が変わってしまうため）', async () => {
  const id = await add({ date: '2026-08-20', amount: 700 });
  await close('2026-08-21', 'store-1');
  await close('2026-08-20', 'store-2');
  for (const updates of [{ date: '2026-08-21' }, { store: 'store-2' }]) {
    const r = await cashbookPost({ action: 'updateEntry', entryId: id, updates }, null);
    assert.deepEqual([r.closed, /移動先/.test(r.error)], [true, true], JSON.stringify(updates));
  }
  assert.deepEqual([(await rowOf(id)).date, (await rowOf(id)).store_id], ['2026-08-20', 'store-1']);
  assert.equal((await cashbookPost({ action: 'updateEntry', entryId: id, updates: { date: '2026-08-22', amount: 800 } }, null)).success, true);
  assert.deepEqual([(await rowOf(id)).date, (await rowOf(id)).amount], ['2026-08-22', 800]);
});

test('締め忘れの取得（view=unclosed）: 見られる店舗だけ。記録の中身は返さない', async () => {
  const today = todayJst();
  await add({ date: addDays(today, -3), description: '秘密の摘要', customerName: '秘密 花子' });
  await add({ date: addDays(today, -2), store: 'store-2' });
  await close(addDays(today, -5), 'store-1');
  await close(addDays(today, -5), 'store-2');
  const all = await cashbookGet({ view: 'unclosed' }, null);
  assert.deepEqual(all, { today, stores: [{ storeId: 'store-1', days: [addDays(today, -3)] }, { storeId: 'store-2', days: [addDays(today, -2)] }] });
  assert.deepEqual((await cashbookGet({ view: 'unclosed' }, STAFF2)).stores.map((s) => s.storeId), ['store-2']);
  assert.deepEqual((await cashbookGet({ view: 'unclosed', store: 'store-1' }, null)).stores.map((s) => s.storeId), ['store-1']);
  assert.match((await cashbookGet({ view: 'unclosed', store: 'store-1' }, STAFF2)).error, /権限/);
  assert.deepEqual((await cashbookGet({ view: 'unclosed' }, { ...STAFF1, storeIds: [] })).stores, []);
  // 削除した記録・締めた日は数えない
  await close(addDays(today, -3), 'store-1');
  assert.deepEqual((await cashbookGet({ view: 'unclosed', store: 'store-1' }, null)).stores, []);
});

test('1000件を超える記録も全部読む（現金残高は全期間の差し引きなので、落ちると残高がずれる）', async () => {
  const before = (await cashbookGet({ store: 'store-2' }, null)).entries.length;
  await db.from('cashbook').insert(Array.from({ length: 2300 }, (_, i) => ({
    id: `many_${i}`, date: addDays('2020-01-01', i % 700), type: 'income', category: 'その他収入', description: '', amount: 1, payment_method: 'CASH', cash_type: 'safe', store_id: 'store-2',
  })));
  const r = await cashbookGet({ store: 'store-2' }, STAFF2);
  assert.equal(r.entries.length, before + 2300);
  assert.equal(new Set(r.entries.map((e) => e.id)).size, r.entries.length); // 重なりもない
});
