// 新規の内訳（媒体別の新規数・契約数・契約率）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBreakdown, contractRatePct, upcomingBreakdown } from '../shared/newBreakdown.js';
import { computeMonth, combineShops, upcomingNewReservations } from '../shared/metrics.js';

const metrics = {
  newVisits: { hotpepper: 8, meta: 2, homepage: 0, minimo: 2, threads: 2, instagram: 8, referral: 0, other: 1 },
  newContracts: { hotpepper: 1, meta: 1, homepage: 0, minimo: 1, threads: 1, instagram: 3, referral: 0, other: 1 },
};

test('媒体ごとの新規数・構成比・契約率（新規の多い順。同数は経路の並び順）', () => {
  const b = newBreakdown(metrics);
  assert.deepEqual(b.media.map((m) => [m.label, m.visits, m.contracts]), [
    ['ホットペッパー', 8, 1],
    ['Instagram', 8, 3],
    ['Meta広告', 2, 1],
    ['Minimo', 2, 1],
    ['Threads', 2, 1],
    ['その他', 1, 1],
    ['ホームページ', 0, 0], // 3経路は 0名でも並べる
  ]);
  assert.equal(b.media.find((m) => m.key === 'referral'), undefined); // 3経路以外の 0名は出さない
  assert.equal(b.media[1].ratePct, 37.5);
  assert.equal(b.media.at(-1).ratePct, null); // 新規 0名の契約率は出さない
  assert.ok(Math.abs(b.media.reduce((s, m) => s + m.share, 0) - 1) < 1e-9);
  assert.equal(b.media[0].share, 8 / 23);
  assert.deepEqual(b.media.filter((m) => m.incentive).map((m) => m.key), ['hotpepper', 'meta', 'homepage']);
  assert.deepEqual({ ...b.total, ratePct: Math.round(b.total.ratePct * 10) / 10 }, { visits: 23, contracts: 8, ratePct: 34.8 });
});

test('3経路の合計（新規契約インセンティブの判定と同じ契約率）', () => {
  const b = newBreakdown(metrics);
  assert.deepEqual(b.threeChannels, { visits: 10, contracts: 2, ratePct: 20, labels: ['ホットペッパー', 'Meta広告', 'ホームページ'] });
});

test('来店経由ごとの数字と、媒体名と違う来店経由の名前', () => {
  const b = newBreakdown(metrics, [
    { name: 'ホットペッパー', channel: 'hotpepper', newVisits: 6, contracts: 1 },
    { name: 'HPB', channel: 'hotpepper', newVisits: 2, contracts: 0 },
    { name: 'Ｉｎｓｔａｇｒａｍ', channel: 'instagram', newVisits: 8, contracts: 3 }, // 全角でも同じ名前
    { name: 'Googleマップ', channel: 'other', newVisits: 1, contracts: 1 },
    { name: 'チラシ', channel: 'other', newVisits: 0, contracts: 0 }, // 新規 0名は出さない
    { name: '（未設定）', channel: 'unknown', newVisits: 2, contracts: 1 }, // 知らない経路はその他
  ]);
  assert.deepEqual(b.media.find((m) => m.key === 'hotpepper').aliases, ['HPB']);
  assert.deepEqual(b.media.find((m) => m.key === 'instagram').aliases, []);
  assert.deepEqual(b.media.find((m) => m.key === 'other').aliases, ['（未設定）', 'Googleマップ']);
  assert.deepEqual(b.sources.map((s) => [s.name, s.channelLabel, s.visits, s.contracts, s.ratePct]), [
    ['Ｉｎｓｔａｇｒａｍ', 'Instagram', 8, 3, 37.5],
    ['ホットペッパー', 'ホットペッパー', 6, 1, (1 / 6) * 100],
    ['HPB', 'ホットペッパー', 2, 0, 0],
    ['（未設定）', 'その他', 2, 1, 50],
    ['Googleマップ', 'その他', 1, 1, 100],
  ]);
});

test('新規が無い月・数字が無いとき', () => {
  for (const m of [undefined, {}, { newVisits: {}, newContracts: {} }]) {
    const b = newBreakdown(m);
    assert.deepEqual(b.total, { visits: 0, contracts: 0, ratePct: null });
    assert.deepEqual(b.media.map((x) => [x.key, x.visits, x.share, x.ratePct]), [['hotpepper', 0, 0, null], ['meta', 0, 0, null], ['homepage', 0, 0, null]]);
    assert.deepEqual(b.sources, []);
  }
  assert.equal(contractRatePct(1, 0), null);
  assert.equal(contractRatePct(3, 4), 75);
});

