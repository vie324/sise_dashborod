// ============================================================
// 疑似 SalonOne 分析API（ローカル開発・テスト用。本番では使わない）
// ------------------------------------------------------------
// https://salonone.net/api-docs の形（schema_version 2026-12-17）で、決まった数字を返す。
//   認証    X-SalonOne-Api-Key: test-key（違えば 401 unauthorized）
//           test-key-pii は「個人情報を含める」キー（受付履歴に customer_name・memo が付く）
//   明細    /shops /staffs /visit-sources（limit・cursor。1ページ 2件で返して続きを辿らせる）
//   マーケ  /marketing/reception-history（shop_id 必須。1ページ 4件。from = to の 1日だけの取得は
//           施術ツールの「本日のお客様」用に、その日の予約のサンプルを返す）
//           /marketing/retention-summary
//           /marketing/retention-customers（shop_id を省略すると全店舗。期間の初日に契約が続いていた人だけを返す）
//
// 単体で動かす:
//   node scripts/dev/salonone-fake.mjs --port 4100
//   SALONONE_API_KEY=test-key SALONONE_API_BASE_URL=http://127.0.0.1:4100/api/analytics/v1 npm run dev:local
// ============================================================

import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { addMonths, monthOf, todayJst } from '../../shared/dates.js';

export const FAKE_KEY = 'test-key';
export const FAKE_PII_KEY = 'test-key-pii';
const BASE = '/api/analytics/v1';
const SCHEMA_VERSION = '2026-12-17';

const SHOPS = [
  { id: 101, brand_id: 11, name: '中央店', deleted_at: null },
  { id: 102, brand_id: 11, name: '駅前店', deleted_at: null },
  { id: 103, brand_id: 11, name: '閉店した店舗', deleted_at: '2025-03-31T15:00:00+00:00' },
];

const STAFFS = [
  { id: 201, brand_id: 11, shop_id: 101, name: '佐藤 美咲', deleted_at: null },
  { id: 202, brand_id: 11, shop_id: 101, last_name: '鈴木', first_name: '健太', deleted_at: null },
  { id: 203, brand_id: 11, shop_id: 102, name: '田中 大輔', deleted_at: null },
  { id: 204, brand_id: 11, shop_id: 101, name: '退職した人', deleted_at: '2026-01-31T15:00:00+00:00' },
];

const VISIT_SOURCES = [
  { id: 1, name: 'ホットペッパー' },
  { id: 2, name: 'Instagram' },
  { id: 3, name: '紹介' },
  { id: 4, name: '旧チラシ', deleted_at: '2024-12-31T15:00:00+00:00' },
];

const staffName = (id) => {
  const s = STAFFS.find((x) => x.id === id);
  return s ? (s.name || `${s.last_name} ${s.first_name}`) : null;
};

/**
 * 1店舗・1ヶ月分の受付履歴。どの月を指定しても同じ並びを返す（日付だけ月に合わせる）。
 * 中央店（101）の 1ヶ月の期待値:
 *   会計完了 7件 / SalonOne の消化額 31,000 / 会計金額 105,000 / 現金 17,000（分割決済は現金の分だけ）
 *   施術 1回分の合計 37,000（10日の鈴木の来店は SalonOne の消化額が 0円のサブスクの来店 → 月2回プランの 1回分 6,000円。
 *   1回分は 6日の同じプランのお客様の来店で SalonOne が付けた 6,000円から）。物販 2,000円（7日・佐藤）を差し引いて 35,000
 *   佐藤（201）22,000 − 物販 2,000 = 20,000・4回 / 鈴木（202）15,000・3回
 *   新規（「初回来店」の印 is_first_visit）3名: HPB（佐藤・サブスク契約）/ Instagram（鈴木・契約なし）/ 紹介（佐藤・入会のみ）。
 *   予約・キャンセルには印が付かない（本物は、会計が済んでいない予約にも来店の時刻を過ぎると付く）
 * 駅前店（102）: 田中（203）消化 14,000・2回 / 現金 7,000
 */
