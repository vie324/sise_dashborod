// ============================================================
// 骨格図への書き込み（手書きの線）— 画面に依らない計算
// ------------------------------------------------------------
// 線はページの図の並び（pages.js の base。図 1つのページは図そのもの）に対する割合で持つので、
// 画面の大きさ・向き・拡大が変わっても同じ所に描ける。図のまわりの余白に書いた点は 0 より小さい・1 より大きい値
// （ページの紙の中まで。pages.js の bounds）。
//   Stroke: { tool: 'pen' | 'marker', color: '#rrggbb', width: 図の高さに対する太さ, points: [[x, y], ...] }
// 画面（SketchBoard.jsx）と保存する画像で同じ描き方（drawStroke。scene.js）を使う。
// ============================================================

export const COLORS = [
  { id: 'red', color: '#e0312b', label: '赤' },
  { id: 'blue', color: '#1d6fd8', label: '青' },
  { id: 'green', color: '#178a4c', label: '緑' },
  { id: 'black', color: '#1d2420', label: '黒' },
];

/** ペンの太さ（図の高さに対する割合） */
export const WIDTHS = [
  { id: 'thin', width: 0.0035, label: '細' },
  { id: 'mid', width: 0.0065, label: '中' },
  { id: 'thick', width: 0.012, label: '太' },
];

/** マーカー（半透明の太い線。範囲を囲う・塗る） */
export const MARKER = { width: 0.03, alpha: 0.32 };

/** 1つのページに残す線の数の上限（端末の保存の容量を超えないように） */
export const MAX_STROKES = 300;
/** 1本の線の点の数の上限 */
export const MAX_POINTS = 2000;

const round4 = (v) => Math.round(v * 10000) / 10000;
/** 書ける範囲（線の座標）。指定が無ければ図の中（0〜1） */
const UNIT = { x0: 0, y0: 0, x1: 1, y1: 1 };
const clampTo = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const fit = (p, b) => [round4(clampTo(p[0], b.x0, b.x1)), round4(clampTo(p[1], b.y0, b.y1))];

/**
 * 点を足す（前の点に近すぎる点は足さない）。座標は書ける範囲に収め、小数 4桁にする
 * @param {Array<[number, number]>} points
 * @param {number} minDist 図の高さに対する距離（これより近い点は足さない）
 * @param {number} aspect 図の並びの 幅 ÷ 高さ（横の距離を高さの単位にそろえる）
 * @param {{x0, y0, x1, y1}} bounds 書ける範囲（ページの紙。pages.js の bounds）
 * @returns {boolean} 足したか
 */
export function addPoint(points, x, y, minDist = 0, aspect = 1, bounds = UNIT) {
  if (points.length >= MAX_POINTS) return false;
  const p = fit([x, y], bounds);
  const last = points[points.length - 1];
  if (last && Math.hypot((p[0] - last[0]) * aspect, p[1] - last[1]) < minDist) return false;
  points.push(p);
  return true;
}

/** 線を描く（ctx の原点を図の並びの左上にして、w × h の大きさの図の並びの上に）。点が 1つなら点を打つ */
export function drawStroke(ctx, stroke, w, h) {
  const pts = stroke && stroke.points;
  if (!pts || !pts.length) return;
  ctx.save();
  ctx.globalAlpha = stroke.tool === 'marker' ? MARKER.alpha : 1;
  ctx.strokeStyle = stroke.color;
  ctx.fillStyle = stroke.color;
  ctx.lineWidth = Math.max(1, stroke.width * h);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const X = (p) => p[0] * w;
  const Y = (p) => p[1] * h;
  if (pts.length === 1) {
    ctx.beginPath();
    ctx.arc(X(pts[0]), Y(pts[0]), ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }
  ctx.beginPath();
  ctx.moveTo(X(pts[0]), Y(pts[0]));
  // 点と点の中点を通る曲線にして、指で描いた線をなめらかにする
  for (let i = 1; i < pts.length - 1; i += 1) {
    const mx = (X(pts[i]) + X(pts[i + 1])) / 2;
    const my = (Y(pts[i]) + Y(pts[i + 1])) / 2;
    ctx.quadraticCurveTo(X(pts[i]), Y(pts[i]), mx, my);
  }
  const lastPt = pts[pts.length - 1];
  ctx.lineTo(X(lastPt), Y(lastPt));
  ctx.stroke();
  ctx.restore();
}

/** 線をすべて描く */
export function drawStrokes(ctx, strokes, w, h) {
  for (const s of strokes || []) drawStroke(ctx, s, w, h);
}

/** 点と線分の距離（高さの単位） */
function segmentDistance(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * 消しゴム: (x, y) から r 以内を通る線の番号（線の太さの半分も含めて当たりにする）
 * @param {number} r 図の高さに対する半径
 * @param {number} aspect 図の並びの 幅 ÷ 高さ
 */
export function hitStrokes(strokes, x, y, r, aspect = 1) {
  const out = [];
  const px = x * aspect;
  (strokes || []).forEach((s, i) => {
    const pts = s.points || [];
    const reach = r + (s.width || 0) / 2;
    const hit = pts.length === 1
      ? Math.hypot(pts[0][0] * aspect - px, pts[0][1] - y) <= reach
      : pts.some((p, j) => j > 0 && segmentDistance(px, y, pts[j - 1][0] * aspect, pts[j - 1][1], p[0] * aspect, p[1]) <= reach);
    if (hit) out.push(i);
  });
  return out;
}

const COLOR_RE = /^#[0-9a-f]{6}$/i;

/** 保存してあった線を読み直す（形のおかしいものは捨て、点は書ける範囲 bounds に収める） */
export function cleanStrokes(list, bounds = UNIT) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const s of list) {
    if (!s || !Array.isArray(s.points) || !COLOR_RE.test(String(s.color || ''))) continue;
    const points = s.points
      .filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))
      .slice(0, MAX_POINTS)
      .map((p) => fit(p, bounds));
    const width = Number(s.width);
    if (!points.length || !(width > 0 && width < 0.2)) continue;
    out.push({ tool: s.tool === 'marker' ? 'marker' : 'pen', color: s.color, width, points });
    if (out.length >= MAX_STROKES) break;
  }
  return out;
}
