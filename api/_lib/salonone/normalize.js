// ============================================================
// SalonOne 分析API レスポンスの正規化
// ------------------------------------------------------------
// 仕様: https://salonone.net/api-docs（schema_version 2026-12-17）
//   /shops /staffs /visit-sources        明細（id・deleted_at など。項目の一覧は非公開）
//   /marketing/reception-history         受付履歴の明細（予約 1件 1行。当日分は施術ツールの「本日のお客様」にも使う）
//   /marketing/retention-summary         継続管理のサマリー
//   /marketing/retention-customers       継続管理の顧客一覧
// 明細（/shops など）の項目名は仕様に載っていないため、候補を複数受け付ける。
// 正規化後の形は shared/metrics.js 冒頭のコメントを参照。
// ============================================================

import { toJstDate, toJstTime } from '../../../shared/dates.js';

/** obj から候補パス（'a.b' 形式可）を順に探して最初に見つかった値を返す */
export function pick(obj, paths, fallback = undefined) {
  if (!obj || typeof obj !== 'object') return fallback;
  for (const p of paths) {
    let cur = obj;
    for (const key of p.split('.')) {
      if (cur == null || typeof cur !== 'object') { cur = undefined; break; }
      cur = cur[key];
    }
    if (cur !== undefined && cur !== null && cur !== '') return cur;
  }
  return fallback;
}

const toNum = (v) => {
  if (v == null || v === '') return 0;
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const n = Number(String(v).replace(/[,¥円\s]/g, ''));
  return Number.isFinite(n) ? n : 0;
};
const toNumOrNull = (v) => (v == null || v === '' ? null : toNum(v));
const toId = (v) => (v == null || v === '' ? '' : String(v));
const toBool = (v) => v === true || v === 1 || v === '1' || v === 'true';

/**
 * 一覧を取り出す。{ data: [...] }（明細）/ { data: { rows: [...] } }（マーケ集計）/ [...] のどれでも配列にする
 */
export function extractList(json) {
  if (Array.isArray(json)) return json;
  if (!json || typeof json !== 'object') return [];
  for (const key of ['data', 'items', 'results', 'records', 'rows']) {
    const v = json[key];
    if (Array.isArray(v)) return v;
    if (v && typeof v === 'object') {
      for (const inner of ['rows', 'items', 'data', 'customers', 'records']) {
        if (Array.isArray(v[inner])) return v[inner];
      }
    }
  }
  return [];
}

/** 削除済み（deleted_at に値がある・deleted フラグ） */
const isDeleted = (raw) => !!pick(raw, ['deleted_at', 'deletedAt']) || toBool(pick(raw, ['deleted', 'is_deleted', 'isDeleted'], false));

export function normalizeShop(raw) {
  return {
    id: toId(pick(raw, ['id', 'shop_id', 'shopId'])),
    name: String(pick(raw, ['name', 'shop_name', 'shopName', 'display_name'], '')),
    active: !isDeleted(raw),
  };
}

function staffName(raw) {
  const name = pick(raw, ['name', 'staff_name', 'staffName', 'display_name', 'full_name', 'nickname']);
  if (name) return String(name);
  const last = pick(raw, ['last_name', 'family_name', 'sei'], '');
  const first = pick(raw, ['first_name', 'given_name', 'mei'], '');
  return `${last}${last && first ? ' ' : ''}${first}`.trim();
}

export function normalizeStaff(raw) {
  const retired = isDeleted(raw)
    || toBool(pick(raw, ['retired', 'is_retired', 'resigned', 'is_resigned'], false))
    || !!pick(raw, ['retired_at', 'resigned_at', 'retirement_date']);
  return {
    id: toId(pick(raw, ['id', 'staff_id', 'staffId'])),
    name: staffName(raw),
    shopId: toId(pick(raw, ['shop_id', 'shopId', 'main_shop_id', 'shop.id', 'shops.0.id', 'shop_ids.0'])),
    active: !retired,
  };
}

/** 流入元（来店経由）の名前 */
export function normalizeVisitSourceName(raw) {
  return String(pick(raw, ['name', 'visit_source_name', 'label', 'title'], ''));
}

