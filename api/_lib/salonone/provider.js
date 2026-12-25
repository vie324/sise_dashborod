// ============================================================
// SalonOne データ供給（ライブ / デモの切り替え + キャッシュ + 対応付け）
// ------------------------------------------------------------
// ダッシュボード側の店舗・スタッフ（Supabase）と SalonOne 側の店舗・スタッフは
// 設定画面で対応付ける（dash_config に保存）。
//   salonone.shopMap    : { [ダッシュボード店舗ID]: SalonOne店舗ID }
//   salonone.staffMap   : { [ダッシュボードスタッフID]: SalonOneスタッフID }
//   salonone.staffMerge : { [合算先の SalonOneスタッフID]: [合算する SalonOneスタッフID, ...] }
//       スタッフの合算（同じ人が別ブランドの店舗で別のスタッフ名で施術している。例: titi 大和店の「サロン」→ 天野）
//   salonone.channelMap : { [来店経由名]: 経路キー }
//   salonone.planRules  : { sharePlanKeyword, payPerVisitKeyword }
//   salonone.planUnits  : { [プラン名]: 施術 1回分の金額 }（自動で決まらない・違う時だけ。shared/consumption.js）
//   salonone.retentionSnapshots : { 'YYYY-MM': { [SalonOne店舗ID]: 継続指標 } }
//       継続管理の値は「取得した時点」のものしか取れないため、当月分を取得するたびに保存し、
//       過去の月はここに残った値（その月の最後の取得時点）を使う。
//   incentive.consumption : { 'YYYY-MM': { shops: { [SalonOne店舗ID]: 施術消化売上 }, staff: { [SalonOneスタッフID]: 施術消化売上 }, at, v } }
//       推移のグラフ用。施術消化売上は受付履歴から計算するため、推移で毎月の受付履歴を取らずに済むように残す。
//       v は計算方法の版（CONSUMPTION_VERSION）。全店舗を計算し直す毎日の Cron だけが付け、前の版の月は Cron が計算し直す
//   incentive.sales.YYYY-MM : { v, shops: { [SalonOne店舗ID]: { at, value: 売上サマリ（日別は除く） } } }
//       推移のグラフ用の売上サマリの記録（2ヶ月以上前の月）。推移で 店舗 × 月 の数だけ SalonOne を呼ぶと、
//       それだけで利用上限（1分 60回）に当たるため。その月を SalonOne から取り直すたびに上書きする
//   （'incentive.' で始まる記録はスタッフごとの金額を含むので、/api/db の dashConfig からは読み書きできない）
// デモモードでは SalonOne 側の ID = ダッシュボード側の ID として扱う。
// ============================================================

import { supabase } from '../supabase.js';
import {
  salonOneConfig, fetchShops, fetchStaff, fetchVisitSources, fetchReceptions, fetchSalesSummary,
  fetchRetentionSummary, fetchRetentionCustomers,
} from './client.js';
import {
  normalizeShop, normalizeStaff, normalizeVisitSourceName, normalizeReception, normalizeRetention,
  normalizeSalesSummary, contractsFromReceptions, normalizeVisit, normalizeRetentionPlans, normalizeRetentionCustomer, mergeRetentionCustomers,
} from './normalize.js';
import { valueReceptions, needsCustomerPlan } from '../../../shared/consumption.js';
import { demoMaster, simulateDemo, DEMO_SOURCES } from './demo.js';
import { monthRange, monthOf, monthsBetween, todayJst, addMonths } from '../../../shared/dates.js';

export const RETENTION_KEY = 'salonone.retentionSnapshots';
export const PLAN_UNITS_KEY = 'salonone.planUnits';
export const CONSUMPTION_KEY = 'incentive.consumption';
// 施術消化売上の計算方法の版。shared/consumption.js の決め方を変えたら上げる（毎日の Cron が過去の月を計算し直す）
export const CONSUMPTION_VERSION = 2;
export const SALES_RECORD_PREFIX = 'incentive.sales.';
const SALES_RECORD_VERSION = 1;
// 店舗の合算: ダッシュボードの 1店舗に足す SalonOne の店舗（同じ住所・同じスタッフの別ブランドの店舗。例: 大和店に titi 大和店）
export const SHOP_MERGE_KEY = 'salonone.shopMerge';
// スタッフの合算: SalonOne のスタッフの実績を、別のスタッフの実績として数える（例: titi 大和店の「サロン」→ 天野）
export const STAFF_MERGE_KEY = 'salonone.staffMerge';
// 店舗ごとの売上インセンティブ（指標・段階）。例: 大和店は入金売上（合算）で判定する
export const STORE_SALES_RULES_KEY = 'rules.storeSales';
export const CONFIG_KEYS = ['salonone.shopMap', 'salonone.staffMap', 'salonone.channelMap', 'salonone.planRules', SHOP_MERGE_KEY, STAFF_MERGE_KEY, STORE_SALES_RULES_KEY, PLAN_UNITS_KEY, RETENTION_KEY, CONSUMPTION_KEY];

/**
 * スタッフの合算: 合算する SalonOne のスタッフ ID → 合算先のスタッフ ID。
 * 合算先がほかのスタッフに合算されている・自分自身・2人に合算されているもの（2つ目以降）は使わない。デモでは使わない
 */
export function staffAliasOf(appCtx, master) {
  const out = new Map();
  if (!master || master.mode === 'demo') return out;
  const merge = (appCtx && appCtx.config && appCtx.config[STAFF_MERGE_KEY]) || {};
  const listOf = (v) => [].concat(v || []).map((x) => String(x == null ? '' : x)).filter(Boolean);
  const targets = new Set(Object.keys(merge).filter((k) => listOf(merge[k]).length));
  for (const [target, ids] of Object.entries(merge)) {
    for (const id of listOf(ids)) {
      if (id === String(target) || targets.has(id) || out.has(id)) continue;
      out.set(id, String(target));
    }
  }
  return out;
}

