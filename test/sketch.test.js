// 骨格図への書き込み（施術ツール > カウンセリング）: 点の足し方・消しゴムの当たり・保存してあった線の読み直し・描き方
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addPoint, hitStrokes, cleanStrokes, drawStroke, MAX_POINTS, MAX_STROKES, MARKER } from '../src/features/care/sketch/strokes.js';
import { SKETCH_VIEWS, viewById, viewTitle } from '../src/features/care/sketch/views.js';
import fs from 'node:fs';

test('骨格図: カルテの 5つの図（全身の正面・横・背中、頭の正面・横）があり、画像の大きさが合っている', () => {
  assert.deepEqual(SKETCH_VIEWS.map(viewTitle), ['全身（正面）', '全身（横）', '全身（背中）', '頭（正面）', '頭（横）']);
  for (const v of SKETCH_VIEWS) {
    const buf = fs.readFileSync(new URL(`../public${v.src}`, import.meta.url));
    // PNG の IHDR（幅・高さ）
    assert.deepEqual([buf.readUInt32BE(16), buf.readUInt32BE(20)], [v.w, v.h], v.id);
  }
  // 正面は向かって左がお客様の右、背中はその逆
  assert.deepEqual(viewById('body-front').sides, ['右', '左']);
  assert.deepEqual(viewById('body-back').sides, ['左', '右']);
  assert.equal(viewById('no-such').id, 'body-front');
});

test('点を足す: 0〜1 に収めて小数 4桁、前の点に近すぎる点は足さない（横の距離は図の縦横の比でそろえる）', () => {
  const pts = [];
  assert.equal(addPoint(pts, 0.123456, 1.5), true);
  assert.deepEqual(pts, [[0.1235, 1]]);
  assert.equal(addPoint(pts, 0.124, 1, 0.01), false); // 近すぎる
  assert.equal(addPoint(pts, 0.2, 1, 0.01, 0.3), true); // 横に 0.0765 × 0.3 = 0.023 離れている
  assert.equal(addPoint(pts, -1, 0.5), true);
  assert.deepEqual(pts[2], [0, 0.5]);
  const many = [];
  for (let i = 0; i < MAX_POINTS + 10; i += 1) addPoint(many, i / (MAX_POINTS * 2), 0.5);
  assert.equal(many.length, MAX_POINTS);
});

test('消しゴム: 線の近く（線の太さの半分を含む）を通ると当たり、離れていれば当たらない', () => {
  const strokes = [
    { tool: 'pen', color: '#e0312b', width: 0.01, points: [[0.1, 0.1], [0.9, 0.1]] }, // 横線
    { tool: 'pen', color: '#1d6fd8', width: 0.01, points: [[0.5, 0.5]] }, // 点
    { tool: 'marker', color: '#178a4c', width: MARKER.width, points: [[0.1, 0.9], [0.1, 0.95]] },
  ];
  assert.deepEqual(hitStrokes(strokes, 0.5, 0.11, 0.005), [0]);
  assert.deepEqual(hitStrokes(strokes, 0.5, 0.2, 0.005), []);
  assert.deepEqual(hitStrokes(strokes, 0.505, 0.5, 0.005), [1]);
  assert.deepEqual(hitStrokes(strokes, 0.12, 0.92, 0.005), [2]); // マーカーは太いので少し離れても当たる
  // 図の幅が高さの半分なら、横に 0.04 離れた点は高さの単位で 0.02 離れている
  assert.deepEqual(hitStrokes([strokes[1]], 0.54, 0.5, 0.012, 0.5), []);
  assert.deepEqual(hitStrokes([strokes[1]], 0.54, 0.5, 0.017, 0.5), [0]);
});

test('保存してあった線を読み直す: 形のおかしい線は捨て、数と点を上限までにする', () => {
  const ok = { tool: 'pen', color: '#e0312b', width: 0.006, points: [[0.1, 0.2], [0.3, 0.4]] };
  const list = cleanStrokes([
    ok,
    { tool: 'marker', color: '#1d6fd8', width: 0.03, points: [[2, -1], ['x', 1], [0.5, 0.5]] },
    { tool: 'pen', color: 'red', width: 0.006, points: [[0.1, 0.1]] }, // 色の形が違う
    { tool: 'pen', color: '#e0312b', width: 0, points: [[0.1, 0.1]] }, // 太さ 0
    { tool: 'pen', color: '#e0312b', width: 0.006, points: [] }, // 点が無い
    null,
  ]);
  assert.deepEqual(list, [ok, { tool: 'marker', color: '#1d6fd8', width: 0.03, points: [[1, 0], [0.5, 0.5]] }]);
  assert.deepEqual(cleanStrokes('x'), []);
  assert.equal(cleanStrokes(Array.from({ length: MAX_STROKES + 5 }, () => ok)).length, MAX_STROKES);
});