function receptionRows(shopId, month) {
  const at = (day, hm = '10:00') => `${month}-${String(day).padStart(2, '0')}T${hm}:00+09:00`;
  const row = (o) => ({
    appointment_id: o.id, shop_id: shopId, customer_id: o.customer, customer_number: `K${o.customer}`,
    received_at: at(1, '09:00'), reserved_at: at(o.day, o.hm), status: o.status || 'completed', cancel_type: o.cancelType || null,
    staff_id: o.staff, staff_name: staffName(o.staff), visit_source_id: o.sourceId || null, visit_source_name: o.source || null,
    classification: o.cls || 'existing', is_first_visit: o.cls === 'new' && !o.status, joined: !!o.joined, payment_failed: false, plans: o.plans || [],
    amount: o.amount || 0, consumed_amount: o.consumed || 0,
    payment_method_name: o.method === undefined ? null : o.method, payment_splits: o.splits || [],
    // 予約のメニュー（SalonOne が返す時だけ。新規台帳はこれを出し、無ければダッシュボードのメニューから選ぶ）
    ...(o.menus ? { menus: o.menus } : {}),
  });
  if (shopId === 101) {
    const p = `${month.replace('-', '')}`;
    const nc = (n) => Number(`9${p.slice(2)}${n}`); // 新規客はその月だけの顧客ID
    return [
      row({ id: Number(`${p}01`), customer: 9001, day: 2, staff: 201, consumed: 8000, amount: 8000, method: '現金' }),
      row({
        id: Number(`${p}02`), customer: nc(1), day: 3, staff: 201, cls: 'new', source: 'ホットペッパー', sourceId: 1,
        consumed: 3000, amount: 53000, joined: true, method: '現金 / クレジットカード', menus: [{ id: 11, name: '初回体験 骨格矯正 60分' }],
        plans: [{ plan_name: '月2回プラン', plan_kind: 'subscription', amount: 50000, total_sessions: null }],
        splits: [{ payment_method_name: '現金', amount: 3000 }, { payment_method_name: 'クレジットカード', amount: 50000 }],
      }),
      row({ id: Number(`${p}03`), customer: nc(2), day: 4, staff: 202, cls: 'new', source: 'Instagram', sourceId: 2, consumed: 3000, amount: 3000, method: '現金' }),
      row({ id: Number(`${p}04`), customer: nc(3), day: 5, staff: 202, cls: 'new', source: 'ホットペッパー', sourceId: 1, status: 'cancelled', cancelType: 'same_day' }),
      row({ id: Number(`${p}05`), customer: 9002, day: 6, staff: 202, consumed: 6000, amount: 0 }),
      // 回数券を買って 1回目を使い、物販 2,000円も買った（消化額 = 回数券の 1回分 6,000 + 物販 2,000）
      row({
        id: Number(`${p}06`), customer: 9003, day: 7, staff: 201, cls: 'continuing', consumed: 8000, amount: 38000, method: 'クレジットカード',
        plans: [{ plan_name: '回数券 6回', plan_kind: 'ticket', amount: 30000, total_sessions: 6 }],
      }),
      row({ id: Number(`${p}07`), customer: nc(4), day: 8, staff: 201, cls: 'new', source: '紹介', sourceId: 3, consumed: 3000, amount: 3000, joined: true, method: '現金' }),
      row({ id: Number(`${p}08`), customer: 9004, day: 27, hm: '18:00', staff: 201, status: 'booked' }),
      // サブスクの来店だが SalonOne の消化額が 0円（継続管理の顧客一覧で 月2回プラン のお客様）
      row({ id: Number(`${p}09`), customer: 9005, day: 10, staff: 202, consumed: 0, amount: 0 }),
      // 月の後半の新規の予約（今月これからの新規予約の確認用）: ホットペッパー・Instagram の新規、
      // 5日の予約（ホットペッパー）を当日キャンセルした新規の取り直し（区分は既存）、当日キャンセルの新規（数えない）
      row({ id: Number(`${p}10`), customer: nc(5), day: 20, hm: '11:00', staff: 201, cls: 'new', source: 'ホットペッパー', sourceId: 1, status: 'booked' }),
      row({ id: Number(`${p}11`), customer: nc(6), day: 21, hm: '15:00', staff: 202, cls: 'new', source: 'Instagram', sourceId: 2, status: 'booked' }),
      row({ id: Number(`${p}12`), customer: nc(3), day: 22, hm: '10:30', staff: 202, status: 'booked' }),
      row({ id: Number(`${p}13`), customer: nc(7), day: 23, staff: 201, cls: 'new', source: 'ホットペッパー', sourceId: 1, status: 'cancelled', cancelType: 'same_day' }),
    ];
  }
  if (shopId === 102) {
    const p = `${month.replace('-', '')}`;
    return [
      row({ id: Number(`${p}51`), customer: 9501, day: 2, staff: 203, consumed: 7000, amount: 7000, method: 'PayPay' }),
      row({ id: Number(`${p}52`), customer: 9502, day: 9, staff: 203, consumed: 7000, amount: 7000, method: '現金' }),
    ];
  }
  return [];
}

