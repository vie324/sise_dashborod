// ============================================================
// 新規台帳の記録（dash_config の newcust.<月>.<店舗ID>）を読む
// ------------------------------------------------------------
// 新規台帳（leads.js）と、月のまとめの「まだ記録していない新規の人数」（summary.js）で使う
// ============================================================

import { supabase } from '../supabase.js';

export const LEADS_PREFIX = 'newcust.';
export const leadsKeyOf = (month, storeId) => `${LEADS_PREFIX}${month}.${storeId}`;

/** 店舗ごとの記録（月） */
export async function loadLeadDocs(month, storeIds) {
  const out = new Map(storeIds.map((id) => [id, { records: {} }]));
  if (!storeIds.length) return out;
  const { data, error } = await supabase.from('dash_config').select('key, value').in('key', storeIds.map((id) => leadsKeyOf(month, id)));
  if (error) throw error;
  for (const row of data || []) {
    const storeId = String(row.key).slice(leadsKeyOf(month, '').length);
    const v = row.value && typeof row.value === 'object' ? row.value : {};
    out.set(storeId, { records: v.records && typeof v.records === 'object' ? v.records : {} });
  }
  return out;
}
