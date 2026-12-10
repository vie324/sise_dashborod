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
