// si'se Dashboard — E2E smoke tests
// 目的: デプロイ直後に最小限の動作確認を自動化
//       (詳細テストは手動・ステージング環境で)
//
// 実行:
//   PLAYWRIGHT_BASE_URL=https://your-preview.vercel.app npx playwright test

import { test, expect } from '@playwright/test';

test.describe('基本起動', () => {
  test('ダッシュボードが表示される (admin mode, ?v= 無し)', async ({ page }) => {
    await page.goto('/');
    // アプリタイトルが head に入っているはず
    await expect(page).toHaveTitle(/si'se/i);
    // React がマウントして起動画面 (#boot) が消えるまで待機
    // (ログイン画面 or ダッシュボードのどちらかが出る)
    await page.waitForFunction(() => !document.getElementById('boot'), { timeout: 15000 });
    await expect(page.locator('h1').first()).toBeVisible();
  });

  test('売上分析に「新規の内訳と媒体別の契約率」が出る（ホームの新規数から開く URL）', async ({ page }) => {
    await page.goto('/#/sales?focus=new');
    const card = page.getByRole('heading', { name: '新規の内訳と媒体別の契約率' });
    const login = page.getByRole('heading', { name: '管理者ログイン' });
    await expect(card.or(login)).toBeVisible({ timeout: 20000 });
    // 管理者ログインが必要な環境（REQUIRE_ADMIN_AUTH=true）では、ここから先は確かめない
    test.skip(await login.isVisible(), '管理者ログインが必要な環境');
    await expect(page.getByRole('heading', { name: '新規の内訳', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: '媒体別の契約率', exact: true })).toBeVisible();
    await expect(page.getByText('3経路の合計')).toBeVisible();
  });

  test('新規台帳が開き、新規のお客様の一覧（または空の表示）が出る', async ({ page }) => {
    await page.goto('/#/leads');
    const title = page.getByRole('heading', { name: '新規台帳', exact: true }).first();
    const login = page.getByRole('heading', { name: '管理者ログイン' });
    await expect(title.or(login)).toBeVisible({ timeout: 20000 });
    test.skip(await login.isVisible(), '管理者ログインが必要な環境');
    // 絞り込み（すべて・未記録・契約・契約なし）
    await expect(page.getByRole('tab', { name: /未記録/ })).toBeVisible({ timeout: 20000 });
    // 未契約の理由のタブ
    await page.getByRole('tab', { name: /未契約の理由/ }).click();
    await expect(page.getByRole('heading', { name: '理由ごとの人数' })).toBeVisible({ timeout: 20000 });
  });

  test('月を選ぶと URL に入り、別の画面へ移っても同じ月のまま', async ({ page }) => {
    await page.goto('/#/sales');
    const prev = page.getByRole('button', { name: '前の月' }).filter({ visible: true }).first();
    const login = page.getByRole('heading', { name: '管理者ログイン' });
    await expect(prev.or(login)).toBeVisible({ timeout: 20000 });
    test.skip(await login.isVisible(), '管理者ログインが必要な環境');
    await prev.click();
    await expect(page).toHaveURL(/#\/sales\?m=\d{4}-\d{2}/);
    const picked = new URL(page.url()).hash.split('m=')[1];
    await page.locator('a[href^="#/incentives"]').filter({ visible: true }).first().click();
    await expect(page).toHaveURL(new RegExp(`#/incentives\\?m=${picked}`));
  });

  test('検索（虫めがね）から画面を移れる。スマホの「戻る」は、画面を移らずに検索だけを閉じる', async ({ page }) => {
    await page.goto('/#/');
    const open = page.getByRole('button', { name: /検索/ }).filter({ visible: true }).first();
    const login = page.getByRole('heading', { name: '管理者ログイン' });
    await expect(open.or(login)).toBeVisible({ timeout: 20000 });
    test.skip(await login.isVisible(), '管理者ログインが必要な環境');
    await open.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await page.goBack();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/#\/(\?.*)?$/);
    await open.click();
    await dialog.getByRole('combobox').fill('しんきだいちょう'); // ひらがなでも探せる
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#\/leads/);
    await expect(dialog).toBeHidden();
  });

  test('施術ツールの骨格図に書き込める（書く → 元に戻すが使える → 閉じると書き込みの数が出る）', async ({ page }) => {
    await page.addInitScript(() => { try { localStorage.setItem('sise_care_tool', 'counseling'); } catch (_) { /* noop */ } });
    await page.goto('/#/care');
    const open = page.getByRole('button', { name: '全身（正面）に書き込む' });
    const login = page.getByRole('heading', { name: '管理者ログイン' });
    await expect(open.or(login)).toBeVisible({ timeout: 20000 });
    test.skip(await login.isVisible(), '管理者ログインが必要な環境');
    await open.click();
    const canvas = page.getByRole('img', { name: '全身（正面）に書き込む' });
    await expect(canvas).toBeVisible();
    const box = await canvas.boundingBox();
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.4, { steps: 8 });
    await page.mouse.up();
    await expect(page.getByRole('button', { name: '元に戻す' })).toBeEnabled();
    await page.getByRole('button', { name: '骨格図を閉じる' }).click();
    await expect(open.locator('span[title^="書き込み"]')).toHaveText('1');
  });

  test('骨格図の「まとめて」: 図のまわりの余白に書ける・拡大と全体に戻すができる', async ({ page }) => {
    await page.addInitScript(() => { try { localStorage.setItem('sise_care_tool', 'counseling'); } catch (_) { /* noop */ } });
    await page.goto('/#/care');
    const open = page.getByRole('button', { name: '全身（正面・横・背中）に書き込む' });
    const login = page.getByRole('heading', { name: '管理者ログイン' });
    await expect(open.or(login)).toBeVisible({ timeout: 20000 });
    test.skip(await login.isVisible(), '管理者ログインが必要な環境');
    await open.click();
    const canvas = page.getByRole('img', { name: '全身（正面・横・背中）に書き込む' });
    await expect(canvas).toBeVisible();
    // 画面の左上の隅（図の外の余白）に書く
    const box = await canvas.boundingBox();
    await page.mouse.move(box.x + box.width * 0.03, box.y + box.height * 0.04);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.08, { steps: 8 });
    await page.mouse.up();
    await expect(page.getByRole('button', { name: '元に戻す' })).toBeEnabled();
    const saved = await page.evaluate(() => JSON.parse(sessionStorage.getItem('sise_counseling_sketch_v1')));
    const [x, y] = saved.views['body-all'][0].points[0];
    expect(x < 0 || y < 0).toBe(true); // 図の並びの外（余白）の点として残る
    const reset = page.getByRole('button', { name: '全体を表示' });
    await expect(reset).toHaveText('100%');
    await page.getByRole('button', { name: '拡大' }).click();
    await expect(reset).toHaveText('150%');
    await reset.click();
    await expect(reset).toHaveText('100%');
    await page.getByRole('button', { name: '骨格図を閉じる' }).click();
    await expect(open.locator('span[title^="書き込み"]')).toHaveText('1');
  });

  test('ビルド成果物 (JS / CSS) が配信される', async ({ request }) => {
    const js = await request.get('/assets/app.js');
    expect(js.status()).toBe(200);
    const css = await request.get('/assets/app.css');
    expect(css.status()).toBe(200);
  });

  test('manifest.json が返される', async ({ request }) => {
    const resp = await request.get('/manifest.json');
    expect(resp.status()).toBe(200);
    const data = await resp.json();
    expect(data.name).toContain("si'se");
    expect(data.icons.length).toBeGreaterThan(0);
  });

  test('service worker が返される', async ({ request }) => {
    const resp = await request.get('/sw.js');
    expect(resp.status()).toBe(200);
    const body = await resp.text();
    expect(body).toContain('CACHE_NAME');
  });
});

