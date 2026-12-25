// ============================================================
// 施術消化売上（施術 1回あたり）— サーバー / ブラウザ共通・純粋関数
// ------------------------------------------------------------
// 施術した日に、施術した担当スタッフへ「その施術 1回分の金額」を計上する（オーナー決定 2026-11。11月の支給期間から）。
//   都度払い・初回体験 … その来店で払った施術代（例: 初回 3,000円）
//   サブスク          … 月額 ÷ 月の回数（例: 月2回 15,000円 → 1回 7,500円）
//   回数券            … 購入額 ÷ 回数
//   含めない          … プランの購入・毎月のサブスク課金そのもの（入金売上のほう）、使わなかった回・失効、物販、キャンセル料
//
// SalonOne の受付履歴の「消化額」（consumed_amount）を基にする。
//   - サブスクの来店の消化額は、SalonOne の登録の都合で 0円の時と 1回分（7,500円）の時がある。
//     0円の来店は、そのお客様のプラン（継続管理の契約・受付履歴での購入）の 1回分の金額を当てる。
//     来店日に続いている契約が先。無ければ直前に終わった契約（残りの回・窓口で月額を払っているお客様）、これから始まる契約
//   - 初めての来店（体験）にはプランの 1回分を当てない。払った施術代だけ（0円体験は 0円）
//   - 契約の期間の外で会計のある来店は、払った額だけ（都度払い）
//   - 窓口で月額を払った来店（会計がプランの月額以上。月2回以上のプラン）は、1回分 + 月額を超えた額。
//     月額の全額をその来店に付けると、残りの回の来店に付ける 1回分と二重になるため
//   - 1回分の金額はプランごとに「設定」→「同じプランで SalonOne が消化額を付けた来店（いちばん多い金額）」→
//     「購入額 ÷ 回数（サブスクはプラン名の『月2回』など、回数券は回数）」の順で決める
//   - プランを買った来店の会計は、施術の分だけのことが多い（プラン代は同じ日のサブスク課金の行）。
//     会計がプラン代以上で、同じ日の課金の行が無い時だけ、会計・消化額にプラン代が入っているとみなして外す
//   - 物販は来店ごとに分けられないため、月の合計から SalonOne の売上分析の物販売上を差し引く（shared/metrics.js）
// ============================================================

const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** プラン名の比較用（全角・半角と空白をそろえる） */
export const planKey = (name) => String(name || '').normalize('NFKC').replace(/\s+/g, ' ').trim();

const PREPAID = /プリペイド|prepaid|チャージ/i;
const isPlanKind = (kind) => kind === 'subscription' || kind === 'ticket';

/** プラン名から月の回数（「月2回」→ 2、「月一フル」→ 1、「週1回」→ 4）。わからなければ null */
export function monthlySessionsOf(name) {
  const s = planKey(name);
  let m = s.match(/月\s*(\d+)\s*回/);
  if (m) return Number(m[1]) || null;
  if (/月\s*(一|イチ|いち)/.test(s)) return 1;
  m = s.match(/週\s*(\d+)\s*回?/);
  if (m) return Number(m[1]) * 4 || null;
  return null;
}

/** 受付の中のプランの購入（サブスク・回数券） */
function purchases(r) {
  let subscription = 0;
  let ticket = 0;
  for (const p of r.plans || []) {
    if (p.kind === 'subscription') subscription += n(p.amount);
    else if (p.kind === 'ticket') ticket += n(p.amount);
  }
  return { subscription, ticket, total: subscription + ticket };
}

/** いちばん多い金額（同数なら真ん中に近いもの） */
function modeOf(values) {
  if (!values.length) return null;
  const counts = new Map();
  for (const v of values) counts.set(v, (counts.get(v) || 0) + 1);
  const sorted = [...values].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  let best = null;
  for (const [v, c] of counts) {
    if (!best || c > best.c || (c === best.c && Math.abs(v - median) < Math.abs(best.v - median))) best = { v, c };
  }
  return best.v;
}

/** 初めての来店か（SalonOne の「初回来店」の印。印の無い応答・デモは区分 new） */
const isFirstVisit = (r) => (r.isFirstVisit != null ? r.isFirstVisit : r.customerClass === 'new');