const STATUS_MAP = [
  [/^(completed|complete|done|paid|checked_out|settled|finished)$|完了|会計済/i, 'completed'],
  [/^(checked_in|in_progress|visiting)$|来店中/i, 'checked_in'],
  [/no.?show|無断/i, 'no_show'],
  [/cancel|キャンセル/i, 'cancelled'],
  [/^(reserved|booked|pending|confirmed)$|予約/i, 'reserved'],
];

export function normalizeStatus(value) {
  const s = String(value || '').trim();
  if (!s) return 'completed';
  for (const [re, key] of STATUS_MAP) if (re.test(s)) return key;
  return s.toLowerCase();
}

/** 区分: new（その店舗で最初の予約）/ continuing（継続）/ existing */
export function normalizeCustomerClass(raw) {
  const v = String(pick(raw, ['classification', 'customer_class', 'customerClass', 'visit_type', 'visitType'], '')).trim();
  if (/^new$|新規|first/i.test(v)) return 'new';
  if (/continu|repeat|継続|リピート/i.test(v)) return 'repeat';
  if (v) return 'existing';
  if (toNum(pick(raw, ['visit_number', 'visitNumber'], 0)) === 1) return 'new';
  if (toBool(pick(raw, ['is_new', 'isNew', 'is_first_visit'], false))) return 'new';
  return 'existing';
}

const CASH = /現金|cash/i;
// 決済方法の名前の区切り（分割決済は「現金 / クレジットカード」のように 1つの名前にまとめて返る）
const METHOD_SEPARATOR = /\s*[/／・、,，+＋]\s*/;

/**
 * 現金で受け取った額。分割決済なら内訳のうち現金の分、そうでなければ決済方法が現金なら会計金額。
 * 決済方法の情報が無いときは null（呼び出し側で決済方法の名前から判定する）。
 * 「現金 / クレジットカード」のように複数の決済方法なのに内訳が無いときは、現金の分がわからないので 0
 * （会計金額をまるごと現金にすると、カードの分までレジに入ったことになるため）。
 */
export function cashPortion(raw, amount) {
  const splits = pick(raw, ['payment_splits', 'paymentSplits']);
  if (Array.isArray(splits) && splits.length > 0) {
    return splits.reduce((s, sp) => s + (CASH.test(String(pick(sp, ['payment_method_name', 'name', 'method'], ''))) ? toNum(pick(sp, ['amount'], 0)) : 0), 0);
  }
  const method = pick(raw, ['payment_method_name', 'paymentMethodName', 'payment_method.name', 'payment_method']);
  if (method == null) return null;
  const methods = String(method).split(METHOD_SEPARATOR).filter(Boolean);
  if (!methods.some((m) => CASH.test(m))) return 0;
  return methods.every((m) => CASH.test(m)) ? amount : 0;
}

/**
 * 現金と他の決済方法を組み合わせた会計で、内訳（payment_splits）が無いか。
 * 現金の分がわからないので cashPortion は 0 にしている。出納帳で件数を知らせる
 */
export function cashUnknownOf(raw) {
  const splits = pick(raw, ['payment_splits', 'paymentSplits']);
  if (Array.isArray(splits) && splits.length > 0) return false;
  const method = pick(raw, ['payment_method_name', 'paymentMethodName', 'payment_method.name', 'payment_method']);
  if (method == null) return false;
  const methods = String(method).split(METHOD_SEPARATOR).filter(Boolean);
  return methods.some((m) => CASH.test(m)) && !methods.every((m) => CASH.test(m));
}

/** この予約で購入したプラン */
function normalizePlans(raw) {
  const plans = pick(raw, ['plans']);
  if (!Array.isArray(plans)) return [];
  return plans.map((p) => ({
    name: String(pick(p, ['plan_name', 'name'], '')),
    kind: String(pick(p, ['plan_kind', 'kind', 'type'], '')).toLowerCase(),
    amount: toNum(pick(p, ['amount'], 0)),
    // 回数券の回数（サブスクは null。施術 1回分の金額 = 購入額 ÷ 回数 に使う）
    totalSessions: toNumOrNull(pick(p, ['total_sessions', 'totalSessions'])),
  }));
}

// 来店ではない課金の行（SalonOne の受付履歴の区分「サブスク課金」「サブスク決済」など）。
// 施術 1回分の金額を付けない・施術ツールの「本日のお客様」に出さない
const BILLING = /bill|課金|charge|決済|payment/i;
// 決済だけの受付のメニュー（例:「サブスク決済」「月額課金」）。メニューがこれだけの受付は来店ではない
const BILLING_MENU = /決済|課金|bill|charge|payment/i;

