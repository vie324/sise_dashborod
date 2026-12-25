// 端末に残す前回の数字（開いた直後に見せる用）: 残すもの・持ち主・期限・ログアウト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canKeep, createDeviceCache, toKept } from '../src/lib/persist.js';

/** localStorage と同じ形の入れ物。limit: 入る文字数（超えると例外） */
function fakeStorage(limit = Infinity) {
  const map = new Map();
  const size = () => [...map].reduce((s, [k, v]) => s + k.length + v.length, 0);
  return {
    get length() { return map.size; },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem(k, v) {
      const before = map.get(k);
      map.set(k, String(v));
      if (size() > limit) {
        if (before === undefined) map.delete(k); else map.set(k, before);
        throw new Error('QuotaExceededError');
      }
    },
    removeItem: (k) => { map.delete(k); },
    dump: () => [...map].map(([k, v]) => `${k}=${v}`).join('\n'),
    keys: () => [...map.keys()],
  };
}
function setup(opts = {}) {
  const local = fakeStorage(opts.limit);
  const session = fakeStorage();
  const clock = { now: Date.parse('2026-12-01T00:00:00Z') };
  const make = (o = {}) => createDeviceCache({ local, session, build: 'v1', now: () => clock.now, ...opts, ...o });
  return { local, session, clock, make, cache: make() };
}
const ADMIN = { owner: 'admin', persistent: true };

test('残すのは月のまとめ・推移・目標・店舗の一覧だけ。お客様や個人の記録が入るものは残さない', () => {
  for (const k of ['summary:2026-12:all', 'trend:2026-12:all:6', 'goals:2026-12', 'goals:special', 'stores:active']) assert.equal(canKeep(k), true, k);
  for (const k of ['leads:2026-12:all', 'leadReasons:2026-12:all:1', 'cashbook:unclosed', 'mandala:activity', 'visits:store-1', 'goals:quarter:2026-10', 'staff:all']) assert.equal(canKeep(k), false, k);
});

test('お客様の氏名・顧客番号は落としてから残す', () => {
  const kept = toKept({ staff: [{ name: '担当', crossStore: [{ customerName: '秘密 花子', customerNumber: 'K9001', month: '2026-12' }] }] });
  assert.ok(!kept.includes('秘密') && !kept.includes('K9001'));
  assert.ok(kept.includes('担当') && kept.includes('2026-12'));

  const { cache, local } = setup();
  cache.start(ADMIN);
  cache.save('summary:2026-12:all', { x: { customerName: '秘密 花子' }, total: 5 });
  cache.save('leads:2026-12:all', { rows: [{ customerName: '秘密 花子' }] });
  assert.ok(!local.dump().includes('秘密'));
  assert.equal(local.keys().filter((k) => k.includes('leads')).length, 0);
});

test('次に開いた時は、権限と前回の数字をすぐ返す。ほかの持ち主・ほかの版・14日より前のものは使わない', () => {
  const { cache, make, clock } = setup();
  cache.start({ ...ADMIN, access: { role: 'owner' } });
  cache.save('summary:2026-12:all', { total: 1 });
  const at = clock.now;
  clock.now += 60000;
  assert.deepEqual(make().resume('admin'), { access: { role: 'owner' }, items: [{ key: 'summary:2026-12:all', data: { total: 1 }, at }] });
  assert.equal(make().resume('st-sato'), null);
  assert.equal(make({ build: 'v2' }).resume('admin'), null);
  clock.now += 15 * 86400000;
  assert.equal(make().resume('admin'), null);
});

test('持ち主が変わったら、前の人の数字は消してから始める', () => {
  const { cache, make, local } = setup();
  cache.start(ADMIN);
  cache.save('summary:2026-12:all', { total: 999 });
  const next = make();
  assert.deepEqual(next.start({ owner: 'st-sato', persistent: true }), []);
  assert.ok(!local.dump().includes('999'));
});

test('共用の端末（ログインしたままにしない）では、タブを閉じると消える所に置き、前に残した分は消す', () => {
  const { cache, make, local, session } = setup();
  cache.start(ADMIN);
  cache.save('summary:2026-12:all', { total: 7 });
  const next = make();
  assert.deepEqual(next.start({ owner: 'admin', persistent: false }), []);
  assert.equal(local.keys().length, 0);
  next.save('summary:2026-12:all', { total: 8 });
  assert.ok(session.dump().includes('"total":8'));
  assert.equal(local.keys().length, 0);
  assert.equal(make().resume('admin'), null); // サーバーに確かめる前には見せない
});

test('ログアウトですべて消え、その後は残さない。ほかのアプリの設定には触れない', () => {
  const { cache, local, session } = setup();
  local.setItem('sise_theme', 'dark');
  cache.start(ADMIN);
  cache.save('summary:2026-12:all', { total: 7 });
  cache.clear();
  assert.deepEqual(local.keys(), ['sise_theme']);
  assert.equal(session.keys().length, 0);
  cache.save('summary:2026-12:all', { total: 7 });
  assert.deepEqual(local.keys(), ['sise_theme']);
});

test('数が増えすぎた・端末の空きが足りない時は、古いものから消す', () => {
  const { cache, make, clock } = setup({ maxItems: 3 });
  cache.start(ADMIN);
  for (let m = 1; m <= 5; m += 1) { clock.now += 1000; cache.save(`summary:2026-0${m}:all`, { m }); }
  assert.deepEqual(make().resume('admin').items.map((x) => x.data.m), [3, 4, 5]);

  const small = setup({ limit: 700 });
  small.cache.start(ADMIN);
  for (let m = 1; m <= 5; m += 1) { small.clock.now += 1000; small.cache.save(`summary:2026-0${m}:all`, { m, pad: 'x'.repeat(150) }); }
  const left = small.make().resume('admin').items.map((x) => x.data.m);
  assert.ok(left.length >= 1 && left.length < 5 && left.includes(5), String(left));
});

test('壊れた内容・使えない保存先でも落ちない', () => {
  const { cache, make, local } = setup();
  cache.start(ADMIN);
  cache.save('summary:2026-12:all', { total: 1 });
  cache.save('trend:2026-12:all:6', { ok: true });
  local.setItem('sise_cache_v1|summary:2026-12:all', '{こわれた');
  assert.deepEqual(make().resume('admin').items.map((x) => x.key), ['trend:2026-12:all:6']);
  local.setItem('sise_cache_v1', 'xx');
  assert.equal(make().resume('admin'), null);
  const none = createDeviceCache({ local: null, session: null, build: 'v1' });
  assert.equal(none.resume('admin'), null);
  assert.deepEqual(none.start(ADMIN), []);
  none.save('summary:2026-12:all', { total: 1 });
  none.clear();
});