/**
 * 同じ店舗（店舗の合算で足した店舗も）に、同じ名前の SalonOne のスタッフが 2人以上いるもの（合算済みは除く）。
 * 同じ人が別ブランドの店舗のスタッフとしても登録されていると、実績もインセンティブの判定も分かれてしまう
 * @param {{ mode:string, staff:Array }} master staff は合算したスタッフを除いた一覧
 * @returns {Array<{ name:string, target:string, aliases:string[] }>} target: 合算先の候補（店舗の対応付けの店舗のスタッフ）
 */
export function splitStaffOf(master, mapping) {
  if (master.mode === 'demo') return [];
  const groups = new Map();
  for (const s of master.staff) {
    const storeId = mapping.shopToStore.get(String(s.shopId || ''));
    const name = String(s.name || '').normalize('NFKC').replace(/\s+/g, '');
    if (!storeId || !name) continue;
    const key = `${storeId}|${name}`;
    const g = groups.get(key) || { storeId, list: [] };
    g.list.push(s);
    groups.set(key, g);
  }
  return [...groups.values()].filter((g) => g.list.length > 1).map(({ storeId, list }) => {
    const target = list.find((s) => String(s.shopId) === mapping.storeToShop.get(storeId)) || list[0];
    return { name: target.name, target: String(target.id), aliases: list.filter((s) => s !== target).map((s) => String(s.id)) };
  });
}

/** 受付・売上サマリのスタッフを合算先のスタッフにする（キャッシュの値は書き換えない） */
function aliasStaffData(alias, master) {
  if (!alias.size) return { reception: (r) => r, summary: (sum) => sum, id: (id) => id };
  const nameOf = new Map(master.staff.map((s) => [String(s.id), s.name]));
  const to = (id) => (id != null && alias.has(String(id)) ? alias.get(String(id)) : id);
  return {
    id: to,
    reception: (r) => {
      if (!r || (!alias.has(String(r.staffId)) && !alias.has(String(r.referralStaffId)))) return r;
      const staffId = to(r.staffId);
      return {
        ...r,
        staffId,
        staffName: staffId !== r.staffId ? nameOf.get(String(staffId)) || r.staffName : r.staffName,
        referralStaffId: to(r.referralStaffId),
        salonOneStaffId: r.staffId,
      };
    },
    summary: (sum) => {
      if (!sum || !Array.isArray(sum.staff) || !sum.staff.some((x) => alias.has(String(x.staffId)))) return sum;
      return {
        ...sum,
        staff: sum.staff.map((x) => (alias.has(String(x.staffId))
          ? { ...x, staffId: to(x.staffId), name: nameOf.get(String(to(x.staffId))) || x.name }
          : x)),
      };
    },
  };
}

// ------------------------------------------------------------
// インスタンス内キャッシュ（サーバーレスのウォーム中だけ有効）
// ------------------------------------------------------------
// 同じキーの取得が重なったら 1回にまとめる。取り直しに失敗したときは前回の値を
// stale として返す（SalonOne の一時的な不調や利用上限で画面が真っ白にならないように）。
const cache = new Map();
let generation = 0; // キャッシュを消すたびに進む
const MAX_ENTRIES = 500;
const RETRY_AFTER_FAILURE_MS = 60 * 1000;

/**
 * @param {boolean|number} refresh true: 取り直す。数値: その ms 以内に取りに行ったもの（取りに行っている途中を含む）は
 *   そのまま使い、それより前のもの・取り直せなかったものだけ取り直す（インセンティブの確定。上限に当たって確認を挟んだ
 *   後の確定でも、取り直せなかった分だけを取りに行く）
 * @returns {Promise<{ value:any, fetchedAt:number, stale:boolean, error?:string }>}
 */
function cached(key, ttlMs, loader, refresh) {
  const now = Date.now();
  const hit = cache.get(key);
  const recentEnough = typeof refresh === 'number' && hit && hit.startedAt > 0 && now - hit.startedAt <= refresh;
  if (hit && (recentEnough || (!refresh && hit.expires > now))) return hit.pending;
  // 取りに行っている間に、次の取り直しが始まることがある（読み込み中の「更新」など）。残すのは後から始めた方の結果で、
  // 先に始めた方の値は、後の方が失敗した時の「前回の値」にする（読めている数字まで消えないように）
  const gen = generation;
  const earlier = hit ? hit.pending : null;
  const entry = { pending: null, expires: now + ttlMs, last: hit ? hit.last : null, startedAt: now };
  entry.pending = loader().then(
    (value) => {
      const res = { value, fetchedAt: Date.now(), stale: false };
      const cur = cache.get(key);
      if (gen !== generation) return res; // 途中でキャッシュを消した（連携の設定を変えた）時は残さない
      if (!cur || cur === entry || cur.startedAt === 0) cache.set(key, { pending: Promise.resolve(res), expires: Date.now() + ttlMs, last: res, startedAt: now });
      else if (!cur.last || cur.last.fetchedAt < now) cur.last = res;
      return res;
    },
    async (e) => {
      const last = entry.last || (earlier && await earlier.catch(() => null));
      const isCurrent = cache.get(key) === entry;
      if (!last) { if (isCurrent) cache.delete(key); throw e; }
      const res = { ...last, stale: true, error: e && e.message ? e.message : String(e) };
      if (isCurrent) cache.set(key, { pending: Promise.resolve(res), expires: Date.now() + RETRY_AFTER_FAILURE_MS, last, startedAt: 0 });
      return res;
    },
  );
  cache.set(key, entry);
  if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value);
  return entry.pending;
}