test('描き方: 点 1つは丸、2つ以上は曲線でつなぐ。マーカーは半透明', () => {
  const calls = [];
  const ctx = new Proxy({}, {
    get: (t, k) => (k in t ? t[k] : (...args) => calls.push([k, ...args])),
    set: (t, k, v) => { t[k] = v; calls.push(['set', k, v]); return true; },
  });
  drawStroke(ctx, { tool: 'pen', color: '#e0312b', width: 0.01, points: [[0.5, 0.5]] }, 200, 400);
  assert.ok(calls.some((c) => c[0] === 'arc' && c[1] === 100 && c[2] === 200 && c[3] === 2));
  calls.length = 0;
  drawStroke(ctx, { tool: 'marker', color: '#178a4c', width: 0.03, points: [[0, 0], [0.5, 0.5], [1, 1]] }, 200, 400);
  assert.ok(calls.some((c) => c[0] === 'set' && c[1] === 'globalAlpha' && c[2] === MARKER.alpha));
  assert.ok(calls.some((c) => c[0] === 'quadraticCurveTo'));
  assert.ok(calls.some((c) => c[0] === 'lineTo' && c[1] === 200 && c[2] === 400));
});

// ---- ページ（図 1つ・まとめて）・余白・拡大 ----
import { SKETCH_PAGES, pageById, pageTitle, pageLayout, strokesRect, exportRect, GAP, CAPTION_H, ASPECT_MIN, ASPECT_MAX, MARGIN_MIN } from '../src/features/care/sketch/pages.js';
import { ZOOM_MAX, ZOOM_STEP, fitRect, zoomLimits, clampCam, zoomAt, pinchCam, toStrokePoint } from '../src/features/care/sketch/camera.js';
import { drawPage } from '../src/features/care/sketch/scene.js';

const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;
const visibleRect = (cam, stage) => ({ x0: -cam.tx / cam.s, y0: -cam.ty / cam.s, x1: (stage.w - cam.tx) / cam.s, y1: (stage.h - cam.ty) / cam.s });

test('ページ: 図 1つずつの 5枚と、全身の 3つ・頭の 2つを並べた「まとめて」', () => {
  assert.deepEqual(SKETCH_PAGES.map(pageTitle),
    ['全身（正面・横・背中）', '全身（正面）', '全身（横）', '全身（背中）', '頭（正面・横）', '頭（正面）', '頭（横）']);
  // 図 1つのページの id は図の id と同じ（前からの書き込みをそのまま読む）
  for (const v of SKETCH_VIEWS) assert.equal(pageById(v.id).views.join(), v.id);
  assert.equal(pageById('no-such').id, 'body-front');
});

test('並べ方: カルテと同じ大きさの比のまま左から並べ、図の並びの高さは 1。図 1つのページは図そのものが (0,0)〜(1,1)', () => {
  const body = pageLayout('body-all');
  assert.deepEqual(body.figures.map((f) => f.view.id), ['body-front', 'body-side', 'body-back']);
  assert.equal(body.base.h, 1);
  body.figures.forEach((f, i) => {
    assert.ok(near(f.h, f.view.h / 1448), f.view.id); // 一番高い図（正面 1448px）を 1 とした高さ
    assert.ok(near(f.w / f.h, f.view.w / f.view.h), f.view.id); // 縦横の比はそのまま
    assert.ok(near(f.y, (1 - f.h) / 2), f.view.id); // 上下の真ん中をそろえる
    if (i) assert.ok(near(f.x, body.figures[i - 1].x + body.figures[i - 1].w + GAP)); // 間は GAP
  });
  const last = body.figures[2];
  assert.ok(near(body.base.w, last.x + last.w));
  assert.equal(body.captions, true);
  assert.ok(near(body.content.y1 - body.content.y0, 1 + CAPTION_H + 0.06)); // 図の名前の段の分だけ下が広い
  const head = pageLayout('head-all');
  assert.ok(near(head.figures[1].h, 825 / 846));
  const front = pageLayout('body-front');
  assert.deepEqual(front.figures.map(({ x, y, w, h }) => [x, y, w, h]), [[0, 0, 432 / 1448, 1]]);
  assert.equal(front.captions, false);
  assert.equal(pageLayout(pageById('body-front')), front); // 1回だけ計算する
});