test.describe('API smoke', () => {
  test('GET /api/db?table=auth (session 状態)', async ({ request }) => {
    const resp = await request.get('/api/db?table=auth');
    // 200 + requiresAuth/authenticated フィールドが返る想定
    expect(resp.status()).toBe(200);
    const data = await resp.json();
    expect(data).toHaveProperty('requiresAuth');
    expect(data).toHaveProperty('authenticated');
  });

  test('GET /api/db?table=INVALID は 400', async ({ request }) => {
    const resp = await request.get('/api/db?table=NO_SUCH_TABLE');
    expect(resp.status()).toBe(400);
    const data = await resp.json();
    expect(data.error).toContain('不明なtable');
    expect(Array.isArray(data.available)).toBeTruthy();
  });

  test('POST /api/db?table=auth action=login は未設定時 error', async ({ request }) => {
    // SISE_ADMIN_PASSWORD_HASH が未設定の環境では error が返る想定
    // 設定済み環境でも「パスワードが正しくありません」が返って 200 内 error として
    // 受け取る (login アクション自体は 200 を返し、body.error で失敗を示す)
    const resp = await request.post('/api/db?table=auth', {
      data: { action: 'login', password: 'obviously_wrong_password_' + Date.now() },
    });
    const data = await resp.json();
    // どちらのシナリオでも error フィールドがあるはず
    expect(data.error).toBeTruthy();
  });
});