/** 施術 1回分の金額を付けるのに、お客様のプランが要る受付（会計完了・2回目以降・SalonOne の消化額が 0円・プランの購入が無い） */
export const needsCustomerPlan = (r) => r.status === 'completed' && !r.billing && !isFirstVisit(r) && !(n(r.consumedAmount) > 0) && !purchases(r).total;

/** 来店日とプランの期間の関係: 0 = 続いている（期間のわからないプランも）/ 1 = もう終わっている / 2 = まだ始まっていない */
const periodOf = (p, date) => (p.from && date < p.from ? 2 : p.to && p.to < date ? 1 : 0);

/**
 * お客様ごとのプラン（継続管理の契約 + 受付履歴でのプランの購入）
 * @param {Array<{ customerId, planName, churned, paymentAt, amount?, from?, to? }>} retentionPlans 継続管理の契約（normalizeRetentionPlans）
 * @param {Array} receptions 正規化済みの受付（plans: [{ name, kind, amount, totalSessions }]）
 * @returns {Map<string, Array<{ key, name, churned, at, from, to, amount }>>} customerId → プラン（プリペイドは除く）
 *   from / to: 契約の期間（終わっていなければ to は空。期間がわからなければどちらも空）/ at: 並べ替え用の日付（契約の開始・支払い・購入）
 */
export function customerPlans(retentionPlans, receptions) {
  const out = new Map();
  const listOf = (customerId) => {
    if (!out.has(customerId)) out.set(customerId, []);
    return out.get(customerId);
  };
  for (const p of retentionPlans || []) {
    const key = planKey(p.planName);
    const customerId = String(p.customerId || '');
    if (!customerId || !key || PREPAID.test(key)) continue;
    const list = listOf(customerId);
    const plan = { key, name: String(p.planName), churned: !!p.churned, at: p.from || p.paymentAt || '', from: p.from || '', to: p.to || '', amount: n(p.amount) };
    const hit = list.find((x) => x.key === key && x.from === plan.from);
    if (!hit) list.push(plan);
    else if (!plan.from) Object.assign(hit, { churned: hit.churned && plan.churned, at: plan.at > hit.at ? plan.at : hit.at });
  }
  const contracted = new Set([...out].flatMap(([id, list]) => list.filter((p) => p.from).map((p) => `${id}|${p.key}`)));
  for (const r of receptions || []) {
    if (!r || r.status !== 'completed' || !r.customerId) continue;
    for (const p of r.plans || []) {
      const key = planKey(p.name);
      const customerId = String(r.customerId);
      // 継続管理に同じプランの契約があれば、期間のわかるそちらを使う（購入の記録だけでは、いつ終わったかがわからない）
      if (!isPlanKind(p.kind) || !key || PREPAID.test(key) || contracted.has(`${customerId}|${key}`)) continue;
      const list = listOf(customerId);
      const date = r.date || '';
      const hit = list.find((x) => x.key === key);
      if (!hit) list.push({ key, name: String(p.name), churned: false, at: date, from: date, to: '', amount: n(p.amount) });
      else Object.assign(hit, { churned: false, at: date > hit.at ? date : hit.at, from: hit.from && date < hit.from ? date : hit.from });
    }
  }
  return out;
}

/**
 * プランごとの 1回分の金額
 * @param {Object} opts
 * @param {Array} opts.receptions 正規化済みの受付（月・店舗をまたいでよい。多いほど SalonOne の 1回分が拾える）
 * @param {Map} opts.plansOf customerPlans の戻り値
 * @param {Object<string, number>} [opts.overrides] 設定（プラン名 → 1回分の金額）
 * @returns {Map<string, { key, name, unit:number|null, source:'setting'|'salonone'|'price'|null, samples:number,
 *   learned:number|null, price:number|null, sessions:number|null, priceUnit:number|null }>}
 *   learned: SalonOne が付けた 1回分（いちばん多い金額）/ priceUnit: 購入額 ÷ 回数
 */
