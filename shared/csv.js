// ============================================================
// CSV（Excel でそのまま開けるように BOM と CRLF を付ける）
// ============================================================

export const csvCell = (v) => {
  if (v == null) return '';
  let s = String(v);
  // 数式として解釈されないように（=・+・-・@ で始まる文字列）
  if (typeof v === 'string' && /^[=+\-@]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** @param {Array<Array<string|number|null|undefined>>} rows 1行目は見出し */
export const toCsv = (rows) => `\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
