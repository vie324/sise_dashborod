// ============================================================
// 出納帳と SalonOne の現金売上の取り込み（サーバー / ブラウザ共通）
// ------------------------------------------------------------
// SalonOne で会計した現金売上は、店舗・日ごとに 1件の入金として出納帳へ取り込む。
// 取り込んだ記録の ID は店舗と日付から決まるので、同じ日を何度取り込んでも
// 1件にまとまる（金額が変わっていれば更新）。
// ============================================================

import { addDays } from './dates.js';

export const SALONONE_CASH_PREFIX = 'so_';

/** 取り込んだ記録のカテゴリ（手入力の「施術売上」と同じ集計に入る） */
export const SALONONE_CASH_CATEGORY = '施術売上';

/** SalonOne の会計で受け取るはずの入金カテゴリ（突合・二重記帳の判定に使う） */
export const SALES_CATEGORIES = ['施術売上', 'サブスク月額', '回数券販売', '物販'];

export function salonOneCashEntryId(storeId, date) {
  return `${SALONONE_CASH_PREFIX}${storeId}_${date}`;
}

export function isSalonOneCashEntry(entry) {
  return !!entry && String(entry.id || '').startsWith(SALONONE_CASH_PREFIX);
}

/** 手入力の現金売上（SalonOne から取り込んだ記録を除く） */
export function isManualSalesCash(entry) {
  return !!entry
    && entry.type === 'income'
    && (entry.paymentMethod || 'CASH') === 'CASH'
    && SALES_CATEGORIES.includes(entry.category)
    && !isSalonOneCashEntry(entry);
}

// ------------------------------------------------------------
// 日次締めの忘れ
// ------------------------------------------------------------
/** 締め忘れを探す日数（昨日までの 14日） */
export const UNCLOSED_WINDOW_DAYS = 14;

/**
 * 締め忘れの日: 記帳があるのに日次締めをしていない、昨日までの日。
 * ふだん日次締めをしている店舗（同じ期間に 1日でも締めている店舗）だけを見る
 * @param {{ entries:Array<{ date:string, store:string }>, closes:Array<{ date:string, storeId:string, locked?:boolean }>, today:string }} p
 * @returns {Array<{ storeId:string, days:string[] }>} 古い日から。無い店舗は出さない
 */
export function unclosedDays({ entries, closes, today, days = UNCLOSED_WINDOW_DAYS }) {
  const from = addDays(today, -days);
  const inWindow = (d) => !!d && d >= from && d < today;
  const closed = new Set();
  const using = new Set();
  for (const c of closes || []) {
    if (c.locked === false || !c.date || c.date < from) continue;
    using.add(String(c.storeId));
    closed.add(`${c.storeId}|${c.date}`);
  }
  const out = new Map();
  for (const e of entries || []) {
    const storeId = String(e.store || '');
    if (!using.has(storeId) || !inWindow(e.date) || closed.has(`${storeId}|${e.date}`)) continue;
    if (!out.has(storeId)) out.set(storeId, new Set());
    out.get(storeId).add(e.date);
  }
  return [...out].map(([storeId, set]) => ({ storeId, days: [...set].sort() }));
}
