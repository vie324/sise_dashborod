import { drawStrokes } from './strokes.js';
import { CAPTION_H, exportRect } from './pages.js';

// ============================================================
// 骨格図のページを描く（画面と保存する画像で同じ描き方）
// ------------------------------------------------------------
// 紙（白）→ 図の画像 → 「右」「左」・図の名前 → 書き込みの線 の順に重ねる。画面では紙の外を灰色にする。
// 位置は camera.js の cam（1u が何 px か・ページの原点の位置）で決める。
// ============================================================

export const FONT = '"Hiragino Sans","Hiragino Kaku Gothic ProN","Noto Sans JP","Yu Gothic",Meiryo,sans-serif';
const INK = '#1d2420';
const INK_SUB = '#5b655f';
const OUTSIDE = '#e7eae4';
const PAPER_EDGE = '#d3d8cf';

/** 画面の文字（拡大・縮小しても同じ大きさ。px） */
export const SCREEN_LABEL = { size: 13, inset: 8 };
// 保存する画像: 1u を何 px にするか・書き込みの範囲の長い方の上限（px）
const EXPORT_PX = 1600;
const EXPORT_MAX = 3200;

const imageCache = new Map(); // src → Promise<HTMLImageElement>

/** 図の画像を読む（同じ画像は 1回だけ。読めなかったら次に呼んだ時に読み直す） */
export function loadImage(src) {
  let p = imageCache.get(src);
  if (!p) {
    p = new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => {
        imageCache.delete(src);
        reject(new Error('図の画像を読み込めませんでした'));
      };
      img.src = src;
    });
    imageCache.set(src, p);
  }
  return p;
}

/** 「右」「左」（図の下の両端の内側）と、「まとめて」の図の名前（図の下の段） */
function drawLabels(ctx, layout, cam, { size, inset }) {
  const { s, tx, ty } = cam;
  ctx.save();
  ctx.fillStyle = INK_SUB;
  ctx.font = `bold ${size}px ${FONT}`;
  for (const f of layout.figures) {
    const left = tx + f.x * s;
    const right = tx + (f.x + f.w) * s;
    if (f.view.sides) {
      const bottom = ty + (f.y + f.h) * s - inset;
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';
      ctx.fillText(f.view.sides[0], left + inset, bottom);
      ctx.textAlign = 'right';
      ctx.fillText(f.view.sides[1], right - inset, bottom);
    }
    if (layout.captions) {
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';
      ctx.fillText(f.view.label, (left + right) / 2, ty + (layout.base.h + CAPTION_H / 2) * s);
    }
  }
  ctx.restore();
}

/**
 * ページを描く
 * @param {CanvasRenderingContext2D} ctx CSS px（画面）・画像の px で描ける状態のもの
 * @param {{ layout, images: Map<string, CanvasImageSource>, strokes: Array, cam: {s, tx, ty},
 *   width: number, height: number, label: {size, inset}, outside?: boolean }} o
 *   images: 図の画像（src → 読み込んだ画像。まだ無い図は描かない）/ outside: 紙の外を灰色で塗るか（画面）
 */
export function drawPage(ctx, { layout, images, strokes, cam, width, height, label, outside = true }) {
  const { s, tx, ty } = cam;
  const p = layout.paper;
  const px = tx + p.x0 * s;
  const py = ty + p.y0 * s;
  const pw = (p.x1 - p.x0) * s;
  const ph = (p.y1 - p.y0) * s;
  if (outside) {
    ctx.fillStyle = OUTSIDE;
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = PAPER_EDGE;
    ctx.fillRect(px - 1, py - 1, pw + 2, ph + 2);
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(px, py, pw, ph);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  for (const f of layout.figures) {
    const img = images && images.get(f.view.src);
    if (img) ctx.drawImage(img, tx + f.x * s, ty + f.y * s, f.w * s, f.h * s);
  }
  drawLabels(ctx, layout, cam, label);
  ctx.save();
  ctx.translate(tx, ty);
  drawStrokes(ctx, strokes, layout.base.w * s, layout.base.h * s);
  ctx.restore();
}

function toBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('画像を作れませんでした'))), 'image/png');
  });
}

/**
 * 保存する画像（PNG）: 上にページの名前・日付・お名前、その下に図と書き込み（余白に書いた所まで。書き込みの無い余白は入れない）
 * @param {string} title 「骨格図・全身（正面）」など
 */
export async function renderPageImage(layout, strokes, { title, guestName = '', date = '' }) {
  const loaded = await Promise.all(layout.figures.map((f) => loadImage(f.view.src).then((img) => [f.view.src, img])));
  const images = new Map(loaded);
  const r = exportRect(layout, strokes);
  const rw = r.x1 - r.x0;
  const rh = r.y1 - r.y0;
  const s = Math.min(EXPORT_PX, EXPORT_MAX / Math.max(rw, rh));
  const W = Math.round(rw * s);
  const H = Math.round(rh * s);
  const head = 120;
  const foot = 32;
  const CW = Math.max(900, W + 96);
  const CH = head + H + foot;
  const canvas = document.createElement('canvas');
  canvas.width = CW;
  canvas.height = CH;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, CW, CH);
  ctx.fillStyle = INK;
  ctx.font = `bold 38px ${FONT}`;
  ctx.textBaseline = 'middle';
  ctx.fillText(title, 48, 60);
  ctx.fillStyle = INK_SUB;
  ctx.font = `28px ${FONT}`;
  ctx.textAlign = 'right';
  ctx.fillText([date ? date.replace(/-/g, '/') : '', guestName ? `${guestName} 様` : ''].filter(Boolean).join('　'), CW - 48, 60);
  ctx.textAlign = 'left';
  const x0 = Math.round((CW - W) / 2);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x0, head, W, H);
  ctx.clip();
  drawPage(ctx, {
    layout, images, strokes, width: CW, height: CH, outside: false,
    cam: { s, tx: x0 - r.x0 * s, ty: head - r.y0 * s },
    label: { size: Math.round(0.02 * s), inset: Math.round(0.008 * s) },
  });
  ctx.restore();
  return toBlob(canvas);
}
