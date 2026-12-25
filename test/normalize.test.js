import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeReception, normalizeVisit, normalizeStaff, normalizeShop, normalizeRetention, extractList, normalizeStatus,
  normalizeRetentionCustomer, mergeRetentionCustomers, normalizeRetentionPlans,
  contractsFromReceptions, cashPortion, cashUnknownOf, normalizeSalesSummary,
  isBillingReception, isBillingClass, isBillingMenu, menuNamesOf,
} from '../api/_lib/salonone/normalize.js';
import { cashUnknownByDay } from '../shared/metrics.js';
import { toJstDate } from '../shared/dates.js';

test('一覧の取り出し: 明細 {data:[]} / マーケ集計 {data:{rows}} / 配列', () => {
  assert.deepEqual(extractList([1, 2]), [1, 2]);
  assert.deepEqual(extractList({ data: [1], meta: { has_more: false } }), [1]);
  assert.deepEqual(extractList({ data: { rows: [3], total: {} } }), [3]);
  assert.deepEqual(extractList({ data: { continuing_count: 1 } }), []);
  assert.deepEqual(extractList({ error: { code: 'x' } }), []);
});

test('日付は JST に寄せる', () => {
  assert.equal(toJstDate('2026-11-02T16:00:00Z'), '2026-11-03');
  assert.equal(toJstDate('2026-11-03T00:30:00+09:00'), '2026-11-03');
  assert.equal(toJstDate('2026-11-03 23:59:00'), '2026-11-03');
});

const HISTORY_ROW = {
  appointment_id: 501, shop_id: 12, customer_id: 9001, customer_number: 'K0123',
  received_at: '2026-10-28T12:00:00+09:00', reserved_at: '2026-11-03T10:00:00+09:00',
  status: 'completed', cancel_type: null, staff_id: 25, staff_name: '佐藤 美咲',
  visit_source_id: 3, visit_source_name: 'ホットペッパー', classification: 'new', joined: true,
  plans: [{ plan_name: '月2回プラン', plan_kind: 'subscription', amount: 50000, total_sessions: null }],
  amount: 53000, consumed_amount: 3000, payment_method_name: '現金 / クレジットカード',
  payment_splits: [{ payment_method_name: '現金', amount: 3000 }, { payment_method_name: 'クレジットカード', amount: 50000 }],
};

test('受付履歴の明細（仕様の項目名）', () => {
  const r = normalizeReception(HISTORY_ROW);
  assert.equal(r.id, '501');
  assert.equal(r.shopId, '12');
  assert.equal(r.staffId, '25');
  assert.equal(r.staffName, '佐藤 美咲');
  assert.equal(r.customerId, '9001');
  assert.equal(r.date, '2026-11-03'); // 受付日時ではなく予約日時（来店日）
  assert.equal(r.status, 'completed');
  assert.equal(r.customerClass, 'new');
  assert.equal(r.sourceName, 'ホットペッパー');
  assert.equal(r.consumedAmount, 3000);
  assert.equal(r.salesAmount, 53000);
  assert.equal(r.cashAmount, 3000); // 分割決済は現金の分だけ
  assert.equal(r.joined, true);
  assert.deepEqual(r.plans, [{ name: '月2回プラン', kind: 'subscription', amount: 50000, totalSessions: null }]);
  assert.equal(r.billing, false);
  // SalonOne の区分「サブスク課金」の行（来店ではない）は施術 1回分の金額を付けない
  assert.equal(normalizeReception({ ...HISTORY_ROW, classification: 'subscription_billing' }).billing, true);
  assert.equal(normalizeReception({ ...HISTORY_ROW, classification: 'サブスク決済' }).billing, true);
  assert.equal(normalizeReception({ ...HISTORY_ROW, classification: 'subscription_payment' }).billing, true);
  assert.equal(normalizeReception({ ...HISTORY_ROW, classification: 'existing' }).billing, false);
  assert.equal(normalizeReception({ ...HISTORY_ROW, plans: [{ plan_name: '回数券 6回', plan_kind: 'ticket', amount: 30000, total_sessions: 6 }] }).plans[0].totalSessions, 6);
});

