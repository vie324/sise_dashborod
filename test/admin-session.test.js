// 管理者ログイン: 「ログインしたままにする」は 30日（画面を開くたびに延びる）、外すと 12時間。
// 管理者パスワードを変えると、それまでのログインはすべて使えなくなる。
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import bcrypt from 'bcryptjs';
import { createMockClient } from '../scripts/dev/supabase-mock.mjs';

let auth;
let sign;
let dbHandler;
const PASSWORD = 'test-pass-1234';

before(async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sise-admin-session-')), 'db.json');
  globalThis.__SISE_SUPABASE_MOCK__ = createMockClient(file);
  process.env.SISE_ADMIN_PASSWORD_HASH = bcrypt.hashSync(PASSWORD, 4);
  auth = await import('../api/_lib/auth.js');
  sign = await import('../api/_lib/sign.js');
  dbHandler = (await import('../api/db/index.js')).default;
});

function fakeRes() {
  return {
    code: 200, body: null, headers: {},
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    status(c) { this.code = c; return this; },
    json(b) { this.body = b; return this; },
    end() { return this; },
  };
}
const cookieOf = (res) => String(res.headers['set-cookie'] || '');
const tokenOf = (cookie) => decodeURIComponent((cookie.match(/sise_admin_session=([^;]*)/) || [])[1] || '');
const reqWith = (token) => ({ headers: { cookie: `sise_admin_session=${encodeURIComponent(token)}` } });
const payloadOf = (token) => sign.verifyToken(token).payload;

async function login(remember) {
  const res = fakeRes();
  await dbHandler({ method: 'POST', query: { table: 'auth' }, headers: {}, body: { action: 'login', password: PASSWORD, ...(remember === undefined ? {} : { remember }) } }, res);
  return res;
}

test('ログインしたままにする: 30日の cookie。外す・送られない時は 12時間', async () => {
  const kept = await login(true);
  assert.equal(kept.body.success, true);
  assert.equal(kept.body.remember, true);
  assert.match(cookieOf(kept), /Max-Age=2592000;/);
  assert.match(cookieOf(kept), /HttpOnly/);
  const p = payloadOf(tokenOf(cookieOf(kept)));
  assert.equal(p.exp - p.iat, 30 * 24 * 60 * 60);
  assert.equal(p.rm, 1);
  assert.equal(auth.verifyAdminSession(reqWith(tokenOf(cookieOf(kept)))).remember, true);

  for (const res of [await login(false), await login(undefined)]) {
    assert.match(cookieOf(res), /Max-Age=43200;/);
    const q = payloadOf(tokenOf(cookieOf(res)));
    assert.equal(q.exp - q.iat, 12 * 60 * 60);
    assert.equal(auth.verifyAdminSession(reqWith(tokenOf(cookieOf(res)))).remember, false);
  }
});

test('ログインしたままにする: 発行から 1日たっていれば、画面を開いた時（セッションの確認）に 30日で発行し直す', async () => {
  const realNow = Date.now;
  const start = Date.parse('2026-12-01T10:00:00Z');
  try {
    Date.now = () => start;
    const token = auth.signAdminSession('admin', { remember: true });
    // 発行した日のうちは発行し直さない
    Date.now = () => start + 2 * 60 * 60 * 1000;
    let res = fakeRes();
    await dbHandler({ method: 'GET', query: { table: 'auth' }, ...reqWith(token) }, res);
    assert.equal(res.body.authenticated, true);
    assert.equal(cookieOf(res), '');
    // 25日後（期限の 5日前）に開くと、そこから 30日に延びる
    Date.now = () => start + 25 * 24 * 60 * 60 * 1000;
    res = fakeRes();
    await dbHandler({ method: 'GET', query: { table: 'auth' }, ...reqWith(token) }, res);
    assert.equal(res.body.authenticated, true);
    const renewed = payloadOf(tokenOf(cookieOf(res)));
    assert.equal(renewed.exp, Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60);
    assert.match(cookieOf(res), /Max-Age=2592000;/);
    // 12時間のログインは延ばさない
    Date.now = () => start;
    const short = auth.signAdminSession('admin', { remember: false });
    Date.now = () => start + 11 * 60 * 60 * 1000;
    assert.equal(auth.renewAdminSession(fakeRes(), auth.verifyAdminSession(reqWith(short))), false);
  } finally {
    Date.now = realNow;
  }
});

test('管理者パスワードを変えると、それまでのログインは使えない（版の無い前の形のログインは期限まで使える）', () => {
  const token = auth.signAdminSession('admin', { remember: true });
  assert.equal(auth.verifyAdminSession(reqWith(token)).authenticated, true);
  const before = process.env.SISE_ADMIN_PASSWORD_HASH;
  try {
    process.env.SISE_ADMIN_PASSWORD_HASH = bcrypt.hashSync('new-password-5678', 4);
    assert.deepEqual(auth.verifyAdminSession(reqWith(token)), { authenticated: false, reason: 'password_changed' });
    const legacy = sign.signToken({ sub: 'admin', usr: 'admin' }, 12 * 60 * 60);
    assert.equal(auth.verifyAdminSession(reqWith(legacy)).authenticated, true);
  } finally {
    process.env.SISE_ADMIN_PASSWORD_HASH = before;
  }
});

test('管理者ログイン: 5回まちがえると 1分は試せない（正しいパスワードでも）。1分たてば試せる', async () => {
  const realNow = Date.now;
  const start = Date.parse('2026-12-02T10:00:00Z');
  const attempt = async (password) => {
    const res = fakeRes();
    await dbHandler({ method: 'POST', query: { table: 'auth' }, headers: {}, body: { action: 'login', password } }, res);
    return res.body;
  };
  try {
    Date.now = () => start;
    for (let i = 0; i < 5; i += 1) assert.match((await attempt(`wrong-${i}`)).error, /正しくありません/);
    const blocked = await attempt(PASSWORD);
    assert.match(blocked.error, /試行回数の上限/);
    Date.now = () => start + 61 * 1000;
    assert.equal((await attempt(PASSWORD)).success, true);
  } finally {
    Date.now = realNow;
  }
});

test('セッションの確認: 「ログインしたままにする」端末かを返す（画面は、そうでない共用の端末に数字を残さない）', async () => {
  const state = async (headers) => {
    const res = fakeRes();
    await dbHandler({ method: 'GET', query: { table: 'auth' }, headers: {}, ...headers }, res);
    return res.body;
  };
  assert.deepEqual([(await state(reqWith(tokenOf(cookieOf(await login(true)))))).remember], [true]);
  const shared = await state(reqWith(tokenOf(cookieOf(await login(false)))));
  assert.deepEqual([shared.authenticated, shared.remember], [true, false]);
  const none = await state({});
  assert.deepEqual([none.authenticated, none.remember], [false, false]);
});
