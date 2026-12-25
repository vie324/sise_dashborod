import { addMonths, listMonths } from '../../shared/dates.js';

// ============================================================
// 日本語の絞り込み検索（すばやい移動・新規台帳・出納帳）
// ------------------------------------------------------------
// 全角・半角、大文字・小文字、ひらがな・カタカナ、空白の有無を区別しない。
// 空白で区切った語は、すべて含むものだけに当てる（AND）
// ============================================================

/** 比べる形にする（'ﾔﾏﾓﾄ さくら' → 'やまもとさくら'） */
export function normalizeText(v) {
  return String(v == null ? '' : v)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/[\s,，・･'’"”-]/g, '');
}

/** 入力を語に分ける */
export function searchTerms(query) {
  return String(query == null ? '' : query).normalize('NFKC').split(/\s+/).map(normalizeText).filter(Boolean);
}

/** すべての語が、いずれかの項目に含まれるか */
export function matchesText(terms, fields) {
  if (!terms.length) return true;
  const hay = fields.map(normalizeText);
  return terms.every((t) => hay.some((h) => h.includes(t)));
}

/** '11月' '2026年11月' '26/11' '先月' → 月（読めなければ空） */
export function monthsFromQuery(query, thisMonth) {
  const q = String(query).normalize('NFKC').replace(/\s/g, '');
  if (/^(今月|こんげつ)$/.test(q)) return [thisMonth];
  if (/^(先月|せんげつ|前月)$/.test(q)) return [addMonths(thisMonth, -1)];
  if (/^(来月|らいげつ)$/.test(q)) return [addMonths(thisMonth, 1)];
  const full = q.match(/^(\d{2}|\d{4})[年/.-](\d{1,2})月?$/);
  if (full) {
    const m = `${full[1].length === 2 ? `20${full[1]}` : full[1]}-${full[2].padStart(2, '0')}`;
    return Number(full[2]) >= 1 && Number(full[2]) <= 12 ? [m] : [];
  }
  const only = q.match(/^(\d{1,2})月$/);
  if (!only || Number(only[1]) < 1 || Number(only[1]) > 12) return [];
  // 「11月」はいちばん近い過去の 11月から
  return listMonths(addMonths(thisMonth, -23), thisMonth).filter((m) => Number(m.slice(5)) === Number(only[1])).reverse();
}