test('初回来店の印（is_first_visit）: 項目があれば true / false、無い応答は null（区分 new から判定する）', () => {
  assert.equal(normalizeReception(HISTORY_ROW).isFirstVisit, null);
  assert.equal(normalizeReception({ ...HISTORY_ROW, is_first_visit: true }).isFirstVisit, true);
  assert.equal(normalizeReception({ ...HISTORY_ROW, is_first_visit: false }).isFirstVisit, false);
  assert.equal(normalizeReception({ ...HISTORY_ROW, is_first_visit: null }).isFirstVisit, null);
  // 本日のお客様の「新規」: これからの予約は印が付く前なので区分でも見る。キャンセルして取り直した初回は区分が既存で印が付く
  assert.equal(normalizeVisit({ ...HISTORY_ROW, status: 'booked', is_first_visit: false }).isNew, true);
  assert.equal(normalizeVisit({ ...HISTORY_ROW, classification: 'existing', is_first_visit: true }).isNew, true);
  assert.equal(normalizeVisit({ ...HISTORY_ROW, classification: 'existing', is_first_visit: false }).isNew, false);
});

test('状態・区分・現金の判定', () => {
  assert.equal(normalizeReception({ ...HISTORY_ROW, status: 'booked' }).status, 'reserved');
  assert.equal(normalizeReception({ ...HISTORY_ROW, status: 'cancelled', cancel_type: 'no_show' }).status, 'no_show');
  assert.equal(normalizeReception({ ...HISTORY_ROW, status: 'cancelled', cancel_type: 'same_day' }).status, 'cancelled');
  assert.equal(normalizeReception({ ...HISTORY_ROW, classification: 'continuing' }).customerClass, 'repeat');
  assert.equal(normalizeReception({ ...HISTORY_ROW, classification: 'existing' }).customerClass, 'existing');
  assert.equal(normalizeReception({ ...HISTORY_ROW, visit_source_name: null }).sourceName, '');
  assert.equal(normalizeStatus('会計済み'), 'completed');
  assert.equal(cashPortion({ payment_method_name: '現金', payment_splits: [] }, 8000), 8000);
  assert.equal(cashPortion({ payment_method_name: 'PayPay', payment_splits: [] }, 8000), 0);
  assert.equal(cashPortion({ payment_method_name: null, payment_splits: [] }, 0), null);
});

test('購入プラン・入会から契約を作る（シェアプラン・都度払いの判定つき）', () => {
  const base = normalizeReception(HISTORY_ROW);
  const rows = [
    base,
    { ...base, id: '502', customerId: 'c2', plans: [{ name: '回数券 6回', kind: 'ticket', amount: 30000 }], joined: false },
    { ...base, id: '503', customerId: 'c3', plans: [], joined: true },
    { ...base, id: '504', customerId: 'c4', plans: [{ name: 'シェアプラン（ご家族）', kind: 'subscription', amount: 8000 }] },
    { ...base, id: '505', customerId: 'c5', plans: [{ name: '都度払い会員', kind: 'subscription', amount: 0 }], joined: false },
    { ...base, id: '506', customerId: 'c6', plans: [{ name: '物販', kind: 'normal', amount: 2000 }], joined: false },
    { ...base, id: '507', customerId: 'c7', status: 'cancelled' },
  ];
  const cs = contractsFromReceptions(rows, { sharePlanPattern: /シェア/, payPerVisitPattern: /都度/ });
  const byCustomer = Object.fromEntries(cs.map((c) => [c.customerId, c]));
  assert.equal(byCustomer['9001'].type, 'subscription');
  assert.equal(byCustomer['9001'].startDate, '2026-11-03');
  assert.equal(byCustomer.c2.type, 'ticket');
  assert.equal(byCustomer.c3.type, 'member');
  assert.equal(byCustomer.c4.isSharePlan, true);
  assert.equal(byCustomer.c5.type, 'payPerVisit');
  assert.equal(byCustomer.c6, undefined);
  assert.equal(byCustomer.c7, undefined);
  assert.equal(cs.filter((c) => c.customerId === '9001').length, 1); // サブスクを買った入会は二重にしない
});

