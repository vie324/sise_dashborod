// ============================================================
// 前回の数字を端末に残して、次に開いた時にすぐ見せる
// ------------------------------------------------------------
//   - 残すのは 月のまとめ・推移・目標・店舗の一覧 だけ（KEEP）。
//     新規台帳・出納帳・日報などお客様や個人の記録が入るものは残さない。
//     まとめの中のお客様の氏名（系列店での契約の内訳）も落としてから残す（PERSONAL）
//   - 持ち主（管理者 / スタッフごと）が違う・アプリの版が違う・14日より古いものは使わない
//   - 共用の端末（「ログインしたままにする」を外した時）では、タブを閉じると消える sessionStorage に置く
//   - ログアウト・ログイン切れ・無効なスタッフURL の時は消す
// ============================================================

const PREFIX = 'sise_cache_v1';
const KEEP = [/^summary:/, /^trend:/, /^goals:\d{4}-\d{2}$/, /^goals:special$/, /^stores:active$/];
const PERSONAL = new Set(['customerName', 'customerNumber']);

export const BUILD_ID = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : 'dev'; // scripts/build.mjs の define

export const canKeep = (key) => KEEP.some((re) => re.test(key));

/** 端末に残す形（お客様の氏名などを落とす） */
export const toKept = (data) => JSON.stringify(data, (k, v) => (PERSONAL.has(k) ? undefined : v));

/**
 * @param {{ local:Storage|null, session:Storage|null }} storages
 */
export function createDeviceCache({ local, session, build = BUILD_ID, now = Date.now, maxItems = 14, maxChars = 1500000, maxAgeMs = 14 * 86400000 }) {
  let store = null; // 使っている保存先。null の間は何も書かない
  let index = null; // { build, owner, access, items: { key: { at, size } } }

  const itemKey = (key) => `${PREFIX}|${key}`;
  const wipe = (s) => {
    if (!s) return;
    try {
      const keys = [];
      for (let i = 0; i < s.length; i += 1) keys.push(s.key(i));
      for (const k of keys) if (k === PREFIX || k.startsWith(`${PREFIX}|`)) s.removeItem(k);
    } catch (_) { /* noop */ }
  };
  const readIndex = (s, owner) => {
    if (!s) return null;
    try {
      const doc = JSON.parse(s.getItem(PREFIX) || 'null');
      return doc && doc.build === build && doc.owner === owner && doc.items ? doc : null;
    } catch (_) {
      return null;
    }
  };
  const readItems = (s, doc) => {
    const out = [];
    for (const [key, meta] of Object.entries(doc.items)) {
      if (!meta || now() - meta.at > maxAgeMs) continue;
      try {
        const data = JSON.parse(s.getItem(itemKey(key)));
        if (data != null) out.push({ key, data, at: meta.at });
      } catch (_) { /* 壊れているものは使わない */ }
    }
    return out;
  };
  const dropOldest = () => {
    const oldest = Object.entries(index.items).sort((a, b) => a[1].at - b[1].at)[0];
    if (!oldest) return false;
    delete index.items[oldest[0]];
    try { store.removeItem(itemKey(oldest[0])); } catch (_) { /* noop */ }
    return true;
  };

  return {
    /**
     * サーバーの応答を待たずに見せられるもの（「しばらく聞かない」端末だけ）
     * @returns {{ access:object|null, items:Array<{ key:string, data:any, at:number }> }|null}
     */
    resume(owner) {
      const doc = readIndex(local, owner);
      if (!doc) return null;
      const items = readItems(local, doc);
      return items.length ? { access: doc.access || null, items } : null;
    },

    /** 残し始める（サーバーで権限を確かめてから呼ぶ）。前に残したものを返す */
    start({ owner, access = null, persistent }) {
      store = persistent ? local : session;
      wipe(persistent ? session : local);
      if (!store) return [];
      const doc = readIndex(store, owner);
      if (!doc) wipe(store);
      index = { build, owner, access, items: doc ? doc.items : {} };
      const items = doc ? readItems(store, doc) : [];
      try { store.setItem(PREFIX, JSON.stringify(index)); } catch (_) { /* noop */ }
      return items;
    },

    save(key, data) {
      if (!store || !index || data == null || !canKeep(key)) return;
      let json;
      try { json = toKept(data); } catch (_) { return; }
      if (json.length > maxChars / 3) return;
      index.items[key] = { at: now(), size: json.length };
      const total = () => Object.values(index.items).reduce((s, m) => s + (m.size || 0), 0);
      while (Object.keys(index.items).length > maxItems || total() > maxChars) if (!dropOldest()) break;
      // 端末の空きが足りない時は、古いものから消して入れ直す
      for (let tries = 0; tries < 4; tries += 1) {
        try {
          if (!index.items[key]) return;
          store.setItem(itemKey(key), json);
          store.setItem(PREFIX, JSON.stringify(index));
          return;
        } catch (_) {
          dropOldest();
          dropOldest();
        }
      }
    },

    clear() {
      wipe(local);
      wipe(session);
      store = null;
      index = null;
    },
  };
}

function storage(name) {
  try { return typeof window !== 'undefined' ? window[name] : null; } catch (_) { return null; }
}

export const deviceCache = createDeviceCache({ local: storage('localStorage'), session: storage('sessionStorage') });
