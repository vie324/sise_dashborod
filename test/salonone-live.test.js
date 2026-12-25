// SalonOne とつないだ状態（ライブ）の集計を、疑似 SalonOne と疑似 DB で通しで確かめる。
// 期待値は scripts/dev/salonone-fake.mjs の売上サマリ・受付履歴（中央店 101 / 駅前店 102）から。
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createMockClient } from '../scripts/dev/supabase-mock.mjs';
import { fakeFetch, FAKE_KEY } from '../scripts/dev/salonone-fake.mjs';
import { todayJst, monthOf, addMonths } from '../shared/dates.js';

let summary;
let provider;
let db;
let calls = [];

const CURRENT = monthOf(todayJst());
const PREV = addMonths(CURRENT, -1);
const SATO = { valid: true, staffId: 'st-sato', role: 'staff', storeIds: ['store-1'], name: '佐藤' };

before(async () => {
  process.env.SALONONE_API_KEY = FAKE_KEY;
  process.env.SALONONE_API_BASE_URL = 'http://fake.salonone.test/api/analytics/v1';
  process.env.SALONONE_RATE_LIMIT_PER_MINUTE = '100000'; // テストは毎回キャッシュを消して取り直すため
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sise-live-')), 'db.json');
  db = createMockClient(file);
  globalThis.__SISE_SUPABASE_MOCK__ = db;
  await db.from('dash_config').upsert([
    { key: 'salonone.shopMap', value: { 'store-1': '101', 'store-2': '102' } },
    { key: 'salonone.staffMap', value: { 'st-sato': '201', 'st-suzuki': '202', 'st-tanaka': '203' } },
  ], { onConflict: 'key' });
  summary = await import('../api/_lib/salonone/summary.js');
  provider = await import('../api/_lib/salonone/provider.js');
});

beforeEach(() => {
  calls = [];
  globalThis.fetch = fakeFetch(calls);
  process.env.SALONONE_API_KEY = FAKE_KEY;
  provider.clearSalonOneCache();
});

test('締まった月: 施術消化売上は施術 1回分の合計 − 物販。入金・施術数・新規数・既存数・契約数は SalonOne の売上分析の数字', async () => {
  const s = await summary.buildSummary(null, { month: PREV, storeId: 'all' });
  assert.equal(s.mode, 'live');
  assert.deepEqual(s.warnings.filter((w) => w.code !== 'retention'), []);
  // 中央店 37,000 − 物販 2,000 + 駅前店 14,000（SalonOne の売上分析の消化売上 48,000 は失効益などを含む別の定義）
  assert.equal(s.store.consumedSales, 49000);
  assert.equal(s.store.salonOneConsumedSales, 48000);
  assert.equal(s.store.newCount, 3);
  assert.equal(s.store.repeatCount, 5);
  assert.equal(s.store.purchaseCount, 1);
  assert.equal(s.store.cashSales, 24000); // 現金は売上分析の日別の決済方法の内訳から

  const central = s.stores.find((x) => x.storeId === 'store-1');
  assert.equal(central.basis, 'salonone');
  assert.equal(central.consumedSales, 35000);
  assert.equal(central.salonOneConsumedSales, 34000);
  assert.equal(central.productSales, 2000);
  assert.equal(central.depositSales, 98000);
  assert.equal(central.treatmentCount, 6);
  assert.equal(central.newCount, 3);
  assert.equal(central.repeatCount, 3);
  assert.equal(central.purchaseCount, 1);
  // 経路別（インセンティブ用）は受付履歴から。合計は売上分析の新規数と同じになる
  assert.equal(central.newVisitTotal, 3);
  assert.equal(central.newContractTotal, 2); // HPB のサブスク + 紹介の入会
  assert.deepEqual(central.contract3ch, { visits: 1, contracts: 1, ratePct: 100 });
  assert.equal(central.retention, null); // 過去の月は保存した継続指標が無ければ出さない
  const day20 = s.store.daily.find((d) => d.date === `${PREV}-20`);
  assert.equal(day20.consumedSales, 0); // 失効益は施術ではない（入金の返金はそのまま）
  assert.equal(day20.depositSales, -5000);
  assert.equal(day20.cashSales, 0); // クレジットカードの返金は現金ではない

  const byName = Object.fromEntries(s.staff.map((r) => [r.name, r]));
  assert.deepEqual(Object.keys(byName).sort(), ['佐藤 美咲', '田中 大輔', '鈴木 健太']); // 退職者は出さない
  const sato = byName['佐藤 美咲'];
  assert.equal(sato.staffId, 'st-sato');
  assert.equal(sato.metrics.consumedSales, 20000); // 施術 22,000 − 物販 2,000
  assert.equal(sato.metrics.salonOneConsumedSales, 25000);
  // 新規 2名の初回来店 6,000 も物販を同じ割合で差し引いてから除く（20,000 − 5,455）
  assert.equal(sato.metrics.existingConsumedSales, 14545);
  assert.equal(sato.metrics.treatmentCount, 4);
  assert.equal(sato.metrics.newCount, 2);
  assert.equal(sato.metrics.repeatCount, 2); // 売上分析のスタッフ別にリピート数は無い → 受付履歴の 施術数 − 会計済みの初回
  assert.equal(sato.metrics.purchaseCount, 1);
  assert.equal(sato.metrics.newVisitTotal, 2);
  assert.equal(sato.metrics.referralSubscriptions, 0); // 紹介は入会のみでサブスクではない
  assert.equal(sato.daily.reduce((a, d) => a + d.consumedSales, 0), 20000); // 日別の合計も物販を差し引いた金額に合わせる
  assert.equal(sato.incentive.items[0].current, 20000);
  // 鈴木: 3,000 + 6,000 + SalonOne の消化額が 0円のサブスクの来店に 月2回プラン の 1回分 6,000
  assert.equal(byName['鈴木 健太'].metrics.consumedSales, 15000);
  assert.equal(byName['鈴木 健太'].daily.find((d) => d.date === `${PREV}-10`).consumedSales, 6000);
  assert.equal(byName['鈴木 健太'].metrics.purchaseCount, 0);
  assert.equal(byName['田中 大輔'].storeId, 'store-2');
});