test('店舗・スタッフ（削除済み・氏名の分割）', () => {
  assert.deepEqual(normalizeShop({ id: 12, name: '中央店', deleted_at: null }), { id: '12', name: '中央店', active: true });
  assert.equal(normalizeShop({ id: 13, name: '閉店', deleted_at: '2025-01-01T00:00:00+00:00' }).active, false);
  assert.deepEqual(normalizeStaff({ id: 3, name: '佐藤', shop_id: 9 }), { id: '3', name: '佐藤', shopId: '9', active: true });
  assert.equal(normalizeStaff({ id: 4, last_name: '鈴木', first_name: '健太' }).name, '鈴木 健太');
  assert.equal(normalizeStaff({ id: 5, name: 'x', deleted_at: '2026-01-31T15:00:00+00:00' }).active, false);
});

/** 継続管理の顧客一覧（生の行）→ お客様ごと。新しい時点の一覧から順に渡す */
const people = (...lists) => mergeRetentionCustomers(lists.map((rows) => rows.map(normalizeRetentionCustomer)));

test('継続管理: 会員数・退会率（直近1か月）・平均継続期間', () => {
  const summary = {
    continuing_count: 40, follow_count: 6, attention_count: 4, churned_count: 30,
    previous_month: { continuing_count: 42, follow_count: 5, attention_count: 3, churned_count: 27 },
  };
  const r = normalizeRetention(summary, people([2, 4, 6, null].map((months, i) => ({ customer_id: i + 1, subscription_months: months }))));
  assert.equal(r.memberCount, 50);
  assert.equal(r.membersAtStart, 50);
  assert.equal(r.churnCount, 3);
  assert.equal(r.churnRatePct, 6);
  assert.equal(r.avgTenureMonths, 4);
  assert.equal(r.tenureSample, 3);
  // 1か月前の値が無ければ退会率は出さない
  const noPrev = normalizeRetention({ continuing_count: 5 }, []);
  assert.equal(noPrev.memberCount, 5);
  assert.equal(noPrev.churnRatePct, null);
  assert.equal(noPrev.avgTenureMonths, null);
});

test('継続管理: 契約（contracts）から、終わった契約・2つ目の契約も期間つきで拾う。無い応答は行のプラン名', () => {
  const row = (o) => ({ customer_id: 1, shop_id: 50, status: 'normal', payment_at: '2026-12-05', customer_name: '見本 花子', ...o });
  const old = { plan_name: '月4回プラン', amount: 28000, started_at: '2026-08-01', stopped_at: '2026-11-04', is_current: false };
  const now = { plan_name: '月2回プラン', amount: 15000, started_at: '2026-11-05', stopped_at: null, is_current: true };
  // 契約が 2つあると行のプラン名は空になる
  const c = normalizeRetentionCustomer(row({ plan_name: null, subscription_months: 5, contracts: [old, now] }));
  assert.deepEqual(c, {
    customerId: '1', shopId: '50', churned: false, months: 5, paymentAt: '2026-12-05',
    contracts: [
      { planName: '月4回プラン', amount: 28000, from: '2026-08-01', to: '2026-11-04', current: false },
      { planName: '月2回プラン', amount: 15000, from: '2026-11-05', to: '', current: true },
    ],
  }); // 氏名は持たない
  assert.deepEqual(normalizeRetentionPlans([c]).map((p) => [p.customerId, p.planName, p.amount, p.from, p.to, p.churned]), [
    ['1', '月4回プラン', 28000, '2026-08-01', '2026-11-04', true], ['1', '月2回プラン', 15000, '2026-11-05', '', false],
  ]);
  const before = normalizeRetentionCustomer(row({ plan_name: '月2回プラン', status: 'churned' }));
  assert.deepEqual(before.contracts, [{ planName: '月2回プラン', amount: 0, from: '', to: '', current: false }]);
  assert.equal(before.churned, true);
});