test('紙（余白に書ける範囲）: 縦長のスマホ〜横長のパソコンで、開いた時に見えている所がすべて紙。上下左右に余白がある', () => {
  for (const p of SKETCH_PAGES) {
    const L = pageLayout(p);
    for (const aspect of [ASPECT_MIN, 0.6, 0.75, 1, 1.33, 1.7, 2, ASPECT_MAX]) {
      const stage = { w: 900 * aspect, h: 900 };
      const v = visibleRect(fitRect(L.content, stage), stage);
      const eps = 1e-9;
      assert.ok(v.x0 >= L.paper.x0 - eps && v.x1 <= L.paper.x1 + eps && v.y0 >= L.paper.y0 - eps && v.y1 <= L.paper.y1 + eps, `${p.id} ${aspect}`);
    }
    assert.ok(L.content.x0 - L.paper.x0 >= MARGIN_MIN - 1e-9 && L.paper.x1 - L.content.x1 >= MARGIN_MIN - 1e-9, p.id);
    assert.ok(L.content.y0 - L.paper.y0 >= MARGIN_MIN - 1e-9 && L.paper.y1 - L.content.y1 >= MARGIN_MIN - 1e-9, p.id);
    // 線の座標（図の並びに対する割合）で表した紙
    assert.ok(near(L.bounds.x0 * L.base.w, L.paper.x0) && near(L.bounds.x1 * L.base.w, L.paper.x1));
    assert.ok(near(L.bounds.y0, L.paper.y0) && near(L.bounds.y1, L.paper.y1));
    assert.ok(L.bounds.x0 < 0 && L.bounds.y0 < 0 && L.bounds.x1 > 1 && L.bounds.y1 > 1, p.id);
  }
});

test('余白の点: 紙の中なら 0〜1 の外にも置け、紙の外は紙の端に寄せる。読み直しも同じ（前の 0〜1 の線はそのまま）', () => {
  const L = pageLayout('body-front');
  const pts = [];
  assert.equal(addPoint(pts, -1.5, 1.2, 0, 1, L.bounds), true);
  assert.deepEqual(pts[0], [-1.5, 1.2]);
  addPoint(pts, -100, 100, 0, 1, L.bounds);
  assert.deepEqual(pts[1], [Math.round(L.bounds.x0 * 10000) / 10000, Math.round(L.bounds.y1 * 10000) / 10000]);
  const old = { tool: 'pen', color: '#e0312b', width: 0.006, points: [[0, 0], [1, 1], [0.25, 0.5]] };
  const margin = { tool: 'marker', color: '#1d6fd8', width: 0.03, points: [[-1.5, 1.2], [50, -50]] };
  const list = cleanStrokes([old, margin], L.bounds);
  assert.deepEqual(list[0], old);
  assert.deepEqual(list[1].points[0], [-1.5, 1.2]);
  assert.deepEqual(list[1].points[1], [Math.round(L.bounds.x1 * 10000) / 10000, Math.round(L.bounds.y0 * 10000) / 10000]);
});

test('拡大・移動: 開いた時は図がいっぱい。拡大は 5倍まで・縮小は紙が全部見えるまで。指の下の所は動かない。紙の外へは動かない', () => {
  const L = pageLayout('body-front');
  const stage = { w: 1024, h: 600 };
  const lim = zoomLimits(L, stage);
  const cam = clampCam(fitRect(L.content, stage), L, stage, lim);
  assert.ok(near(cam.s, lim.fit));
  assert.ok(near(cam.s * (L.content.y1 - L.content.y0), stage.h)); // 縦長の図は高さいっぱい
  assert.ok(near(lim.max, lim.fit * ZOOM_MAX));
  assert.ok(lim.min < lim.fit && near(lim.min, Math.min(stage.w / (L.paper.x1 - L.paper.x0), stage.h / (L.paper.y1 - L.paper.y0))));
  // ＋ のボタン: 真ん中を中心に 1.5倍
  const z = zoomAt(cam, ZOOM_STEP, 512, 300, lim);
  assert.ok(near(z.s, cam.s * ZOOM_STEP));
  const [bx, by] = toStrokePoint(cam, L, 512, 300);
  const [ax, ay] = toStrokePoint(z, L, 512, 300);
  assert.ok(near(bx, ax) && near(by, ay));
  assert.ok(near(zoomAt(cam, 100, 0, 0, lim).s, lim.max));
  assert.ok(near(zoomAt(cam, 0.01, 0, 0, lim).s, lim.min));
  // 紙の外へは動かない: 右へ動かしすぎても紙の左の端が画面の左の端で止まる
  const far = clampCam({ ...z, tx: 1e6 }, L, stage, lim);
  assert.ok(near(far.tx + L.paper.x0 * far.s, 0));
  const farUp = clampCam({ ...z, ty: -1e6 }, L, stage, lim);
  assert.ok(near(farUp.ty + L.paper.y1 * farUp.s, stage.h));
  // 紙が画面より小さい時は真ん中
  const small = clampCam({ s: lim.min, tx: 0, ty: 0 }, L, stage, lim);
  const v = visibleRect(small, stage);
  assert.ok(near((v.x0 + v.x1) / 2, (L.paper.x0 + L.paper.x1) / 2) || near((v.y0 + v.y1) / 2, (L.paper.y0 + L.paper.y1) / 2));
  // 2本の指: 広げた分だけ拡大し、始めの真ん中にあった所が今の真ん中に来る
  const p = pinchCam(cam, { x: 400, y: 300 }, 100, { x: 460, y: 330 }, 200, lim);
  assert.ok(near(p.s, cam.s * 2));
  const [sx, sy] = toStrokePoint(cam, L, 400, 300);
  const [ex, ey] = toStrokePoint(p, L, 460, 330);
  assert.ok(near(sx, ex) && near(sy, ey));
});