/** 区分の値が、来店ではない課金（サブスク課金・決済）か */
export const isBillingClass = (value) => BILLING.test(String(value == null ? '' : value));
/** メニュー名が、決済だけのメニュー（サブスク決済など）か */
export const isBillingMenu = (name) => BILLING_MENU.test(String(name == null ? '' : name));
/**
 * 受付が来店ではない課金か: 区分がサブスク課金・決済、またはメニューがすべて決済のメニュー（「サブスク決済」だけの受付など）。
 * 施術のメニューが 1つでもあれば来店として扱う
 */
export function isBillingReception(raw, menus = menuNamesOf(raw)) {
  if (isBillingClass(pick(raw, ['classification', 'customer_class', 'customerClass', 'visit_type', 'visitType'], ''))) return true;
  return menus.length > 0 && menus.every(isBillingMenu);
}

// メニューの項目名の候補（決まった名前が無い時は、名前に menu を含む項目を見る。ID・金額・時間などの項目は除く）
const MENU_KEYS = ['menus', 'menu_items', 'reservation_menus', 'appointment_menus', 'services', 'treatment_menus', 'menu_names', 'menu_name', 'menuName', 'menu', 'course_name'];
const MENU_KEY_LIKE = /menu/i;
const MENU_KEY_SKIP = /(?:_|^)(?:ids?|count|counts|price|prices|amount|amounts|minutes|duration|time|times|category|categories|type|kind)$|(?:Ids?|Count|Price|Amount|Minutes|Duration|Time|Category|Type|Kind)$/;
const menuLabel = (m) => {
  if (typeof m === 'string') return m;
  if (!m || typeof m !== 'object') return null;
  const v = m.name ?? m.menu_name ?? m.menuName ?? m.title ?? m.label ?? m.menu;
  if (v && typeof v === 'object') return typeof (v.name ?? v.title) === 'string' ? (v.name ?? v.title) : null;
  return typeof v === 'string' ? v : null; // 数字だけ（メニューID）はメニュー名にしない
};

/**
 * 予約のメニュー名（SalonOne が受付履歴に付けて返す場合だけ。項目名の候補を順に見る。無ければ空）。
 * 新規台帳でメニューを出す。取れない時は、スタッフがダッシュボードのメニュー一覧から選ぶ
 */
export function menuNamesOf(raw) {
  if (!raw || typeof raw !== 'object') return [];
  const names = [];
  const add = (v) => {
    const s = String(v == null ? '' : v).trim().slice(0, 60);
    if (s && !names.includes(s)) names.push(s);
  };
  const take = (v) => {
    if (Array.isArray(v)) v.forEach((m) => add(menuLabel(m)));
    else if (typeof v === 'string') add(v);
    else if (v && typeof v === 'object') add(menuLabel(v));
  };
  for (const key of MENU_KEYS) take(raw[key]);
  if (!names.length) {
    for (const key of Object.keys(raw)) {
      if (MENU_KEYS.includes(key) || !MENU_KEY_LIKE.test(key) || MENU_KEY_SKIP.test(key)) continue;
      take(raw[key]);
    }
  }
  return names.slice(0, 5);
}

/**
 * SalonOne の「初回来店」の印（is_first_visit）。SalonOne の売上分析の新規数は、この印の付いた受付の数
 * （店舗ごとに、お客様の最初の来店。会計が済んでいない予約も、来店の時刻を過ぎると印が付いて新規に数えられる。
 * キャンセル・これからの予約には付かない）。項目が無い応答（前の版の API・デモ）は null（区分と会計完了から判断する）
 */
function firstVisitMark(raw) {
  const v = raw && typeof raw === 'object' ? raw.is_first_visit ?? raw.isFirstVisit : null;
  return v == null ? null : toBool(v);
}

/**
 * 受付履歴の明細 1行 → 受付レコード
 * 日時は店舗のタイムゾーン（オフセット付き）なので、そのまま JST の日付にする。
 */