test('継続管理: 月ごとの一覧を合わせる。状態・継続月数は新しい一覧の値、前の一覧にしか無いお客様・契約も残す', () => {
  const k = (name, from, to = null) => ({ plan_name: name, amount: 8000, started_at: from, stopped_at: to, is_current: !to });
  const list = people(
    [{ customer_id: 1, shop_id: 50, status: 'normal', subscription_months: 5, contracts: [k('B', '2026-11-01')] }],
    [
      { customer_id: 1, shop_id: 50, status: 'normal', subscription_months: 4, contracts: [k('B', '2026-11-01'), k('A', '2026-08-01', '2026-10-31')] },
      { customer_id: 2, shop_id: 50, status: 'churned', subscription_months: 2, contracts: [k('A', '2026-09-01', '2026-11-20')] },
      { customer_id: 1, shop_id: 78, status: 'normal', subscription_months: 1, contracts: [k('A', '2026-11-01')] }, // 別の店舗の契約は別に数える
    ],
  );
  assert.deepEqual(list.map((c) => [c.shopId, c.customerId, c.months, c.churned, c.contracts.map((x) => x.planName).join()]), [
    ['50', '1', 5, false, 'B,A'], ['50', '2', 2, true, 'A'], ['78', '1', 1, false, 'A'],
  ]);
});

test('継続管理: 契約した月のうちに解約したお客様（一覧に出ない）は、累計の人数との差を 1ヶ月として平均継続期間に入れる', () => {
  const summary = { continuing_count: 2, cumulative_by_type: { subscription: { count: 5 } } };
  const customers = people([{ customer_id: 1, subscription_months: 6 }, { customer_id: 2, subscription_months: 4 }, { customer_id: 3, status: 'churned', subscription_months: 3 }]);
  const all = normalizeRetention(summary, customers, { fromStart: true });
  assert.equal(all.tenureSample, 5);
  assert.equal(all.avgTenureMonths, (6 + 4 + 3 + 1 + 1) / 5);
  // 一覧が始めた時からそろっていない時は、累計との差に 1年より前にやめた方も入るので足さない
  assert.equal(normalizeRetention(summary, customers).tenureSample, 3);
  assert.equal(normalizeRetention({ continuing_count: 2, cumulative_by_type: { subscription: { count: 2 } } }, customers, { fromStart: true }).tenureSample, 3);
});

test('売上サマリの日別の現金: 決済方法の内訳（payment_breakdown）の現金の合計。内訳の無い応答は null', () => {
  const day = (date, payment_breakdown) => ({ date, digest_sales: 1000, payment_breakdown });
  const s = normalizeSalesSummary({
    by_day: [
      day('2026-12-01', [{ name: '現金', amount: 9000, is_sales: true }, { name: 'クレジット', amount: 5000 }, { name: '現金', amount: -2000 }]),
      day('2026-12-02', []),
      day('2026-12-03', undefined),
    ],
  });
  assert.deepEqual(s.daily.map((d) => d.cashSales), [7000, 0, null]);
});

test('売上サマリ（売上分析）: 全体・日別・スタッフ別。未割当の行は外し、無い項目は null', () => {
  const s = normalizeSalesSummary({
    consumed_sales: 34000, digest_sales: 98000, new_visit_count: 2, repeat_visit_count: 4, customer_count: 6, treatment_count: 6, purchase_count: 1,
    by_day: [{ date: '2026-10-03', consumed_sales: 3000, digest_sales: 53000, new_visit_count: 1, repeat_visit_count: 0 }],
    by_staff: [
      { staff_id: 25, staff_name: '佐藤 美咲', consumed_sales: 25000, new_visit_count: 1, repeat_visit_count: 3 },
      { staff_id: null, staff_name: '未割当', consumed_sales: 0 },
    ],
  });
  assert.equal(s.consumedSales, 34000);
  assert.equal(s.depositSales, 98000);
  assert.equal(s.newCount, 2);
  assert.equal(s.repeatCount, 4);
  assert.equal(s.treatmentCount, 6);
  assert.equal(s.purchaseCount, 1);
  assert.deepEqual(s.daily[0], { date: '2026-10-03', consumedSales: 3000, depositSales: 53000, newCount: 1, repeatCount: 0, treatmentCount: 1, customerCount: null, purchaseCount: null, productSales: null, cashSales: null });
  assert.equal(s.staff.length, 1);
  assert.equal(s.staff[0].staffId, '25');
  assert.equal(s.staff[0].treatmentCount, 4); // 施術数が無ければ 新規 + リピート
  assert.equal(s.staff[0].purchaseCount, null);
  assert.equal(normalizeSalesSummary({ consumed_sales: 1 }).daily, null); // 店舗を指定しない取得には日別が無い
});

