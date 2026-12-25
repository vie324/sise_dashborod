import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeMonth, computeRetention, combineShops, forecastMonthEnd, findFirstVisits, openFirstVisits } from '../shared/metrics.js';
import { resolveChannel, guessChannel } from '../shared/channels.js';
import { computeStaffIncentive } from '../shared/incentive.js';

const R = (o) => ({ status: 'completed', customerClass: 'existing', consumedAmount: 8000, salesAmount: 0, shopId: 'A', staffId: 's1', ...o });

test('媒体名から経路キーを推定し、明示マッピングを優先する', () => {
  assert.equal(guessChannel('ホットペッパー'), 'hotpepper');
  assert.equal(guessChannel('HPB'), 'hotpepper');
  assert.equal(guessChannel('Meta広告'), 'meta');
  assert.equal(guessChannel('Instagram広告'), 'meta');
  assert.equal(guessChannel('インスタ'), 'instagram');
  assert.equal(guessChannel('ホームページ'), 'homepage');
  assert.equal(guessChannel('HP/SEO'), 'homepage'); // 自社のホームページ（検索からの来店）
  assert.equal(guessChannel('HP'), 'hotpepper'); // 「HP」だけならホットペッパーの略
  assert.equal(guessChannel('ミニモ'), 'minimo');
  assert.equal(guessChannel('Threads'), 'threads');
  assert.equal(guessChannel('ご紹介'), 'referral');
  assert.equal(guessChannel('Googleマップ'), 'other');
  assert.equal(guessChannel('チラシ'), 'other');
  assert.equal(resolveChannel('Googleマップ', { 'Googleマップ': 'homepage' }), 'homepage');
});

test('消化売上・既存顧客売上・施術数は会計確定の来店だけを数える', () => {
  const receptions = [
    R({ id: 1, date: '2026-11-02', customerId: 'c1', consumedAmount: 9000, salesAmount: 18000, paymentMethod: '現金' }),
    R({ id: 2, date: '2026-11-03', customerId: 'c2', consumedAmount: 7500, customerClass: 'new', sourceName: 'ホットペッパー' }),
    R({ id: 3, date: '2026-11-04', customerId: 'c3', status: 'cancelled', consumedAmount: 9999 }),
    R({ id: 4, date: '2026-10-31', customerId: 'c1', consumedAmount: 9999 }), // 前月
    R({ id: 5, date: '2026-11-05', customerId: 'c4', staffId: 's2', consumedAmount: 8000 }),
  ];
  const m = computeMonth({ receptions, contracts: [], month: '2026-11', asOf: '2026-11-30' });
  assert.equal(m.staff.s1.consumedSales, 16500);
  assert.equal(m.staff.s1.existingConsumedSales, 9000);
  assert.equal(m.staff.s1.treatmentCount, 2);
  assert.equal(m.shops.A.consumedSales, 24500);
  assert.equal(m.shops.A.cashSales, 18000);
  assert.equal(m.shops.A.daily.length, 3);
});

