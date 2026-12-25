// SalonOne 分析API クライアントのテスト（疑似 SalonOne を fetch に差し込む）
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { fakeFetch, FAKE_KEY } from '../scripts/dev/salonone-fake.mjs';
import {
  salonOneConfig, fetchShops, fetchStaff, fetchReceptions, fetchRetentionCustomers, fetchObject, probe, SalonOneError,
  cleanApiKey, apiKeyHint, receptionValues,
} from '../api/_lib/salonone/client.js';
import { todayJst, monthOf, addMonths, monthRange } from '../shared/dates.js';

const BASE = 'http://fake.salonone.test/api/analytics/v1';
let calls;

beforeEach(() => {
  calls = [];
  process.env.SALONONE_API_KEY = FAKE_KEY;
  process.env.SALONONE_API_BASE_URL = BASE;
  delete process.env.SALONONE_API_ENDPOINTS;
  globalThis.fetch = fakeFetch(calls);
});

test('ベースURL: 既定・ドメインだけの指定・上書き', () => {
  delete process.env.SALONONE_API_BASE_URL;
  assert.equal(salonOneConfig().baseUrl, 'https://salonone.net/api/analytics/v1');
  process.env.SALONONE_API_BASE_URL = 'https://salonone.net/';
  assert.equal(salonOneConfig().baseUrl, 'https://salonone.net/api/analytics/v1');
  process.env.SALONONE_API_BASE_URL = 'https://staging.salonone.net/api/analytics/v1/';
  assert.equal(salonOneConfig().baseUrl, 'https://staging.salonone.net/api/analytics/v1');
  process.env.SALONONE_API_ENDPOINTS = '{"receptions":"/marketing/reception-history2","unknown":"/x"}';
  assert.equal(salonOneConfig().endpoints.receptions, '/marketing/reception-history2');
  assert.equal(salonOneConfig().endpoints.unknown, undefined);
});

test('キーは X-SalonOne-Api-Key ヘッダで送り、Bearer には入れない', async () => {
  let seen = null;
  globalThis.fetch = async (url, init) => {
    seen = init.headers;
    return new Response(JSON.stringify({ data: { brand_id: 1 } }), { status: 200 });
  };
  await fetchObject(salonOneConfig(), '/meta');
  assert.equal(seen['X-SalonOne-Api-Key'], FAKE_KEY);
  assert.equal(seen.Authorization, undefined);
});

test('明細は next_cursor で最後まで辿る（削除済みの行も返る）', async () => {
  const shops = await fetchShops(salonOneConfig());
  assert.equal(shops.length, 3);
  const pages = calls.filter((u) => u.pathname.endsWith('/shops'));
  assert.equal(pages.length, 2);
  assert.equal(pages[0].searchParams.get('limit'), '1000');
  assert.ok(pages[1].searchParams.get('cursor'));
  assert.equal((await fetchStaff(salonOneConfig())).length, 4);
});

test('受付履歴は店舗ごと・ページを辿って取得する', async () => {
  const rows = await fetchReceptions(salonOneConfig(), { from: '2026-09-01', to: '2026-09-30', shopId: '101' });
  assert.equal(rows.length, 13);
  const pages = calls.filter((u) => u.pathname.endsWith('/marketing/reception-history'));
  assert.equal(pages.length, 4); // 疑似 SalonOne は 1ページ 4件
  assert.equal(pages[0].searchParams.get('shop_id'), '101');
});

test('継続管理の顧客一覧: 店舗を指定しなければ、1回で全店舗の分が返る。期間の初日に契約が続いていた人だけ', async () => {
  const today = todayJst();
  const list = await fetchRetentionCustomers(salonOneConfig(), { from: today, to: today });
  assert.deepEqual([...new Set(list.map((c) => c.shop_id))], [101, 102]);
  const [call] = calls;
  assert.equal(calls.length, 1);
  assert.equal(call.searchParams.has('shop_id'), false);
  assert.equal(call.searchParams.get('plan_kind'), 'subscription');
  assert.equal(call.searchParams.get('limit'), '1000');
  // 疑似 SalonOne のサブスクは 3ヶ月前の 10日に始めた → それより前の期間は、期間が今日まで続いていても 0人
  const before = `${addMonths(monthOf(today), -3)}-01`;
  assert.equal((await fetchRetentionCustomers(salonOneConfig(), { from: before, to: today })).filter((c) => c.contracts.some((k) => k.started_at < before)).length, 0);
});