test('受付履歴からの集計とつながる（経路ごとの合計 = 来店経由の合計。2回目以降の来店での契約も初回の月に数える）', () => {
  const R = (o) => ({ status: 'completed', customerClass: 'new', consumedAmount: 3000, salesAmount: 3000, shopId: 'A', staffId: 's1', ...o });
  const receptions = [
    R({ date: '2026-11-02', customerId: 'n1', sourceName: 'ホットペッパー' }),
    R({ date: '2026-11-03', customerId: 'n2', sourceName: 'HPB' }),
    R({ date: '2026-11-04', customerId: 'n3', sourceName: 'Instagram' }),
    R({ date: '2026-11-05', customerId: 'n4', sourceName: 'Googleマップ' }),
    R({ date: '2026-11-06', customerId: 'n5', sourceName: 'ホットペッパー', shopId: 'B', staffId: 's2' }),
    R({ date: '2026-11-20', customerId: 'n1', customerClass: 'repeat', sourceName: 'ホットペッパー' }),
  ];
  const contracts = [
    { customerId: 'n1', shopId: 'A', type: 'subscription', startDate: '2026-11-20' }, // 2回目の来店で契約
    { customerId: 'n3', shopId: 'A', type: 'ticket', startDate: '2026-11-04' },
    { customerId: 'n5', shopId: 'B', type: 'subscription', startDate: '2026-11-06' },
  ];
  const m = computeMonth({ receptions, contracts, month: '2026-11', asOf: '2026-11-25' });
  const b = newBreakdown(combineShops(Object.values(m.shops)), m.sources);
  assert.deepEqual(b.media.map((x) => [x.key, x.visits, x.contracts]), [
    ['hotpepper', 3, 2], ['instagram', 1, 1], ['other', 1, 0], ['meta', 0, 0], ['homepage', 0, 0],
  ]);
  for (const x of b.media) {
    const fromSources = b.sources.filter((s) => s.channel === x.key);
    assert.equal(fromSources.reduce((s, v) => s + v.visits, 0), x.visits, x.key);
    assert.equal(fromSources.reduce((s, v) => s + v.contracts, 0), x.contracts, x.key);
  }
  assert.deepEqual(b.media[0].aliases, ['HPB']);
  assert.deepEqual(b.total, { visits: 5, contracts: 3, ratePct: 60 });
  assert.deepEqual({ visits: b.threeChannels.visits, contracts: b.threeChannels.contracts }, { visits: 3, contracts: 2 });
});

// ------------------------------------------------------------
// 今月これからの新規予約（予約の状態の受付から。媒体ごとの件数）
// ------------------------------------------------------------
const res = (o) => ({
  shopId: '101', customerId: 'c1', date: '2026-12-20', time: '10:00', status: 'reserved', customerClass: 'new', sourceName: 'ホットペッパー', billing: false, ...o,
});

test('これからの新規予約: 期間内の「予約」の新規だけ・お客様ごとに 1件・キャンセルの取り直しも新規', () => {
  const list = upcomingNewReservations([
    res({ customerId: 'a' }), // 数える
    res({ customerId: 'a', date: '2026-12-27' }), // 同じお客様の 2件目は数えない
    res({ customerId: 'b', customerClass: 'existing' }), // 既存のお客様の予約
    res({ customerId: 'c', status: 'cancelled' }), // キャンセル
    res({ customerId: 'd', date: '2026-12-08' }), // 今日より前（来なかった予約）
    res({ customerId: 'e', date: '2027-01-05' }), // 来月
    res({ customerId: 'f', status: 'completed', date: '2026-12-01' }), res({ customerId: 'f', date: '2026-12-21', customerClass: 'existing' }), // 来店済み
    // 5日の新規の予約（Instagram）を当日キャンセルして取り直した（区分は既存・来店経由なし）→ 新規。媒体は最初の予約から
    res({ customerId: 'g', date: '2026-12-05', status: 'cancelled', sourceName: 'Instagram' }), res({ customerId: 'g', date: '2026-12-22', customerClass: 'existing', sourceName: '' }),
    res({ customerId: 'h', billing: true }), // サブスク課金・決済だけの受付
    res({ customerId: 'i', shopId: '102' }), // 表示中ではない店舗
    res({ customerId: 'j', date: '2026-12-09', time: '18:00', sourceName: '' }), // 今日の予約（来店経由なし）
  ], { from: '2026-12-09', to: '2026-12-31', shopIds: new Set(['101']) });
  assert.deepEqual(list.map((x) => [x.r.customerId, x.r.date, x.sourceName]), [
    ['j', '2026-12-09', ''],
    ['a', '2026-12-20', 'ホットペッパー'],
    ['g', '2026-12-22', 'Instagram'],
  ]);
});

test('これからの新規予約: もう新規に数えたお客様（SalonOne の「初回来店」の印がある。会計前でも）は入れない', () => {
  const V = (o) => res({ isFirstVisit: false, ...o });
  const range = { from: '2026-12-09', to: '2026-12-31', shopIds: null };
  const ids = (list) => upcomingNewReservations(list, range).map((x) => x.r.customerId);
  assert.deepEqual(ids([
    V({ customerId: 'a' }), // これからの新規
    V({ customerId: 'b', date: '2026-12-09', time: '09:00', isFirstVisit: true }), // 今日の、時刻を過ぎた予約（もう新規数に入っている）
    V({ customerId: 'c', date: '2026-12-03', isFirstVisit: true }), V({ customerId: 'c', date: '2026-12-24', customerClass: 'existing' }), // 会計前の初回と、次の予約
  ]), ['a']);
});

test('これからの新規予約の内訳: 媒体ごとの件数（多い順）と 3経路の合計、媒体名と違う来店経由の名前', () => {
  const b = upcomingBreakdown([
    { sourceName: 'ホットペッパー' }, { sourceName: 'HPB' }, { sourceName: 'Instagram' }, { sourceName: 'Googleマップ' }, { sourceName: '' },
  ], { HPB: 'hotpepper' });
  assert.equal(b.total, 5);
  assert.equal(b.threeChannels, 2);
  assert.deepEqual(b.channels.map((c) => [c.key, c.count, c.incentive]), [['hotpepper', 2, true], ['other', 2, false], ['instagram', 1, false]]);
  assert.deepEqual(b.channels[0].sources, [{ name: 'HPB', count: 1 }]);
  assert.deepEqual(b.channels[1].sources, [{ name: 'Googleマップ', count: 1 }]);
  assert.deepEqual(upcomingBreakdown([]), { total: 0, threeChannels: 0, channels: [] });
});