test('入金売上: SalonOne の画面の「入金売上」と同じ、返金を差し引いた金額（received_sales）', () => {
  const row = { digest_sales: 80000, received_sales: 62000, refund_amount: 18000 }; // digest_sales は返金を差し引く前
  const s = normalizeSalesSummary({ ...row, by_day: [{ date: '2026-11-21', digest_sales: 26000, received_sales: 8000 }], by_staff: [{ staff_id: 1, staff_name: 'A', digest_sales: 0, received_sales: -18000 }] });
  assert.deepEqual([s.depositSales, s.daily[0].depositSales, s.staff[0].depositSales], [62000, 8000, -18000]);
  assert.equal(normalizeSalesSummary({ digest_sales: 80000 }).depositSales, 80000); // 項目の無い前の版の応答
});

test('現金: 複数の決済方法なのに内訳が無いときは、会計金額をまるごと現金にしない', () => {
  assert.equal(cashPortion({ payment_method_name: '現金 / クレジットカード', payment_splits: [] }, 53000), 0);
  assert.equal(cashPortion({ payment_method_name: '現金・PayPay' }, 8000), 0);
  assert.equal(cashPortion({ payment_method_name: '現金 / 現金' }, 8000), 8000);
  assert.equal(cashPortion({ payment_method_name: '現金（釣銭あり）' }, 8000), 8000);
  // 内訳があればその現金の分
  assert.equal(cashPortion({ payment_method_name: '現金 / クレジットカード', payment_splits: [{ payment_method_name: '現金', amount: 3000 }, { payment_method_name: 'クレジットカード', amount: 50000 }] }, 53000), 3000);

  // 現金の分がわからない会計は、出納帳で件数を知らせる（内訳がある・現金だけ・現金以外だけは対象外）
  assert.equal(cashUnknownOf({ payment_method_name: '現金 / クレジットカード', payment_splits: [] }), true);
  assert.equal(cashUnknownOf({ payment_method_name: '現金 / クレジットカード', payment_splits: [{ payment_method_name: '現金', amount: 1 }] }), false);
  assert.equal(cashUnknownOf({ payment_method_name: '現金' }), false);
  assert.equal(cashUnknownOf({ payment_method_name: 'PayPay / クレジットカード' }), false);
  assert.equal(cashUnknownOf({ payment_method_name: null }), false);
  const base = { shop_id: 101, status: 'completed', reserved_at: '2026-11-03T10:00:00+09:00' };
  const recs = [
    normalizeReception({ ...base, appointment_id: 1, amount: 53000, payment_method_name: '現金 / クレジットカード' }),
    normalizeReception({ ...base, appointment_id: 2, amount: 8000, payment_method_name: '現金・PayPay' }),
    normalizeReception({ ...base, appointment_id: 3, amount: 8000, payment_method_name: '現金' }),
    normalizeReception({ ...base, appointment_id: 4, amount: 9000, payment_method_name: '現金 / PayPay', status: 'cancelled' }),
    normalizeReception({ ...base, appointment_id: 5, amount: 7000, payment_method_name: '現金 / PayPay', shop_id: 102 }),
  ];
  assert.deepEqual(cashUnknownByDay(recs, '101', '2026-11'), { '2026-11-03': { count: 2, amount: 61000 } });
});