test('新規の契約は初回来店月に計上し（生涯基準）、紹介はサブスク（シェアプラン除く）のみ', () => {
  const receptions = [
    R({ date: '2026-11-03', customerId: 'n1', customerClass: 'new', sourceName: 'ホットペッパー' }),
    R({ date: '2026-11-20', customerId: 'n1', customerClass: 'new', sourceName: 'ホットペッパー' }), // 2回目は新規数に数えない
    R({ date: '2026-11-04', customerId: 'n2', customerClass: 'new', sourceName: 'Meta広告' }),
    R({ date: '2026-11-05', customerId: 'n3', customerClass: 'new', sourceName: '紹介', staffId: 's2' }),
    R({ date: '2026-11-06', customerId: 'n4', customerClass: 'new', sourceName: '紹介', referralStaffId: 's3' }),
    R({ date: '2026-11-07', customerId: 'n5', customerClass: 'new', sourceName: '紹介' }),
    R({ date: '2026-11-08', customerId: 'n6', customerClass: 'new', sourceName: 'ホームページ' }),
  ];
  const contracts = [
    { customerId: 'n1', shopId: 'A', type: 'subscription', startDate: '2026-11-20' }, // 2回目の来店で契約
    { customerId: 'n2', shopId: 'A', type: 'ticket', startDate: '2026-12-02' }, // 翌月の契約も初回来店月に計上（SalonOne の購入数と同じ）
    { customerId: 'n3', shopId: 'A', type: 'subscription', startDate: '2026-11-05' },
    { customerId: 'n4', shopId: 'A', type: 'subscription', startDate: '2026-11-06' },
    { customerId: 'n5', shopId: 'A', type: 'subscription', startDate: '2026-11-07', isSharePlan: true },
    { customerId: 'n6', shopId: 'A', type: 'member', startDate: '2026-11-08' }, // プランの種別が無い入会も契約
  ];
  const m = computeMonth({ receptions, contracts, month: '2026-11', asOf: '2026-12-10' });
  assert.equal(m.staff.s1.newVisits.hotpepper, 1);
  assert.equal(m.staff.s1.newContracts.hotpepper, 1);
  assert.equal(m.staff.s1.newContracts.meta, 1);
  assert.equal(m.staff.s1.newContracts.homepage, 1);
  assert.equal(m.shops.A.newVisitTotal, 6);
  assert.equal(m.shops.A.newCount, 6);
  assert.equal(m.shops.A.purchaseCount, 6);
  assert.equal(m.shops.A.repeatCount, 1); // n1 の 2回目
  assert.equal(m.staff.s2.referralSubscriptions, 1);
  assert.equal(m.staff.s3.referralSubscriptions, 1); // 紹介リンクのスタッフに付ける
  assert.equal(m.staff.s1.referralSubscriptions, 0); // n5 はシェアプラン
  assert.equal(m.shops.A.referralSubscriptions, 2);

  // 基準日より後の契約はまだ数えない
  const early = computeMonth({ receptions, contracts, month: '2026-11', asOf: '2026-11-10' });
  assert.equal(early.staff.s1.newContracts.hotpepper, 0);
  assert.equal(early.staff.s1.newContracts.meta, 0);
});

test('最初の予約をキャンセルして後日来店したお客様も新規（その来店の担当・最初の予約の媒体）', () => {
  const receptions = [
    R({ date: '2026-10-28', customerId: 'c1', customerClass: 'new', status: 'cancelled', sourceName: 'ホットペッパー', staffId: 's2' }),
    R({ date: '2026-11-04', customerId: 'c1', customerClass: 'existing', sourceName: '', staffId: 's1', consumedAmount: 3000 }),
    R({ date: '2026-11-10', customerId: 'c1', customerClass: 'existing', staffId: 's1', consumedAmount: 6000 }),
    R({ date: '2026-11-05', customerId: 'c2', customerClass: 'new', status: 'reserved', sourceName: 'Meta広告' }), // 未会計のまま
    R({ date: '2026-11-12', customerId: 'c2', customerClass: 'existing', sourceName: 'Meta広告', consumedAmount: 3000 }),
    R({ date: '2026-11-06', customerId: 'c3', customerClass: 'existing', consumedAmount: 8000 }), // 以前からのお客様
  ];
  const m = computeMonth({ receptions, contracts: [], month: '2026-11', asOf: '2026-11-30' });
  assert.equal(m.staff.s1.newVisits.hotpepper, 1);
  assert.equal(m.staff.s1.newVisits.meta, 1);
  assert.equal(m.shops.A.newCount, 2);
  assert.equal(m.shops.A.repeatCount, 2); // c1 の 2回目・c3
  assert.equal(m.staff.s1.firstVisitConsumed, 6000);
  assert.equal(m.staff.s1.existingConsumedSales, 14000);
  assert.equal(m.staff.s2, undefined); // キャンセルした予約の担当には付けない
});