export function planUnits({ receptions, plansOf, overrides = {} }) {
  const plans = new Map();
  const get = (name) => {
    const key = planKey(name);
    let p = plans.get(key);
    if (!p) { p = { key, name: String(name), values: [], prices: [], sessions: null }; plans.set(key, p); }
    return p;
  };
  for (const list of plansOf.values()) for (const p of list) {
    const plan = get(p.name);
    if (n(p.amount) > 0) plan.prices.push(n(p.amount));
  }
  for (const r of receptions || []) {
    if (!r || r.status !== 'completed') continue;
    for (const p of r.plans || []) {
      if (!isPlanKind(p.kind) || PREPAID.test(planKey(p.name))) continue;
      const plan = get(p.name);
      if (n(p.amount) > 0) plan.prices.push(n(p.amount));
      const sessions = p.kind === 'ticket' ? n(p.totalSessions) || null : monthlySessionsOf(p.name);
      if (sessions) plan.sessions = sessions;
    }
    // SalonOne が 1回分の消化額を付けた来店（プランの購入も支払いも無く、その日に続いているプランが 1つだけのお客様）
    const consumed = n(r.consumedAmount);
    if (consumed <= 0 || r.billing || purchases(r).total > 0 || n(r.salesAmount) > 0) continue;
    const own = (plansOf.get(String(r.customerId || '')) || []).filter((p) => periodOf(p, r.date) === 0);
    if (own.length === 1) get(own[0].name).values.push(consumed);
  }
  const keyedOverrides = new Map(Object.entries(overrides || {}).map(([k, v]) => [planKey(k), n(v)]));
  const out = new Map();
  for (const p of plans.values()) {
    const sessions = p.sessions || monthlySessionsOf(p.name);
    const price = modeOf(p.prices);
    const learned = modeOf(p.values);
    const setting = keyedOverrides.get(p.key);
    const priceUnit = price > 0 && sessions ? Math.round(price / sessions) : null;
    let unit = null;
    let source = null;
    if (setting > 0) { unit = Math.round(setting); source = 'setting'; }
    else if (learned > 0) { unit = learned; source = 'salonone'; }
    else if (priceUnit) { unit = priceUnit; source = 'price'; }
    out.set(p.key, { key: p.key, name: p.name, unit, source, samples: p.values.length, learned, price, sessions, priceUnit });
  }
  return out;
}

/**
 * 来店に当てるプラン: 来店日に続いているもの → 直前に終わったもの → これから始まるもの。
 * 同じなら 1回分の金額がわかるもの → 離反していないもの → 最近のもの（これから始まるものは早いもの）の順
 * @returns {{ key, name, unit:number|null, period:0|1|2, amount:number }|null}
 */
function pickPlan(list, units, date) {
  const ranked = (list || []).map((p) => ({ ...p, period: periodOf(p, date), unit: (units.get(p.key) || {}).unit || null }))
    .sort((a, b) => a.period - b.period || (b.unit ? 1 : 0) - (a.unit ? 1 : 0) || (a.churned ? 1 : 0) - (b.churned ? 1 : 0)
      || (a.period === 2 ? -1 : 1) * String(b.at).localeCompare(String(a.at)));
  return ranked[0] || null;
}

/**
 * 窓口で月額を払った会計か（月2回以上のプランだけ。月1回のプランは払った額 = 1回分なので分けなくてよい）。
 * プランの月額とちょうど同じ額（プランを変えて払った時は、ほかのプランの月額）か、そのお客様のプランの月額を超える額
 * @returns {{ plan:Object, rest:number }|null} 払った月額のプランと、月額を超えた額
 */
function monthlyFeeIn(paid, plan, units) {
  const multi = (u) => !!u && !!u.unit && u.sessions > 1;
  const own = units.get(plan.key);
  const fee = multi(own) ? n(plan.amount) || n(own.price) : 0;
  const exact = fee === paid ? own : [...units.values()].find((u) => multi(u) && u.price === paid);
  if (exact) return { plan: exact, rest: 0 };
  return fee > 0 && paid > fee ? { plan: own, rest: paid - fee } : null;
}