test('推移: 施術消化売上は月ごとの記録（無い月は SalonOne の売上分析の消化売上）。受付履歴は取らない', async () => {
  await db.from('dash_config').delete().eq('key', provider.CONSUMPTION_KEY);
  const before = await summary.buildTrend(null, { months: 3, endMonth: CURRENT, storeId: 'all' });
  const prev = before.months.find((m) => m.month === PREV);
  assert.equal(prev.consumedSales, 48000); // 記録が無い月は SalonOne の消化売上（定義が違うので印を付ける）
  assert.equal(prev.consumedBasis, 'salonone');
  assert.equal(prev.newCount, 3);
  assert.equal(prev.repeatCount, 5);
  assert.equal(prev.purchaseCount, 1);
  assert.equal(Math.round(prev.contractRatePct * 10) / 10, 33.3);
  assert.equal(before.staff.find((r) => r.name === '佐藤 美咲').values[PREV], 25000);
  assert.ok(!calls.some((u) => u.pathname.endsWith('/marketing/reception-history')));

  // その月を開くと記録が残り、推移も施術消化売上になる
  await summary.buildSummary(null, { month: PREV, storeId: 'all' });
  const saved = await db.from('dash_config').select('value').eq('key', provider.CONSUMPTION_KEY).maybeSingle();
  assert.deepEqual(saved.data.value[PREV].shops, { 101: 35000, 102: 14000 });
  assert.equal(saved.data.value[PREV].staff['201'], 20000);
  provider.clearSalonOneCache();
  calls.length = 0;
  const after = await summary.buildTrend(null, { months: 3, endMonth: CURRENT, storeId: 'all' });
  const prev2 = after.months.find((m) => m.month === PREV);
  assert.equal(prev2.consumedSales, 49000);
  assert.equal(prev2.consumedBasis, 'treatment');
  assert.equal(after.staff.find((r) => r.name === '佐藤 美咲').values[PREV], 20000);
  assert.ok(!calls.some((u) => u.pathname.endsWith('/marketing/reception-history')));
});

test('毎日の記録（Cron）: 当月と記録の無い過去の月を 1つ、全店舗の分を残す', async () => {
  await db.from('dash_config').delete().eq('key', provider.CONSUMPTION_KEY);
  const r = await summary.snapshotConsumption();
  assert.deepEqual(r.failed, []);
  assert.deepEqual(r.months.slice(0, 1), [CURRENT]);
  const saved = (await db.from('dash_config').select('value').eq('key', provider.CONSUMPTION_KEY).maybeSingle()).data.value;
  const backfilled = r.months.find((m) => m !== CURRENT && m !== PREV) || PREV;
  assert.ok(r.months.includes(backfilled));
  assert.deepEqual(saved[backfilled].shops, { 101: 35000, 102: 14000 });
  assert.deepEqual(saved[backfilled].staff, { 201: 20000, 202: 15000, 203: 14000 });
});

test('売上分析を取れないときは受付履歴から集計し、その旨を知らせる', async () => {
  const base = fakeFetch(calls);
  globalThis.fetch = async (input, init) => {
    if (String(input).includes('/sales/summary')) return new Response(JSON.stringify({ error: { code: 'feature_disabled', error_id: 'f1' } }), { status: 403 });
    return base(input, init);
  };
  await db.from('dash_config').delete().eq('key', provider.CONSUMPTION_KEY);
  const s = await summary.buildSummary(null, { month: PREV, storeId: 'store-1' });
  const w = s.warnings.find((x) => x.code === 'salesSummary');
  assert.ok(w, JSON.stringify(s.warnings));
  assert.match(w.message, /機能が無効/);
  assert.equal(s.stores[0].consumedSales, 37000); // 物販売上がわからないので差し引けない
  assert.equal(s.stores[0].newCount, 3);
  // 売上分析が取れない時は記録を残さない
  assert.equal((await db.from('dash_config').select('value').eq('key', provider.CONSUMPTION_KEY).maybeSingle()).data, null);
  const t = await summary.buildTrend(null, { months: 2, endMonth: PREV, storeId: 'store-1' });
  assert.equal(t.months.find((m) => m.month === PREV).consumedSales, 37000);
});

test('当月: 継続管理から会員数・退会率・平均継続期間を出し、月ごとの記録を残す', async () => {
  const s = await summary.buildSummary(null, { month: CURRENT, storeId: 'store-1' });
  const r = s.stores[0].retention;
  assert.equal(r.memberCount, 50);
  assert.equal(r.churnRatePct, 6);
  assert.equal(r.avgTenureMonths, 4);
  assert.equal(r.basis, 'api');
  assert.equal(s.stores[0].retentionIncentive.eligible, true);

  const saved = await db.from('dash_config').select('value').eq('key', provider.RETENTION_KEY).maybeSingle();
  assert.equal(saved.data.value[CURRENT]['101'].memberCount, 50);
  // スタッフのインセンティブ（継続率は所属店舗の条件）のため、店舗を絞っていても全店舗の分を取る
  assert.equal(saved.data.value[CURRENT]['102'].memberCount, 12);
  assert.equal(s.store.retention.memberCount, 50); // 店舗の数字は中央店だけ
});

test('スタッフには自分の行と所属店舗の数字だけを返す（インセンティブの計算には全店舗の実績を使う）', async () => {
  const s = await summary.buildSummary(SATO, { month: PREV, storeId: 'all' });
  assert.equal(s.staff.length, 1);
  assert.equal(s.me.metrics.consumedSales, 20000);
  assert.deepEqual(s.staffInScope.map((r) => r.key), ['201']);
  assert.deepEqual(s.stores.map((r) => r.storeId), ['store-1']);
  assert.equal(s.store.consumedSales, 35000);
  assert.deepEqual(s.sources, []);
  assert.ok(!JSON.stringify(s).includes('田中'), '他店舗のスタッフの名前を返さない');
  await assert.rejects(summary.buildSummary(SATO, { month: PREV, storeId: 'store-2' }), (e) => e.status === 403);
});

/**
 * 佐藤（201・中央店 101 の所属）が駅前店（102）にヘルプで入った月にする:
 * 駅前店の売上分析のスタッフ別に 佐藤 10,000円・1回、受付履歴に 15日の来店 1件を足す。
 */
