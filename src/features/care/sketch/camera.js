// ============================================================
// 骨格図の拡大・移動 — 画面の位置（CSS px）とページの位置（u。pages.js）の対応
// ------------------------------------------------------------
//   cam = { s: 1u が画面の何 px か, tx, ty: ページの原点（図の並びの左上）の画面での位置 }
//   画面の x = tx + ページの x × s（y も同じ）
// ============================================================

/** 開いた時の大きさ（図がいっぱいに見える）の何倍まで拡大できるか */
export const ZOOM_MAX = 5;
/** 拡大・縮小のボタン 1回の倍率 */
export const ZOOM_STEP = 1.5;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** rect（u）が画面にちょうど収まり、真ん中に来る cam */
export function fitRect(rect, stage) {
  const w = rect.x1 - rect.x0;
  const h = rect.y1 - rect.y0;
  const s = Math.min(stage.w / w, stage.h / h);
  return { s, tx: (stage.w - w * s) / 2 - rect.x0 * s, ty: (stage.h - h * s) / 2 - rect.y0 * s };
}

/**
 * 大きさの範囲
 * @returns {{ fit: number, min: number, max: number }} fit: 開いた時（図がいっぱい）/ min: 紙が全部見えるまで
 *   （開いた時より大きくはしない）/ max: fit の ZOOM_MAX 倍
 */
export function zoomLimits(layout, stage) {
  const fit = fitRect(layout.content, stage).s;
  const paper = fitRect(layout.paper, stage).s;
  return { fit, min: Math.min(fit, paper), max: fit * ZOOM_MAX };
}

/** 大きさを範囲に収め、紙の外が見えないように位置をそろえる（紙が画面より小さい向きは紙を真ん中に） */
export function clampCam(cam, layout, stage, limits) {
  const s = clamp(cam.s, limits.min, limits.max);
  const p = layout.paper;
  const axis = (t, p0, p1, size) => {
    const len = (p1 - p0) * s;
    if (len <= size) return (size - len) / 2 - p0 * s;
    return clamp(t, size - p1 * s, -p0 * s);
  };
  return { s, tx: axis(cam.tx, p.x0, p.x1, stage.w), ty: axis(cam.ty, p.y0, p.y1, stage.h) };
}

/** 画面の (px, py) の所を動かさずに factor 倍する（大きさは limits の中） */
export function zoomAt(cam, factor, px, py, limits) {
  const s = clamp(cam.s * factor, limits.min, limits.max);
  const k = s / cam.s;
  return { s, tx: px - (px - cam.tx) * k, ty: py - (py - cam.ty) * k };
}

/**
 * 2本の指: 指の間が d0 → d に広がった分だけ拡大し、始めの 2本の真ん中 m0 にあったページの所を、今の真ん中 m に動かす
 * @param cam0 2本の指が触れた時の cam
 */
export function pinchCam(cam0, m0, d0, m, d, limits) {
  const s = clamp(cam0.s * (d / d0), limits.min, limits.max);
  const wx = (m0.x - cam0.tx) / cam0.s;
  const wy = (m0.y - cam0.ty) / cam0.s;
  return { s, tx: m.x - wx * s, ty: m.y - wy * s };
}

/** 画面の位置 → 線の座標（図の並びに対する割合。strokes.js） */
export function toStrokePoint(cam, layout, x, y) {
  return [(x - cam.tx) / cam.s / layout.base.w, (y - cam.ty) / cam.s / layout.base.h];
}