test('SalonOne の「初回来店」の印がある応答では、印で新規を数える（売上分析の新規数と同じ。会計前の予約も入る）', () => {
  const V = (o) => R({ isFirstVisit: false, ...o });
  const receptions = [
    V({ id: 1, date: '2026-11-03', customerId: 'n1', customerClass: 'new', isFirstVisit: true, sourceName: 'ホットペッパー' }),
    V({ id: 2, date: '2026-11-20', customerId: 'n1', customerClass: 'repeat', sourceName: 'ホットペッパー' }),
    // 会計が済んでいないまま日が過ぎた予約（SalonOne は新規に数える）。翌月の来店は新規ではない
    V({ id: 3, date: '2026-11-05', customerId: 'n2', customerClass: 'new', isFirstVisit: true, status: 'reserved', sourceName: 'Instagram' }),
    V({ id: 4, date: '2026-12-01', customerId: 'n2', customerClass: 'existing', sourceName: 'Instagram' }),
    // 当日キャンセルした新規。SalonOne では新規に数えない（印が残っていても）
    V({ id: 5, date: '2026-11-06', customerId: 'n3', customerClass: 'new', status: 'cancelled', sourceName: 'ホットペッパー' }),
    V({ id: 6, date: '2026-11-06', customerId: 'n4', customerClass: 'new', isFirstVisit: true, status: 'no_show', sourceName: 'ホットペッパー' }),
    // 最初の予約をキャンセルして来店: 印は来店した受付に付く。媒体が無ければ最初の予約の媒体
    V({ id: 7, date: '2026-10-28', customerId: 'n5', customerClass: 'new', status: 'cancelled', sourceName: 'HP/SEO', staffId: 's2' }),
    V({ id: 8, date: '2026-11-12', customerId: 'n5', customerClass: 'existing', isFirstVisit: true, sourceName: '' }),
    // 区分が new でも印の無い来店（別の店舗から来たお客様など）は新規ではない
    V({ id: 9, date: '2026-11-13', customerId: 'n6', customerClass: 'new', sourceName: 'ホットペッパー' }),
    // 来店ではない課金（サブスク課金の行）は入金だけに入れる
    V({ id: 10, date: '2026-11-15', customerId: 'm1', billing: true, consumedAmount: 0, salesAmount: 12000, paymentMethod: 'クレジットカード' }),
  ];
  const contracts = [
    { customerId: 'n1', shopId: 'A', type: 'subscription', startDate: '2026-11-20' },
    { customerId: 'n2', shopId: 'A', type: 'subscription', startDate: '2026-12-01' }, // 初回来店の月（11月）の契約
  ];
  const m = computeMonth({ receptions, contracts, month: '2026-11', asOf: '2026-12-10' });
  const shop = m.shops.A;
  assert.deepEqual([...findFirstVisits(receptions, '2026-11').values()].map((v) => [v.r.id, v.sourceName]).sort((a, b) => a[0] - b[0]), [[1, 'ホットペッパー'], [3, 'Instagram'], [8, 'HP/SEO']]);
  assert.equal(shop.newCount, 3);
  assert.equal(shop.newVisitTotal, 3);
  assert.deepEqual({ hpb: shop.newVisits.hotpepper, insta: shop.newVisits.instagram, home: shop.newVisits.homepage }, { hpb: 1, insta: 1, home: 1 });
  assert.equal(shop.newContractTotal, 2);
  assert.equal(shop.treatmentCount, 4); // 会計完了の来店（1・2・8・9）。課金の行は入れない
  assert.equal(shop.customerCount, 3); // n1・n5・n6
  assert.equal(shop.repeatCount, 2); // 施術数 4 − 会計の済んだ初回 2（会計前の初回は施術数に入っていない）
  assert.equal(shop.depositSales, 12000);
  assert.equal(shop.daily.find((d) => d.date === '2026-11-05').newVisits, 1);
  const s1 = m.staff.s1;
  assert.deepEqual({ news: s1.newCount, repeat: s1.repeatCount, treatments: s1.treatmentCount }, { news: 3, repeat: 2, treatments: 4 });
  // 会計前の新規は翌月の新規にもならない
  assert.equal(computeMonth({ receptions, contracts, month: '2026-12', asOf: '2026-12-10' }).shops.A.newCount, 0);

  // 会計が済んでいないまま日が過ぎた初回の来店（当日の分はこれから会計する）
  assert.deepEqual(openFirstVisits(receptions, { month: '2026-11', before: '2026-11-30' }).map((r) => r.id), [3]);
  assert.deepEqual(openFirstVisits(receptions, { month: '2026-11', before: '2026-11-05' }), []);
  assert.deepEqual(openFirstVisits(receptions, { month: '2026-12', before: '2026-12-31' }), []);
});