test('limit を受け付けない一覧は外して取り直す', async () => {
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    calls.push(url);
    if (url.searchParams.has('limit')) return new Response(JSON.stringify({ error: { code: 'invalid_request', fields: ['limit'] } }), { status: 400 });
    return new Response(JSON.stringify({ data: [{ customer_id: 1 }], meta: { has_more: false } }), { status: 200 });
  };
  // ほかのテストに残らないよう、このテストだけのパスにする
  process.env.SALONONE_API_ENDPOINTS = '{"retentionCustomers":"/marketing/no-limit"}';
  const ask = () => fetchRetentionCustomers(salonOneConfig(), { from: '2026-10-01', to: '2026-10-16' });
  assert.equal((await ask()).length, 1);
  assert.deepEqual(calls.map((u) => u.searchParams.has('limit')), [true, false]);
  assert.equal((await ask()).length, 1); // 2回目からは最初から付けない
  assert.deepEqual(calls.map((u) => u.searchParams.has('limit')), [true, false, false]);
});

test('エラーは仕様のコードから日本語の説明にする', async () => {
  process.env.SALONONE_API_KEY = 'wrong-key';
  await assert.rejects(fetchShops(salonOneConfig()), (e) => {
    assert.ok(e instanceof SalonOneError);
    assert.equal(e.status, 401);
    assert.equal(e.code, 'unauthorized');
    assert.match(e.message, /APIキーが無効です/);
    assert.match(e.message, /error_id: fake-unauthorized/);
    return true;
  });
  process.env.SALONONE_API_KEY = FAKE_KEY;
  await assert.rejects(fetchReceptions(salonOneConfig(), { from: '2026-09-01', to: '2026-09-30', shopId: '' }), (e) => {
    assert.equal(e.code, 'invalid_request');
    assert.deepEqual(e.fields, ['shop_id']);
    assert.match(e.message, /項目: shop_id/);
    return true;
  });
});

test('Vercel に貼ったキーの崩れ（空白・改行・引用符・変数名ごと）を直して送る', async () => {
  let seen = null;
  globalThis.fetch = async (url, init) => {
    seen = init.headers['X-SalonOne-Api-Key'];
    return new Response(JSON.stringify({ data: {} }), { status: 200 });
  };
  const KEY = 'so_analytics_pbaeAbCdEf0123456789xyz';
  for (const pasted of [
    ` ${KEY}\n`,
    `"${KEY}"`,
    `「${KEY}」`,
    `SALONONE_API_KEY=${KEY}`,
    `so_analytics_pbaeAbCdEf\n0123456789xyz`, // 折り返したままコピー
    `\uFEFF${KEY}\u200B`,
  ]) {
    process.env.SALONONE_API_KEY = pasted;
    assert.equal(cleanApiKey(pasted), KEY);
    await fetchObject(salonOneConfig(), '/meta');
    assert.equal(seen, KEY, JSON.stringify(pasted));
  }
});

test('設定画面のキーの手がかり: 一覧と同じ先頭だけを返し、切れたキー・別の値を知らせる', () => {
  const ok = apiKeyHint('so_analytics_pbaeAbCdEf0123456789xyz');
  assert.deepEqual(ok, { prefix: 'so_analytics_pbae', length: 36, issues: [] });
  assert.ok(!JSON.stringify(ok).includes('AbCdEf')); // キー全体は返さない
  const cut = apiKeyHint('so_analytics_pbae…');
  assert.equal(cut.issues.length, 1);
  assert.match(cut.issues[0], /途中で切れています/);
  assert.equal(cut.prefix, 'so_analy');
  assert.match(apiKeyHint('abc123').issues[0], /so_analytics_ で始まる/);
  assert.equal(apiKeyHint('abc123').prefix, 'abc123'.slice(0, 8));
  assert.match(apiKeyHint('so_analytics_ｐｂａｅAbCdEf0123456789').issues[0], /全角文字/);
});

test('キーに「…」や全角文字があれば、送る前にわかる説明にする（fetch の ByteString エラーにしない）', async () => {
  let called = false;
  globalThis.fetch = async () => { called = true; return new Response('{}', { status: 200 }); };
  process.env.SALONONE_API_KEY = 'so_analytics_pbae…';
  await assert.rejects(fetchShops(salonOneConfig()), (e) => {
    assert.ok(e instanceof SalonOneError);
    assert.equal(e.code, 'invalid_key');
    assert.match(e.message, /使えない文字/);
    return true;
  });
  assert.equal(called, false);
});