export function normalizeReception(raw) {
  const cancelType = pick(raw, ['cancel_type', 'cancelType']);
  const rawStatus = pick(raw, ['status', 'state']);
  // 状態の項目が無くキャンセル区分だけある行は、会計完了ではなくキャンセルとして扱う
  const status = cancelType === 'no_show' ? 'no_show' : (rawStatus == null && cancelType ? 'cancelled' : normalizeStatus(rawStatus));
  const salesAmount = toNum(pick(raw, ['amount', 'sales', 'sales_amount', 'total_amount'], 0));
  const sourceName = pick(raw, ['visit_source_name', 'visit_source.name', 'visitSourceName', 'source_name']);
  const menus = menuNamesOf(raw);
  return {
    id: toId(pick(raw, ['appointment_id', 'id', 'reception_id', 'reservation_id'])),
    shopId: toId(pick(raw, ['shop_id', 'shopId', 'shop.id'])),
    staffId: toId(pick(raw, ['staff_id', 'staffId', 'staff.id'])),
    staffName: String(pick(raw, ['staff_name', 'staff.name'], '')),
    customerId: toId(pick(raw, ['customer_id', 'customerId', 'customer.id'])),
    date: toJstDate(pick(raw, ['reserved_at', 'reservedAt', 'start_at', 'visit_date', 'date'])),
    status,
    customerClass: normalizeCustomerClass(raw),
    isFirstVisit: firstVisitMark(raw),
    billing: isBillingReception(raw, menus),
    sourceName: sourceName == null ? '' : String(sourceName),
    consumedAmount: toNum(pick(raw, ['consumed_amount', 'consumedAmount', 'consumed', 'consumed_sales'], 0)),
    salesAmount,
    cashAmount: cashPortion(raw, salesAmount),
    cashUnknown: cashUnknownOf(raw),
    paymentMethod: String(pick(raw, ['payment_method_name', 'paymentMethodName', 'payment_method.name', 'payment_method'], '')),
    joined: toBool(pick(raw, ['joined'], false)),
    plans: normalizePlans(raw),
    referralStaffId: toId(pick(raw, ['referral_staff_id', 'referralStaffId'])),
    // 新規台帳用: 予約の時刻・顧客番号・メニュー・氏名（氏名は「個人情報を含める」キーのときだけ SalonOne が返す）
    time: toJstTime(pick(raw, ['reserved_at', 'reservedAt', 'start_at', 'visit_start_at'])),
    customerNumber: String(pick(raw, ['customer_number', 'customer_code', 'customerNumber'], '')),
    customerName: raw && typeof raw === 'object' && (raw.customer_name ?? raw.customerName) != null
      ? String(raw.customer_name ?? raw.customerName).trim().slice(0, 60) || null : null,
    menus,
  };
}

/**
 * 受付履歴の明細 1行 → 施術ツール（カウンセリング）の「本日のお客様」1行
 *   区分 new（その店舗で最初の予約）か、SalonOne の「初回来店」の印がある受付を初回のお客様とする。
 *   氏名 customer_name は「個人情報を含める」キーのときだけ項目ごと返る（含めないキーでは項目が無い）。
 *   hasNameField でどちらのキーかを見分ける。予約メモ（memo）は画面で使わないので持たない。
 */
export function normalizeVisit(raw) {
  const r = normalizeReception(raw);
  const at = pick(raw, ['reserved_at', 'reservedAt', 'start_at', 'visit_start_at']);
  const name = raw && typeof raw === 'object' ? (raw.customer_name ?? raw.customerName) : null;
  return {
    id: r.id,
    shopId: r.shopId,
    date: r.date,
    time: toJstTime(at),
    status: r.status,
    isNew: r.customerClass === 'new' || r.isFirstVisit === true,
    // サブスク課金・決済だけの受付（来店ではない）。本日のお客様に出さない
    billing: r.billing,
    // SalonOne の顧客 ID（系列店での契約を結びつける用。画面には返さない）
    customerId: r.customerId,
    customerNumber: String(pick(raw, ['customer_number', 'customer_code', 'customerNumber'], '')),
    customerName: name == null ? null : String(name).trim().slice(0, 60) || null,
    hasNameField: !!raw && typeof raw === 'object' && ('customer_name' in raw || 'customerName' in raw),
    staffId: r.staffId,
    staffName: r.staffName,
    sourceName: r.sourceName,
    joined: r.joined,
    plans: r.plans.filter((p) => p.kind === 'subscription' || p.kind === 'ticket').map((p) => ({ name: p.name, kind: p.kind })),
  };
}

