// SalonOne の利用上限（1分 60回）に当たった時の動きと、呼び出し回数を抑える仕組み
// （推移の売上サマリの記録・今日の継続指標の記録・ほぼ同時の取り直し）を、疑似 SalonOne と疑似 DB で通しで確かめる。
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createMockClient } from '../scripts/dev/supabase-mock.mjs';
import { fakeFetch, FAKE_KEY } from '../scripts/dev/salonone-fake.mjs';
import { todayJst, monthOf, addMonths } from '../shared/dates.js';

let summary;
let provider;
let salononeHandler;
let dbHandler;
let db;
let calls = [];
const realNow = Date.now;

const CURRENT = monthOf(todayJst());
const PREV = addMonths(CURRENT, -1);
const OLD = addMonths(CURRENT, -2);
const isSales = (u) => u.pathname.endsWith('/sales/summary');
const isReception = (u) => u.pathname.endsWith('/marketing/reception-history');
const isRetention = (u) => u.pathname.includes('/marketing/retention-');
const monthOfCall = (u) => u.searchParams.get('from').slice(0, 7);

before(async () => {
  process.env.SALONONE_API_KEY = FAKE_KEY;
  process.env.SALONONE_API_BASE_URL = 'http://fake.salonone.test/api/analytics/v1';
  process.env.SALONONE_RATE_LIMIT_PER_MINUTE = '100000'; // 上限は下の limited で起こす
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sise-limit-')), 'db.json');
  db = createMockClient(file);
  globalThis.__SISE_SUPABASE_MOCK__ = db;
  await db.from('dash_config').upsert([
    { key: 'salonone.shopMap', value: { 'store-1': '101', 'store-2': '102' } },
    { key: 'salonone.staffMap', value: { 'st-sato': '201', 'st-suzuki': '202', 'st-tanaka': '203' } },
  ], { onConflict: 'key' });
  summary = await import('../api/_lib/salonone/summary.js');
  provider = await import('../api/_lib/salonone/provider.js');
  salononeHandler = (await import('../api/salonone/index.js')).default;
  dbHandler = (await import('../api/db/index.js')).default;
});

/** 前のテストで途中までにした読み込みの残りが終わるのを待つ（次のテストの呼び出しの数に混ざらないように） */
async function quiet() {
  for (let n = -1; n !== calls.length;) {
    n = calls.length;
    await new Promise((r) => setTimeout(r, 40));
  }
}

beforeEach(async () => {
  await quiet();
  calls = [];
  globalThis.fetch = fakeFetch(calls);
  provider.clearSalonOneCache();
  for (const m of [CURRENT, PREV, OLD, addMonths(CURRENT, -3), addMonths(CURRENT, -4)]) await db.from('dash_config').delete().eq('key', provider.SALES_RECORD_PREFIX + m);
  for (const k of [provider.CONSUMPTION_KEY, provider.RETENTION_KEY]) await db.from('dash_config').delete().eq('key', k);
});

after(() => { Date.now = realNow; });

const configOf = async (key) => ((await db.from('dash_config').select('value').eq('key', key).maybeSingle()).data || {}).value;

/** where に当たる呼び出しだけ、SalonOne の利用上限（429）にする */
function limited(base, where) {
  return async (input, init) => {
    const url = new URL(String(input));
    if (!where(url)) return base(input, init);
    calls.push(url);
    return new Response(JSON.stringify({ error: { code: 'rate_limited', error_id: 'lim' } }), { status: 429, headers: { 'Retry-After': '0.01' } });
  };
}

