/**
 * 並べ替えの比較（表の見出し・並べ替えの選択 → ui/table.jsx）。
 * 値が無い行（— と出す所）は、どちらの向きでも最後に置く
 * @param {(row:object) => number|string|null} value
 * @param {boolean} desc 大きい順
 */
export function compareBy(value, desc) {
  const empty = (v) => v === null || v === undefined || v === '' || Number.isNaN(v);
  return (a, b) => {
    const x = value(a);
    const y = value(b);
    if (empty(x) || empty(y)) return empty(x) && empty(y) ? 0 : empty(x) ? 1 : -1;
    const d = typeof x === 'string' ? x.localeCompare(y, 'ja') : x - y;
    return desc ? -d : d;
  };
}
