// ============================================================
// 数字の入力（金額・人数）とグラフの目盛りで使う変換（純粋関数）
// ============================================================

/**
 * 入力された文字 → 数字だけの文字列。全角・¥・カンマ・「円」が混ざっていてもよい。'120万' は 1200000
 * @param {{ decimal?: boolean }} [opts] decimal: 小数を残す（率など）。付けない時は小数点より後ろを捨てる
 */
export function digitsOf(text, { decimal = false } = {}) {
  const s = String(text ?? '').normalize('NFKC').replace(/[,，、\s¥\\円名件%]/g, '');
  const man = s.match(/^(\d+(?:\.\d+)?)万(\d*)$/);
  if (man) return String(Math.round(Number(man[1]) * 10000) + Number(man[2] || 0));
  const [whole, ...rest] = s.replace(/[^\d.]/g, '').split('.');
  const head = whole.replace(/^0+(?=\d)/, '');
  return decimal && rest.length ? `${head || '0'}.${rest.join('')}` : head;
}

/** '1234567' → '1,234,567'（小数点より後ろはそのまま） */
export function groupDigits(digits) {
  const [whole, frac] = String(digits ?? '').split('.');
  const head = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return frac === undefined ? head : `${head}.${frac}`;
}

/**
 * 表計算ソフトからの貼り付け → 行と列（1つの値だけの時は null。ふつうの貼り付けとして扱う）
 * '100\t200\n300\t400' → [['100','200'],['300','400']]
 */
export function pastedCells(text) {
  const rows = String(text ?? '').replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n').map((l) => l.split('\t'));
  return rows.length > 1 || rows[0].length > 1 ? rows : null;
}

/** 0 から始まるきりのいい目盛り（人数・回数でも 1 より細かくしない） */
export function niceTicks(maxValue, count = 4) {
  const max = Math.max(1, maxValue);
  const rough = Math.max(1, max / count);
  const pow = 10 ** Math.floor(Math.log10(rough));
  const step = (pow >= 10 ? [1, 2, 2.5, 5, 10] : [1, 2, 5, 10]).map((m) => m * pow).find((s) => s >= rough) || pow * 10;
  const ticks = [];
  for (let v = 0; v <= max + step * 0.0001; v += step) ticks.push(Math.round(v));
  if (ticks[ticks.length - 1] < max) ticks.push(ticks[ticks.length - 1] + step);
  return ticks;
}