async function call(handler, { method = 'GET', query = {}, headers = {}, body } = {}) {
  const res = { code: 200, body: null, setHeader() {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, end() { return this; } };
  await handler({ method, query, headers, body }, res);
  return res;
}

const isLimit = (e) => { assert.equal(e.code, 'rate_limited'); assert.ok(e.retryAfter > 0); return true; };

test('売上分析が利用上限で取れない時は、受付履歴からの集計で埋めない（SalonOne と違う数字を出さない）。次は続きだけを取る', async () => {
  globalThis.fetch = limited(fakeFetch(calls), (u) => isSales(u) && u.searchParams.get('shop_id') === '102');
  await assert.rejects(summary.buildSummary(null, { month: PREV, storeId: 'all' }), isLimit);
  // 画面には、あと何秒で読み直せるかを返す（src/lib/hooks.js が自動で読み直す）
  const res = await call(salononeHandler, { query: { action: 'summary', month: PREV, storeId: 'all' } });
  assert.equal(res.code, 503);
  assert.equal(res.body.code, 'rate_limited');
  assert.ok(res.body.retryAfter > 0);
  assert.match(res.body.error, /利用上限/);

  calls = [];
  globalThis.fetch = fakeFetch(calls);
  const s = await summary.buildSummary(null, { month: PREV, storeId: 'all' });
  assert.equal(s.store.newCount, 3);
  assert.ok(calls.length > 0);
  assert.ok(calls.every((u) => isSales(u) && u.searchParams.get('shop_id') === '102'), '取れていた分は取り直さない');
});

test('受付履歴・継続管理が利用上限で取れない時も、足りないままの数字を出さない', async () => {
  for (const where of [
    (u) => isReception(u) && u.searchParams.get('shop_id') === '102',
    (u) => u.pathname.endsWith('/marketing/retention-customers'), // 0円の来店のお客様のプラン（施術消化売上）
    (u) => u.pathname.endsWith('/marketing/retention-summary'),
  ]) {
    provider.clearSalonOneCache();
    globalThis.fetch = limited(fakeFetch(calls), where);
    await assert.rejects(summary.buildSummary(null, { month: CURRENT, storeId: 'all' }), isLimit);
  }
  // 表示中の店舗ではない店舗（ヘルプで入った分）でも同じ
  provider.clearSalonOneCache();
  globalThis.fetch = limited(fakeFetch(calls), (u) => isSales(u) && u.searchParams.get('shop_id') === '102');
  await assert.rejects(summary.buildSummary(null, { month: PREV, storeId: 'store-1' }), isLimit);
});

test('「更新」で利用上限に当たっても、前に取った数字があればその時刻つきで出す', async () => {
  await summary.buildSummary(null, { month: CURRENT, storeId: 'all' });
  globalThis.fetch = limited(fakeFetch(calls), () => true);
  const s = await summary.buildSummary(null, { month: CURRENT, storeId: 'all', refresh: true });
  const stale = s.warnings.find((w) => w.code === 'stale');
  assert.ok(stale, JSON.stringify(s.warnings));
  assert.match(stale.message, /時点のデータを表示しています.*利用上限/);
});

test('読み込み中に「更新」を押し、その取り直しが利用上限に当たっても、先に読めた数字を消さない', async () => {
  // 同じものの 2回目からを利用上限にする
  const seen = new Set();
  globalThis.fetch = limited(fakeFetch(calls), (u) => { const k = u.pathname + u.search; const again = seen.has(k); seen.add(k); return again; });
  const [first, again] = await Promise.all([
    summary.buildSummary(null, { month: CURRENT, storeId: 'all' }),
    summary.buildSummary(null, { month: CURRENT, storeId: 'all', refresh: true }),
  ]);
  assert.ok(first.store.depositSales > 0);
  assert.equal(again.store.depositSales, first.store.depositSales);
  assert.match(again.warnings.find((w) => w.code === 'stale').message, /利用上限/);
  // その後に開いた時も、すぐ取りに行かずに同じ数字を出す
  const n = calls.length;
  assert.equal((await summary.buildSummary(null, { month: CURRENT, storeId: 'all' })).store.depositSales, first.store.depositSales);
  assert.equal(calls.length, n);
});

test('推移: 2ヶ月以上前の月の売上サマリは記録して、次からは SalonOne を呼ばない。今日の継続指標も記録を使う', async () => {
  const first = await summary.buildTrend(null, { months: 5, endMonth: CURRENT, storeId: 'all' });
  assert.equal(calls.filter(isSales).length, 10); // 2店舗 × 5ヶ月
  assert.ok(calls.some(isRetention));
  const saved = await configOf(provider.SALES_RECORD_PREFIX + OLD);
  assert.deepEqual(Object.keys(saved.shops), ['101', '102']);
  assert.equal(saved.shops['101'].value.newCount, 3);
  assert.equal(saved.shops['101'].value.daily, null); // 日別は推移で使わない
  assert.equal(await configOf(provider.SALES_RECORD_PREFIX + PREV), undefined); // 前月までは直されることがあるので記録しない

  calls = [];
  globalThis.fetch = fakeFetch(calls);
  provider.clearSalonOneCache();
  const second = await summary.buildTrend(null, { months: 5, endMonth: CURRENT, storeId: 'all' });
  assert.deepEqual([...new Set(calls.filter(isSales).map(monthOfCall))].sort(), [PREV, CURRENT]);
  assert.equal(calls.filter(isRetention).length, 0);
  assert.deepEqual(second.months, first.months);
  assert.deepEqual(second.staff, first.staff);

  // 昨日の継続指標の記録では足りないので、当月の分を取り直す
  const ret = await configOf(provider.RETENTION_KEY);
  ret[CURRENT]['101'].asOf = '2000-01-01';
  await db.from('dash_config').upsert({ key: provider.RETENTION_KEY, value: ret }, { onConflict: 'key' });
  calls = [];
  globalThis.fetch = fakeFetch(calls);
  provider.clearSalonOneCache();
  await summary.buildTrend(null, { months: 5, endMonth: CURRENT, storeId: 'all' });
  assert.deepEqual(calls.filter((u) => u.pathname.endsWith('/marketing/retention-summary')).map((u) => u.searchParams.get('shop_id')), ['101']);
});

test('推移の売上サマリの記録: その月を SalonOne から取り直した時に上書きする。前の形の記録は使わない。/api/db からは読めない', async () => {
  const key = provider.SALES_RECORD_PREFIX + OLD;
  const newCountOf = async () => {
    provider.clearSalonOneCache();
    const t = await summary.buildTrend(null, { months: 3, endMonth: CURRENT, storeId: 'all' });
    return t.months.find((m) => m.month === OLD).newCount;
  };
  assert.equal(await newCountOf(), 3);
  const doc = await configOf(key);
  doc.shops['101'].value.newCount = 90; // SalonOne で後から直された、という代わり
  await db.from('dash_config').upsert({ key, value: doc }, { onConflict: 'key' });
  assert.equal(await newCountOf(), 90);
  provider.clearSalonOneCache();
  assert.equal((await summary.buildSummary(null, { month: OLD, storeId: 'all' })).store.newCount, 3); // その月を開くと SalonOne の数字
  assert.equal((await configOf(key)).shops['101'].value.newCount, 3);
  assert.equal(await newCountOf(), 3);

  await db.from('dash_config').upsert({ key, value: { ...doc, v: 0 } }, { onConflict: 'key' });
  assert.equal(await newCountOf(), 3);

  assert.ok((await call(dbHandler, { query: { table: 'dashConfig', key } })).body.error);
  const all = await call(dbHandler, { query: { table: 'dashConfig' } });
  assert.ok(!Object.keys(all.body.config || {}).some((k) => k.startsWith('incentive.')));
});

test('推移が利用上限に当たっても、取れた月の記録は残り、読み直すたびに先へ進む', async () => {
  globalThis.fetch = limited(fakeFetch(calls), (u) => isSales(u) && [CURRENT, PREV].includes(monthOfCall(u)));
  await assert.rejects(summary.buildTrend(null, { months: 5, endMonth: CURRENT, storeId: 'all' }), isLimit);
  assert.ok(await configOf(provider.SALES_RECORD_PREFIX + OLD));
});

test('ほぼ同時の取り直し: 同じものを 2回取りに行かない（3ヶ月の目標・サマリと推移の「更新」）', async () => {
  // 時計を止めて試す。前のテストで起こした利用上限の待ち時間（0.01秒）が過ぎてから止めないと、いつまでも待ち続ける
  const start = realNow() + 1000;
  Date.now = () => start;
  try {
    await summary.buildSummary(null, { month: CURRENT, storeId: 'all' });
    await summary.buildSummary(null, { month: OLD, storeId: 'all' });
    Date.now = () => start + 90 * 1000;
    calls = [];
    globalThis.fetch = fakeFetch(calls);
    const get = (action, extra) => call(salononeHandler, { query: { action, storeId: 'all', refresh: '1', ...extra } });
    const all = await Promise.all([get('summary', { month: OLD }), get('summary', { month: PREV }), get('summary', { month: CURRENT }), get('trend', { month: CURRENT, months: '3' })]);
    assert.deepEqual(all.map((r) => r.code), [200, 200, 200, 200]);
    const urls = calls.map((u) => u.pathname + u.search);
    assert.ok(calls.some((u) => isSales(u) && monthOfCall(u) === CURRENT), '当月は取り直す');
    assert.deepEqual(urls.filter((u, i) => urls.indexOf(u) !== i), []);
    // 1分以内の推移の「更新」は、サマリで取り直した分をそのまま使う
    Date.now = () => start + 120 * 1000;
    calls = [];
    globalThis.fetch = fakeFetch(calls);
    await get('trend', { month: CURRENT, months: '3' });
    assert.deepEqual(calls.map((u) => u.pathname), []);
    await get('summary', { month: CURRENT });
    assert.ok(calls.some((u) => isSales(u) && monthOfCall(u) === CURRENT), '10秒より前のサマリの「更新」は取り直す');
  } finally {
    Date.now = realNow;
  }
});

test('毎日の記録（Cron）: 過去の月は、記録の無い月・前の計算方法の月を新しい順に、そろったらいちばん前に計算した月を計算し直す', async () => {
  const asOf = `${CURRENT}-15`; // 月の初めの 5日は前月も計算するので、月の途中の日で確かめる
  const pastOf = (r) => r.months.filter((m) => m !== CURRENT);
  const past = Array.from({ length: 12 }, (_, i) => addMonths(CURRENT, -1 - i));
  const rec = (v, at) => ({ shops: { 101: 1 }, staff: { 201: 1 }, at, v });
  const set = (value) => db.from('dash_config').upsert({ key: provider.CONSUMPTION_KEY, value }, { onConflict: 'key' });
  const now = provider.CONSUMPTION_VERSION;

  await set({ [past[0]]: rec(now, '2026-01-01T00:00:00Z'), [past[1]]: rec(1, '2026-01-02T00:00:00Z') });
  assert.deepEqual(pastOf(await summary.snapshotConsumption({ asOf })), [past[1]]); // 前の計算方法の月
  const doc = await configOf(provider.CONSUMPTION_KEY);
  assert.equal(doc[past[1]].v, now);
  assert.deepEqual(doc[past[1]].shops, { 101: 35000, 102: 14000 });
  assert.deepEqual(pastOf(await summary.snapshotConsumption({ asOf })), [past[2]]); // 次は記録の無い月

  await set(Object.fromEntries(past.map((m, i) => [m, rec(now, `2026-01-${String(20 - (i === 4 ? 10 : i % 3)).padStart(2, '0')}T00:00:00Z`)])));
  assert.deepEqual(pastOf(await summary.snapshotConsumption({ asOf })), [past[4]]); // いちばん前に計算した月
  // 月の初めの 5日は、まだ会計が直される前月だけ（1晩に 2ヶ月分まで = 1分の利用上限に収める）
  assert.deepEqual((await summary.snapshotConsumption({ asOf: `${CURRENT}-05` })).months, [CURRENT, PREV]);
});

test('毎日の記録（Cron）: 継続指標の記録で取ったばかりのお客様の一覧を、施術消化売上の計算でもう一度取りに行かない', async () => {
  await provider.snapshotRetention();
  await summary.snapshotConsumption({ asOf: `${CURRENT}-15` });
  const urls = calls.map((u) => u.pathname + u.search);
  assert.ok(calls.some(isRetention) && calls.some(isReception));
  assert.deepEqual(urls.filter((u, i) => urls.indexOf(u) !== i), []);
});