test('売上分析の数字（売上サマリ）を使う。施術消化売上は施術 1回分の合計から物販を差し引く（SalonOne の消化売上は参考）', () => {
  const receptions = [
    R({ date: '2026-11-02', customerId: 'c1', consumedAmount: 8000, salesAmount: 8000, cashAmount: 8000 }),
    R({ date: '2026-11-03', customerId: 'n1', customerClass: 'new', sourceName: 'ホットペッパー', consumedAmount: 3000, salesAmount: 3000, cashAmount: 3000 }),
    R({ date: '2026-11-04', customerId: 'c2', staffId: 's2', consumedAmount: 6000 }),
  ];
  const salesSummaries = {
    A: {
      consumedSales: 21000, depositSales: 15000, newCount: 1, repeatCount: 3, treatmentCount: 4, customerCount: 3, purchaseCount: 1, productSales: 1700,
      daily: [
        { date: '2026-11-02', consumedSales: 8000, depositSales: 8000, newCount: 0, treatmentCount: 1 },
        { date: '2026-11-03', consumedSales: 3000, depositSales: 3000, newCount: 1, treatmentCount: 1 },
        { date: '2026-11-04', consumedSales: 6000, depositSales: 0, newCount: 0, treatmentCount: 1 },
        { date: '2026-11-15', consumedSales: 4000, depositSales: 4000, newCount: 0, treatmentCount: 1 }, // 失効益など
      ],
      staff: [
        { staffId: 's1', name: '佐藤', consumedSales: 15000, depositSales: 15000, newCount: 1, repeatCount: 2, treatmentCount: 3, customerCount: 2, purchaseCount: 1, productSales: 1100 },
        { staffId: 's2', name: '鈴木', consumedSales: 6000, depositSales: 0, newCount: 0, repeatCount: 1, treatmentCount: 1, customerCount: 1, purchaseCount: null, productSales: 0 },
        { staffId: 's9', name: '受付履歴に無い人', consumedSales: 1000, depositSales: 0, newCount: 0, repeatCount: 0, treatmentCount: 0, customerCount: 0, purchaseCount: 0 },
      ],
    },
  };
  const m = computeMonth({ receptions, contracts: [], month: '2026-11', asOf: '2026-11-30', salesSummaries });
  const shop = m.shops.A;
  assert.equal(shop.basis, 'salonone');
  // 施術 1回分の合計 17,000 − 物販 1,700。物販は初回来店とそれ以外の比（3,000 : 14,000）で分けて差し引く
  assert.equal(shop.consumedSales, 15300);
  assert.equal(shop.firstVisitConsumed, 2700);
  assert.equal(shop.existingConsumedSales, 12600);
  assert.equal(shop.salonOneConsumedSales, 21000); // SalonOne の売上分析の消化売上（参考）
  assert.equal(shop.productSales, 1700);
  assert.equal(shop.depositSales, 15000);
  assert.equal(shop.newCount, 1);
  assert.equal(shop.repeatCount, 3);
  assert.equal(shop.treatmentCount, 4);
  assert.equal(shop.purchaseCount, 1);
  assert.equal(shop.cashSales, 11000); // 日別に決済方法の内訳が無い売上サマリでは、現金は受付履歴から
  // 日別の施術消化売上は受付履歴の形のまま合計に合わせる（入金・施術数は売上分析の日別）
  assert.deepEqual(shop.daily.map((d) => [d.date, d.consumedSales, d.newVisits, d.cashSales, d.depositSales]), [
    ['2026-11-02', 7200, 0, 8000, 8000], ['2026-11-03', 2700, 1, 3000, 3000], ['2026-11-04', 5400, 0, 0, 0], ['2026-11-15', 0, 0, 0, 4000],
  ]);
  assert.equal(shop.newVisits.hotpepper, 1); // 経路別は受付履歴から

  const sato = m.staff.s1;
  assert.equal(sato.consumedSales, 9900); // 8,000 + 3,000 − 物販 1,100
  assert.equal(sato.firstVisitConsumed, 2700);
  assert.equal(sato.existingConsumedSales, 7200);
  assert.equal(sato.salonOneConsumedSales, 15000);
  assert.equal(sato.purchaseCount, 1);
  assert.deepEqual(sato.daily.map((d) => d.consumedSales), [7200, 2700]);
  assert.equal(m.staff.s2.consumedSales, 6000);
  assert.equal(m.staff.s2.purchaseCount, 0); // 売上分析に無い項目は受付履歴のまま
  // 受付履歴に施術の無い人は 0円（SalonOne の消化売上は参考に残す）
  assert.equal(m.staff.s9.consumedSales, 0);
  assert.equal(m.staff.s9.salonOneConsumedSales, 1000);
  assert.equal(m.staff.s9.name, '受付履歴に無い人');
  assert.equal(m.staff.s9.shopId, 'A');
  const all = combineShops([shop]);
  assert.equal(all.newCount, 1);
  assert.equal(all.salonOneConsumedSales, 21000);
  assert.equal(all.productSales, 1700);

  // その月の受付履歴を取っていない店舗は、物販を差し引かない（施術の合計に入っていないので）
  const other = computeMonth({ receptions: [], contracts: [], month: '2026-11', asOf: '2026-11-30', salesSummaries });
  assert.equal(other.shops.A.consumedSales, 0);
  assert.equal(other.staff.s1.consumedSales, 0);
});