test.describe('静的アセット', () => {
  test('骨格図（カルテの図 5枚）が配信される', async ({ request }) => {
    for (const name of ['body-front', 'body-side', 'body-back', 'head-front', 'head-side']) {
      const resp = await request.get(`/images/karte/${name}.png`);
      expect(resp.status(), name).toBe(200);
      expect(resp.headers()['content-type']).toContain('image/png');
    }
  });

  test('PWA アイコン 192/512 が配信される', async ({ request }) => {
    const r192 = await request.get('/images/icon-192.png');
    expect(r192.status()).toBe(200);
    expect(r192.headers()['content-type']).toContain('image/png');
    const r512 = await request.get('/images/icon-512.png');
    expect(r512.status()).toBe(200);
  });
});

test.describe('SalonOne 連携 API', () => {
  test('GET /api/salonone?action=status は live / demo を返す', async ({ request }) => {
    const resp = await request.get('/api/salonone?action=status');
    // REQUIRE_ADMIN_AUTH=true の環境では 401 になる
    if (resp.status() === 401) return;
    expect(resp.status()).toBe(200);
    const data = await resp.json();
    expect(['live', 'demo']).toContain(data.mode);
    expect(data.rules.startMonth).toBe('2026-11');
  });

  test('不明な action は 400', async ({ request }) => {
    const resp = await request.get('/api/salonone?action=NO_SUCH_ACTION');
    if (resp.status() === 401) return;
    expect(resp.status()).toBe(400);
  });

  test('出納帳の現金売上（action=cash）は店舗の指定が無ければ 400', async ({ request }) => {
    const resp = await request.get('/api/salonone?action=cash&storeId=all');
    if (resp.status() === 401) return;
    expect(resp.status()).toBe(400);
  });

  test('インセンティブの確定は POST だけ', async ({ request }) => {
    const resp = await request.get('/api/salonone?action=closePeriod');
    if (resp.status() === 401) return;
    expect(resp.status()).toBe(405);
  });

  test('確定したインセンティブは一般の設定（dashConfig）から読めない', async ({ request }) => {
    const resp = await request.get('/api/db?table=dashConfig&key=incentive.close.2026-11');
    const data = await resp.json();
    expect(data.error).toBeTruthy();
  });

  test('系列店での契約: 登録・削除は POST だけ、月の指定が無い一覧は 400、記録は dashConfig から読めない', async ({ request }) => {
    const add = await request.get('/api/salonone?action=crossAdd');
    if (add.status() === 401) return;
    expect(add.status()).toBe(405);
    expect((await request.get('/api/salonone?action=crossDelete')).status()).toBe(405);
    expect((await request.get('/api/salonone?action=cross&month=2026-13')).status()).toBe(200); // 月が正しくなければ今月
    expect((await request.get('/api/salonone?action=crossCandidates&storeId=all&date=2026-11-01')).status()).toBe(400);
    const cfg = await (await request.get('/api/db?table=dashConfig&key=incentive.cross.2026-11')).json();
    expect(cfg.error).toBeTruthy();
  });

  test('新規台帳: 記録は POST だけ、一覧に SalonOne の顧客IDを返さない、記録は dashConfig から読めない', async ({ request }) => {
    const save = await request.get('/api/salonone?action=saveLead');
    if (save.status() === 401) return;
    expect(save.status()).toBe(405);
    const list = await request.get('/api/salonone?action=leads&month=2026-11&storeId=all');
    expect(list.status()).toBe(200);
    const data = await list.json();
    expect(Array.isArray(data.rows)).toBe(true);
    expect(JSON.stringify(data)).not.toContain('customerId');
    const cfg = await (await request.get('/api/db?table=dashConfig&key=newcust.2026-11.store-1')).json();
    expect(cfg.error).toBeTruthy();
  });

  test('未契約の理由: 理由ごとの人数（選択肢すべて）と一覧を返し、SalonOne の顧客IDは返さない', async ({ request }) => {
    const resp = await request.get('/api/salonone?action=leadReasons&month=2026-11&months=3&storeId=all');
    if (resp.status() === 401) return;
    expect(resp.status()).toBe(200);
    const data = await resp.json();
    expect(data.monthList).toEqual(['2026-09', '2026-10', '2026-11']);
    expect(data.reasons.map((r) => r.label)).toContain('必要性を感じさせられなかった');
    expect(Array.isArray(data.rows)).toBe(true);
    expect(JSON.stringify(data)).not.toContain('customerId');
  });

  test('不正な staff token は 401', async ({ request }) => {
    const fakeToken = btoa(JSON.stringify({ id: 's1', n: 'fake', r: 'staff', sid: ['x'] })) + '.invalidsig';
    const resp = await request.get('/api/salonone?action=summary', {
      headers: { 'X-Staff-Token': fakeToken, 'X-Staff-Id': 's1' },
    });
    expect(resp.status()).toBe(401);
  });
});