const TYPE_MAP = [
  [/subsc|サブスク|月額|monthly/i, 'subscription'],
  [/ticket|回数券/i, 'ticket'],
  [/prepaid|プリペイド/i, 'prepaid'],
  [/per.?visit|都度/i, 'payPerVisit'],
];

export function normalizeContractType(value, planName) {
  const s = `${value || ''} ${planName || ''}`;
  for (const [re, key] of TYPE_MAP) if (re.test(s)) return key;
  return String(value || 'other');
}

/**
 * 受付明細の「この予約で購入したプラン」「入会」から契約レコードを作る。
 *   plan_kind = subscription / ticket → その種別の契約
 *   プランの種別が無い入会（joined）   → member（入会）
 *   プラン名が「都度」払いのキーワードに当たるものは payPerVisit（契約に数えない）
 * @param {Array} receptions 正規化済みの受付レコード
 * @param {{ sharePlanPattern?: RegExp, payPerVisitPattern?: RegExp }} [opts]
 */
export function contractsFromReceptions(receptions, opts = {}) {
  const out = [];
  for (const r of receptions || []) {
    if (!r || r.status !== 'completed' || !r.customerId || !r.date) continue;
    let contracted = false;
    (r.plans || []).forEach((p, i) => {
      let type = p.kind === 'subscription' || p.kind === 'ticket' ? p.kind : '';
      if (!type) return;
      if (opts.payPerVisitPattern && opts.payPerVisitPattern.test(p.name)) type = 'payPerVisit';
      else contracted = true;
      out.push({
        id: `${r.id}:${i}`,
        customerId: r.customerId,
        shopId: r.shopId,
        staffId: r.staffId,
        type,
        planName: p.name,
        isSharePlan: opts.sharePlanPattern ? opts.sharePlanPattern.test(p.name) : false,
        startDate: r.date,
        endDate: null,
      });
    });
    if (r.joined && !contracted) {
      out.push({
        id: `${r.id}:join`, customerId: r.customerId, shopId: r.shopId, staffId: r.staffId,
        type: 'member', planName: '', isSharePlan: false, startDate: r.date, endDate: null,
      });
    }
  }
  return out;
}

/**
 * 売上サマリ（管理画面「売上分析」と同じ計算）の 1行（全体・日別・スタッフ別に共通）
 *   消化売上 consumed_sales（会計金額＋回数券・サブスクの消化分と失効分−前受の購入額）
 *   入金売上 received_sales（SalonOne の画面の「入金売上」。返金を差し引いた金額。digest_sales は差し引く前なので、無い時だけ使う）
 *   新規数 new_visit_count（店舗ごとの初回来店）/ リピート数 repeat_visit_count（2回目以降）
 *   施術数 treatment_count / 顧客数 customer_count / 購入数 purchase_count（新規のうち回数券・サブスクの契約。生涯基準）
 * 項目が無いものは null（呼び出し側で受付履歴からの集計を使う）
 */
function normalizeSalesRow(raw) {
  const numOrNull = (paths) => toNumOrNull(pick(raw, paths));
  const newCount = numOrNull(['new_visit_count', 'new_count', 'new_visits']);
  const repeatCount = numOrNull(['repeat_visit_count', 'repeat_count', 'repeat_visits']);
  const visits = numOrNull(['visit_count', 'visits']) ?? (newCount != null || repeatCount != null ? (newCount || 0) + (repeatCount || 0) : null);
  return {
    consumedSales: numOrNull(['consumed_sales']),
    depositSales: numOrNull(['received_sales', 'digest_sales']),
    newCount,
    repeatCount,
    treatmentCount: numOrNull(['treatment_count', 'treatments']) ?? visits,
    customerCount: numOrNull(['customer_count']),
    purchaseCount: numOrNull(['purchase_count']),
    // 物販売上（入金売上に含まれる商品の売上。施術消化売上から差し引く）
    productSales: numOrNull(['product_sales']),
  };
}

/**
 * 売上サマリの日別の決済方法の内訳（payment_breakdown）から、現金で受け取った額（キャンセル料・返金も入る）。
 * 内訳の無い応答（前の版）は null（呼び出し側で受付履歴から集計する）
 */