test('error.code の無い 404（ルートが無い）も説明をつける', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ message: 'The route api/analytics/staffs could not be found.' }), { status: 404 });
  await assert.rejects(fetchStaff(salonOneConfig()), (e) => {
    assert.equal(e.code, 'not_found');
    assert.match(e.message, /API の URL が見つかりません/);
    assert.match(e.message, /could not be found/);
    return true;
  });
});

test('429 は 1回だけ待って取り直す', async () => {
  let n = 0;
  globalThis.fetch = async () => {
    n += 1;
    if (n === 1) return new Response(JSON.stringify({ error: { code: 'rate_limited' } }), { status: 429, headers: { 'Retry-After': '0.01' } });
    return new Response(JSON.stringify({ data: [{ id: 1, name: 'A' }], meta: { has_more: false } }), { status: 200 });
  };
  const shops = await fetchShops(salonOneConfig());
  assert.equal(shops.length, 1);
  assert.equal(n, 2);

  n = 0;
  globalThis.fetch = async () => {
    n += 1;
    return new Response(JSON.stringify({ error: { code: 'rate_limited', error_id: 'e1' } }), { status: 429, headers: { 'Retry-After': '0.01' } });
  };
  await assert.rejects(fetchShops(salonOneConfig()), /利用上限/);
  assert.equal(n, 2);
});

test('429 の待ち時間が長い時は、待たずに「上限」として返し、続きの呼び出しも送らない', async () => {
  // ほかのテストに待ち時間を残さないよう、このテストだけのモジュールで確かめる
  const { fetchShops: shops } = await import('../api/_lib/salonone/client.js?case=retry-after');
  const realNow = Date.now;
  const base = realNow();
  Date.now = () => base;
  try {
    let n = 0;
    globalThis.fetch = async () => {
      n += 1;
      return new Response(JSON.stringify({ error: { code: 'rate_limited', error_id: 'e2' } }), { status: 429, headers: { 'Retry-After': '42' } });
    };
    const limited = (e) => { assert.equal(e.code, 'rate_limited'); assert.equal(e.retryAfter, 42); return true; };
    await assert.rejects(shops(salonOneConfig()), limited);
    assert.equal(n, 1);
    await Promise.all(Array.from({ length: 10 }, () => assert.rejects(shops(salonOneConfig()), limited)));
    assert.equal(n, 1);
    // 待ち時間が過ぎたら、また呼び出せる
    Date.now = () => base + 42 * 1000;
    globalThis.fetch = fakeFetch(calls);
    assert.equal((await shops(salonOneConfig())).length, 3);
  } finally {
    Date.now = realNow;
  }
});