test.describe('カウンセリング（SalonOne の本日のお客様・Google フォーム）API', () => {
  test('GET /api/salonone?action=visits は店舗の指定が無ければ 400', async ({ request }) => {
    const resp = await request.get('/api/salonone?action=visits');
    if (resp.status() === 401) return;
    expect(resp.status()).toBe(400);
    const data = await resp.json();
    expect(data.error).toBeTruthy();
  });

  test('GET /api/db?table=counseling&action=stores は連携状態を返し、GAS の URL は返さない', async ({ request }) => {
    const resp = await request.get('/api/db?table=counseling&action=stores');
    if (resp.status() === 401) return;
    expect(resp.status()).toBe(200);
    const data = await resp.json();
    expect(typeof data.configured).toBe('boolean');
    expect(Array.isArray(data.stores)).toBe(true);
    expect(JSON.stringify(data)).not.toContain('script.google.com');
  });

  test('一般の設定（dashConfig）からカウンセリングフォームの設定は読めない', async ({ request }) => {
    const resp = await request.get('/api/db?table=dashConfig&key=counseling.config');
    if (resp.status() === 401) return;
    const data = await resp.json();
    expect(data.error).toBeTruthy();
  });
});

test.describe('認証・権限', () => {
  test('不正な staff token は 401', async ({ request }) => {
    // 偽造された signed token (payload.signature 不一致)
    const fakeToken = btoa(JSON.stringify({ id: 's1', n: 'fake', r: 'staff', sid: ['x'] })) + '.invalidsig';
    const resp = await request.get('/api/db?table=cashbook', {
      headers: { 'X-Staff-Token': fakeToken, 'X-Staff-Id': 's1' },
    });
    expect(resp.status()).toBe(401);
    const data = await resp.json();
    expect(data.error).toContain('認証エラー');
  });
});

test.describe('マンダラ API', () => {
  test('不正な staff token は 401', async ({ request }) => {
    const fakeToken = btoa(JSON.stringify({ id: 's1', n: 'fake', r: 'staff', sid: ['x'] })) + '.invalidsig';
    const resp = await request.get('/api/mandala?action=me', { headers: { 'X-Staff-Token': fakeToken, 'X-Staff-Id': 's1' } });
    expect(resp.status()).toBe(401);
  });

  test('管理者モードは自分のチャートを持たず、不明な action は 400', async ({ request }) => {
    const resp = await request.get('/api/mandala?action=me');
    if (resp.status() === 401) return; // REQUIRE_ADMIN_AUTH=true の環境
    expect(resp.status()).toBe(200);
    const data = await resp.json();
    expect(data.viewer.kind).toBe('admin');
    expect(data.viewer.canHaveChart).toBe(false);
    const bad = await request.get('/api/mandala?action=NO_SUCH_ACTION');
    expect(bad.status()).toBe(400);
  });

  test('一般の設定（dashConfig）からマンダラの共有設定は変えられない', async ({ request }) => {
    const resp = await request.post('/api/db?table=dashConfig', { data: { action: 'set', key: 'mandala.settings', value: { sharingScope: 'all' } } });
    if (resp.status() === 401) return;
    const data = await resp.json();
    expect(data.error).toBeTruthy();
  });
});