test('継続管理: 都度払いのプランだけのお客様は会員数・平均継続期間に入れず、1人に複数行あってもお客様ごとに数える', () => {
  const summary = { continuing_count: 48, follow_count: 3, attention_count: 1, churned_count: 10, previous_month: { continuing_count: 50, follow_count: 2, attention_count: 0, churned_count: 7 } };
  const customers = people([
    { customer_id: 1, status: 'normal', plan_name: '60分・月2回プラン', subscription_months: 6 },
    { customer_id: 1, status: 'normal', plan_name: 'シェアプラン', subscription_months: 2 }, // 同じお客様の 2つ目のプラン
    { customer_id: 2, status: 'normal', plan_name: '都度払い会員', subscription_months: 10 },
    { customer_id: 3, status: 'follow', plan_name: '都度払い会員', subscription_months: 1 },
    { customer_id: 4, status: 'churned', plan_name: '都度払い会員', subscription_months: 3 }, // 離反はもともと会員数に入っていない
    { customer_id: 5, status: 'normal', plan_name: '75分・月2回プラン', subscription_months: 2 },
  ]);
  const r = normalizeRetention(summary, customers, { payPerVisitPattern: /都度/ });
  assert.equal(r.payPerVisitExcluded, 2);
  assert.equal(r.memberCount, 50); // 48 + 3 + 1 − 都度払い 2名
  assert.equal(r.tenureSample, 2); // お客様 1（6ヶ月）・5（2ヶ月）
  assert.equal(r.avgTenureMonths, 4);
  assert.ok(Math.abs(r.churnRatePct - (3 / 52) * 100) < 1e-9); // 離反の増加 3名 ÷ 1か月前の会員 52名
  // キーワードを使わない時は今までどおり
  const plain = normalizeRetention(summary, customers);
  assert.equal(plain.memberCount, 52);
  assert.equal(plain.payPerVisitExcluded, 0);
});

test('サブスクの決済だけの受付（来店ではない）: 区分がサブスク課金・決済、またはメニューがすべて決済のメニュー', () => {
  const row = { ...HISTORY_ROW, classification: 'existing', plans: [], amount: 9800, consumed_amount: 0 };
  assert.equal(isBillingReception(row), false); // メニューが無い既存の来店
  assert.equal(isBillingReception({ ...row, menus: [{ name: 'サブスク決済' }] }), true);
  assert.equal(isBillingReception({ ...row, menus: ['月額課金'] }), true);
  assert.equal(isBillingReception({ ...row, menus: [{ name: 'サブスク決済' }, { name: '骨格矯正 60分' }] }), false); // 施術もある
  assert.equal(isBillingReception({ ...row, menus: [{ name: '骨格矯正 60分' }] }), false);
  assert.equal(isBillingReception({ ...row, classification: 'サブスク課金' }), true);
  assert.equal(isBillingClass('new'), false);
  assert.equal(isBillingClass('continuing'), false);
  assert.equal(isBillingMenu('初回体験 骨格矯正 60分'), false);
  // 正規化した受付にも付く（施術 1回分の金額を付けない・本日のお客様に出さない）
  assert.equal(normalizeReception({ ...row, menus: [{ name: 'サブスク決済' }] }).billing, true);
});

test('メニュー名: 決まった項目名に無い時は、名前に menu を含む項目から取る（ID・件数・金額などは除く）', () => {
  assert.deepEqual(menuNamesOf({ menus: [{ id: 1, name: '骨格矯正 60分' }, '小顔矯正'] }), ['骨格矯正 60分', '小顔矯正']);
  assert.deepEqual(menuNamesOf({ reservation_menu_names: ['A', 'B'] }), ['A', 'B']);
  assert.deepEqual(menuNamesOf({ menu_detail: { name: 'C', price: 5000 } }), ['C']);
  assert.deepEqual(menuNamesOf({ menus: [{ menu: { name: 'D' } }] }), ['D']);
  assert.deepEqual(menuNamesOf({ menu_ids: [1, 2], menu_count: 2, menu_price: 5000, menuCategory: '整体' }), []);
  assert.deepEqual(menuNamesOf({ menus: [{ id: 3, menu: 12 }] }), []); // 数字（メニューID）はメニュー名にしない
  assert.deepEqual(menuNamesOf({ menu_name: '骨格矯正', reservation_menus: [{ title: '骨格矯正' }] }), ['骨格矯正']); // 重複は 1つ
  assert.deepEqual(menuNamesOf(HISTORY_ROW), []);
});