test('接続テスト: 各エンドポイントの件数と項目名（値は返さない）', async () => {
  const results = await probe(salonOneConfig(), { from: monthRange(addMonths(monthOf(todayJst()), -1)).from, to: todayJst(), payPerVisitPattern: /月2回/ });
  assert.deepEqual(results.map((r) => r.name), ['meta', 'shops', 'staff', 'visitSources', 'salesSummary', 'receptions', 'retentionSummary', 'retentionCustomers']);
  const sales = results.find((r) => r.name === 'salesSummary');
  assert.ok(sales.sampleKeys.includes('consumed_sales'));
  assert.ok(sales.nested.by_staff.includes('purchase_count'));
  assert.ok(sales.nested.by_day.includes('new_count'));
  assert.ok(sales.nested.by_day.includes('payment_breakdown'), '現金売上に使う決済方法の内訳があるか');
  assert.ok(results.every((r) => r.ok), JSON.stringify(results.filter((r) => !r.ok)));
  const rec = results.find((r) => r.name === 'receptions');
  assert.equal(rec.shopId, 101);
  assert.ok(rec.sampleKeys.includes('consumed_amount'));
  assert.deepEqual(rec.nested.plans, ['plan_name', 'plan_kind', 'amount', 'total_sessions']);
  assert.deepEqual(rec.nested.payment_splits, ['payment_method_name', 'amount']);
  assert.ok(results.find((r) => r.name === 'retentionSummary').nested.previous_month.includes('churned_count'));
  // SalonOne の画面と見比べる人数と、受付履歴の値の扱い（顧客の情報は出さない）
  assert.deepEqual(results.find((r) => r.name === 'retentionSummary').counts, {
    continuing: 40, follow: 6, attention: 4, churned: 30, previousMonth: { continuing: 42, follow: 5, attention: 3, churned: 27 },
  });
  const as = (list, value) => (list.find((v) => v.value === value) || {}).as;
  assert.equal(as(rec.values.status, 'completed'), '会計完了（集計する）');
  assert.equal(as(rec.values.status, 'cancelled'), 'キャンセル');
  assert.equal(as(rec.values.classification, 'new'), '新規（その店舗で最初の予約。新規の数は初回来店の印で数える）');
  assert.match(rec.values.firstVisit[0].as, /新規に数える/);
  assert.equal(as(rec.values.planKind, 'subscription'), 'サブスク（契約）');
  assert.equal(as(rec.values.paymentMethod, '現金'), '現金');
  assert.equal(as(rec.values.paymentMethod, '現金 / クレジットカード'), '分割決済（内訳の現金の分だけ）');
  assert.equal(as(rec.values.paymentMethod, 'クレジットカード'), '現金以外');
  assert.equal(as(rec.values.menu, '初回体験 骨格矯正 60分'), '施術のメニュー');
  assert.ok(!JSON.stringify(rec).includes('customer_name'));
  // 継続管理の顧客一覧: 状態・プラン名と、会員数での扱い（都度払いのキーワードに当たるか）
  const cust = results.find((r) => r.name === 'retentionCustomers');
  assert.deepEqual(cust.values.customerStatus, [{ value: 'normal', as: '離反以外' }]);
  // プラン名は契約の内訳から（切り替えたお客様は行のプラン名が空になる）
  assert.equal(as(cust.values.planName, '月2回プラン'), '都度払い（このプランだけのお客様は会員数・平均継続期間から除く）');
  assert.equal(as(cust.values.planName, '月1回プラン'), '会員数に入れる');
  assert.equal(calls.filter((u) => u.pathname.endsWith('/marketing/retention-customers')).every((u) => !u.searchParams.has('shop_id')), true);
  assert.equal(results[0].info.brand_name, "si'se");
  assert.ok(!JSON.stringify(results).includes('53000')); // 金額などの値は含めない

  process.env.SALONONE_API_KEY = 'wrong-key';
  const bad = await probe(salonOneConfig(), { from: '2026-09-01', to: '2026-09-30' });
  assert.equal(bad[0].ok, false);
  assert.equal(bad[0].status, 401);
  assert.equal(bad[0].code, 'unauthorized');
});

test('1分の上限に達したら、長く待たずに「上限」として返す', async () => {
  process.env.SALONONE_RATE_LIMIT_PER_MINUTE = '1';
  try {
    await assert.rejects(fetchShops(salonOneConfig()), (e) => {
      assert.equal(e.code, 'rate_limited');
      assert.match(e.message, /1分ほど待って/);
      assert.ok(e.retryAfter > 20 && e.retryAfter <= 61, `あと何秒で取り直せるか: ${e.retryAfter}`);
      return true;
    });
  } finally {
    delete process.env.SALONONE_RATE_LIMIT_PER_MINUTE;
  }
});

test('接続テスト: サブスク課金・決済の区分と、決済だけのメニューは「来店ではない」と表示する', () => {
  const values = receptionValues([
    { status: 'completed', classification: 'existing', menus: [{ name: '骨格矯正 60分' }] },
    { status: 'completed', classification: 'subscription_billing', plans: [] },
    { status: 'completed', classification: 'existing', menus: [{ name: 'サブスク決済' }] },
  ]);
  const as = (list, value) => (list.find((v) => v.value === value) || {}).as;
  assert.equal(as(values.classification, 'existing'), '既存');
  assert.equal(as(values.classification, 'subscription_billing'), '来店ではない課金（本日のお客様に出さない・施術消化売上に入れない）');
  assert.equal(as(values.menu, '骨格矯正 60分'), '施術のメニュー');
  assert.equal(as(values.menu, 'サブスク決済'), '決済だけのメニュー（これだけの受付は来店ではない）');
  // 初回来店の印（is_first_visit）が無い応答では、区分から新規を判断する
  assert.deepEqual(values.firstVisit.map((v) => v.value), ['印なし']);
  assert.equal(as(receptionValues([{ classification: 'new' }]).classification, 'new'), '新規（初回の判定に使う）');
  assert.equal(receptionValues([{ is_first_visit: true }, { is_first_visit: false }]).firstVisit[0].value, 'is_first_visit（1件）');
});