function cashOfDay(raw) {
  const list = pick(raw, ['payment_breakdown', 'paymentBreakdown']);
  if (!Array.isArray(list)) return null;
  return list.filter((p) => CASH.test(String(pick(p, ['name', 'payment_method_name'], '')))).reduce((s, p) => s + toNum(pick(p, ['amount'])), 0);
}

/** 売上サマリ（店舗を指定した取得）→ 全体・日別・スタッフ別。「未割当」の行はスタッフ別から外す */
export function normalizeSalesSummary(raw) {
  const days = pick(raw, ['by_day']);
  const staff = pick(raw, ['by_staff']);
  return {
    ...normalizeSalesRow(raw),
    daily: Array.isArray(days)
      ? days.map((d) => ({ date: toJstDate(pick(d, ['date', 'day', 'business_date'])), ...normalizeSalesRow(d), cashSales: cashOfDay(d) })).filter((d) => d.date)
      : null,
    staff: Array.isArray(staff)
      ? staff.map((r) => ({
        staffId: toId(pick(r, ['staff_id', 'id'])),
        name: String(pick(r, ['staff_name', 'name'], '')),
        ...normalizeSalesRow(r),
      })).filter((r) => r.staffId)
      : null,
  };
}

const countOf = (obj, key) => toNum(pick(obj, [`${key}_count`, key], 0));

/** 継続管理の状態の人数（接続テストで SalonOne の画面と見比べる用） */
export function retentionCounts(summary) {
  const one = (o) => ({
    continuing: countOf(o, 'continuing'), follow: countOf(o, 'follow'), attention: countOf(o, 'attention'), churned: countOf(o, 'churned'),
  });
  const prev = pick(summary, ['previous_month', 'previousMonth']);
  return { ...one(summary), previousMonth: prev ? one(prev) : null };
}

export const isChurnedStatus = (v) => /churn|離反/i.test(String(v || ''));

/**
 * 継続管理の顧客一覧の 1行 → 集計に使う項目だけ（氏名は持たない）
 *   months     サブスク継続月数
 *   contracts  お客様の契約（プランごと。終わった契約も入る）。from / to は契約の開始・終了の日（終わっていなければ to は空）。
 *              契約の内訳（contracts）が無い応答（前の版）は、行のプラン名を 1つの契約とみなす（期間はわからない）
 */
export function normalizeRetentionCustomer(raw) {
  const churned = isChurnedStatus(pick(raw, ['status', 'state']));
  const list = pick(raw, ['contracts']);
  const contracts = Array.isArray(list) && list.length
    ? list.map((k) => ({
      planName: String(pick(k, ['plan_name', 'planName'], '')),
      amount: toNum(pick(k, ['amount'])),
      from: toJstDate(pick(k, ['started_at', 'startedAt'])) || '',
      to: toJstDate(pick(k, ['stopped_at', 'stoppedAt'])) || '',
      current: toBool(pick(k, ['is_current', 'isCurrent'], false)),
    }))
    : [{ planName: String(pick(raw, ['plan_name', 'planName'], '')), amount: 0, from: '', to: '', current: !churned }];
  return {
    customerId: toId(pick(raw, ['customer_id', 'customerId', 'id'])),
    shopId: toId(pick(raw, ['shop_id', 'shopId'])),
    churned,
    months: toNumOrNull(pick(raw, ['subscription_months', 'subscriptionMonths'])),
    paymentAt: String(pick(raw, ['payment_at', 'paymentAt'], '')),
    contracts,
  };
}

/**
 * 顧客一覧（新しい時点のものから順に）を、店舗 × お客様ごとに 1つにまとめる。
 *   状態・継続月数は新しい一覧の値。契約はすべての一覧から集める（同じ契約は新しい一覧の値。前の一覧にしか無い契約も残す）
 * @param {Array<Array<Object>>} lists normalizeRetentionCustomer の一覧の配列（前の版は 1人がプランごとに複数行）
 */