test('現金売上は売上サマリの日別の現金を使う（受付履歴に出てこない現金のキャンセル料も入る）', () => {
  const receptions = [
    R({ date: '2026-11-02', customerId: 'c1', salesAmount: 8000, cashAmount: 8000 }),
    R({ date: '2026-11-08', customerId: 'c2', salesAmount: 5000, cashAmount: 5000 }),
  ];
  const day = (date, cashSales, depositSales) => ({ date, cashSales, depositSales, newCount: 0, treatmentCount: 1 });
  const salesSummaries = { A: { depositSales: 16300, newCount: 0, treatmentCount: 2, daily: [day('2026-11-02', 8000, 8000), day('2026-11-08', 8300, 8300), day('2026-11-09', 0, 0)], staff: null } };
  const shop = computeMonth({ receptions, contracts: [], month: '2026-11', asOf: '2026-11-30', salesSummaries }).shops.A;
  assert.equal(shop.cashSales, 16300);
  assert.deepEqual(shop.daily.map((d) => [d.date, d.cashSales]), [['2026-11-02', 8000], ['2026-11-08', 8300], ['2026-11-09', 0]]);
  assert.equal(combineShops([shop]).cashSales, 16300);
});

test('現金は分割決済の内訳（cashAmount）を優先する', () => {
  const receptions = [
    R({ id: 1, date: '2026-11-02', customerId: 'c1', salesAmount: 53000, cashAmount: 3000, paymentMethod: '現金 / クレジットカード' }),
    R({ id: 2, date: '2026-11-02', customerId: 'c2', salesAmount: 8000, paymentMethod: '現金' }),
    R({ id: 3, date: '2026-11-03', customerId: 'c3', salesAmount: 8000, cashAmount: 0, paymentMethod: 'PayPay' }),
  ];
  const m = computeMonth({ receptions, contracts: [], month: '2026-11', asOf: '2026-11-30' });
  assert.equal(m.shops.A.cashSales, 11000);
  assert.equal(m.shops.A.daily[0].cashSales, 11000);
  assert.equal(m.shops.A.daily[1].cashSales, 0);
});

test('ライブでは継続指標を契約から計算せず、API の値だけを使う', () => {
  const receptions = [R({ date: '2026-11-02', customerId: 'c1' })];
  const contracts = [{ customerId: 'c1', shopId: 'A', type: 'subscription', startDate: '2026-11-02' }];
  const live = computeMonth({ receptions, contracts, month: '2026-11', asOf: '2026-11-30', retentionFromContracts: false });
  assert.equal(live.shops.A.retention, null);
  const withApi = computeMonth({
    receptions, contracts, month: '2026-11', asOf: '2026-11-30', retentionFromContracts: false,
    retentionOverrides: { A: { memberCount: 50, churnRatePct: 6, avgTenureMonths: 4 }, B: { memberCount: 12 } },
  });
  assert.equal(withApi.shops.A.retention.memberCount, 50);
  assert.equal(withApi.shops.A.retention.basis, 'api');
  assert.equal(withApi.shops.B.retention.memberCount, 12); // 受付が無い店舗も継続指標は出す
  assert.equal(combineShops([live.shops.A]).retention.memberCount, null);
});