/**
 * 1日だけの取得（from = to）で返す、その日の予約（施術ツールの「本日のお客様」の確認用）。
 * 中央店（101）: 初回 5件（会計済み・契約あり / 来店中 / 予約 / 当日キャンセル / 無断キャンセル）+ 既存 2件
 *               + サブスクの決済だけの受付 2件（区分がサブスク課金 / メニューが「サブスク決済」だけ。本日のお客様に出さない）
 * 駅前店（102）: 初回 1件
 */
function dayRows(shopId, date) {
  const p = date.replace(/-/g, '').slice(2);
  const row = (o) => ({
    appointment_id: Number(`${p}${o.n}`), shop_id: shopId, customer_id: 80000 + o.n, customer_number: String(5000 + o.n),
    received_at: `${date}T09:00:00+09:00`, reserved_at: `${date}T${o.hm}:00+09:00`, status: o.status || 'booked', cancel_type: o.cancelType || null,
    staff_id: o.staff, staff_name: staffName(o.staff), visit_source_id: null, visit_source_name: o.source || null,
    classification: o.cls || 'existing', is_first_visit: o.cls === 'new' && (o.status === 'completed' || o.status === 'checked_in'),
    joined: !!o.joined, payment_failed: false, plans: o.plans || [],
    amount: o.amount || 0, consumed_amount: o.consumed || 0, payment_method_name: null, payment_splits: [],
    ...(o.menus ? { menus: o.menus } : {}),
    _name: o.name,
  });
  if (shopId === 101) {
    return [
      row({ n: 11, hm: '10:00', staff: 201, cls: 'new', source: 'ホットペッパー', status: 'completed', joined: true, name: '新井 ゆい', amount: 33000, consumed: 3000,
        plans: [{ plan_name: 'Standard 月4回', plan_kind: 'subscription', amount: 28000, total_sessions: null }] }),
      row({ n: 12, hm: '11:30', staff: 202, status: 'completed', name: '常連 一郎', amount: 8000, consumed: 8000 }),
      row({ n: 13, hm: '13:00', staff: 202, cls: 'new', source: 'Instagram', status: 'checked_in', name: '上田 美咲' }),
      row({ n: 14, hm: '15:00', staff: 201, cls: 'new', source: 'ホットペッパー', status: 'cancelled', cancelType: 'same_day', name: '取消 花子' }),
      row({ n: 15, hm: '16:30', staff: 201, name: '継続 二郎' }),
      row({ n: 16, hm: '18:00', staff: 201, cls: 'new', source: '紹介', name: '森 さやか' }),
      row({ n: 17, hm: '19:00', staff: 202, cls: 'new', source: 'ホットペッパー', status: 'cancelled', cancelType: 'no_show', name: '無断 太郎' }),
      // サブスクの決済だけの受付（来店ではない。本日のお客様に出さない）: 区分がサブスク課金 / メニューが「サブスク決済」だけ
      row({ n: 18, hm: '09:00', staff: 201, cls: 'subscription_billing', status: 'completed', amount: 9800, name: '課金 さくら' }),
      row({ n: 19, hm: '09:05', staff: 202, status: 'completed', amount: 9800, menus: [{ id: 90, name: 'サブスク決済' }], name: '決済 ももこ' }),
    ];
  }
  if (shopId === 102) return [row({ n: 51, hm: '12:00', staff: 203, cls: 'new', source: 'ホットペッパー', name: '駅前 はな' })];
  return [];
}

/**
 * 売上サマリ（売上分析）。新規数は受付履歴の「初回来店」の印と同じ数。ほかは受付履歴とわざと違う数字にしてある
 * （SalonOne の売上分析の数字が優先されることの確認用）:
 *   中央店: 失効益 5,000円（20日・佐藤）を含む消化売上 34,000 / 入金 98,000（received_sales。20日の返金 5,000 を引く前の digest_sales は 103,000）
 *           新規数 3 / リピート 3 / 来店 6（10日の 0円の来店を数えていない）/ 購入数 1
 * 項目名は本物と同じく、全体（visit_count・new_visit_count）・日別（visit_count・new_count）・スタッフ別（treatment_count・new_count。
 * リピート数は無い）で違う。日別には決済方法・媒体の内訳が付く
 */
