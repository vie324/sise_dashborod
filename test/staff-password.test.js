// スタッフ URL のパスワード: bcrypt のハッシュで保存し、前の形（そのままの文字）は照合できた時・
// 管理者がスタッフ一覧を開いた時にハッシュに置き換える。一覧の API はパスワードもハッシュも返さない。
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createMockClient } from '../scripts/dev/supabase-mock.mjs';

let db;
let master;
const stored = async (id) => (await db.from('staff').select('password').eq('id', id).maybeSingle()).data.password;

before(async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sise-staff-pw-')), 'db.json');
  db = createMockClient(file);
  globalThis.__SISE_SUPABASE_MOCK__ = db;
  master = await import('../api/_lib/db-handlers-master.js');
});

test('パスワードを付ける・変える: ハッシュで保存し、正しいパスワードだけ通す。空にするとパスワード無し', async () => {
  const r = await master.staffPost({ action: 'updateStaff', staffId: 'st-sato', updates: { password: 'sato-2468' } }, null);
  assert.equal(r.success, true);
  const saved = await stored('st-sato');
  assert.notEqual(saved, 'sato-2468');
  assert.equal(master.isPasswordHash(saved), true);
  assert.deepEqual(await master.verifyStaffPassword('st-sato', 'sato-2468'), { ok: true });
  assert.equal((await master.verifyStaffPassword('st-sato', 'sato-2469')).ok, false);
  // まとめて保存（追加）でもハッシュ
  await master.staffPost({ action: 'saveStaff', staff: [{ id: 'st-new', name: '新人 花子', role: 'staff', password: 'new-1357', storeIds: ['store-1'] }] }, null);
  assert.equal(master.isPasswordHash(await stored('st-new')), true);
  assert.deepEqual(await master.verifyStaffPassword('st-new', 'new-1357'), { ok: true });
  // 空にするとパスワード無し（誰でも開ける）
  await master.staffPost({ action: 'updateStaff', staffId: 'st-sato', updates: { password: '' } }, null);
  assert.equal(await stored('st-sato'), '');
  assert.deepEqual(await master.verifyStaffPassword('st-sato', ''), { ok: true });
});

test('前の形（そのままの文字）のパスワード: 照合できたらハッシュに置き換え、その後もそのパスワードで開ける', async () => {
  assert.equal(await stored('st-ito'), '1234'); // 疑似 DB の初めの値
  assert.equal((await master.verifyStaffPassword('st-ito', '1235')).ok, false);
  assert.equal(await stored('st-ito'), '1234'); // 違うパスワードでは置き換えない
  assert.deepEqual(await master.verifyStaffPassword('st-ito', '1234'), { ok: true });
  const saved = await stored('st-ito');
  assert.equal(master.isPasswordHash(saved), true);
  assert.deepEqual(await master.verifyStaffPassword('st-ito', '1234'), { ok: true });
  assert.equal((await master.verifyStaffPassword('st-ito', '12345')).ok, false);
});

test('管理者・オーナーがスタッフ一覧を開くと、前の形のパスワードをハッシュにする（一覧にはパスワードもハッシュも出さない）', async () => {
  await db.from('staff').update({ password: 'tanaka-plain' }).eq('id', 'st-tanaka');
  // スタッフが開いた時は置き換えない
  const STAFF = { valid: true, staffId: 'st-tanaka', role: 'staff', storeIds: ['store-2'], name: '田中' };
  await master.staffGet({}, STAFF);
  assert.equal(await stored('st-tanaka'), 'tanaka-plain');
  const list = await master.staffGet({}, null);
  assert.equal(master.isPasswordHash(await stored('st-tanaka')), true);
  const row = list.staff.find((s) => s.id === 'st-tanaka');
  assert.equal(row.hasPassword, true);
  const json = JSON.stringify(list);
  assert.equal(json.includes('tanaka-plain') || json.includes('$2'), false);
  assert.deepEqual(await master.verifyStaffPassword('st-tanaka', 'tanaka-plain'), { ok: true });
});

test('5回まちがえると 1分は試せない（ハッシュの照合でも同じ）', async () => {
  await master.staffPost({ action: 'updateStaff', staffId: 'st-suzuki', updates: { password: 'suzuki-0000' } }, null);
  for (let i = 0; i < 5; i += 1) assert.equal((await master.verifyStaffPassword('st-suzuki', `x${i}`)).ok, false);
  const blocked = await master.verifyStaffPassword('st-suzuki', 'suzuki-0000');
  assert.equal(blocked.ok, false);
  assert.match(blocked.error, /試行回数の上限/);
  // 1分たてば、正しいパスワードで開ける
  const realNow = Date.now;
  const later = realNow() + 61 * 1000;
  try {
    Date.now = () => later;
    assert.deepEqual(await master.verifyStaffPassword('st-suzuki', 'suzuki-0000'), { ok: true });
  } finally {
    Date.now = realNow;
  }
});
