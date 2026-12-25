import { toCsv } from '../../shared/csv.js';

/** 文字列をファイルとして保存する */
export function saveText(text, filename) {
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * 表を CSV で保存する
 * @param {string[]} name ファイル名の部分（_ でつなぐ。使えない文字は - にする）
 * @param {Array<Array<string|number|null>>} rows 1行目は見出し
 */
export function saveCsv(name, rows) {
  saveText(toCsv(rows), `${name.filter(Boolean).join('_').replace(/[\\/:*?"<>|\s]+/g, '-')}.csv`);
}