function salesSummary(shopId, month) {
  const d = (day) => `${month}-${String(day).padStart(2, '0')}`;
  const received = (o) => o.received ?? 0;
  const refund = (o) => o.refund ?? 0;
  const money = (o) => ({
    gross_sales: received(o) + refund(o), digest_sales: received(o) + refund(o), received_sales: received(o), consumed_sales: o.consumed ?? 0,
    recovered_sales: 0, cancellation_fee_amount: 0, refund_amount: refund(o), non_sales_refund_amount: 0,
  });
  const total = (o) => ({
    ...money(o), new_visit_count: o.newCount ?? 0, repeat_visit_count: o.repeat ?? 0, visit_count: o.visits ?? 0, customer_count: o.customers ?? 0,
    cancel_count: o.cancel ?? 0, no_show_count: 0, product_sales: o.product ?? 0, purchase_count: o.purchase ?? 0,
    purchase_rate: o.newCount ? (o.purchase ?? 0) / o.newCount : 0,
  });
  const METHODS = { 現金: 41, クレジットカード: 43, PayPay: 44 };
  const day = (n, o) => ({
    date: d(n), ...money(o), visit_count: o.visits ?? 0, customer_count: o.visits ?? 0, cancel_count: 0,
    new_count: o.source ? 1 : 0, repeat_count: (o.visits ?? 0) - (o.source ? 1 : 0),
    payment_breakdown: Object.entries(o.paid || {}).map(([name, amount]) => ({ payment_method_id: METHODS[name], name, amount, is_sales: true })),
    media_breakdown: o.source ? [{ visit_source_id: VISIT_SOURCES.find((v) => v.name === o.source).id, name: o.source, count: 1 }] : [],
  });
  const staff = (id, o) => ({
    staff_id: id, staff_name: id ? staffName(id) : '未割当', ...money(o), product_sales: o.product ?? 0,
    treatment_count: o.visits ?? 0, customer_count: o.customers ?? 0, new_count: o.newCount ?? 0, purchase_count: o.purchase ?? 0,
  });
  if (shopId === 101) {
    return {
      ...total({ consumed: 34000, received: 98000, refund: 5000, newCount: 3, repeat: 3, visits: 6, customers: 6, cancel: 1, purchase: 1, product: 2000 }),
      by_day: [
        day(2, { consumed: 8000, received: 8000, visits: 1, paid: { 現金: 8000 } }),
        day(3, { consumed: 3000, received: 53000, visits: 1, source: 'ホットペッパー', paid: { 現金: 3000, クレジットカード: 50000 } }),
        day(4, { consumed: 3000, received: 3000, visits: 1, source: 'Instagram', paid: { 現金: 3000 } }),
        day(6, { consumed: 6000, received: 0, visits: 1 }),
        day(7, { consumed: 6000, received: 36000, visits: 1, paid: { クレジットカード: 36000 } }),
        day(8, { consumed: 3000, received: 3000, visits: 1, source: '紹介', paid: { 現金: 3000 } }),
        day(20, { consumed: 5000, received: -5000, refund: 5000, paid: { クレジットカード: -5000 } }),
      ],
      by_staff: [
        staff(201, { consumed: 25000, received: 94000, refund: 5000, newCount: 2, visits: 4, customers: 4, purchase: 1, product: 2000 }),
        staff(202, { consumed: 9000, received: 3000, newCount: 1, visits: 2, customers: 2 }),
        staff(null, {}),
      ],
    };
  }
  if (shopId === 102) {
    return {
      ...total({ consumed: 14000, received: 14000, repeat: 2, visits: 2, customers: 2 }),
      by_day: [
        day(2, { consumed: 7000, received: 7000, visits: 1, paid: { PayPay: 7000 } }),
        day(9, { consumed: 7000, received: 7000, visits: 1, paid: { 現金: 7000 } }),
      ],
      by_staff: [staff(203, { consumed: 14000, received: 14000, visits: 2, customers: 2 })],
    };
  }
  return { ...total({}), by_day: [], by_staff: [] };
}