function withHelperAtStation(base) {
  return async (input, init) => {
    const url = new URL(String(input));
    const res = await base(input, init);
    if (url.searchParams.get('shop_id') !== '102' || !res.ok) return res;
    const body = await res.json();
    if (url.pathname.endsWith('/sales/summary')) {
      const d = body.data;
      d.consumed_sales += 10000;
      for (const k of ['digest_sales', 'received_sales']) d[k] += 10000;
      d.visit_count += 1;
      d.repeat_visit_count += 1;
      d.by_staff.push({ staff_id: 201, staff_name: '佐藤 美咲', consumed_sales: 10000, digest_sales: 10000, received_sales: 10000, product_sales: 0, new_count: 0, customer_count: 1, treatment_count: 1, purchase_count: 0 });
    }
    if (url.pathname.endsWith('/marketing/reception-history') && !url.searchParams.get('cursor')) {
      const month = url.searchParams.get('from').slice(0, 7);
      body.data.push({
        appointment_id: 990001, shop_id: 102, customer_id: 9599, reserved_at: `${month}-15T11:00:00+09:00`, status: 'completed',
        staff_id: 201, staff_name: '佐藤 美咲', classification: 'existing', joined: false, plans: [],
        amount: 10000, consumed_amount: 10000, payment_method_name: 'クレジットカード', payment_splits: [],
      });
    }
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
}

test('他店舗にヘルプで入ったスタッフ: インセンティブは表示中の店舗に関係なく全店舗の実績で計算する', async () => {
  globalThis.fetch = withHelperAtStation(fakeFetch(calls));
  const all = await summary.buildSummary(null, { month: PREV, storeId: 'all' });
  const satoAll = all.staff.find((r) => r.name === '佐藤 美咲');
  assert.equal(satoAll.metrics.consumedSales, 30000); // 中央店 20,000 + 駅前店 10,000
  assert.equal(satoAll.metrics.treatmentCount, 5);
  assert.equal(satoAll.storeId, 'store-1'); // 所属は SalonOne の所属店舗

  provider.clearSalonOneCache();
  const central = await summary.buildSummary(null, { month: PREV, storeId: 'store-1' });
  const satoCentral = central.staff.find((r) => r.name === '佐藤 美咲');
  assert.equal(satoCentral.metrics.consumedSales, 30000); // 中央店だけを見ていても全店舗の合計
  assert.deepEqual(satoCentral.incentive, satoAll.incentive);
  assert.equal(satoCentral.period.total, satoAll.period.total);
  // 売上分析のスタッフ別（表示中の店舗だけの数字）
  assert.equal(central.staffInScope.find((r) => r.name === '佐藤 美咲').metrics.consumedSales, 20000);
  assert.equal(central.store.consumedSales, 35000); // 店舗の数字は中央店だけのまま

  // 駅前店: 佐藤さんは所属ではないのでインセンティブの一覧には出さず、売上分析のスタッフ別には出す
  const station = await summary.buildSummary(null, { month: PREV, storeId: 'store-2' });
  assert.equal(station.staff.find((r) => r.name === '佐藤 美咲'), undefined);
  assert.equal(station.staffInScope.find((r) => r.name === '佐藤 美咲').metrics.consumedSales, 10000);
  assert.equal(station.store.consumedSales, 24000);
  assert.deepEqual(station.sources, []); // 来店経由は表示中の店舗のぶんだけ

  // 本人（スタッフURL・所属は中央店のみ）も同じ金額を見る
  provider.clearSalonOneCache();
  const mine = await summary.buildSummary(SATO, { month: PREV, storeId: 'all' });
  assert.equal(mine.me.metrics.consumedSales, 30000);
  assert.deepEqual(mine.me.incentive, satoAll.incentive);
  assert.deepEqual(mine.staff.map((r) => r.name), ['佐藤 美咲']);
  assert.deepEqual(mine.stores.map((s) => s.storeId), ['store-1']); // 店舗の数字は所属店舗だけ

  // 本人の推移（自己ベスト）も全店舗の実績。店舗の推移は所属店舗だけ
  const trend = await summary.buildTrend(SATO, { months: 2, endMonth: PREV, storeId: 'all' });
  assert.deepEqual(trend.staff.map((r) => [r.key, r.values[PREV]]), [['201', 30000]]);
  assert.equal(trend.months.find((m) => m.month === PREV).consumedSales, 35000);
});

/** 中央店に、1回分の金額が決まらないプラン（新プラン 月3回。購入も SalonOne の 1回分も無い）のお客様の 0円の来店を足す */
function withUnknownPlan(base) {
  return async (input, init) => {
    const url = new URL(String(input));
    const res = await base(input, init);
    // 継続管理の顧客一覧は、店舗を指定せずに全店舗の分をまとめて取る
    const customers = url.pathname.endsWith('/marketing/retention-customers');
    if ((!customers && url.searchParams.get('shop_id') !== '101') || !res.ok) return res;
    const body = await res.json();
    if (url.pathname.endsWith('/marketing/reception-history') && !url.searchParams.get('cursor')) {
      const month = url.searchParams.get('from').slice(0, 7);
      body.data.push({
        appointment_id: 990101, shop_id: 101, customer_id: 9007, reserved_at: `${month}-12T11:00:00+09:00`, status: 'completed',
        staff_id: 202, staff_name: '鈴木 健太', classification: 'existing', joined: false, plans: [],
        amount: 0, consumed_amount: 0, payment_method_name: null, payment_splits: [],
      });
    }
    if (customers) {
      body.data.push({ customer_id: 9007, shop_id: 101, status: 'normal', plan_name: '新プラン 月3回', subscription_months: null, payment_at: '2026-10-01' });
    }
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
}

test('プランの 1回分の金額: 自動で決まった金額・0円の来店に当てた数。決まらないプランは知らせ、設定で入れると付く', async () => {
  globalThis.fetch = withUnknownPlan(fakeFetch(calls));
  const units = await summary.buildPlanUnits(null, { month: PREV });
  const plan = (name) => units.plans.find((p) => p.name === name);
  assert.deepEqual(
    { unit: plan('月2回プラン').unit, source: plan('月2回プラン').source, visits: plan('月2回プラン').visits },
    { unit: 6000, source: 'salonone', visits: 1 },
  );
  assert.deepEqual({ unit: plan('回数券 6回').unit, source: plan('回数券 6回').source }, { unit: 5000, source: 'price' }); // 30,000円 ÷ 6回
  assert.deepEqual({ unit: plan('新プラン 月3回').unit, unknownVisits: plan('新プラン 月3回').unknownVisits }, { unit: null, unknownVisits: 1 });
  assert.equal(units.unknownVisits, 1);
  assert.equal(units.plans[0].name, '新プラン 月3回'); // わからない来店のあるプランを先に
  await assert.rejects(summary.buildPlanUnits(SATO, { month: PREV }), (e) => e.status === 403);

  provider.clearSalonOneCache();
  const s = await summary.buildSummary(null, { month: PREV, storeId: 'all' });
  const w = s.warnings.find((x) => x.code === 'planUnit');
  assert.ok(w, JSON.stringify(s.warnings));
  assert.match(w.message, /新プラン 月3回 \d+件/); // 表示中の月と支給期間の月の分
  assert.equal(s.staff.find((r) => r.name === '鈴木 健太').metrics.consumedSales, 15000); // わからない来店は入らない
  assert.ok(!(await summary.buildSummary(SATO, { month: PREV, storeId: 'all' })).warnings.some((x) => x.code === 'planUnit'), 'スタッフには出さない');

  // 設定で 1回分を入れると、その来店にも付く
  await db.from('dash_config').upsert({ key: provider.PLAN_UNITS_KEY, value: { '新プラン 月3回': 7000 } }, { onConflict: 'key' });
  provider.clearSalonOneCache();
  const fixed = await summary.buildSummary(null, { month: PREV, storeId: 'all' });
  assert.ok(!fixed.warnings.some((x) => x.code === 'planUnit'));
  assert.equal(fixed.staff.find((r) => r.name === '鈴木 健太').metrics.consumedSales, 22000);
  const after = await summary.buildPlanUnits(null, { month: PREV });
  assert.deepEqual({ unit: after.plans.find((p) => p.name === '新プラン 月3回').unit, source: after.plans.find((p) => p.name === '新プラン 月3回').source, setting: after.plans.find((p) => p.name === '新プラン 月3回').setting },
    { unit: 7000, source: 'setting', setting: 7000 });
  await db.from('dash_config').delete().eq('key', provider.PLAN_UNITS_KEY);
});

test('出納帳への取り込み用: 日ごとの現金売上（分割決済は現金の分だけ）', async () => {
  const out = await summary.dailyCashSales(null, { storeId: 'store-1', months: [PREV] });
  assert.equal(out.mode, 'live');
  assert.equal(out.linked, true);
  assert.equal(out.days[`${PREV}-02`], 8000);
  assert.equal(out.days[`${PREV}-03`], 3000);
  assert.equal(out.days[`${PREV}-07`], 0);
  assert.equal(Object.values(out.days).reduce((a, b) => a + b, 0), 17000);
});

test('取り直しに失敗したら前回の値を表示し、その旨を知らせる', async () => {
  await summary.buildSummary(null, { month: CURRENT, storeId: 'store-1' });
  globalThis.fetch = async () => new Response(JSON.stringify({ error: { code: 'internal_error', error_id: 'x1' } }), { status: 500 });
  const s = await summary.buildSummary(null, { month: CURRENT, storeId: 'store-1', refresh: true });
  assert.equal(s.stores[0].retention.memberCount, 50);
  const stale = s.warnings.find((w) => w.code === 'stale');
  assert.ok(stale, JSON.stringify(s.warnings));
  assert.match(stale.message, /時点のデータを表示しています/);
  assert.match(stale.message, /SalonOne 側でエラーが発生しました/);
});

test('キーが無効なら、原因がわかるエラーにする', async () => {
  process.env.SALONONE_API_KEY = 'wrong-key';
  await assert.rejects(summary.buildSummary(null, { month: PREV, storeId: 'all' }), (e) => {
    assert.equal(e.name, 'SalonOneError');
    assert.match(e.message, /APIキーが無効です/);
    return true;
  });
});

test('設定画面のマスタ: 削除済みの店舗・スタッフ・流入元は出さない', async () => {
  const m = await summary.buildMaster(null, {});
  assert.deepEqual(m.shops.map((x) => x.name), ['中央店', '駅前店']);
  assert.deepEqual(m.staff.map((x) => x.name), ['佐藤 美咲', '鈴木 健太', '田中 大輔']);
  assert.deepEqual(m.sources, ['ホットペッパー', 'Instagram', '紹介']);
  assert.equal(m.resolved.storeToShop['store-1'], '101');
});

test('店舗の合算の対応付け: 1つ目の後に足し、ほかの店舗に対応付いた店舗は合算せず重複として知らせる', () => {
  const appCtx = {
    stores: [{ id: 'yamato', name: '大和店' }, { id: 'yokohama', name: '横浜店' }],
    staff: [],
    config: {
      'salonone.shopMap': { yamato: '101', yokohama: '103' },
      [provider.SHOP_MERGE_KEY]: { yamato: ['102', '103', '101', '102'], yokohama: ['102'] },
    },
  };
  const m = provider.buildMapping(appCtx, { mode: 'live', shops: [], staff: [] });
  assert.deepEqual(m.shopsOf('yamato'), ['101', '102']); // 103 は横浜店の 1つ目なので足さない・重なりは 1つ
  assert.deepEqual(m.shopsOf('yokohama'), ['103']); // 102 は先に大和店に足した
  assert.equal(m.shopToStore.get('102'), 'yamato');
  assert.deepEqual(m.duplicateShops.sort(), ['102', '103']);
  assert.equal(m.storeToShop.get('yamato'), '101');
  assert.deepEqual(m.shopsOf('none'), []);
});

test('店舗の合算: 数字・内訳・スタッフ・出納帳・本日のお客様を合わせ、店舗ごとの売上インセンティブ（入金売上）で判定する', async () => {
  // 合算の前（店舗ごと）の現金売上
  const before101 = await summary.dailyCashSales(null, { storeId: 'store-1', months: [PREV] });
  const before102 = await summary.dailyCashSales(null, { storeId: 'store-2', months: [PREV] });
  await db.from('dash_config').upsert([
    { key: 'salonone.shopMap', value: { 'store-1': '101' } },
    { key: provider.SHOP_MERGE_KEY, value: { 'store-1': ['102'] } },
    { key: provider.STORE_SALES_RULES_KEY, value: { 'store-1': { metric: 'depositSales' } } },
  ], { onConflict: 'key' });
  try {
    provider.clearSalonOneCache();
    const s = await summary.buildSummary(null, { month: PREV, storeId: 'store-1' });
    const parts = s.store.parts;
    assert.deepEqual(parts.map((p) => p.shopId), ['101', '102']);
    for (const k of ['consumedSales', 'depositSales', 'treatmentCount', 'newCount', 'purchaseCount']) {
      assert.equal(s.store[k], parts.reduce((a, p) => a + p[k], 0), k);
      assert.equal(s.stores[0][k], s.store[k], k);
    }
    assert.ok(s.store.consumedSales > 0);
    assert.deepEqual(s.stores[0].parts.map((p) => p.name), ['中央店', '駅前店']);
    assert.equal(s.warnings.some((w) => w.code === 'unmappedShop'), false); // 足した店舗は対応付いた店舗として扱う
    // 足した店舗が所属のスタッフも、その店舗のスタッフ
    assert.equal(s.staff.find((r) => r.key === '203').storeId, 'store-1');
    // 売上インセンティブは店舗の設定（入金売上）で判定し、確定の記録にも指標を残す
    const sato = s.staff.find((r) => r.key === '201');
    assert.equal(sato.incentive.items[0].metric, 'depositSales');
    assert.equal(sato.incentive.items[0].label, '入金売上');
    assert.equal(sato.incentive.items[0].current, sato.metrics.depositSales);
    assert.equal(sato.period.months.find((pm) => pm.month === PREV).basis.salesMetric, 'depositSales');
    assert.deepEqual(s.salesRules.map((r) => [r.storeId, r.metric]), [['store-1', 'depositSales']]);
    // 全店舗の合計は 1回だけ数える
    const all = await summary.buildSummary(null, { month: PREV, storeId: 'all' });
    assert.equal(all.store.consumedSales, s.store.consumedSales);
    // 出納帳は 2つの店舗の現金を合わせる（同じレジ）
    const cash = await summary.dailyCashSales(null, { storeId: 'store-1', months: [PREV] });
    const days = new Set([...Object.keys(before101.days), ...Object.keys(before102.days)]);
    for (const d of days) assert.equal(cash.days[d], (before101.days[d] || 0) + (before102.days[d] || 0), d);
    // 本日のお客様は 2つの店舗の予約を合わせ、どちらの店舗かを付ける
    const { buildVisits } = await import('../api/_lib/salonone/visits.js');
    const v = await buildVisits(null, { storeId: 'store-1' });
    assert.equal(v.linked, true);
    assert.ok(v.visits.every((x) => ['中央店', '駅前店'].includes(x.shopName)));
  } finally {
    await db.from('dash_config').upsert({ key: 'salonone.shopMap', value: { 'store-1': '101', 'store-2': '102' } }, { onConflict: 'key' });
    await db.from('dash_config').delete().eq('key', provider.SHOP_MERGE_KEY);
    await db.from('dash_config').delete().eq('key', provider.STORE_SALES_RULES_KEY);
  }
});

test('新規台帳: その月の新規のお客様（媒体・メニュー・SalonOne の購入）と、契約できたか・プラン・理由の記録', async () => {
  const leads = await import('../api/_lib/salonone/leads.js');
  const list = await leads.buildLeads(null, { month: PREV, storeId: 'store-1' });
  assert.equal(list.mode, 'live');
  // 中央店（101）の新規（会計完了）は 3名。当日キャンセルの予約は入れない
  assert.equal(list.rows.length, 3);
  const hpb = list.rows.find((r) => r.sourceName === 'ホットペッパー');
  assert.deepEqual(hpb.menus, ['初回体験 骨格矯正 60分']); // SalonOne が返すメニュー
  assert.equal(hpb.channelLabel, 'ホットペッパー');
  assert.deepEqual(hpb.salonOne.plans.map((p) => p.name), ['月2回プラン']);
  assert.equal(hpb.staffName, '佐藤 美咲');
  assert.equal(hpb.customerName, null); // 個人情報を含めないキーでは顧客番号
  assert.match(hpb.customerNumber, /^K9/);
  assert.equal(hpb.time, '10:00');
  const insta = list.rows.find((r) => r.sourceName === 'Instagram');
  assert.deepEqual(insta.menus, []); // 無い時はダッシュボードのメニューから選ぶ
  assert.equal(list.rows.find((r) => r.sourceName === '紹介').salonOne.joined, true);
  assert.deepEqual(list.planOptions.slice(0, 2).sort(), ['回数券 6回', '月2回プラン']);
  assert.deepEqual({ total: list.counts.total, recorded: list.counts.recorded, salonOne: list.counts.salonOneContracted }, { total: 3, recorded: 0, salonOne: 2 });
  // SalonOne の顧客 ID・店舗 ID は返さない
  assert.ok(!JSON.stringify(list.rows).includes('"customerId"'));

  const base = { month: PREV, storeId: 'store-1' };
  try {
    const saved = await leads.saveLead(null, { ...base, rid: hpb.rid, outcome: 'contracted', plan: '月2回プラン', menu: '初回体験 骨格矯正 60分' }, '佐藤');
    assert.deepEqual({ o: saved.record.outcome, p: saved.record.plan, by: saved.record.updatedBy }, { o: 'contracted', p: '月2回プラン', by: '佐藤' });
    await leads.saveLead(null, { ...base, rid: insta.rid, outcome: 'lost', reason: '  料金が合わない。\r\n家族と相談する  ', plan: '使わない' }, '鈴木');
    // 入力の間違い
    await assert.rejects(leads.saveLead(null, { ...base, rid: insta.rid, outcome: 'lost', reason: ' ' }), (e) => e.status === 400 && /理由/.test(e.message));
    await assert.rejects(leads.saveLead(null, { ...base, rid: insta.rid, outcome: 'contracted' }), (e) => e.status === 400 && /プラン/.test(e.message));
    await assert.rejects(leads.saveLead(null, { ...base, rid: insta.rid, outcome: 'maybe' }), (e) => e.status === 400);
    await assert.rejects(leads.saveLead(null, { ...base, rid: 'no-such', outcome: 'lost', reason: 'x' }), (e) => e.status === 404);
    // 見られない店舗のスタッフは記録できない
    const TANAKA = { valid: true, staffId: 'st-tanaka', role: 'staff', storeIds: ['store-2'], name: '田中' };
    await assert.rejects(leads.saveLead(TANAKA, { ...base, rid: insta.rid, outcome: 'lost', reason: 'x' }), (e) => e.status === 403);
    await assert.rejects(leads.buildLeads(TANAKA, base), (e) => e.status === 403);

    const after = await leads.buildLeads(SATO, base);
    const lost = after.rows.find((r) => r.rid === insta.rid).record;
    assert.deepEqual({ o: lost.outcome, r: lost.reason, p: lost.plan }, { o: 'lost', r: '料金が合わない。\n家族と相談する', p: null });
    assert.deepEqual({ c: after.counts.contracted, l: after.counts.lost, u: after.counts.unrecorded }, { c: 1, l: 1, u: 1 });
    // 記録は newcust.<月>.<店舗ID> にまとめ、ほかの人の記録を消さない
    const doc = (await db.from('dash_config').select('value').eq('key', leads.leadsKeyOf(PREV, 'store-1')).maybeSingle()).data.value;
    assert.equal(Object.keys(doc.records).length, 2);
    // 空にすると消える
    await leads.saveLead(null, { ...base, rid: insta.rid, outcome: '' }, '鈴木');
    assert.equal((await leads.buildLeads(null, base)).rows.find((r) => r.rid === insta.rid).record, null);
  } finally {
    await db.from('dash_config').delete().eq('key', leads.leadsKeyOf(PREV, 'store-1'));
  }
});

test('スタッフの合算の対応付け: 自分自身・合算先になっているスタッフ・2人目の合算先は使わない。対応付けは合算先のスタッフに', () => {
  const appCtx = {
    stores: [], staff: [{ id: 'st-a' }, { id: 'st-b' }],
    config: {
      [provider.STAFF_MERGE_KEY]: { 201: ['203', '201', '202'], 202: ['204'], 205: ['203'] },
      'salonone.staffMap': { 'st-a': '203', 'st-b': '201' },
    },
  };
  const alias = provider.staffAliasOf(appCtx, { mode: 'live' });
  // 202 は合算先なので 201 に合算しない・203 は先に 201 に合算した
  assert.deepEqual(Object.fromEntries(alias), { 203: '201', 204: '202' });
  assert.equal(provider.staffAliasOf(appCtx, { mode: 'demo' }).size, 0);
  const m = provider.buildMapping(appCtx, { mode: 'live', shops: [], staff: [] });
  assert.equal(m.staffToS1.get('st-a'), '201'); // 合算したスタッフに対応付けた人は、合算先のスタッフとして見る
  assert.equal(m.staffOf('203'), '201');
  assert.equal(m.staffOf('201'), '201');
});

/** 駅前店の田中（203）を、中央店の佐藤（201）と同じ名前（全角の空白）にする: 同じ人が 2つの店舗のスタッフとして登録されている */
function withSameName(base) {
  return async (input, init) => {
    const res = await base(input, init);
    if (!new URL(String(input)).pathname.endsWith('/staffs') || !res.ok) return res;
    const body = await res.json();
    for (const s of body.data) if (s.id === 203) s.name = '佐藤　美咲';
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
}

test('同じ名前のスタッフが分かれて登録されている時: 合算した店舗の中なら管理者に知らせ、設定画面に候補を出す。合算すると消える', async () => {
  const noteOf = (s) => (s.warnings.find((w) => w.code === 'splitStaff') || {}).message || '';
  globalThis.fetch = withSameName(fakeFetch(calls));
  try {
    provider.clearSalonOneCache();
    // 別々の店舗（対応付けも別）の同じ名前は、別の人かもしれないので知らせない
    assert.equal(noteOf(await summary.buildSummary(null, { month: PREV, storeId: 'all' })), '');
    await db.from('dash_config').upsert([
      { key: 'salonone.shopMap', value: { 'store-1': '101' } },
      { key: provider.SHOP_MERGE_KEY, value: { 'store-1': ['102'] } },
    ], { onConflict: 'key' });
    assert.match(noteOf(await summary.buildSummary(null, { month: PREV, storeId: 'store-1' })), /佐藤 美咲/);
    assert.equal(noteOf(await summary.buildSummary(SATO, { month: PREV, storeId: 'store-1' })), ''); // 直せるのは管理者・オーナーだけ
    // 合算先の候補は、店舗の対応付けの店舗（中央店）のスタッフ
    assert.deepEqual((await summary.buildMaster(null, {})).resolved.splitStaff, [{ name: '佐藤 美咲', target: '201', aliases: ['203'] }]);

    await db.from('dash_config').upsert({ key: provider.STAFF_MERGE_KEY, value: { 201: ['203'] } }, { onConflict: 'key' });
    assert.equal(noteOf(await summary.buildSummary(null, { month: PREV, storeId: 'store-1' })), '');
    assert.deepEqual((await summary.buildMaster(null, {})).resolved.splitStaff, []);
  } finally {
    globalThis.fetch = fakeFetch(calls);
    await db.from('dash_config').upsert({ key: 'salonone.shopMap', value: { 'store-1': '101', 'store-2': '102' } }, { onConflict: 'key' });
    await db.from('dash_config').delete().eq('key', provider.SHOP_MERGE_KEY);
    await db.from('dash_config').delete().eq('key', provider.STAFF_MERGE_KEY);
    provider.clearSalonOneCache();
  }
});

test('スタッフの合算: 合算したスタッフの実績（売上・施術・インセンティブ）は合算先のスタッフに入り、一覧に出ない', async () => {
  await db.from('dash_config').upsert([
    { key: 'salonone.shopMap', value: { 'store-1': '101' } },
    { key: provider.SHOP_MERGE_KEY, value: { 'store-1': ['102'] } },
  ], { onConflict: 'key' });
  try {
    provider.clearSalonOneCache();
    const before = await summary.buildSummary(null, { month: PREV, storeId: 'store-1' });
    const sato = before.staff.find((r) => r.key === '201');
    const tanaka = before.staff.find((r) => r.key === '203');
    assert.ok(sato && tanaka);

    // 駅前店の田中（203）を、中央店の佐藤（201）に合算する
    await db.from('dash_config').upsert({ key: provider.STAFF_MERGE_KEY, value: { 201: ['203'] } }, { onConflict: 'key' });
    provider.clearSalonOneCache();
    const s = await summary.buildSummary(null, { month: PREV, storeId: 'store-1' });
    assert.equal(s.staff.some((r) => r.key === '203'), false);
    assert.equal(s.staffInScope.some((r) => r.key === '203'), false);
    const merged = s.staff.find((r) => r.key === '201');
    assert.equal(merged.name, '佐藤 美咲');
    for (const k of ['consumedSales', 'depositSales', 'treatmentCount']) {
      assert.equal(merged.metrics[k], sato.metrics[k] + tanaka.metrics[k], k);
    }
    assert.equal(merged.incentive.items[0].current, merged.metrics.consumedSales); // インセンティブも合わせた実績で判定
    // 店舗の数字は変わらない
    assert.equal(s.store.consumedSales, before.store.consumedSales);
    assert.equal(s.store.depositSales, before.store.depositSales);

    // 設定画面: 合算したスタッフも選べるように出し、設定を返す
    const m = await summary.buildMaster(null, {});
    assert.ok(m.staff.some((x) => x.id === '203'));
    assert.deepEqual(m.mapping.staffMerge, { 201: ['203'] });
    assert.deepEqual(m.resolved.staffMerge, { 203: '201' });
    assert.equal(m.resolved.staffToS1['st-tanaka'], '201');

    // 本日のお客様: 合算したスタッフの予約は、合算先のスタッフの名前で出す（駅前店 12:00 の予約は田中）
    const { buildVisits } = await import('../api/_lib/salonone/visits.js');
    const v = await buildVisits(null, { storeId: 'store-1' });
    const noon = v.visits.find((x) => x.time === '12:00');
    assert.equal(noon.staffName, '佐藤 美咲');
  } finally {
    await db.from('dash_config').upsert({ key: 'salonone.shopMap', value: { 'store-1': '101', 'store-2': '102' } }, { onConflict: 'key' });
    await db.from('dash_config').delete().eq('key', provider.SHOP_MERGE_KEY);
    await db.from('dash_config').delete().eq('key', provider.STAFF_MERGE_KEY);
  }
});

test('未契約の理由: タブとメモで記録し、理由ごとの人数と一覧を出す（記録だけから・顧客IDは返さない）', async () => {
  const leads = await import('../api/_lib/salonone/leads.js');
  const { LOST_REASONS } = await import('../shared/leads.js');
  const base = { month: PREV, storeId: 'store-1' };
  const list = await leads.buildLeads(null, base);
  const insta = list.rows.find((r) => r.sourceName === 'Instagram');
  const hpb = list.rows.find((r) => r.sourceName === 'ホットペッパー');
  const intro = list.rows.find((r) => r.sourceName === '紹介');
  try {
    // タブは選択肢にあるものだけ・選択肢の順・重なりなく残す
    const a = await leads.saveLead(null, { ...base, rid: insta.rid, outcome: 'lost', reasons: ['イベント直前', '料金が合わない', '知らない理由', 'イベント直前'] }, '鈴木');
    assert.deepEqual(a.record.reasons, ['料金が合わない', 'イベント直前']);
    assert.equal(a.record.reason, null);
    await leads.saveLead(null, { ...base, rid: intro.rid, outcome: 'lost', reasons: ['旅行中'], reason: '来月の旅行のあとに考える' }, '佐藤');
    await leads.saveLead(null, { ...base, rid: hpb.rid, outcome: 'contracted', plan: '月2回プラン' }, '佐藤');
    // タブもメモも無いと記録できない
    await assert.rejects(leads.saveLead(null, { ...base, rid: insta.rid, outcome: 'lost', reasons: ['知らない理由'] }), (e) => e.status === 400 && /理由/.test(e.message));
    // 新規台帳の一覧にもタブとメモで返す
    const after = await leads.buildLeads(null, base);
    assert.deepEqual(after.rows.find((r) => r.rid === intro.rid).record.reasons, ['旅行中']);

    const r = await leads.buildLeadReasons(null, { month: PREV, months: 1, storeId: 'store-1' });
    assert.deepEqual(r.counts, { recorded: 3, contracted: 1, lost: 2, memoOnly: 0 });
    assert.equal(r.reasons.length, LOST_REASONS.length);
    assert.deepEqual(r.reasons.filter((x) => x.count).map((x) => [x.label, x.count]), [['料金が合わない', 1], ['イベント直前', 1], ['旅行中', 1]]);
    const travel = r.rows.find((x) => x.reasons.includes('旅行中'));
    assert.equal(travel.reason, '来月の旅行のあとに考える');
    assert.equal(travel.staffName, '佐藤 美咲'); // 記録の時に担当・媒体を写して持つ
    assert.equal(travel.sourceName, '紹介');
    assert.match(travel.customerNumber, /^K9/);
    assert.equal(r.rows.find((x) => x.reasons.includes('料金が合わない')).channelLabel, 'Instagram');
    assert.ok(!JSON.stringify(r).includes('customerId'));
    assert.ok(!JSON.stringify(r).includes('|')); // 記録のキー（SalonOne の店舗ID|顧客ID）も返さない

    // 3ヶ月（今月まで）なら前の月の記録も入る。見られる店舗すべて
    const r3 = await leads.buildLeadReasons(null, { month: CURRENT, months: 3, storeId: 'all' });
    assert.equal(r3.monthList.length, 3);
    assert.equal(r3.counts.lost, 2);
    // 見られない店舗のスタッフ: 指定すると 403、すべてでは自分の店舗だけ
    const TANAKA = { valid: true, staffId: 'st-tanaka', role: 'staff', storeIds: ['store-2'], name: '田中' };
    await assert.rejects(leads.buildLeadReasons(TANAKA, { month: PREV, storeId: 'store-1' }), (e) => e.status === 403);
    assert.equal((await leads.buildLeadReasons(TANAKA, { month: PREV, storeId: 'all' })).counts.lost, 0);

    // 前の形の記録（理由の文にタブを「・」でつないでいた）も、タブとメモに分けて数える
    const key = leads.leadsKeyOf(PREV, 'store-1');
    const doc = (await db.from('dash_config').select('value').eq('key', key).maybeSingle()).data.value;
    doc.records['101|old-style'] = { outcome: 'lost', reason: '料金が合わない・家族と相談\n来年また来るかも', receptionId: 'old1', date: `${PREV}-15`, updatedAt: '2026-01-01T00:00:00Z', updatedBy: '鈴木' };
    await db.from('dash_config').upsert({ key, value: doc }, { onConflict: 'key' });
    const r2 = await leads.buildLeadReasons(null, { month: PREV, storeId: 'store-1' });
    const old = r2.rows.find((x) => x.reason === '来年また来るかも');
    assert.deepEqual(old.reasons, ['料金が合わない', '家族と相談']);
    assert.equal(old.staffName, ''); // 写しの無い前の記録は担当・媒体なし
    assert.equal(r2.reasons.find((x) => x.label === '料金が合わない').count, 2);
  } finally {
    await db.from('dash_config').delete().eq('key', leads.leadsKeyOf(PREV, 'store-1'));
  }
});

/**
 * 中央店に、会計が済んでいないまま日が過ぎた新規の予約（14日・ホットペッパー・佐藤）と、来店ではないサブスク課金の行
 * （2日に来店したお客様の、同じ日の自動課金 12,000円）を足す。SalonOne の売上分析では、どちらも来店数に入らず、予約は新規数に入る
 */
function withOpenFirstVisit(base) {
  return async (input, init) => {
    const url = new URL(String(input));
    const res = await base(input, init);
    if (url.searchParams.get('shop_id') !== '101' || !res.ok) return res;
    const body = await res.json();
    if (url.pathname.endsWith('/sales/summary')) {
      const d = body.data;
      d.new_visit_count += 1;
      const day = d.by_day.find((x) => x.date.endsWith('-02'));
      day.payment_breakdown.push({ payment_method_id: 5, name: 'クレジットカード', amount: 12000, is_sales: true });
      const sato = d.by_staff.find((x) => x.staff_id === 201);
      sato.new_count += 1;
      for (const row of [d, day, sato]) for (const k of ['digest_sales', 'received_sales']) row[k] += 12000;
    }
    if (url.pathname.endsWith('/marketing/reception-history') && !url.searchParams.get('cursor')) {
      const month = url.searchParams.get('from').slice(0, 7);
      const row = (o) => ({ shop_id: 101, status: 'completed', staff_id: 201, staff_name: '佐藤 美咲', visit_source_name: null, is_first_visit: false, joined: false, plans: [], amount: 0, consumed_amount: 0, payment_method_name: null, payment_splits: [], ...o });
      body.data.push(
        row({ appointment_id: 990201, customer_id: Number(`97${month.slice(2).replace('-', '')}`), customer_number: 'K9701', reserved_at: `${month}-14T13:00:00+09:00`, status: 'booked', classification: 'new', is_first_visit: true, visit_source_name: 'ホットペッパー' }),
        row({ appointment_id: 990202, customer_id: 9001, reserved_at: `${month}-02T00:00:00+09:00`, classification: 'subscription_billing', amount: 12000, payment_method_name: 'クレジットカード' }),
      );
    }
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
}

test('会計が済んでいない新規の予約: SalonOne と同じく新規に数え、内訳・新規台帳・確定の前の確認で知らせる。サブスク課金の行は来店に数えない', async () => {
  globalThis.fetch = withOpenFirstVisit(fakeFetch(calls));
  const s = await summary.buildSummary(null, { month: PREV, storeId: 'all' });
  const central = s.stores.find((x) => x.storeId === 'store-1');
  assert.equal(central.newCount, 4);
  assert.equal(central.newVisitTotal, 4); // 経路別の内訳も売上分析の新規数と同じ
  assert.equal(central.newVisits.hotpepper, 2);
  assert.deepEqual(central.contract3ch, { visits: 2, contracts: 1, ratePct: 50 });
  assert.equal(s.sources.find((x) => x.name === 'ホットペッパー').newVisits, 2);
  assert.equal(central.treatmentCount, 6);
  assert.equal(central.repeatCount, 3);
  assert.equal(central.depositSales, 110000);
  assert.equal(s.store.cashSales, 24000);
  const sato = s.staff.find((r) => r.name === '佐藤 美咲').metrics;
  assert.deepEqual({ n: sato.newCount, r: sato.repeatCount, t: sato.treatmentCount, v: sato.newVisitTotal }, { n: 3, r: 2, t: 4, v: 3 });
  assert.equal(sato.consumedSales, 20000); // 施術消化売上には影響しない
  const storeName = s.stores.find((x) => x.storeId === 'store-1').name;
  assert.deepEqual(s.openNew.filter((x) => x.month === PREV), [{ month: PREV, storeId: 'store-1', storeName, dates: [`${PREV}-14`] }]);
  assert.deepEqual((await summary.buildSummary(SATO, { month: PREV, storeId: 'all' })).openNew, []); // スタッフ本人には出さない

  const leads = await import('../api/_lib/salonone/leads.js');
  const list = await leads.buildLeads(null, { month: PREV, storeId: 'store-1' });
  assert.equal(list.counts.total, 4);
  assert.equal(list.counts.open, 1);
  assert.deepEqual(list.rows.filter((r) => !r.settled).map((r) => [r.customerNumber, r.date, r.sourceName]), [['K9701', `${PREV}-14`, 'ホットペッパー']]);
});

test('今月これからの新規予約: 当月だけ、今日〜月末の新規の予約を媒体ごとに数える（キャンセルの取り直しも新規）', async () => {
  const realNow = Date.now;
  Date.now = () => Date.parse(`${CURRENT}-10T12:00:00+09:00`);
  try {
    provider.clearSalonOneCache();
    const s = await summary.buildSummary(null, { month: CURRENT, storeId: 'store-1' });
    const u = s.upcomingNew;
    assert.equal(u.from, `${CURRENT}-10`);
    assert.match(u.to, new RegExp(`^${CURRENT}-(28|29|30|31)$`));
    // 20日 ホットペッパー・21日 Instagram・22日 5日の予約（ホットペッパー）をキャンセルした方の取り直し。23日の当日キャンセルは数えない
    assert.equal(u.total, 3);
    assert.deepEqual(u.channels.map((c) => [c.label, c.count]), [['ホットペッパー', 2], ['Instagram', 1]]);
    assert.equal(u.threeChannels, 2);
    // 駅前店（102）には今月これからの新規の予約が無い
    assert.equal((await summary.buildSummary(null, { month: CURRENT, storeId: 'store-2' })).upcomingNew.total, 0);
    // 締まった月には出さない
    assert.equal((await summary.buildSummary(null, { month: PREV, storeId: 'store-1' })).upcomingNew, null);
  } finally {
    Date.now = realNow;
  }
});

test('新規台帳をまとめて記録: 選んだ人だけに同じ結果を付け、ほかの人の記録は変えない', async () => {
  const leads = await import('../api/_lib/salonone/leads.js');
  const base = { month: PREV, storeId: 'store-1' };
  const rows = (await leads.buildLeads(null, base)).rows;
  assert.equal(rows.length, 3);
  const [a, b, c] = rows.map((r) => r.rid);
  const lost = (rid, extra = {}) => ({ rid, outcome: 'lost', reasons: ['旅行中'], ...extra });
  try {
    await leads.saveLead(null, { ...base, rid: a, outcome: 'contracted', plan: '月2回プラン' }, '佐藤');
    // onlyNew: 開いている間にほかの人が記録した a は変えず、変えなかったことを返す
    const r = await leads.saveLeads(null, { ...base, onlyNew: true, items: [lost(a), lost(b, { reason: '来月に再来店' }), { rid: c, outcome: 'contracted', plan: '回数券 6回' }] }, '鈴木');
    assert.deepEqual(r.skipped, [a]);
    assert.deepEqual(r.results.map((x) => [x.rid, x.record.outcome, x.record.updatedBy]), [[b, 'lost', '鈴木'], [c, 'contracted', '鈴木']]);
    let list = await leads.buildLeads(null, base);
    const rec = (rid) => list.rows.find((x) => x.rid === rid).record;
    assert.deepEqual([rec(a).outcome, rec(a).updatedBy], ['contracted', '佐藤']);
    assert.deepEqual([rec(b).reasons, rec(b).reason, rec(c).plan], [['旅行中'], '来月に再来店', '回数券 6回']);
    assert.equal(list.counts.unrecorded, 0);

    // 1人でも入力がおかしければ、だれの分も保存しない
    await assert.rejects(leads.saveLeads(null, { ...base, items: [{ rid: b, outcome: '' }, { rid: c, outcome: 'lost', reasons: [] }] }), (e) => e.status === 400 && /理由/.test(e.message));
    await assert.rejects(leads.saveLeads(null, { ...base, items: [{ rid: b, outcome: '' }, lost('no-such')] }), (e) => e.status === 404);
    list = await leads.buildLeads(null, base);
    assert.equal(rec(b).outcome, 'lost');
    // onlyNew を付けなければ書き換え、outcome が空なら記録を消す
    await leads.saveLeads(null, { ...base, items: [lost(a), { rid: b, outcome: '' }] }, '高橋');
    list = await leads.buildLeads(null, base);
    assert.deepEqual([rec(a).outcome, rec(b), rec(c).outcome], ['lost', null, 'contracted']);

    await assert.rejects(leads.saveLeads(null, { ...base, items: [] }), (e) => e.status === 400);
    await assert.rejects(leads.saveLeads(null, { ...base, storeId: 'all', items: [lost(a)] }), (e) => e.status === 400 && /店舗/.test(e.message));
    await assert.rejects(leads.saveLeads(null, { ...base, items: Array.from({ length: 201 }, () => lost(a)) }), (e) => e.status === 400 && /200名/.test(e.message));
    const TANAKA = { valid: true, staffId: 'st-tanaka', role: 'staff', storeIds: ['store-2'], name: '田中' };
    await assert.rejects(leads.saveLeads(TANAKA, { ...base, items: [lost(a)] }), (e) => e.status === 403);
  } finally {
    await db.from('dash_config').delete().eq('key', leads.leadsKeyOf(PREV, 'store-1'));
  }
});

test('まとめに出す新規台帳の人数: 前の月とこの月の、店舗ごとの新規と未記録（新規台帳と同じ数え方）', async () => {
  const leads = await import('../api/_lib/salonone/leads.js');
  const of = (s, month) => Object.fromEntries(s.leads.find((m) => m.month === month).stores.map((x) => [x.storeId, [x.total, x.unrecorded]]));
  try {
    let s = await summary.buildSummary(null, { month: CURRENT, storeId: 'all' });
    assert.deepEqual(s.leads.map((m) => m.month), [PREV, CURRENT]);
    const before = of(s, PREV);
    const list = await leads.buildLeads(null, { month: PREV, storeId: 'all' });
    for (const id of ['store-1', 'store-2']) {
      const rows = list.rows.filter((r) => r.storeId === id);
      assert.deepEqual(before[id], [rows.length, rows.length], id);
    }
    const first = list.rows.find((r) => r.storeId === 'store-1');
    await leads.saveLead(null, { month: PREV, storeId: 'store-1', rid: first.rid, outcome: 'lost', reasons: ['旅行中'] });
    s = await summary.buildSummary(null, { month: CURRENT, storeId: 'all' });
    assert.deepEqual(of(s, PREV)['store-1'], [before['store-1'][0], before['store-1'][0] - 1]);
    assert.deepEqual(of(s, PREV)['store-2'], before['store-2']);
    // スタッフには所属店舗の人数だけ
    const mine = await summary.buildSummary(SATO, { month: CURRENT, storeId: 'all' });
    assert.deepEqual(mine.leads.map((m) => m.stores.map((x) => x.storeId)), [['store-1'], ['store-1']]);
  } finally {
    await db.from('dash_config').delete().eq('key', leads.leadsKeyOf(PREV, 'store-1'));
  }
});

test('目標を決める時の参考: 店舗の前月の実績と、スタッフの前月の消化・入金', async () => {
  const now = await summary.buildSummary(null, { month: CURRENT, storeId: 'all' });
  const then = await summary.buildSummary(null, { month: PREV, storeId: 'all' });
  for (const st of now.stores) {
    const p = then.stores.find((x) => x.storeId === st.storeId);
    assert.deepEqual([st.prev.consumedSales, st.prev.depositSales, st.prev.newVisits], [p.consumedSales, p.depositSales, p.contract3ch.visits], st.storeId);
    assert.equal(st.prev.contractRatePct, p.contract3ch.ratePct == null ? null : Math.round(p.contract3ch.ratePct * 10) / 10);
  }
  for (const r of now.staff) {
    const p = then.staff.find((x) => x.key === r.key);
    assert.deepEqual([r.prevConsumedSales, r.prevDepositSales], p ? [p.metrics.consumedSales, p.metrics.depositSales] : [0, 0], r.key);
  }
});