/**
 * 受付 1件の施術 1回分の金額
 * @param {Object} r 正規化済みの受付（consumedAmount = SalonOne の消化額, salesAmount = 会計金額）
 * @param {{ plansOf:Map, units:Map, billedDays?:Set<string> }} ctx
 *   billedDays: サブスク課金の行がある `${customerId}|${date}`（プラン代は課金の行のほうに入っている）
 * @returns {{ value:number, source:string, plan?:string }}
 *   source: salonone（SalonOne の消化額）/ salonone-adjusted（サブスクの購入額を外した）/ plan（プランの 1回分を当てた）/
 *           unknown（プランはあるが 1回分の金額がわからない）/ paid（支払った額）/ free（0円）/ billing（来店ではない課金）/ none（会計完了でない）
 */
export function treatmentValue(r, { plansOf, units, billedDays = new Set() }) {
  if (!r || r.status !== 'completed') return { value: 0, source: 'none' };
  if (r.billing) return { value: 0, source: 'billing' };
  const bought = purchases(r);
  const paid = n(r.salesAmount);
  const consumed = n(r.consumedAmount);
  const customerId = String(r.customerId || '');
  // 会計にプラン代が入っているか（今の SalonOne では、プラン代は同じ日のサブスク課金の行に入る）
  const includesPlan = bought.total > 0 && paid >= bought.total && !billedDays.has(`${customerId}|${r.date}`);
  if (consumed > 0) {
    if (includesPlan && bought.subscription > 0 && consumed >= paid) return { value: Math.max(0, consumed - bought.subscription), source: 'salonone-adjusted' };
    return { value: consumed, source: 'salonone' };
  }
  const own = includesPlan ? paid - bought.total : paid;
  const asPaid = { value: own, source: own > 0 ? 'paid' : 'free' };
  if (isFirstVisit(r)) return asPaid;
  const withPlan = (plan, rest) => (plan.unit
    ? { value: plan.unit + rest, source: 'plan', plan: plan.name }
    : { value: rest, source: 'unknown', plan: plan.name });
  if (bought.total > 0) {
    // 2回目以降の来店でプランを買い、ほかに払っていなければ、買ったプランの 1回目
    if (own > 0) return asPaid;
    const plans = r.plans.filter((p) => isPlanKind(p.kind)).map((p) => ({ key: planKey(p.name), name: p.name, at: r.date }));
    return withPlan(pickPlan(plans, units, r.date), 0);
  }
  const plan = pickPlan(plansOf.get(customerId), units, r.date);
  if (!plan) return asPaid;
  const fee = paid > 0 ? monthlyFeeIn(paid, plan, units) : null;
  if (fee) return withPlan(fee.plan, fee.rest);
  // 契約の期間の外で払った会計は都度払い
  return paid > 0 && plan.period !== 0 ? asPaid : withPlan(plan, paid);
}

/**
 * 受付に施術 1回分の金額を付ける（consumedAmount を置き換え、SalonOne の消化額は salonOneConsumed に残す）
 * @param {Array} receptions 正規化済みの受付
 * @param {{ retentionPlans?:Array, overrides?:Object }} opts
 * @returns {{ receptions:Array, units:Map, stats:Object }}
 */
export function valueReceptions(receptions, { retentionPlans = [], overrides = {} } = {}) {
  const plansOf = customerPlans(retentionPlans, receptions);
  const units = planUnits({ receptions, plansOf, overrides });
  const billedDays = new Set((receptions || []).filter((r) => r && r.billing && r.status === 'completed').map((r) => `${r.customerId}|${r.date}`));
  const stats = { plan: 0, planValue: 0, unknown: 0, unknownPlans: {}, adjusted: 0, billing: 0 };
  const out = (receptions || []).map((r) => {
    if (!r || r.status !== 'completed') return r;
    const v = treatmentValue(r, { plansOf, units, billedDays });
    if (v.source === 'plan') { stats.plan += 1; stats.planValue += v.value; }
    else if (v.source === 'unknown') { stats.unknown += 1; stats.unknownPlans[v.plan] = (stats.unknownPlans[v.plan] || 0) + 1; }
    else if (v.source === 'salonone-adjusted') stats.adjusted += 1;
    else if (v.source === 'billing') stats.billing += 1;
    return { ...r, salonOneConsumed: n(r.consumedAmount), consumedAmount: v.value, valueSource: v.source, valuePlan: v.plan || null };
  });
  return { receptions: out, units, stats };
}