// 当月はこまめに、締まった月ほど長く持つ（1分 60回の上限を使い切らないように）
const TTL_CURRENT = 5 * 60 * 1000;
const TTL_PREVIOUS = 30 * 60 * 1000;
const TTL_OLDER = 6 * 60 * 60 * 1000;
const TTL_MASTER = 30 * 60 * 1000;
const TTL_RETENTION = 30 * 60 * 1000;
const TTL_MEMBERS = 6 * 60 * 60 * 1000;
// 施術ツールの「本日のお客様」。受付で予約が入る・来店になるのを早めに映すため短め
// （画面は 1分ごとに読み直す。同じ店舗を何台で開いていても SalonOne を呼ぶのは 50秒に 1回）
const TTL_DAY = 50 * 1000;

function ttlFor(month, asOf) {
  const diff = monthsBetween(month, monthOf(asOf));
  return diff <= 0 ? TTL_CURRENT : diff === 1 ? TTL_PREVIOUS : TTL_OLDER;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const keywordPattern = (kw, fallback) => {
  const words = String(kw || fallback || '').split(/[,、\s]+/).filter(Boolean);
  return words.length ? new RegExp(words.map(escapeRe).join('|'), 'i') : null;
};

// ------------------------------------------------------------
// ダッシュボード側のマスタと設定
// ------------------------------------------------------------
export async function loadAppContext() {
  const ctx = { stores: [], staff: [], config: {}, dbError: null };
  try {
    const [st, sf, ss, cf] = await Promise.all([
      supabase.from('stores').select('id, name, status, merged_into').order('created_at'),
      supabase.from('staff').select('id, name, role, status').order('created_at'),
      supabase.from('staff_stores').select('staff_id, store_id'),
      supabase.from('dash_config').select('key, value').in('key', CONFIG_KEYS),
    ]);
    for (const r of [st, sf, ss, cf]) if (r.error) throw r.error;
    ctx.stores = (st.data || [])
      .filter((s) => s.status !== 'inactive' && !s.merged_into)
      .map((s) => ({ id: String(s.id), name: s.name }));
    const storeIdsByStaff = new Map();
    for (const r of ss.data || []) {
      const list = storeIdsByStaff.get(r.staff_id) || [];
      list.push(String(r.store_id));
      storeIdsByStaff.set(r.staff_id, list);
    }
    ctx.staff = (sf.data || []).map((s) => ({
      id: String(s.id), name: s.name, role: s.role || 'staff', status: s.status || 'active',
      storeIds: storeIdsByStaff.get(s.id) || [],
    }));
    for (const r of cf.data || []) ctx.config[r.key] = r.value || {};
  } catch (e) {
    // Supabase 未設定（ローカル開発など）でもデモ表示はできるようにする
    ctx.dbError = e && e.message ? e.message : String(e);
  }
  return ctx;
}

// ------------------------------------------------------------
// SalonOne マスタ（店舗・スタッフ・来店経由）
// ------------------------------------------------------------
export async function loadMaster(appCtx, { refresh } = {}) {
  const cfg = salonOneConfig();
  if (!cfg.configured) {
    const m = demoMaster(appCtx.stores, appCtx.staff.filter((s) => s.status !== 'inactive'));
    return { mode: 'demo', shops: m.shops, staff: m.staff, sources: DEMO_SOURCES.map((s) => s.name), stale: [] };
  }
  const res = await cached('master', TTL_MASTER, async () => {
    const [shopsRaw, staffRaw, sourcesRaw] = await Promise.all([
      fetchShops(cfg),
      fetchStaff(cfg),
      fetchVisitSources(cfg).catch(() => []),
    ]);
    return {
      shops: shopsRaw.map(normalizeShop).filter((s) => s.id && s.active),
      staff: staffRaw.map(normalizeStaff).filter((s) => s.id && s.active),
      sources: [...new Set(sourcesRaw.filter((s) => !(s && s.deleted_at)).map(normalizeVisitSourceName).filter(Boolean))],
    };
  }, refresh);
  return { mode: 'live', ...res.value, stale: res.stale ? [{ fetchedAt: res.fetchedAt, error: res.error }] : [] };
}

/**
 * ダッシュボード ⇔ SalonOne の ID 対応付け
 *   storeToShop  店舗 → 対応付けた SalonOne の店舗（1つ目）
 *   storeToShops 店舗 → 数字を合わせる SalonOne の店舗すべて（1つ目 + 店舗の合算で足した店舗）
 *   shopToStore  SalonOne の店舗 → 店舗（合算で足した店舗も、その店舗として扱う）
 */
export function buildMapping(appCtx, master) {
  const demo = master.mode === 'demo';
  const shopMap = demo ? {} : (appCtx.config['salonone.shopMap'] || {});
  const shopMerge = demo ? {} : (appCtx.config[SHOP_MERGE_KEY] || {});
  const staffMap = demo ? {} : (appCtx.config['salonone.staffMap'] || {});
  const storeIds = new Set(appCtx.stores.map((s) => s.id));
  const staffIds = new Set(appCtx.staff.map((s) => s.id));

  const storeToShop = new Map();
  const storeToShops = new Map();
  const shopToStore = new Map();
  // 2つの店舗を同じ SalonOne の店舗に対応付けている（全店舗の合計では 1回だけ数える）
  const duplicateShops = [];
  const claim = (shopId, storeId) => {
    if (!shopToStore.has(shopId)) shopToStore.set(shopId, storeId);
    else if (shopToStore.get(shopId) !== storeId && !duplicateShops.includes(shopId)) duplicateShops.push(shopId);
  };
  for (const store of appCtx.stores) {
    const shopId = demo ? store.id : (shopMap[store.id] ? String(shopMap[store.id]) : '');
    if (!shopId) continue;
    storeToShop.set(store.id, shopId);
    // 合算する店舗は、1つ目の店舗を対応付けた店舗だけ（1つ目と同じ店舗・重なりは除く）
    const extras = [].concat(shopMerge[store.id] || []).map((v) => String(v || '')).filter((v) => v && v !== shopId);
    storeToShops.set(store.id, [shopId, ...new Set(extras)]);
    claim(shopId, store.id);
  }
  // 1つ目の対応付けを先に取り、合算の店舗はそのあと。ほかの店舗にもう対応付いている店舗は合算せず、重複として知らせる
  for (const [storeId, shops] of storeToShops) {
    const kept = [shops[0]];
    for (const shopId of shops.slice(1)) {
      if (shopToStore.has(shopId) && shopToStore.get(shopId) !== storeId) {
        if (!duplicateShops.includes(shopId)) duplicateShops.push(shopId);
        continue;
      }
      shopToStore.set(shopId, storeId);
      kept.push(shopId);
    }
    storeToShops.set(storeId, kept);
  }
  if (demo && appCtx.stores.length === 0) {
    // サンプル店舗しか無い場合は、その ID をそのまま店舗 ID として使う
    for (const shop of master.shops) { storeToShop.set(shop.id, shop.id); storeToShops.set(shop.id, [shop.id]); shopToStore.set(shop.id, shop.id); }
  }

  // スタッフの合算: 合算したスタッフに対応付けたダッシュボードのスタッフは、合算先のスタッフとして見る
  const staffAlias = staffAliasOf(appCtx, master);
  const staffToS1 = new Map();
  const s1ToStaff = new Map();
  if (demo) {
    for (const s of master.staff) if (staffIds.has(s.id)) { staffToS1.set(s.id, s.id); s1ToStaff.set(s.id, s.id); }
  } else {
    for (const [staffId, raw] of Object.entries(staffMap)) {
      if (!raw || !staffIds.has(staffId)) continue;
      const s1Id = staffAlias.get(String(raw)) || String(raw);
      staffToS1.set(staffId, s1Id);
      if (!s1ToStaff.has(s1Id)) s1ToStaff.set(s1Id, staffId);
    }
  }
  return {
    storeToShop, storeToShops, shopToStore, staffToS1, s1ToStaff, duplicateShops, staffAlias,
    /** スタッフの合算先（合算していなければそのまま） */
    staffOf: (id) => (id != null && staffAlias.has(String(id)) ? staffAlias.get(String(id)) : id),
    unmappedStores: appCtx.stores.filter((s) => !storeToShop.has(s.id)).map((s) => s.id),
    knownStore: (id) => storeIds.has(id),
    /** 店舗の SalonOne の店舗すべて（対応付けが無ければ空） */
    shopsOf: (storeId) => storeToShops.get(storeId) || [],
  };
}

// ------------------------------------------------------------
// 受付履歴・継続管理
// ------------------------------------------------------------
export function planPatterns(appCtx) {
  const rules = appCtx.config['salonone.planRules'] || {};
  return {
    sharePlanPattern: keywordPattern(rules.sharePlanKeyword, 'シェア'),
    payPerVisitPattern: keywordPattern(rules.payPerVisitKeyword, '都度'),
  };
}

/** 1店舗・1ヶ月分の売上サマリ（SalonOne の売上分析と同じ数字。日別・スタッフ別つき） */
function shopMonthSummary(cfg, shopId, month, asOf, refresh) {
  const { from, to } = monthRange(month);
  return cached(`sum:${shopId}:${month}`, ttlFor(month, asOf), async () => (
    normalizeSalesSummary(await fetchSalesSummary(cfg, { from, to, shopId }))
  ), refresh);
}

/** 1店舗・1ヶ月分の受付履歴（予約日時がその月の予約。キャンセルを含む） */
function shopMonthReceptions(cfg, shopId, month, asOf, refresh) {
  const { from, to } = monthRange(month);
  return cached(`rec:${shopId}:${month}`, ttlFor(month, asOf), async () => {
    const rows = await fetchReceptions(cfg, { from, to, shopId });
    return rows
      .map(normalizeReception)
      .map((r) => (r.shopId ? r : { ...r, shopId: String(shopId) }))
      .filter((r) => r.date && monthOf(r.date) === month);
  }, refresh);
}

/** 1回だけ実行して結果を使い回す（使う所が無ければ取りに行かない） */
const once = (fn) => {
  let job = null;
  return () => { job = job || fn(); return job; };
};

/**
 * サブスクのお客様（全店舗。直近 1年に契約の続いていた人）。平均継続期間と、施術 1回分の金額（消化額が 0円の来店のお客様のプラン）に使う。
 * SalonOne の顧客一覧は「期間の初日に契約が続いていた人」だけを返す（期間を 1年にすると、1年前から続いている人しか出ない）ため、
 * 今日の一覧と月ごとの一覧（直近 12ヶ月。0人の月まで）を合わせて全員をそろえる。1回の取得で全店舗の分が返る
 * @param {{ refresh?:boolean|number, allMonths?:boolean }} [opts] refresh は cached と同じ。取り直すのは今日と当月の一覧だけ
 *   （終わった月の一覧は変わらない）。allMonths（インセンティブの確定）ならすべての月
 * @returns {Promise<{ value:{ customers:Array, fromStart:boolean }, fetchedAt:number, stale:boolean, error?:string }>}
 *   fromStart: サブスクを始めた時からの全員がそろっている（0人の月まで届いた）
 */
async function loadMembers(cfg, asOf, { refresh = false, allMonths = false } = {}) {
  const list = (from, to, again) => cached(`members:${from}:${to}`, TTL_MEMBERS, async () => (
    (await fetchRetentionCustomers(cfg, { from, to })).map(normalizeRetentionCustomer)
  ), again);
  const monthsBack = (from) => Promise.all([0, 1, 2, 3].map((i) => {
    const { from: first, to: last } = monthRange(addMonths(monthOf(asOf), -(from + i)));
    return list(first, last < asOf ? last : asOf, from + i === 0 || allMonths ? refresh : false);
  }));
  const isEmpty = (r) => r.value.length === 0;
  const [today, latest] = await Promise.all([list(asOf, asOf, refresh), monthsBack(0)]);
  const lists = [...latest];
  while (lists.length < 12 && !lists.some(isEmpty)) lists.push(...await monthsBack(lists.length));
  const all = [today, ...lists];
  return {
    value: { customers: mergeRetentionCustomers(all.map((r) => r.value)), fromStart: lists.some(isEmpty) },
    fetchedAt: Math.min(...all.map((r) => r.fetchedAt)),
    stale: all.some((r) => r.stale),
    error: (all.find((r) => r.error) || {}).error,
  };
}

/**
 * 1店舗の継続指標（サブスク。取得時点の値）
 * 人数は 30分ごと、平均継続期間（お客様の一覧。ゆっくりしか変わらない）は 6時間ごとに取り直す。
 * プラン名が「都度払い」のキーワードに当たるお客様は会員数・平均継続期間に入れない。
 * @param {() => Promise} members loadMembers（全店舗の分を 1回だけ取る）
 */
async function shopRetention(cfg, shopId, asOf, refresh, { payPerVisitPattern, members }) {
  const [summary, all] = await Promise.all([
    cached(`ret:${shopId}`, TTL_RETENTION, () => fetchRetentionSummary(cfg, { from: monthRange(monthOf(asOf)).from, to: asOf, shopId }), refresh),
    members(),
  ]);
  const customers = all.value.customers.filter((c) => c.shopId === String(shopId));
  return {
    value: { ...normalizeRetention(summary.value, customers, { payPerVisitPattern, fromStart: all.value.fromStart }), asOf },
    fetchedAt: Math.min(summary.fetchedAt, all.fetchedAt),
    freshAt: summary.fetchedAt,
    stale: summary.stale || all.stale,
    error: summary.error || all.error,
  };
}

/**
 * 受付に施術 1回分の金額を付ける（shared/consumption.js）。お客様のプランは、消化額が 0円の来店がある時だけ
 * 継続管理の顧客一覧から取る（取れなかった時は注意を返す）
 * @param {(() => Promise)|null} members loadMembers。デモは null
 */
async function valueTreatments(appCtx, receptions, members) {
  let list = null;
  let failed = null;
  if (members && receptions.some(needsCustomerPlan)) {
    try {
      list = await members();
    } catch (e) {
      // 利用上限なら、画面が 1分ほど後に読み直す（1回分の金額が付いていない数字を出さない。loadDataset と同じ）
      if (e.code === 'rate_limited') throw e;
      failed = e;
    }
  }
  const valued = valueReceptions(receptions, {
    retentionPlans: list ? normalizeRetentionPlans(list.value.customers) : [],
    overrides: appCtx.config[PLAN_UNITS_KEY] || {},
  });
  return {
    receptions: valued.receptions,
    consumption: { units: [...valued.units.values()], stats: valued.stats },
    stale: list && list.stale ? [{ fetchedAt: list.fetchedAt, error: list.error }] : [],
    warning: failed
      ? { code: 'consumption', message: `継続管理の顧客一覧を取得できなかったため、SalonOne の消化額が 0円のサブスクの来店に 1回分の金額を付けられていない可能性があります: ${failed.message.replace(/^SalonOne API エラー \([^)]*\): /, '')}` }
      : null,
  };
}

/**
 * 1店舗・1日分の予約（受付履歴。キャンセルを含む）→ 施術ツールの「本日のお客様」用の行
 * @returns {Promise<{ value:Array, fetchedAt:number, stale:boolean, error?:string }>}
 */
export function loadDayVisits(shopId, date, { refresh } = {}) {
  const cfg = salonOneConfig();
  return cached(`day:${shopId}:${date}`, TTL_DAY, async () => {
    const rows = await fetchReceptions(cfg, { from: date, to: date, shopId });
    return rows
      .map(normalizeVisit)
      .map((v) => (v.shopId ? v : { ...v, shopId: String(shopId) }))
      .filter((v) => v.id && v.date === date);
  }, refresh);
}

/** 当月の継続指標を dash_config に残す（同じ月は店舗ごとに上書き。24ヶ月分） */
async function saveRetentionSnapshots(month, byShop) {
  const { data, error } = await supabase.from('dash_config').select('value').eq('key', RETENTION_KEY).maybeSingle();
  if (error) throw error;
  const all = (data && data.value && typeof data.value === 'object') ? data.value : {};
  all[month] = { ...(all[month] || {}), ...byShop };
  const value = Object.fromEntries(Object.keys(all).sort().slice(-24).map((k) => [k, all[k]]));
  const { error: e2 } = await supabase.from('dash_config').upsert({ key: RETENTION_KEY, value }, { onConflict: 'key' });
  if (e2) throw e2;
}

/**
 * 月ごとの施術消化売上を記録する（店舗・スタッフごとに上書き。24ヶ月分）。
 * 同じ値なら書かない（画面を開くたびに書き込まないように）
 * @param {Object} current 読み込み済みの記録（appCtx.config[CONSUMPTION_KEY]）。差が無いか見るだけ
 * @param {{ complete?:boolean }} [opts] complete: 全店舗・全スタッフの分を計算した（毎日の Cron）。同じ値でも版と日時を付けて書く
 * @returns {Promise<boolean>} 書いたか
 */
export async function saveConsumptionSnapshot(month, { shops = {}, staff = {} }, current = null, { complete = false } = {}) {
  const prev = current && current[month];
  const same = (a, b) => Object.entries(a).every(([k, v]) => b && b[k] === v);
  if (!complete && prev && same(shops, prev.shops) && same(staff, prev.staff)) return false;
  const { data, error } = await supabase.from('dash_config').select('value').eq('key', CONSUMPTION_KEY).maybeSingle();
  if (error) throw error;
  const all = (data && data.value && typeof data.value === 'object') ? data.value : {};
  const was = all[month] || {};
  all[month] = {
    shops: { ...(was.shops || {}), ...shops }, staff: { ...(was.staff || {}), ...staff }, at: new Date().toISOString(),
    v: complete ? CONSUMPTION_VERSION : was.v || 1,
  };
  const value = Object.fromEntries(Object.keys(all).sort().slice(-24).map((k) => [k, all[k]]));
  const { error: e2 } = await supabase.from('dash_config').upsert({ key: CONSUMPTION_KEY, value }, { onConflict: 'key' });
  if (e2) throw e2;
  return true;
}

/** 売上サマリの記録（推移のグラフ用）→ { [月]: { [SalonOne店舗ID]: { at, value } } }。読めない時は空（SalonOne から取る） */
async function loadSalesRecords(months) {
  if (!months.length) return {};
  try {
    const { data, error } = await supabase.from('dash_config').select('key, value').in('key', months.map((m) => SALES_RECORD_PREFIX + m));
    if (error) throw error;
    return Object.fromEntries((data || []).filter((r) => r.value && r.value.v === SALES_RECORD_VERSION)
      .map((r) => [String(r.key).slice(SALES_RECORD_PREFIX.length), r.value.shops || {}]));
  } catch (e) {
    console.warn('[salonone] sales records load failed:', e.message);
    return {};
  }
}

/** SalonOne から取った売上サマリを月ごとに残す（店舗ごとに上書き。日別は推移で使わないので除く） */
async function saveSalesRecords(results) {
  const byMonth = new Map();
  for (const r of results) byMonth.set(r.m, [...(byMonth.get(r.m) || []), r]);
  await Promise.all([...byMonth].map(async ([month, rows]) => {
    try {
      const shops = { ...((await loadSalesRecords([month]))[month] || {}) };
      for (const r of rows) shops[r.shopId] = { at: new Date(r.fetchedAt).toISOString(), value: { ...r.value, daily: null } };
      const { error } = await supabase.from('dash_config').upsert({ key: SALES_RECORD_PREFIX + month, value: { v: SALES_RECORD_VERSION, shops } }, { onConflict: 'key' });
      if (error) throw error;
    } catch (e) {
      console.warn('[salonone] sales records save failed:', e.message);
    }
  }));
}

/**
 * 全店舗の当月の継続指標を SalonOne から取り直して記録する（Vercel Cron から毎日 23時台に呼ぶ）。
 * 継続管理は取得時点の値しか返らないため、画面を開いた時だけの記録だと、月末近くに誰も開かなかった月は
 * 月の途中の値がその月の値になってしまう。毎日記録し、月の最後の日の記録をその月の値にする。
 * @returns {Promise<{ mode:string, month:string|null, asOf?:string, saved:number, failed:Array<{shopId:string,error:string}> }>}
 */
export async function snapshotRetention() {
  const appCtx = await loadAppContext();
  if (appCtx.dbError) throw new Error(`Supabase に接続できません: ${appCtx.dbError}`);
  const master = await loadMaster(appCtx, { refresh: true });
  if (master.mode !== 'live') return { mode: master.mode, month: null, saved: 0, failed: [] };
  const cfg = salonOneConfig();
  const asOf = todayJst();
  const month = monthOf(asOf);
  const { payPerVisitPattern } = planPatterns(appCtx);
  const members = once(() => loadMembers(cfg, asOf, { refresh: true }));
  const results = await Promise.all(master.shops.map((s) => shopRetention(cfg, s.id, asOf, true, { payPerVisitPattern, members })
    .then((r) => ({ shopId: s.id, ...r }), (e) => ({ shopId: s.id, failed: e }))));
  const fresh = {};
  const failed = [];
  for (const r of results) {
    // 取り直せず前回の値が返ったもの（stale）は、その時点の値ではないので記録しない
    if (r.failed || r.stale) failed.push({ shopId: r.shopId, error: r.failed ? r.failed.message : String(r.error || '') });
    else fresh[r.shopId] = r.value;
  }
  if (Object.keys(fresh).length) await saveRetentionSnapshots(month, fresh);
  return { mode: 'live', month, asOf, saved: Object.keys(fresh).length, failed };
}

/**
 * 指定月のデータ一式
 * @param {Object} opts
 * @param {string[]} opts.months 集計する月（売上サマリ + 受付履歴）
 * @param {string[]} [opts.receptionMonths] 受付履歴だけ要る月（後の月の契約・前の月のキャンセルを見るため）
 * @param {boolean} [opts.receptions=true] 受付履歴を取るか（推移は売上サマリだけで足りるので false）
 * @param {boolean} [opts.summaries=true] 売上サマリを取るか（新規台帳などは受付履歴だけで足りるので false）
 * @param {boolean} [opts.treatments] 受付履歴に施術 1回分の金額を付けるか（省略時は summaries と同じ。出納帳の現金売上には要らない）
 * @param {boolean} [opts.retention=true] 当月の継続管理を取るか
 * @param {boolean} [opts.recorded=false] 推移用。2ヶ月以上前の月の売上サマリ（日別は無い）と、今日取得した継続指標は、記録があればそれを使う
 * @param {string[]} [opts.shopIds] すべてを取る SalonOne 店舗（省略時は全店舗）。権限による絞り込みは呼び出し側で行う
 * @param {string[]} [opts.otherShopIds] スタッフの実績のためだけに見る店舗（ヘルプで入った分）。売上サマリを取り、
 *   そのスタッフ別に staffIds のスタッフがいる店舗だけ受付履歴も取る。取れなくても画面は出す（注意を返す）
 * @param {Set<string>} [opts.staffIds] otherShopIds の受付履歴を取るか決めるスタッフ（SalonOne のスタッフ ID）
 * @param {boolean} [opts.unlistedStaff] SalonOne のスタッフ一覧に無い（辞めた）スタッフで、shopIds の店舗に実績のある人も staffIds に加える
 * @param {string[]} [opts.retentionShopIds] 継続管理も取る otherShopIds（スタッフの所属店舗）
 * @param {boolean|number} [opts.refresh] 当月・前月を SalonOne から取り直す（数値: その ms 以内に取りに行ったものはそのまま使う）
 * @param {number} [opts.refreshOlderThan] すべての月で、この ms より前に取得したものを取り直す（インセンティブの確定）
 * @returns {Promise<{ mode, receptions, contracts, salesSummaries, retentionOverrides, retentionFromContracts, receptionsLoaded, asOf, stale, warnings, fetchedAt }>}
 */
export async function loadDataset(appCtx, master, {
  months, receptionMonths = [], receptions: withReceptions = true, summaries: withSummaries = true, treatments = withSummaries,
  retention: withRetention = true, recorded = false,
  shopIds, otherShopIds = [], staffIds = null, unlistedStaff = false, retentionShopIds = [], refresh, refreshOlderThan = null,
} = {}) {
  const asOf = todayJst();
  const current = monthOf(asOf);
  const notFuture = (m) => monthsBetween(m, current) >= 0;
  const wanted = [...new Set(months)].filter(notFuture);
  if (master.mode === 'demo') {
    const all = [...new Set([...wanted, ...receptionMonths])].filter(notFuture);
    const sim = simulateDemo({ shops: master.shops, staff: master.staff, months: all, asOf });
    const valued = await valueTreatments(appCtx, sim.receptions, null);
    return {
      mode: 'demo', receptions: valued.receptions, contracts: sim.contracts, salesSummaries: {}, retentionOverrides: {},
      retentionFromContracts: true, receptionsLoaded: true, asOf, stale: [], warnings: [], fetchedAt: Date.now(),
      consumption: valued.consumption,
    };
  }

  const cfg = salonOneConfig();
  // スタッフの合算（合算したスタッフの実績は、合算先のスタッフの実績として数える）
  const aka = aliasStaffData(staffAliasOf(appCtx, master), master);
  const targets = [...new Set((shopIds || master.shops.map((s) => s.id)).map(String).filter(Boolean))];
  const others = [...new Set((otherShopIds || []).map(String))].filter((id) => id && !targets.includes(id));
  const startedAt = Date.now();
  // 更新ボタンで取り直すのは当月と前月だけ（締まった月は長めのキャッシュのまま）。
  // 確定の時はすべての月で、少し前（refreshOlderThan）より前に取得したものを取り直す
  const recent = (m) => monthsBetween(m, current) <= 1;
  const refreshFor = (m) => (typeof refreshOlderThan === 'number' ? refreshOlderThan : (recent(m) && refresh) || false);
  const recMonths = withReceptions ? [...new Set([...wanted, ...receptionMonths])].filter(notFuture) : [];
  const recJob = (m, shopId) => shopMonthReceptions(cfg, shopId, m, asOf, refreshFor(m)).then((r) => ({ m, shopId, ...r }), (e) => ({ m, shopId, failed: e }));
  // 売上サマリの記録があるのは、数字がほとんど変わらない 2ヶ月以上前の月だけ
  const isOld = (m) => monthsBetween(m, current) >= 2;
  const records = recorded && withSummaries && !appCtx.dbError ? await loadSalesRecords(wanted.filter(isOld)) : {};
  const sumJob = async (m, shopId) => {
    const rec = records[m] && records[m][shopId];
    if (rec && rec.value) return { m, shopId, value: rec.value, fetchedAt: Date.parse(rec.at), stale: false };
    try {
      return { m, shopId, ...await shopMonthSummary(cfg, shopId, m, asOf, refreshFor(m)) };
    } catch (e) {
      return { m, shopId, failed: e };
    }
  };
  const sumJobs = [];
  const otherSumJobs = [];
  for (const m of withSummaries ? wanted : []) {
    for (const shopId of targets) sumJobs.push(sumJob(m, shopId));
    for (const shopId of others) otherSumJobs.push(sumJob(m, shopId));
  }
  const recJobs = [];
  for (const m of recMonths) for (const shopId of targets) recJobs.push(recJob(m, shopId));
  const { payPerVisitPattern } = planPatterns(appCtx);
  const members = once(() => loadMembers(cfg, asOf, typeof refreshOlderThan === 'number' ? { refresh: refreshOlderThan, allMonths: true } : { refresh }));
  const retTargets = [...new Set([...targets, ...(retentionShopIds || []).map(String).filter((id) => others.includes(id))])];
  const savedRetention = (appCtx.config[RETENTION_KEY] || {})[current] || {};
  const fromRecord = (shopId) => recorded && !!savedRetention[shopId] && savedRetention[shopId].asOf === asOf;
  const retJobs = withRetention && wanted.includes(current)
    ? retTargets.filter((shopId) => !fromRecord(shopId)).map((shopId) => shopRetention(cfg, shopId, asOf, refresh, { payPerVisitPattern, members }).then((r) => ({ shopId, ...r }), (e) => ({ shopId, failed: e })))
    : [];
  // 他の店舗: 売上サマリのスタッフ別に対象のスタッフがいる店舗だけ受付履歴を取る（ヘルプが無ければ売上サマリだけで済む）
  const otherJob = (async () => {
    const sums = await Promise.all(otherSumJobs);
    if (!withReceptions || !sums.length) return { sums, recs: [] };
    let want = staffIds;
    if (want && unlistedStaff) {
      // スタッフ一覧に無い（辞めた）スタッフも、表示中の店舗に実績があれば一覧に出るので、ヘルプの分を取る
      const listed = new Set(master.staff.map((x) => String(x.id)));
      want = new Set(want);
      for (const r of await Promise.all(sumJobs)) {
        for (const x of (!r.failed && r.value && r.value.staff) || []) {
          const id = String(aka.id(x.staffId));
          if (!listed.has(id)) want.add(id);
        }
      }
    }
    const need = new Set();
    for (const r of sums) {
      if (r.failed) continue;
      const rows = r.value && r.value.staff;
      // スタッフ別が無い応答はいたかどうかわからないので取る
      if (!rows || !want || rows.some((x) => want.has(String(aka.id(x.staffId))))) need.add(r.shopId);
    }
    const jobs = [];
    for (const shopId of need) for (const m of recMonths) jobs.push(recJob(m, shopId));
    return { sums, recs: await Promise.all(jobs) };
  })();
  const [sumResults, recResults, retResults, other] = await Promise.all([Promise.all(sumJobs), Promise.all(recJobs), Promise.all(retJobs), otherJob]);
  const freshOld = [...sumResults, ...other.sums].filter((r) => !r.failed && !r.stale && r.fetchedAt >= startedAt && isOld(r.m));
  if (freshOld.length && !appCtx.dbError) await saveSalesRecords(freshOld);
  // 利用上限に当たって取れなかったものがあれば、数字を出さずに失敗にする。受付履歴からの集計や、足りないままの合計で
  // 埋めると SalonOne と合わない数字になるため。取れた分はキャッシュに残り、画面が 1分ほど後に自動で読み直す
  const limited = [...sumResults, ...recResults, ...retResults, ...other.sums, ...other.recs].find((r) => r.failed && r.failed.code === 'rate_limited');
  if (limited) throw limited.failed;
  const recFailed = recResults.find((r) => r.failed);
  if (recFailed) throw recFailed.failed;

  const warnings = [];
  const salesSummaries = Object.fromEntries(wanted.map((m) => [m, {}]));
  const failedSummaries = sumResults.filter((r) => r.failed);
  for (const r of [...sumResults, ...other.sums]) if (!r.failed) salesSummaries[r.m][r.shopId] = aka.summary(r.value);
  // 売上サマリが取れなかった店舗・月は受付履歴から集計する（推移で受付履歴を取っていない場合は取りに行く）
  if (failedSummaries.length) {
    const first = failedSummaries[0].failed;
    if (failedSummaries.every((r) => r.failed && r.failed.code === 'unauthorized')) throw first;
    warnings.push({ code: 'salesSummary', message: `SalonOne の売上分析を取得できなかったため、受付履歴から集計しています（SalonOne の画面と数字が少しずれます）: ${first.message.replace(/^SalonOne API エラー \([^)]*\): /, '')}` });
    if (!withReceptions) {
      const extra = await Promise.all(failedSummaries.map((r) => recJob(r.m, r.shopId)));
      const bad = extra.find((r) => r.failed);
      if (bad) throw bad.failed;
      recResults.push(...extra);
    }
  }
  // 他の店舗は取れなくても画面は出す（ヘルプで入った分がスタッフの実績に入っていないかもしれないと知らせる）
  const otherFailed = [...other.sums, ...other.recs].filter((r) => r.failed);
  if (otherFailed.length) {
    if (other.sums.length && other.sums.every((r) => r.failed && r.failed.code === 'unauthorized')) throw other.sums[0].failed;
    warnings.push({ code: 'otherShops', message: `他の店舗の実績の一部を取得できなかったため、ヘルプで入った分がスタッフのインセンティブに入っていない可能性があります: ${otherFailed[0].failed.message.replace(/^SalonOne API エラー \([^)]*\): /, '')}` });
  }
  const otherRecs = other.recs.filter((r) => !r.failed);

  let receptions = [...recResults, ...otherRecs].flatMap((r) => r.value).map(aka.reception);
  const contracts = contractsFromReceptions(receptions, planPatterns(appCtx));
  const loaded = [...sumResults, ...recResults, ...other.sums, ...otherRecs];
  const stale = loaded.filter((r) => r.stale).map((r) => ({ fetchedAt: r.fetchedAt, error: r.error }));
  // 施術 1回分の金額（売上を集計する時だけ。出納帳・来店経由の一覧は SalonOne の値のまま）
  let consumption = null;
  if (treatments && receptions.length) {
    const valued = await valueTreatments(appCtx, receptions, members);
    receptions = valued.receptions;
    consumption = valued.consumption;
    stale.push(...valued.stale);
    if (valued.warning) warnings.push(valued.warning);
  }
  // いちばん古いデータの取得時刻（キャッシュから返した分も含む。画面の「◯時◯分取得」に使う）
  const fetchedTimes = loaded.filter((r) => !r.failed && r.fetchedAt).map((r) => r.fetchedAt);

  // 継続指標: 過去の月は保存した値、当月は取得した値
  const snapshots = appCtx.config[RETENTION_KEY] || {};
  const retentionOverrides = {};
  for (const m of wanted) retentionOverrides[m] = { ...(snapshots[m] || {}) };
  const fresh = {};
  const retentionFailed = [];
  for (const r of retResults) {
    if (r.failed) { retentionFailed.push(r); continue; }
    retentionOverrides[current][r.shopId] = r.value;
    if (r.stale) stale.push({ fetchedAt: r.fetchedAt, error: r.error });
    else if (r.freshAt >= startedAt) fresh[r.shopId] = r.value;
  }
  if (retentionFailed.length) {
    warnings.push({ code: 'retention', message: `継続管理（会員数・退会率）を取得できませんでした: ${retentionFailed[0].failed.message}` });
  }
  if (Object.keys(fresh).length && !appCtx.dbError) {
    try {
      await saveRetentionSnapshots(current, fresh);
    } catch (e) {
      console.warn('[salonone] retention snapshot save failed:', e.message);
    }
  }
  return {
    mode: 'live', receptions, contracts, salesSummaries, retentionOverrides, retentionFromContracts: false,
    receptionsLoaded: withReceptions || failedSummaries.length > 0, asOf, stale, warnings,
    fetchedAt: fetchedTimes.length ? Math.min(...fetchedTimes) : Date.now(),
    consumption,
  };
}

export function clearSalonOneCache() {
  generation += 1;
  cache.clear();
}
