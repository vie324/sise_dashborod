import { viewById } from './views.js';

// ============================================================
// 骨格図のページ（書き込む 1枚）と図の並べ方 — 画面に依らない計算
// ------------------------------------------------------------
// ページ: 図 1つずつ（全身の正面・横・背中、頭の正面・横）と、全身の 3つ・頭の 2つを並べた「まとめて」の 7枚。
//   書き込みはページごと（「まとめて」に書いた線は図 1つのページには出ない）。
// 長さの単位 u: ページの図の高さ（並べたページは一番高い図）を 1 とする。
//   図の並び（base）: 左上が (0, 0)、幅 base.w・高さ 1。並べる図はカルテから同じ倍率で切り出した画像なので、
//     画像の px の比のまま横に並べる（大きさの比がカルテと同じ）。高さのちがう図は上下の真ん中をそろえる。
//   content: 図の並びに少しすき間（「まとめて」は図の名前の段も）を足した範囲。開いた時はここが画面いっぱいに見える。
//   paper（紙）: 書き込める範囲。縦長のスマホ〜横長のパソコンのどの画面でも、content が画面いっぱいの時に
//     見えている所がすべて紙になるようにとる（図のまわりの余白に書ける）。拡大・移動もこの中。
// 線の座標（strokes.js）は図の並びに対する割合: x は base.w、y は高さに対する割合。余白は 0 より小さい・1 より大きい値。
//   図 1つのページは図の大きさに対する割合になり、余白に書けなかった頃の書き込みもそのまま同じ所に出る。
// ============================================================

/** 図と図の間（u） */
export const GAP = 0.12;
/** 図のまわりのすき間（u）。開いた時の図と画面の端の間 */
const PAD = 0.03;
/** 「まとめて」で図の下に図の名前を出す段の高さ（u） */
export const CAPTION_H = 0.06;
/** 開いた時に見えている所がすべて紙になる画面の縦横の比（幅 ÷ 高さ）の範囲 */
export const ASPECT_MIN = 0.45;
export const ASPECT_MAX = 2.4;
/** 紙の余白の最小（u）: どの画面でも、content の上下左右にこれだけは書ける */
export const MARGIN_MIN = 0.25;
/** 保存する画像で、書き込みの外側に足す余白（u） */
const EXPORT_MARGIN = 0.04;

export const SKETCH_PAGES = [
  { id: 'body-all', group: '全身', label: 'まとめて', views: ['body-front', 'body-side', 'body-back'] },
  { id: 'body-front', group: '全身', label: '正面', views: ['body-front'] },
  { id: 'body-side', group: '全身', label: '横', views: ['body-side'] },
  { id: 'body-back', group: '全身', label: '背中', views: ['body-back'] },
  { id: 'head-all', group: '頭', label: 'まとめて', views: ['head-front', 'head-side'] },
  { id: 'head-front', group: '頭', label: '正面', views: ['head-front'] },
  { id: 'head-side', group: '頭', label: '横', views: ['head-side'] },
];

export const pageById = (id) => SKETCH_PAGES.find((p) => p.id === id) || SKETCH_PAGES.find((p) => p.id === 'body-front');

/** 「全身（正面）」「全身（正面・横・背中）」のようなページの名前 */
export const pageTitle = (page) => `${page.group}（${page.views.map((id) => viewById(id).label).join('・')}）`;

const layouts = new Map();

/**
 * ページの図の並べ方（単位は u。ページごとに 1回だけ計算する）
 * @returns {{ page, figures: Array<{ view, x, y, w, h }>, base: { w, h }, captions: boolean,
 *   content: Rect, paper: Rect, bounds: Rect }} bounds は紙を線の座標（図の並びに対する割合）で表したもの
 */
export function pageLayout(pageOrId) {
  const page = typeof pageOrId === 'string' ? pageById(pageOrId) : pageOrId;
  const cached = layouts.get(page.id);
  if (cached) return cached;
  const views = page.views.map(viewById);
  const unit = Math.max(...views.map((v) => v.h));
  const figures = [];
  let x = 0;
  for (const view of views) {
    const w = view.w / unit;
    const h = view.h / unit;
    figures.push({ view, x, y: (1 - h) / 2, w, h });
    x += w + GAP;
  }
  const base = { w: x - GAP, h: 1 };
  const captions = figures.length > 1;
  const content = { x0: -PAD, y0: -PAD, x1: base.w + PAD, y1: base.h + (captions ? CAPTION_H : 0) + PAD };
  const cw = content.x1 - content.x0;
  const ch = content.y1 - content.y0;
  const pw = Math.max(cw + MARGIN_MIN * 2, ch * ASPECT_MAX);
  const ph = Math.max(ch + MARGIN_MIN * 2, cw / ASPECT_MIN);
  const cx = (content.x0 + content.x1) / 2;
  const cy = (content.y0 + content.y1) / 2;
  const paper = { x0: cx - pw / 2, y0: cy - ph / 2, x1: cx + pw / 2, y1: cy + ph / 2 };
  const bounds = { x0: paper.x0 / base.w, y0: paper.y0 / base.h, x1: paper.x1 / base.w, y1: paper.y1 / base.h };
  const layout = { page, figures, base, captions, content, paper, bounds };
  layouts.set(page.id, layout);
  return layout;
}

/** 線の範囲（u。線の太さの半分を含む）。線が無ければ null */
export function strokesRect(strokes, layout) {
  const { w, h } = layout.base;
  let r = null;
  for (const s of strokes || []) {
    const half = ((s.width || 0) / 2) * h;
    for (const [px, py] of s.points || []) {
      const X = px * w;
      const Y = py * h;
      if (!r) r = { x0: X - half, y0: Y - half, x1: X + half, y1: Y + half };
      else {
        r.x0 = Math.min(r.x0, X - half);
        r.y0 = Math.min(r.y0, Y - half);
        r.x1 = Math.max(r.x1, X + half);
        r.y1 = Math.max(r.y1, Y + half);
      }
    }
  }
  return r;
}

/** 保存する画像に入れる範囲（u）: 図のまわり（content）と書き込み（少し余白を足す）を合わせ、紙の中に収める */
export function exportRect(layout, strokes) {
  const c = layout.content;
  const b = strokesRect(strokes, layout);
  const m = EXPORT_MARGIN;
  const r = b
    ? { x0: Math.min(c.x0, b.x0 - m), y0: Math.min(c.y0, b.y0 - m), x1: Math.max(c.x1, b.x1 + m), y1: Math.max(c.y1, b.y1 + m) }
    : c;
  const p = layout.paper;
  return { x0: Math.max(r.x0, p.x0), y0: Math.max(r.y0, p.y0), x1: Math.min(r.x1, p.x1), y1: Math.min(r.y1, p.y1) };
}