test('保存する画像の範囲: 書き込みが無ければ図のまわりだけ、余白に書いた線があればそこまで（紙の中）', () => {
  const L = pageLayout('body-front');
  assert.deepEqual(exportRect(L, []), L.content);
  assert.equal(strokesRect([], L), null);
  const inside = { tool: 'pen', color: '#e0312b', width: 0.01, points: [[0.2, 0.3], [0.8, 0.6]] };
  assert.deepEqual(exportRect(L, [inside]), L.content); // 図の中だけなら変わらない
  const left = { tool: 'pen', color: '#e0312b', width: 0.01, points: [[-2, 0.5], [-2.5, 0.6]] };
  const r = strokesRect([left], L);
  assert.ok(near(r.x0, -2.5 * L.base.w - 0.005) && near(r.y1, 0.6 + 0.005));
  const e = exportRect(L, [inside, left]);
  assert.ok(e.x0 < r.x0 && e.x0 >= L.paper.x0);
  assert.equal(e.x1, L.content.x1);
  const edge = { tool: 'marker', color: '#e0312b', width: 0.03, points: [[L.bounds.x0, L.bounds.y0]] };
  const ee = exportRect(L, [edge]);
  assert.ok(near(ee.x0, L.paper.x0) && near(ee.y0, L.paper.y0)); // 紙の外は入れない
});

test('ページを描く: 紙 → 図 → 右・左・図の名前 → 書き込み の順。紙の外は灰色（保存する画像では塗らない）', () => {
  const calls = [];
  const ctx = new Proxy({}, {
    get: (t, k) => (k in t ? t[k] : (...args) => calls.push([k, ...args])),
    set: (t, k, v) => { t[k] = v; calls.push(['set', k, v]); return true; },
  });
  const L = pageLayout('body-all');
  const images = new Map(L.figures.map((f) => [f.view.src, { id: f.view.id }]));
  const stroke = { tool: 'pen', color: '#1d6fd8', width: 0.01, points: [[-0.2, 0.5], [0.5, 0.5]] };
  const cam = { s: 500, tx: 30, ty: 20 };
  drawPage(ctx, { layout: L, images, strokes: [stroke], cam, width: 800, height: 600, label: { size: 13, inset: 8 } });
  const i = (pred) => calls.findIndex(pred);
  const fills = calls.filter((c) => c[0] === 'fillRect');
  assert.deepEqual(fills[0], ['fillRect', 0, 0, 800, 600]); // 紙の外
  const draws = calls.filter((c) => c[0] === 'drawImage');
  assert.deepEqual(draws.map((c) => c[1].id), ['body-front', 'body-side', 'body-back']);
  const side = L.figures[1];
  assert.deepEqual(draws[1].slice(2), [30 + side.x * 500, 20 + side.y * 500, side.w * 500, side.h * 500]);
  const texts = calls.filter((c) => c[0] === 'fillText').map((c) => c[1]);
  assert.deepEqual(texts, ['右', '左', '正面', '横', '左', '右', '背中']);
  const firstImage = i((c) => c[0] === 'drawImage');
  const firstText = i((c) => c[0] === 'fillText');
  const strokeAt = i((c) => c[0] === 'stroke');
  assert.ok(fills.length >= 3 && firstImage < firstText && firstText < strokeAt);
  // 線は図の並びの左上を原点に、図の並びの大きさで描く（-0.2 は左の余白）
  assert.ok(calls.some((c) => c[0] === 'translate' && c[1] === 30 && c[2] === 20));
  assert.ok(calls.some((c) => c[0] === 'moveTo' && near(c[1], -0.2 * L.base.w * 500) && c[2] === 250));
  calls.length = 0;
  drawPage(ctx, { layout: L, images: new Map(), strokes: [], cam, width: 800, height: 600, label: { size: 13, inset: 8 }, outside: false });
  assert.equal(calls.filter((c) => c[0] === 'fillRect').length, 1); // 紙だけ
  assert.equal(calls.filter((c) => c[0] === 'drawImage').length, 0); // 読み込む前の図は描かない
});