// 継続管理（サブスク）。customers: 今のお客様（months: 継続月数。null の 2人は受付履歴に 0円の来店があるお客様）
const RETENTION = {
  101: {
    summary: {
      continuing_count: 40, follow_count: 6, attention_count: 4, churned_count: 30, balance_total: 1200000,
      next_month_subscription_sales: 380000,
      cumulative_by_type: { subscription: { count: 5 } },
      previous_month: { continuing_count: 42, follow_count: 5, attention_count: 3, churned_count: 27, balance_total: 1150000 },
      change_rate: { continuing: -4.8, follow: 20, attention: 33.3, churned: 11.1, balance_total: 4.3 },
      threshold_days: 30,
    },
    customers: [{ id: 10100, months: 2 }, { id: 10101, months: 4 }, { id: 10102, months: 6, switched: true }, { id: 9002, months: null }, { id: 9005, months: null }],
  },
  102: {
    summary: {
      continuing_count: 10, follow_count: 1, attention_count: 1, churned_count: 2, balance_total: 0,
      cumulative_by_type: { subscription: { count: 2 } },
      previous_month: { continuing_count: 12, follow_count: 0, attention_count: 0, churned_count: 2 },
    },
    customers: [{ id: 10200, months: 1 }, { id: 10201, months: 2 }],
  },
};

/**
 * 継続管理の顧客一覧。サブスクは 3ヶ月前の 10日に始めたことにして、本物と同じく
 * 「期間の初日より前から契約が続いていた人」と「期間の中でプランを切り替えた人」だけを返す（3ヶ月前より前の期間は 0人）。
 * 切り替えた人（switched）は契約が 2つあり、行の plan_name は両方が期間に入ると null（本物と同じ）
 */
function retentionCustomers(shopIds, from, to) {
  const month = monthOf(todayJst());
  const start = `${addMonths(month, -3)}-10`;
  const change = `${addMonths(month, -1)}-10`;
  const contract = (shopId, id, n, o) => ({
    series_id: id * 10 + n, shop_id: shopId, billing_day: 10, cycle_days: null, stopped_at: null, is_new: n === 1, switch_kind: null,
    payment_status: 'paid', forecast_amount: o.amount, remaining_sessions: null, ...o, is_current: !o.stopped_at,
  });
  const rows = [];
  for (const shopId of shopIds) {
    for (const c of (RETENTION[shopId] || { customers: [] }).customers) {
      const all = c.switched
        ? [contract(shopId, c.id, 1, { plan_name: '月1回プラン', amount: 7000, started_at: start, stopped_at: change }),
          contract(shopId, c.id, 2, { plan_name: '月2回プラン', amount: 12000, started_at: change, switch_kind: 'upgrade' })]
        : [contract(shopId, c.id, 1, { plan_name: '月2回プラン', amount: 12000, started_at: start })];
      const inPeriod = all.filter((k) => (!k.stopped_at || k.stopped_at >= from) && (k.started_at < from || (k.switch_kind && k.started_at <= to)));
      if (!inPeriod.length) continue;
      rows.push({
        customer_id: c.id, shop_id: shopId, kind: 'subscription', status: 'normal', payment_status: 'paid', plan_name: inPeriod.length === 1 ? inPeriod[0].plan_name : null,
        contract_count: inPeriod.length, subscription_months: c.months, remaining_sessions: null, cumulative_sales: 12000 * (c.months || 0),
        started_at: start, payment_at: `${month}-01`, last_visit_at: `${month}-05`, contracts: inPeriod,
      });
    }
  }
  return rows;
}

const json = (status, body) => ({ status, body });
const error = (status, code, extra = {}) => json(status, { error: { code, error_id: `fake-${code}`, ...extra } });
const meta = (returned, hasMore, next) => ({ returned, has_more: hasMore, next_cursor: hasMore ? next : null, pii_included: false, schema_version: SCHEMA_VERSION, server_time: new Date().toISOString() });

function paginate(rows, url, pageSize) {
  const limit = Math.min(Number(url.searchParams.get('limit') || 200), 1000);
  const size = Math.min(limit, pageSize);
  const offset = Number(Buffer.from(url.searchParams.get('cursor') || '', 'base64').toString() || 0);
  const page = rows.slice(offset, offset + size);
  const more = offset + size < rows.length;
  return json(200, { data: page, meta: meta(page.length, more, Buffer.from(String(offset + size)).toString('base64')) });
}