test('継続指標: 会員数・退会率・平均継続期間', () => {
  const contracts = [
    { customerId: 'a', shopId: 'A', type: 'subscription', startDate: '2026-05-01', endDate: null },
    { customerId: 'b', shopId: 'A', type: 'subscription', startDate: '2026-08-01', endDate: '2026-11-15' }, // 11月退会
    { customerId: 'c', shopId: 'A', type: 'subscription', startDate: '2026-11-10', endDate: null }, // 11月入会
    { customerId: 'd', shopId: 'A', type: 'payPerVisit', startDate: '2026-01-01', endDate: null }, // 都度払いは対象外
    { customerId: 'e', shopId: 'A', type: 'subscription', startDate: '2026-01-01', endDate: '2026-03-01' }, // 過去に退会
  ];
  const r = computeRetention(contracts, 'A', '2026-11', '2026-11-30');
  assert.equal(r.memberCount, 2); // a, c
  assert.equal(r.membersAtStart, 2); // a, b
  assert.equal(r.churnCount, 1); // b
  assert.equal(r.churnRatePct, 50);
  // a: 5/1→11/30 = 213日, b: 8/1→11/15 = 106日, c: 11/10→11/30 = 20日, e: 1/1→3/1 = 59日
  const expected = (213 + 106 + 20 + 59) / 30.4375 / 4;
  assert.ok(Math.abs(r.avgTenureMonths - expected) < 1e-9);
});

test('集計結果からそのままインセンティブを計算できる', () => {
  const receptions = [];
  for (let i = 0; i < 90; i++) {
    receptions.push(R({ date: `2026-11-${String((i % 28) + 1).padStart(2, '0')}`, customerId: `x${i % 30}`, consumedAmount: 8000 }));
  }
  const m = computeMonth({ receptions, contracts: [], month: '2026-11', asOf: '2026-11-30' });
  const inc = computeStaffIncentive(m.staff.s1, null, '2026-11');
  assert.equal(m.staff.s1.consumedSales, 720000);
  assert.equal(inc.items[0].amount, 30000);
  assert.equal(inc.items[0].nextTier.gap, 88000);
  assert.equal(inc.items[0].nextTier.sessions, 11);
});

test('全店舗合算と月末予測', () => {
  const a = { consumedSales: 100, treatmentCount: 2, newVisits: { hotpepper: 1 }, newContracts: {}, daily: [{ date: '2026-11-01', consumedSales: 100 }], retention: { memberCount: 10, membersAtStart: 10, churnCount: 1, avgTenureMonths: 4 } };
  const b = { consumedSales: 50, treatmentCount: 1, newVisits: { hotpepper: 2 }, newContracts: {}, daily: [{ date: '2026-11-01', consumedSales: 50 }], retention: { memberCount: 30, membersAtStart: 30, churnCount: 2, avgTenureMonths: 8 } };
  const c = combineShops([a, b]);
  assert.equal(c.consumedSales, 150);
  assert.equal(c.newVisits.hotpepper, 3);
  assert.equal(c.daily[0].consumedSales, 150);
  assert.equal(c.retention.memberCount, 40);
  assert.equal(c.retention.churnRatePct, 7.5);
  assert.equal(c.retention.avgTenureMonths, 7);
  assert.equal(forecastMonthEnd(300000, 10, 30), 900000);
});

test('系列店での契約: 登録して結びつけたお客様の契約は、契約した店舗の新規契約に数えない（来店は数える）', () => {
  const rec = (o) => R({ date: '2026-11-09', staffId: 's2', shopId: 'B', customerClass: 'new', sourceName: 'ホットペッパー', ...o });
  const receptions = [rec({ customerId: 'c1' }), rec({ customerId: 'c2', sourceName: '紹介' })];
  const contracts = [
    { customerId: 'c1', shopId: 'B', type: 'subscription', startDate: '2026-11-09' },
    { customerId: 'c2', shopId: 'B', type: 'subscription', startDate: '2026-11-09' },
  ];
  const base = computeMonth({ receptions, contracts, month: '2026-11', asOf: '2026-11-30' });
  assert.equal(base.staff.s2.newContracts.hotpepper, 1);
  assert.equal(base.staff.s2.referralSubscriptions, 1);
  const ex = computeMonth({ receptions, contracts, month: '2026-11', asOf: '2026-11-30', excludedContracts: new Set(['B|c1', 'B|c2']) });
  assert.equal(ex.staff.s2.newVisits.hotpepper, 1); // 来店はそのまま
  assert.equal(ex.staff.s2.newContracts.hotpepper, 0);
  assert.equal(ex.staff.s2.referralSubscriptions, 0); // 紹介のサブスクとしても二重に数えない
  assert.equal(ex.shops.B.newContracts.hotpepper, 0);
  // 別の店舗の同じお客様には関係しない
  assert.equal(computeMonth({ receptions, contracts, month: '2026-11', asOf: '2026-11-30', excludedContracts: new Set(['A|c1']) }).staff.s2.newContracts.hotpepper, 1);
});