export function mergeRetentionCustomers(lists) {
  const out = new Map();
  for (const list of lists) {
    const inList = new Map();
    for (const c of list) {
      const key = `${c.shopId}|${c.customerId}`;
      const same = inList.get(key);
      if (!same) { inList.set(key, { ...c, contracts: [...c.contracts] }); continue; }
      // 同じ一覧の中の 2行目: 契約を合わせ、継続月数は長いほう、1つでも続いていれば離反ではない
      same.contracts.push(...c.contracts);
      same.churned = same.churned && c.churned;
      if (c.months != null && (same.months == null || c.months > same.months)) same.months = c.months;
      if (c.paymentAt > same.paymentAt) same.paymentAt = c.paymentAt;
    }
    for (const [key, c] of inList) {
      const newer = out.get(key);
      if (!newer) { out.set(key, c); continue; }
      const known = new Set(newer.contracts.map((k) => `${k.planName}|${k.from}`));
      newer.contracts.push(...c.contracts.filter((k) => !known.has(`${k.planName}|${k.from}`)).map((k) => ({ ...k, current: false })));
      if (newer.months == null) newer.months = c.months;
    }
  }
  return [...out.values()];
}

/**
 * お客様の契約（施術 1回分の金額で、消化額が 0円の来店に当てるプランを探す。shared/consumption.js の customerPlans）
 * @param {Array<Object>} customers mergeRetentionCustomers の戻り値
 * @returns {Array<{ customerId:string, planName:string, amount:number, from:string, to:string, churned:boolean, paymentAt:string }>}
 */
export function normalizeRetentionPlans(customers) {
  return (customers || []).flatMap((c) => c.contracts.map((k) => ({
    customerId: c.customerId, planName: k.planName, amount: k.amount, from: k.from, to: k.to,
    churned: !!k.to || c.churned, paymentAt: c.paymentAt,
  }))).filter((p) => p.customerId && p.planName);
}

/** お客様の今のプラン（終わっているお客様は最後まで持っていたプラン）がすべて都度払いのキーワードに当たる */
function payPerVisitOnly(c, pattern) {
  const current = c.contracts.filter((k) => k.current);
  return (current.length ? current : c.contracts).every((k) => pattern.test(k.planName));
}

/**
 * 継続管理（サブスク）のサマリー + お客様の一覧 → 店舗の継続指標
 *   会員数        取得時点の 正常 + 要フォロー + 要注意（離反以外）。
 *                 プラン名が都度払いのキーワードに当たるサブスクだけのお客様（顧客一覧で離反以外）は除く
 *   退会率        直近 1か月に離反へ移った人数 ÷ 1か月前の会員数
 *   平均継続期間  直近 1年にサブスクの支払いがあったお客様の、サブスク継続月数の平均（お客様ごと。都度払いだけのお客様は除く）。
 *                 契約した月のうちに解約したお客様は一覧に出ないため、SalonOne の累計の人数との差を 1ヶ月として入れる
 *                 （fromStart = 一覧がサブスクを始めた時からそろっている時だけ。累計の人数は期間で絞れないため）
 * @param {Object} summary   /marketing/retention-summary の data
 * @param {Array}  customers その店舗のお客様（mergeRetentionCustomers の戻り値。直近 1年の分）
 * @param {{ payPerVisitPattern?: RegExp, fromStart?: boolean }} [opts]
 */
export function normalizeRetention(summary, customers = [], { payPerVisitPattern, fromStart = false } = {}) {
  const members = (o) => countOf(o, 'continuing') + countOf(o, 'follow') + countOf(o, 'attention');
  const payPerVisit = payPerVisitPattern ? customers.filter((c) => payPerVisitOnly(c, payPerVisitPattern)) : [];
  const payPerVisitExcluded = payPerVisit.filter((c) => !c.churned).length;
  const memberCount = Math.max(0, members(summary) - payPerVisitExcluded);
  const prev = pick(summary, ['previous_month', 'previousMonth']);
  const membersAtStart = prev ? members(prev) : null;
  const churnCount = prev ? Math.max(0, countOf(summary, 'churned') - countOf(prev, 'churned')) : null;
  const total = toNumOrNull(pick(summary, ['cumulative_by_type.subscription.count']));
  const withinOneMonth = fromStart && total != null ? Math.max(0, total - customers.length) : 0;
  const months = customers.filter((c) => !payPerVisit.includes(c) && c.months != null).map((c) => c.months)
    .concat(Array(withinOneMonth).fill(1));
  return {
    memberCount,
    membersAtStart,
    churnCount,
    churnRatePct: membersAtStart ? (churnCount / membersAtStart) * 100 : null,
    avgTenureMonths: months.length ? months.reduce((s, v) => s + v, 0) / months.length : null,
    tenureSample: months.length,
    payPerVisitExcluded,
  };
}
