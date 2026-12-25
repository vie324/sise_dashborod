// 画面で使う小さな計算（検索・数字の入力・並べ替え・CSV・目盛り）のテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchesText, monthsFromQuery, normalizeText, searchTerms } from '../src/lib/search.js';
import { digitsOf, groupDigits, niceTicks, pastedCells } from '../src/lib/number.js';
import { compareBy } from '../src/lib/sort.js';
import { toCsv } from '../shared/csv.js';
import { unrecordedLeads } from '../shared/leads.js';

test('検索: 全角・半角、大文字・小文字、ひらがな・カタカナ、空白を区別しない。空白で区切った語はすべて含むものだけ', () => {
  assert.equal(normalizeText('ﾔﾏﾓﾄ　さくら'), 'やまもとさくら');
  assert.equal(normalizeText('ＡＢＣ-１２３'), 'abc123');
  const hit = (q, ...fields) => matchesText(searchTerms(q), fields);
  assert.equal(hit('くりーにんぐ', 'タオルのクリーニング代'), true);
  assert.equal(hit('佐藤美', '佐藤 美咲'), true);
  assert.equal(hit('佐藤　駅前', '佐藤 美咲', '駅前店'), true); // 語ごとに別の項目でもよい
  assert.equal(hit('佐藤 中央', '佐藤 美咲', '駅前店'), false);
  assert.equal(hit('3,300', 3300), true); // 金額はカンマ付きでも
  assert.equal(hit('', 'なんでも'), true);
  assert.equal(hit('null', null, undefined), false);
});

test('すばやい移動: 入力から月を読む', () => {
  const at = (q) => monthsFromQuery(q, '2026-12');
  assert.deepEqual(at('今月'), ['2026-12']);
  assert.deepEqual(at('先月'), ['2026-11']);
  assert.deepEqual(at('１１月'), ['2026-11', '2025-11']); // 近い方から
  assert.deepEqual(at('2025年3月'), ['2025-03']);
  assert.deepEqual(at('26/9'), ['2026-09']);
  assert.deepEqual(at('13月'), []);
  assert.deepEqual(at('2026/13'), []);
  assert.deepEqual(at('佐藤'), []);
});

test('数字の入力: 全角・¥・カンマ・円・万 を読む', () => {
  assert.equal(digitsOf('１２，３４５円'), '12345');
  assert.equal(digitsOf('¥1,200,000'), '1200000');
  assert.equal(digitsOf('120万'), '1200000');
  assert.equal(digitsOf('1.5万'), '15000');
  assert.equal(digitsOf('0050'), '50');
  assert.equal(digitsOf('12.7'), '12'); // 金額は小数点より後ろを捨てる
  assert.equal(digitsOf('12.75%', { decimal: true }), '12.75');
  assert.equal(digitsOf('.5', { decimal: true }), '0.5');
  assert.equal(digitsOf('abc'), '');
  assert.equal(digitsOf(null), '');
  assert.equal(groupDigits('1234567'), '1,234,567');
  assert.equal(groupDigits('1234.5678'), '1,234.5678');
  assert.equal(groupDigits(''), '');
});

test('表計算ソフトからの貼り付け: 2つ以上の値がある時だけ、行と列に分ける', () => {
  assert.deepEqual(pastedCells('100\t200\r\n300\t400\r\n'), [['100', '200'], ['300', '400']]);
  assert.deepEqual(pastedCells('100\n200'), [['100'], ['200']]);
  assert.equal(pastedCells('1,200'), null);
  assert.equal(pastedCells('1,200\n'), null); // 1つのセルをコピーした時に付く改行
});

test('並べ替え: 値が無い行は、どちらの向きでも最後', () => {
  const rows = [{ v: 3 }, { v: null }, { v: 0 }, { v: 10 }, {}];
  const sorted = (desc) => [...rows].sort(compareBy((r) => r.v, desc)).map((r) => r.v);
  assert.deepEqual(sorted(true), [10, 3, 0, null, undefined]);
  assert.deepEqual(sorted(false), [0, 3, 10, null, undefined]);
  assert.deepEqual([{ n: 'さとう' }, { n: 'いとう' }, { n: '' }].sort(compareBy((r) => r.n, false)).map((r) => r.n), ['いとう', 'さとう', '']);
});

test('グラフの目盛り: 0 から始まるきりのいい数。人数・回数で 1 より細かくしない', () => {
  assert.deepEqual(niceTicks(0), [0, 1]);
  assert.deepEqual(niceTicks(3), [0, 1, 2, 3]);
  assert.deepEqual(niceTicks(1000000), [0, 250000, 500000, 750000, 1000000]);
  for (const max of [1, 7, 42, 999, 12345, 8765432]) {
    const t = niceTicks(max);
    assert.ok(t[0] === 0 && t[t.length - 1] >= max && t.length <= 6, `${max}: ${t}`);
    assert.ok(t.every(Number.isInteger), `${max}: ${t}`);
  }
});

test('CSV: Excel で開ける BOM と CRLF。数式として読まれる文字列は無害にし、数字はそのまま', () => {
  const csv = toCsv([['日付', '摘要', '金額'], ['2026-12-01', '=1+1', -500], ['2026-12-02', 'タオル, "大"\n2枚', null]]);
  assert.equal(csv, '\uFEFF日付,摘要,金額\r\n2026-12-01,\'=1+1,-500\r\n2026-12-02,"タオル, ""大""\n2枚",\r\n');
});

test('新規台帳の未記録: 1件も記録していない店舗（使っていない店舗）は数えない', () => {
  const months = [
    { month: '2026-11', stores: [{ storeId: 'a', total: 5, unrecorded: 0 }, { storeId: 'b', total: 4, unrecorded: 4 }] },
    { month: '2026-12', stores: [{ storeId: 'a', total: 3, unrecorded: 3 }, { storeId: 'b', total: 2, unrecorded: 2 }] },
  ];
  // a は先月使っているので、今月の 3名も数える。b はどちらの月も記録が無いので数えない
  assert.deepEqual(unrecordedLeads(months), [
    { month: '2026-11', stores: [], count: 0 },
    { month: '2026-12', stores: [{ storeId: 'a', count: 3 }], count: 3 },
  ]);
});