const requireShop = (url) => {
  const id = Number(url.searchParams.get('shop_id'));
  return SHOPS.some((s) => s.id === id) ? id : null;
};

/**
 * @param {URL} url
 * @param {Object} headers  小文字・大文字どちらのキーでもよい
 * @returns {{ status:number, body:any }}
 */
export function fakeSalonOne(url, headers = {}) {
  const key = headers['x-salonone-api-key'] || headers['X-SalonOne-Api-Key'];
  if (key !== FAKE_KEY && key !== FAKE_PII_KEY) return error(401, 'unauthorized');
  const pii = key === FAKE_PII_KEY;
  if (!url.pathname.startsWith(BASE)) return error(404, 'not_found');
  const path = url.pathname.slice(BASE.length);
  switch (path) {
    case '/meta':
      return json(200, { data: { brand_id: 11, brand_name: "si'se", key_name: '社内分析ダッシュボード', pii_included: false, user_auth_required: false, schema_version: SCHEMA_VERSION } });
    case '/shops':
      return paginate(SHOPS, url, 2);
    case '/staffs':
      return paginate(STAFFS, url, 2);
    case '/visit-sources':
      return paginate(VISIT_SOURCES, url, 2);
    case '/sales/summary': {
      const from = url.searchParams.get('from') || '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) return error(400, 'invalid_request', { fields: ['from'] });
      const shopId = Number(url.searchParams.get('shop_id'));
      if (url.searchParams.has('shop_id') && !SHOPS.some((s) => s.id === shopId)) return error(403, 'forbidden');
      return json(200, { data: salesSummary(shopId, from.slice(0, 7)) });
    }
    case '/marketing/reception-history': {
      const shopId = requireShop(url);
      if (!shopId) return error(422, 'invalid_request', { fields: ['shop_id'] });
      const from = url.searchParams.get('from') || '';
      const to = url.searchParams.get('to') || '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return error(400, 'invalid_request', { fields: ['from', 'to'] });
      const months = new Set([from.slice(0, 7), to.slice(0, 7)]);
      const rows = (from === to ? dayRows(shopId, from) : [...months].flatMap((m) => receptionRows(shopId, m)))
        .filter((r) => r.reserved_at.slice(0, 10) >= from && r.reserved_at.slice(0, 10) <= to)
        // 氏名・予約メモは「個人情報を含める」キーのときだけ（含めないキーでは項目ごと返さない）
        .map(({ _name, ...r }) => (pii ? { ...r, customer_name: _name || `顧客 ${r.customer_id}`, memo: '（予約メモ）' } : r));
      const out = paginate(rows, url, 4);
      out.body.meta.pii_included = pii;
      return out;
    }
    case '/marketing/retention-summary': {
      const shopId = requireShop(url);
      const r = RETENTION[shopId];
      return json(200, { data: r ? r.summary : { continuing_count: 0, follow_count: 0, attention_count: 0, churned_count: 0 } });
    }
    case '/marketing/retention-customers': {
      const from = url.searchParams.get('from') || '';
      const to = url.searchParams.get('to') || '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return error(422, 'invalid_request', { fields: ['from', 'to'] });
      const shopIds = url.searchParams.has('shop_id') ? [requireShop(url)] : SHOPS.map((s) => s.id);
      return paginate(retentionCustomers(shopIds, from, to), url, 1000);
    }
    default:
      return error(404, 'not_found');
  }
}

/** fetch の代わり（テストで globalThis.fetch に差し込む） */
export function fakeFetch(calls = []) {
  return async (input, init = {}) => {
    const url = new URL(String(input));
    calls.push(url);
    const res = fakeSalonOne(url, init.headers || {});
    return new Response(JSON.stringify(res.body), { status: res.status, headers: { 'Content-Type': 'application/json' } });
  };
}

// 単体起動
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const i = process.argv.indexOf('--port');
  const port = i > 0 ? Number(process.argv[i + 1]) : 4100;
  http.createServer((req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const out = fakeSalonOne(url, req.headers);
    console.log(req.method, url.pathname + url.search, out.status);
    res.writeHead(out.status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(out.body));
  }).listen(port, () => console.log(`疑似 SalonOne: http://127.0.0.1:${port}${BASE}（キー: ${FAKE_KEY}）`));
}
